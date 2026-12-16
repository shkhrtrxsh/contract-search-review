import { agreements } from '../../fixtures/agreements.mjs';
import { startDev } from '../../scripts/dev.mjs';
import { createStore } from '../../server/opensearch.mjs';
import { testIndex } from './teardown.mjs';

const store = createStore({ index: testIndex() });
await store.seed(agreements);
await startDev({ store, reviewerKey: 'playwright-local-review' });
