/**
 * The media gallery (section 17: "Galerie, virtualisiert, mit
 * Vorschaubildern aus `thumbnails/`"). Only the rows in view exist in the
 * DOM. One tab stop: arrow keys move, Enter opens, Delete moves to the
 * trash, the menu key shows the menu of the Explorer. Thumbnails come from the
 * media handler; an SVG shows itself (as an image, never in the DOM); a PDF
 * without a thumbnail gets one drawn from page 1, one at a time.
 */
import { FileUp, FolderUp, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  ContextMenu,
  isContextMenuKey,
  positionBelow,
  type ContextMenuState,
} from '@/components/ContextMenu';
import { translate, useLocale, useT } from '@/i18n';
import { MediaIcon } from '@/modules/documents/Explorer';
import { mediaMenuItems } from '@/modules/documents/mediaMenu';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { wordFilter } from '@/modules/search/wordFilter';
import type { MediaKind } from '@/types/generated/MediaKind';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { useMedia } from './mediaStore';
import { mediaUrl } from './mediaUrl';

const TILE_WIDTH = 168;
const TILE_HEIGHT = 168;
const OVERSCAN_ROWS = 2;

type KindFilter = 'all' | MediaKind;

/** PDFs waiting for a thumbnail, drawn one after the other. */
const pending: string[] = [];
let drawing = false;
/**
 * PDF.js draws on the main thread: a thumbnail waits until the list has
 * not scrolled for this long, so scrolling stays smooth.
 */
const SCROLL_PAUSE_MS = 300;
let lastScroll = 0;
/** PDF tiles in view; one that left the view is queued again when it returns. */
const pdfsInView = new Set<string>();

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function queueThumbnail(id: string): void {
  if (pending.includes(id)) {
    return;
  }
  pending.push(id);
  if (!drawing) {
    void drawNext();
  }
}

async function drawNext(): Promise<void> {
  const id = pending.shift();
  if (!id) {
    drawing = false;
    return;
  }
  drawing = true;
  while (performance.now() - lastScroll < SCROLL_PAUSE_MS) {
    await pause(SCROLL_PAUSE_MS);
  }
  if (!pdfsInView.has(id)) {
    await drawNext();
    return;
  }
  try {
    // PDF.js loads only when a thumbnail is missing.
    const { renderPdfThumbnail } = await import('./pdf');
    const { png, pages } = await renderPdfThumbnail(id);
    await useMedia.getState().storeThumbnail(id, png);
    await useMedia.getState().setPageCount(id, pages);
  } catch {
    // A PDF that does not render keeps its icon.
  }
  await drawNext();
}

function Thumbnail({ medium, version }: { medium: MediaSummary; version: number }) {
  const [failed, setFailed] = useState(false);
  const [shownVersion, setShownVersion] = useState(version);
  if (version !== shownVersion) {
    setShownVersion(version);
    setFailed(false);
  }
  if (medium.kind === 'attachment' || failed) {
    return (
      <span className="flex size-full items-center justify-center" aria-hidden="true">
        <MediaIcon kind={medium.kind} />
      </span>
    );
  }
  const src =
    medium.mimeType === 'image/svg+xml' ? mediaUrl(medium.id) : mediaUrl(medium.id, 'thumbnail', version);
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className="size-full object-contain"
      onError={() => {
        setFailed(true);
        if (medium.kind === 'pdf') {
          queueThumbnail(medium.id);
        }
      }}
    />
  );
}

function tileId(index: number): string {
  return `pw-gallery-${String(index)}`;
}

interface TileProps {
  medium: MediaSummary;
  index: number;
  columns: number;
  selected: boolean;
  version: number;
  onSelect: (index: number) => void;
  onOpen: (id: string) => void;
  onMenu: (index: number, position: { x: number; y: number }) => void;
}

/**
 * One tile; memoised, so scrolling renders only the tiles that come into
 * view (like the rows of the Explorer). `contain: strict` keeps style and
 * layout of a tile to itself.
 */
const GalleryTile = memo(function GalleryTile({
  medium,
  index,
  columns,
  selected,
  version,
  onSelect,
  onOpen,
  onMenu,
}: TileProps) {
  const t = useT();
  return (
    <div
      id={tileId(index)}
      role="option"
      aria-selected={selected}
      aria-label={`${medium.title}, ${t(`media.kind.${medium.kind}`)}`}
      data-media={medium.id}
      data-media-kind={medium.kind}
      className={`absolute flex flex-col gap-1 rounded-pw p-2 ${
        selected ? 'bg-surface outline-2 outline-accent' : 'hover:bg-surface'
      }`}
      style={{
        left: (index % columns) * TILE_WIDTH,
        top: Math.floor(index / columns) * TILE_HEIGHT,
        width: TILE_WIDTH - 8,
        height: TILE_HEIGHT - 8,
        contain: 'strict',
      }}
      onClick={() => {
        onSelect(index);
      }}
      onDoubleClick={() => {
        onOpen(medium.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(index, { x: event.clientX, y: event.clientY });
      }}
    >
      <div className="min-h-0 flex-1 overflow-hidden rounded-pw bg-sidebar">
        <Thumbnail medium={medium} version={version} />
      </div>
      <span className="text-ui flex items-center gap-1 truncate">
        <MediaIcon kind={medium.kind} />
        <span className="truncate">{medium.title}</span>
      </span>
    </div>
  );
});

export function Gallery({ hidden }: { hidden: boolean }) {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const media = useMedia((state) => state.media);
  const versions = useMedia((state) => state.thumbnailVersion);
  const openMedia = useWorkspace((state) => state.openMedia);
  const [kind, setKind] = useState<KindFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 800, top: 0, height: 600 });

  const shown = useMemo(() => {
    const matches = wordFilter(query);
    const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    return media
      .filter((medium) => medium.archivedAt === null)
      .filter((medium) => kind === 'all' || medium.kind === kind)
      .filter((medium) => matches(medium.title, medium.description, medium.originalName))
      .sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
  }, [media, kind, query, locale]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    const update = () => {
      flushSync(() => {
        setView({ width: element.clientWidth, top: element.scrollTop, height: element.clientHeight || 600 });
      });
    };
    const scrolled = () => {
      lastScroll = performance.now();
      update();
    };
    update();
    element.addEventListener('scroll', scrolled, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', scrolled);
      observer?.disconnect();
    };
  }, [hidden]);

  const columns = Math.max(1, Math.floor(view.width / TILE_WIDTH));
  const rows = Math.ceil(shown.length / columns);
  const firstRow = Math.max(0, Math.floor(view.top / TILE_HEIGHT) - OVERSCAN_ROWS);
  const lastRow = Math.min(rows, Math.ceil((view.top + view.height) / TILE_HEIGHT) + OVERSCAN_ROWS);
  const visible = shown.slice(firstRow * columns, lastRow * columns);
  const current = Math.min(selected, Math.max(0, shown.length - 1));
  const select = useCallback((index: number) => {
    setSelected(index);
    // The arrows and Enter work on from the clicked tile (WebKit does
    // not always focus the list on a click).
    scroller.current?.focus({ preventScroll: true });
  }, []);

  const openMenu = useCallback(
    (index: number, position: { x: number; y: number }) => {
      const medium = shown[index];
      if (medium) {
        select(index);
        const items = mediaMenuItems(medium, (key, params) => translate(locale, key, params));
        setMenu({ ...position, label: medium.title, items });
      }
    },
    // Not `t`, which is new in every render: the tiles would never skip one.
    [shown, select, locale],
  );

  useEffect(() => {
    pdfsInView.clear();
    if (!hidden) {
      for (const medium of visible) {
        if (medium.kind === 'pdf') {
          pdfsInView.add(medium.id);
        }
      }
    }
  }, [visible, hidden]);

  // Keep the selected tile in view (and rendered).
  useEffect(() => {
    const element = scroller.current;
    if (!element || shown.length === 0) {
      return;
    }
    const top = Math.floor(current / columns) * TILE_HEIGHT;
    if (top < element.scrollTop) {
      element.scrollTop = top;
    } else if (top + TILE_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + TILE_HEIGHT - element.clientHeight;
    }
  }, [current, columns, shown.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor(view.height / TILE_HEIGHT)) * columns;
    const move: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: columns,
      ArrowUp: -columns,
      PageDown: page,
      PageUp: -page,
    };
    if (event.key in move) {
      setSelected(Math.min(shown.length - 1, Math.max(0, current + (move[event.key] ?? 0))));
    } else if (event.key === 'Home') {
      setSelected(0);
    } else if (event.key === 'End') {
      setSelected(shown.length - 1);
    } else if (event.key === 'Enter' && shown[current]) {
      openMedia(shown[current].id);
    } else if (event.key === 'Delete' && shown[current]) {
      void useMedia.getState().remove(shown[current].id);
    } else if (isContextMenuKey(event)) {
      const tile = document.getElementById(tileId(current));
      if (tile) {
        openMenu(current, positionBelow(tile));
      }
    } else {
      return;
    }
    event.preventDefault();
  };

  const filters: KindFilter[] = ['all', 'image', 'pdf', 'attachment'];
  const button = 'text-ui inline-flex h-7 items-center gap-1.5 rounded-pw px-2 hover:bg-surface';
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="gallery">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-muted/40 px-3 py-2">
        <h2 className="text-ui mr-2 font-semibold">{t('media.gallery.title')}</h2>
        <div
          role="radiogroup"
          aria-label={t('media.gallery.filter')}
          className="flex items-center gap-1"
          onKeyDown={(event) => {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            const next = step && filters[(filters.indexOf(kind) + step + filters.length) % filters.length];
            if (next) {
              event.preventDefault();
              setKind(next);
              setSelected(0);
              event.currentTarget
                .querySelector<HTMLElement>(`[data-testid="gallery-filter-${next}"]`)
                ?.focus();
            }
          }}
        >
          {filters.map((filter) => (
            <button
              key={filter}
              type="button"
              role="radio"
              aria-checked={kind === filter}
              tabIndex={kind === filter ? 0 : -1}
              data-testid={`gallery-filter-${filter}`}
              className={`${button} ${kind === filter ? 'bg-surface text-accent' : 'text-fg'}`}
              onClick={() => {
                setKind(filter);
                setSelected(0);
              }}
            >
              {t(`media.gallery.filter.${filter}`)}
            </button>
          ))}
        </div>
        <label className="text-ui flex items-center gap-1 rounded-pw border border-muted/60 bg-surface px-1 focus-within:outline-2 focus-within:outline-accent">
          <Search aria-hidden="true" className="size-3.5 text-muted" />
          <span className="sr-only">{t('media.gallery.search')}</span>
          <input
            className="h-6 w-44 bg-transparent text-fg outline-none"
            placeholder={t('media.gallery.search')}
            value={query}
            data-testid="gallery-search"
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
          />
        </label>
        <span className="text-ui text-muted" data-testid="gallery-count">
          {t('media.gallery.count', { count: shown.length })}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className={button}
            data-testid="gallery-import"
            onClick={() => void useMedia.getState().startImport('files', t('media.import.title'))}
          >
            <FileUp aria-hidden="true" className="size-4" />
            {t('command.media.import')}
          </button>
          <button
            type="button"
            className={button}
            data-testid="gallery-import-folder"
            onClick={() => void useMedia.getState().startImport('folder', t('media.import.titleFolder'))}
          >
            <FolderUp aria-hidden="true" className="size-4" />
            {t('command.media.importFolder')}
          </button>
        </div>
      </div>
      <div
        ref={scroller}
        role="listbox"
        aria-label={t('media.gallery.title')}
        aria-activedescendant={shown.length > 0 ? tileId(current) : undefined}
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-testid="gallery-list"
        onKeyDown={onKeyDown}
      >
        {shown.length === 0 ? (
          <p className="text-ui p-6 text-muted">
            {media.length === 0 ? t('media.gallery.empty') : t('media.gallery.noMatch')}
          </p>
        ) : null}
        <div style={{ height: rows * TILE_HEIGHT }} className="relative">
          {visible.map((medium, offset) => {
            const index = firstRow * columns + offset;
            return (
              <GalleryTile
                key={medium.id}
                medium={medium}
                index={index}
                columns={columns}
                selected={index === current}
                version={versions[medium.id] ?? 0}
                onSelect={select}
                onOpen={openMedia}
                onMenu={openMenu}
              />
            );
          })}
        </div>
      </div>
      {menu ? (
        <ContextMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      ) : null}
    </div>
  );
}
