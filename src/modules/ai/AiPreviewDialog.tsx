/**
 * "Anfrage prüfen" (ADR 0045, decision 4): what a request sends, before it
 * is sent. Provider, address and model, every message, and a technical view
 * with the headers (key masked) and the body exactly as sent. Only "Senden"
 * sends it; closing the dialog drops it.
 */
import { useT, type MessageKey } from '@/i18n';
import { Dialog } from '@/components/Dialog';
import type { AiProvider } from '@/types/generated/AiProvider';
import { useAi } from './aiStore';

const SECONDARY = 'text-ui inline-flex h-7 items-center gap-2 rounded-pw border border-muted px-3 text-fg';
const PRIMARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw bg-accent px-3 font-medium text-surface';
const HEADING = 'text-ui mt-3 mb-1 font-semibold tracking-wide text-muted uppercase';
const CODE_BLOCK =
  'max-h-56 overflow-auto rounded-pw border border-muted/60 bg-sidebar p-2 font-mono text-xs whitespace-pre-wrap break-all text-fg';

export const PROVIDER_KEYS: Record<AiProvider, MessageKey> = {
  claude: 'ai.provider.claude',
  openai: 'ai.provider.openai',
  gemini: 'ai.provider.gemini',
};

export function AiPreviewDialog() {
  const t = useT();
  const pending = useAi((store) => store.pending);
  const discard = useAi((store) => store.discard);
  const send = useAi((store) => store.send);
  if (!pending) {
    return null;
  }
  const { preview } = pending;
  const bytes = new TextEncoder().encode(preview.body).length;
  return (
    <Dialog title={t('ai.preview.title')} onClose={discard} testId="ai-preview">
      <p className="text-ui mb-3 text-muted">{t('ai.preview.intro')}</p>
      <dl className="text-ui grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted">{t('ai.preview.provider')}</dt>
        <dd data-testid="ai-preview-provider">{t(PROVIDER_KEYS[preview.provider])}</dd>
        <dt className="text-muted">{t('ai.preview.url')}</dt>
        <dd className="font-mono break-all" data-testid="ai-preview-url">
          {preview.method} {preview.url}
        </dd>
        {preview.model !== null ? (
          <>
            <dt className="text-muted">{t('ai.preview.model')}</dt>
            <dd data-testid="ai-preview-model">{preview.model}</dd>
          </>
        ) : null}
      </dl>
      {preview.fallbacks ? (
        <p className="text-ui mt-2 text-muted" data-testid="ai-preview-fallbacks">
          {t('ai.preview.fallbacks')}
        </p>
      ) : null}
      {preview.kind === 'models' ? (
        <p className="text-ui mt-3" data-testid="ai-preview-models-only">
          {t('ai.preview.modelsOnly')}
        </p>
      ) : (
        <>
          <h3 className={HEADING}>{t('ai.preview.messages', { count: preview.messages.length })}</h3>
          <ol
            className="text-ui max-h-72 overflow-y-auto rounded-pw border border-muted/60"
            data-testid="ai-preview-messages"
          >
            {preview.messages.map((message, index) => (
              <li
                key={index}
                className="border-b border-muted/40 px-2 py-1.5 last:border-b-0"
                data-role={message.role}
              >
                <div className="text-muted">
                  {message.role === 'user' ? t('ai.panel.you') : t('ai.panel.assistant')}
                </div>
                {message.parts.map((part, partIndex) => (
                  <p key={partIndex} className="whitespace-pre-wrap break-words text-fg">
                    {part}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        </>
      )}
      <details className="mt-3" data-testid="ai-preview-technical">
        <summary className="text-ui cursor-pointer text-fg">{t('ai.preview.technical')}</summary>
        <h4 className={HEADING}>{t('ai.preview.headers')}</h4>
        <pre className={CODE_BLOCK} data-testid="ai-preview-headers">
          {preview.headers.map((header) => `${header.name}: ${header.value}`).join('\n')}
        </pre>
        <p className="text-ui mt-1 text-muted">{t('ai.preview.keyMasked')}</p>
        {preview.body !== '' ? (
          <>
            <h4 className={HEADING}>{t('ai.preview.body', { bytes })}</h4>
            <pre className={CODE_BLOCK} data-testid="ai-preview-body">
              {preview.body}
            </pre>
          </>
        ) : null}
      </details>
      <p className="text-ui mt-3 text-muted">
        {t('ai.preview.expires', { minutes: Math.round(preview.expiresInSeconds / 60) })}
      </p>
      <div className="mt-4 flex justify-end gap-2">
        {/* The consent is a click; the focus starts on "Abbrechen". */}
        <button
          type="button"
          className={SECONDARY}
          data-autofocus
          data-testid="ai-preview-cancel"
          onClick={discard}
        >
          {t('ai.preview.cancel')}
        </button>
        <button type="button" className={PRIMARY} data-testid="ai-preview-send" onClick={() => void send()}>
          {t('ai.preview.send')}
        </button>
      </div>
    </Dialog>
  );
}
