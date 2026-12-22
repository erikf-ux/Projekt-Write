/**
 * The indentation of a code file (ADR 0044, decision 4): the file decides,
 * else the language. Like VS Code, the guess compares lines indented with
 * a tab against lines indented with spaces and, for spaces, takes the most
 * common step between neighbouring lines.
 */
import type { CodeLanguage } from '@/types/generated/CodeLanguage';
import type { Indentation } from './codeSurface';

/** Lines looked at; enough for a sure guess, quick for long files. */
const SAMPLE_LINES = 10_000;

/** Width a tab is shown with. */
export const TAB_WIDTH = 4;

/** The indentation of a new or flat file, by the custom of its language. */
export function defaultIndentation(language: CodeLanguage): Indentation {
  switch (language) {
    case 'go':
      return { unit: 'tab', size: TAB_WIDTH };
    case 'javascript':
    case 'typescript':
    case 'json':
    case 'yaml':
    case 'html':
    case 'xml':
    case 'css':
    case 'scss':
    case 'ruby':
    case 'lua':
      return { unit: 'spaces', size: 2 };
    default:
      return { unit: 'spaces', size: 4 };
  }
}

/** The indentation `text` uses; `fallback` if it has no indented lines. */
export function detectIndentation(text: string, fallback: Indentation): Indentation {
  let tabs = 0;
  let spaces = 0;
  const steps = new Map<number, number>();
  let previous = 0;
  let start = 0;
  for (let line = 0; line < SAMPLE_LINES && start <= text.length; line += 1) {
    const end = text.indexOf('\n', start);
    const stop = end === -1 ? text.length : end;
    let width = 0;
    while (start + width < stop && text[start + width] === ' ') {
      width += 1;
    }
    const first = text[start + width];
    const blank = start + width >= stop || first === '\r';
    if (!blank) {
      if (width === 0 && first === '\t') {
        tabs += 1;
        previous = 0;
      } else {
        if (width > 0) {
          spaces += 1;
        }
        const step = Math.abs(width - previous);
        // A step of one is a comment's star or an alignment, not a level.
        if (step >= 2 && step <= 8) {
          steps.set(step, (steps.get(step) ?? 0) + 1);
        }
        previous = width;
      }
    }
    if (end === -1) {
      break;
    }
    start = end + 1;
  }
  if (tabs === 0 && spaces === 0) {
    return fallback;
  }
  if (tabs > spaces) {
    return { unit: 'tab', size: TAB_WIDTH };
  }
  let best = 0;
  let bestCount = 0;
  for (const [step, count] of [...steps].sort((a, b) => a[0] - b[0])) {
    if (count > bestCount) {
      best = step;
      bestCount = count;
    }
  }
  if (best === 0) {
    return fallback.unit === 'spaces' ? fallback : { unit: 'spaces', size: 4 };
  }
  return { unit: 'spaces', size: best };
}
