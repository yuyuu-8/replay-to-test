import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4320', actionTimeout: 5_000 },
  expect: { timeout: 3_000 },
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://localhost:4320',
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
  },
});
