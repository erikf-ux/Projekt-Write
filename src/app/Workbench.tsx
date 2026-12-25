/**
 * Main layout (section 11): toolbar, activity bar, side bar with the
 * Explorer, the writing surface with document tabs, status bar. The native
 * menu bar sits above it. Focus mode hides everything except the writing
 * surface.
 */
import {
  Bot,
  Files,
  Network,
  FilePlus,
  FileText,
  Maximize2,
  PanelLeft,
  Save,
  Search,
  Settings,
  SquareTerminal,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityBar } from '@/components/navigation/ActivityBar';
import { Sidebar } from '@/components/layout/Sidebar';
import { StatusBar } from '@/components/layout/StatusBar';
import { TabBar, tabElementId } from '@/components/tabs/TabBar';
import { IconToolbar, type ToolbarItem } from '@/components/toolbar/IconToolbar';
import { useT } from '@/i18n';
import { findConflicts } from '@/modules/commands/keymap';
import { findCommand, runCommand } from '@/modules/commands/registry';
import type { CommandId } from '@/modules/commands/types';
import { Connections } from '@/modules/documents/Connections';
import { restoreSession, startSessionTracking, stopSessionTracking } from '@/modules/documents/sessionTabs';
import { Explorer, EXPLORER_READY_MARK, LIBRARY_OPENING_MARK } from '@/modules/documents/Explorer';
import { OutsideChangeDialog } from '@/modules/documents/OutsideChangeDialog';
import {
  activeDocument,
  showsUnsavedChanges,
  MESH_TAB,
  setOpenRequestsReady,
  useWorkspace,
} from '@/modules/documents/workspaceStore';
import { DocumentEditor, panelElementId } from '@/modules/editor/DocumentEditor';
import { InternalLinkPicker } from '@/modules/editor/InternalLinkPicker';
import { HistoryDialog, VersionNameDialog } from '@/modules/history/HistoryDialog';
import { offerRecovery, RecoveryDialog } from '@/modules/recovery/RecoveryDialog';
import { EditorMenu } from '@/modules/editor/EditorMenu';
import {
  DocumentLanguageDialog,
  openProfileDialog,
  PartLanguageDialog,
} from '@/modules/language-check/DocumentLanguageDialog';
import { documentLanguage, useLanguage } from '@/modules/language-check/languageStore';
import { useLanguageTool } from '@/modules/language-check/languageToolStore';
import { ImageDialog } from '@/modules/editor/ImageDialog';
import { PdfReferenceDialog } from '@/modules/editor/PdfReferenceDialog';
import { LinkDialog } from '@/modules/editor/LinkDialog';
import { MediaPicker } from '@/modules/editor/MediaPicker';
import { StatisticsDialog } from '@/modules/editor/StatisticsDialog';
import { readingMinutes } from '@/modules/editor/statistics';
import { useStatistics } from '@/modules/editor/statisticsStore';
import { useCodeStatus } from '@/modules/editor/code/codeSurface';
import { CodeMenu } from '@/modules/editor/code/codeMenu';
import { GoToLineDialog } from '@/modules/editor/code/GoToLineDialog';
import { CODE_LANGUAGE_NAMES } from '@/modules/editor/code/languageNames';
import { useLibrary } from '@/modules/library/libraryStore';
import { MediaImportDialog } from '@/modules/media/MediaImportDialog';
import { MediaPanels } from '@/modules/media/MediaPanels';
import { mediaById, useMedia } from '@/modules/media/mediaStore';
import { useMesh } from '@/modules/mesh/meshStore';
import { useSuggestions } from '@/modules/mesh/suggestionStore';
import { SearchPanel } from '@/modules/search/SearchPanel';
import { AiPanel } from '@/modules/ai/AiPanel';
import { useAi } from '@/modules/ai/aiStore';
import { useSearch } from '@/modules/search/searchStore';
import { useUi } from '@/modules/settings/uiStore';
import { Breadcrumbs } from '@/modules/structure/Breadcrumbs';
import { SubnetDialog } from '@/modules/structure/SubnetDialog';
import { PrintChoiceDialog } from '@/modules/export/PrintChoiceDialog';
import { SubnetPicker } from '@/modules/structure/SubnetPicker';
import { createSampleSubnets } from '@/modules/structure/sampleSubnets';
import { useStructure } from '@/modules/structure/structureStore';
import { TagManager } from '@/modules/structure/TagManager';
import { TagsDialog } from '@/modules/structure/TagsDialog';
import { useExplorer } from '@/modules/documents/explorerStore';
import { useBindings, useShortcutLabel } from './bindings';
import { focusAfterClose } from './focus';
import { markReadyForInput, SESSION_RESTORED_MARK, TREE_LOADED_MARK } from './readyMark';
import { startPdfTexts, stopPdfTexts } from '@/modules/media/pdfText';
import { stopWatchingDatabaseCheck, watchDatabaseCheck } from '@/modules/library/databaseCheck';
import { takeStartLists } from '@/modules/library/startLists';

/** How often external files are compared with their state on disk. */
export const EXTERNAL_CHECK_MS = 2000;

interface WorkbenchProps {
  /** The first start just ended: open an empty document at once (section 11). */
  openEmptyDocument: boolean;
}

export function Workbench({ openEmptyDocument }: WorkbenchProps) {
  const t = useT();
  const shortcut = useShortcutLabel();
  const bindings = useBindings();
  const status = useLibrary((state) => state.status);
  const library = status?.state === 'open' ? status.library : null;
  const settings = useUi((state) => state.state?.settings);
  const focusMode = useUi((state) => state.focusMode);
  const sideView = useUi((state) => state.sideView);
  const aiAllowed = useAi((state) => state.settings?.enabled === true);
  const update = useUi((state) => state.update);
  const openSettings = useUi((state) => state.openSettings);
  const workspace = useWorkspace();
  const mediaList = useMedia((state) => state.media);
  const mediaTrash = useMedia((state) => state.trash);
  const current = activeDocument(workspace);
  const statistics = useStatistics((state) => (current ? state.byDocument[current.id] : undefined));
  const statisticsOpen = useStatistics((state) => state.dialogOpen);
  const codeStatus = useCodeStatus((state) => (current ? state.byTab[current.id] : undefined));
  const codeLanguage = current?.external?.language ?? null;
  // Read the profile so the status bar follows a change of it.
  useLanguage((state) => (current ? state.profiles[current.id] : undefined));
  const toolStatus = useLanguageTool((state) => state.status);
  // Asks for the add-on once; Rust starts it when it is set up and on.
  useEffect(() => {
    void useLanguageTool.getState().refresh();
  }, []);
  const languageTag = documentLanguage(current && current.external === null ? current.id : null);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const conflicts = useMemo(() => findConflicts(bindings).length, [bindings]);
  const created = useRef(false);

  // A library was opened (or another one): load its documents.
  const libraryKey = library?.displayPath ?? null;
  useEffect(() => {
    if (libraryKey === null) {
      stopPdfTexts();
      return;
    }
    void (async () => {
      // Measured by the E2E test of the reference library (ADR 0017, decision 17).
      performance.clearMarks(EXPLORER_READY_MARK);
      performance.clearMarks(TREE_LOADED_MARK);
      performance.clearMarks(SESSION_RESTORED_MARK);
      performance.mark(LIBRARY_OPENING_MARK);
      stopSessionTracking();
      stopWatchingDatabaseCheck();
      setOpenRequestsReady(false);
      await useWorkspace.getState().reset();
      useStructure.getState().reset();
      useMedia.getState().reset();
      useMesh.getState().reset();
      useSuggestions.getState().reset();
      useExplorer.getState().reset();
      useSearch.getState().reset();
      // Documents and their subnets and tags (Phase 7) load side by side,
      // before the tabs come back. Media (Phase 8) are asked for in the
      // same moment, but last – their answer, thousands of entries in a
      // large library, must not hold up the Explorer – and the tabs do not
      // wait for them. At start, all three were asked for while the
      // workbench rendered (Phase 22).
      const early = takeStartLists(libraryKey);
      const treeLoaded = Promise.all([
        useWorkspace.getState().refresh(early?.documents),
        useStructure.getState().load(early?.structure),
      ]);
      void useMedia.getState().load(early?.media);
      await treeLoaded;
      performance.mark(TREE_LOADED_MARK);
      await createSampleSubnets();
      void useWorkspace.getState().refreshTrash();
      // Stage 1: the tabs of the last session open again.
      await restoreSession();
      performance.mark(SESSION_RESTORED_MARK);
      // Stage 2: unsaved changes from a crash are offered once the tabs are
      // back, so the tab of a restored draft stays the active one.
      await offerRecovery();
      startSessionTracking();
      // Files passed at start or by a second start open now.
      setOpenRequestsReady(true);
      await useWorkspace.getState().takeOpenRequests();
      const { documents, tabs } = useWorkspace.getState();
      if (openEmptyDocument && !created.current && documents.length === 0 && tabs.length === 0) {
        created.current = true;
        await runCommand('document.new');
      }
      // Section 6, "Kaltstart bis zur Eingabemöglichkeit" (E2E measurement).
      markReadyForInput();
      // The check of the whole database runs in the background (Phase 17).
      watchDatabaseCheck();
      // The text of PDFs for the search, one page at a time (Phase 18).
      void startPdfTexts();
    })();
  }, [libraryKey, openEmptyDocument]);

  // No question about the database check after the workbench is gone.
  useEffect(() => stopWatchingDatabaseCheck, []);
  useEffect(() => stopPdfTexts, []);

  // External files: changes from outside every 2 s and when the window
  // gets the focus (ADR 0015, decision 7); the recent list once.
  useEffect(() => {
    const check = () => {
      void useWorkspace.getState().checkExternalFiles();
    };
    void useWorkspace.getState().refreshRecentFiles();
    const timer = setInterval(check, EXTERNAL_CHECK_MS);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);

  // Save on focus loss of the window (section 9).
  useEffect(() => {
    const onBlur = () => {
      void useWorkspace.getState().flushAll();
    };
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  if (!settings) {
    return null;
  }

  const run = (id: CommandId) => () => void runCommand(id);
  const available = (id: CommandId) => findCommand(id)?.isAvailable() ?? false;
  const item = (id: CommandId, icon: ToolbarItem['icon'], extra: Partial<ToolbarItem> = {}): ToolbarItem => {
    const command = findCommand(id);
    return {
      id,
      icon,
      label: command ? t(command.titleKey) : id,
      shortcut: shortcut(id),
      disabled: !available(id),
      onSelect: run(id),
      ...extra,
    };
  };

  const sidebarVisible = settings.sidebar.visible && !focusMode;
  const width = previewWidth ?? settings.sidebar.width;
  const mediaState = { media: mediaList, trash: mediaTrash };
  const tabs = workspace.tabs.flatMap((id) => {
    const view = workspace.views[id];
    if (view) {
      return [
        {
          id,
          title:
            view.kind === 'gallery'
              ? t('media.gallery.title')
              : view.kind === 'mesh'
                ? t('mesh.title')
                : (mediaById(mediaState, view.mediaId)?.title ?? '…'),
          marker: undefined,
          tooltip: undefined,
        },
      ];
    }
    const document = workspace.open[id];
    if (!document) {
      return [];
    }
    const { external } = document;
    const marker =
      document.state === 'error' || document.state === 'blocked'
        ? ('error' as const)
        : external && showsUnsavedChanges(document)
          ? ('unsaved' as const)
          : undefined;
    return [
      {
        id,
        title: document.title,
        marker,
        tooltip: external
          ? t('external.tabTooltip', { name: external.name, folder: external.folder })
          : undefined,
      },
    ];
  });

  return (
    <div
      className="flex h-full flex-col bg-surface text-fg"
      data-testid="workbench"
      data-focus-mode={focusMode}
    >
      {!focusMode ? (
        <header className="flex h-9 shrink-0 items-center border-b border-muted/40 bg-sidebar px-2">
          <IconToolbar
            label={t('toolbar.label')}
            orientation="horizontal"
            testId="toolbar"
            items={[
              item('sidebar.toggle', PanelLeft, { pressed: settings.sidebar.visible }),
              item('document.new', FilePlus),
              item('document.save', Save),
              item('palette.show', SquareTerminal),
              item('focus.toggle', Maximize2),
              item('settings.open', Settings),
            ]}
          />
        </header>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {!focusMode ? (
          <ActivityBar
            label={t('activity.label')}
            items={[
              item('explorer.focus', Files, {
                label: t('activity.explorer'),
                pressed: settings.sidebar.visible && sideView === 'explorer',
              }),
              item('search.focus', Search, {
                label: t('activity.search'),
                pressed: settings.sidebar.visible && sideView === 'search',
              }),
              item('editor.focus', FileText, { label: t('activity.editor') }),
              item('mesh.open', Network, {
                label: t('activity.mesh'),
                pressed: workspace.active === MESH_TAB,
              }),
              // Only while the cloud AI is allowed (ADR 0045, decision 1).
              ...(aiAllowed
                ? [
                    item('ai.focus', Bot, {
                      label: t('activity.ai'),
                      pressed: settings.sidebar.visible && sideView === 'ai',
                    }),
                  ]
                : []),
            ]}
            bottom={[item('settings.open', Settings)]}
          />
        ) : null}
        {sidebarVisible ? (
          <Sidebar
            width={width}
            onResize={(next, final) => {
              if (final) {
                setPreviewWidth(null);
                void update({ sidebar: { ...settings.sidebar, width: next } });
              } else {
                setPreviewWidth(next);
              }
            }}
          >
            {/* The Explorer stays mounted under the search: its tree and
                scroll position survive the switch. */}
            <div className="flex h-full min-h-0 flex-col" hidden={sideView !== 'explorer'}>
              <div className="min-h-0 flex-1">
                <Explorer
                  onNewDocument={run('document.new')}
                  newDocumentShortcut={shortcut('document.new')}
                  renameShortcut={shortcut('document.rename')}
                />
              </div>
              <Connections />
            </div>
            {sideView === 'search' ? <SearchPanel /> : null}
            {sideView === 'ai' && aiAllowed ? <AiPanel /> : null}
          </Sidebar>
        ) : null}
        <main className="flex min-w-0 flex-1 flex-col" aria-label={t('main.label')}>
          {!focusMode ? (
            <TabBar
              tabs={tabs}
              active={workspace.active}
              panelId={panelElementId}
              closeShortcut={shortcut('tab.close')}
              onActivate={(id) => {
                workspace.activate(id);
              }}
              onClose={(id, fromKeyboard) => {
                void workspace.closeTab(id).then(() => {
                  focusAfterClose(fromKeyboard === true);
                });
              }}
              onCloseOthers={(id) => {
                void workspace.closeOthers(id).then(() => {
                  focusAfterClose(false);
                });
              }}
              onCloseAll={() => {
                void workspace.closeAll().then(() => {
                  focusAfterClose(false);
                });
              }}
              onMove={(id, index) => {
                workspace.moveTab(id, index);
              }}
            />
          ) : null}
          {!focusMode && current && !current.external ? (
            <Breadcrumbs documentId={current.id} title={current.title} />
          ) : null}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <DocumentEditor
              tabs={workspace.tabs}
              open={workspace.open}
              active={workspace.active}
              tabElementId={tabElementId}
              limitLineWidth={settings.limitLineWidth}
              lineWidth={settings.lineWidth}
              focusMode={focusMode}
              readOnly={status?.state !== 'open'}
              onNewDocument={available('document.new') ? run('document.new') : null}
              newDocumentShortcut={shortcut('document.new')}
            />
            <MediaPanels
              tabs={workspace.tabs}
              views={workspace.views}
              active={workspace.active}
              tabElementId={tabElementId}
            />
          </div>
        </main>
      </div>
      {!focusMode ? (
        <StatusBar
          library={library}
          saveState={current?.loaded ? current.state : null}
          format={current?.format ?? null}
          view={current?.loaded ? current.view : null}
          zoom={settings.zoom}
          conflicts={conflicts}
          statistics={
            current?.loaded && statistics
              ? {
                  words: statistics.document.words,
                  selectedWords: statistics.selection?.words ?? null,
                  minutes: settings.readingTime.visible
                    ? readingMinutes(
                        statistics.selection?.words ?? statistics.document.words,
                        settings.readingTime.wordsPerMinute,
                      )
                    : null,
                }
              : null
          }
          external={
            current?.loaded && current.external
              ? {
                  folder: current.external.folder,
                  encoding: current.external.encoding,
                  lineEnding: current.external.lineEnding,
                  textFile: current.format !== 'pwrite' && !current.readOnly,
                  fileReadOnly: current.external.fileReadOnly,
                  unsaved: showsUnsavedChanges(current),
                  onEncoding: (encoding) => {
                    workspace.setEncoding(current.id, encoding);
                  },
                  onLineEnding: (lineEnding) => {
                    workspace.setLineEnding(current.id, lineEnding);
                  },
                }
              : null
          }
          code={
            current?.loaded && codeLanguage !== null
              ? {
                  language: CODE_LANGUAGE_NAMES[codeLanguage],
                  status: codeStatus ?? null,
                  onGoToLine: () => void runCommand('code.goToLine'),
                }
              : null
          }
          language={
            current?.loaded && current.external === null
              ? { tag: languageTag, off: !settings.languageCheck.enabled }
              : null
          }
          languageTool={
            toolStatus?.configured && toolStatus.enabled && toolStatus.state !== 'off'
              ? toolStatus.state
              : null
          }
          onLanguage={() => {
            if (current) {
              openProfileDialog(current.id);
            }
          }}
          onShowStatistics={() => {
            useStatistics.getState().showDialog(true);
          }}
          onRetrySave={() => {
            if (current) {
              void workspace.save(current.id);
            }
          }}
          onResetZoom={() => void update({ zoom: 1 })}
          onShowConflicts={() => {
            openSettings('shortcuts');
          }}
        />
      ) : (
        <p className="sr-only" role="status">
          {t('focus.hint', { shortcut: shortcut('focus.toggle') ?? 'F11' })}
        </p>
      )}
      <LinkDialog />
      <InternalLinkPicker />
      <MediaPicker />
      <ImageDialog />
      <PdfReferenceDialog />
      <HistoryDialog />
      <RecoveryDialog />
      <EditorMenu />
      <CodeMenu />
      <GoToLineDialog />
      <DocumentLanguageDialog />
      <PartLanguageDialog />
      <VersionNameDialog />
      <SubnetDialog />
      <PrintChoiceDialog />
      <SubnetPicker />
      <TagsDialog />
      <TagManager />
      <MediaImportDialog />
      {current ? <OutsideChangeDialog document={current} /> : null}
      {statisticsOpen && statistics ? (
        <StatisticsDialog
          statistics={statistics}
          wordsPerMinute={settings.readingTime.visible ? settings.readingTime.wordsPerMinute : null}
          onClose={() => {
            useStatistics.getState().showDialog(false);
          }}
        />
      ) : null}
    </div>
  );
}
