import { createServer as createHttpServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createHandler } from 'graphql-http/lib/use/http';
import { schema, createResolvers } from './graphql.mjs';
import { createStore } from './opensearch.mjs';

export function createServer({ store = createStore(), reviewerKey = process.env.DEMO_REVIEWER_KEY } = {}) {
  const handler = createHandler({
    schema,
    rootValue: createResolvers(store, reviewerKey),
    context: request => ({ suppliedKey: request.headers['x-demo-reviewer-key'] }),
  });
  return createHttpServer((req, res) => {
    if (req.url?.split('?')[0] === '/graphql') return handler(req, res);
    res.writeHead(404).end();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.API_PORT || 4000);
  createServer().listen(port, '127.0.0.1', () => console.log(`GraphQL: http://127.0.0.1:${port}/graphql`));
}
