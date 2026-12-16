# Contract Search & Review

A full-stack portfolio prototype using synthetic agreements. The React client calls a Node.js GraphQL API. OpenSearch indexes agreement text, filters document types and review statuses, and persists review updates. The optional AWS ingestion example is a separate workflow, not a live connection to the search index.

## Run locally

Requires Node.js 22, Docker, and Docker Compose.

```sh
npm ci
docker compose up -d --wait
npm run seed
DEMO_REVIEWER_KEY=review-local npm run dev
```

Open http://127.0.0.1:5173. Search for `indemnification` and try the type and status filters. To change a review status, enter the same demo key that you configured on the server. A wrong key is rejected by the mutation. Re-running the seed does not overwrite a review.

The API, Vite server, and OpenSearch are local-only. OpenSearch security is disabled for this loopback demo, and the shared review key is not production authentication. Do not expose this setup publicly or put customer contracts in it. Stop OpenSearch with `docker compose down` when finished.

## Verify

```sh
npm test
npm run test:integration           # needs running OpenSearch
npx playwright install chromium --no-shell
npm run test:e2e                   # real browser, GraphQL API, and OpenSearch
npm run build
(cd aws && python3 -B -m unittest discover -s tests -v)
```

## Optional AWS ingestion

See [the AWS runbook](aws/README.md). A versioned S3 upload triggers a Step Functions workflow via EventBridge. Lambda validates the object, S3 stores normalized JSON, and DynamoDB tracks execution status. The AWS path is verified locally with service stubs; no cloud stack was deployed. The validated output is ready for downstream indexing, but the workflow does not populate this demo’s OpenSearch index.

## Interview walkthrough

1. Explain why agreement body text is analyzed while the category and review state are exact-match filters.
2. Trace a React review change through the GraphQL mutation, server-side key check, and index refresh. Explain why reseeding preserves an existing review.
3. Trace a valid and invalid upload through the AWS workflow. Explain how you would connect validated output to indexing and what changes would be needed for production authentication and search isolation.
