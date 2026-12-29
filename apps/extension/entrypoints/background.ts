import { Privacy } from '@rtt/recorder/privacy';
import {
  finishSession,
  pageOpened,
  putStep,
  removeStep,
  startSession,
} from '@rtt/recorder/session';
import type { ActiveRecording, Message, PageMessage, PopupMessage } from '../src/messages.ts';
import { store } from '../src/store.ts';

const ACTIVE = 'active';
const SCRIPT = 'recorder';
const FILE = 'content-scripts/recorder.js';
const DAY = 24 * 60 * 60 * 1000;

async function active(): Promise<ActiveRecording | undefined> {
  return (await chrome.storage.session.get(ACTIVE))[ACTIVE] as ActiveRecording | undefined;
}

async function unregister() {
  const known = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT] });
  if (known.length > 0) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT] });
}

async function stop() {
  await chrome.storage.session.remove(ACTIVE);
  await unregister();
  await chrome.action.setBadgeText({ text: '' });
}

async function start({ tabId, origin, privacy }: PopupMessage) {
  const previous = await active();
  if (previous) await store.delete(previous.id);
  await stop();
  await store.deleteOlderThan(Date.now() - DAY);

  const now = Date.now();
  const recording: ActiveRecording = {
    id: crypto.randomUUID(),
    tabId,
    origin,
    privacy,
    startedAt: now,
  };
  await store.save({
    id: recording.id,
    origin,
    privacy,
    createdAt: now,
    session: startSession(now),
  });
  await chrome.storage.session.set({ [ACTIVE]: recording });
  await chrome.scripting.registerContentScripts([
    {
      id: SCRIPT,
      js: [FILE],
      matches: [`${new URL(origin).protocol}//${new URL(origin).hostname}/*`],
      runAt: 'document_start',
      persistAcrossSessions: false,
    },
  ]);
  await chrome.action.setBadgeBackgroundColor({ color: '#d0342c' });
  await chrome.action.setBadgeText({ text: 'REC' });
  // A fresh load, so that the test and the recording start from the same state of the page.
  await chrome.tabs.reload(tabId);
}

async function fromPage(message: PageMessage, tabId: number | undefined) {
  const recording = await active();
  if (!recording || recording.tabId !== tabId) return null;
  const { id } = recording;
  const now = Date.now();
  switch (message.type) {
    case 'hello': {
      // The page does not know the mode yet when it introduces itself.
      const url = new Privacy(recording.privacy).url(message.page.url);
      await store.update(id, (old) => ({
        ...old,
        session: pageOpened(old.session, { ...message.page, url }, now),
      }));
      return { privacy: recording.privacy, startedAt: recording.startedAt };
    }
    case 'put':
      await store.update(id, (old) => ({
        ...old,
        session: putStep(old.session, message.step, now),
      }));
      return true;
    case 'remove':
      await store.update(id, (old) => ({
        ...old,
        session: removeStep(old.session, message.id),
      }));
      return true;
    case 'events':
      await store.addEvents(id, message.document, message.seq, message.events);
      return true;
    case 'finish': {
      const { pickedAt, ...details } = message.finish;
      await store.update(id, (old) => ({
        ...old,
        journal: finishSession(old.session, details, pickedAt),
      }));
      await stop();
      await chrome.tabs.create({ url: chrome.runtime.getURL(`/review.html?id=${id}`) });
      return true;
    }
    case 'cancel':
      await stop();
      await store.delete(id);
      return true;
  }
}

export default defineBackground(() => {
  // Two messages at once would read the same journal and lose one of the changes.
  let queue: Promise<unknown> = Promise.resolve();

  chrome.runtime.onMessage.addListener((message: Message, sender, reply) => {
    const work = (): Promise<unknown> =>
      message.type === 'start' ? start(message) : fromPage(message, sender.tab?.id);
    const done = queue.then(work);
    queue = done.catch(() => undefined);
    done.then(reply, (error: unknown) => {
      console.error(error);
      reply(null);
    });
    return true;
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void active().then((recording) => {
      if (recording?.tabId === tabId) return stop();
    });
  });
});
