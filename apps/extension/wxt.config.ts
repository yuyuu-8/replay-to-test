import { defineConfig } from 'wxt';

// Playwright cannot accept Chrome's permission prompt, so the test build gets the demo site upfront.
const test = process.env.RTT_TEST === '1';

export default defineConfig({
  outDir: test ? '.output/test' : '.output',
  manifest: {
    name: 'Replay to Test',
    description: 'Record a bug and get a Playwright test that reproduces it.',
    permissions: ['scripting', 'storage', 'activeTab', 'unlimitedStorage'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    ...(test ? { host_permissions: ['http://localhost/*'] } : {}),
  },
});
