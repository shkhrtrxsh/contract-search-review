export function testIndex() {
  const index = process.env.BROWSER_TEST_INDEX;
  if (!/^contracts-browser-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(index)) {
    throw new Error('Missing or invalid temporary browser index name.');
  }
  return index;
}

export default async function teardown() {
  const url = (process.env.OPENSEARCH_URL || 'http://127.0.0.1:9200').replace(/\/$/, '');
  const response = await fetch(`${url}/${testIndex()}`, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  if (!response.ok && response.status !== 404) throw new Error(`Browser test index cleanup failed: ${response.status}`);
}
