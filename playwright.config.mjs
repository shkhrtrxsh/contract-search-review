import { randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

process.env.BROWSER_TEST_INDEX ||= `contracts-browser-${randomUUID()}`;

export default defineConfig({
  globalTeardown: './test/browser/teardown.mjs',
  testDir: './test/browser',
  use: { ...devices['Desktop Chrome'], channel: 'chromium', baseURL: 'http://127.0.0.1:5178' },
  webServer: {
    command: 'node test/browser/serve.mjs',
    url: 'http://127.0.0.1:5178',
    env: { WEB_PORT: '5178', API_PORT: '4018' },
  },
});
