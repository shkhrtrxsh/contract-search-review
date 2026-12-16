import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSearch } from '../server/opensearch.mjs';

test('builds a keyword query with exact type and status filters', () => {
  const request = buildSearch({ keyword: '  breach notice ', type: 'DPA', status: 'PENDING' });
  assert.deepEqual(request.query.bool.must, [{ multi_match: {
    query: 'breach notice', fields: ['title^3', 'counterparty^2', 'body'], operator: 'and',
  } }]);
  assert.deepEqual(request.query.bool.filter, [{ term: { type: 'DPA' } }, { term: { status: 'PENDING' } }]);
});
