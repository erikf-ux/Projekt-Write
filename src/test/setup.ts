import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { registerBuiltins } from '@/extensions/builtin';
import { sealRegistries } from '@/extensions/registries';

// The registries as `main.tsx` leaves them: the built-in entries, sealed.
// Each test file gets its own module instances, so its own registries.
registerBuiltins();
sealRegistries();

afterEach(() => {
  cleanup();
});

// jsdom has no matchMedia; the theme module needs it.
if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  });
}

// jsdom has no layout: scrolling into view is a no-op there.
Element.prototype.scrollIntoView = function scrollIntoView() {
  // Nothing to scroll in jsdom.
};

// jsdom has no ClipboardEvent; ProseMirror's pasteText and pasteHTML create one.
if (typeof globalThis.ClipboardEvent !== 'function') {
  class ClipboardEventStub extends Event {
    readonly clipboardData: DataTransfer | null = null;
  }
  Object.defineProperty(globalThis, 'ClipboardEvent', { configurable: true, value: ClipboardEventStub });
}

// jsdom has no layout for ranges either; CodeMirror measures text with them
// (code files, ADR 0044). Empty rectangles are enough without layout.
if (typeof Range.prototype.getClientRects !== 'function') {
  Range.prototype.getClientRects = function getClientRects() {
    const rects: DOMRect[] = [];
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null });
  };
}
if (typeof Range.prototype.getBoundingClientRect !== 'function') {
  Range.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return new DOMRect(0, 0, 0, 0);
  };
}
