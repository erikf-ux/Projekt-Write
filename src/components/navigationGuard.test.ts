import { describe, expect, it } from 'vitest';
import { refuseOtherPages } from './navigationGuard';

/** A window at `address` whose navigation is asked to go to `url`; whether it was cancelled. */
function cancelled(address: string, url: string): boolean {
  const navigation = new EventTarget();
  const { protocol, host } = new URL(address);
  refuseOtherPages({ navigation, location: { protocol, host } } as unknown as Window);
  const event = new Event('navigate', { cancelable: true });
  Object.defineProperty(event, 'destination', { value: { url } });
  navigation.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('refuseOtherPages', () => {
  it('cancels the way to every other address', () => {
    for (const url of [
      'https://example.org/',
      'http://127.0.0.1:1420/',
      'https://tauri.localhost/',
      'http://pwmedia.localhost/x',
      'file:///C:/Brief.html',
      'data:text/html,x',
    ]) {
      expect(cancelled('http://tauri.localhost/', url), url).toBe(true);
    }
    expect(cancelled('tauri://localhost/', 'tauri://example.org/')).toBe(true);
  });

  it('lets the app load itself again', () => {
    expect(cancelled('http://tauri.localhost/', 'http://tauri.localhost/#x')).toBe(false);
    expect(cancelled('tauri://localhost/', 'tauri://localhost/index.html')).toBe(false);
  });

  it('does without the Navigation API', () => {
    expect(() => {
      refuseOtherPages({ location: { protocol: 'tauri:', host: 'localhost' } } as unknown as Window)();
    }).not.toThrow();
  });
});
