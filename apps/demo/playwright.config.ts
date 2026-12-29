import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4310', actionTimeout: 5_000 },
  expect: { timeout: 3_000 },
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://localhost:4310',
    reuseExistingServer: !process.env.CI,
  },
});
