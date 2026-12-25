/**
 * Context menu (section 11). Opened with the right mouse button, the
 * context menu key or `Shift + F10`; operated with the arrow keys, Enter
 * and Escape (ARIA menu pattern). The focus returns to where it came from.
 *
 * Entries may be separated into groups, show whether they are on
 * (`checked`, a `menuitemcheckbox`) and open a submenu (`submenu`):
 * ArrowRight, Enter or Space open it, ArrowLeft and Escape go back to the
 * item it belongs to (ADR 0032).
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { onCloseMenus } from './layers';

export interface ContextMenuItem {
  id: string;
  label: string;
  /** Shortcut as shown to the user. */
  shortcut?: string | undefined;
  /** For an item that switches something on and off: whether it is on. */
  checked?: boolean | undefined;
  /** Opens this submenu instead of running `onSelect`. */
  submenu?: readonly ContextMenuEntry[] | undefined;
  onSelect: () => void;
}

/** A line between two groups of items. */
export interface ContextMenuSeparator {
  id: string;
  separator: true;
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuSeparator;

export function isSeparator(entry: ContextMenuEntry): entry is ContextMenuSeparator {
  return 'separator' in entry;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: readonly ContextMenuEntry[];
  label: string;
}

interface ContextMenuProps extends ContextMenuState {
  onClose: () => void;
}

/**
 * Drops separators at the start, at the end and next to each other, so a
 * menu built from optional groups never shows an empty group.
 */
export function tidyEntries(entries: readonly ContextMenuEntry[]): ContextMenuEntry[] {
  const result: ContextMenuEntry[] = [];
  for (const entry of entries) {
    if (isSeparator(entry)) {
      const last = result.at(-1);
      if (last && !isSeparator(last)) {
        result.push(entry);
      }
    } else {
      result.push(entry);
    }
  }
  const last = result.at(-1);
  if (last && isSeparator(last)) {
    result.pop();
  }
  return result;
}

/** Indices of the items (not separators), in order. */
function itemIndices(entries: readonly ContextMenuEntry[]): number[] {
  return entries.flatMap((entry, index) => (isSeparator(entry) ? [] : [index]));
}

interface OpenSubmenu {
  index: number;
  /** Where the item that opened it is (the submenu opens beside it). */
  anchor: DOMRect;
  /** Opened from the keyboard: its first item gets the focus. */
  focus: boolean;
}

export function ContextMenu({ x, y, items, label, onClose }: ContextMenuProps) {
  const entries = tidyEntries(items);
  const root = useRef<HTMLUListElement>(null);
  const [submenu, setSubmenu] = useState<OpenSubmenu | null>(null);
  const [rootActive, setRootActive] = useState(() => itemIndices(entries)[0] ?? 0);
  // Which level has the keyboard: the main menu or the submenu.
  const [level, setLevel] = useState<'root' | 'sub'>('root');

  // Taken while rendering: the lists below focus their first item in their
  // own effects, which run before this component's.
  const [previous] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(
    () => () => {
      // Whoever took the focus meanwhile (a dialog, a command) keeps it.
      const active = document.activeElement;
      if (active === null || active === document.body || !active.isConnected) {
        previous?.focus();
      }
    },
    [previous],
  );

  // The menu has the keyboard while it is open. A focus call that lands late
  // (the editor focuses in the next animation frame) comes back to the
  // active item, as in Dialog (F-58); a dialog that opens replaces the menu.
  // Escape closes it wherever the focus is.
  const overlay = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const outside = (target: EventTarget | null) =>
      target instanceof Node && overlay.current?.contains(target) === false;
    const focusItem = () => {
      const lists = overlay.current?.querySelectorAll<HTMLElement>('[role="menu"]') ?? [];
      const list = [...lists].at(-1);
      list?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!outside(event.target)) {
        return;
      }
      const dialog = (event.target as Element).closest('[role="dialog"], [role="alertdialog"]');
      if (dialog && !dialog.contains(overlay.current)) {
        close.current();
      } else {
        focusItem();
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!outside(event.target) || !['Escape', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        close.current();
      } else {
        focusItem();
      }
    };
    document.addEventListener('focusin', onFocusIn);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const stop = onCloseMenus(() => {
      close.current();
    });
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      stop();
    };
  }, []);

  const select = (item: ContextMenuItem | undefined) => {
    if (item) {
      onClose();
      item.onSelect();
    }
  };

  const openSubmenu = (index: number, focus: boolean) => {
    const element = root.current?.querySelector<HTMLElement>(`[data-index="${String(index)}"]`);
    if (!element) {
      return;
    }
    setSubmenu({ index, anchor: element.getBoundingClientRect(), focus });
    if (focus) {
      setLevel('sub');
    }
  };

  const closeSubmenu = () => {
    setSubmenu(null);
    setLevel('root');
  };

  const parent = submenu ? entries[submenu.index] : undefined;
  const subEntries = parent && !isSeparator(parent) ? (parent.submenu ?? null) : null;

  return (
    <div
      ref={overlay}
      className="fixed inset-0 z-50"
      onMouseDown={onClose}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        // A context menu key pressed inside the menu targets its focused
        // item; only a click beside the menu closes it.
        if (!(event.target instanceof Element && event.target.closest('[role="menu"]'))) {
          onClose();
        }
      }}
    >
      <MenuList
        listRef={root}
        entries={entries}
        label={label}
        testId="context-menu"
        position={{ left: x, top: y }}
        active={rootActive}
        setActive={setRootActive}
        hasKeyboard={level === 'root'}
        expanded={submenu?.index ?? null}
        onSelect={(item, index) => {
          if (item.submenu) {
            openSubmenu(index, true);
          } else {
            select(item);
          }
        }}
        onHover={(item, index) => {
          // The keyboard follows the mouse.
          setLevel('root');
          if (item.submenu) {
            if (submenu?.index !== index) {
              openSubmenu(index, false);
            }
          } else if (submenu) {
            closeSubmenu();
          }
        }}
        onRight={(item, index) => {
          if (item.submenu) {
            openSubmenu(index, true);
            return true;
          }
          return false;
        }}
        onLeft={() => false}
        onEscape={onClose}
      />
      {submenu && subEntries && parent && !isSeparator(parent) ? (
        <Submenu
          key={submenu.index}
          entries={tidyEntries(subEntries)}
          label={parent.label}
          anchor={submenu.anchor}
          hasKeyboard={level === 'sub'}
          onFocusIn={() => {
            setLevel('sub');
          }}
          onSelect={select}
          onBack={() => {
            closeSubmenu();
            root.current?.querySelector<HTMLElement>(`[data-index="${String(submenu.index)}"]`)?.focus();
          }}
          onClose={onClose}
        />
      ) : null}
    </div>
  );
}

function Submenu({
  entries,
  label,
  anchor,
  hasKeyboard,
  onFocusIn,
  onSelect,
  onBack,
  onClose,
}: {
  entries: readonly ContextMenuEntry[];
  label: string;
  anchor: DOMRect;
  hasKeyboard: boolean;
  onFocusIn: () => void;
  onSelect: (item: ContextMenuItem) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(() => itemIndices(entries)[0] ?? 0);
  return (
    <MenuList
      listRef={list}
      entries={entries}
      label={label}
      testId="context-submenu"
      position={{ left: anchor.right - 2, top: anchor.top - 4 }}
      flipFrom={anchor.left}
      active={active}
      setActive={setActive}
      hasKeyboard={hasKeyboard}
      expanded={null}
      onFocusIn={onFocusIn}
      onSelect={(item) => {
        onSelect(item);
      }}
      onHover={onFocusIn}
      onRight={() => true}
      onLeft={() => {
        onBack();
        return true;
      }}
      onEscape={onBack}
      onTab={onClose}
    />
  );
}

interface MenuListProps {
  listRef: RefObject<HTMLUListElement | null>;
  entries: readonly ContextMenuEntry[];
  label: string;
  testId: string;
  position: { left: number; top: number };
  /** A submenu that does not fit to the right opens to the left of this x. */
  flipFrom?: number;
  active: number;
  setActive: (index: number) => void;
  /** This list has the keyboard: its active item gets the focus. */
  hasKeyboard: boolean;
  /** Index of the item whose submenu is open. */
  expanded: number | null;
  onFocusIn?: () => void;
  onSelect: (item: ContextMenuItem, index: number) => void;
  onHover: (item: ContextMenuItem, index: number) => void;
  /** ArrowRight; true if it was used. */
  onRight: (item: ContextMenuItem, index: number) => boolean;
  /** ArrowLeft; true if it was used. */
  onLeft: () => boolean;
  onEscape: () => void;
  onTab?: () => void;
}

function MenuList({
  listRef,
  entries,
  label,
  testId,
  position,
  flipFrom,
  active,
  setActive,
  hasKeyboard,
  expanded,
  onFocusIn,
  onSelect,
  onHover,
  onRight,
  onLeft,
  onEscape,
  onTab,
}: MenuListProps) {
  const [placed, setPlaced] = useState(position);
  const indices = itemIndices(entries);
  // Entries can change while the menu is open (suggestions arrive later).
  const current = indices.includes(active) ? active : (indices[0] ?? 0);
  const signature = entries.map((entry) => entry.id).join('\n');

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) {
      return;
    }
    const { width, height } = element.getBoundingClientRect();
    let left = position.left;
    if (flipFrom !== undefined && left + width > window.innerWidth - 4) {
      left = flipFrom - width + 2;
    }
    setPlaced({
      left: Math.max(4, Math.min(left, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(position.top, window.innerHeight - height - 4)),
    });
  }, [listRef, position.left, position.top, flipFrom, signature]);

  useEffect(() => {
    if (hasKeyboard) {
      listRef.current?.querySelector<HTMLElement>(`[data-index="${String(current)}"]`)?.focus();
    }
  }, [listRef, current, hasKeyboard, signature]);

  const move = (step: 1 | -1) => {
    if (indices.length === 0) {
      return;
    }
    const at = indices.indexOf(current);
    const next = at < 0 ? 0 : (at + step + indices.length) % indices.length;
    setActive(indices[next] ?? 0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const entry = entries[current];
    const item = entry && !isSeparator(entry) ? entry : undefined;
    switch (event.key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Home':
        setActive(indices[0] ?? 0);
        break;
      case 'End':
        setActive(indices.at(-1) ?? 0);
        break;
      case 'ArrowRight':
        if (!item || !onRight(item, current)) {
          return;
        }
        break;
      case 'ArrowLeft':
        if (!onLeft()) {
          return;
        }
        break;
      case 'Enter':
      case ' ':
        if (item) {
          onSelect(item, current);
        }
        break;
      case 'Escape':
        onEscape();
        break;
      case 'Tab':
        (onTab ?? onEscape)();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <ul
      ref={listRef}
      role="menu"
      aria-label={label}
      data-testid={testId}
      className="text-ui fixed max-h-[calc(100vh-8px)] min-w-48 overflow-y-auto rounded-pw border border-muted bg-sidebar py-1 text-fg shadow-lg"
      style={{ left: placed.left, top: placed.top }}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onFocus={onFocusIn}
      onKeyDown={onKeyDown}
    >
      {entries.map((entry, index) => {
        if (isSeparator(entry)) {
          return <li key={entry.id} role="separator" className="my-1 border-t border-muted/60" />;
        }
        const checkable = entry.checked !== undefined;
        return (
          <li
            key={entry.id}
            role={checkable ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={checkable ? entry.checked : undefined}
            aria-haspopup={entry.submenu ? 'menu' : undefined}
            aria-expanded={entry.submenu ? expanded === index : undefined}
            tabIndex={index === current ? 0 : -1}
            data-item={entry.id}
            data-index={index}
            className="flex cursor-default items-center justify-between gap-6 px-3 py-1 outline-none focus:bg-accent focus:text-surface aria-expanded:bg-surface"
            onMouseEnter={() => {
              setActive(index);
              onHover(entry, index);
            }}
            onClick={() => {
              onSelect(entry, index);
            }}
          >
            <span className="flex items-center gap-2">
              {checkable ? (
                <span aria-hidden="true" className="inline-block w-3 text-center">
                  {entry.checked ? '✓' : ''}
                </span>
              ) : null}
              {entry.label}
            </span>
            {entry.shortcut ? <kbd className="font-sans">{entry.shortcut}</kbd> : null}
            {entry.submenu ? <span aria-hidden="true">›</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Position for a context menu opened from the keyboard: below the element. */
export function positionBelow(element: Element): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + 8, y: rect.bottom };
}

/** Whether a key event asks for the context menu (menu key or Shift+F10). */
export function isContextMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
}
