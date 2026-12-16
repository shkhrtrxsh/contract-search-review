const SEARCH = `query Search($input: SearchInput!) {
  searchContracts(input: $input) { total contracts { id title counterparty type status body } }
}`;

const REVIEW = `mutation Review($id: ID!, $status: ReviewStatus!) {
  updateReviewStatus(id: $id, status: $status) { id status }
}`;

async function request(query, variables, { key, signal } = {}) {
  const response = await fetch('/graphql', {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json', ...(key && { 'x-demo-reviewer-key': key }) },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) {
    throw new Error('GraphQL API unavailable. Run the demo locally with npm run dev.');
  }
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error(errors[0].message);
  return data;
}

export async function searchContracts({ keyword, type, status }, signal) {
  const input = { keyword: keyword.trim() || null, type: type || null, status: status || null };
  return (await request(SEARCH, { input }, { signal })).searchContracts;
}

export async function saveReview(id, status, key) {
  return (await request(REVIEW, { id, status }, { key })).updateReviewStatus;
}
