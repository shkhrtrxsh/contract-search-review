"""Execute this template's small ASL subset locally; this is not an AWS emulator."""

import json
from pathlib import Path
import unittest

from app.ingestion import MAX_BYTES, handle
from test_ingestion import BUCKET, CONTRACT, EXECUTION, TABLE, FakeDynamo, FakeS3, s3_event


TEMPLATE = Path(__file__).resolve().parents[1] / "template.json"


def resolve(path, state, context):
    node = context if path.startswith("$$") else state
    segments = path.split(".")[1:]
    for segment in segments:
        node = node[segment]
    return node


def parameters(fields, state, context):
    return {
        key[:-2] if key.endswith(".$") else key:
            resolve(value, state, context) if key.endswith(".$") else value
        for key, value in fields.items()
    }


def run_definition(definition, event, clients):
    """Model just the data paths, Lambda task calls, and catch edges used here."""
    context = {"Execution": {"Id": EXECUTION}, "State": {"EnteredTime": "2026-01-01T01:00:00Z"}}
    name = definition["StartAt"]
    state_input = event
    for _ in definition["States"]:
        state = definition["States"][name]
        if state["Type"] == "Fail":
            return state["Error"], None
        if state["Type"] == "Pass":
            state_input = parameters(state["Parameters"], state_input, context)
        elif state["Type"] == "Task":
            assert state["Resource"] == "arn:${Partition}:states:::lambda:invoke"
            payload = parameters(state["Parameters"]["Payload"], state_input, context)
            try:
                output = {"Payload": handle(payload, bucket=BUCKET, table=TABLE, client=clients.__getitem__)}
            except Exception as error:
                catches = state.get("Catch", [])
                if not catches:
                    raise
                catcher, = catches
                assert catcher["ErrorEquals"] == ["States.ALL"]
                state_input[catcher["ResultPath"].removeprefix("$.")] = {"Error": type(error).__name__}
                name = catcher["Next"]
                continue
            if "ResultSelector" in state:
                output = parameters(state["ResultSelector"], output, context)
            result_path = state.get("ResultPath", "$")
            if result_path == "$":
                state_input = output
            elif result_path is not None:
                state_input[result_path.removeprefix("$.")] = output
            if "OutputPath" in state:
                state_input = resolve(state["OutputPath"], state_input, context)
        else:
            raise AssertionError(f"Unmodeled state type {state['Type']}")
        if state.get("End"):
            return "SUCCEEDED", state_input
        name = state["Next"]
    raise AssertionError("Workflow did not reach a terminal state")


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.resources = json.loads(TEMPLATE.read_text())["Resources"]
        self.definition = self.resources["IngestionWorkflow"]["Properties"]["Definition"]
        self.ddb = FakeDynamo()

    def run_event(self, body, event=None):
        s3 = FakeS3(body)
        outcome = run_definition(self.definition, s3_event() if event is None else event,
                                 {"s3": s3, "dynamodb": self.ddb})
        statuses = [write["Item"]["status"]["S"] for write in self.ddb.writes]
        return s3, outcome, statuses

    def test_valid_upload_reaches_succeeded_with_output_pointer(self):
        sample = (TEMPLATE.parent / "samples" / "fictional-agreement.json").read_bytes()
        s3, (result, status), statuses = self.run_event(sample)
        self.assertEqual(result, "SUCCEEDED")
        self.assertEqual(statuses, ["PROCESSING", "SUCCEEDED"])
        self.assertEqual(status["executionId"], EXECUTION)
        self.assertEqual(status["outputKey"], s3.writes[0]["Key"])
        self.assertEqual(json.loads(s3.writes[0]["Body"]), json.loads(sample))

    def test_failed_completion_write_enters_failure_branch(self):
        class FailsSuccessWrite(FakeDynamo):
            def put_item(self, **kwargs):
                if kwargs["Item"]["status"] == {"S": "SUCCEEDED"}:
                    raise OSError("unavailable")
                return super().put_item(**kwargs)

        self.ddb = FailsSuccessWrite()
        s3, (result, _), statuses = self.run_event(json.dumps(CONTRACT).encode())
        self.assertEqual(result, "IngestionFailed")
        self.assertEqual(statuses, ["PROCESSING", "FAILED"])
        self.assertEqual(len(s3.writes), 1)  # S3 output and status are not an atomic write.

    def test_invalid_upload_records_failed_and_fails_execution(self):
        for body in (
            b"not json", b"\xff", b"{}", b"[]", b"x" * (MAX_BYTES + 1),
            json.dumps({**CONTRACT, "id": " "}).encode(),
            json.dumps({**CONTRACT, "text": "\ud800"}).encode(),
            b'{"id":"one","id":"two","title":"Fictional","text":"Synthetic"}',
            b'{"id":' + b'1' * 5000 + b',"title":"Fictional","text":"Synthetic"}',
        ):
            with self.subTest(body=body[:40]):
                self.ddb.writes.clear()
                s3, (result, _), statuses = self.run_event(body)
                self.assertEqual(result, "IngestionFailed")
                self.assertEqual(statuses, ["PROCESSING", "FAILED"])
                self.assertEqual(self.ddb.writes[-1]["Item"]["errorCode"], {"S": "INVALID_INPUT"})
                self.assertEqual(s3.writes, [])
                self.assertTrue(s3.body.closed)

    def test_out_of_scope_events_do_not_read_s3(self):
        for event in (s3_event(key="validated/output.json"), s3_event(bucket="wrong-bucket"),
                      s3_event(version=None), {}):
            with self.subTest(event=event):
                self.ddb.writes.clear()
                s3, (result, _), statuses = self.run_event(b"", event)
                self.assertEqual(result, "IngestionFailed")
                self.assertEqual(statuses, ["PROCESSING", "FAILED"])
                self.assertEqual(s3.reads, [])

    def test_storage_failure_records_generic_error(self):
        class UnavailableS3(FakeS3):
            def put_object(self, **kwargs):
                raise OSError("private diagnostics")

        result, _ = run_definition(self.definition, s3_event(), {
            "s3": UnavailableS3(json.dumps(CONTRACT).encode()), "dynamodb": self.ddb,
        })
        self.assertEqual(result, "IngestionFailed")
        failed_item = self.ddb.writes[-1]["Item"]
        self.assertEqual(failed_item["errorCode"], {"S": "TASK_FAILED"})
        self.assertNotIn("outputKey", failed_item)
        self.assertNotIn("private diagnostics", str(failed_item))

    def test_event_rule_targets_workflow_for_incoming_s3_creates_only(self):
        bucket = self.resources["ContractBucket"]["Properties"]
        self.assertEqual(bucket["NotificationConfiguration"], {"EventBridgeConfiguration": {"EventBridgeEnabled": True}})
        self.assertEqual(bucket["VersioningConfiguration"], {"Status": "Enabled"})
        rule = self.resources["IncomingObjectRule"]["Properties"]
        self.assertEqual(rule["EventPattern"], {
            "source": ["aws.s3"], "detail-type": ["Object Created"],
            "detail": {"bucket": {"name": [{"Ref": "ContractBucket"}]},
                       "object": {"key": [{"prefix": "incoming/"}]}},
        })
        target, = rule["Targets"]
        self.assertEqual(target["Arn"], {"Ref": "IngestionWorkflow"})
        self.assertEqual(target["RoleArn"], {"Fn::GetAtt": ["EventStartRole", "Arn"]})
