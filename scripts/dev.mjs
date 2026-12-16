import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { createServer as createVite } from 'vite';
import { createServer as createApi } from '../server/index.mjs';

export async function startDev(options) {
  const port = Number(process.env.API_PORT || 4000);
  const api = createApi(options);
  const closeApi = () => new Promise((resolve, reject) => api.close(error => error ? reject(error) : resolve()));
  let web;
  api.listen(port, '127.0.0.1');
  await once(api, 'listening');
  try {
    web = await createVite();
    await web.listen();
    web.printUrls();
    console.log(`GraphQL: http://127.0.0.1:${port}/graphql`);
    return () => Promise.all([web.close(), closeApi()]);
  } catch (error) {
    await Promise.all([web?.close(), closeApi()]);
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await startDev();
}
