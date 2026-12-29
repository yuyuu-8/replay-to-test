import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';

const ROOT = fileURLToPath(new URL('../../server', import.meta.url));

export interface Server {
  url: string;
  key: string;
  stop: () => Promise<void>;
}

/** The real server with an empty database of its own. */
export async function startServer(port: number): Promise<Server> {
  const data = await mkdtemp(join(tmpdir(), 'rtt-server-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), RTT_DATA: data },
  });
  let log = '';
  const key = await new Promise<string>((resolve, reject) => {
    const read = (chunk: Buffer) => {
      log += chunk.toString();
      const found = /extension: (\S+)/.exec(log)?.[1];
      if (found) resolve(found);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', () => reject(new Error(log)));
  });
  return {
    url: `http://localhost:${port}`,
    key,
    async stop() {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await exited;
      await rm(data, { recursive: true });
    },
  };
}

/** Points the extension at the server and logs in to its site. */
export async function connect(
  context: BrowserContext,
  extensionId: string,
  { url, key }: Server,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await page.getByText('Server').click();
  await page.getByLabel('Address').fill(url);
  await page.getByLabel('Access key').fill(key);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Access key')).toBeHidden();
  await page.goto(`${url}/login?key=${key}`);
  return page;
}
