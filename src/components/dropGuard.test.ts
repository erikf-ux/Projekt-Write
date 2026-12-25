import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cancelStrayDrops } from './dropGuard';

let remove: () => void;

beforeEach(() => {
  remove = cancelStrayDrops(window);
});
afterEach(() => {
  remove();
  document.body.replaceChildren();
});

/** Drags something of `type` over `target` and drops it; what was cancelled, and the effect shown. */
function drop(target: Element, type: string) {
  const dataTransfer = { types: [type], dropEffect: 'copy' };
  const cancelled = (['dragover', 'drop'] as const).map((kind) => {
    // jsdom has no DragEvent.
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  });
  return { cancelled, dropEffect: dataTransfer.dropEffect };
}

function element(html: string): Element {
  document.body.innerHTML = html;
  const first = document.body.firstElementChild;
  if (!first) throw new Error('no element');
  return first;
}

describe('drops nobody takes', () => {
  it('does not let the webview load a dropped link', () => {
    for (const html of ['<aside></aside>', '<button>x</button>', '<input type="checkbox">']) {
      expect(drop(element(html), 'text/uri-list')).toEqual({ cancelled: [true, true], dropEffect: 'none' });
    }
  });

  it('does not let the webview load a dropped file, not even over a text field', () => {
    expect(drop(element('<main></main>'), 'Files').cancelled).toEqual([true, true]);
    expect(drop(element('<textarea></textarea>'), 'Files').cancelled).toEqual([true, true]);
  });

  it('keeps the default of a text field, unless it takes no text', () => {
    expect(drop(element('<textarea></textarea>'), 'text/plain').cancelled).toEqual([false, false]);
    expect(drop(element('<input type="search">'), 'text/uri-list').cancelled).toEqual([false, false]);
    expect(drop(element('<textarea disabled></textarea>'), 'text/uri-list').cancelled).toEqual([true, true]);
    expect(drop(element('<input readonly>'), 'text/uri-list').cancelled).toEqual([true, true]);
  });

  it('leaves the effect to a target that takes the drop', () => {
    const target = element('<div></div>');
    target.addEventListener('dragover', (event) => {
      event.preventDefault();
    });
    expect(drop(target, 'text/plain').dropEffect).toBe('copy');
  });
});
