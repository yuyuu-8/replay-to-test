import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  timeout: 90_000,
  use: { baseURL: 'http://localhost:4310', actionTimeout: 5_000 },
  webServer: {
    command: 'pnpm --filter @rtt/demo build && pnpm --filter @rtt/demo preview',
    url: 'http://localhost:4310',
    reuseExistingServer: !process.env.CI,
  },
});
