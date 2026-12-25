/**
 * Modal dialog: the focus stays inside (Tab and Shift+Tab wrap around),
 * Escape closes, and the focus returns to where it was before.
 */
import { X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '@/i18n';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** Escape is handled by the content (e.g. while recording a shortcut). */
  escapeDisabled?: boolean;
  /**
   * For a dialog that opens by itself, maybe in the middle of a word: the
   * focus goes to the dialog, not to a control, so that the next key typed
   * (Space, Enter) answers nothing.
   */
  focusPanel?: boolean;
  width?: string;
  /** Stays in sight above the content that scrolls (the tabs of the settings). */
  top?: ReactNode;
}

/** Open dialogs in the order they opened. */
const openDialogs: HTMLElement[] = [];

/**
 * The dialog that handles Escape and the focus: the last opened one that
 * contains no other open dialog (nested dialogs mount child first).
 */
function topDialog(): HTMLElement | undefined {
  const innermost = openDialogs.filter(
    (dialog) => !openDialogs.some((other) => other !== dialog && dialog.contains(other)),
  );
  return innermost[innermost.length - 1];
}

/** The element outside every dialog that had the focus last. */
let lastFocusOutside: HTMLElement | null = null;
document.addEventListener(
  'focusin',
  (event) => {
    if (
      event.target instanceof HTMLElement &&
      !event.target.closest('[role="dialog"], [role="alertdialog"]')
    ) {
      lastFocusOutside = event.target;
    }
  },
  true,
);

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Whether Tab stops at a control: not at one that only the arrow keys or
 * the mouse reach, and of a group of radio buttons only at the chosen one.
 */
function isTabStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0) {
    return false;
  }
  if (element instanceof HTMLInputElement && element.type === 'radio' && !element.checked && element.name) {
    const group = element
      .closest('[role="dialog"]')
      ?.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    return ![...(group ?? [])].some((other) => other.name === element.name && other.checked);
  }
  return true;
}

/** Keys that scroll the content while the focus is above it (the close button). */
const SCROLL_KEYS: Record<string, (height: number) => number> = {
  ArrowDown: () => 40,
  ArrowUp: () => -40,
  PageDown: (height) => height * 0.9,
  PageUp: (height) => height * -0.9,
};

export function Dialog({
  title,
  onClose,
  children,
  testId,
  escapeDisabled = false,
  focusPanel = false,
  width = 'w-[min(720px,92vw)]',
  top,
}: DialogProps) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = panel.current;
    // Where the focus was before the dialog opened. A control inside with
    // `autoFocus` may already have taken it: then the last focus outside
    // every dialog counts.
    const active = document.activeElement;
    const previous =
      active instanceof HTMLElement && active !== document.body && !element?.contains(active)
        ? active
        : lastFocusOutside;
    // A field that took the focus itself (`autoFocus`) keeps it.
    const own = active instanceof HTMLElement && active !== element && element?.contains(active);
    const focusFirst = () => {
      const first = focusPanel
        ? null
        : (element?.querySelector<HTMLElement>('[data-autofocus]') ??
          element?.querySelector<HTMLElement>(FOCUSABLE));
      (first ?? element)?.focus();
    };
    if (!own || focusPanel) {
      focusFirst();
    }
    if (element) {
      openDialogs.push(element);
    }
    const isTop = () => element !== null && topDialog() === element;
    // The control inside that had the focus last.
    let last: HTMLElement | null = own ? active : null;
    // The dialog is modal: focus that leaves it (or falls back to the page
    // because the focused control disappeared) comes back, to the control
    // that had it. A focus call that lands late (Tiptap focuses in the next
    // animation frame) must not move it to the first control (F-58).
    const onFocusIn = (event: FocusEvent) => {
      if (!element || !(event.target instanceof Node)) {
        return;
      }
      if (element.contains(event.target)) {
        last = event.target instanceof HTMLElement ? event.target : last;
      } else if (isTop() && !(event.target instanceof Element && event.target.closest('[role="menu"]'))) {
        // (A context menu above the dialog has the keyboard until it closes.)
        if (last?.isConnected && element.contains(last)) {
          last.focus();
        } else {
          focusFirst();
        }
      }
    };
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      const index = element ? openDialogs.indexOf(element) : -1;
      if (index !== -1) {
        openDialogs.splice(index, 1);
      }
      if (previous?.isConnected) {
        previous.focus();
      }
    };
  }, [focusPanel]);

  // Escape closes the innermost dialog wherever the focus is (also on the
  // page itself after a control inside disappeared).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const element = panel.current;
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        // Escape cancels what an input method composes, not the dialog.
        event.isComposing ||
        escapeDisabled ||
        !element ||
        topDialog() !== element
      ) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [escapeDisabled, onClose]);

  const onKeyDown = (event: KeyboardEvent) => {
    const scroll = SCROLL_KEYS[event.key];
    if (scroll && body.current && !event.defaultPrevented && !body.current.contains(event.target as Node)) {
      event.preventDefault();
      body.current.scrollTop += scroll(body.current.clientHeight);
      return;
    }
    if (event.key !== 'Tab' || !panel.current) {
      return;
    }
    const focusable = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) =>
        (element.offsetParent !== null || element === document.activeElement) && isTabStop(element),
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      return;
    }
    const atStart = document.activeElement === first || document.activeElement === panel.current;
    if (event.shiftKey && atStart) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 py-[8vh]">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        // Never taller than the window: the title, the close button and the
        // dialog itself stay where they are, only the content scrolls (F-71).
        className={`${width} flex max-h-full flex-col rounded-pw border border-muted bg-sidebar text-fg shadow-lg`}
        onKeyDown={onKeyDown}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-muted/40 px-4 py-2">
          <h2 id={titleId} className="text-[15px] font-semibold">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('dialog.close')}
            className="inline-flex size-7 items-center justify-center rounded-pw text-muted hover:bg-surface hover:text-fg"
            onClick={onClose}
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </header>
        {top ? <div className="shrink-0 px-4 pt-4">{top}</div> : null}
        <div ref={body} data-testid="dialog-body" className="min-h-0 overflow-y-auto p-4">
          {children}
        </div>
      </div>
    </div>
  );
}
