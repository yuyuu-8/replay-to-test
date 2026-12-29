import {
  describePage,
  Privacy,
  recordJournal,
  recordReplay,
  type PrivacyMode,
  type ReplayEvent,
} from '@rtt/recorder';
import type { PageMessage } from '../src/messages.ts';
import { HOST_TAG, isOurs, mountPanel } from '../src/panel.ts';

const FLUSH_EVERY = 1_000;
const MAX_CHUNK = 500;

export default defineContentScript({
  registration: 'runtime',
  matches: [],
  async main() {
    const send = <T>(message: PageMessage) => chrome.runtime.sendMessage<PageMessage, T>(message);
    const hello = await send<{ privacy: PrivacyMode; startedAt: number } | null>({
      type: 'hello',
      page: describePage(location.href),
    });
    if (!hello) return;

    const privacy = new Privacy(hello.privacy);
    const documentId = crypto.randomUUID();
    let events: ReplayEvent[] = [];
    let seq = 0;
    const flush = () => {
      if (events.length === 0) return;
      const batch = events;
      events = [];
      void send({ type: 'events', document: documentId, seq: seq++, events: batch });
    };

    // Every step goes out inside its own event handler: a click may be the last thing
    // this page does before it is unloaded.
    const stopJournal = recordJournal({
      privacy,
      ignore: isOurs,
      sink: {
        put: (step) => void send({ type: 'put', step }),
        remove: (id) => void send({ type: 'remove', id }),
      },
    });
    const stopReplay = recordReplay({
      privacy,
      blockSelector: HOST_TAG,
      emit(event) {
        events.push(event);
        if (events.length >= MAX_CHUNK) flush();
      },
    });
    const timer = setInterval(flush, FLUSH_EVERY);
    addEventListener('pagehide', flush);

    // From here on the page shows our own form, which is no part of the bug.
    let recording = true;
    const stop = () => {
      if (!recording) return;
      recording = false;
      stopJournal();
      stopReplay();
      clearInterval(timer);
      flush();
    };

    mountPanel({
      privacy,
      startedAt: hello.startedAt,
      onMark: stop,
      async onFinish(finish) {
        stop();
        await send({ type: 'finish', finish });
      },
      async onCancel() {
        stop();
        await send({ type: 'cancel' });
      },
    });
  },
});
