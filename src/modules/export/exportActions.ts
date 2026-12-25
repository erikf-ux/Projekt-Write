/**
 * Export, print and packages in the interface (Phase 10, section 21, ADR
 * 0021). The editor content is converted here (the schema lives in the
 * frontend); Rust shows the dialogs and writes the files.
 *
 * * TXT and Markdown: what the conversion would lose is asked first, like
 *   converting a document (section 10, "Verlustschutz").
 * * Printing and PDF: print CSS and `window.print`, the system dialog;
 *   header, footer and page layout from a print template (ADR 0030).
 * * Library export: Markdown and text are written by Rust at once; every
 *   `.pwrite` document is read, converted and sent one by one. What cannot
 *   be read or not be held by Markdown is named at the end.
 */
import { ask } from '@/components/prompt/promptStore';
import { translate, useLocale } from '@/i18n';
import { activeDocument, conversionDetails, useWorkspace } from '@/modules/documents/workspaceStore';
import {
  convertContent,
  needsConfirmation,
  UnreadableDocument,
  type Conversion,
} from '@/modules/editor/convert';
import { panelElementId } from '@/modules/editor/DocumentEditor';
import { EditorSession, getSession } from '@/modules/editor/session';
import { getCodeSession } from '@/modules/editor/code/codeSurface';
import { useLibrary } from '@/modules/library/libraryStore';
import { useMedia } from '@/modules/media/mediaStore';
import { preparePrintCopy } from '@/modules/media/pdfPages';
import { useUi, type Notice } from '@/modules/settings/uiStore';
import { useStructure } from '@/modules/structure/structureStore';
import { call } from '@/services/ipc';
import type { CommandError } from '@/types/generated/CommandError';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';
import { choosePrintTemplate } from './printChoice';
import { layOutSheets } from './printLayout';
import {
  DEFAULT_PRINT_SETTINGS,
  pageCss,
  preselectedTemplate,
  supportsMarginBoxes,
  type PrintValues,
} from './printTemplate';

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate(useLocale.getState().locale, key, params);

/** The active library document with its editor, saved first. */
async function activeLibrary() {
  const workspace = useWorkspace.getState();
  const document = activeDocument(workspace);
  if (!document?.loaded || document.external) {
    return null;
  }
  const session = getSession(document.id);
  if (!session) {
    return null;
  }
  await workspace.flush(document.id);
  return { document, session };
}

/** The content of the editor in `to`, and what is lost on the way. */
function conversionOf(session: EditorSession, to: DocumentFormat): Conversion {
  const source = session.conversionSource();
  const from = session.format;
  if (from !== 'md' || to === 'pwrite' || source.kind === 'text') {
    return from === to && source.kind === 'text'
      ? { text: source.text, losses: [], formattingLost: false, frontMatterLost: false, issues: [] }
      : convertContent(from, to, source);
  }
  // Rich text of a Markdown file as Markdown: what saving it would ask about.
  const request = session.saveRequest();
  return {
    ...convertContent('pwrite', 'md', source),
    losses: request.kind === 'blocked' ? request.losses : [],
  };
}

/** The content of a tab in `to`; `null` when it cannot be read or the user declines a loss. */
async function contentAs(session: EditorSession, to: DocumentFormat): Promise<string | null> {
  let conversion: Conversion;
  try {
    conversion = conversionOf(session, to);
  } catch (error) {
    if (!(error instanceof UnreadableDocument)) {
      throw error;
    }
    useUi.getState().showNotice({ tone: 'error', key: 'editor.unreadable' });
    return null;
  }
  if (needsConfirmation(conversion)) {
    const answer = await ask({
      titleKey: 'export.lossTitle',
      textKey: 'export.lossWarning',
      params: { details: conversionDetails(conversion) },
      choices: [
        { id: 'export', labelKey: 'export.anyway', tone: 'primary' },
        { id: 'cancel', labelKey: 'convert.cancel' },
      ],
      cancel: 'cancel',
      testId: 'export-loss-prompt',
    });
    if (answer !== 'export') {
      return null;
    }
  }
  return conversion.text;
}

function notifyError(error: CommandError) {
  useUi.getState().showNotice({ tone: 'error', key: 'export.failed', error });
}

/** "Exportieren als TXT …" / "Exportieren als Markdown …". */
export async function exportActive(format: 'txt' | 'markdown'): Promise<boolean> {
  const active = await activeLibrary();
  if (!active) {
    return false;
  }
  const { document, session } = active;
  const text = await contentAs(session, format === 'txt' ? 'txt' : 'md');
  if (text === null) {
    return false;
  }
  const result = await call('export_document', {
    id: document.id,
    format,
    text,
    title: t(format === 'txt' ? 'command.export.txt' : 'command.export.markdown'),
  });
  if (!result.ok) {
    notifyError(result.error);
    return false;
  }
  if (result.value) {
    const { location, media, missingMedia } = result.value;
    const lost = missingMedia.length > 0;
    useUi.getState().showNotice({
      // A message with names stays until it is closed.
      tone: lost ? 'error' : 'info',
      key: media > 0 ? 'export.doneWithMedia' : 'export.done',
      params: { location, media },
      ...(lost ? { details: [{ key: 'export.missingMedia', params: titleList(missingMedia) }] } : {}),
    });
  }
  return result.value !== null;
}

/** The names of the tags of a library document. */
async function tagsOf(id: string): Promise<string[]> {
  if (!(id in useStructure.getState().byElement)) {
    await useStructure
      .getState()
      .refreshDocument(id)
      .catch(() => undefined);
  }
  const { byElement, tags } = useStructure.getState();
  const used = new Set(byElement[id]?.tagIds ?? []);
  return tags.filter((tag) => used.has(tag.id)).map((tag) => tag.name);
}

/** "Als Paket exportieren …": the document as `.pwrite` with its media. */
export async function exportPackActive(): Promise<boolean> {
  const active = await activeLibrary();
  if (!active) {
    return false;
  }
  const { document, session } = active;
  const content = await contentAs(session, 'pwrite');
  if (content === null) {
    return false;
  }
  const summary = useWorkspace.getState().documents.find((entry) => entry.id === document.id);
  const envelope = {
    format: 'pwrite',
    formatVersion: 4,
    id: document.id,
    title: document.title,
    createdAt: summary?.createdAt ?? new Date().toISOString(),
    updatedAt: summary?.updatedAt ?? new Date().toISOString(),
    // As Rust writes it into new documents.
    language: useLocale.getState().locale === 'en' ? 'en-US' : 'de-DE',
    tags: await tagsOf(document.id),
    content: JSON.parse(content) as unknown,
    media: [],
  };
  const result = await call('export_pack', {
    id: document.id,
    document: JSON.stringify(envelope),
    title: t('command.export.pack'),
  });
  if (!result.ok) {
    notifyError(result.error);
    return false;
  }
  if (result.value !== null) {
    useUi.getState().showNotice({ tone: 'info', key: 'export.packDone', params: { media: result.value } });
  }
  return result.value !== null;
}

/** "Paket importieren …": a `.pwritepack` becomes a new document. */
export async function importPack(): Promise<boolean> {
  const result = await call('import_pack', { title: t('command.import.pack') });
  if (!result.ok) {
    useUi.getState().showNotice({ tone: 'error', key: 'export.packRefused', error: result.error });
    return false;
  }
  if (!result.value) {
    return false;
  }
  const { documentId, imported, reused } = result.value;
  await useWorkspace.getState().refresh();
  await useMedia.getState().load();
  // The package brings its tags along.
  await useStructure.getState().load();
  await useWorkspace.getState().openDocument(documentId);
  useUi.getState().showNotice({ tone: 'info', key: 'export.packImported', params: { imported, reused } });
  return true;
}

/** Progress of a library export, for the notice. */
export interface LibraryExportProgress {
  done: number;
  total: number;
}

/** How many titles the notice after a library export names. */
const NAMED_TITLES = 5;
/** The notice with the progress changes at most this often. */
const PROGRESS_INTERVAL_MS = 500;

/** The titles for a notice: the first few, then an ellipsis. */
function titleList(titles: readonly string[]): { count: number; titles: string } {
  const named = titles.slice(0, NAMED_TITLES).join(', ');
  return { count: titles.length, titles: titles.length > NAMED_TITLES ? `${named}, …` : named };
}

/** A `.pwrite` document of the library as Markdown; `null` if it cannot be read. */
async function libraryMarkdown(id: string): Promise<Conversion | null> {
  const read = await call('document_read', { id });
  if (!read.ok) {
    return null;
  }
  try {
    return convertContent('pwrite', 'md', { kind: 'text', text: read.value.text });
  } catch {
    return null;
  }
}

/** "Bibliothek exportieren …" (section 21: usable without the app). */
export async function exportLibrary(
  onProgress?: (progress: LibraryExportProgress) => void,
): Promise<boolean> {
  await useWorkspace.getState().flushAll();
  const begun = await call('export_library_begin', { title: t('command.export.library') });
  if (!begun.ok) {
    notifyError(begun.error);
    return false;
  }
  if (!begun.value) {
    return false;
  }
  const { exportId, toConvert, written } = begun.value;
  const total = written + toConvert.length;
  let done = written;
  // An answer from the notice: an object, so that the loop sees the change.
  const cancel = { asked: false };
  let shownAt = Number.NEGATIVE_INFINITY;
  const report = () => {
    onProgress?.({ done, total });
    if (done < total && performance.now() - shownAt >= PROGRESS_INTERVAL_MS) {
      shownAt = performance.now();
      useUi.getState().showNotice({
        tone: 'info',
        key: 'export.libraryProgress',
        params: { done, total },
        action: {
          labelKey: 'convert.cancel',
          run: () => {
            cancel.asked = true;
          },
        },
      });
    }
  };
  const simplified: string[] = [];
  report();
  for (const item of toConvert) {
    const markdown = await libraryMarkdown(item.id);
    if (cancel.asked) {
      break;
    }
    // Without its text a document is named as missing; the others go on.
    if (markdown !== null) {
      if (markdown.losses.length > 0) {
        simplified.push(item.title);
      }
      const added = await call('export_library_add', { exportId, id: item.id, markdown: markdown.text });
      if (!added.ok) {
        await call('export_library_cancel', { exportId });
        notifyError(added.error);
        return false;
      }
    }
    done += 1;
    report();
  }
  if (cancel.asked) {
    await call('export_library_cancel', { exportId });
    useUi.getState().showNotice({ tone: 'info', key: 'export.cancelled' });
    return false;
  }
  // From here on nothing can be cancelled any more: no button for it.
  useUi.getState().showNotice({ tone: 'info', key: 'export.libraryProgress', params: { done, total } });
  const finished = await call('export_library_finish', { exportId });
  if (!finished.ok) {
    notifyError(finished.error);
    return false;
  }
  const { location, documents, media, missing, missingMedia } = finished.value;
  const details: Notice['details'] = [];
  if (missing.length > 0) {
    details.push({ key: 'export.libraryMissing', params: titleList(missing) });
  }
  if (missingMedia.length > 0) {
    details.push({ key: 'export.missingMedia', params: titleList(missingMedia) });
  }
  if (simplified.length > 0) {
    details.push({ key: 'export.librarySimplified', params: titleList(simplified) });
  }
  useUi.getState().showNotice({
    // A message with names stays until it is closed.
    tone: details.length > 0 ? 'error' : 'info',
    key: 'export.libraryDone',
    params: { location, documents, media },
    details,
  });
  return true;
}

/** The container the print CSS shows (index.css). */
export const PRINT_ROOT_ID = 'pw-print';
/** The page rules of the template being printed. */
export const PRINT_STYLE_ID = 'pw-print-page';

/** Decoration classes: their wrappers are unwrapped, on other elements the class goes. */
const SCREEN_MARK_CLASS = /^(?:pw-check|find-and-replace-result)/;
/** Classes that only mark state on screen. */
const SCREEN_STATE_CLASSES = [
  'ProseMirror-selectednode',
  'ProseMirror-focused',
  'ProseMirror-hideselection',
  'selectedCell',
  // A part in another language keeps its `lang`, not its tint.
  'pw-lang',
];
/** Attributes of the screen that the copy does not need. */
const SCREEN_ATTRIBUTES = ['contenteditable', 'data-check-rule', 'draggable', 'spellcheck', 'tabindex'];

/**
 * Removes from the print copy what only the screen shows (F-52, ADR 0030):
 * the underlines of the language check and its autocorrect flash, the hits
 * of find and replace, the selected node or table cells, the gap cursor,
 * the tint of language parts, and the attributes of the editor. A
 * decoration's own wrapper (a `span` with nothing else) is unwrapped; on
 * an element of the document (an inline node) only the class goes, the
 * element stays.
 */
export function stripScreenMarks(copy: HTMLElement): void {
  // The separator is an empty image behind an object at the end of a line.
  for (const helper of copy.querySelectorAll('.ProseMirror-gapcursor, .ProseMirror-separator')) {
    helper.remove();
  }
  for (const element of [copy, ...copy.querySelectorAll<HTMLElement>('[class]')]) {
    const marks = [...element.classList].filter((name) => SCREEN_MARK_CLASS.test(name));
    const wrapper =
      marks.length > 0 &&
      element !== copy &&
      element.tagName === 'SPAN' &&
      element.classList.length === marks.length &&
      [...element.attributes].every((attribute) => ['class', 'data-check-rule'].includes(attribute.name));
    if (wrapper) {
      element.replaceWith(...element.childNodes);
      continue;
    }
    element.classList.remove(...marks, ...SCREEN_STATE_CLASSES);
    if (element.classList.length === 0) {
      element.removeAttribute('class');
    }
  }
  for (const element of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    for (const name of SCREEN_ATTRIBUTES) {
      element.removeAttribute(name);
    }
  }
  // The copy is no text field and no test target of the editor.
  for (const name of ['role', 'aria-label', 'aria-multiline', 'aria-readonly', 'data-testid']) {
    copy.removeAttribute(name);
  }
  copy.setAttribute('data-testid', 'print-copy');
  copy.normalize();
}

/** The print templates of the settings. */
export function printSettings(): PrintSettings {
  return useUi.getState().state?.settings.print ?? DEFAULT_PRINT_SETTINGS;
}

/** The values of the placeholders for the document being printed. */
export async function printValues(document: {
  id: string;
  title: string;
  external?: unknown;
}): Promise<PrintValues> {
  const locale = useLocale.getState().locale;
  const now = new Date();
  const library = useLibrary.getState().status;
  let subnet = '';
  const inLibrary = !document.external && library?.state === 'open';
  if (inLibrary) {
    if (!(document.id in useStructure.getState().byElement)) {
      await useStructure
        .getState()
        .refreshDocument(document.id)
        .catch(() => undefined);
    }
    const { byElement, subnets } = useStructure.getState();
    const primary = byElement[document.id]?.subnetIds[0];
    subnet = subnets.find((entry) => entry.id === primary)?.name ?? '';
  }
  return {
    title: document.title,
    date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(now),
    time: new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(now),
    library: inLibrary ? library.library.name : '',
    subnet,
    author: printSettings().author,
  };
}

/**
 * The template to print with: with one template that one; with several
 * the quick selection asks, the one used last preselected. `null`: the
 * user cancelled. The choice is remembered for the next time.
 */
async function chooseTemplate(asPdf: boolean): Promise<PrintTemplate | null> {
  const settings = printSettings();
  const template =
    settings.templates.length > 1
      ? await choosePrintTemplate(asPdf, settings)
      : preselectedTemplate(settings);
  if (template && settings.lastUsed !== template.id && useUi.getState().state) {
    // Printing does not wait for the settings file.
    void useUi.getState().update({ print: { ...settings, lastUsed: template.id } });
  }
  return template;
}

/**
 * "Drucken …" and "Als PDF exportieren …": the system dialog over print
 * CSS (section 21). A copy of the writing surface of the active document,
 * with its title, is the only thing printed, with the header and footer of
 * a template (ADR 0030) instead of those of the browser.
 */
export async function printActive(asPdf: boolean): Promise<boolean> {
  if (!activeDocument(useWorkspace.getState())?.loaded) {
    return false;
  }
  const template = await chooseTemplate(asPdf);
  if (!template) {
    return false;
  }
  return printWithTemplate(asPdf, template);
}

/**
 * The print copy of a code file: CodeMirror draws only the visible lines,
 * so the copy is made from the text, one block per line (pages break
 * between lines), without colours.
 */
export function codePrintCopy(text: string): HTMLElement {
  const copy = window.document.createElement('div');
  copy.className = 'pw-print-code';
  copy.setAttribute('data-testid', 'editor');
  for (const line of text.split('\n')) {
    const block = window.document.createElement('div');
    block.textContent = line === '' ? '\u00a0' : line;
    copy.append(block);
  }
  return copy;
}

/**
 * The print copy of Markdown in its source view: as rich text (ADR 0021,
 * point 6). `null` if the rich view cannot hold it, then the source is
 * printed.
 */
async function richPrintCopy(session: EditorSession): Promise<HTMLElement | null> {
  const rich = new EditorSession({
    // Not a library document: no language check, no statistics of the tab.
    id: `ext:print-${session.id}`,
    format: 'md',
    text: session.text(),
    label: '',
    editable: false,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
  try {
    if (rich.view !== 'rich') {
      return null;
    }
    const copy = rich.editor.view.dom.cloneNode(true) as HTMLElement;
    // Its pictures were not on screen: they load before printing.
    await Promise.all(
      [...copy.querySelectorAll('img')].map(async (image) => {
        try {
          await image.decode();
        } catch {
          // A picture that is gone prints as its text.
        }
      }),
    );
    return copy;
  } finally {
    rich.destroy();
  }
}

/** Prints the active document with `template`, without asking. */
export async function printWithTemplate(asPdf: boolean, template: PrintTemplate): Promise<boolean> {
  const workspace = useWorkspace.getState();
  const document = activeDocument(workspace);
  if (!document?.loaded) {
    return false;
  }
  await workspace.flush(document.id);
  const panel = window.document.getElementById(panelElementId(document.id));
  const code = getCodeSession(document.id);
  const session = getSession(document.id);
  const made = code
    ? codePrintCopy(code.text())
    : session?.isMarkdown && session.view === 'source'
      ? await richPrintCopy(session)
      : null;
  // The view not in use sits in a hidden host (session.ts).
  const surface =
    made ??
    [...(panel?.querySelectorAll<HTMLElement>('[data-testid="editor"]') ?? [])].find(
      (element) => element.closest('[hidden]') === null,
    );
  if (!surface) {
    return false;
  }
  if (asPdf) {
    useUi.getState().showNotice({ tone: 'info', key: 'export.pdfHint' });
  }
  const values = await printValues(document);
  window.document.getElementById(PRINT_ROOT_ID)?.remove();
  window.document.getElementById(PRINT_STYLE_ID)?.remove();
  const root = window.document.createElement('div');
  root.id = PRINT_ROOT_ID;
  root.setAttribute('data-testid', 'print-root');
  root.setAttribute('data-template', template.id);
  const flow = window.document.createElement('div');
  flow.className = 'pw-print-flow';
  const title = window.document.createElement('p');
  title.className = 'pw-print-title';
  title.textContent = document.title;
  const copy = made ?? (surface.cloneNode(true) as HTMLElement);
  stripScreenMarks(copy);
  // Shown PDF pages are drawn for print, references become links (ADR 0031).
  if (copy.querySelector('.pw-pdf-page') !== null) {
    useUi.getState().showNotice({ tone: 'info', key: 'editor.pdf.preparingPrint' });
  }
  await preparePrintCopy(copy);
  flow.append(title, copy);
  root.append(flow);
  const marginBoxes = supportsMarginBoxes();
  const style = window.document.createElement('style');
  style.id = PRINT_STYLE_ID;
  style.textContent = pageCss(template, values, marginBoxes);
  window.document.head.append(style);
  window.document.body.append(root);
  const removeCopy = () => {
    root.remove();
    style.remove();
  };
  if (!marginBoxes) {
    // WebKitGTK: the app makes the pages (printLayout.ts), measured off screen.
    root.setAttribute('data-measuring', '');
    try {
      await layOutSheets(root, flow, copy, template, values);
    } catch {
      removeCopy();
      return false;
    } finally {
      root.removeAttribute('data-measuring');
    }
  }
  const previousTitle = window.document.title;
  // The title of the window becomes the suggested name of a PDF.
  window.document.title = document.title;
  window.document.documentElement.setAttribute('data-printing', '');
  // Not every webview blocks in print(): clean up when printing is over.
  // Not every webview says so either (WebKitGTK sends no afterprint after
  // Cancel, F-53): the next key press or click after print() returned
  // cleans up too. While the system dialog is open the webview gets no
  // input, so a print still being prepared keeps its copy.
  const cleanUp = () => {
    window.removeEventListener('afterprint', cleanUp);
    window.removeEventListener('keydown', cleanUp, true);
    window.removeEventListener('pointerdown', cleanUp, true);
    window.document.documentElement.removeAttribute('data-printing');
    window.document.title = previousTitle;
    removeCopy();
  };
  window.addEventListener('afterprint', cleanUp);
  try {
    window.print();
  } catch {
    cleanUp();
    return false;
  }
  if (root.isConnected) {
    window.addEventListener('keydown', cleanUp, true);
    window.addEventListener('pointerdown', cleanUp, true);
  }
  return true;
}
