import type { Assertion } from '@rtt/core';
import type { NewStep, PageOpened, PrivacyMode, ReplayEvent } from '@rtt/recorder';

export interface ActiveRecording {
  id: string;
  tabId: number;
  origin: string;
  privacy: PrivacyMode;
  startedAt: number;
}

export interface Finish {
  title: string;
  assertion: Assertion;
  /** Wall clock time when the tester clicked the wrong element. */
  pickedAt: number;
  viewport: { width: number; height: number };
  timezone: string;
}

/** From the page to the service worker. */
export type PageMessage =
  | { type: 'hello'; page: PageOpened }
  | { type: 'put'; step: NewStep }
  | { type: 'remove'; id: string }
  | { type: 'events'; document: string; seq: number; events: ReplayEvent[] }
  | { type: 'finish'; finish: Finish }
  | { type: 'cancel' };

/** From the popup to the service worker. */
export type PopupMessage = { type: 'start'; tabId: number; origin: string; privacy: PrivacyMode };

export type Message = PageMessage | PopupMessage;
