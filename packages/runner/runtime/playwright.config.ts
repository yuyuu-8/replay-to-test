import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const { RTT_IN, RTT_OUT, RTT_BASE_URL, RTT_PROXY, RTT_SANDBOX } = process.env;

export default defineConfig({
  testDir: RTT_IN!,
  outputDir: `${RTT_OUT}/artifacts`,
  // A retry would hide exactly what we are looking for.
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 4_000 },
  reporter: [[fileURLToPath(new URL('./reporter.ts', import.meta.url))]],
  use: {
    baseURL: RTT_BASE_URL!,
    actionTimeout: 8_000,
    navigationTimeout: 15_000,
    trace: 'on',
    screenshot: 'on',
    ...(RTT_PROXY ? { proxy: { server: RTT_PROXY, bypass: '<-loopback>' } } : {}),
    launchOptions: { chromiumSandbox: RTT_SANDBOX === '1' },
  },
});
