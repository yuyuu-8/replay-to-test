import { defineConfig } from '@playwright/test';

const stand = (name: string, port: number) => ({
  command: `pnpm --filter @rtt/${name} build && pnpm --filter @rtt/${name} preview`,
  url: `http://localhost:${port}`,
  timeout: 180_000,
  reuseExistingServer: !process.env.CI,
});

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  timeout: 90_000,
  use: { baseURL: 'http://localhost:4310', actionTimeout: 5_000 },
  webServer: [stand('demo', 4310), stand('demo-angular', 4320)],
});
