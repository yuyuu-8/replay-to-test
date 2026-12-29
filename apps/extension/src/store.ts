import type { Journal } from '@rtt/core';
import type { PrivacyMode, ReplayEvent, SessionState } from '@rtt/recorder';
import { openDB, type DBSchema } from 'idb';

export interface StoredRecording {
  id: string;
  origin: string;
  privacy: PrivacyMode;
  createdAt: number;
  session: SessionState;
  /** Set once the tester has pointed at the problem. */
  journal?: Journal;
}

interface Schema extends DBSchema {
  recordings: { key: string; value: StoredRecording };
  chunks: { key: [string, string, number]; value: ReplayEvent[] };
}

// IndexedDB and not the worker's memory: Chrome stops an idle worker after 30 seconds.
const db = openDB<Schema>('replay-to-test', 1, {
  upgrade(database) {
    database.createObjectStore('recordings', { keyPath: 'id' });
    database.createObjectStore('chunks');
  },
});

const chunksOf = (id: string) => IDBKeyRange.bound([id], [id, []]);

export const store = {
  get: async (id: string) => (await db).get('recordings', id),
  save: async (recording: StoredRecording) => (await db).put('recordings', recording),

  async update(id: string, change: (old: StoredRecording) => StoredRecording): Promise<void> {
    const tx = (await db).transaction('recordings', 'readwrite');
    const old = await tx.store.get(id);
    if (old) await tx.store.put(change(old));
    await tx.done;
  },

  async addEvents(id: string, document: string, seq: number, events: ReplayEvent[]) {
    await (await db).put('chunks', events, [id, document, seq]);
  },

  async events(id: string): Promise<ReplayEvent[]> {
    const chunks = await (await db).getAll('chunks', chunksOf(id));
    return chunks.flat().sort((a, b) => a.timestamp - b.timestamp);
  },

  async delete(id: string): Promise<void> {
    const tx = (await db).transaction(['recordings', 'chunks'], 'readwrite');
    await tx.objectStore('recordings').delete(id);
    await tx.objectStore('chunks').delete(chunksOf(id));
    await tx.done;
  },

  async deleteOlderThan(time: number, except?: string): Promise<void> {
    for (const { id, createdAt } of await (await db).getAll('recordings')) {
      if (createdAt < time && id !== except) await store.delete(id);
    }
  },
};
