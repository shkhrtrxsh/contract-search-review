import { agreements } from '../fixtures/agreements.mjs';
import { createStore } from '../server/opensearch.mjs';

try {
  const { inserted, existing } = await createStore().seed(agreements);
  console.log(`Synthetic agreements: ${inserted} inserted, ${existing} already present (reviews preserved).`);
} catch (error) {
  console.error('Seed failed. Check that OpenSearch is running.', error);
  process.exitCode = 1;
}
