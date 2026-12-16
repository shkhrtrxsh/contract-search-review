import io
import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import patch


BUCKET = "synthetic-contracts-example"
TABLE = "tests"
EXECUTION = "arn:aws:states:us-east-1:111122223333:execution:workflow:example"
CONTRACT = {"id": "synthetic-001", "title": "Fictional agreement", "text": "Synthetic terms only."}


def s3_event(key="incoming/fictional + agreement.json", version="v1", bucket=BUCKET):
    return {
        "source": "aws.s3",
        "detail-type": "Object Created",
        "detail": {"bucket": {"name": bucket}, "object": {"key": key, "version-id": version}},
    }


class FakeS3:
    def __init__(self, body):
        self.body = io.BytesIO(body)
        self.reads = []
        self.writes = []

    def get_object(self, **kwargs):
        self.reads.append(kwargs)
        return {"Body": self.body}

    def put_object(self, **kwargs):
        self.writes.append(kwargs)
        return {}


class FakeDynamo:
    def __init__(self):
        self.writes = []

    def put_item(self, **kwargs):
        self.writes.append(kwargs)
        return {}


class IngestionTests(unittest.TestCase):
    def test_records_each_phase_without_storing_the_document_or_diagnostics(self):
        from app.ingestion import handle

        ddb = FakeDynamo()
        origin = s3_event()
        source_fields = {"sourceBucket": BUCKET, "sourceKey": origin["detail"]["object"]["key"],
                         "sourceVersion": "v1"}
        for status, additions, expected in (
            ("PROCESSING", {}, {}),
            ("SUCCEEDED", {"outputKey": "validated/normalized.json"},
             {"outputKey": "validated/normalized.json"}),
            ("FAILED", {"error": "InvalidInput", "cause": "must not persist"},
             {"errorCode": "INVALID_INPUT"}),
            ("FAILED", {"error": "ClientError: private diagnostics"}, {"errorCode": "TASK_FAILED"}),
        ):
            with self.subTest(status=status, additions=additions):
                fields = {"executionId": EXECUTION, "status": status, "updatedAt": "2026-01-01T01:00:00Z"}
                result = handle({"action": "record", "event": origin, **fields, **additions},
                                bucket=BUCKET, table=TABLE, client=lambda service: {"dynamodb": ddb}[service])
                item = {**fields, **source_fields, **expected}
                self.assertEqual(ddb.writes[-1], {"TableName": TABLE,
                                                "Item": {key: {"S": value} for key, value in item.items()}})
                self.assertEqual(result, item)

    def test_failed_status_can_be_written_for_a_malformed_manual_event(self):
        from app.ingestion import handle

        ddb = FakeDynamo()
        request = {"action": "record", "event": None, "executionId": EXECUTION, "status": "FAILED",
                   "updatedAt": "2026-01-01T01:00:00Z", "error": "InvalidInput"}
        result = handle(request, bucket=BUCKET, table=TABLE, client=lambda _: ddb)
        self.assertEqual(result["status"], "FAILED")
        self.assertNotIn("sourceKey", result)
        self.assertEqual(len(ddb.writes), 1)

    def test_same_version_reuses_the_same_output_key(self):
        from app.ingestion import handle

        def output_for_version(version):
            store = FakeS3(json.dumps(CONTRACT).encode())
            return handle({"action": "process", "event": s3_event(version=version)},
                          bucket=BUCKET, table=TABLE, client=lambda _: store)["outputKey"]

        first = output_for_version("v1")
        self.assertEqual(first, output_for_version("v1"))
        self.assertNotEqual(first, output_for_version("v2"))

    def test_process_reads_exact_version_and_writes_validated_json(self):
        from app.ingestion import lambda_handler

        store = FakeS3(json.dumps(CONTRACT).encode())
        event = s3_event()
        boto3 = SimpleNamespace(client=lambda service: {"s3": store}[service])
        with patch.dict("sys.modules", {"boto3": boto3}), patch.dict(os.environ, {"BUCKET": BUCKET, "STATUS_TABLE": TABLE}):
            result = lambda_handler({"action": "process", "event": event}, None)
        key = event["detail"]["object"]["key"]
        self.assertEqual(store.reads, [{"Bucket": BUCKET, "Key": key, "VersionId": "v1"}])
        self.assertTrue(store.body.closed)
        self.assertRegex(result["outputKey"], r"^validated/[0-9a-f]{64}\.json$")
        self.assertEqual(len(store.writes), 1)
        write, = store.writes
        self.assertEqual(write["Bucket"], BUCKET)
        self.assertEqual(write["Key"], result["outputKey"])
        self.assertEqual(write["ContentType"], "application/json")
        self.assertEqual(json.loads(write["Body"]), CONTRACT)
