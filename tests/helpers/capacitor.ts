import { vi } from 'vitest';
import type { HttpOptions, HttpResponse, PluginListenerHandle } from '@capacitor/core';

/**
 * A fake phone for the code that uses Capacitor in Node.
 * It stands in for the Capacitor packages: a test file replaces each package with this module,
 *
 *   vi.mock('@capacitor/app', () => import('../../helpers/capacitor'));
 *
 * then plays what the phone does (the SSO opening the app, the user closing the browser) with the functions below.
 * Call resetCapacitor() in a beforeEach: the fake keeps its listeners and its answers from one test to the next otherwise.
 */

type Listener = (event: any) => unknown;

/** The listeners the code has added, by event name: 'appUrlOpen' (App) or 'browserFinished' (Browser). */
const listeners: Record<string, Listener> = {};

async function addListener(eventName: string, listener: Listener): Promise<PluginListenerHandle> {
  listeners[eventName] = listener;
  return {
    remove: async () => {
      delete listeners[eventName];
    },
  };
}

/** @capacitor/app */
export const App = {
  addListener: vi.fn(addListener),
};

/** @capacitor/browser: the in-app browser. */
export const Browser = {
  open: vi.fn(async (_options: { url: string }) => {}),
  addListener: vi.fn(addListener),
};

/** @capacitor/core: the HTTP requests of the native layer. Each test gives the answer of the server. */
export const CapacitorHttp = {
  post: vi.fn(async (_options: HttpOptions): Promise<HttpResponse> => ({ status: 200, data: {}, headers: {}, url: '' })),
};

/** @capacitor/device: a phone on iOS, unless the test says otherwise. */
export const Device = {
  getInfo: vi.fn(async () => ({ platform: 'ios' })),
};

/** Puts the phone back as it was before the test: no listener, the default answers. */
export function resetCapacitor(): void {
  for (const eventName of Object.keys(listeners)) {
    delete listeners[eventName];
  }
  App.addListener.mockReset();
  Browser.open.mockReset();
  Browser.addListener.mockReset();
  CapacitorHttp.post.mockReset();
  Device.getInfo.mockReset();
}

/** The names of the events the code still listens to. */
export function activeListeners(): string[] {
  return Object.keys(listeners);
}

/** Waits until the code opens the in-app browser, and returns the URL it opened. */
export async function waitForBrowser(): Promise<string> {
  await vi.waitFor(() => {
    if (Browser.open.mock.calls.length === 0) {
      throw new Error('The in-app browser is not open yet');
    }
  });
  return Browser.open.mock.calls[0][0].url;
}

/** Does what the phone does when a link opens the app (the SSO redirecting to the app): calls the 'appUrlOpen' listener. */
export async function openAppUrl(url: string): Promise<void> {
  await listeners.appUrlOpen?.({ url });
}

/** Does what the phone does when the in-app browser closes: calls the 'browserFinished' listener. */
export async function closeBrowser(): Promise<void> {
  await listeners.browserFinished?.({});
}
