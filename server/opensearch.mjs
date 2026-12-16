export function buildSearch({ keyword, type, status } = {}) {
  const text = keyword?.trim();
  const filter = [type && { term: { type } }, status && { term: { status } }].filter(Boolean);
  return {
    size: 50,
    track_total_hits: true,
    sort: text ? ['_score', { id: 'asc' }] : [{ id: 'asc' }],
    query: { bool: {
      must: text ? [{ multi_match: {
        query: text, fields: ['title^3', 'counterparty^2', 'body'], operator: 'and',
      } }] : [],
      filter,
    } },
  };
}

const mapping = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: { dynamic: 'strict', properties: {
    id: { type: 'keyword' }, title: { type: 'text' }, counterparty: { type: 'text' },
    type: { type: 'keyword' }, status: { type: 'keyword' }, body: { type: 'text' },
  } },
};

export class SearchError extends Error {
  constructor(status, cause) {
    super(`OpenSearch request failed (HTTP ${status})`, { cause });
    this.status = status;
  }
}

export function createStore({
  url = process.env.OPENSEARCH_URL || 'http://127.0.0.1:9200',
  index = process.env.OPENSEARCH_INDEX || 'contracts-demo',
} = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(index)) throw new Error('Invalid OpenSearch index name.');
  const base = `${url.replace(/\/$/, '')}/${index}`;

  async function request(path = '', { method = 'GET', body, ndjson = false } = {}) {
    const response = await fetch(`${base}${path}`, {
      method, signal: AbortSignal.timeout(5000),
      ...(body !== undefined && {
        headers: { 'content-type': ndjson ? 'application/x-ndjson' : 'application/json' },
        body: ndjson ? body : JSON.stringify(body),
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new SearchError(response.status, payload.error);
    return payload;
  }

  return {
    async seed(documents) {
      try {
        await request('', { method: 'PUT', body: mapping });
      } catch (error) {
        if (error.cause?.type !== 'resource_already_exists_exception') throw error;
      }
      const body = documents.flatMap(doc => [JSON.stringify({ create: { _id: doc.id } }), JSON.stringify(doc)]).join('\n') + '\n';
      const { items } = await request('/_bulk?refresh=wait_for', { method: 'POST', body, ndjson: true });
      for (const { create } of items) {
        if (create.status !== 201 && create.status !== 409) throw new SearchError(create.status, create.error);
      }
      return { inserted: items.filter(item => item.create.status === 201).length, existing: items.filter(item => item.create.status === 409).length };
    },
    async search(input) {
      const { hits } = await request('/_search', { method: 'POST', body: buildSearch(input) });
      return { total: hits.total.value, contracts: hits.hits.map(hit => hit._source) };
    },
    async updateStatus(id, status) {
      const result = await request(`/_update/${encodeURIComponent(id)}?refresh=wait_for&_source=true`, {
        method: 'POST', body: { doc: { status } },
      });
      return result.get._source;
    },
  };
}
