import type { PrivacyMode } from '@rtt/recorder';
import type { PopupMessage } from '../../src/messages.ts';
import { readServer, saveServer } from '../../src/server.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const pattern = (url: URL) => `${url.protocol}//${url.hostname}/*`;

async function currentTab(): Promise<chrome.tabs.Tab | undefined> {
  // Tests open the popup as a normal tab and name the page to record.
  const forced = new URLSearchParams(location.search).get('tab');
  if (forced) return chrome.tabs.get(Number(forced));
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

const tab = currentTab();

$('start').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  const { id: tabId, url } = (await tab) ?? {};
  if (!tabId || !url?.startsWith('http')) {
    $('error').textContent = 'Open the site with the bug first: this page cannot be recorded.';
    return;
  }
  const page = new URL(url);
  if (!(await chrome.permissions.request({ origins: [pattern(page)] }))) {
    $('error').textContent = 'Recording needs access to this site.';
    return;
  }
  const privacy = $<HTMLSelectElement>('privacy').value as PrivacyMode;
  await chrome.runtime.sendMessage<PopupMessage>({
    type: 'start',
    tabId,
    origin: page.origin,
    privacy,
  });
  window.close();
});

void readServer().then(({ url, token }) => {
  $<HTMLInputElement>('url').value = url;
  $<HTMLInputElement>('token').value = token;
});

$('server').addEventListener('submit', async (event) => {
  event.preventDefault();
  const url = $<HTMLInputElement>('url').value;
  // Without this permission the browser would treat the upload as a cross-site request.
  if (!(await chrome.permissions.request({ origins: [pattern(new URL(url))] }))) return;
  await saveServer({ url, token: $<HTMLInputElement>('token').value.trim() });
  $('server').closest('details')!.open = false;
});
