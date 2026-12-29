import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const { RTT_IN, RTT_OUT, RTT_BASE_URL, RTT_PROXY, RTT_SANDBOX, RTT_QUICK } = process.env;

export default defineConfig({
  testDir: RTT_IN!,
  outputDir: `${RTT_OUT}/artifacts`,
  // A retry would hide exactly what we are looking for.
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: RTT_QUICK ? 2_000 : 4_000 },
  reporter: [[fileURLToPath(new URL('./reporter.ts', import.meta.url))]],
  use: {
    baseURL: RTT_BASE_URL!,
    actionTimeout: RTT_QUICK ? 2_500 : 8_000,
    navigationTimeout: 15_000,
    // Quick runs keep no files, so there is nothing to record them for.
    trace: RTT_QUICK ? 'off' : 'on',
    screenshot: RTT_QUICK ? 'off' : 'on',
    ...(RTT_PROXY ? { proxy: { server: RTT_PROXY, bypass: '<-loopback>' } } : {}),
    launchOptions: { chromiumSandbox: RTT_SANDBOX === '1' },
  },
});
