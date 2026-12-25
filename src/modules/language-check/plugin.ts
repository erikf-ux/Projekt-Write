/**
 * The language check in the editor (section 14, ADR 0025).
 *
 * - **Checking:** after a pause in typing, never in the input event, the
 *   paragraphs without a cached result go to Rust in batches, the ones near
 *   the cursor first. Results are cached by document, language and text;
 *   unchanged paragraphs keep their node and need no work.
 * - **Underlines:** spelling and context red and wavy, grammar and
 *   punctuation blue and dashed (`editor.css`). An edited paragraph loses
 *   its underlines until it is checked again.
 * - **Autocorrect:** when a word is finished (space, punctuation, Enter),
 *   never during a composition, Rust decides with the uniqueness rule. The
 *   answer comes later and is dropped when the word has changed. A
 *   correction is its own undo step and briefly marked; `Ctrl + Z` brings
 *   the typed word back and records the correction as rejected, unless
 *   further steps take the word back as well (ADR 0046).
 */
import { Extension, getChangedRanges } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { call } from '@/services/ipc';
import type { AutocorrectRequest } from '@/types/generated/AutocorrectRequest';
import type { CheckedText } from '@/types/generated/CheckedText';
import type { Finding } from '@/types/generated/Finding';
import type { Span } from '@/types/generated/Span';
import type { TextStart } from '@/types/generated/TextStart';
import { blockText, finishedWord, insideOpenCode, type BlockText, type CheckPart } from './extract';
import { ResultCache } from './resultCache';
import { checkSettings, documentLanguage, useLanguage } from './languageStore';

/** Pause after typing before paragraphs are checked. */
export const CHECK_DELAY_MS = 400;
/** How long a correction stays marked. */
export const FLASH_MS = 1500;
/** Characters of a text that show its language. */
const LANGUAGE_TEXT = 1000;
/** How far before a short paragraph a longer one shows its language. */
const LOOK_BACK = 5000;
/** Pause after `baum.` until the full stop counts as the end of the word. */
export const WORD_PAUSE_MS = 800;
/** Pause after `Ctrl + Z` until a correction counts as rejected. */
export const UNDO_PAUSE_MS = 1000;
/** Corrections to follow: `Ctrl + Z` reaches back about as far. */
const CORRECTIONS_LIMIT = 200;
const BATCH_TEXTS = 60;
const BATCH_CHARS = 30_000;
const CACHE_LIMIT = 40_000;
/** Characters that finish a word. */
const WORD_END = /^[\s,;!?)\]}"»«›‹“”‘…]$/u;
/**
 * Characters that finish a word only if nothing follows them directly:
 * `haus.de`, `https://` and `doesn't` go on. The word is asked at the next
 * character of `WORD_END` or after a pause.
 */
const MAYBE_WORD_END = /^[.:'’]$/;
/** What makes `haus.` an address after all: `haus.de`, `haus.2`. */
const ADDRESS_GOES_ON = /^[\p{Ll}\p{N}/\\_@-]/u;

export interface FindingSpec {
  finding: Finding;
  /** The language the text was checked in. */
  language: string;
  /** Where in the document the finding starts and ends. */
  from: number;
  to: number;
}

interface Pending {
  id: number;
  from: number;
  to: number;
  word: string;
}

interface Correction {
  id: number;
  from: number;
  to: number;
  original: string;
  correction: string;
  /**
   * `restored`: Ctrl+Z brought the typed word back; the next one may take
   * the word itself back. `rejected`: the typed word stayed, to be recorded.
   */
  state: 'standing' | 'restored' | 'rejected';
}

interface LanguageState {
  decorations: DecorationSet;
  pending: Pending[];
  /** What was corrected, the last one at the end. */
  corrections: Correction[];
  flash: { from: number; to: number } | null;
}

type Meta =
  | { kind: 'refresh'; decorations: DecorationSet }
  | { kind: 'pending'; pending: Pending }
  | { kind: 'drop'; id: number }
  | { kind: 'corrected'; correction: Correction }
  | { kind: 'withdrawn'; id: number }
  | { kind: 'unflash' }
  | { kind: 'settled' }
  | { kind: 'rejected' };

export const languageCheckKey = new PluginKey<LanguageState>('languageCheck');

/** Results by document, language and text. */
const cache = new ResultCache<CheckedText>(CACHE_LIMIT);

/** Forgets every cached result (tests). */
export function clearCheckCache(): void {
  cache.clear();
}

function cacheKey(
  documentKey: string,
  epoch: number,
  { language, text }: CheckPart,
  inherit: string | null,
  start: TextStart | null,
): string {
  return [documentKey, String(epoch), language ?? '', inherit ?? '', start ?? '', text].join('\u0001');
}

/** Rust detects paragraphs from this many letters on (`detect.rs`). */
const DETECT_LETTERS = 40;

/** A paragraph too short to be detected: it inherits a language. */
function isShort(text: string): boolean {
  return (text.match(/\p{L}/gu) ?? []).length < DETECT_LETTERS;
}

interface VisitedPart {
  part: CheckPart;
  /** Position of the paragraph. */
  position: number;
  node: ProseMirrorNode;
  key: string;
  /** The language of the paragraph before, for a short paragraph. */
  inherit: string | null;
  /** What stands before a text that need not start with a capital. */
  start: TextStart | null;
  checked: CheckedText | undefined;
}

/** Blocks whose text is often no sentence. */
const FRAGMENT_PARENTS = new Set(['listItem', 'taskItem', 'tableCell', 'tableHeader']);

/** `before`: the text of the paragraph before, `first`: whether the block is the first in its parent. */
function startOf(
  part: CheckPart,
  before: string,
  parent: ProseMirrorNode | null,
  first: boolean,
): TextStart | null {
  if (part.offset > 0 || (first && FRAGMENT_PARENTS.has(parent?.type.name ?? '')) || /[:;]$/.test(before)) {
    return 'fragment';
  }
  return before.endsWith(',') ? 'comma' : null;
}

/**
 * Walks the checked parts of a document in order. A short unmarked part
 * inherits the language its predecessor was checked in (section 14: "Sehr
 * kurze Absätze erben die Sprache"); it is part of the cache key, so the
 * result is the same for the same text after the same language. Longer
 * parts are detected by Rust and need no predecessor.
 *
 * Short parts at the beginning, such as a title, have no predecessor: they
 * inherit from the first longer part. While that one is not checked yet they
 * are left out, so that a title is not marked in the wrong language first.
 */
function walkParts(
  doc: ProseMirrorNode,
  documentKey: string,
  epoch: number,
  visit: (visited: VisitedPart) => void,
): void {
  const detect = checkSettings().detect;
  let previous: string | null = null;
  let before = '';
  const pass = (
    item: Pick<VisitedPart, 'part' | 'position' | 'node' | 'start'>,
    short: boolean,
  ): VisitedPart => {
    const { part, start } = item;
    const inherit = short ? previous : null;
    const key = cacheKey(documentKey, epoch, part, inherit, start);
    const checked = cache.get(key);
    if (checked && !part.language) {
      previous = checked.language;
    }
    const visited = { ...item, key, inherit, checked };
    visit(visited);
    return visited;
  };
  // The short parts at the beginning, until a longer one was found.
  let title: Pick<VisitedPart, 'part' | 'position' | 'node' | 'start'>[] | null = detect ? [] : null;
  doc.descendants((node, pos, parent, index) => {
    if (!node.isTextblock) {
      return true;
    }
    const block = blockText(node);
    for (const part of block?.parts ?? []) {
      const item = { part, position: pos, node, start: startOf(part, before, parent, index === 0) };
      const short = detect && !part.language && isShort(part.text);
      if (title && short) {
        title.push(item);
        continue;
      }
      const { checked } = pass(item, short);
      if (title && !part.language) {
        const waiting = title;
        title = null;
        if (checked) {
          for (const early of waiting) {
            pass(early, true);
          }
          previous = checked.language;
        }
      }
    }
    // Empty paragraphs often stand after the salutation of a letter.
    before = block?.text.trimEnd() || before;
    return false;
  });
  // Nothing but short parts.
  for (const early of title ?? []) {
    pass(early, true);
  }
}

/**
 * The text that shows the language of a word in `part`, so that it is
 * corrected in the language the check uses: the part itself, or for a short
 * part the last longer one before it, at the beginning of the document the
 * first one after it. The end of a long text is enough.
 */
function languageText(doc: ProseMirrorNode, position: number, block: BlockText, part: CheckPart): string {
  const parts: CheckPart[] = [];
  if (isShort(part.text)) {
    doc.nodesBetween(Math.max(0, position - LOOK_BACK), position, (node) => {
      parts.push(...(blockText(node)?.parts ?? []));
      return !node.isTextblock;
    });
    parts.push(...block.parts.slice(0, block.parts.indexOf(part)));
  }
  const isLong = (other: CheckPart) => !other.language && !isShort(other.text);
  let long = parts.reverse().find(isLong);
  if (!long && isShort(part.text) && position <= LOOK_BACK) {
    const after = position + (doc.nodeAt(position)?.nodeSize ?? 0);
    doc.nodesBetween(after, Math.min(doc.content.size, after + LOOK_BACK), (node) => {
      long ??= (blockText(node)?.parts ?? []).find(isLong);
      return !node.isTextblock && !long;
    });
  }
  // Half a character at the cut would be no valid text for Rust.
  return (long ?? part).text.slice(-LANGUAGE_TEXT).replace(/^[\uDC00-\uDFFF]/, '');
}

const KIND_CLASS: Record<Finding['kind'], string> = {
  spelling: 'pw-check pw-check-spelling',
  context: 'pw-check pw-check-context',
  grammar: 'pw-check pw-check-grammar',
  punctuation: 'pw-check pw-check-punctuation',
};

/** The decorations of every checked paragraph whose result is cached. */
function buildDecorations(doc: ProseMirrorNode, documentKey: string, epoch: number): DecorationSet {
  const ignored = useLanguage.getState().ignored;
  const decorations: Decoration[] = [];
  walkParts(doc, documentKey, epoch, ({ part, position: pos, node, checked }) => {
    if (!checked) {
      return;
    }
    const base = pos + 1 + part.offset;
    for (const finding of checked.findings) {
      const from = base + finding.start;
      const to = base + finding.end;
      if (to <= from || to > pos + node.nodeSize - 1) {
        continue;
      }
      if (finding.kind === 'spelling' && ignored.has(doc.textBetween(from, to))) {
        continue;
      }
      const spec: FindingSpec = { finding, language: checked.language, from, to };
      decorations.push(
        Decoration.inline(
          from,
          to,
          { class: KIND_CLASS[finding.kind], 'data-check-rule': finding.rule },
          { ...spec, inclusiveStart: false, inclusiveEnd: false },
        ),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * Maps a range so that it grows with text typed at its edges: the text
 * comparison afterwards then tells whether the word is still the same.
 */
function mapRange<T extends { from: number; to: number }>(range: T, tr: Transaction): T | null {
  const from = tr.mapping.map(range.from, -1);
  const to = tr.mapping.map(range.to, 1);
  return to < from ? null : { ...range, from, to };
}

/**
 * Follows the corrections through a change. Ctrl+Z on one brings the typed
 * word back, Ctrl+Y the correction. Any other change after Ctrl+Z means that
 * the typed word was meant; a word that goes too says nothing.
 */
function followCorrections(corrections: Correction[], tr: Transaction): Correction[] {
  // prosemirror-history marks its transactions with this key.
  const history = tr.getMeta('history$') as { redo: boolean } | undefined;
  return corrections.flatMap((correction): Correction[] => {
    const next = mapRange(correction, tr);
    if (!next || next.from === next.to) {
      return [];
    }
    const text = tr.doc.textBetween(next.from, next.to);
    if (!history) {
      return [next.state === 'restored' ? { ...next, state: 'rejected' } : next];
    }
    if (next.state === 'standing' && !history.redo && text === next.original) {
      return [{ ...next, state: 'restored' }];
    }
    if (next.state === 'restored' && history.redo && text === next.correction) {
      return [{ ...next, state: 'standing' }];
    }
    return [next];
  });
}

function applyState(tr: Transaction, value: LanguageState): LanguageState {
  const meta = tr.getMeta(languageCheckKey) as Meta | undefined;
  let next = value;
  if (tr.docChanged) {
    let decorations = value.decorations.map(tr.mapping, tr.doc);
    // An edited paragraph loses its underlines until it is checked again.
    for (const { newRange } of getChangedRanges(tr)) {
      const from = Math.max(0, Math.min(newRange.from, tr.doc.content.size));
      const to = Math.max(from, Math.min(newRange.to, tr.doc.content.size));
      const $from = tr.doc.resolve(from);
      const $to = tr.doc.resolve(to);
      const start = $from.parent.isTextblock ? $from.start() : from;
      const end = $to.parent.isTextblock ? $to.end() : to;
      decorations = decorations.remove(decorations.find(start, end));
    }
    const pending = value.pending.flatMap((p) => mapRange(p, tr) ?? []);
    const corrections = followCorrections(value.corrections, tr);
    const flash = value.flash ? mapRange(value.flash, tr) : null;
    next = { decorations, pending, corrections, flash };
  }
  if (!meta) {
    return next;
  }
  switch (meta.kind) {
    case 'refresh':
      return { ...next, decorations: meta.decorations };
    case 'pending':
      return { ...next, pending: [...next.pending, meta.pending] };
    case 'drop':
      return { ...next, pending: next.pending.filter((p) => p.id !== meta.id) };
    case 'corrected':
      return {
        ...next,
        pending: next.pending.filter((p) => p.id !== meta.correction.id),
        corrections: [...next.corrections.slice(1 - CORRECTIONS_LIMIT), meta.correction],
        flash: { from: meta.correction.from, to: meta.correction.to },
      };
    case 'withdrawn':
      return { ...next, corrections: next.corrections.filter((c) => c.id !== meta.id), flash: null };
    case 'unflash':
      return { ...next, flash: null };
    case 'settled':
      return {
        ...next,
        corrections: next.corrections.map((c) => (c.state === 'restored' ? { ...c, state: 'rejected' } : c)),
      };
    case 'rejected':
      return { ...next, corrections: next.corrections.filter((c) => c.state !== 'rejected') };
  }
}

/** The finding under a position, if any. */
export function findingAt(state: EditorState, position: number): FindingSpec | null {
  const value = languageCheckKey.getState(state);
  if (!value) {
    return null;
  }
  const found = value.decorations.find(position, position, (spec) => 'finding' in spec);
  const decoration = found.find((d) => d.from <= position && position <= d.to) ?? found[0];
  if (!decoration) {
    return null;
  }
  const spec = decoration.spec as FindingSpec;
  return { ...spec, from: decoration.from, to: decoration.to };
}

/** Replaces a finding with a replacement, as one undo step. */
export function replaceFinding(view: EditorView, finding: FindingSpec, replacement: string): void {
  const { state } = view;
  if (finding.to > state.doc.content.size) {
    return;
  }
  const tr = state.tr.insertText(replacement, finding.from, finding.to);
  view.dispatch(closeHistory(tr));
}

export interface LanguageCheckOptions {
  /** The library document; null for an external file. */
  documentId: string | null;
  /** False for the Markdown source view: its syntax is not text. */
  enabled: boolean;
}

/** Where a finished word stands (condition 6). */
function spanOf(
  state: EditorState,
  from: number,
  part: CheckPart | undefined,
  documentId: string | null,
): Span {
  const $from = state.doc.resolve(from);
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'blockquote') {
      return 'quote';
    }
  }
  if (part?.language && part.language !== documentLanguage(documentId)) {
    return 'otherLanguage';
  }
  return 'text';
}

/** Rejected corrections that could not be recorded, because no library is open. */
const unrecorded = new Set<string>();

function pairKey(word: string, correction: string): string {
  return `${word}\u0001${correction}`;
}

/** What Rust is asked about a finished word. */
type Question = Omit<AutocorrectRequest, 'documentId'>;

class Checker {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  /** A word before a full stop that waits for a pause. */
  private waiting: { timer: ReturnType<typeof setTimeout>; id: number } | null = null;
  /** Runs while a correction taken back may still go with its word. */
  private undoTimer: ReturnType<typeof setTimeout> | null = null;
  /** The recording of rejected corrections: the next question waits for it. */
  private recording: Promise<void> = Promise.resolve();
  private running = false;
  private destroyed = false;
  private nextId = 1;
  private readonly unsubscribe: () => void;

  constructor(
    private view: EditorView,
    private readonly options: LanguageCheckOptions,
  ) {
    this.unsubscribe = useLanguage.subscribe((state, previous) => {
      if (state.epoch !== previous.epoch) {
        this.schedule(0);
      }
    });
    if (options.documentId) {
      void useLanguage
        .getState()
        .loadProfile(options.documentId)
        .then(() => {
          this.schedule(0);
        });
    } else {
      this.schedule(0);
    }
  }

  private get documentKey(): string {
    return this.options.documentId ?? 'external';
  }

  update(view: EditorView, previous: EditorState): void {
    this.view = view;
    if (view.state.doc !== previous.doc) {
      this.schedule();
    }
    const corrections = languageCheckKey.getState(view.state)?.corrections ?? [];
    if (corrections !== languageCheckKey.getState(previous)?.corrections) {
      this.watchUndo(corrections);
    }
  }

  /** Records the corrections that Ctrl+Z took back, when the typed word stays. */
  private watchUndo(corrections: Correction[]): void {
    if (this.undoTimer !== null) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
    const rejected = corrections.filter((c) => c.state === 'rejected');
    if (rejected.length > 0) {
      this.record(rejected);
      this.dispatchMeta({ kind: 'rejected' });
    } else if (corrections.some((c) => c.state === 'restored')) {
      this.undoTimer = setTimeout(() => {
        this.undoTimer = null;
        this.dispatchMeta({ kind: 'settled' });
      }, UNDO_PAUSE_MS);
    }
  }

  private record(rejected: Correction[]): void {
    const calls = rejected.map(async ({ original, correction }) => {
      const result = await call('language_reject', { word: original, correction });
      if (!result.ok) {
        unrecorded.add(pairKey(original, correction));
      }
    });
    this.recording = Promise.all([this.recording, ...calls]).then(() => undefined);
  }

  /** Read through a method: the check runs across awaits. */
  private isDestroyed(): boolean {
    return this.destroyed;
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe();
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    if (this.flashTimer !== null) {
      clearTimeout(this.flashTimer);
    }
    if (this.waiting !== null) {
      clearTimeout(this.waiting.timer);
    }
    if (this.undoTimer !== null) {
      clearTimeout(this.undoTimer);
      const corrections = languageCheckKey.getState(this.view.state)?.corrections ?? [];
      this.record(corrections.filter((c) => c.state === 'restored'));
    }
  }

  private dispatchMeta(meta: Meta): void {
    if (this.destroyed) {
      return;
    }
    // Never in the middle of a composition: it would break it.
    if (this.view.composing) {
      setTimeout(() => {
        this.dispatchMeta(meta);
      }, 50);
      return;
    }
    this.view.dispatch(this.view.state.tr.setMeta(languageCheckKey, meta));
  }

  schedule(delay = CHECK_DELAY_MS): void {
    if (this.destroyed) {
      return;
    }
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delay);
  }

  private refresh(): void {
    const epoch = useLanguage.getState().epoch;
    this.dispatchMeta({
      kind: 'refresh',
      decorations: buildDecorations(this.view.state.doc, this.documentKey, epoch),
    });
  }

  private async run(): Promise<void> {
    if (this.destroyed || this.running) {
      return;
    }
    const settings = checkSettings();
    if (!this.options.enabled || !settings.enabled) {
      const value = languageCheckKey.getState(this.view.state);
      if (value && value.decorations !== DecorationSet.empty) {
        this.dispatchMeta({ kind: 'refresh', decorations: DecorationSet.empty });
      }
      return;
    }
    if (this.view.composing) {
      this.schedule();
      return;
    }
    const epoch = useLanguage.getState().epoch;
    const { doc, selection } = this.view.state;
    const missing: VisitedPart[] = [];
    const seen = new Set<string>();
    let parts = 0;
    walkParts(doc, this.documentKey, epoch, (visited) => {
      parts += 1;
      if (!visited.checked && !seen.has(visited.key)) {
        seen.add(visited.key);
        missing.push(visited);
      }
    });
    cache.reserve(parts);
    if (missing.length === 0) {
      this.refresh();
      return;
    }
    missing.sort((a, b) => Math.abs(a.position - selection.head) - Math.abs(b.position - selection.head));
    const batch: typeof missing = [];
    let chars = 0;
    for (const item of missing) {
      if (batch.length >= BATCH_TEXTS || (batch.length > 0 && chars + item.part.text.length > BATCH_CHARS)) {
        break;
      }
      batch.push(item);
      chars += item.part.text.length;
    }
    this.running = true;
    try {
      const result = await call('language_check', {
        ...(this.options.documentId ? { documentId: this.options.documentId } : {}),
        texts: batch.map((item) => ({
          text: item.part.text,
          ...(item.part.language ? { language: item.part.language } : {}),
          ...(item.inherit ? { inherit: item.inherit } : {}),
          ...(item.start ? { start: item.start } : {}),
        })),
      });
      // An answer of another shape (a test double) counts as none.
      const values: unknown = result.ok ? result.value : null;
      if (!Array.isArray(values) || this.isDestroyed()) {
        return;
      }
      (values as CheckedText[]).forEach((checked, index) => {
        const item = batch[index];
        if (item) {
          cache.set(item.key, checked);
        }
      });
    } finally {
      this.running = false;
    }
    this.refresh();
    // More to check, or short paragraphs whose predecessor is now known:
    // the next run finds them, or nothing and stops.
    this.schedule(0);
  }

  /** The text goes on: a word before a full stop waits no longer. */
  private stopWaiting(): void {
    if (this.waiting !== null) {
      const { timer, id } = this.waiting;
      this.waiting = null;
      clearTimeout(timer);
      queueMicrotask(() => {
        this.dispatchMeta({ kind: 'drop', id });
      });
    }
  }

  /**
   * A character is about to be typed at `from`. Returns true when it was
   * inserted here: `haus.` was corrected after a pause and goes on as
   * `haus.de`, so the typed word comes back in the same step.
   */
  typing(state: EditorState, from: number, to: number, text: string): boolean {
    this.stopWaiting();
    const last = languageCheckKey
      .getState(state)
      ?.corrections.find((c) => c.state === 'standing' && c.to + 1 === from);
    if (!last || !ADDRESS_GOES_ON.test(text) || !/^[.:]$/.test(state.doc.textBetween(last.to, from))) {
      return false;
    }
    const tr = state.tr.insertText(text, from, to).insertText(last.original, last.from, last.to);
    tr.setMeta(languageCheckKey, { kind: 'withdrawn', id: last.id } satisfies Meta);
    this.view.dispatch(tr.scrollIntoView());
    return true;
  }

  /**
   * A word was finished at `end`, before the typed character. A `sign` that
   * is being typed there may also go on as part of an address: then the word
   * is asked after a pause, if the text has not gone on.
   */
  wordFinished(state: EditorState, end: number, sign = ''): void {
    this.stopWaiting();
    const settings = checkSettings();
    if (!this.options.enabled || !settings.enabled || !settings.autocorrect) {
      return;
    }
    const profile = this.options.documentId
      ? useLanguage.getState().profiles[this.options.documentId]
      : undefined;
    if (profile && !profile.autocorrect) {
      return;
    }
    const $end = state.doc.resolve(end);
    if (!$end.parent.isTextblock) {
      return;
    }
    const block = blockText($end.parent);
    if (!block) {
      return;
    }
    const typed = block.text.slice(0, end - $end.start()) + sign;
    const found = finishedWord(typed, typed.length);
    // The shortest word the autocorrect changes: `uhr` for `Uhr` (Rust
    // MIN_LENGTH_CAPITAL, F-72). The rule itself runs in Rust.
    if (!found || found.word.length < 3 || insideOpenCode(typed, found.start)) {
      return;
    }
    const part = block.parts.find((p) => p.offset <= found.start && found.start < p.offset + p.text.length);
    const pending: Pending = {
      id: this.nextId,
      from: $end.start() + found.start,
      to: $end.start() + found.start + found.word.length,
      word: found.word,
    };
    this.nextId += 1;
    const question: Question = {
      word: found.word,
      dot: found.dot,
      ...(part?.language ? { language: part.language } : {}),
      ...(part && !part.language && settings.detect
        ? { text: languageText(state.doc, $end.before(), block, part) }
        : {}),
      span: spanOf(state, pending.from, part, this.options.documentId),
    };
    queueMicrotask(() => {
      this.dispatchMeta({ kind: 'pending', pending });
      if (!sign) {
        void this.ask(pending, question);
        return;
      }
      const timer = setTimeout(() => {
        this.waiting = null;
        if (this.endsAfterSign(pending.id)) {
          void this.ask(pending, question);
        } else {
          this.dispatchMeta({ kind: 'drop', id: pending.id });
        }
      }, WORD_PAUSE_MS);
      this.waiting = { timer, id: pending.id };
    });
  }

  /** Whether only a sign such as a full stop follows the waiting word, then a blank or the end. */
  private endsAfterSign(id: number): boolean {
    const { state } = this.view;
    const word = languageCheckKey.getState(state)?.pending.find((p) => p.id === id);
    if (!word || word.to > state.doc.content.size) {
      return false;
    }
    const $to = state.doc.resolve(word.to);
    const rest = $to.parent.textBetween($to.parentOffset, $to.parent.content.size, undefined, ' ');
    return /^[.:'’]+(?:\s|$)/.test(rest);
  }

  private async ask(pending: Pending, question: Question): Promise<void> {
    await this.recording;
    const result = await call('language_autocorrect', {
      ...(this.options.documentId ? { documentId: this.options.documentId } : {}),
      ...question,
    });
    if (this.isDestroyed()) {
      return;
    }
    const value = languageCheckKey.getState(this.view.state);
    const current = value?.pending.find((p) => p.id === pending.id);
    const answer: unknown = result.ok ? result.value : null;
    const correction =
      typeof answer === 'object' &&
      answer !== null &&
      'correction' in answer &&
      typeof answer.correction === 'string'
        ? answer.correction
        : null;
    const { doc } = this.view.state;
    if (
      !current ||
      !correction ||
      unrecorded.has(pairKey(current.word, correction)) ||
      this.view.composing ||
      current.to > doc.content.size ||
      doc.textBetween(current.from, current.to) !== current.word
    ) {
      this.dispatchMeta({ kind: 'drop', id: pending.id });
      return;
    }
    const tr = this.view.state.tr.insertText(correction, current.from, current.to);
    tr.setMeta(languageCheckKey, {
      kind: 'corrected',
      correction: {
        id: pending.id,
        from: current.from,
        to: current.from + correction.length,
        original: current.word,
        correction,
        state: 'standing',
      },
    } satisfies Meta);
    this.view.dispatch(closeHistory(tr));
    if (this.flashTimer !== null) {
      clearTimeout(this.flashTimer);
    }
    this.flashTimer = setTimeout(() => {
      this.flashTimer = null;
      this.dispatchMeta({ kind: 'unflash' });
    }, FLASH_MS);
  }
}

const checkers = new WeakMap<EditorView, Checker>();

export const LanguageCheck = Extension.create<LanguageCheckOptions>({
  name: 'languageCheck',

  addOptions() {
    return { documentId: null, enabled: true };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<LanguageState>({
        key: languageCheckKey,
        state: {
          init: () => ({
            decorations: DecorationSet.empty,
            pending: [],
            corrections: [],
            flash: null,
          }),
          apply: applyState,
        },
        view: (view) => {
          const checker = new Checker(view, options);
          checkers.set(view, checker);
          return {
            update: (next, previous) => {
              checker.update(next, previous);
            },
            destroy: () => {
              checkers.delete(view);
              checker.destroy();
            },
          };
        },
        props: {
          decorations: (state) => {
            const value = languageCheckKey.getState(state);
            if (!value) {
              return null;
            }
            if (!value.flash || value.flash.to > state.doc.content.size) {
              return value.decorations;
            }
            return value.decorations.add(state.doc, [
              Decoration.inline(value.flash.from, value.flash.to, { class: 'pw-check-corrected' }),
            ]);
          },
          handleTextInput: (view, from, to, text) => {
            const checker = checkers.get(view);
            if (!checker || view.composing) {
              return false;
            }
            if (checker.typing(view.state, from, to, text)) {
              return true;
            }
            if (WORD_END.test(text)) {
              checker.wordFinished(view.state, from);
            } else if (MAYBE_WORD_END.test(text)) {
              checker.wordFinished(view.state, from, text);
            }
            return false;
          },
          handleKeyDown: (view, event) => {
            if (
              event.key === 'Enter' &&
              !event.isComposing &&
              !view.composing &&
              view.state.selection.empty
            ) {
              checkers.get(view)?.wordFinished(view.state, view.state.selection.from);
            }
            return false;
          },
        },
      }),
    ];
  },
});
