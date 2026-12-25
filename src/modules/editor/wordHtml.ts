/**
 * Lists in HTML of Word and Outlook (section 12: "Eingefügtes HTML
 * durchläuft das Editor-Schema").
 *
 * Word writes no `<ul>` and no `<ol>`: every item is a paragraph with a
 * `mso-list: l<list> level<n> lfo<use>` style, and its bullet or number is
 * text in a span marked `mso-list: Ignore`. Read as it is, "·      Milch"
 * would be a paragraph with a dot and six non-breaking spaces. Here such
 * paragraphs become real lists, nested by their level.
 */

const LIST_STYLE = /mso-list\s*:\s*l(\d+)\s+level(\d+)(?:\s+lfo(\d+))?/i;
const MARKER_STYLE = /mso-list\s*:\s*ignore/i;
/** `1.`, `12)`, `(3)`, `1.2.` or `4`; the last number counts. */
const DIGITS = /^\(?(?:\d+\.)*(\d+)[.)]?$/;
/** `a)`, `IV.`; a letter alone is a sign (`o`). */
const LETTERS = /^\(?([a-z]{1,7})[.)]$/i;
const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };

interface WordItem {
  element: HTMLElement;
  /** The list it belongs to: Word counts every list and every restart. */
  list: string;
  level: number;
  /** The bullet or number as Word shows it. */
  marker: string;
}

/** Takes the bullet or number out of a paragraph and returns it. */
function takeMarker(element: HTMLElement): string {
  let marker = '';
  for (const span of element.querySelectorAll<HTMLElement>('span[style]')) {
    if (MARKER_STYLE.test(span.getAttribute('style') ?? '')) {
      marker += span.textContent;
      span.remove();
    }
  }
  return marker.replace(/[\s\u00a0]+/g, ' ').trim();
}

/** The value of a Roman numeral in small letters. */
function romanValue(text: string): number {
  const values = Array.from(text, (letter) => ROMAN[letter] ?? 0);
  return values.reduce((sum, value, index) => sum + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

/** `type` and `start` of an `<ol>` whose first item has this number; null for a sign. */
function numbering(marker: string): { type: string; start: number } | null {
  const digits = DIGITS.exec(marker)?.[1];
  if (digits !== undefined) {
    return { type: '1', start: Number(digits) };
  }
  const letters = LETTERS.exec(marker)?.[1];
  if (letters === undefined) {
    return null;
  }
  const lower = letters.toLowerCase();
  const small = letters === lower;
  // `i)` and `ii)` are Roman; `c)` alone is the third letter.
  if (lower === 'i' || (lower.length > 1 && /^[ivxlcdm]+$/.test(lower))) {
    return { type: small ? 'i' : 'I', start: romanValue(lower) };
  }
  const start = Array.from(lower).reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 96, 0);
  return { type: small ? 'a' : 'A', start };
}

/** A sign that says something (`§ 1`, `Artikel 2`), not just a bullet. */
function hasWords(marker: string): boolean {
  return marker !== 'o' && /[\p{L}\p{N}]/u.test(marker);
}

function createList(document: Document, item: WordItem): HTMLElement {
  const numbers = numbering(item.marker);
  const list = document.createElement(numbers ? 'ol' : 'ul');
  if (numbers && numbers.type !== '1') {
    list.setAttribute('type', numbers.type);
  }
  if (numbers && numbers.start !== 1) {
    list.setAttribute('start', String(numbers.start));
  }
  return list;
}

/** Puts a run of list paragraphs into lists, in place of the first one. */
function buildLists(document: Document, items: readonly WordItem[]): void {
  const anchor = document.createComment('');
  items[0]?.element.before(anchor);
  const open: { level: number; key: string; list: HTMLElement }[] = [];
  for (const item of items) {
    const numbered = numbering(item.marker) !== null;
    const key = `${item.list} ${numbered ? 'numbers' : 'bullets'}`;
    // Deeper lists end here; one of the same level only if it is another list.
    let last = open.at(-1);
    while (last && (last.level > item.level || (last.level === item.level && last.key !== key))) {
      open.pop();
      last = open.at(-1);
    }
    if (!last || last.level < item.level) {
      const list = createList(document, item);
      const parent = last?.list.lastElementChild;
      if (parent) {
        parent.append(list);
      } else {
        anchor.before(list);
      }
      last = { level: item.level, key, list };
      open.push(last);
    }
    const entry = document.createElement('li');
    const paragraph = document.createElement('p');
    // What the list cannot show stays as text.
    paragraph.append(
      ...(!numbered && hasWords(item.marker) ? [`${item.marker} `] : []),
      ...item.element.childNodes,
    );
    entry.append(paragraph);
    last.list.append(entry);
    item.element.remove();
  }
  anchor.remove();
}

/** The HTML with real lists in place of Word's list paragraphs; other HTML unchanged. */
export function wordLists(html: string): string {
  if (!LIST_STYLE.test(html)) {
    return html;
  }
  const document = new DOMParser().parseFromString(html, 'text/html');
  const runs: WordItem[][] = [];
  let previous: HTMLElement | null = null;
  for (const element of document.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6')) {
    const style = LIST_STYLE.exec(element.getAttribute('style') ?? '');
    if (!style) {
      continue;
    }
    const marker = takeMarker(element);
    if (element.tagName !== 'P') {
      // A numbered heading keeps its number, as text: the app does not count headings.
      if (hasWords(marker)) {
        element.prepend(`${marker} `);
      }
      continue;
    }
    const item = {
      element,
      list: `${style[1] ?? ''} ${style[3] ?? ''}`,
      level: Number(style[2]),
      marker,
    };
    const run = runs.at(-1);
    if (run && previous !== null && previous.nextElementSibling === element) {
      run.push(item);
    } else {
      runs.push([item]);
    }
    previous = element;
  }
  for (const run of runs) {
    buildLists(document, run);
  }
  return document.body.innerHTML;
}
