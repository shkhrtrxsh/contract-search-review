"""AWS Lambda entry point for the optional synthetic-contract ingest lane."""

from contextlib import closing
from hashlib import sha256
import json
import os


MAX_BYTES = 256 * 1024
REQUIRED_FIELDS = {"id", "title", "text"}


class InvalidInput(ValueError):
    """The S3 event or contract is outside this lane's input contract."""


def source(event, bucket):
    try:
        detail = event["detail"]
        actual_bucket = detail["bucket"]["name"]
        key = detail["object"]["key"]
        version = detail["object"]["version-id"]
        if (
            event["source"] == "aws.s3" and event["detail-type"] == "Object Created"
            and actual_bucket == bucket and isinstance(key, str) and key.startswith("incoming/")
            and isinstance(version, str) and version and version != "null"
        ):
            return {"sourceBucket": bucket, "sourceKey": key, "sourceVersion": version}
    except (KeyError, TypeError):
        pass
    raise InvalidInput("Expected a versioned Object Created event under incoming/ in the configured bucket")


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise InvalidInput("JSON object contains duplicate names")
    return result


def validated_json(raw):
    if len(raw) > MAX_BYTES:
        raise InvalidInput("Contract exceeds 256 KiB")
    try:
        document = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
    except (ValueError, RecursionError):
        raise InvalidInput("Contract must be UTF-8 JSON with unique field names") from None
    if not isinstance(document, dict) or document.keys() != REQUIRED_FIELDS or not all(
        isinstance(value, str) and value.strip() for value in document.values()
    ):
        raise InvalidInput("Expected exactly id, title, and text as nonblank strings")
    try:
        return json.dumps(document, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError:
        raise InvalidInput("Contract contains invalid Unicode text") from None


def process(s3, origin):
    request = {"Bucket": origin["sourceBucket"], "Key": origin["sourceKey"],
               "VersionId": origin["sourceVersion"]}
    with closing(s3.get_object(**request)["Body"]) as body:
        document = validated_json(body.read(MAX_BYTES + 1))

    fingerprint = sha256(json.dumps(origin, sort_keys=True).encode()).hexdigest()
    output_key = f"validated/{fingerprint}.json"
    s3.put_object(Bucket=origin["sourceBucket"], Key=output_key, ContentType="application/json", Body=document)
    return {"outputKey": output_key}


def record(ddb, table, request, bucket):
    state = request["status"]
    fields = {"executionId": request["executionId"], "status": state, "updatedAt": request["updatedAt"]}
    try:
        fields.update(source(request["event"], bucket))
    except InvalidInput:
        # Preserve a status record even when a manual input has no valid source metadata.
        pass
    if state == "SUCCEEDED":
        fields["outputKey"] = request["outputKey"]
    elif state == "FAILED":
        fields["errorCode"] = "INVALID_INPUT" if request["error"] == "InvalidInput" else "TASK_FAILED"
    elif state != "PROCESSING":
        raise ValueError("Unknown ingestion status")
    ddb.put_item(TableName=table, Item={key: {"S": value} for key, value in fields.items()})
    return fields


def handle(request, *, bucket, table, client):
    if request["action"] == "process":
        origin = source(request["event"], bucket)
        return process(client("s3"), origin)
    if request["action"] == "record":
        return record(client("dynamodb"), table, request, bucket)
    raise ValueError("Unknown ingestion action")


def lambda_handler(request, context):
    import boto3  # Supplied by the managed Lambda Python runtime.

    return handle(request, bucket=os.environ["BUCKET"], table=os.environ["STATUS_TABLE"],
                  client=boto3.client)
