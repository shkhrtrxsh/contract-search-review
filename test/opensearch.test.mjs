import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import * as repository from '../server/opensearch.mjs';
import * as api from '../server/index.mjs';
import { agreements } from '../fixtures/agreements.mjs';

const index = `contracts-test-${randomUUID()}`;
const reviewerKey = randomUUID();
const search = `query Search($input: SearchInput) {
  searchContracts(input: $input) { total contracts { id title type status } }
}`;
let store, server, endpoint;

before(async () => {
  store = repository.createStore({ index });
  await store.seed(agreements);
  server = api.createServer({ store, reviewerKey }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  endpoint = `http://127.0.0.1:${server.address().port}/graphql`;
});
after(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  const base = (process.env.OPENSEARCH_URL || 'http://127.0.0.1:9200').replace(/\/$/, '');
  if (store) await fetch(`${base}/${index}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) }).then(response => {
    assert.ok(response.ok || response.status === 404, 'temporary search index deleted');
  });
});

async function gql(query, variables, key) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key && { 'x-demo-reviewer-key': key }) },
    body: JSON.stringify({ query, variables }),
  });
  assert.equal(response.ok, true);
  return response.json();
}

test('GraphQL searches real OpenSearch across agreement bodies and both filters', async () => {
  const result = await gql(search, { input: { keyword: 'BREACH NOTICES', type: 'DPA', status: 'PENDING' } });
  assert.equal(result.errors, undefined);
  assert.deepEqual(result.data.searchContracts, { total: 1, contracts: [
    { id: 'AGR-001', title: 'Northstar Data Processing Addendum', type: 'DPA', status: 'PENDING' },
  ] });
  const nonmatch = await gql(search, { input: { keyword: 'breach notices', type: 'DPA', status: 'APPROVED' } });
  assert.deepEqual(nonmatch.data.searchContracts, { total: 0, contracts: [] });
});

const update = `mutation Review($id: ID!, $status: ReviewStatus!) {
  updateReviewStatus(id: $id, status: $status) { id status }
}`;

test('rejects review writes without the server-configured demo reviewer key', async () => {
  for (const key of [undefined, 'wrong-key']) {
    const denied = await gql(update, { id: 'AGR-001', status: 'APPROVED' }, key);
    assert.equal(denied.errors?.[0]?.extensions?.code, 'FORBIDDEN');
  }
  const state = await gql(search, { input: { keyword: 'Northstar' } });
  assert.equal(state.data.searchContracts.contracts[0].status, 'PENDING');
});

test('persists an authorized review in OpenSearch without reseeding over it', async () => {
  const updated = await gql(update, { id: 'AGR-001', status: 'APPROVED' }, reviewerKey);
  assert.equal(updated.errors, undefined);
  assert.deepEqual(updated.data.updateReviewStatus, { id: 'AGR-001', status: 'APPROVED' });
  assert.deepEqual(await store.seed(agreements), { inserted: 0, existing: 6 });
  const state = await gql(search, { input: { type: 'DPA', status: 'APPROVED' } });
  assert.deepEqual(state.data.searchContracts.contracts.map(({ id }) => id), ['AGR-001']);
  const unchanged = await gql(update, { id: 'AGR-001', status: 'APPROVED' }, reviewerKey);
  assert.deepEqual(unchanged.data?.updateReviewStatus, { id: 'AGR-001', status: 'APPROVED' });
});

test('returns a not-found error for a missing agreement', async () => {
  const missing = await gql(update, { id: 'AGR-999', status: 'PENDING' }, reviewerKey);
  assert.equal(missing.errors?.[0]?.extensions?.code, 'NOT_FOUND');
});
