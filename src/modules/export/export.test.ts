import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBackup } from '@/modules/backup/backupStore';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { panelElementId } from '@/modules/editor/DocumentEditor';
import { closeAllSessions, openSession, type EditorSession } from '@/modules/editor/session';
import { useLibrary } from '@/modules/library/libraryStore';
import { usePrompt } from '@/components/prompt/promptStore';
import { useUi } from '@/modules/settings/uiStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { UiState } from '@/types/generated/UiState';
import {
  exportActive,
  exportLibrary,
  exportPackActive,
  PRINT_ROOT_ID,
  PRINT_STYLE_ID,
  printActive,
  stripScreenMarks,
} from './exportActions';
import { usePrintChoice } from './printChoice';
import { DEFAULT_PRINT_SETTINGS } from './printTemplate';

/** An engine with `@page` margin boxes (Chromium); jsdom has none. */
class MarginBoxSheet {
  cssRules = [{ cssRules: [{}] }];
  replaceSync(): void {}
}

const ID = '0b0e5a3e-0c5f-4a43-9f39-3a3b9a9d2c11';

function activeDocumentInWorkspace() {
  useWorkspace.setState({
    tabs: [ID],
    active: ID,
    open: {
      [ID]: { id: ID, title: 'Brief an Herrn Müller', state: 'saved', loaded: true, format: 'md' } as never,
    },
    flush: vi.fn(async () => Promise.resolve(true)),
    flushAll: vi.fn(async () => Promise.resolve(true)),
  });
}

function openMarkdown(text: string): EditorSession {
  return openSession({
    id: ID,
    format: 'md',
    text,
    label: 'Schreibfläche',
    editable: true,
    onChange: () => undefined,
    onBlur: () => undefined,
  });
}

describe('printing', () => {
  beforeEach(() => {
    vi.stubGlobal('CSSStyleSheet', MarginBoxSheet);
    activeDocumentInWorkspace();
    const panel = document.createElement('div');
    panel.id = panelElementId(ID);
    const editor = document.createElement('div');
    editor.setAttribute('data-testid', 'editor');
    editor.setAttribute('contenteditable', 'true');
    editor.innerHTML =
      '<h1>Hafen</h1><p contenteditable="false">Text mit <a href="https://example.org">Link</a></p>';
    panel.append(editor);
    document.body.append(panel);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.getElementById(PRINT_STYLE_ID)?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearMocks();
    useUi.setState({ state: null });
  });

  it('prints a copy of the writing surface with its title and cleans up afterwards', async () => {
    let seen: { title: string; printing: boolean; text: string; editable: number } | null = null;
    vi.spyOn(window, 'print').mockImplementation(() => {
      const root = document.getElementById(PRINT_ROOT_ID);
      seen = {
        title: document.title,
        printing: document.documentElement.hasAttribute('data-printing'),
        text: root?.textContent ?? '',
        editable: root?.querySelectorAll('[contenteditable]').length ?? -1,
      };
    });
    document.title = 'Project Write';
    expect(await printActive(false)).toBe(true);
    expect(seen).toEqual({
      title: 'Brief an Herrn Müller',
      printing: true,
      text: 'Brief an Herrn MüllerHafenText mit Link',
      editable: 0,
    });
    // Until the print dialog is closed the copy stays.
    window.dispatchEvent(new Event('afterprint'));
    expect(document.getElementById(PRINT_ROOT_ID)).toBeNull();
    expect(document.documentElement.hasAttribute('data-printing')).toBe(false);
    expect(document.title).toBe('Project Write');
  });

  it('cleans up at the next key press when the webview sends no afterprint (Cancel in WebKitGTK)', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    document.title = 'Project Write';
    expect(await printActive(false)).toBe(true);
    expect(document.getElementById(PRINT_ROOT_ID)).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(document.getElementById(PRINT_ROOT_ID)).toBeNull();
    expect(document.documentElement.hasAttribute('data-printing')).toBe(false);
    expect(document.title).toBe('Project Write');
    // A late afterprint changes nothing any more.
    document.title = 'Anders';
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Anders');
  });

  it('leaves the marks of find and replace and the selected image out of the print copy', () => {
    const copy = document.createElement('div');
    copy.innerHTML =
      '<p>Ein <span class="find-and-replace-result find-and-replace-result-current">Treffer</span> und <span class="find-and-replace-result">noch einer</span>.</p>' +
      '<figure class="ProseMirror-selectednode"><img alt="Hafen"></figure><div class="ProseMirror-gapcursor"></div>' +
      '<p><sup>1</sup><img class="ProseMirror-separator" alt=""><br class="ProseMirror-trailingBreak"></p>';
    stripScreenMarks(copy);
    expect(
      copy.querySelector(
        '.find-and-replace-result, .ProseMirror-selectednode, .ProseMirror-gapcursor, .ProseMirror-separator',
      ),
    ).toBeNull();
    expect(copy.textContent).toBe('Ein Treffer und noch einer.1');
    expect(copy.querySelector('p')?.childNodes).toHaveLength(1);
    expect(copy.querySelector('figure img')).not.toBeNull();
  });

  it('names the PDF printer for "Als PDF exportieren"', async () => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
    await printActive(true);
    expect(useUi.getState().notice?.key).toBe('export.pdfHint');
    window.dispatchEvent(new Event('afterprint'));
  });

  it('replaces the header and footer of the browser with those of the template', async () => {
    let css = '';
    vi.spyOn(window, 'print').mockImplementation(() => {
      css = document.getElementById(PRINT_STYLE_ID)?.textContent ?? '';
    });
    expect(await printActive(true)).toBe(true);
    expect(css).toContain('@top-left { content: "Brief an Herrn Müller"');
    expect(css).toContain('@bottom-center { content: counter(page) " / " counter(pages)');
    for (const box of [
      'top-left',
      'top-center',
      'top-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ]) {
      expect(css).toContain(`@${box} {`);
    }
    expect(css).not.toContain('tauri.localhost');
    window.dispatchEvent(new Event('afterprint'));
    expect(document.getElementById(PRINT_STYLE_ID)).toBeNull();
  });

  it('lets no underline of the language check, selection or other screen mark reach the print copy', async () => {
    const editor = document.querySelector('[data-testid="editor"]');
    if (!editor) {
      throw new Error('no editor');
    }
    editor.className = 'pw-surface pw-rich ProseMirror ProseMirror-focused';
    editor.innerHTML =
      '<p>Ein <span class="pw-check pw-check-spelling" data-check-rule="spelling">Fehlr</span> und ' +
      '<span class="pw-check pw-check-grammar" data-check-rule="repeat">das das</span>, ' +
      '<strong><span class="pw-check pw-check-punctuation" data-check-rule="comma">fett</span></strong> ' +
      '<span class="pw-check-corrected">korrigiert</span> <span lang="en" class="pw-lang">a part</span>' +
      '<img class="pw-check pw-check-context ProseMirror-selectednode" data-check-rule="x" alt="Bild" src="bild.png"></p>' +
      '<table><tbody><tr><td class="selectedCell">Zelle</td></tr></tbody></table>' +
      '<div class="ProseMirror-gapcursor"></div>';
    let copy: HTMLElement | null = null;
    vi.spyOn(window, 'print').mockImplementation(() => {
      copy = document.querySelector<HTMLElement>('#pw-print [data-testid="print-copy"]');
    });
    expect(await printActive(false)).toBe(true);
    const printed = copy as HTMLElement | null;
    expect(printed).not.toBeNull();
    expect(printed?.querySelector('[class*="pw-check"], [data-check-rule]')).toBeNull();
    expect(
      printed?.querySelector('.selectedCell, .ProseMirror-selectednode, .ProseMirror-gapcursor'),
    ).toBeNull();
    expect(printed?.querySelector('.pw-lang')).toBeNull();
    expect(printed?.classList.contains('ProseMirror-focused')).toBe(false);
    expect(printed?.getAttribute('role')).toBeNull();
    // The text and the elements of the document stay.
    expect(printed?.textContent).toBe('Ein Fehlr und das das, fett korrigiert a partZelle');
    expect(printed?.querySelector('strong')?.textContent).toBe('fett');
    expect(printed?.querySelector('[lang="en"]')?.textContent).toBe('a part');
    expect(printed?.querySelector('img[alt="Bild"]')).not.toBeNull();
    // The screen keeps its marks.
    expect(editor.querySelectorAll('.pw-check')).toHaveLength(4);
    window.dispatchEvent(new Event('afterprint'));
  });

  it('makes its own sheets where the engine has no margin boxes (WebKitGTK)', async () => {
    vi.unstubAllGlobals();
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    let seen: { css: string; layout: string | null; header: string; footer: string } | null = null;
    vi.spyOn(window, 'print').mockImplementation(() => {
      const root = document.getElementById(PRINT_ROOT_ID);
      seen = {
        css: document.getElementById(PRINT_STYLE_ID)?.textContent ?? '',
        layout: root?.getAttribute('data-layout') ?? null,
        header: root?.querySelector('[data-testid="print-header"]')?.textContent ?? '',
        footer: root?.querySelector('[data-testid="print-footer"]')?.textContent ?? '',
      };
    });
    expect(await printActive(false)).toBe(true);
    expect(seen).toMatchObject({ layout: 'sheets', footer: '1 / 1' });
    expect((seen as { header: string } | null)?.header).toContain('Brief an Herrn Müller');
    expect((seen as { css: string } | null)?.css).toContain('margin: 0;');
    window.dispatchEvent(new Event('afterprint'));
  });

  it('asks for the template when there are several, preselects the last one and remembers the choice', async () => {
    const standard = DEFAULT_PRINT_SETTINGS.templates[0];
    if (!standard) {
      throw new Error('no default template');
    }
    const print = {
      ...DEFAULT_PRINT_SETTINGS,
      templates: [
        standard,
        { ...standard, id: 'brief', name: 'Brief', footer: { ...standard.footer, center: 'B {Seite}' } },
      ],
      lastUsed: 'brief',
    };
    const state = {
      settings: {
        language: 'de',
        theme: 'light',
        zoom: 1,
        sidebar: { visible: true, width: 260 },
        limitLineWidth: true,
        autosaveExternal: false,
        readingTime: { visible: false, wordsPerMinute: 200 },
        keybindings: {},
        languageCheck: {
          enabled: true,
          rules: true,
          autocorrect: false,
          autocorrectAsked: true,
          defaultLanguage: null,
          detect: true,
        },
        print,
      },
      locale: 'de',
      platform: 'linux',
      readOnly: false,
      customThemes: [],
    } as unknown as UiState;
    useUi.setState({ state });
    const saved: unknown[] = [];
    mockIPC((command, args) => {
      if (command === 'ui_update_settings') {
        const settings = (args as { request: { settings: UiState['settings'] } }).request.settings;
        saved.push(settings.print.lastUsed);
        return { ...state, settings };
      }
      return null;
    });
    let css = '';
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      css = document.getElementById(PRINT_STYLE_ID)?.textContent ?? '';
    });

    // Cancelled: nothing printed, nothing remembered.
    const cancelled = printActive(false);
    await vi.waitFor(() => {
      expect(usePrintChoice.getState().request).not.toBeNull();
    });
    usePrintChoice.getState().answer(null);
    expect(await cancelled).toBe(false);
    expect(printSpy).not.toHaveBeenCalled();

    const printing = printActive(true);
    await vi.waitFor(() => {
      expect(usePrintChoice.getState().request?.asPdf).toBe(true);
    });
    expect(usePrintChoice.getState().request?.settings.lastUsed).toBe('brief');
    usePrintChoice.getState().answer(standard);
    expect(await printing).toBe(true);
    expect(css).toContain('counter(page) " / " counter(pages)');
    expect(document.getElementById(PRINT_ROOT_ID)?.getAttribute('data-template')).toBe('standard');
    await vi.waitFor(() => {
      expect(saved).toEqual(['standard']);
    });
    window.dispatchEvent(new Event('afterprint'));
  });

  it('prints the source view of Markdown as rich text, and as it is when that is not possible', async () => {
    document.body.innerHTML = '';
    const panel = document.createElement('div');
    panel.id = panelElementId(ID);
    document.body.append(panel);
    let printed = '';
    vi.spyOn(window, 'print').mockImplementation(() => {
      printed = document.querySelector(`#${PRINT_ROOT_ID} [data-testid="print-copy"]`)?.innerHTML ?? '';
    });
    const show = (text: string) => {
      closeAllSessions();
      const session = openMarkdown(text);
      panel.replaceChildren(session.root);
      if (session.view === 'rich') {
        session.toggleView();
      }
      expect(session.view).toBe('source');
      return session;
    };
    const session = show('# Hafen\n\nEin **fetter** Satz.\n');
    expect(await printActive(false)).toBe(true);
    expect(printed).toContain('<strong>fetter</strong>');
    expect(printed).not.toContain('**');
    // The tab itself stays as it was.
    expect(session.view).toBe('source');
    expect(session.text()).toBe('# Hafen\n\nEin **fetter** Satz.\n');

    show('| a |\n|---|\n| b | zu viel |\n');
    expect(await printActive(false)).toBe(true);
    expect(printed).toContain('zu viel');
    closeAllSessions();
  });

  it('prints nothing without an open document', async () => {
    useWorkspace.setState({ active: null });
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    expect(await printActive(false)).toBe(false);
    expect(print).not.toHaveBeenCalled();
  });
});

describe('library export', () => {
  let calls: { command: string; args: unknown }[];

  beforeEach(() => {
    activeDocumentInWorkspace();
    calls = [];
    mockIPC((command, args) => {
      calls.push({ command, args });
      switch (command) {
        case 'export_library_begin':
          return { exportId: 'e1', toConvert: [{ id: ID, title: 'Rich' }], written: 3 };
        case 'document_read':
          return {
            document: { id: ID },
            text: JSON.stringify({
              type: 'doc',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hallo **Welt**' }] }],
            }),
            readOnly: false,
          };
        case 'export_library_add':
          return null;
        case 'export_library_finish':
          return {
            location: '/x/Project Write Export',
            documents: 4,
            media: 0,
            missing: [],
            missingMedia: [],
          };
        case 'export_library_cancel':
          return true;
        default:
          return null;
      }
    });
  });

  afterEach(() => {
    clearMocks();
  });

  it('converts each .pwrite document to Markdown and finishes', async () => {
    const progress: [number, number][] = [];
    expect(
      await exportLibrary(({ done, total }) => {
        progress.push([done, total]);
      }),
    ).toBe(true);
    const add = calls.find((entry) => entry.command === 'export_library_add');
    const request = (add?.args as { request: { exportId: string; id: string; markdown: string } }).request;
    expect(request.exportId).toBe('e1');
    expect(request.id).toBe(ID);
    expect(request.markdown).toContain('Hallo');
    expect(progress).toEqual([
      [3, 4],
      [4, 4],
    ]);
    expect(calls.at(-1)?.command).toBe('export_library_finish');
    expect(useUi.getState().notice?.key).toBe('export.libraryDone');
  });

  const rich = (...content: unknown[]) => JSON.stringify({ type: 'doc', content });
  const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

  /** A library with three `.pwrite` documents; `texts` answers `document_read`. */
  function library(
    texts: Record<string, string | null>,
    onAdd: () => void = () => undefined,
    missingMedia: string[] = [],
  ) {
    const added: string[] = [];
    mockIPC((command, args) => {
      calls.push({ command, args });
      const request = (args as { request?: { id?: string } } | undefined)?.request;
      switch (command) {
        case 'export_library_begin':
          return {
            exportId: 'e2',
            toConvert: Object.keys(texts).map((id) => ({ id, title: `Titel ${id}` })),
            written: 0,
          };
        case 'document_read': {
          const text = texts[request?.id ?? ''] ?? null;
          if (text === null) {
            throw { code: 'DOCUMENT_NOT_FOUND', messageKey: 'error.documentNotFound' };
          }
          return { document: { id: request?.id }, text, readOnly: false };
        }
        case 'export_library_add':
          added.push(request?.id ?? '');
          onAdd();
          return null;
        case 'export_library_finish':
          return {
            location: '/x',
            documents: added.length,
            media: 0,
            missing: Object.keys(texts)
              .filter((id) => !added.includes(id))
              .map((id) => `Titel ${id}`),
            missingMedia,
          };
        default:
          return true;
      }
    });
    return added;
  }

  it('leaves out only the documents it cannot read and names them', async () => {
    const added = library({
      weg: null,
      kaputt: rich({ type: 'unbekannt' }),
      gut: rich(paragraph('Hallo')),
    });
    expect(await exportLibrary()).toBe(true);
    expect(added).toEqual(['gut']);
    expect(calls.map((entry) => entry.command)).not.toContain('export_library_cancel');
    // It stays until closed, unlike a message that all went well.
    expect(useUi.getState().notice).toMatchObject({
      tone: 'error',
      key: 'export.libraryDone',
      details: [{ key: 'export.libraryMissing', params: { count: 2, titles: 'Titel weg, Titel kaputt' } }],
    });
  });

  it('names pictures that are not in the export', async () => {
    library({ gut: rich(paragraph('Hallo')) }, undefined, ['Karte']);
    expect(await exportLibrary()).toBe(true);
    expect(useUi.getState().notice).toMatchObject({
      tone: 'error',
      details: [{ key: 'export.missingMedia', params: { count: 1, titles: 'Karte' } }],
    });
  });

  it('names the documents Markdown could not hold completely', async () => {
    const cell = {
      type: 'tableHeader',
      attrs: { colspan: 2, rowspan: 1, colwidth: null },
      content: [paragraph('Kopf')],
    };
    library({
      tabelle: rich({ type: 'table', content: [{ type: 'tableRow', content: [cell] }] }),
      gut: rich(paragraph('Hallo')),
    });
    expect(await exportLibrary()).toBe(true);
    expect(useUi.getState().notice?.details).toEqual([
      { key: 'export.librarySimplified', params: { count: 1, titles: 'Titel tabelle' } },
    ]);
  });

  it('shows its progress and stops when the user cancels', async () => {
    const added = library({ a: rich(paragraph('A')), b: rich(paragraph('B')) }, () => {
      const notice = useUi.getState().notice;
      expect(notice).toMatchObject({ key: 'export.libraryProgress', params: { done: 0, total: 2 } });
      notice?.action?.run();
    });
    expect(await exportLibrary()).toBe(false);
    expect(added).toEqual(['a']);
    expect(calls.at(-1)?.command).toBe('export_library_cancel');
    expect(useUi.getState().notice?.key).toBe('export.cancelled');
  });
});

describe('export of a document', () => {
  let sent: { command: string; request: Record<string, unknown> }[];

  beforeEach(() => {
    activeDocumentInWorkspace();
    sent = [];
    mockIPC((command, args) => {
      if (command.startsWith('export_')) {
        sent.push({ command, request: (args as { request: Record<string, unknown> }).request });
      }
      return command === 'export_pack'
        ? 0
        : { location: '/x', documents: 1, media: 0, missing: [], missingMedia: [] };
    });
  });

  afterEach(() => {
    closeAllSessions();
    clearMocks();
    useStructure.setState({ tags: [], byElement: {} });
  });

  it('names pictures that are not in the export', async () => {
    openMarkdown('Text\n');
    mockIPC(() => ({ location: '/x', documents: 1, media: 0, missing: [], missingMedia: ['Karte'] }));
    expect(await exportActive('markdown')).toBe(true);
    expect(useUi.getState().notice).toMatchObject({
      tone: 'error',
      key: 'export.done',
      details: [{ key: 'export.missingMedia', params: { count: 1, titles: 'Karte' } }],
    });
  });

  it('asks before a Markdown document loses something in its own format', async () => {
    const session = openMarkdown('Text\n');
    const cell = {
      type: 'tableHeader',
      attrs: { colspan: 2, rowspan: 1, colwidth: null },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Kopf' }] }],
    };
    session.editor.commands.setContent({
      type: 'doc',
      content: [{ type: 'table', content: [{ type: 'tableRow', content: [cell] }] }],
    });
    for (const format of ['markdown', 'txt'] as const) {
      const exporting = exportActive(format);
      await vi.waitFor(() => {
        expect(usePrompt.getState().queue[0]?.request.testId).toBe('export-loss-prompt');
      });
      usePrompt.getState().answer('cancel');
      expect(await exporting).toBe(false);
    }
    expect(sent).toEqual([]);
    // Agreed to for saving: the file has lost it already.
    const request = session.saveRequest();
    session.acceptLosses(request.kind === 'blocked' ? request.losses : []);
    expect(await exportActive('markdown')).toBe(true);
    expect(sent[0]?.request['text']).toContain('Kopf');
  });

  it('gives a package the language and the tags of the document', async () => {
    openMarkdown('Text\n');
    useStructure.setState({
      tags: [
        { id: 't1', name: 'Reise', createdAt: '', updatedAt: '' },
        { id: 't2', name: 'Arbeit', createdAt: '', updatedAt: '' },
      ],
      byElement: { [ID]: { subnetIds: [], tagIds: ['t1'] } },
    });
    expect(await exportPackActive()).toBe(true);
    const envelope = JSON.parse(String(sent[0]?.request['document'])) as Record<string, unknown>;
    expect(envelope['language']).toBe('de-DE');
    expect(envelope['tags']).toEqual(['Reise']);
  });
});

describe('backups', () => {
  afterEach(() => {
    clearMocks();
  });

  it('reports a backup, a cancelled one and a restore of stage 5', async () => {
    const overview = {
      target: '/lib/backups',
      defaultTarget: true,
      sameDrive: false,
      automatic: true,
      keep: 7,
      running: false,
      lastBackupAt: null,
    };
    let answer: 'ok' | 'cancelled' = 'ok';
    mockIPC((command) => {
      switch (command) {
        case 'backup_overview':
          return overview;
        case 'backup_create':
          if (answer === 'cancelled') {
            throw { code: 'BACKUP_CANCELLED', messageKey: 'error.backupCancelled' };
          }
          return {
            createdAt: '2026-11-12T10:00:00.000Z',
            appVersion: '0.1.0',
            schemaVersion: 9,
            libraryId: ID,
            documents: 3,
            media: 2,
            bytes: 100,
          };
        case 'backup_restore':
          return { folder: '/neu' };
        case 'backup_open_restored':
          return { state: 'open', library: { displayPath: '/neu' } };
        default:
          return null;
      }
    });
    expect(await useBackup.getState().create()).toBe(true);
    expect(useUi.getState().notice).toMatchObject({ key: 'backup.done', params: { documents: 3, media: 2 } });
    expect(useBackup.getState().overview).toEqual(overview);

    answer = 'cancelled';
    expect(await useBackup.getState().create()).toBe(false);
    expect(useUi.getState().notice).toMatchObject({ tone: 'info', key: 'backup.cancelled' });
    expect(useBackup.getState().busy).toBe(false);

    expect(await useBackup.getState().restore()).toBe(true);
    expect(useLibrary.getState().status).toMatchObject({ state: 'open' });
    expect(useUi.getState().notice?.key).toBe('backup.restored');
  });
});
