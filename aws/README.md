# Optional AWS ingestion

Use **synthetic agreements only**. This stack is separate from the GraphQL/React/OpenSearch application. It validates uploads and stages JSON in S3 for a future indexer; it does **not** provision, call, or update OpenSearch.

```text
Private versioned S3 bucket: incoming/*
  → default EventBridge bus: Object Created for this bucket and prefix
  → Step Functions Standard: record PROCESSING → invoke Lambda → record SUCCEEDED
                                                 └ on task failure: record FAILED → fail execution
  → Lambda reads the exact uploaded version and writes validated/<source-hash>.json
  → DynamoDB holds the latest status per Step Functions execution ARN
```

The Lambda accepts UTF-8 JSON objects up to 256 KiB with exactly three unique, nonblank string fields: `id`, `title`, and `text`. See [`samples/fictional-agreement.json`](samples/fictional-agreement.json). The output preserves these string values and is keyed by the source bucket, object key, and S3 version, so delivery of the same version resolves to the same output key. Duplicate deliveries can still create separate executions and additional versions of the same output key. The rule excludes `validated/`, preventing output uploads from starting another run.

DynamoDB uses `executionId` as the partition key. Each record contains `status` and `updatedAt` (when the status state was entered), plus `sourceBucket`, `sourceKey`, and `sourceVersion` for recognized events. A success stores `outputKey`; a failure stores `INVALID_INPUT` or `TASK_FAILED` in `errorCode`. The table does not store agreement contents or exception details. Status writes are retried, but a DynamoDB/Lambda outage can prevent even the failure record; check Step Functions execution history. S3 output and status writes are not atomic. Events that never start an execution, and executions stopped or timed out outside the catchable task path, do not get a failure status from the workflow.

## Run locally without credentials

From `aws/`:

```sh
python3 -B -m unittest discover -s tests -v
cfn-lint --template template.json  # optional, if cfn-lint is installed
```

The tests exercise the actual handler with in-memory S3 and DynamoDB stubs. A small test driver follows the inline workflow's data mappings and catch branches; it does not model IAM, EventBridge delivery, service retries, or the AWS Step Functions runtime. The SAM template was linted locally, and the inline Amazon States Language definition was schema-checked locally with example substitutions. No AWS stack was deployed or exercised.

## Optional deployment and smoke test

These commands are for a sandbox account you control and may incur charges. They were not run as part of local verification. Install the AWS SAM CLI and AWS CLI, authenticate independently, and choose a region. No credentials are part of this directory.

```sh
STACK=csr-synthetic-ingest
export AWS_DEFAULT_REGION=us-east-1
sam deploy --template-file template.json --stack-name "$STACK" \
  --region "$AWS_DEFAULT_REGION" --resolve-s3 --capabilities CAPABILITY_IAM

output() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
BUCKET=$(output ContractBucketName)
TABLE=$(output StatusTableName)
MACHINE=$(output StateMachineArn)
```

Allow up to 15 minutes after first enabling S3 versioning before uploading. This also allows the S3 EventBridge configuration to propagate. Then upload one valid and one deliberately invalid synthetic document:

```sh
aws s3 cp samples/fictional-agreement.json "s3://$BUCKET/incoming/fictional-agreement.json"
printf '%s\n' '{"id":"synthetic-invalid"}' | aws s3 cp - "s3://$BUCKET/incoming/invalid.json"
aws stepfunctions list-executions --state-machine-arn "$MACHINE" \
  --query 'executions[].{status:status,arn:executionArn}'
```

Copy each corresponding ARN from the list and substitute it below. Use `get-item` to confirm one `SUCCEEDED` item with an `outputKey` and one `FAILED` item with `INVALID_INPUT`. Check the success pointer with `aws s3 cp "s3://$BUCKET/$OUTPUT_KEY" -` after setting `OUTPUT_KEY` from the item. Executions may take time to appear and reach a terminal state.

```sh
EXECUTION_ARN='paste-execution-arn-here'
aws stepfunctions describe-execution --execution-arn "$EXECUTION_ARN"
aws dynamodb get-item --table-name "$TABLE" --consistent-read \
  --key "{\"executionId\":{\"S\":\"$EXECUTION_ARN\"}}"
```

When done, empty the **dedicated** stack bucket in the S3 console, including all versions and delete markers, then run `sam delete --stack-name "$STACK" --region "$AWS_DEFAULT_REGION"`. Do not empty unrelated buckets or shared SAM artifact storage.
