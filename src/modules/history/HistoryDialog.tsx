/**
 * "Versionen" (stage 4, section 13; ADR 0016): the versions of a document,
 * two of them – or one and the current state – compared side by side, and
 * restoring a version. Restoring saves the current state as a version first
 * (Rust), so nothing is lost.
 */
import { ArrowDown, ArrowUp, UnfoldVertical } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/Dialog';
import { errorText } from '@/components/errorText';
import { useLocale, useT, type MessageKey } from '@/i18n';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { serializeMarkdown } from '@/modules/editor/markdown/adapter';
import { getSession } from '@/modules/editor/session';
import { call } from '@/services/ipc';
import type { CommandError } from '@/types/generated/CommandError';
import type { DocumentFormat } from '@/types/generated/DocumentFormat';
import type { VersionKind } from '@/types/generated/VersionKind';
import type { VersionSummary } from '@/types/generated/VersionSummary';
import {
  changeCounts,
  changes,
  diffLines,
  endOfShown,
  foldedStretches,
  OPEN_ROWS,
  sideBySide,
  splitLines,
  type SideBySideRow,
  type Stretch,
} from './diff';
import { useHistory } from './historyStore';

export { useHistory } from './historyStore';

const CURRENT = 'current';
/** Rows shown at most; longer comparisons say how many were left out. */
const MAX_ROWS = 5000;

const KIND_KEYS: Record<VersionKind, MessageKey> = {
  auto: 'history.kind.auto',
  close: 'history.kind.close',
  beforeConversion: 'history.kind.beforeConversion',
  beforeRestore: 'history.kind.beforeRestore',
  named: 'history.kind.named',
};

/** The text that is compared: `.pwrite` as Markdown of its content. */
export function comparisonText(format: DocumentFormat, text: string): string {
  if (format !== 'pwrite') {
    return text;
  }
  try {
    return serializeMarkdown({ frontMatter: '', body: JSON.parse(text) as never });
  } catch {
    return text;
  }
}

export function HistoryDialog() {
  const documentId = useHistory((state) => state.documentId);
  return documentId === null ? null : <History documentId={documentId} />;
}

function History({ documentId }: { documentId: string }) {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const document = useWorkspace((state) => state.open[documentId] ?? null);
  const summary = useWorkspace((state) => state.documents.find((entry) => entry.id === documentId));
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  const [right, setRight] = useState<string>(CURRENT);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [error, setError] = useState<CommandError | null>(null);
  // The current state as the open tab has it (unsaved changes included),
  // taken when the dialog opens.
  const [live] = useState(() => {
    const text = getSession(documentId)?.text();
    const format = useWorkspace.getState().open[documentId]?.format;
    return text === undefined || format === undefined ? undefined : comparisonText(format, text);
  });
  const dateTime = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }),
    [locale],
  );
  const close = () => {
    useHistory.getState().close();
  };

  useEffect(() => {
    let current = true;
    void call('document_versions', { id: documentId }).then((result) => {
      if (!current) {
        return;
      }
      if (result.ok) {
        setVersions(result.value);
        setLeft(result.value[0]?.id ?? null);
      } else {
        setError(result.error);
      }
    });
    return () => {
      current = false;
    };
  }, [documentId]);

  // The texts of the two sides, loaded once each.
  useEffect(() => {
    const wanted = [left, right].filter(
      (id): id is string => id !== null && texts[id] === undefined && !(id === CURRENT && live !== undefined),
    );
    for (const id of wanted) {
      if (id === CURRENT) {
        if (live === undefined) {
          void call('document_read', { id: documentId }).then((result) => {
            // A file that is damaged or missing: the versions show alone.
            const text = result.ok ? comparisonText(result.value.document.format, result.value.text) : '';
            setTexts((previous) => ({ ...previous, [CURRENT]: text }));
            if (!result.ok) {
              setError(result.error);
            }
          });
        }
        continue;
      }
      void call('document_version_text', { id }).then((result) => {
        if (result.ok) {
          setTexts((previous) => ({
            ...previous,
            [id]: comparisonText(result.value.version.format, result.value.text),
          }));
        } else {
          setError(result.error);
        }
      });
    }
  }, [left, right, texts, documentId, live]);

  const textOf = (id: string | null) =>
    id === null ? undefined : id === CURRENT && live !== undefined ? live : texts[id];
  const leftText = textOf(left);
  const rightText = textOf(right);
  const comparison = useMemo(() => {
    if (leftText === undefined || rightText === undefined) {
      return null;
    }
    const lines = diffLines(splitLines(leftText), splitLines(rightText));
    return { rows: sideBySide(lines), counts: changeCounts(lines) };
  }, [leftText, rightText]);

  const label = (version: VersionSummary) =>
    `${dateTime.format(new Date(version.createdAt))} · ${version.name ?? t(KIND_KEYS[version.kind])}`;
  const leftVersion = versions?.find((version) => version.id === left) ?? null;

  const restore = async () => {
    if (!leftVersion) {
      return;
    }
    const restored = await useWorkspace.getState().restoreVersion(documentId, leftVersion.id);
    // When it did not work a notice says why; it would lie behind the dialog.
    close();
    if (restored && !document) {
      // Its file could not be opened before.
      await useWorkspace.getState().openDocument(documentId);
    }
  };

  const options = (withCurrent: boolean) => (
    <>
      {withCurrent ? <option value={CURRENT}>{t('history.current')}</option> : null}
      {versions?.map((version) => (
        <option key={version.id} value={version.id}>
          {label(version)}
        </option>
      ))}
    </>
  );

  return (
    <Dialog
      title={t('history.title', { title: summary?.title ?? document?.title ?? '' })}
      onClose={close}
      testId="history-dialog"
      width="w-[min(1100px,96vw)]"
    >
      {versions === null && !error ? (
        <p role="status" className="text-ui text-muted">
          {t('history.loading')}
        </p>
      ) : null}
      {versions?.length === 0 ? (
        <p className="text-ui text-muted" data-testid="history-empty">
          {t('history.empty')}
        </p>
      ) : null}
      {versions && versions.length > 0 ? (
        <>
          <div className="text-ui flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              {t('history.left')}
              <select
                className="text-ui h-7 rounded-pw border border-muted bg-surface px-1 text-fg"
                value={left ?? ''}
                data-testid="history-left"
                onChange={(event) => {
                  setLeft(event.target.value);
                }}
              >
                {options(false)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              {t('history.right')}
              <select
                className="text-ui h-7 rounded-pw border border-muted bg-surface px-1 text-fg"
                value={right}
                data-testid="history-right"
                onChange={(event) => {
                  setRight(event.target.value);
                }}
              >
                {options(true)}
              </select>
            </label>
            {comparison ? (
              <p className="text-muted" data-testid="history-counts">
                {t('history.counts', {
                  removed: comparison.counts.removed,
                  added: comparison.counts.added,
                })}
              </p>
            ) : null}
            <button
              type="button"
              className="text-ui ml-auto inline-flex h-7 items-center rounded-pw bg-accent px-3 font-medium text-surface disabled:opacity-50"
              disabled={!leftVersion || (document?.readOnly ?? false)}
              data-testid="history-restore"
              onClick={() => void restore()}
            >
              {t('history.restore')}
            </button>
          </div>
          <p className="text-ui mt-1 text-muted">{t('history.restoreHint')}</p>
          {comparison ? (
            <Comparison key={`${left ?? ''} ${right}`} rows={comparison.rows} />
          ) : (
            <p role="status" className="text-ui mt-3 text-muted">
              {t('history.loading')}
            </p>
          )}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="text-ui mt-2 text-danger">
          {errorText(t, error)}
        </p>
      ) : null}
    </Dialog>
  );
}

const MARK = { removed: '−', added: '+', same: ' ' } as const;

/** Two texts side by side: the changes with the lines around them, the rest folded. */
function Comparison({ rows }: { rows: readonly SideBySideRow[] }) {
  const t = useT();
  const locale = useLocale((state) => state.locale);
  const number = new Intl.NumberFormat(locale);
  const { found, begins, folded, end } = useMemo(() => {
    const all = changes(rows);
    const stretches = foldedStretches(all, rows.length);
    const last = endOfShown(MAX_ROWS, stretches, rows.length);
    return {
      found: all.filter(({ from }) => from < last),
      begins: new Map(all.map(({ from }, index) => [from, index])),
      folded: stretches.filter(({ from }) => from < last),
      end: last,
    };
  }, [rows]);
  /** How many lines of a folded stretch are open, by its first row. */
  const [opened, setOpened] = useState<Record<number, number>>({});
  const [current, setCurrent] = useState(0);
  const area = useRef<HTMLDivElement>(null);

  const open = ({ from, to }: Stretch) => {
    const lines = (opened[from] ?? 0) + OPEN_ROWS;
    setOpened({ ...opened, [from]: lines });
    if (from + lines >= to) {
      // The button goes away and must not take the focus out of the dialog.
      area.current?.focus({ preventScroll: true });
    }
  };

  const go = (step: number) => {
    const next = (current + step + found.length) % found.length;
    setCurrent(next);
    const target = area.current?.querySelector(`[data-change="${String(next)}"]`);
    if (area.current && target) {
      // `scrollIntoView` would also scroll what lies behind the dialog.
      const distance = target.getBoundingClientRect().top - area.current.getBoundingClientRect().top;
      area.current.scrollTop += distance - area.current.clientHeight / 4;
    }
  };

  const marked = found[current];
  const body: ReactNode[] = [];
  let index = 0;
  const show = (to: number) => {
    for (; index < to; index += 1) {
      body.push(
        <Row
          key={index}
          row={rows[index] as SideBySideRow}
          change={begins.get(index)}
          current={marked !== undefined && index >= marked.from && index < marked.to}
        />,
      );
    }
  };
  for (const stretch of folded) {
    const until = Math.min(stretch.from + (opened[stretch.from] ?? 0), stretch.to);
    show(until);
    if (until < stretch.to) {
      body.push(
        <tr key={`folded-${String(stretch.from)}`}>
          <td colSpan={2} className="border-y border-muted/40 p-0">
            <button
              type="button"
              aria-expanded={false}
              className="flex w-full items-center gap-2 bg-sidebar px-2 py-1 font-sans text-muted hover:text-fg focus-visible:outline-offset-[-2px]"
              onClick={() => {
                open(stretch);
              }}
            >
              <UnfoldVertical size={14} aria-hidden="true" />
              {t('history.equalLines', { count: number.format(stretch.to - until) })}
            </button>
          </td>
        </tr>,
      );
    }
    index = stretch.to;
  }
  show(end);

  return (
    <>
      {found.length > 0 ? (
        <div className="text-ui mt-3 flex flex-wrap items-center gap-2">
          {([-1, 1] as const).map((step) => (
            <button
              key={step}
              type="button"
              className="text-ui inline-flex h-7 items-center gap-1 rounded-pw border border-muted px-3 text-fg"
              onClick={() => {
                go(step);
              }}
            >
              {step < 0 ? (
                <ArrowUp size={14} aria-hidden="true" />
              ) : (
                <ArrowDown size={14} aria-hidden="true" />
              )}
              {t(step < 0 ? 'history.previousChange' : 'history.nextChange')}
            </button>
          ))}
          <span role="status" className="text-muted" data-testid="history-position">
            {t('history.position', { index: number.format(current + 1), count: number.format(found.length) })}
          </span>
        </div>
      ) : null}
      <div
        ref={area}
        tabIndex={0}
        role="region"
        aria-label={t('history.comparison')}
        className="mt-3 max-h-[60vh] overflow-auto rounded-pw border border-muted/40 focus-visible:outline-offset-[-2px]"
      >
        <table className="text-ui w-full table-fixed border-collapse font-mono" data-testid="history-table">
          <thead className="sticky top-0 bg-sidebar">
            <tr>
              <th className="w-1/2 px-2 py-1 text-left font-sans font-semibold">{t('history.left')}</th>
              <th className="w-1/2 px-2 py-1 text-left font-sans font-semibold">{t('history.right')}</th>
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
        {end < rows.length ? (
          <p className="text-ui p-2 text-muted">
            {t('history.truncated', { count: number.format(rows.length - end) })}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** `change`: the number of the change that begins here. */
const Row = memo(function Row({
  row,
  change,
  current,
}: {
  row: SideBySideRow;
  change: number | undefined;
  current: boolean;
}) {
  return (
    <tr className="align-top" data-change={change} aria-current={current || undefined}>
      <Cell side={row.left} current={current} />
      <Cell side={row.right} current={current} />
    </tr>
  );
});

function Cell({ side, current }: { side: SideBySideRow['left'] | SideBySideRow['right']; current: boolean }) {
  if (!side) {
    return <td className="border-l border-muted/20 bg-sidebar/60" />;
  }
  const tone =
    side.kind === 'removed'
      ? 'border-l-2 border-l-danger bg-danger/10'
      : side.kind === 'added'
        ? 'border-l-2 border-l-accent bg-accent/10'
        : 'border-l border-muted/20';
  return (
    // A long line goes on below its text, not below its number.
    <td
      className={`py-0.5 pr-2 pl-15 -indent-13 break-words whitespace-pre-wrap ${tone}`}
      data-line={side.kind}
    >
      <span
        aria-hidden="true"
        className={`mr-2 inline-block min-w-8 px-0.5 indent-0 text-right select-none ${current ? 'rounded-pw bg-accent text-surface' : 'text-muted'}`}
      >
        {side.number}
      </span>
      <span aria-hidden="true" className="mr-1 select-none">
        {MARK[side.kind]}
      </span>
      {side.kind !== 'same' ? <span className="sr-only">{side.kind === 'removed' ? '−' : '+'}</span> : null}
      {side.text}
    </td>
  );
}

/** "Version speichern": asks for a name and stores the current state. */
export function VersionNameDialog() {
  const documentId = useHistory((state) => state.naming);
  return documentId === null ? null : <NameForm documentId={documentId} />;
}

function NameForm({ documentId }: { documentId: string }) {
  const t = useT();
  const [name, setName] = useState('');
  const [error, setError] = useState<CommandError | null>(null);
  const close = () => {
    useHistory.getState().askName(null);
  };
  const save = async () => {
    const result = await useWorkspace.getState().saveVersion(documentId, name);
    if (typeof result === 'boolean') {
      close();
    } else {
      setError(result);
    }
  };
  return (
    <Dialog
      title={t('history.saveTitle')}
      onClose={close}
      testId="version-name-dialog"
      width="w-[min(440px,92vw)]"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="text-ui flex flex-col gap-1">
          {t('history.name')}
          <input
            type="text"
            maxLength={200}
            className="text-ui h-8 rounded-pw border border-muted bg-surface px-2 text-fg"
            value={name}
            autoFocus
            data-testid="version-name"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </label>
        {error ? (
          <p role="alert" className="text-ui text-danger">
            {errorText(t, error)}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="text-ui h-7 rounded-pw border border-muted px-3" onClick={close}>
            {t('history.cancel')}
          </button>
          <button
            type="submit"
            className="text-ui h-7 rounded-pw bg-accent px-3 font-medium text-surface disabled:opacity-50"
            disabled={name.trim() === ''}
          >
            {t('history.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
