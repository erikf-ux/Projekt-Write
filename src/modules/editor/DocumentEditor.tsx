/**
 * The writing surface of Phase 4 (section 12): one editor session per tab
 * (`session.ts`), rich text for `.md` with a source view, plain text for
 * `.txt`. Hidden tabs stay mounted, so switching is instant and every tab
 * keeps its undo history while it is open.
 *
 * Above the text: why a Markdown document opened in the source view
 * (round-trip probe), and what saving as Markdown would lose (loss check,
 * section 10), with "Trotzdem speichern" and "Abbrechen". External files
 * add notes for a postponed change from outside, a read-only file, mixed
 * line endings and failed saves with the way out ("Speichern unter",
 * "Als UTF-8 speichern").
 *
 * Code files (ADR 0044) get a code session in CodeMirror instead, loaded
 * with the first code tab; they have no sheet, no app context menu for
 * rich text and no language check.
 */
import { FilePlus, X } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react';
import { isContextMenuKey } from '@/components/ContextMenu';
import { errorText } from '@/components/errorText';
import { translate, useLocale, useT, type MessageKey } from '@/i18n';
import {
  setDocumentSource,
  setTabEditable,
  useWorkspace,
  type OpenDocument,
} from '@/modules/documents/workspaceStore';
import { LOSS_KEYS } from './markdown/lossKeys';
import type { Loss } from './markdown/losses';
import type { ProbeIssue } from './markdown/probe';
import { FindBar } from './find/FindBar';
import { useFind } from './find/findStore';
import { mediaById, useMedia } from '@/modules/media/mediaStore';
import { DEFAULT_LINE_WIDTH } from '@/modules/settings/lineWidth';
import { useUi } from '@/modules/settings/uiStore';
import { designColors, sheetVariables } from './surface';
import { useImageDialog } from './ImageDialog';
import { useInternalLinkPicker } from './InternalLinkPicker';
import { setImageEditor } from './schema/image';
import { setPdfReferenceHost } from './schema/pdfReferenceView';
import { pdfPageSource } from '@/modules/media/pdfPages';
import { openLink } from './links';
import { takePendingSelection } from '@/modules/documents/sessionTabs';
import { getSession, getTextSession, linkAt, openSession, takeFocusRequest, takeKeptPlace } from './session';
import { getCodeSession, loadCodeEditor, type CodeSurface } from './code/codeSurface';
import { openCodeMenuAt, openCodeMenuAtCursor } from './code/codeMenu';
import { openEditorMenuAt, openEditorMenuAtCursor } from './EditorMenu';
import './editor.css';

// A double click on a library image opens "Bild bearbeiten" (`ImageDialog`).
setImageEditor((position) => {
  const tab = useWorkspace.getState().active;
  if (tab && getSession(tab)?.editor.isEditable === true) {
    useImageDialog.getState().open(tab, position);
  }
});

// PDF references (ADR 0031): their cards read the media of the library,
// open like links and draw shown pages with PDF.js.
setPdfReferenceHost({
  medium: (id) => {
    const medium = mediaById(useMedia.getState(), id);
    return medium
      ? {
          kind: medium.kind,
          title: medium.title,
          originalName: medium.originalName,
          pageCount: medium.pageCount,
        }
      : null;
  },
  subscribe: (listener) =>
    useMedia.subscribe((state, previous) => {
      if (state.media !== previous.media || state.trash !== previous.trash) {
        listener();
      }
    }),
  open: (href) => {
    // A reference opens its medium; the target only matters for documents.
    void openLink(href, 'newTab', useWorkspace.getState().active);
  },
  pages: {
    ...pdfPageSource,
    pageCount: async (id) => {
      const count = await pdfPageSource.pageCount(id);
      void useMedia.getState().setPageCount(id, count);
      return count;
    },
  },
});

/** Pasted or dropped files: imported into the library, then inserted. */
async function insertMediaFiles(tab: string, files: File[], position: number | null): Promise<void> {
  const media = await useMedia.getState().importForEditor(files);
  getSession(tab)?.insertMedia(
    media.map((medium) =>
      medium.kind === 'image'
        ? { kind: 'image', id: medium.id, alt: medium.description || medium.title }
        : { kind: 'link', id: medium.id, text: medium.title, page: null },
    ),
    position,
  );
}

export function panelElementId(id: string): string {
  return `pw-panel-${id}`;
}

interface DocumentEditorProps {
  tabs: readonly string[];
  open: Readonly<Record<string, OpenDocument>>;
  active: string | null;
  tabElementId: (id: string) => string;
  limitLineWidth: boolean;
  /** Characters per line while `limitLineWidth` (ADR 0032). */
  lineWidth?: number;
  focusMode: boolean;
  /** While the library moves, nothing can be saved. */
  readOnly: boolean;
  onNewDocument: (() => void) | null;
  newDocumentShortcut?: string | undefined;
}

export function DocumentEditor({
  tabs,
  open,
  active,
  tabElementId,
  limitLineWidth,
  lineWidth = DEFAULT_LINE_WIDTH,
  focusMode,
  readOnly,
  onNewDocument,
  newDocumentShortcut,
}: DocumentEditorProps) {
  const t = useT();

  if (tabs.length === 0) {
    return (
      <div
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-muted"
        data-testid="editor-empty"
      >
        <p className="text-ui">{t('editor.empty')}</p>
        {onNewDocument ? (
          <button
            type="button"
            className="text-ui inline-flex h-7 items-center gap-2 rounded-pw bg-accent px-3 font-medium text-surface"
            onClick={onNewDocument}
          >
            <FilePlus aria-hidden="true" className="size-3.5" />
            {t('command.document.new')}
            {newDocumentShortcut ? <kbd className="font-sans">{newDocumentShortcut}</kbd> : null}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative min-h-0 flex-1">
      {tabs.map((id) => {
        const document = open[id];
        return document ? (
          <DocumentPanel
            key={id}
            document={document}
            hidden={id !== active}
            labelledBy={tabElementId(id)}
            limitLineWidth={limitLineWidth}
            lineWidth={lineWidth}
            focusMode={focusMode}
            readOnly={readOnly}
          />
        ) : null;
      })}
    </div>
  );
}

/** The library id of a tab; null for an external file. */
function libraryId(id: string): string | null {
  return id.startsWith('ext:') ? null : id;
}

interface DocumentPanelProps {
  document: OpenDocument;
  hidden: boolean;
  labelledBy: string;
  limitLineWidth: boolean;
  lineWidth: number;
  focusMode: boolean;
  readOnly: boolean;
}

function DocumentPanel({
  document,
  hidden,
  labelledBy,
  limitLineWidth,
  lineWidth,
  focusMode,
  readOnly: libraryReadOnly,
}: DocumentPanelProps) {
  const t = useT();
  // The writing surface as a sheet (ADR 0035); its colours follow the design.
  const surface = useUi((store) => store.state?.settings.surface);
  const theme = useUi((store) => store.state?.settings.theme);
  const sheet = useMemo(
    () => (surface ? sheetVariables(surface, designColors()) : {}),
    // The design's colours change with the theme.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surface?.style, surface?.color, theme],
  );
  const host = useRef<HTMLDivElement>(null);
  const { id, loaded, generation } = document;
  // A code file (ADR 0044): CodeMirror instead of Tiptap, for the life of the tab.
  const language = document.external?.language ?? null;
  const fileName = document.external?.name ?? document.title;
  const [codeFailed, setCodeFailed] = useState(false);
  // The library is not writable, or the file is of a newer format version.
  const readOnly = libraryReadOnly || document.readOnly;
  // `.pwrite` has no source view: content that does not fit cannot be shown.
  const unreadable = document.format === 'pwrite' && document.viewIssues.length > 0;
  const find = useFind((state) => state.bars[document.id]);
  const label = t('editor.label', { title: document.title });

  // The session is created once per tab, from the values of that moment;
  // later changes reach it through the effects below.
  const attach = useEffectEvent((element: HTMLDivElement) => {
    const session = openSession({
      id,
      format: document.format,
      text: document.loadedText,
      label,
      editable: !readOnly,
      onChange: () => {
        useWorkspace.getState().edit(id);
      },
      onBlur: () => {
        void useWorkspace.getState().flush(id);
      },
      // Ctrl+click: a document opens in a new tab (ADR 0032).
      onOpenLink: (href) => {
        void openLink(href, 'newTab', id);
      },
      onInternalLinkRequest: () => {
        useInternalLinkPicker.getState().open(id);
      },
      onMediaFiles: (files, position) => {
        void insertMediaFiles(id, files, position);
      },
    });
    setDocumentSource(id, session);
    element.append(session.root);
    // Stage 1: view and selection of the last session.
    const restored = takePendingSelection(id) ?? takeKeptPlace(id);
    if (restored) {
      if (restored.view === 'source' && session.isMarkdown && session.view === 'rich') {
        session.toggleView();
      }
      try {
        session.restoreSelection(restored.anchor, restored.head);
      } catch {
        // A selection that no longer fits stays at the start.
      }
    }
    useWorkspace
      .getState()
      .attachView(
        id,
        session.view === 'rich' ? 'rich' : session.isMarkdown ? 'source' : 'plain',
        session.openIssues,
      );
    if (takeFocusRequest(id)) {
      session.focus();
    }
    return session;
  });

  const attachCode = useEffectEvent(
    (element: HTMLDivElement, open: Awaited<ReturnType<typeof loadCodeEditor>>['openCodeSession']) => {
      if (language === null) {
        return null;
      }
      const session: CodeSurface = open({
        id,
        text: document.loadedText,
        language,
        fileName,
        label,
        editable: !readOnly,
        onChange: () => {
          useWorkspace.getState().edit(id);
        },
        onBlur: () => {
          void useWorkspace.getState().flush(id);
        },
      });
      setDocumentSource(id, session);
      element.append(session.root);
      const restored = takePendingSelection(id);
      if (restored) {
        try {
          session.restoreSelection(restored.anchor, restored.head);
        } catch {
          // A selection that no longer fits stays at the start.
        }
      }
      useWorkspace.getState().attachView(id, 'plain', []);
      if (takeFocusRequest(id)) {
        session.focus();
      }
      return session;
    },
  );

  // A tab gets its writing surface when it is first shown, not when it
  // opens behind others (restored session, ADR 0036); then it keeps it.
  const [shown, setShown] = useState(!hidden);
  if (!hidden && !shown) {
    setShown(true);
  }

  useEffect(() => {
    const element = host.current;
    if (!loaded || !shown || !element) {
      return;
    }
    if (language !== null) {
      let cancelled = false;
      let session: CodeSurface | null = null;
      loadCodeEditor().then(
        ({ openCodeSession }) => {
          if (!cancelled) {
            session = attachCode(element, openCodeSession);
          }
        },
        () => {
          if (!cancelled) {
            setCodeFailed(true);
          }
        },
      );
      return () => {
        cancelled = true;
        session?.root.remove();
      };
    }
    const session = attach(element);
    return () => {
      session.root.remove();
    };
    // The language of a tab never changes from code to text or back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, loaded, shown, generation]);

  // "Speichern unter" may give a code file another language.
  useEffect(() => {
    if (language !== null) {
      getCodeSession(id)?.setLanguage(language, fileName);
    }
  }, [id, language, fileName]);

  useEffect(() => {
    setTabEditable(id, !readOnly);
  }, [id, readOnly]);

  useEffect(() => {
    getTextSession(id)?.setLabel(label);
  }, [id, label]);

  return (
    <div
      id={panelElementId(id)}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={hidden}
      className="absolute inset-0 flex flex-col bg-surface"
    >
      {document.readOnly ? (
        <p
          role="status"
          className="text-ui border-b border-muted/40 bg-sidebar px-4 py-2 text-fg"
          data-testid="read-only-note"
        >
          {t('editor.readOnlyNewer')}
        </p>
      ) : null}
      {document.external ? <ExternalNotes document={document} /> : null}
      {unreadable && !document.readOnly ? (
        <p
          role="alert"
          className="text-ui border-b border-muted/40 bg-sidebar px-4 py-2 text-fg"
          data-testid="unreadable-note"
        >
          {t('editor.unreadable')}
        </p>
      ) : null}
      {document.viewIssues.length > 0 && !unreadable ? (
        <ViewIssues
          issues={document.viewIssues}
          opened={document.view === 'source'}
          onClose={() => {
            useWorkspace.getState().dismissViewIssues(id);
          }}
        />
      ) : null}
      {document.state === 'blocked' && document.losses.length > 0 ? (
        <LossWarning
          losses={document.losses}
          onSaveAsPwrite={
            document.external || document.format !== 'md'
              ? null
              : () => void useWorkspace.getState().convertDocument(id, 'pwrite')
          }
          onSaveAnyway={() => void useWorkspace.getState().saveAnyway(id)}
          onCancel={() => {
            useWorkspace.getState().dismissLosses(id);
          }}
        />
      ) : null}
      {find && loaded ? <FindBar id={id} state={find} view={document.view} readOnly={readOnly} /> : null}
      {codeFailed ? (
        <p role="alert" className="text-ui p-6 text-danger" data-testid="code-load-error">
          {t('code.loadFailed')}
        </p>
      ) : null}
      {loaded ? (
        <div
          ref={host}
          // The menu of the app replaces the webview's (ADR 0032).
          onContextMenu={(event) => {
            if (language !== null) {
              if (
                getCodeSession(id) &&
                event.target instanceof Node &&
                host.current?.contains(event.target)
              ) {
                event.preventDefault();
                openCodeMenuAt(id, event.clientX, event.clientY);
              }
              return;
            }
            const view = getSession(id)?.editor.view;
            if (!view || !(event.target instanceof Node) || !view.dom.contains(event.target)) {
              return;
            }
            event.preventDefault();
            openEditorMenuAt(id, event.clientX, event.clientY, libraryId(id));
          }}
          onKeyDown={(event) => {
            if (!isContextMenuKey(event)) {
              return;
            }
            if (language !== null) {
              if (openCodeMenuAtCursor(id)) {
                event.preventDefault();
                event.stopPropagation();
              }
              return;
            }
            const view = getSession(id)?.editor.view;
            if (view?.hasFocus() && openEditorMenuAtCursor(id, libraryId(id))) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          // A middle click opens a link in a new tab, like Ctrl+click.
          onAuxClick={(event) => {
            const view = getSession(id)?.editor.view;
            if (
              event.button !== 1 ||
              !view ||
              !(event.target instanceof Node) ||
              !view.dom.contains(event.target)
            ) {
              return;
            }
            const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
            const href = found ? linkAt(view.state.doc, found.pos) : null;
            if (href !== null) {
              event.preventDefault();
              void openLink(href, 'newTab', id);
            }
          }}
          className={language !== null ? 'min-h-0 flex-1 overflow-hidden' : 'min-h-0 flex-1 overflow-auto'}
          data-limit-width={language !== null ? false : limitLineWidth}
          data-focus-mode={focusMode}
          data-surface={language !== null ? 'none' : (surface?.style ?? 'none')}
          data-code={language ?? undefined}
          style={
            language !== null
              ? undefined
              : ({ '--pw-line-width': String(lineWidth), ...sheet } as CSSProperties)
          }
        />
      ) : (
        <p role="status" className="text-ui p-6 text-muted">
          {t('editor.loading')}
        </p>
      )}
    </div>
  );
}

const NOTE = 'text-ui flex shrink-0 items-center gap-3 border-b border-muted/40 bg-sidebar px-4 py-2';
const NOTE_BUTTON = 'inline-flex h-6 shrink-0 items-center rounded-pw border border-muted px-2';

/** Notes of an external file above its text. */
function ExternalNotes({ document }: { document: OpenDocument }) {
  const t = useT();
  const external = document.external;
  if (!external) {
    return null;
  }
  const { id } = document;
  const workspace = useWorkspace.getState;
  const saveAs = () => {
    void workspace().saveAs(id, translate(useLocale.getState().locale, 'external.dialog.saveAs'));
  };
  const error = document.state === 'error' ? document.error : null;
  return (
    <>
      {external.outside && external.outsideDeferred ? (
        <div role="status" className={NOTE} data-testid="outside-note">
          <p className="min-w-0 flex-1">
            {t(external.outside === 'changed' ? 'external.changed.title' : 'external.missing.title')}
          </p>
          <button
            type="button"
            className={NOTE_BUTTON}
            onClick={() => {
              workspace().deferOutside(id, false);
            }}
          >
            {t('external.decide')}
          </button>
        </div>
      ) : null}
      {error ? (
        <div role="alert" className={`${NOTE} border-b-danger`} data-testid="external-save-error">
          <p className="min-w-0 flex-1">{errorText(t, error)}</p>
          {error.code === 'FILE_UNENCODABLE' ? (
            <button
              type="button"
              className={NOTE_BUTTON}
              onClick={() => {
                workspace().setEncoding(id, 'utf8');
                void workspace().save(id);
              }}
            >
              {t('external.saveUtf8')}
            </button>
          ) : null}
          {error.code === 'FILE_READ_ONLY' || error.code === 'FILE_MISSING' ? (
            <button type="button" className={NOTE_BUTTON} onClick={saveAs}>
              {t('external.saveAs')}
            </button>
          ) : null}
        </div>
      ) : external.fileReadOnly && !document.readOnly ? (
        <div role="status" className={NOTE} data-testid="file-read-only-note">
          <p className="min-w-0 flex-1">{t('external.readOnlyFile')}</p>
          <button type="button" className={NOTE_BUTTON} onClick={saveAs}>
            {t('external.saveAs')}
          </button>
        </div>
      ) : null}
      {external.mixedLineEndings ? (
        <p role="status" className={NOTE} data-testid="mixed-line-endings">
          {t('external.mixedLineEndings', { lineEnding: t(`lineEnding.${external.lineEnding}`) })}
        </p>
      ) : null}
    </>
  );
}

const BLOCK_KEYS: Record<string, MessageKey> = {
  paragraph: 'editor.block.paragraph',
  heading: 'editor.block.heading',
  bulletList: 'editor.block.list',
  orderedList: 'editor.block.list',
  taskList: 'editor.block.list',
  blockquote: 'editor.block.quote',
  codeBlock: 'editor.block.code',
  table: 'editor.block.table',
  rawBlock: 'editor.block.html',
  horizontalRule: 'editor.block.rule',
};

export function useIssueText(): (issue: ProbeIssue) => string {
  const t = useT();
  return (issue) => {
    switch (issue.kind) {
      case 'unsupported':
        return t('editor.issue.unsupported', { tokens: issue.tokens.join(', ') });
      case 'invalid':
        return t('editor.issue.invalid');
      case 'frontMatter':
        return t('editor.issue.frontMatter');
      case 'lost':
        return t('editor.issue.lost', { text: issue.text });
      case 'changed':
        return t('editor.issue.changed', {
          block: t(BLOCK_KEYS[issue.type] ?? 'editor.block.other'),
          number: issue.block + 1,
        });
    }
  };
}

function ViewIssues({
  issues,
  opened,
  onClose,
}: {
  issues: ProbeIssue[];
  opened: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const text = useIssueText();
  return (
    <div
      role="status"
      data-testid="view-issues"
      className="text-ui flex shrink-0 items-start gap-2 border-b border-muted/40 bg-sidebar px-4 py-2"
    >
      <p className="min-w-0 flex-1">
        {t(opened ? 'editor.openedInSource' : 'editor.richNotPossible')}{' '}
        {issues.map((issue) => text(issue)).join(' ')}
      </p>
      <button
        type="button"
        className="rounded-pw p-0.5 text-muted hover:text-fg"
        aria-label={t('editor.dismiss')}
        onClick={onClose}
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  );
}

function LossWarning({
  losses,
  onSaveAsPwrite,
  onSaveAnyway,
  onCancel,
}: {
  losses: Loss[];
  /** Library Markdown documents: keep everything as `.pwrite` (ADR 0015). */
  onSaveAsPwrite: (() => void) | null;
  onSaveAnyway: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div
      role="alert"
      data-testid="loss-warning"
      className="text-ui flex shrink-0 flex-col gap-2 border-b border-danger bg-sidebar px-4 py-2"
    >
      <p className="font-medium">{t('editor.losses.title')}</p>
      <ul className="list-disc pl-5">
        {losses.slice(0, 5).map((loss) => (
          <li key={`${loss.kind}-${String(loss.block)}`}>
            {t(LOSS_KEYS[loss.kind])}
            {loss.excerpt !== '' ? <span className="text-muted"> – „{loss.excerpt}“</span> : null}
          </li>
        ))}
        {losses.length > 5 ? <li>{t('editor.losses.more', { count: losses.length - 5 })}</li> : null}
      </ul>
      <div className="flex gap-2">
        {onSaveAsPwrite ? (
          <button
            type="button"
            data-testid="save-as-pwrite"
            className="inline-flex h-7 items-center rounded-pw bg-accent px-3 font-medium text-surface"
            onClick={onSaveAsPwrite}
          >
            {t('editor.losses.saveAsPwrite')}
          </button>
        ) : null}
        <button
          type="button"
          className={`inline-flex h-7 items-center rounded-pw px-3 ${
            onSaveAsPwrite ? 'border border-muted' : 'bg-accent font-medium text-surface'
          }`}
          onClick={onSaveAnyway}
        >
          {t('editor.losses.saveAnyway')}
        </button>
        <button
          type="button"
          className="inline-flex h-7 items-center rounded-pw border border-muted px-3"
          onClick={onCancel}
        >
          {t('editor.losses.cancel')}
        </button>
      </div>
    </div>
  );
}
