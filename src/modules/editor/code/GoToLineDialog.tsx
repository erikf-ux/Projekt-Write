/**
 * "Gehe zu Zeile …" (`Ctrl + G`, ADR 0044): a line, or a line and a
 * column as `12:5`. The input is checked before the cursor moves.
 */
import { useId, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '@/components/Dialog';
import { useT } from '@/i18n';
import { getCodeSession } from './codeSurface';

interface GoToLineStore {
  /** The tab whose code the dialog works on. */
  tab: string | null;
  open: (tab: string) => void;
  close: () => void;
}

export const useGoToLine = create<GoToLineStore>((set) => ({
  tab: null,
  open: (tab) => {
    set({ tab });
  },
  close: () => {
    set({ tab: null });
  },
}));

/** `12` or `12:5` (also `12,5`) within `lines`; null if it is not a position. */
export function parseLineTarget(input: string, lines: number): { line: number; column: number } | null {
  const match = /^\s*(\d{1,9})\s*(?:[:,]\s*(\d{1,9})\s*)?$/.exec(input);
  if (!match) {
    return null;
  }
  const line = Number(match[1]);
  const column = match[2] === undefined ? 1 : Number(match[2]);
  if (line < 1 || line > lines || column < 1) {
    return null;
  }
  return { line, column };
}

export function GoToLineDialog() {
  const tab = useGoToLine((state) => state.tab);
  const session = tab ? getCodeSession(tab) : undefined;
  if (!tab || !session) {
    return null;
  }
  return <GoToLineForm key={tab} tab={tab} lines={session.lineCount()} />;
}

function GoToLineForm({ tab, lines }: { tab: string; lines: number }) {
  const t = useT();
  const fieldId = useId();
  const hintId = useId();
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const close = () => {
    useGoToLine.getState().close();
    getCodeSession(tab)?.focus();
  };
  const go = () => {
    const target = parseLineTarget(value, lines);
    if (!target) {
      setInvalid(true);
      return;
    }
    useGoToLine.getState().close();
    getCodeSession(tab)?.goToLine(target.line, target.column);
  };
  return (
    <Dialog
      title={t('command.code.goToLine')}
      onClose={close}
      testId="go-to-line-dialog"
      width="w-[min(420px,92vw)]"
    >
      <form
        className="text-ui flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          go();
        }}
      >
        <label htmlFor={fieldId} className="flex flex-col gap-1">
          {t('code.goToLine.label', { lines })}
          <input
            id={fieldId}
            type="text"
            inputMode="numeric"
            className="h-8 rounded-pw border border-muted bg-surface px-2 text-fg"
            value={value}
            maxLength={20}
            autoFocus
            data-autofocus
            aria-invalid={invalid}
            aria-describedby={hintId}
            data-testid="go-to-line-input"
            onChange={(event) => {
              setValue(event.target.value);
              setInvalid(false);
            }}
            // Enter goes, also when the key press is not the browser's own
            // (the embedded WebDriver dispatches it, ADR 0003).
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                go();
              }
            }}
          />
        </label>
        <p
          id={hintId}
          className={invalid ? 'text-danger' : 'text-muted'}
          role={invalid ? 'alert' : undefined}
        >
          {invalid ? t('code.goToLine.invalid', { lines }) : t('code.goToLine.hint')}
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" className="h-7 rounded-pw border border-muted px-3" onClick={close}>
            {t('media.cancel')}
          </button>
          <button
            type="submit"
            className="h-7 rounded-pw bg-accent px-3 font-medium text-surface"
            data-testid="go-to-line-go"
          >
            {t('code.goToLine.go')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
