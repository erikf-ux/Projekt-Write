import { CircleCheck, CircleX, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { isMessageKey, useT, type MessageKey } from '@/i18n';
import { LibraryPanel } from '@/modules/library/LibraryPanel';
import { useLibrary } from '@/modules/library/libraryStore';
import { useUi } from '@/modules/settings/uiStore';
import type { LanguageSetting } from '@/types/generated/LanguageSetting';
import type { SystemCheckId } from '@/types/generated/SystemCheckId';
import { Logo } from './Logo';
import { useSystemStatus } from './systemStatusStore';

const checkLabels: Record<SystemCheckId, MessageKey> = {
  database: 'check.database',
  migrations: 'check.migrations',
  foreignKeys: 'check.foreignKeys',
  fullTextSearch: 'check.fullTextSearch',
};

const platformLabels: Record<string, MessageKey> = {
  windows: 'platform.windows',
  macos: 'platform.macos',
  linux: 'platform.linux',
};

export function StartScreen() {
  const t = useT();
  const status = useSystemStatus((state) => state.status);
  const run = useSystemStatus((state) => state.run);
  // The check examines the open library's database, so it runs again
  // whenever another library is opened (and once the first status is known).
  const library = useLibrary((state) => {
    const current = state.status;
    if (current === null) {
      return null;
    }
    return current.state === 'open' ? `open:${current.library.displayPath}` : current.state;
  });

  useEffect(() => {
    if (library !== null && library !== 'moving') {
      void run();
    }
  }, [run, library]);

  let summary: string;
  let summaryTone = 'text-muted';
  if (status.phase === 'running') {
    summary = t('start.checks.running');
  } else if (status.phase === 'error') {
    const key = status.error.messageKey;
    summary = t(isMessageKey(key) ? key : 'error.internal');
    summaryTone = 'text-danger';
  } else if (status.response.results.every((result) => result.passed)) {
    summary = t('start.checks.allPassed');
  } else {
    summary = t('start.checks.someFailed');
    summaryTone = 'text-danger';
  }

  const response = status.phase === 'done' ? status.response : undefined;

  return (
    <main
      aria-labelledby="app-title"
      className="flex h-full flex-col items-center overflow-y-auto bg-surface px-6 py-4 text-fg"
    >
      {/* Scrolls itself in a small window: the page does not (F-71). */}
      <div className="my-auto w-full max-w-[560px]">
        <header className="mb-5 flex items-center gap-4">
          <Logo className="size-12 shrink-0" />
          <div>
            <h1 id="app-title" className="text-[24px] leading-tight font-semibold">
              {t('app.name')}
            </h1>
            <p className="text-ui text-muted">{t('start.tagline')}</p>
          </div>
        </header>

        <LibraryPanel />
        <LanguageChoice />

        <section
          aria-labelledby="checks-title"
          className="rounded-pw bg-sidebar px-4 py-3"
          data-testid="system-check"
        >
          <h2 id="checks-title" className="text-ui mb-2 font-semibold tracking-wide text-muted uppercase">
            {t('start.checks.title')}
          </h2>

          <p
            role="status"
            aria-live="polite"
            className={`text-ui mb-3 ${summaryTone}`}
            data-testid="check-summary"
          >
            {summary}
          </p>

          {response && (
            <ul className="mb-4 flex flex-col gap-1">
              {response.results.map((result) => (
                <li
                  key={result.check}
                  className="text-ui flex items-center gap-2"
                  data-check={result.check}
                  data-passed={result.passed}
                >
                  {result.passed ? (
                    <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />
                  ) : (
                    <CircleX aria-hidden="true" className="size-4 shrink-0 text-danger" />
                  )}
                  <span className="flex-1">{t(checkLabels[result.check])}</span>
                  <span className={result.passed ? 'text-success' : 'text-danger'}>
                    {t(result.passed ? 'start.checks.passed' : 'start.checks.failed')}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            data-testid="check-retry"
            onClick={() => void run()}
            disabled={status.phase === 'running'}
            className="text-ui inline-flex h-7 items-center gap-2 rounded-pw bg-accent px-3 font-medium text-surface disabled:opacity-60"
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            {t('start.checks.retry')}
          </button>
        </section>

        {response && (
          <footer className="text-ui mt-4 flex flex-wrap gap-x-3 text-muted" data-testid="start-footer">
            <span>{t('start.footer.version', { version: response.appVersion })}</span>
            <span aria-hidden="true">·</span>
            <span>{t(platformLabels[response.platform] ?? 'platform.unknown')}</span>
            <span aria-hidden="true">·</span>
            <span>{t('start.footer.sqlite', { version: response.sqliteVersion })}</span>
            <span aria-hidden="true">·</span>
            <span>{t('start.footer.schema', { version: response.schemaVersion })}</span>
          </footer>
        )}
      </div>
    </main>
  );
}

/**
 * First start (section 11: "Bibliotheksort, Sprache …"): the language,
 * after the library. Applies at once and is saved in settings.json.
 */
/** D5: the autocorrect is off unless the user turns it on; the first start asks. */
function AutocorrectChoice() {
  const t = useT();
  const check = useUi((state) => state.state?.settings.languageCheck);
  const update = useUi((state) => state.update);
  if (check === undefined) {
    return null;
  }
  const choose = (autocorrect: boolean) =>
    void update({ languageCheck: { ...check, autocorrect, autocorrectAsked: true } });
  return (
    <div
      role="radiogroup"
      aria-labelledby="first-start-autocorrect"
      aria-describedby="first-start-autocorrect-text"
      className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1"
      data-testid="first-start-autocorrect"
    >
      <span id="first-start-autocorrect" className="text-ui font-medium">
        {t('start.autocorrect.title')}
      </span>
      {[false, true].map((value) => (
        <label key={String(value)} className="text-ui flex items-center gap-2">
          <input
            type="radio"
            name="first-start-autocorrect"
            checked={check.autocorrect === value}
            data-testid={`first-start-autocorrect-${value ? 'on' : 'off'}`}
            onChange={() => {
              choose(value);
            }}
          />
          {t(value ? 'start.autocorrect.on' : 'start.autocorrect.off')}
        </label>
      ))}
      {/* In sight, not in a tooltip: the keyboard reaches none. */}
      <p id="first-start-autocorrect-text" className="text-ui basis-full text-muted">
        {t('start.autocorrect.text')}
      </p>
    </div>
  );
}

function LanguageChoice() {
  const t = useT();
  const language = useUi((state) => state.state?.settings.language);
  const update = useUi((state) => state.update);
  if (language === undefined) {
    return null;
  }
  const options: { value: LanguageSetting; label: string }[] = [
    { value: 'system', label: t('settings.language.system') },
    { value: 'de', label: 'Deutsch' },
    { value: 'en', label: 'English' },
  ];
  return (
    <section
      aria-labelledby="first-start-language"
      className="mb-4 rounded-pw bg-sidebar px-4 py-3"
      data-testid="first-start-language"
    >
      <h2 id="first-start-language" className="text-ui mb-2 font-semibold tracking-wide text-muted uppercase">
        {t('settings.language')}
      </h2>
      <div
        role="radiogroup"
        aria-labelledby="first-start-language"
        className="flex flex-wrap gap-x-4 gap-y-1"
      >
        {options.map((option) => (
          <label key={option.value} className="text-ui flex items-center gap-2">
            <input
              type="radio"
              name="first-start-language"
              value={option.value}
              checked={language === option.value}
              data-testid={`first-start-language-${option.value}`}
              onChange={() => void update({ language: option.value })}
            />
            {option.label}
          </label>
        ))}
      </div>
      <AutocorrectChoice />
    </section>
  );
}
