import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useLibrary } from '@/modules/library/libraryStore';
import { useUi } from '@/modules/settings/uiStore';
import type { MenuCommand } from '@/types/generated/MenuCommand';
import type { UiState } from '@/types/generated/UiState';
import { createAppCommands } from './commands';
import { closeSession, openSession, takeFocusRequest } from '@/modules/editor/session';
import { focusEditor } from './focus';
import { EXPLORER_LIST_ID } from '@/modules/documents/Explorer';
import { useExplorer } from '@/modules/documents/explorerStore';
import { panelElementId } from '@/modules/editor/DocumentEditor';
import { createFormatCommands } from './formatCommands';
import { menuItems, syncNativeMenu } from './nativeMenu';
import { registerCommands } from '@/modules/commands/registry';
import { useMedia } from '@/modules/media/mediaStore';
import { useStructure } from '@/modules/structure/structureStore';
import { MESH_TAB } from '@/modules/documents/workspaceStore';
import { DEFAULT_PRINT_SETTINGS } from '@/modules/export/printTemplate';

const commands = [...createAppCommands(), ...createFormatCommands()];
const available = () =>
  commands
    .filter((command) => command.isAvailable())
    .map((command) => command.id)
    .sort();

const uiState: UiState = {
  settings: {
    language: 'de',
    theme: 'system',
    zoom: 1,
    sidebar: { visible: true, width: 260 },
    limitLineWidth: true,
    lineWidth: 90,
    surface: { style: 'both', color: null },
    zoomSpeed: 1,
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
    print: DEFAULT_PRINT_SETTINGS,
  },
  locale: 'de',
  platform: 'linux',
  readOnly: false,
  customThemes: [],
};

const openLibrary = {
  state: 'open',
  settingsNotice: null,
  library: {
    displayPath: '/x/Bibliothek',
    name: 'Bibliothek',
    location: { kind: 'local' },
    locationAccepted: true,
    journalMode: 'wal',
    schemaVersion: 3,
    documentCount: 0,
    notes: { removedTempFiles: 0, orphanedFiles: [], unknownEntries: [] },
  },
} as never;

function openDocument(id: string, state: 'saved' | 'pending' = 'saved') {
  useWorkspace.setState((current) => ({
    tabs: [...current.tabs, id],
    active: id,
    open: {
      ...current.open,
      [id]: {
        id,
        title: id,
        format: 'md',
        loadedText: '',
        savedText: '',
        revision: 0,
        state,
        error: null,
        losses: [],
        view: 'rich',
        viewIssues: [],
        loaded: true,
        readOnly: false,
        generation: 0,
        external: null,
      },
    },
  }));
}

describe('command availability (the palette shows only working commands)', () => {
  beforeEach(() => {
    useUi.setState({ state: uiState, focusMode: false, paletteOpen: false, settingsSection: null });
    useWorkspace.setState({ tabs: [], active: null, open: {}, documents: [] });
    useLibrary.setState({
      status: { state: 'closed', configuredPath: null, error: null, settingsNotice: null },
    });
  });
  afterEach(() => {
    useUi.setState({ state: null });
  });

  it('offers no document functions without a library', () => {
    const ids = available();
    expect(ids).not.toContain('document.new');
    expect(ids).not.toContain('sidebar.toggle');
    expect(ids).not.toContain('focus.toggle');
    expect(ids).toContain('palette.show');
    expect(ids).toContain('app.quit');
  });

  it('offers tab functions only for open tabs and saving only for unsaved text', () => {
    useLibrary.setState({ status: openLibrary });
    expect(available()).toContain('document.new');
    for (const id of ['tab.close', 'tab.next', 'document.save', 'document.rename', 'editor.focus']) {
      expect(available()).not.toContain(id);
    }
    openDocument('a');
    expect(available()).toContain('tab.close');
    expect(available()).not.toContain('tab.next');
    expect(available()).not.toContain('document.save');
    openDocument('b', 'pending');
    expect(available()).toEqual(
      expect.arrayContaining(['tab.next', 'tab.previous', 'tab.moveLeft', 'document.save']),
    );
    expect(available()).not.toContain('tab.moveRight');
  });

  // ADR 0044: code files are external files the library does not take.
  it('offers the code commands for code files and keeps them out of the library', async () => {
    useLibrary.setState({ status: openLibrary });
    const external = {
      fileId: 'py',
      name: 'rechner.py',
      folder: '/x',
      language: 'python' as const,
      encoding: 'utf8' as const,
      lineEnding: 'lf' as const,
      savedEncoding: 'utf8' as const,
      savedLineEnding: 'lf' as const,
      mixedLineEndings: false,
      fileReadOnly: false,
      outside: null,
      outsideDeferred: false,
      differsFromFile: false,
    };
    openDocument('ext:txt');
    const open = useWorkspace.getState().open;
    const base = open['ext:txt'];
    if (!base) {
      throw new Error('tab missing');
    }
    useWorkspace.setState({
      open: {
        ...open,
        'ext:txt': { ...base, format: 'txt', view: 'plain', external: { ...external, language: null } },
      },
    });
    expect(available()).toContain('document.takeIntoLibrary');
    expect(available()).toContain('document.newCode');
    expect(available()).not.toContain('code.goToLine');
    useWorkspace.setState({
      open: { ...open, 'ext:txt': { ...base, format: 'txt', view: 'plain', external } },
    });
    expect(available()).not.toContain('document.takeIntoLibrary');
    // The code commands need the editor, which loads with the tab.
    expect(available()).not.toContain('code.goToLine');
    const { openCodeSession } = await import('@/modules/editor/code/codeSession');
    const session = openCodeSession({
      id: 'ext:txt',
      text: 'x = 1\n',
      language: 'python',
      fileName: 'rechner.py',
      label: 'rechner.py',
      editable: true,
      onChange: vi.fn(),
      onBlur: vi.fn(),
    });
    expect(available()).toEqual(expect.arrayContaining(['code.goToLine', 'code.toggleWrap', 'find.show']));
    expect(available()).not.toContain('editor.toggleSource');
    closeSession(session.id);
  });

  it('asks the postponed question about a change from outside when saving', async () => {
    openDocument('ext:a', 'pending');
    const base = useWorkspace.getState().open['ext:a'];
    if (!base) {
      throw new Error('tab missing');
    }
    const external = {
      fileId: 'a',
      name: 'a.txt',
      folder: '/x',
      language: null,
      encoding: 'utf8' as const,
      lineEnding: 'lf' as const,
      savedEncoding: 'utf8' as const,
      savedLineEnding: 'lf' as const,
      mixedLineEndings: false,
      fileReadOnly: false,
      outside: 'missing' as const,
      outsideDeferred: true,
      differsFromFile: true,
    };
    const save = vi.fn(() => Promise.resolve(false));
    const real = useWorkspace.getState().save;
    useWorkspace.setState({ open: { 'ext:a': { ...base, external } }, save });
    await commands.find((command) => command.id === 'document.save')?.run();
    useWorkspace.setState({ save: real });
    expect(save).toHaveBeenCalledWith('ext:a');
    expect(useWorkspace.getState().open['ext:a']?.external?.outsideDeferred).toBe(false);
  });

  it('hides settings that are already in effect', () => {
    expect(available()).not.toContain('zoom.reset');
    expect(available()).not.toContain('theme.system');
    expect(available()).toContain('theme.dark');
    useUi.setState({ state: { ...uiState, settings: { ...uiState.settings, zoom: 2, theme: 'dark' } } });
    expect(available()).not.toContain('zoom.in');
    expect(available()).not.toContain('theme.dark');
    expect(available()).toEqual(expect.arrayContaining(['zoom.reset', 'zoom.out', 'theme.system']));
  });

  it('offers wider and narrower lines only within 50 to 200 characters (ADR 0032)', () => {
    expect(available()).toEqual(
      expect.arrayContaining([
        'lineWidth.toggle',
        'lineWidth.wider',
        'lineWidth.narrower',
        'lineWidth.settings',
      ]),
    );
    const width = (lineWidth: number, limitLineWidth = true) => {
      useUi.setState({ state: { ...uiState, settings: { ...uiState.settings, lineWidth, limitLineWidth } } });
    };
    width(200);
    expect(available()).not.toContain('lineWidth.wider');
    expect(available()).toContain('lineWidth.narrower');
    width(50);
    expect(available()).not.toContain('lineWidth.narrower');
    expect(available()).toContain('lineWidth.wider');
    // At full width both turn the limit on again.
    width(200, false);
    expect(available()).toEqual(expect.arrayContaining(['lineWidth.wider', 'lineWidth.narrower']));
  });

  it('registers every item of the native menu', () => {
    const menu: Record<MenuCommand, true> = {
      'document.new': true,
      'document.save': true,
      'document.openFile': true,
      'document.newCode': true,
      'document.saveAs': true,
      'document.print': true,
      'export.pdf': true,
      'backup.create': true,
      'tab.close': true,
      'settings.open': true,
      'app.quit': true,
      'palette.show': true,
      'sidebar.toggle': true,
      'focus.toggle': true,
      'zoom.in': true,
      'zoom.out': true,
      'zoom.reset': true,
      'edit.undo': true,
      'edit.redo': true,
      'find.show': true,
      'replace.show': true,
      'search.focus': true,
      'editor.toggleSource': true,
      'code.goToLine': true,
      'code.toggleWrap': true,
      'statistics.show': true,
      'format.bold': true,
      'format.italic': true,
      'format.underline': true,
      'format.strike': true,
      'format.code': true,
      'format.paragraph': true,
      'format.heading1': true,
      'format.heading2': true,
      'format.heading3': true,
      'format.bulletList': true,
      'format.orderedList': true,
      'format.taskList': true,
      'format.blockquote': true,
      'format.codeBlock': true,
      'format.link': true,
      'format.image': true,
      'format.pdfReference': true,
      'format.horizontalRule': true,
      'format.table': true,
      'table.rowAbove': true,
      'table.rowBelow': true,
      'table.columnLeft': true,
      'table.columnRight': true,
      'table.rowDelete': true,
      'table.columnDelete': true,
      'table.headerRow': true,
      'table.delete': true,
      'document.newRichText': true,
      'document.rename': true,
      'document.copy': true,
      'document.moveTo': true,
      'document.assignTo': true,
      'document.tags': true,
      'document.toggleFavorite': true,
      'document.archive': true,
      'document.unarchive': true,
      'document.saveVersion': true,
      'document.history': true,
      'document.delete': true,
      'subnet.new': true,
      'media.gallery': true,
      'media.import': true,
      'media.importFolder': true,
      'mesh.open': true,
      'ai.focus': true,
    };
    const ids = new Set(commands.map((command) => command.id));
    for (const id of Object.keys(menu)) {
      expect(ids.has(id as MenuCommand), id).toBe(true);
    }
  });

  it('has a title in both languages for every command', async () => {
    const { dictionaries } = await import('@/i18n');
    for (const command of commands) {
      expect(dictionaries.de[command.titleKey]).toBeTruthy();
      expect(dictionaries.en[command.titleKey]).toBeTruthy();
    }
  });
});

describe('the library menu of the native menu bar (Phase 17)', () => {
  const summary = (id: string, archivedAt: string | null) =>
    ({ id, title: id, archivedAt, deletedAt: null, favoritedAt: null }) as never;
  const enabled = () =>
    Object.entries(menuItems())
      .filter(([, item]) => item.enabled)
      .map(([id]) => id);

  beforeEach(() => {
    registerCommands(commands);
    useUi.setState({ state: uiState, focusMode: false, paletteOpen: false, settingsSection: null });
    useWorkspace.setState({ tabs: [], active: null, open: {}, views: {}, documents: [], trash: [] });
    useLibrary.setState({ status: openLibrary });
    useMedia.setState({ importing: null });
    useStructure.setState({ subnets: [] });
  });
  afterEach(() => {
    useUi.setState({ state: null });
    registerCommands([]);
    clearMocks();
  });

  it('enables the document items only for an open library document, as the palette does', () => {
    expect(enabled()).toEqual(
      expect.arrayContaining([
        'document.newRichText',
        'subnet.new',
        'media.gallery',
        'media.import',
        'mesh.open',
      ]),
    );
    expect(enabled()).not.toContain('document.rename');
    expect(enabled()).not.toContain('document.delete');

    openDocument('a');
    useWorkspace.setState({ documents: [summary('a', null)] });
    expect(enabled()).not.toContain('document.assignTo');
    // Assigning needs a subnet.
    useStructure.setState({ subnets: [{ id: 's' }] as never });
    expect(enabled()).toEqual(
      expect.arrayContaining([
        'document.rename',
        'document.copy',
        'document.moveTo',
        'document.assignTo',
        'document.tags',
        'document.toggleFavorite',
        'document.archive',
        'document.saveVersion',
        'document.history',
        'document.delete',
      ]),
    );
    expect(enabled()).not.toContain('document.unarchive');

    // An archived document can be taken out of the archive, not moved.
    useWorkspace.setState({ documents: [summary('a', '2026-12-05T10:00:00Z')] });
    expect(enabled()).toContain('document.unarchive');
    expect(enabled()).not.toContain('document.archive');
    expect(enabled()).not.toContain('document.moveTo');

    // The Mesh tab is no document.
    useWorkspace.setState({ active: MESH_TAB });
    expect(enabled()).not.toContain('document.rename');
  });

  it('reports a running media import to the menu at once', async () => {
    const sent: Record<string, { enabled: boolean }>[] = [];
    mockIPC((command, payload) => {
      if (command === 'ui_menu_state') {
        sent.push((payload as { request: { items: Record<string, { enabled: boolean }> } }).request.items);
      }
      return null;
    });
    const stop = syncNativeMenu();
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['media.import']?.enabled).toBe(true);
    });
    useMedia.setState({
      importing: { phase: 'preparing', batchId: 'b', source: 'files', done: 0, total: 1 } as never,
    });
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['media.import']?.enabled).toBe(false);
    });
    expect(sent.at(-1)?.['media.importFolder']?.enabled).toBe(false);
    expect(sent).toHaveLength(2);
    stop();
  });

  it('enables formatting once the writing surface of the tab is there', async () => {
    const sent: Record<string, { enabled: boolean }>[] = [];
    mockIPC((command, payload) => {
      if (command === 'ui_menu_state') {
        sent.push((payload as { request: { items: Record<string, { enabled: boolean }> } }).request.items);
      }
      return null;
    });
    openDocument('a');
    const stop = syncNativeMenu();
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['format.bold']?.enabled).toBe(false);
    });
    openSession({
      id: 'a',
      format: 'md',
      text: 'Text',
      label: 'a',
      editable: true,
      onChange: () => undefined,
      onBlur: () => undefined,
    });
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['format.bold']?.enabled).toBe(true);
    });
    stop();
    closeSession('a');
  });

  it('opens the menu "Tabelle" while the cursor is in a table', async () => {
    const sent: Record<string, { enabled: boolean }>[] = [];
    mockIPC((command, payload) => {
      if (command === 'ui_menu_state') {
        sent.push((payload as { request: { items: Record<string, { enabled: boolean }> } }).request.items);
      }
      return null;
    });
    openDocument('a');
    const session = openSession({
      id: 'a',
      format: 'md',
      text: 'Text\n\n| A   |\n| --- |\n| 1   |\n',
      label: 'a',
      editable: true,
      onChange: () => undefined,
      onBlur: () => undefined,
    });
    const stop = syncNativeMenu();
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['table.rowBelow']?.enabled).toBe(false);
    });
    // Behind the text (6) begin the table, its row, the cell and its paragraph.
    session.editor.commands.setTextSelection(10);
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['table.rowBelow']?.enabled).toBe(true);
    });
    session.editor.commands.setTextSelection(1);
    await vi.waitFor(() => {
      expect(sent.at(-1)?.['table.rowBelow']?.enabled).toBe(false);
    });
    expect(sent).toHaveLength(3);
    stop();
    closeSession('a');
  });
});

describe('commands that need the Explorer', () => {
  beforeEach(() => {
    useLibrary.setState({ status: openLibrary });
    useWorkspace.setState({ tabs: [], active: null, open: {}, documents: [], renaming: null });
    mockIPC((_command, args) => ({
      ...uiState,
      settings: (args as { request: { settings: UiState['settings'] } }).request.settings,
    }));
  });
  afterEach(() => {
    clearMocks();
    useUi.setState({ state: null, sideView: 'explorer' });
  });
  const run = async (id: string) => {
    await commands.find((command) => command.id === id)?.run();
  };

  it.each([true, false])('show it instead of the search (side bar visible: %s)', async (visible) => {
    openDocument('a');
    const settings = { ...uiState.settings, sidebar: { visible, width: 260 } };
    for (const id of ['document.rename', 'explorer.filter', 'explorer.focus']) {
      useUi.setState({ state: { ...uiState, settings }, focusMode: false, sideView: 'search' });
      await run(id);
      expect(useUi.getState().sideView).toBe('explorer');
      expect(useUi.getState().state?.settings.sidebar.visible).toBe(true);
    }
    expect(useWorkspace.getState().renaming).toBe('a');
    // A place shown from the breadcrumbs or a dialog, too.
    useUi.setState({ state: { ...uiState, settings }, sideView: 'search' });
    useExplorer.getState().revealRow('s:x');
    expect(useUi.getState().sideView).toBe('explorer');
    expect(useUi.getState().state?.settings.sidebar.visible).toBe(true);
    useExplorer.getState().reset();
  });
});

describe('focusEditor', () => {
  afterEach(() => {
    document.body.replaceChildren();
    useWorkspace.setState({ tabs: [], active: null, open: {}, views: {} });
  });

  it('puts the focus into the converted text, and leaves it alone when nothing was converted', async () => {
    openDocument('doc');
    const convertDocument = vi.fn(() => Promise.resolve(false));
    useWorkspace.setState({ convertDocument });
    const command = commands.find((item) => item.id === 'document.convertToText');
    await command?.run();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(takeFocusRequest('doc')).toBe(false);
    convertDocument.mockResolvedValue(true);
    await command?.run();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(convertDocument).toHaveBeenCalledTimes(2);
    expect(takeFocusRequest('doc')).toBe(true);
  });

  it('focuses the view of a tab without text, and the Explorer without a tab', async () => {
    document.body.innerHTML = `<div id="${EXPLORER_LIST_ID}" tabindex="0"></div><section id="${panelElementId(MESH_TAB)}"></section>`;
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    useWorkspace.setState({ tabs: [MESH_TAB], active: MESH_TAB, views: { [MESH_TAB]: { kind: 'mesh' } } });
    focusEditor();
    await vi.waitFor(() => {
      expect(document.activeElement?.id).toBe(panelElementId(MESH_TAB));
    });
    useWorkspace.setState({ tabs: [], active: null, views: {} });
    focusEditor();
    await vi.waitFor(() => {
      expect(document.activeElement?.id).toBe(EXPLORER_LIST_ID);
    });
    vi.restoreAllMocks();
  });
});
