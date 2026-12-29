import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Where recordings and traces live. A disk is enough for a local tool; S3 would fit here too. */
export interface FileStore {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  deleteAll(prefix: string): Promise<void>;
  /** A directory on this machine for a run's input and output. */
  directory(key: string): Promise<string>;
}

export function diskStore(root: string): FileStore {
  // Keys are built from ids of ours only, never from request parameters as they are.
  const path = (key: string) => join(root, ...key.split('/').filter((part) => part !== '..'));
  return {
    async put(key, body) {
      await mkdir(dirname(path(key)), { recursive: true, mode: 0o700 });
      await writeFile(path(key), body, { mode: 0o600 });
    },
    get: (key) => readFile(path(key)).catch(() => null),
    deleteAll: (prefix) => rm(path(prefix), { recursive: true, force: true }),
    async directory(key) {
      await mkdir(path(key), { recursive: true, mode: 0o700 });
      return path(key);
    },
  };
}

/** Playwright names the folder after the test title, so the file has to be looked up. */
export async function findOutput(directory: string, name: string): Promise<string | null> {
  const files = await readdir(join(directory, 'out'), { recursive: true }).catch(() => []);
  const found = files.find((file) => file === name || file.endsWith(`/${name}`));
  return found ? join(directory, 'out', found) : null;
}
