/**
 * The side bar "KI-Assistent" (Phase 23, ADR 0045): the conversation, the
 * question with what goes along, and the state of the request. "Senden …"
 * opens the preview; nothing leaves the device before its "Senden".
 * Answers are plain text: they can be copied or pasted at the cursor of
 * the active document.
 */
import { ClipboardPaste, Copy, LoaderCircle, MessageSquarePlus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { writeClipboardText } from '@/components/clipboard';
import { errorText } from '@/components/errorText';
import { useT, type MessageKey } from '@/i18n';
import { activeDocument, useWorkspace } from '@/modules/documents/workspaceStore';
import { getTextSession } from '@/modules/editor/session';
import { useUi } from '@/modules/settings/uiStore';
import type { AiAttachment } from '@/types/generated/AiAttachment';
import {
  charCount,
  MAX_ATTACHMENT_CHARS,
  MAX_QUESTION_CHARS,
  modelFor,
  useAi,
  type AttachChoice,
  type AiTurn,
} from './aiStore';
import { PROVIDER_KEYS } from './AiPreviewDialog';
import { codeOfAnswer } from './answerCode';

export const AI_QUESTION_ID = 'pw-ai-question';

const SECONDARY =
  'text-ui inline-flex h-7 items-center gap-1.5 rounded-pw border border-muted px-2 text-fg disabled:opacity-60';
const PRIMARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw bg-accent px-3 font-medium text-surface disabled:opacity-60';

const ATTACH_CHOICES: { id: AttachChoice; key: MessageKey }[] = [
  { id: 'none', key: 'ai.panel.attach.none' },
  { id: 'selection', key: 'ai.panel.attach.selection' },
  { id: 'document', key: 'ai.panel.attach.document' },
];

/** A short message under the conversation (copied, inserted, why not). */
interface Note {
  key: MessageKey;
  tone: 'info' | 'error';
}

/** The writing surface of the active tab, if its text can be changed. */
function activeSession(editable: boolean) {
  const workspace = useWorkspace.getState();
  const document = activeDocument(workspace);
  if (!document || !workspace.active || (editable && document.readOnly)) {
    return undefined;
  }
  return getTextSession(workspace.active);
}

function Turn({ turn, onNote }: { turn: AiTurn; onNote: (note: Note) => void }) {
  const t = useT();
  const attachment = turn.question.attachment;
  const copy = async () => {
    const copied = await writeClipboardText(turn.answer);
    onNote(copied ? { key: 'ai.panel.copied', tone: 'info' } : { key: 'ai.panel.copyFailed', tone: 'error' });
  };
  const insert = () => {
    const session = activeSession(true);
    if (!session) {
      onNote({ key: 'ai.panel.noEditor', tone: 'error' });
      return;
    }
    session.insertText(session.kind === 'code' ? codeOfAnswer(turn.answer) : turn.answer);
    onNote({ key: 'ai.panel.inserted', tone: 'info' });
  };
  return (
    <article className="mb-4" data-testid="ai-turn">
      <p className="text-ui text-muted">
        {t('ai.panel.you')}
        {attachment
          ? ` · ${t(attachment.kind === 'selection' ? 'ai.panel.withSelection' : 'ai.panel.withDocument')}`
          : ''}
      </p>
      <p className="text-ui mb-2 whitespace-pre-wrap break-words text-fg" data-testid="ai-question-text">
        {turn.question.text}
      </p>
      <p className="text-ui text-muted">
        {t('ai.panel.answeredBy', { model: turn.model ?? t(PROVIDER_KEYS[turn.provider]) })}
      </p>
      <p className="text-ui whitespace-pre-wrap break-words text-fg" data-testid="ai-answer">
        {turn.answer}
      </p>
      {turn.truncated ? (
        <p className="text-ui mt-1 text-muted" data-testid="ai-truncated">
          {t('ai.panel.truncated')}
        </p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <button type="button" className={SECONDARY} data-testid="ai-copy" onClick={() => void copy()}>
          <Copy aria-hidden="true" className="size-3.5" />
          {t('ai.panel.copy')}
        </button>
        <button type="button" className={SECONDARY} data-testid="ai-insert" onClick={insert}>
          <ClipboardPaste aria-hidden="true" className="size-3.5" />
          {t('ai.panel.insert')}
        </button>
      </div>
    </article>
  );
}

export function AiPanel() {
  const t = useT();
  const settings = useAi((store) => store.settings);
  const keys = useAi((store) => store.keys);
  const conversation = useAi((store) => store.conversation);
  const draft = useAi((store) => store.draft);
  const attach = useAi((store) => store.attach);
  const pending = useAi((store) => store.pending);
  const running = useAi((store) => store.running);
  const error = useAi((store) => store.error);
  const cancelled = useAi((store) => store.cancelled);
  const focusRequest = useAi((store) => store.focusRequest);
  const openSettings = useUi((store) => store.openSettings);
  const [note, setNote] = useState<Note | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const attachName = useId();
  const tooLongId = useId();

  useEffect(() => {
    void useAi.getState().refreshKeys();
  }, []);
  useEffect(() => {
    field.current?.focus();
  }, [focusRequest]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [conversation.length, running, error]);

  useEffect(() => {
    if (running !== 'answer') {
      return;
    }
    // The button that opened the preview is switched off meanwhile, and
    // "Abbrechen" goes away with the request: the keyboard must not end up
    // nowhere with either of them.
    const keepFocus = () => {
      if (document.activeElement === document.body) {
        field.current?.focus();
      }
    };
    keepFocus();
    return keepFocus;
  }, [running]);

  if (settings?.enabled !== true) {
    return null;
  }
  const store = useAi.getState;
  const provider = settings.provider;
  const providerName = t(PROVIDER_KEYS[provider]);
  const model = modelFor(settings, provider);
  const busy = running !== null || pending !== null;
  // Said, not cut off: a pasted text would lose its end without a word.
  const excess = Math.max(0, charCount(draft) - MAX_QUESTION_CHARS);
  // Why a question cannot go out yet: shown with a way to the settings.
  const blocker: MessageKey | null =
    keys?.store === 'unavailable'
      ? 'settings.ai.store.unavailable'
      : keys?.store === 'failed'
        ? 'settings.ai.store.failed'
        : keys !== null && !keys.saved.includes(provider)
          ? 'error.aiKeyMissing'
          : model === null
            ? 'error.aiModelMissing'
            : null;

  const submit = async () => {
    setNote(null);
    if (draft.trim() === '' || excess > 0 || busy) {
      return;
    }
    let attachment: AiAttachment | null = null;
    if (attach !== 'none') {
      const session = activeSession(false);
      if (!session) {
        setNote({ key: 'ai.panel.noEditor', tone: 'error' });
        return;
      }
      const text = attach === 'selection' ? session.selectedText() : session.readableText();
      if (text === '') {
        setNote({
          key: attach === 'selection' ? 'ai.panel.noSelection' : 'ai.panel.emptyDocument',
          tone: 'error',
        });
        return;
      }
      if (charCount(text) > MAX_ATTACHMENT_CHARS) {
        setNote({ key: 'ai.panel.attachmentTooLong', tone: 'error' });
        return;
      }
      attachment = { kind: attach, text };
    }
    await store().prepare({ text: draft, attachment });
  };

  return (
    <section className="flex h-full min-h-0 flex-col" aria-labelledby="ai-title" data-testid="ai-panel">
      <header className="flex h-9 shrink-0 items-center justify-between px-3">
        <h2 id="ai-title" className="text-ui font-semibold tracking-wide text-muted uppercase">
          {t('ai.panel.title')}
        </h2>
        <button
          type="button"
          className="inline-flex size-7 items-center justify-center rounded-pw text-fg hover:bg-surface disabled:opacity-60"
          aria-label={t('ai.panel.new')}
          title={t('ai.panel.new')}
          data-testid="ai-new"
          disabled={conversation.length === 0 && error === null && !cancelled}
          onClick={() => {
            setNote(null);
            store().newConversation();
          }}
        >
          <MessageSquarePlus aria-hidden="true" className="size-4" />
        </button>
      </header>
      <p className="text-ui shrink-0 truncate px-3 pb-2 text-muted" data-testid="ai-target">
        {t('ai.panel.target', { provider: providerName, model: model ?? t('ai.panel.noModel') })}
      </p>
      {blocker !== null ? (
        <div
          className="text-ui mx-3 mb-2 shrink-0 rounded-pw border border-muted/60 p-2"
          data-testid="ai-blocker"
        >
          <p className="mb-1.5 text-fg">{t(blocker)}</p>
          <button
            type="button"
            className={SECONDARY}
            data-testid="ai-open-settings"
            onClick={() => {
              openSettings('ai');
            }}
          >
            {t('ai.panel.openSettings')}
          </button>
        </div>
      ) : null}
      <div
        role="log"
        aria-label={t('ai.panel.conversation')}
        className="min-h-0 flex-1 overflow-y-auto px-3"
        data-testid="ai-conversation"
      >
        {conversation.length === 0 && running === null ? (
          <p className="text-ui text-muted" data-testid="ai-empty">
            {t('ai.panel.empty', { provider: providerName })}
          </p>
        ) : null}
        {conversation.map((turn, index) => (
          <Turn key={index} turn={turn} onNote={setNote} />
        ))}
        {running === 'answer' ? (
          <div
            className="text-ui mb-3 flex flex-wrap items-center gap-2 text-muted"
            role="status"
            data-testid="ai-running"
          >
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            <span>{t('ai.panel.waiting', { provider: providerName })}</span>
            <button
              type="button"
              className={SECONDARY}
              data-testid="ai-cancel"
              onClick={() => void store().cancel()}
            >
              {t('ai.panel.cancel')}
            </button>
          </div>
        ) : null}
        {cancelled ? (
          <p className="text-ui mb-3 text-muted" role="status" data-testid="ai-cancelled">
            {t('error.aiCancelled')}
          </p>
        ) : null}
        {error ? (
          <p className="text-ui mb-3 text-danger" role="alert" data-testid="ai-error">
            {errorText(t, error)}
          </p>
        ) : null}
        <div ref={end} />
      </div>
      <div className="shrink-0 border-t border-muted/40 px-3 py-2">
        <label htmlFor={AI_QUESTION_ID} className="text-ui mb-1 block text-muted">
          {t('ai.panel.question')}
        </label>
        <textarea
          ref={field}
          id={AI_QUESTION_ID}
          rows={4}
          className="text-ui w-full resize-y rounded-pw border border-muted bg-surface px-2 py-1 text-fg"
          data-testid="ai-question"
          value={draft}
          readOnly={running === 'answer'}
          aria-invalid={excess > 0}
          aria-describedby={excess > 0 ? tooLongId : undefined}
          onChange={(event) => {
            store().setDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        {excess > 0 ? (
          <p
            id={tooLongId}
            className="text-ui mt-1 text-danger"
            role="status"
            data-testid="ai-question-too-long"
          >
            {t('ai.panel.questionTooLong', { count: excess })}
          </p>
        ) : null}
        <fieldset className="text-ui mt-1 flex flex-wrap gap-x-3 gap-y-1">
          <legend className="mb-0.5 text-muted">{t('ai.panel.attach')}</legend>
          {ATTACH_CHOICES.map((choice) => (
            <label key={choice.id} className="inline-flex items-center gap-1.5 text-fg">
              <input
                type="radio"
                name={attachName}
                value={choice.id}
                data-attach={choice.id}
                checked={attach === choice.id}
                onChange={() => {
                  store().setAttach(choice.id);
                }}
              />
              {t(choice.key)}
            </label>
          ))}
        </fieldset>
        {note ? (
          <p
            className={`text-ui mt-1 ${note.tone === 'error' ? 'text-danger' : 'text-muted'}`}
            role={note.tone === 'error' ? 'alert' : 'status'}
            data-testid="ai-note"
          >
            {t(note.key)}
          </p>
        ) : null}
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            className={PRIMARY}
            data-testid="ai-send"
            disabled={draft.trim() === '' || excess > 0 || busy}
            onClick={() => void submit()}
          >
            {t('ai.panel.send')}
          </button>
        </div>
      </div>
    </section>
  );
}
