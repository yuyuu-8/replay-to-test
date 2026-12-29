import type { Journal } from '@rtt/core';
import type { ReplayEvent } from '@rtt/recorder';

export interface ServerSettings {
  url: string;
  token: string;
}

const KEY = 'server';
const DEFAULTS: ServerSettings = { url: 'http://localhost:4300', token: '' };

export async function readServer(): Promise<ServerSettings> {
  const saved = (await chrome.storage.local.get(KEY))[KEY] as ServerSettings | undefined;
  return saved ?? DEFAULTS;
}

export async function saveServer(settings: ServerSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: settings });
}

export interface RecordingFile {
  journal: Journal;
  events: ReplayEvent[];
}

const gzip = (text: string) =>
  new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();

/** Returns the address of the recording's page. */
export async function upload(file: RecordingFile): Promise<string> {
  const { url, token } = await readServer();
  const response = await fetch(new URL('/api/recordings', url), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
    },
    body: await gzip(JSON.stringify(file)),
  });
  if (response.status === 401) throw new Error('The server did not accept the access key');
  if (!response.ok) throw new Error(`The server answered with an error ${response.status}`);
  const { id } = (await response.json()) as { id: string };
  return new URL(`/recordings/${id}`, url).href;
}
