/**
 * Explorer (sections 11, 13 and 16; ADR 0017): Favoriten, Zuletzt
 * verwendet, the subnets as a tree, Nicht zugeordnet, Archiv, Papierkorb.
 * A document in several subnets appears in each and stays one element; a
 * further membership carries a mark. "Zuletzt verwendet" also lists
 * external files (ADR 0015); "Archiv" and "Papierkorb" hold what is
 * archived or deleted (ADR 0016).
 *
 * The tree is virtualised ("Lange Listen werden virtualisiert"): only the
 * visible rows exist in the DOM, as a flat list with `aria-level`. It is one
 * tab stop (ARIA tree with `aria-activedescendant`): arrow keys move, Right
 * and Left open and close, Enter opens, F2 renames (a subnet: edit), `Entf`
 * deletes, the context menu key or Shift+F10 opens the menu, `Strg + Z` and
 * `Strg + Y` undo and redo structural steps. Drag & drop is the short way:
 * a document onto a subnet moves it (with `Strg` it is assigned as well),
 * onto "Nicht zugeordnet" it leaves every subnet; a subnet onto a subnet
 * becomes its child.
 */
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Filter,
  HardDrive,
  Hash,
  Image as ImageIcon,
  Link2,
  Network,
  Paperclip,
  PenLine,
  Star,
  X,
} from 'lucide-react';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ContextMenu,
  isContextMenuKey,
  positionBelow,
  type ContextMenuItem,
  type ContextMenuState,
} from '@/components/ContextMenu';
import { useLocale, useT } from '@/i18n';
import { focusTextSession } from '@/modules/editor/session';
import { useMedia } from '@/modules/media/mediaStore';
import { useUi } from '@/modules/settings/uiStore';
import { useStructureDialogs } from '@/modules/structure/dialogStore';
import { useStructure, type Placement } from '@/modules/structure/structureStore';
import { TagCombobox } from '@/modules/structure/TagCombobox';
import { colorValue, pathTo, type SubnetIndex } from '@/modules/structure/tree';
import type { CommandError } from '@/types/generated/CommandError';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import type { MediaKind } from '@/types/generated/MediaKind';
import {
  explorerBase,
  explorerModel,
  explorerRows,
  GROUPS_AFTER,
  GROUPS_BEFORE,
  homeRowKey,
  parentRowKey,
  RECENT_LIMIT,
  rowAfterLoss,
  rowName,
  type ExplorerGroup,
  type ExplorerModel,
  type Row,
} from './explorerRows';
import { useExplorer } from './explorerStore';
import { freeTitle, mediaTabId, useWorkspace } from './workspaceStore';

export { RECENT_LIMIT };
export const EXPLORER_LIST_ID = 'pw-explorer-list';
/** Performance marks: a library begins to open; the Explorer shows its tree. */
export const LIBRARY_OPENING_MARK = 'pw:library-opening';
export const EXPLORER_READY_MARK = 'pw:explorer-ready';
const ROW_HEIGHT = 26;
const OVERSCAN = 8;
const MAX_TITLE = 300;
/** Drag data of Explorer rows (not files from outside). */
export const EXPLORER_DRAG_TYPE = 'application/x-project-write-item';

type DocumentRow = Extract<Row, { kind: 'document' }>;
type MediaRow = Extract<Row, { kind: 'media' }>;
type DraggedItem = { kind: 'document' | 'media' | 'subnet'; id: string };

/** The row being dragged inside the Explorer, until it is dropped or the drag ends. */
const drag: { item: DraggedItem | null } = { item: null };

function rememberDrag(item: DraggedItem): void {
  drag.item = item;
}

/** The dragged row, once; afterwards nothing is being dragged. */
function takeDrag(): DraggedItem | null {
  const item = drag.item;
  drag.item = null;
  return item;
}

if (typeof window !== 'undefined') {
  window.addEventListener('dragend', () => {
    drag.item = null;
  });
}

/** Letters typed within this time belong together. */
const TYPE_AHEAD_MS = 800;

type SubnetRow = Extract<Row, { kind: 'subnet' }>;

function FormatIcon({ format }: { format: DocumentFormat }) {
  if (format === 'md') {
    return <Hash aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
  }
  if (format === 'pwrite') {
    return <PenLine aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
  }
  return <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
}

/** The kind of a medium: image, PDF or attachment. */
export function MediaIcon({ kind }: { kind: MediaKind }) {
  const Icon = kind === 'image' ? ImageIcon : kind === 'pdf' ? BookOpen : Paperclip;
  return <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted" />;
}

/** A subnet's colour: a dot with a rim, beside its name (never alone). */
export function ColorDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      data-color={color}
      className="inline-block size-2.5 shrink-0 rounded-full border border-fg/50"
      style={{ backgroundColor: colorValue(color) }}
    />
  );
}

/** Title of a copy: "Titel (Kopie)", shortened to fit. */
export function copyTitle(title: string, suffix: string): string {
  const room = MAX_TITLE - suffix.length;
  if (title.length <= room) {
    return `${title}${suffix}`;
  }
  // Not inside a character of two units (an emoji).
  const cut = /[\uD800-\uDBFF]$/.test(title.slice(0, room)) ? room - 1 : room;
  return `${title.slice(0, cut).trimEnd()}${suffix}`;
}

interface ExplorerProps {
  onNewDocument: () => void;
  newDocumentShortcut?: string | undefined;
  renameShortcut?: string | undefined;
}

export function Explorer({ onNewDocument, newDocumentShortcut, renameShortcut }: ExplorerProps) {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const documents = useWorkspace((state) => state.documents);
  const listLoaded = useWorkspace((state) => state.listLoaded);
  const active = useWorkspace((state) => state.active);
  // The library document or the medium of the active tab; an external file,
  // the gallery and the mesh have no row to follow.
  const activeElement = useWorkspace((state) => {
    const view = state.active ? state.views[state.active] : undefined;
    if (view) {
      return view.kind === 'media' ? view.mediaId : null;
    }
    return state.active && !state.open[state.active]?.external ? state.active : null;
  });
  const renaming = useWorkspace((state) => state.renaming);
  const openDocument = useWorkspace((state) => state.openDocument);
  const setRenaming = useWorkspace((state) => state.setRenaming);
  const rename = useWorkspace((state) => state.rename);
  const copyDocument = useWorkspace((state) => state.copyDocument);
  const setFavorite = useWorkspace((state) => state.setFavorite);
  const recentFiles = useWorkspace((state) => state.recentFiles);
  const openRecentFile = useWorkspace((state) => state.openRecentFile);
  const forgetRecentFile = useWorkspace((state) => state.forgetRecentFile);
  const trash = useWorkspace((state) => state.trash);
  const deleteDocument = useWorkspace((state) => state.deleteDocument);
  const restoreDocument = useWorkspace((state) => state.restoreDocument);
  const archiveDocument = useWorkspace((state) => state.archiveDocument);
  const purgeDocument = useWorkspace((state) => state.purgeDocument);
  const emptyTrash = useWorkspace((state) => state.emptyTrash);
  const createDocument = useWorkspace((state) => state.createDocument);
  const openMedia = useWorkspace((state) => state.openMedia);
  const openGallery = useWorkspace((state) => state.openGallery);
  const media = useMedia((state) => state.media);
  const mediaTrash = useMedia((state) => state.trash);
  const mediaStore = useMedia.getState;

  const subnets = useStructure((state) => state.subnets);
  const structureLoaded = useStructure((state) => state.loaded);
  const placements = useStructure((state) => state.byElement);
  const tags = useStructure((state) => state.tags);
  const structure = useStructure.getState;
  const dialogs = useStructureDialogs.getState;

  const collapsed = useExplorer((state) => state.collapsed);
  const expanded = useExplorer((state) => state.expanded);
  const filter = useExplorer((state) => state.filter);
  const filterVisible = useExplorer((state) => state.filterVisible);
  const reveal = useExplorer((state) => state.reveal);
  const explorer = useExplorer.getState;

  const base = useMemo(
    () => explorerBase(documents, subnets, locale, media),
    [documents, subnets, locale, media],
  );
  const model = useMemo(
    () =>
      explorerModel(
        { documents, trash, media, mediaTrash, recentFiles, subnets, placements, filter, locale },
        base,
      ),
    [base, documents, trash, media, mediaTrash, recentFiles, subnets, placements, filter, locale],
  );
  const rows = useMemo(
    () => explorerRows(model, collapsed, expanded, placements),
    [model, collapsed, expanded, placements],
  );
  const roots = useMemo(
    () => (model.index.children.get(null) ?? []).filter((subnet) => model.shown.has(subnet.id)).length,
    [model],
  );
  const topLevel = GROUPS_BEFORE.length + roots + GROUPS_AFTER.length;

  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const index = model.index;
  /** Where an element is at home in the tree. */
  const homeOf = (id: string): string => {
    const medium = media.find((entry) => entry.id === id);
    const element = medium ?? documents.find((entry) => entry.id === id);
    return homeRowKey(
      { id, media: medium !== undefined, archived: (element?.archivedAt ?? null) !== null },
      placements,
      index,
    );
  };
  let nextSelected = selected;

  // Follow the active tab: its primary place opens and is selected. It is
  // followed again when it gets another place while it is selected (a new
  // document in a subnet is placed after it opened).
  const [followed, setFollowed] = useState<{ id: string; home: string } | null>(null);
  const activeHome = useMemo(
    () => (activeElement ? homeOf(activeElement) : null),
    // `homeOf` reads exactly these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeElement, documents, media, placements, index],
  );
  if (activeElement && activeHome && (followed?.id !== activeElement || followed.home !== activeHome)) {
    setFollowed({ id: activeElement, home: activeHome });
    if (
      followed?.id !== activeElement ||
      (selected === followed.home && !activeHome.startsWith('archive:') && !activeHome.startsWith('media:'))
    ) {
      nextSelected = activeHome;
    }
  }
  useEffect(() => {
    if (activeHome && selected === activeHome) {
      openPlaceOf(activeHome, index);
    }
    // Only when another place is followed, not on every change of the tree.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeElement, activeHome]);

  // Shown from elsewhere (breadcrumbs, palette): select and focus the row.
  const [revealed, setRevealed] = useState<typeof reveal>(null);
  if (reveal !== revealed) {
    setRevealed(reveal);
    if (reveal) {
      nextSelected = reveal.key;
    }
  }
  useEffect(() => {
    if (reveal) {
      unhide(reveal.key, model, placements);
      list.current?.focus();
      // Done: shown again later, the Explorer must not take the focus.
      useExplorer.setState({ reveal: null });
    }
    // Only for a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  // Renaming (F2, menu, palette) happens in the selected row of the document.
  const [renamed, setRenamed] = useState(renaming);
  if (renaming !== renamed) {
    setRenamed(renaming);
    const shown = rows.find((row) => row.key === selected);
    if (renaming && !(shown?.kind === 'document' && shown.document.id === renaming)) {
      nextSelected = homeOf(renaming);
    }
  }
  useEffect(() => {
    if (renaming && selected) {
      if (!rows.some((row) => row.key === selected)) {
        openPlaceOf(selected, index);
      }
      unhide(selected, model, placements);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming]);

  // The selected element was deleted, moved or closed in: the selection
  // stays nearby instead of starting over at the top.
  const [lastRows, setLastRows] = useState(rows);
  if (rows !== lastRows) {
    setLastRows(rows);
    if (nextSelected === selected && selected !== null && !rows.some((row) => row.key === selected)) {
      const lost = lastRows.findIndex((row) => row.key === selected);
      if (lost >= 0) {
        nextSelected = rowAfterLoss(lastRows, lost, rows);
      }
    }
  }
  if (nextSelected !== selected) {
    setSelected(nextSelected);
  }

  // A deleted or merged tag cannot filter any more: nothing would match.
  useEffect(() => {
    if (structureLoaded) {
      for (const id of filter.tagIds) {
        if (!tags.some((tag) => tag.id === id)) {
          explorer().toggleFilterTag(id);
        }
      }
    }
  }, [structureLoaded, filter.tagIds, tags, explorer]);

  // The tree of the library stands: documents and structure are there.
  useEffect(() => {
    if (
      listLoaded &&
      structureLoaded &&
      performance.getEntriesByName(LIBRARY_OPENING_MARK).length > 0 &&
      performance.getEntriesByName(EXPLORER_READY_MARK).length === 0
    ) {
      performance.mark(EXPLORER_READY_MARK);
    }
  }, [listLoaded, structureLoaded]);

  const selectedIndex = rows.findIndex((row) => row.key === selected);
  const current = rows[selectedIndex];

  // Keep the selected row visible (and therefore rendered).
  useEffect(() => {
    const element = list.current;
    if (!element || selectedIndex < 0) {
      return;
    }
    const top = selectedIndex * ROW_HEIGHT;
    if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    }
  }, [selectedIndex]);

  const select = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))];
    if (row) {
      setSelected(row.key);
    }
  };

  const groupLabel = (group: ExplorerGroup) => t(`explorer.group.${group}`);
  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale],
  );
  const subnetName = (id: string | null) => (id ? (model.index.byId.get(id)?.name ?? '') : '');

  const newDocumentIn = async (subnetId: string) => {
    const id = await createDocument(freeTitle(t('document.untitled'), documents));
    if (id) {
      // The new document waits for its text, as after "Neues Dokument".
      window.setTimeout(() => {
        focusTextSession(id);
      }, 0);
      report(structure().assign(id, subnetId));
    }
  };

  const openGroupMenu = (row: Extract<Row, { kind: 'group' }>, position: { x: number; y: number }) => {
    if (row.group === 'media') {
      setSelected(row.key);
      setMenu({
        ...position,
        label: groupLabel(row.group),
        items: [
          { id: 'gallery', label: t('explorer.media.openGallery'), onSelect: openGallery },
          {
            id: 'import',
            label: t('command.media.import'),
            onSelect: () => void mediaStore().startImport('files', t('media.import.title')),
          },
          {
            id: 'importFolder',
            label: t('command.media.importFolder'),
            onSelect: () => void mediaStore().startImport('folder', t('media.import.titleFolder')),
          },
        ],
      });
      return;
    }
    if (row.group !== 'trash' || row.count === 0) {
      return;
    }
    setSelected(row.key);
    setMenu({
      ...position,
      label: groupLabel(row.group),
      items: [{ id: 'emptyTrash', label: t('explorer.emptyTrash'), onSelect: () => void emptyTrash() }],
    });
  };

  const openSubnetMenu = (row: SubnetRow, position: { x: number; y: number }) => {
    setSelected(row.key);
    const { subnet } = row;
    setMenu({
      ...position,
      label: subnet.name,
      items: [
        {
          id: 'newDocument',
          label: t('subnet.newDocument'),
          onSelect: () => void newDocumentIn(subnet.id),
        },
        {
          id: 'newChild',
          label: t('subnet.newChild'),
          onSelect: () => {
            dialogs().openSubnet({ mode: 'create', parentId: subnet.id });
          },
        },
        {
          id: 'edit',
          label: t('subnet.edit'),
          shortcut: 'F2',
          onSelect: () => {
            dialogs().openSubnet({ mode: 'edit', id: subnet.id });
          },
        },
        {
          id: 'move',
          label: t('subnet.moveTo'),
          onSelect: () => {
            dialogs().openPicker({ mode: 'moveSubnet', subnetId: subnet.id });
          },
        },
        {
          id: 'delete',
          label: t('subnet.deleteItem'),
          shortcut: t('keys.delete'),
          onSelect: () => {
            report(structure().deleteSubnet(subnet.id));
          },
        },
      ],
    });
  };

  const openMenu = (row: Extract<Row, { kind: 'document' | 'file' }>, position: { x: number; y: number }) => {
    setSelected(row.key);
    if (row.kind === 'document' && row.group === 'trash') {
      const { document } = row;
      setMenu({
        ...position,
        label: document.title,
        items: [
          { id: 'restore', label: t('explorer.restore'), onSelect: () => void restoreDocument(document.id) },
          { id: 'purge', label: t('explorer.purge'), onSelect: () => void purgeDocument(document.id) },
        ],
      });
      return;
    }
    if (row.kind === 'file') {
      const { file } = row;
      setMenu({
        ...position,
        label: file.name,
        items: [
          { id: 'open', label: t('explorer.open'), onSelect: () => void openRecentFile(file.id, file.name) },
          { id: 'forget', label: t('explorer.forgetRecent'), onSelect: () => void forgetRecentFile(file.id) },
        ],
      });
      return;
    }
    const { document } = row;
    const favorite = document.favoritedAt !== null;
    const items: ContextMenuItem[] = [
      { id: 'open', label: t('explorer.open'), onSelect: () => void openDocument(document.id) },
      {
        id: 'rename',
        label: t('explorer.rename'),
        shortcut: renameShortcut,
        onSelect: () => {
          setRenaming(document.id);
        },
      },
      {
        id: 'copy',
        label: t('explorer.copy'),
        onSelect: () => void copyDocument(document.id, copyTitle(document.title, t('explorer.copySuffix'))),
      },
      {
        id: 'favorite',
        label: favorite ? t('explorer.unfavorite') : t('explorer.favorite'),
        onSelect: () => void setFavorite(document.id, !favorite),
      },
    ];
    if (document.archivedAt === null) {
      items.push(
        {
          id: 'moveTo',
          label: t('structure.moveTo'),
          onSelect: () => {
            dialogs().openPicker({ mode: 'moveDocument', documentId: document.id });
          },
        },
        {
          id: 'assignTo',
          label: t('structure.assignTo'),
          onSelect: () => {
            dialogs().openPicker({ mode: 'assignDocument', documentId: document.id });
          },
        },
      );
    }
    if (row.subnetId) {
      const subnetId = row.subnetId;
      if (row.secondary) {
        items.push({
          id: 'primary',
          label: t('structure.makePrimary', { subnet: subnetName(subnetId) }),
          onSelect: () => {
            report(structure().setPrimary(document.id, subnetId));
          },
        });
      }
      items.push({
        id: 'unassign',
        label: t('structure.removeFrom', { subnet: subnetName(subnetId) }),
        onSelect: () => {
          report(structure().unassign(document.id, subnetId));
        },
      });
    }
    items.push(
      {
        id: 'tags',
        label: t('tags.edit'),
        onSelect: () => {
          dialogs().openTags(document.id);
        },
      },
      {
        id: 'archive',
        label: document.archivedAt === null ? t('explorer.archive') : t('explorer.unarchive'),
        onSelect: () => void archiveDocument(document.id, document.archivedAt === null),
      },
      {
        id: 'delete',
        label: t('explorer.delete'),
        shortcut: t('keys.delete'),
        onSelect: () => void deleteDocument(document.id),
      },
    );
    setMenu({ ...position, label: document.title, items });
  };

  /** The menu of a medium: where it is listed decides what it offers. */
  const openMediaMenu = (row: MediaRow, position: { x: number; y: number }) => {
    setSelected(row.key);
    const { media: medium } = row;
    if (row.group === 'trash') {
      setMenu({
        ...position,
        label: medium.title,
        items: [
          {
            id: 'restore',
            label: t('explorer.restore'),
            onSelect: () => void mediaStore().restore(medium.id),
          },
          { id: 'purge', label: t('explorer.purge'), onSelect: () => void mediaStore().purge(medium.id) },
        ],
      });
      return;
    }
    const favorite = medium.favoritedAt !== null;
    const items: ContextMenuItem[] = [
      {
        id: 'open',
        label: t('explorer.media.open'),
        onSelect: () => {
          openMedia(medium.id);
        },
      },
      {
        id: 'openExternal',
        label: t('media.view.openExternal'),
        onSelect: () => void mediaStore().openExternal(medium.id),
      },
      {
        id: 'favorite',
        label: favorite ? t('explorer.unfavorite') : t('explorer.favorite'),
        onSelect: () => void mediaStore().setFavorite(medium.id, !favorite),
      },
    ];
    if (medium.archivedAt === null) {
      items.push(
        {
          id: 'moveTo',
          label: t('structure.moveTo'),
          onSelect: () => {
            dialogs().openPicker({ mode: 'moveDocument', documentId: medium.id });
          },
        },
        {
          id: 'assignTo',
          label: t('structure.assignTo'),
          onSelect: () => {
            dialogs().openPicker({ mode: 'assignDocument', documentId: medium.id });
          },
        },
      );
    }
    if (row.subnetId) {
      const subnetId = row.subnetId;
      if (row.secondary) {
        items.push({
          id: 'primary',
          label: t('structure.makePrimary', { subnet: subnetName(subnetId) }),
          onSelect: () => {
            report(structure().setPrimary(medium.id, subnetId));
          },
        });
      }
      items.push({
        id: 'unassign',
        label: t('structure.removeFrom', { subnet: subnetName(subnetId) }),
        onSelect: () => {
          report(structure().unassign(medium.id, subnetId));
        },
      });
    }
    items.push(
      {
        id: 'tags',
        label: t('tags.edit'),
        onSelect: () => {
          dialogs().openTags(medium.id);
        },
      },
      {
        id: 'archive',
        label: medium.archivedAt === null ? t('explorer.archive') : t('explorer.unarchive'),
        onSelect: () => void mediaStore().archive(medium.id, medium.archivedAt === null),
      },
      {
        id: 'delete',
        label: t('explorer.delete'),
        shortcut: t('keys.delete'),
        onSelect: () => void mediaStore().remove(medium.id),
      },
    );
    setMenu({ ...position, label: medium.title, items });
  };

  /** Letters typed in quick succession find the next row that starts with them. */
  const typed = useRef({ text: '', at: 0 });
  const typeAhead = (character: string) => {
    const now = performance.now();
    const text = (now - typed.current.at < TYPE_AHEAD_MS ? typed.current.text : '') + character;
    typed.current = { text, at: now };
    // The same letter again: the next row with it.
    const repeated = /^(.)\1*$/u.exec(text)?.[1];
    const wanted = (repeated ?? text).toLocaleLowerCase(locale);
    const from = Math.max(0, selectedIndex) + (repeated === undefined ? 0 : 1);
    for (let step = 0; step < rows.length; step += 1) {
      const row = rows[(from + step) % rows.length];
      if (row && rowName(row, groupLabel).toLocaleLowerCase(locale).startsWith(wanted)) {
        setSelected(row.key);
        return;
      }
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) {
      if (current?.kind === 'document' && current.document.id === renaming) {
        return;
      }
      // Its field is not there (any more).
      setRenaming(null);
    }
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 400) / ROW_HEIGHT) - 1);
    const index = selectedIndex < 0 ? -1 : selectedIndex;
    const control = event.ctrlKey || event.metaKey;
    if (control && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
      // Structural undo, apart from the editor's (section 8).
      const redo = event.key.toLowerCase() === 'y' || event.shiftKey;
      void (redo ? structure().redo() : structure().undo());
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (isContextMenuKey(event)) {
      const element = current ? window.document.getElementById(rowId(current.key)) : null;
      const position = element ? positionBelow(element) : { x: 40, y: 80 };
      if (current?.kind === 'document' || current?.kind === 'file') {
        openMenu(current, position);
      } else if (current?.kind === 'media') {
        openMediaMenu(current, position);
      } else if (current?.kind === 'subnet') {
        openSubnetMenu(current, position);
      } else if (current?.kind === 'group') {
        openGroupMenu(current, position);
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        select(index + 1);
        break;
      case 'ArrowUp':
        select(index <= 0 ? 0 : index - 1);
        break;
      case 'ArrowRight':
        if (current?.kind === 'group') {
          if (current.expanded) {
            select(index + 1);
          } else if (current.count > 0) {
            explorer().toggleGroup(current.group, true);
          }
        } else if (current?.kind === 'subnet' && current.hasContent) {
          if (current.expanded) {
            select(index + 1);
          } else {
            explorer().toggleSubnet(current.subnet.id, true);
          }
        }
        break;
      case 'ArrowLeft':
        if (current?.kind === 'group' && current.expanded) {
          explorer().toggleGroup(current.group, false);
        } else if (current?.kind === 'subnet' && current.expanded) {
          explorer().toggleSubnet(current.subnet.id, false);
        } else {
          const parent = current ? parentRowKey(current) : null;
          if (parent) {
            setSelected(parent);
          }
        }
        break;
      case 'Home':
        select(0);
        break;
      case 'End':
        select(rows.length - 1);
        break;
      case 'PageDown':
        select(index + page);
        break;
      case 'PageUp':
        select(index - page);
        break;
      case 'Enter':
        if (current?.kind === 'document' && current.group === 'trash') {
          // Documents in the trash do not open: their menu says what can be done.
          const element = window.document.getElementById(rowId(current.key));
          openMenu(current, element ? positionBelow(element) : { x: 40, y: 80 });
        } else if (current?.kind === 'document') {
          void openDocument(current.document.id);
        } else if (current?.kind === 'media' && current.group === 'trash') {
          const element = window.document.getElementById(rowId(current.key));
          openMediaMenu(current, element ? positionBelow(element) : { x: 40, y: 80 });
        } else if (current?.kind === 'media') {
          openMedia(current.media.id);
        } else if (current?.kind === 'file') {
          void openRecentFile(current.file.id, current.file.name);
        } else if (current?.kind === 'group' && current.count > 0) {
          explorer().toggleGroup(current.group);
        } else if (current?.kind === 'subnet' && current.hasContent) {
          explorer().toggleSubnet(current.subnet.id);
        }
        break;
      case 'F2':
        if (current?.kind === 'document' && current.group !== 'trash') {
          setRenaming(current.document.id);
        } else if (current?.kind === 'subnet') {
          dialogs().openSubnet({ mode: 'edit', id: current.subnet.id });
        }
        break;
      case 'Delete':
        if (current?.kind === 'document' && current.group === 'trash') {
          void purgeDocument(current.document.id);
        } else if (current?.kind === 'document') {
          void deleteDocument(current.document.id);
        } else if (current?.kind === 'media' && current.group === 'trash') {
          void mediaStore().purge(current.media.id);
        } else if (current?.kind === 'media') {
          void mediaStore().remove(current.media.id);
        } else if (current?.kind === 'subnet') {
          report(structure().deleteSubnet(current.subnet.id));
        }
        break;
      default:
        if (!/^\S$/u.test(event.key) || control || event.altKey) {
          return;
        }
        typeAhead(event.key);
    }
    event.preventDefault();
    event.stopPropagation();
  };

  // --- Drag & drop inside the Explorer ---------------------------------------

  const startDrag = (event: DragEvent<HTMLDivElement>, item: DraggedItem) => {
    // WebKit does not always hand custom types on: the item is kept here too.
    rememberDrag(item);
    try {
      event.dataTransfer.setData(EXPLORER_DRAG_TYPE, JSON.stringify(item));
      event.dataTransfer.effectAllowed = 'copyMove';
    } catch {
      // The kept item is enough.
    }
  };
  const carriesItem = (event: DragEvent<HTMLDivElement>) =>
    event.dataTransfer.types.includes(EXPLORER_DRAG_TYPE) ||
    (drag.item !== null && !event.dataTransfer.types.includes('Files'));
  const draggedItem = (event: DragEvent<HTMLDivElement>): { kind?: unknown; id?: unknown } | null => {
    const kept = takeDrag();
    try {
      const data = event.dataTransfer.getData(EXPLORER_DRAG_TYPE);
      if (data !== '') {
        return JSON.parse(data) as { kind?: unknown; id?: unknown };
      }
    } catch {
      // Falls back to the kept item.
    }
    return kept;
  };
  const dropHandlers = (key: string, target: { subnetId: string | null }) => ({
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!carriesItem(event)) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = event.ctrlKey || event.metaKey ? 'copy' : 'move';
      setDropTarget(key);
    },
    onDragLeave: () => {
      setDropTarget((previous) => (previous === key ? null : previous));
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      if (!carriesItem(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setDropTarget(null);
      const item = draggedItem(event);
      if (!item || typeof item.id !== 'string') {
        return;
      }
      const id = item.id;
      if (item.kind === 'document' || item.kind === 'media') {
        if (target.subnetId && (event.ctrlKey || event.metaKey)) {
          report(structure().assign(id, target.subnetId));
        } else {
          report(structure().moveDocument(id, target.subnetId));
        }
      } else if (item.kind === 'subnet' && target.subnetId && target.subnetId !== id) {
        report(structure().moveSubnet(id, target.subnetId));
      }
    },
  });

  const labels = useMemo<RowLabels>(
    () => ({
      group: (group) => t(`explorer.group.${group}`),
      subnet: (name, description) =>
        description ? `${name}, ${t('subnet.label')}: ${description}` : `${name}, ${t('subnet.label')}`,
      subnetName: (id) => (id ? (model.index.byId.get(id)?.name ?? '') : ''),
      externalFile: (folder) => t('explorer.externalFile', { folder }),
      fileMissing: t('explorer.fileMissing'),
      secondary: (subnet) => t('explorer.secondary', { subnet }),
      favorite: t('explorer.isFavorite'),
      deletedAt: (iso) => t('explorer.deletedAt', { date: dateTime.format(new Date(iso)) }),
      rename: t('explorer.renameLabel'),
      format: (format) => t(`format.${format}`),
      media: (kind) => t(`media.kind.${kind}`),
    }),
    // `t` follows the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locale, model.index, dateTime],
  );

  const actions: RowActions = {
    click: (row) => {
      setSelected(row.key);
      if (row.kind === 'group') {
        if (row.count > 0) {
          explorer().toggleGroup(row.group);
        }
      } else if (row.kind === 'subnet') {
        if (row.hasContent) {
          explorer().toggleSubnet(row.subnet.id);
        }
      } else if (row.kind === 'file') {
        void openRecentFile(row.file.id, row.file.name);
      } else if (row.kind === 'media') {
        if (row.group !== 'trash') {
          openMedia(row.media.id);
        }
      } else if (row.group !== 'trash') {
        void openDocument(row.document.id);
      }
    },
    menu: (row, position) => {
      if (row.kind === 'group') {
        openGroupMenu(row, position);
      } else if (row.kind === 'subnet') {
        openSubnetMenu(row, position);
      } else if (row.kind === 'media') {
        openMediaMenu(row, position);
      } else {
        openMenu(row, position);
      }
    },
    renamed: (row, title) => {
      if (title === null || title === row.document.title) {
        setRenaming(null);
      } else {
        void rename(row.document.id, title).then((done) => {
          if (!done) {
            // The message says why; an open field would keep the keys.
            setRenaming(null);
          }
        });
      }
      list.current?.focus();
    },
    dragStart: (event, row) => {
      if (row.kind === 'subnet') {
        startDrag(event, { kind: 'subnet', id: row.subnet.id });
      } else if (row.kind === 'document') {
        startDrag(event, { kind: 'document', id: row.document.id });
      } else if (row.kind === 'media' && row.group !== 'trash') {
        startDrag(event, { kind: 'media', id: row.media.id });
      }
    },
    dragOver: (event, row) => {
      dropHandlers(row.key, { subnetId: row.kind === 'subnet' ? row.subnet.id : null }).onDragOver(event);
    },
    dragLeave: (row) => {
      dropHandlers(row.key, { subnetId: null }).onDragLeave();
    },
    drop: (event, row) => {
      dropHandlers(row.key, { subnetId: row.kind === 'subnet' ? row.subnet.id : null }).onDrop(event);
    },
  };
  const actionsRef = useRef(actions);
  useLayoutEffect(() => {
    actionsRef.current = actions;
  });

  const tagName = (id: string) => tags.find((tag) => tag.id === id)?.name ?? '';
  const [tagQuery, setTagQuery] = useState('');
  const [tagListOpen, setTagListOpen] = useState(false);
  return (
    <section aria-labelledby="explorer-title" className="flex h-full min-h-0 flex-col" data-testid="explorer">
      <header className="flex h-9 shrink-0 items-center justify-between px-3">
        <h2 id="explorer-title" className="text-ui font-semibold tracking-wide text-muted uppercase">
          {t('explorer.title')}
        </h2>
        <div className="flex items-center">
          <button
            type="button"
            className={`inline-flex size-7 items-center justify-center rounded-pw hover:bg-surface ${
              filterVisible ? 'text-accent' : 'text-fg'
            }`}
            aria-label={t('explorer.filter')}
            aria-pressed={filterVisible}
            title={t('explorer.filter')}
            data-testid="explorer-filter-toggle"
            onClick={() => {
              explorer().showFilter(!filterVisible);
            }}
          >
            <Filter aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            className="inline-flex size-7 items-center justify-center rounded-pw text-fg hover:bg-surface"
            aria-label={t('command.subnet.new')}
            title={t('command.subnet.new')}
            data-testid="explorer-new-subnet"
            onClick={() => {
              dialogs().openSubnet({ mode: 'create', parentId: null });
            }}
          >
            <Network aria-hidden="true" className="size-4" />
          </button>
          <button
            type="button"
            className="inline-flex size-7 items-center justify-center rounded-pw text-fg hover:bg-surface"
            aria-label={t('command.document.new')}
            title={
              newDocumentShortcut
                ? `${t('command.document.new')} (${newDocumentShortcut})`
                : t('command.document.new')
            }
            data-testid="explorer-new"
            onClick={onNewDocument}
          >
            <FilePlus aria-hidden="true" className="size-4" />
          </button>
        </div>
      </header>
      {filterVisible ? (
        <div className="text-ui flex shrink-0 flex-col gap-1 px-3 pb-2" data-testid="explorer-filter">
          <input
            type="search"
            className="text-ui h-7 rounded-pw border border-muted bg-surface px-2 text-fg"
            placeholder={t('explorer.filterText')}
            aria-label={t('explorer.filterText')}
            data-testid="explorer-filter-text"
            value={filter.text}
            onChange={(event) => {
              explorer().setFilterText(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && filter.text !== '') {
                event.stopPropagation();
                explorer().setFilterText('');
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-1">
            {filter.tagIds.map((id) => (
              <button
                key={id}
                type="button"
                data-filter-tag={id}
                className="inline-flex h-6 items-center gap-1 rounded-pw border border-accent px-1.5 text-fg"
                aria-label={t('explorer.filterTagRemove', { tag: tagName(id) })}
                onClick={() => {
                  explorer().toggleFilterTag(id);
                }}
              >
                # {tagName(id)}
                <X aria-hidden="true" className="size-3" />
              </button>
            ))}
            <button
              type="button"
              className="inline-flex h-6 items-center rounded-pw border border-muted px-1.5 text-fg disabled:opacity-50"
              aria-expanded={tagListOpen}
              data-testid="explorer-filter-tags"
              disabled={tags.length === 0}
              onClick={() => {
                setTagListOpen(!tagListOpen);
              }}
            >
              {t('explorer.filterTags')}
            </button>
            {filter.text !== '' || filter.tagIds.length > 0 ? (
              <button
                type="button"
                className="inline-flex h-6 items-center rounded-pw px-1.5 text-muted hover:text-fg"
                data-testid="explorer-filter-clear"
                onClick={() => {
                  explorer().clearFilter();
                }}
              >
                {t('explorer.filterClear')}
              </button>
            ) : null}
          </div>
          {tagListOpen ? (
            <div
              className="flex flex-col gap-1 rounded-pw border border-muted p-1"
              data-testid="explorer-filter-tag-list"
            >
              <TagCombobox
                label={t('explorer.filterTagSearch')}
                labelHidden
                alwaysOpen
                query={tagQuery}
                onQueryChange={setTagQuery}
                exclude={filter.tagIds}
                onPick={(tag) => {
                  explorer().toggleFilterTag(tag.id);
                }}
                optionAttribute="data-tag-choice"
                inputTestId="explorer-filter-tag-search"
                inputClassName="text-ui h-6 rounded-pw border border-muted bg-surface px-1.5 text-fg"
              />
            </div>
          ) : null}
          {model.filtering ? (
            <p role="status" className="text-muted">
              {t('explorer.filterActive')}
            </p>
          ) : null}
        </div>
      ) : null}
      <div
        ref={list}
        id={EXPLORER_LIST_ID}
        role="tree"
        tabIndex={0}
        data-own-chords="F2"
        aria-label={t('explorer.documents')}
        aria-activedescendant={current ? rowId(current.key) : undefined}
        className="relative min-h-0 flex-1 overflow-y-auto focus-visible:outline-offset-[-2px]"
        onKeyDown={onKeyDown}
        onFocus={() => {
          // A row asked for may still be hidden by the filter that is going.
          if (selectedIndex < 0 && (selected === null || selected !== reveal?.key)) {
            select(0);
          }
        }}
      >
        <VisibleRows
          list={list}
          rows={rows}
          selected={selected}
          dropTarget={dropTarget}
          active={active}
          renaming={renaming}
          topLevel={topLevel}
          roots={roots}
          labels={labels}
          actions={actionsRef}
        />
        {listLoaded && documents.length === 0 && subnets.length === 0 ? (
          <p className="text-ui px-3 py-2 text-muted" data-testid="explorer-empty">
            {t('explorer.empty')}
          </p>
        ) : null}
      </div>
      {menu ? (
        <ContextMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      ) : null}
    </section>
  );
}

interface VisibleRowsProps {
  list: RefObject<HTMLDivElement | null>;
  rows: readonly Row[];
  selected: string | null;
  dropTarget: string | null;
  active: string | null;
  renaming: string | null;
  topLevel: number;
  roots: number;
  labels: RowLabels;
  actions: RefObject<RowActions>;
}

/**
 * The rows in view (plus a margin). It follows the scrolling of the list on
 * its own, so scrolling renders only this part, not the whole Explorer.
 */
function VisibleRows({
  list,
  rows,
  selected,
  dropTarget,
  active,
  renaming,
  topLevel,
  roots,
  labels,
  actions,
}: VisibleRowsProps) {
  const [range, setRange] = useState({ first: 0, last: 60 });
  useEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }
    const update = () => {
      const top = element.scrollTop;
      const height = element.clientHeight || 400;
      const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - OVERSCAN);
      const last = Math.ceil((top + height) / ROW_HEIGHT) + OVERSCAN;
      // In the same frame as the scrolling, so no row is missing when it is drawn.
      flushSync(() => {
        setRange((previous) =>
          previous.first === first && previous.last === last ? previous : { first, last },
        );
      });
    };
    element.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [list]);
  const visible = rows.slice(range.first, Math.min(rows.length, range.last));
  return (
    <div style={{ height: rows.length * ROW_HEIGHT }} className="relative [contain:layout_paint]">
      {visible.map((row, offset) => (
        <RowView
          key={row.key}
          row={row}
          index={range.first + offset}
          selected={row.key === selected}
          dropTarget={dropTarget === row.key}
          active={
            (row.kind === 'document' && row.document.id === active) ||
            (row.kind === 'media' && mediaTabId(row.media.id) === active)
          }
          renaming={row.kind === 'document' && renaming === row.document.id && row.key === selected}
          topLevel={topLevel}
          roots={roots}
          labels={labels}
          actions={actions}
        />
      ))}
    </div>
  );
}

/** What a row needs to say, made once per language and tree. */
interface RowLabels {
  group: (group: ExplorerGroup) => string;
  subnet: (name: string, description: string) => string;
  subnetName: (id: string | null) => string;
  externalFile: (folder: string) => string;
  fileMissing: string;
  secondary: (subnet: string) => string;
  favorite: string;
  deletedAt: (iso: string) => string;
  rename: string;
  format: (format: DocumentFormat) => string;
  media: (kind: MediaKind) => string;
}

/** The handlers of the rows; one stable object, so rows can skip rendering. */
interface RowActions {
  click: (row: Row) => void;
  menu: (row: Row, position: { x: number; y: number }) => void;
  renamed: (row: DocumentRow, title: string | null) => void;
  dragStart: (event: DragEvent<HTMLDivElement>, row: Row) => void;
  dragOver: (event: DragEvent<HTMLDivElement>, row: Row) => void;
  dragLeave: (row: Row) => void;
  drop: (event: DragEvent<HTMLDivElement>, row: Row) => void;
}

interface RowViewProps {
  row: Row;
  index: number;
  selected: boolean;
  dropTarget: boolean;
  active: boolean;
  renaming: boolean;
  topLevel: number;
  roots: number;
  labels: RowLabels;
  actions: RefObject<RowActions>;
}

/**
 * One row. Memoised: while scrolling only rows that come into view render
 * (ADR 0017, decision 17).
 */
const RowView = memo(function RowView({
  row,
  index,
  selected,
  dropTarget,
  active,
  renaming,
  topLevel,
  roots,
  labels,
  actions,
}: RowViewProps) {
  const style = { top: index * ROW_HEIGHT, height: ROW_HEIGHT };
  // Fixed size: each row is laid out and painted on its own (`contain: strict`).
  const base = `text-ui absolute inset-x-0 flex cursor-default items-center gap-1.5 [contain:strict] ${
    selected ? 'bg-surface text-fg' : 'text-fg'
  } ${dropTarget ? 'outline-2 outline-offset-[-2px] outline-accent outline-dashed' : ''}`;
  const common = {
    id: rowId(row.key),
    role: 'treeitem',
    'aria-selected': selected,
    onClick: () => {
      actions.current.click(row);
    },
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      actions.current.menu(row, { x: event.clientX, y: event.clientY });
    },
  } as const;
  const drop = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      actions.current.dragOver(event, row);
    },
    onDragLeave: () => {
      actions.current.dragLeave(row);
    },
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      actions.current.drop(event, row);
    },
  };
  const dragStart = (event: DragEvent<HTMLDivElement>) => {
    actions.current.dragStart(event, row);
  };

  if (row.kind === 'group') {
    const Chevron = row.expanded ? ChevronDown : ChevronRight;
    const position =
      row.group === 'favorites' || row.group === 'recent'
        ? GROUPS_BEFORE.indexOf(row.group) + 1
        : GROUPS_BEFORE.length + roots + GROUPS_AFTER.indexOf(row.group) + 1;
    return (
      <div
        {...common}
        aria-level={1}
        aria-setsize={topLevel}
        aria-posinset={position}
        aria-expanded={row.count > 0 ? row.expanded : undefined}
        data-group={row.group}
        className={`${base} px-1.5 font-semibold`}
        style={style}
        {...(row.group === 'unassigned' ? drop : {})}
      >
        <Chevron
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted ${row.count > 0 ? '' : 'invisible'}`}
        />
        <span className="truncate">{labels.group(row.group)}</span>
        <span className="ml-auto pr-2 font-normal text-muted">{row.count}</span>
      </div>
    );
  }
  if (row.kind === 'subnet') {
    const Chevron = row.expanded ? ChevronDown : ChevronRight;
    const { subnet } = row;
    return (
      <div
        {...common}
        aria-level={row.level}
        aria-setsize={row.level === 1 ? topLevel : row.size}
        aria-posinset={row.level === 1 ? GROUPS_BEFORE.length + row.position : row.position}
        aria-expanded={row.hasContent ? row.expanded : undefined}
        aria-label={labels.subnet(subnet.name, subnet.description)}
        data-subnet={subnet.id}
        title={subnet.description ? `${subnet.name}\n${subnet.description}` : subnet.name}
        draggable
        className={`${base} pr-3`}
        style={{ ...style, paddingLeft: 6 + (row.level - 1) * 14 }}
        onDragStart={dragStart}
        {...drop}
      >
        <Chevron
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted ${row.hasContent ? '' : 'invisible'}`}
        />
        <ColorDot color={subnet.color} />
        <span className="truncate">{subnet.name}</span>
        {row.count > 0 ? <span className="ml-auto text-muted">{row.count}</span> : null}
      </div>
    );
  }
  if (row.kind === 'file') {
    const { file } = row;
    return (
      <div
        {...common}
        aria-level={2}
        aria-setsize={row.size}
        aria-posinset={row.position}
        aria-description={labels.format(file.format)}
        data-recent-file={file.id}
        data-group-member={row.group}
        data-missing={file.missing ? true : undefined}
        title={labels.externalFile(file.folder)}
        className={`${base} pr-3 pl-7 ${file.missing ? 'text-muted' : ''}`}
        style={style}
      >
        <FormatIcon format={file.format} />
        <span className={`truncate ${file.missing ? 'line-through' : ''}`}>{file.name}</span>
        {file.missing ? <span className="sr-only">({labels.fileMissing})</span> : null}
        <HardDrive
          role="img"
          aria-label={labels.externalFile(file.folder)}
          className="ml-auto size-3 shrink-0 text-muted"
        />
      </div>
    );
  }
  if (row.kind === 'media') {
    const { media: medium } = row;
    const inTrash = row.group === 'trash';
    return (
      <div
        {...common}
        aria-level={row.level}
        aria-setsize={row.size}
        aria-posinset={row.position}
        aria-description={labels.media(medium.kind)}
        data-media={medium.id}
        data-media-kind={medium.kind}
        data-group-member={row.group}
        data-subnet-member={row.subnetId ?? undefined}
        data-secondary={row.secondary ? true : undefined}
        draggable={!inTrash && medium.archivedAt === null}
        title={inTrash && medium.deletedAt ? labels.deletedAt(medium.deletedAt) : fullTitle(medium)}
        className={`${base} pr-3 ${active ? 'font-semibold' : ''} ${inTrash ? 'text-muted' : ''}`}
        style={{ ...style, paddingLeft: 6 + (row.level - 1) * 14 + 8 }}
        onDragStart={dragStart}
      >
        <MediaIcon kind={medium.kind} />
        <span className="truncate">{medium.title}</span>
        {row.secondary ? (
          <Link2
            role="img"
            aria-label={labels.secondary(labels.subnetName(row.subnetId))}
            className="size-3 shrink-0 text-muted"
          />
        ) : null}
        {medium.favoritedAt !== null && row.group !== 'favorites' ? (
          <Star role="img" aria-label={labels.favorite} className="ml-auto size-3 shrink-0 text-muted" />
        ) : null}
      </div>
    );
  }
  const { document } = row;
  const inTrash = row.group === 'trash';
  return (
    <div
      {...common}
      aria-level={row.level}
      aria-setsize={row.size}
      aria-posinset={row.position}
      aria-description={labels.format(document.format)}
      data-document={document.id}
      data-group-member={row.group}
      data-subnet-member={row.subnetId ?? undefined}
      data-secondary={row.secondary ? true : undefined}
      draggable={!inTrash && !renaming && document.archivedAt === null}
      title={inTrash && document.deletedAt ? labels.deletedAt(document.deletedAt) : fullTitle(document)}
      className={`${base} pr-3 ${active ? 'font-semibold' : ''} ${inTrash ? 'text-muted' : ''}`}
      style={{ ...style, paddingLeft: 6 + (row.level - 1) * 14 + 8 }}
      onDragStart={dragStart}
    >
      <FormatIcon format={document.format} />
      {renaming ? (
        <RenameInput
          initial={document.title}
          label={labels.rename}
          onDone={(title) => {
            actions.current.renamed(row, title);
          }}
        />
      ) : (
        <span className="truncate">{document.title}</span>
      )}
      {row.secondary ? (
        <Link2
          role="img"
          aria-label={labels.secondary(labels.subnetName(row.subnetId))}
          className="size-3 shrink-0 text-muted"
        />
      ) : null}
      {document.favoritedAt !== null && row.group !== 'favorites' ? (
        <Star role="img" aria-label={labels.favorite} className="ml-auto size-3 shrink-0 text-muted" />
      ) : null}
    </div>
  );
});

/** Shows what went wrong in a structural action started from the Explorer. */
function report(result: Promise<CommandError | null>): void {
  void result.then((error) => {
    if (error) {
      useUi.getState().showNotice({ tone: 'error', key: 'structure.failed', error });
    }
  });
}

/** Opens the entries on the way to the row `key`. */
function openPlaceOf(key: string, index: SubnetIndex): void {
  const [place = '', subnet = ''] = key.split(':');
  if (place === 's') {
    useExplorer.getState().expandPath(pathTo(index, subnet).map((entry) => entry.id));
  } else {
    useExplorer.getState().toggleGroup(place as ExplorerGroup, true);
  }
}

/** Takes the filter away if it hides the row `key`, which the user asked for. */
function unhide(key: string, model: ExplorerModel, placements: Readonly<Record<string, Placement>>): void {
  const { collapsed, expanded, clearFilter } = useExplorer.getState();
  if (
    model.filtering &&
    !explorerRows(model, collapsed, expanded, placements).some((row) => row.key === key)
  ) {
    clearFilter();
  }
}

/** The tooltip of an element: its whole title (rows cut it) and the name of its file. */
function fullTitle({ title, originalName }: { title: string; originalName: string | null }): string {
  return originalName && originalName !== title ? `${title}\n${originalName}` : title;
}

function rowId(key: string): string {
  return `pw-explorer-${key.replaceAll(':', '-')}`;
}

interface RenameInputProps {
  initial: string;
  label: string;
  /** The new title, or `null` if cancelled. */
  onDone: (title: string | null) => void;
}

function RenameInput({ initial, label, onDone }: RenameInputProps) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (!done.current) {
      done.current = true;
      onDone(title);
    }
  };
  return (
    <input
      // Renaming starts from the keyboard or the menu: the field takes the focus.
      autoFocus
      aria-label={label}
      data-testid="explorer-rename"
      className="text-ui h-5 min-w-0 flex-1 rounded-pw border border-accent bg-surface px-1 text-fg outline-none"
      value={value}
      maxLength={300}
      // A click in the field sets the cursor; the row would open the document.
      onClick={(event) => {
        event.stopPropagation();
      }}
      onFocus={(event) => {
        event.currentTarget.select();
      }}
      onChange={(event) => {
        setValue(event.target.value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(value.trim() === '' ? null : value);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          finish(null);
        }
      }}
      onBlur={() => {
        finish(value.trim() === '' ? null : value);
      }}
    />
  );
}
