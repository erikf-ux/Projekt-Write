/**
 * Typing latency in the writing surface (section 6): shared by the
 * performance test and the test with the reference library.
 */
import { browser } from '@wdio/globals';
import { pageStack, watchHeap } from './devtools';

export const TYPING_TARGET_MS = 50;
/** Far above the target: only a hang or a gross regression fails on CI. */
export const TYPING_LIMIT_MS = 10 * TYPING_TARGET_MS;
/**
 * Longest a typing measurement may run: the longest one types for about
 * 30 s, and the script time limits are higher, so the stack can be taken
 * before WebdriverIO gives up.
 */
const WATCHDOG_MS = 75_000;

export function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? Number.NaN;
}

export function summary(values: number[]): string {
  const fixed = (value: number) => value.toFixed(1);
  return `median ${fixed(percentile(values, 0.5))} ms, 95 % ${fixed(percentile(values, 0.95))} ms, max ${fixed(Math.max(...values))} ms`;
}

/**
 * Types `text` at the end of the middle paragraph (rich text) or line
 * (source view), one key press after the other, and returns the latency of
 * each. In a code file (`surface` 'code', ADR 0044) it types where the
 * cursor already is, for instance after Ctrl+G.
 */
export async function measureTyping(
  id: string,
  text: string,
  surface: 'editor' | 'code' = 'editor',
): Promise<number[]> {
  // A page whose main thread never comes back (F-78, CI run 153) does not
  // even run the 5 s check above: then the stack is taken from outside.
  let timer: ReturnType<typeof setTimeout> | undefined;
  // In code files the heap is watched too (F-78, CI run 160: out of memory).
  const heap = surface === 'code' ? await watchHeap() : null;
  const watchdog = new Promise<'hung'>((resolve) => {
    timer = setTimeout(() => {
      resolve('hung');
    }, WATCHDOG_MS);
  });
  const measured = browser.execute(
    async (documentId: string, keys: string, kind: 'editor' | 'code') => {
      const panel = document.getElementById(`pw-panel-${documentId}`);
      const editor = [
        ...(panel?.querySelectorAll<HTMLElement>(
          kind === 'code' ? '[data-testid="code-editor"]' : '[data-testid="editor"]',
        ) ?? []),
      ].find((element) => element.getClientRects().length > 0);
      if (!editor) {
        throw new Error('no visible writing surface');
      }
      const frame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      /**
       * Resolves once the next frame has been drawn, or after 5 s without
       * a frame with what the page looks like then (a hidden window draws
       * none, F-78). The script returns instead of throwing: WebdriverIO
       * would repeat a failed script.
       */
      const drawn = (typed: number) =>
        new Promise<string | null>((resolve) => {
          const stalled = setTimeout(() => {
            const completion = document.querySelector('.cm-tooltip-autocomplete');
            resolve(
              `no frame drawn within 5 s after key ${String(typed)} (visibility ${document.visibilityState}, focus ${String(document.hasFocus())}, completion ${completion ? `open with ${String(completion.querySelectorAll('li').length)} entries` : 'closed'}, active ${document.activeElement?.className ?? 'none'})`,
            );
          }, 5_000);
          requestAnimationFrame(() => {
            const channel = new MessageChannel();
            channel.port1.onmessage = () => {
              clearTimeout(stalled);
              resolve(null);
            };
            channel.port2.postMessage(null);
          });
        });
      if (kind === 'code') {
        // CodeMirror puts its own cursor back into the page on focus.
        editor.focus();
      } else {
        const blocks = [...editor.querySelectorAll(':scope > p, :scope > [data-pw-line]')].filter(
          (block) => block.textContent.trim() !== '',
        );
        const target = blocks[Math.floor(blocks.length / 2)];
        if (!target) {
          throw new Error('no paragraph');
        }
        target.scrollIntoView({ block: 'center' });
        editor.focus();
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      await frame();
      await frame();

      // A quick typist: about 9 keys a second, a little longer after a
      // word, about a second after a sentence (so autosave runs in between).
      let seed = 7;
      const next = () => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
        return seed / 2_147_483_648;
      };
      const latencies: number[] = [];
      for (const character of keys) {
        const key = character === '\n' ? 'Enter' : character;
        const options = { key, bubbles: true, cancelable: true, composed: true };
        const start = performance.now();
        const active = document.activeElement ?? editor;
        // The same calls as the embedded WebDriver's key actions (ADR 0003).
        if (active.dispatchEvent(new KeyboardEvent('keydown', options))) {
          // eslint-disable-next-line @typescript-eslint/no-deprecated -- the path the WebDriver types on
          document.execCommand(key === 'Enter' ? 'insertParagraph' : 'insertText', false, character);
        }
        active.dispatchEvent(new KeyboardEvent('keyup', options));
        const stalled = await drawn(latencies.length + 1);
        if (stalled !== null) {
          return { latencies, stalled };
        }
        latencies.push(performance.now() - start);
        const pause = /[.!?;\n]/.test(character)
          ? 900 + next() * 300
          : character === ' '
            ? 120 + next() * 120
            : 70 + next() * 70;
        await sleep(Math.max(0, pause - (performance.now() - start)));
      }
      return { latencies, stalled: null };
    },
    id,
    text,
    surface,
  );
  const result = await Promise.race([measured, watchdog]).catch((error: unknown) => error as Error);
  clearTimeout(timer);
  const watched = heap ? `\nHeap: ${await heap.stop()}` : '';
  if (result instanceof Error) {
    throw new Error(`${result.message}${watched}\nDevTools: ${await pageStack()}`);
  }
  if (result === 'hung') {
    throw new Error(
      `the page did not answer for ${String(WATCHDOG_MS / 1000)} s while typing${watched}\nDevTools: ${await pageStack()}`,
    );
  }
  if (result.stalled !== null) {
    throw new Error(`${result.stalled}${watched}\nDevTools: ${await pageStack()}`);
  }
  if (watched !== '') {
    console.log(`typing in a code file:${watched}`);
  }
  return result.latencies;
}
