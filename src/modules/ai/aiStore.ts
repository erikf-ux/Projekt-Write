/**
 * The AI assistant in the frontend (Phase 23, ADR 0045): its settings, which
 * keys the key store holds (never the keys), the conversation – in memory
 * only – and the request that waits for the consent.
 *
 * Rust builds every request and returns a preview; only "Senden" in the
 * preview sends it (`ai_send` with the token of the preview). Nothing here
 * talks to a provider.
 */
import { create } from 'zustand';
import { call } from '@/services/ipc';
import { useUi } from '@/modules/settings/uiStore';
import type { AiKeyStatus } from '@/types/generated/AiKeyStatus';
import type { AiPreview } from '@/types/generated/AiPreview';
import type { AiProvider } from '@/types/generated/AiProvider';
import type { AiQuestion } from '@/types/generated/AiQuestion';
import type { AiSettings } from '@/types/generated/AiSettings';
import type { CommandError } from '@/types/generated/CommandError';

export const AI_PROVIDERS: readonly AiProvider[] = ['claude', 'openai', 'gemini'];

/** The preset model of a provider (decision 9): only Claude has one. */
export const PRESET_MODELS: Record<AiProvider, string | null> = {
  claude: 'claude-opus-5-6',
  openai: null,
  gemini: null,
};

/** Limits of decision 12, as Rust checks them. */
export const MAX_QUESTION_CHARS = 20_000;
export const MAX_ATTACHMENT_CHARS = 200_000;
export const MAX_KEY_CHARS = 512;
export const MAX_MODEL_CHARS = 128;

/** Whether `key` can be a key: printable ASCII without spaces. */
export function isKey(key: string): boolean {
  return key.length > 0 && key.length <= MAX_KEY_CHARS && /^[\x21-\x7e]+$/.test(key);
}

/** Whether `model` is a name the requests of `provider` can carry. */
export function isModelName(provider: AiProvider, model: string): boolean {
  const pattern = provider === 'openai' ? /^[A-Za-z0-9][A-Za-z0-9._:-]*$/ : /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  return model.length <= MAX_MODEL_CHARS && pattern.test(model);
}

/** The model questions to `provider` go to, or null if none is chosen. */
export function modelFor(settings: AiSettings, provider: AiProvider): string | null {
  return settings.models[provider] ?? PRESET_MODELS[provider];
}

/** Length the way Rust counts it (Unicode scalar values). */
export function charCount(text: string): number {
  return text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
}

/** What goes along with the next question. */
export type AttachChoice = 'none' | 'selection' | 'document';

/** A question of the conversation with its answer. */
export interface AiTurn {
  question: AiQuestion;
  answer: string;
  provider: AiProvider;
  /** The model that answered, if the provider named it. */
  model: string | null;
  truncated: boolean;
}

/** A previewed request waiting for "Senden". */
export type AiPending =
  { purpose: 'answer'; preview: AiPreview; question: AiQuestion } | { purpose: 'models'; preview: AiPreview };

interface AiStore {
  settings: AiSettings | null;
  keys: AiKeyStatus | null;
  conversation: AiTurn[];
  /** The question being written; it survives switching the side bar. */
  draft: string;
  attach: AttachChoice;
  pending: AiPending | null;
  /** What is on its way. */
  running: AiPending['purpose'] | null;
  /** The last failure of a question (side bar). */
  error: CommandError | null;
  /** The last request was cancelled. */
  cancelled: boolean;
  /** The last failure in the settings (keys, model list). */
  settingsError: CommandError | null;
  /** Model lists loaded from the providers. */
  models: Partial<Record<AiProvider, string[]>>;
  /** Asks the side bar to focus the question field. */
  focusRequest: number;
  load: () => Promise<void>;
  /** Saves the settings; switching off ends the conversation. */
  saveSettings: (next: AiSettings) => Promise<boolean>;
  refreshKeys: () => Promise<void>;
  saveKey: (provider: AiProvider, key: string) => Promise<boolean>;
  removeKey: (provider: AiProvider) => Promise<boolean>;
  setDraft: (draft: string) => void;
  setAttach: (attach: AttachChoice) => void;
  /** Builds the request for a question; the preview opens. */
  prepare: (question: AiQuestion) => Promise<boolean>;
  /** Builds the request for the model list of a provider. */
  prepareModels: (provider: AiProvider) => Promise<boolean>;
  /** Closes the preview without sending. */
  discard: () => void;
  /** "Senden" in the preview: the consent. */
  send: () => Promise<void>;
  cancel: () => Promise<void>;
  newConversation: () => void;
  requestFocus: () => void;
}

/** Changes whenever the conversation ends: late answers are dropped. */
let epoch = 0;

export const useAi = create<AiStore>((set, get) => ({
  settings: null,
  keys: null,
  conversation: [],
  draft: '',
  attach: 'none',
  pending: null,
  running: null,
  error: null,
  cancelled: false,
  settingsError: null,
  models: {},
  focusRequest: 0,

  load: async () => {
    const result = await call('ai_settings_get', {});
    if (result.ok) {
      set({ settings: result.value });
    }
  },

  saveSettings: async (next) => {
    const result = await call('ai_settings_set', { settings: next });
    if (!result.ok) {
      set({ settingsError: result.error });
      return false;
    }
    const wasEnabled = get().settings?.enabled === true;
    set({ settings: result.value, settingsError: null });
    if (!result.value.enabled && wasEnabled) {
      // Rust has stopped a running request and dropped the previews.
      epoch += 1;
      set({
        keys: null,
        conversation: [],
        pending: null,
        running: null,
        error: null,
        cancelled: false,
        models: {},
      });
      if (useUi.getState().sideView === 'ai') {
        useUi.getState().setSideView('explorer');
      }
    } else if (result.value.enabled && !wasEnabled) {
      await get().refreshKeys();
    }
    return true;
  },

  refreshKeys: async () => {
    if (get().settings?.enabled !== true) {
      return;
    }
    const result = await call('ai_key_status', {});
    if (result.ok) {
      set({ keys: result.value });
    } else {
      set({ settingsError: result.error });
    }
  },

  saveKey: async (provider, key) => {
    const result = await call('ai_key_set', { provider, key });
    if (result.ok) {
      set({ keys: result.value, settingsError: null });
      return true;
    }
    set({ settingsError: result.error });
    return false;
  },

  removeKey: async (provider) => {
    const result = await call('ai_key_delete', { provider });
    if (result.ok) {
      set({ keys: result.value, settingsError: null });
      return true;
    }
    set({ settingsError: result.error });
    return false;
  },

  setDraft: (draft) => {
    set({ draft });
  },
  setAttach: (attach) => {
    set({ attach });
  },

  prepare: async (question) => {
    if (get().pending !== null || get().running !== null) {
      return false;
    }
    const history = get().conversation.map((turn) => ({ question: turn.question, answer: turn.answer }));
    const started = epoch;
    const result = await call('ai_prepare', { history, question });
    if (started !== epoch) {
      // The conversation ended meanwhile: its preview must not open.
      if (result.ok) {
        void call('ai_discard', { token: result.value.token });
      }
      return false;
    }
    if (!result.ok) {
      set({ error: result.error, cancelled: false });
      return false;
    }
    set({ pending: { purpose: 'answer', preview: result.value, question }, error: null, cancelled: false });
    return true;
  },

  prepareModels: async (provider) => {
    if (get().pending !== null || get().running !== null) {
      return false;
    }
    const result = await call('ai_prepare_models', { provider });
    if (!result.ok) {
      set({ settingsError: result.error });
      return false;
    }
    set({ pending: { purpose: 'models', preview: result.value }, settingsError: null });
    return true;
  },

  discard: () => {
    const pending = get().pending;
    if (pending) {
      set({ pending: null });
      void call('ai_discard', { token: pending.preview.token });
    }
  },

  send: async () => {
    const pending = get().pending;
    if (!pending || get().running !== null) {
      return;
    }
    const started = epoch;
    set({ pending: null, running: pending.purpose, cancelled: false });
    if (pending.purpose === 'answer') {
      set({ error: null });
    } else {
      set({ settingsError: null });
    }
    const result = await call('ai_send', { token: pending.preview.token });
    if (started !== epoch) {
      return;
    }
    set({ running: null });
    if (!result.ok) {
      if (result.error.code === 'AI_CANCELLED') {
        set({ cancelled: true });
      } else if (pending.purpose === 'answer') {
        set({ error: result.error });
      } else {
        set({ settingsError: result.error });
      }
      return;
    }
    const value = result.value;
    if (value.kind === 'answer' && pending.purpose === 'answer') {
      set({
        conversation: [
          ...get().conversation,
          {
            question: pending.question,
            answer: value.text,
            provider: pending.preview.provider,
            model: value.model ?? pending.preview.model,
            truncated: value.truncated,
          },
        ],
        draft: '',
        attach: 'none',
      });
    } else if (value.kind === 'models') {
      set({ models: { ...get().models, [value.provider]: value.models } });
    }
  },

  cancel: async () => {
    if (get().running !== null) {
      await call('ai_cancel', {});
    }
  },

  newConversation: () => {
    const { running, pending } = get();
    if (running !== 'models') {
      // A late preview or answer belongs to the old conversation.
      epoch += 1;
    }
    if (running === 'answer') {
      void call('ai_cancel', {});
    }
    if (pending?.purpose === 'answer') {
      void call('ai_discard', { token: pending.preview.token });
    }
    set({
      conversation: [],
      error: null,
      cancelled: false,
      running: running === 'answer' ? null : running,
      pending: pending?.purpose === 'answer' ? null : pending,
    });
  },

  requestFocus: () => {
    set({ focusRequest: get().focusRequest + 1 });
  },
}));

/** Whether the cloud AI is allowed (decision 1). */
export function aiEnabled(): boolean {
  return useAi.getState().settings?.enabled === true;
}
