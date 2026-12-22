/**
 * Settings › KI-Assistent (Phase 23, ADR 0045): the switch "Cloud-KI
 * erlauben" with what goes where, who pays and whose terms apply; then the
 * provider, its key (into the key store of the system, never shown again)
 * and its model, typed in or chosen from the list the provider sends.
 */
import { useEffect, useId, useState } from 'react';
import { errorText } from '@/components/errorText';
import { useT } from '@/i18n';
import type { AiProvider } from '@/types/generated/AiProvider';
import type { AiSettings as Settings } from '@/types/generated/AiSettings';
import { AI_PROVIDERS, isKey, isModelName, modelFor, PRESET_MODELS, useAi } from './aiStore';
import { PROVIDER_KEYS } from './AiPreviewDialog';

const SECONDARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw border border-muted px-3 text-fg disabled:opacity-60';
const INPUT = 'text-ui h-7 min-w-0 rounded-pw border border-muted bg-surface px-2 text-fg';
const FIELDSET = 'mb-5 border-0 p-0';
const LEGEND = 'text-ui mb-2 font-semibold tracking-wide text-muted uppercase';

function KeyField({ provider }: { provider: AiProvider }) {
  const t = useT();
  const keys = useAi((store) => store.keys);
  const [key, setKey] = useState('');
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const providerName = t(PROVIDER_KEYS[provider]);
  const saved = keys?.saved.includes(provider) === true;

  const save = async () => {
    if (!isKey(key)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (await useAi.getState().saveKey(provider, key)) {
      setKey('');
    }
  };

  const status =
    keys === null
      ? t('settings.ai.key.checking')
      : keys.store === 'unavailable'
        ? t('settings.ai.store.unavailable')
        : keys.store === 'failed'
          ? t('settings.ai.store.failed')
          : saved
            ? t('settings.ai.key.saved', { provider: providerName })
            : t('settings.ai.key.none', { provider: providerName });

  return (
    <fieldset className={FIELDSET} data-testid="ai-key-field">
      <legend className={LEGEND}>{t('settings.ai.key')}</legend>
      <p className="text-ui mb-2 text-fg" role="status" data-testid="ai-key-status" data-saved={saved}>
        {status}
      </p>
      {keys?.store === 'available' ? (
        <>
          <label htmlFor={id} className="text-ui mb-1 block text-muted">
            {t('settings.ai.key.label', { provider: providerName })}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={id}
              type="password"
              autoComplete="off"
              spellCheck={false}
              className={`${INPUT} w-72`}
              data-testid="ai-key"
              aria-invalid={invalid}
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setInvalid(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void save();
                }
              }}
            />
            <button
              type="button"
              className={SECONDARY}
              data-testid="ai-key-save"
              disabled={key === ''}
              onClick={() => void save()}
            >
              {t('settings.ai.key.save')}
            </button>
            {saved ? (
              <button
                type="button"
                className={SECONDARY}
                data-testid="ai-key-remove"
                onClick={() => void useAi.getState().removeKey(provider)}
              >
                {t('settings.ai.key.remove')}
              </button>
            ) : null}
          </div>
          {invalid ? (
            <p className="text-ui mt-1 text-danger" role="alert" data-testid="ai-key-invalid">
              {t('settings.ai.key.invalid')}
            </p>
          ) : null}
          <p className="text-ui mt-1 text-muted">{t('settings.ai.key.hint')}</p>
        </>
      ) : null}
    </fieldset>
  );
}

function ModelField({ settings, provider }: { settings: Settings; provider: AiProvider }) {
  const t = useT();
  const keys = useAi((store) => store.keys);
  const models = useAi((store) => store.models[provider]);
  const running = useAi((store) => store.running);
  const pending = useAi((store) => store.pending);
  const [draft, setDraft] = useState(settings.models[provider] ?? '');
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const listId = useId();
  const providerName = t(PROVIDER_KEYS[provider]);
  const preset = PRESET_MODELS[provider];
  const current = modelFor(settings, provider);
  const saved = keys?.saved.includes(provider) === true;

  const save = async (value: string) => {
    const model = value.trim();
    if (model !== '' && !isModelName(provider, model)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setDraft(model);
    await useAi.getState().saveSettings({
      ...settings,
      models: { ...settings.models, [provider]: model === '' ? null : model },
    });
  };

  return (
    <fieldset className={FIELDSET} data-testid="ai-model-field">
      <legend className={LEGEND}>{t('settings.ai.model')}</legend>
      <label htmlFor={id} className="text-ui mb-1 block text-muted">
        {t('settings.ai.model.label', { provider: providerName })}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="text"
          spellCheck={false}
          autoComplete="off"
          className={`${INPUT} w-72`}
          data-testid="ai-model"
          aria-invalid={invalid}
          placeholder={preset ?? ''}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void save(draft);
            }
          }}
        />
        <button
          type="button"
          className={SECONDARY}
          data-testid="ai-model-save"
          onClick={() => void save(draft)}
        >
          {t('settings.ai.model.save')}
        </button>
        <button
          type="button"
          className={SECONDARY}
          data-testid="ai-models-load"
          disabled={!saved || running !== null || pending !== null}
          onClick={() => void useAi.getState().prepareModels(provider)}
        >
          {t('settings.ai.model.load')}
        </button>
      </div>
      {invalid ? (
        <p className="text-ui mt-1 text-danger" role="alert" data-testid="ai-model-invalid">
          {t('settings.ai.model.invalid')}
        </p>
      ) : null}
      <p className="text-ui mt-1 text-muted">
        {preset !== null
          ? t('settings.ai.model.preset', { model: preset })
          : t('settings.ai.model.none', { provider: providerName })}
      </p>
      <p className="text-ui mt-1 text-fg" role="status" data-testid="ai-model-current">
        {current !== null ? t('settings.ai.model.current', { model: current }) : ''}
      </p>
      {running === 'models' ? (
        <p className="text-ui mt-1 text-muted" role="status" data-testid="ai-models-running">
          {t('ai.panel.waiting', { provider: providerName })}
        </p>
      ) : null}
      {models ? (
        <div className="mt-2">
          <p id={listId} className="text-ui mb-1 text-muted" role="status" data-testid="ai-models-loaded">
            {t('settings.ai.model.loaded', { count: models.length, provider: providerName })}
          </p>
          {models.length > 0 ? (
            <select
              size={Math.min(Math.max(models.length, 3), 8)}
              aria-labelledby={listId}
              className="text-ui w-72 rounded-pw border border-muted bg-surface p-1 text-fg"
              data-testid="ai-model-list"
              value={current !== null && models.includes(current) ? current : ''}
              onChange={(event) => void save(event.target.value)}
            >
              {models.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

export function AiSettingsSection() {
  const t = useT();
  const settings = useAi((store) => store.settings);
  const error = useAi((store) => store.settingsError);
  const providerName = useId();
  const enabled = settings?.enabled === true;

  useEffect(() => {
    if (enabled) {
      void useAi.getState().refreshKeys();
    }
  }, [enabled]);

  if (!settings) {
    return null;
  }
  const save = (change: Partial<Settings>) => useAi.getState().saveSettings({ ...settings, ...change });

  return (
    <div data-testid="settings-ai">
      <label className="text-ui mb-2 inline-flex items-center gap-2 font-semibold text-fg">
        <input
          type="checkbox"
          role="switch"
          data-testid="ai-enabled"
          checked={enabled}
          onChange={(event) => void save({ enabled: event.target.checked })}
        />
        {t('settings.ai.allow')}
      </label>
      <p className="text-ui mb-2 text-fg">{t('settings.ai.intro')}</p>
      <ul className="text-ui mb-5 list-disc space-y-1 pl-5 text-muted" data-testid="ai-terms">
        <li>{t('settings.ai.what')}</li>
        <li>{t('settings.ai.costs')}</li>
        <li>{t('settings.ai.terms')}</li>
        <li>{t('settings.ai.memory')}</li>
      </ul>
      {enabled ? (
        <>
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>{t('settings.ai.provider')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {AI_PROVIDERS.map((provider) => (
                <label key={provider} className="text-ui inline-flex items-center gap-1.5 text-fg">
                  <input
                    type="radio"
                    name={providerName}
                    value={provider}
                    data-provider={provider}
                    checked={settings.provider === provider}
                    onChange={() => void save({ provider })}
                  />
                  {t(PROVIDER_KEYS[provider])}
                </label>
              ))}
            </div>
          </fieldset>
          <KeyField key={`key-${settings.provider}`} provider={settings.provider} />
          <ModelField key={`model-${settings.provider}`} settings={settings} provider={settings.provider} />
        </>
      ) : null}
      {error ? (
        <p className="text-ui text-danger" role="alert" data-testid="ai-settings-error">
          {errorText(t, error)}
        </p>
      ) : null}
    </div>
  );
}
