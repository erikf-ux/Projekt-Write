/**
 * Short messages at the bottom of the window. Errors stay until closed
 * (role "alert"); information disappears after a few seconds, but not while
 * the mouse or the focus is on it. The region for information is always
 * there: screen readers announce what changes in it, not what comes with it.
 */
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { errorText } from './errorText';
import type { Notice } from '@/modules/settings/uiStore';

interface NoticeBarProps {
  notice: Notice | null;
  onClose: () => void;
}

const INFO_TIMEOUT_MS = 6000;

export function NoticeBar({ notice, onClose }: NoticeBarProps) {
  const t = useT();
  const [held, setHeld] = useState(false);
  const holding = notice !== null && held;
  useEffect(() => {
    if (notice?.tone !== 'info' || holding) {
      return;
    }
    const timer = window.setTimeout(onClose, INFO_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice, holding, onClose]);
  // Gone from under the mouse, it cannot tell that the mouse left.
  const [shown, setShown] = useState(notice);
  if (shown !== notice) {
    setShown(notice);
    setHeld(false);
  }
  const box = notice ? (
    <div
      role={notice.tone === 'error' ? 'alert' : undefined}
      data-testid="notice"
      data-tone={notice.tone}
      className={`text-ui fixed right-4 bottom-8 z-[45] flex max-w-[min(520px,90vw)] items-start gap-2 rounded-pw border bg-sidebar px-3 py-2 text-fg shadow-lg ${
        notice.tone === 'error' ? 'border-danger' : 'border-muted'
      }`}
      onMouseEnter={() => {
        setHeld(true);
      }}
      onMouseLeave={() => {
        setHeld(false);
      }}
      onFocus={() => {
        setHeld(true);
      }}
      onBlur={() => {
        setHeld(false);
      }}
    >
      <div className="flex-1">
        <p>{t(notice.key, notice.params)}</p>
        {notice.error ? <p className="text-danger">{errorText(t, notice.error)}</p> : null}
        {notice.details?.map((detail) => (
          <p key={detail.key} className="text-muted">
            {t(detail.key, detail.params)}
          </p>
        ))}
      </div>
      {notice.action ? (
        <button
          type="button"
          data-testid="notice-action"
          className="inline-flex h-6 shrink-0 items-center rounded-pw border border-muted px-2 text-fg hover:bg-surface"
          onClick={() => {
            notice.action?.run();
          }}
        >
          {t(notice.action.labelKey)}
        </button>
      ) : null}
      <button
        type="button"
        aria-label={t('dialog.close')}
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-pw text-muted hover:bg-surface hover:text-fg"
        onClick={onClose}
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </div>
  ) : null;
  return (
    <>
      <div role="status" className="contents">
        {notice?.tone === 'info' ? box : null}
      </div>
      {notice?.tone === 'error' ? box : null}
    </>
  );
}
