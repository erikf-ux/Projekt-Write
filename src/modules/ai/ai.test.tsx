import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { translate, useLocale } from '@/i18n';
import { useWorkspace, type OpenDocument } from '@/modules/documents/workspaceStore';
import { openCodeSession } from '@/modules/editor/code/codeSession';
import { closeAllSessions, openSession } from '@/modules/editor/session';
import { useUi } from '@/modules/settings/uiStore';
import type { AiKeyStatus } from '@/types/generated/AiKeyStatus';
import type { AiPreview } from '@/types/generated/AiPreview';
import type { AiSettings } from '@/types/generated/AiSettings';
import type { CommandError } from '@/types/generated/CommandError';
import { AiPanel } from './AiPanel';
import { AiPreviewDialog } from './AiPreviewDialog';
import { AiSettingsSection } from './AiSettings';
import { charCount, isKey, isModelName, modelFor, useAi } from './aiStore';

const TOKEN = '0123456789abcdef0123456789abcdef';
const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('de', key, params);

const off: AiSettings = {
  enabled: false,
  provider: 'claude',
  models: { claude: null, openai: null, gemini: null },
};
const on: AiSettings = { ...off, enabled: true };
const noKeys: AiKeyStatus = { store: 'available', saved: [] };
const claudeKey: AiKeyStatus = { store: 'available', saved: ['claude'] };

function preview(overrides: Partial<AiPreview> = {}): AiPreview {
  return {
    token: TOKEN,
    provider: 'claude',
    kind: 'answer',
    method: 'POST',
    url: 'https://api.anthropic.com/v1/messages',
    model: 'claude-opus-5-6',
    fallbacks: true,
    messages: [{ role: 'user', parts: ['Was ist ein Haiku?'] }],
    headers: [
      { name: 'host', value: 'api.anthropic.com' },
      { name: 'x-api-key', value: '••••••••' },
    ],
    body: '{\n  "model": "claude-opus-5-6"\n}',
    expiresInSeconds: 600,
    ...overrides,
  };
}

const error = (code: string, messageKey: string, details?: Record<string, string>): CommandError =>
  ({ code, messageKey, ...(details ? { details } : {}) }) as CommandError;

type Handler = (request: unknown) => unknown;

/** Routes commands to handlers and records every request. */
function mockCommands(handlers: Record<string, Handler>) {
  const calls: { command: string; request: unknown }[] = [];
  mockIPC((command, args) => {
    const request = (args as Record<string, unknown>)['request'];
    calls.push({ command, request });
    const handler = handlers[command];
    if (!handler) {
      throw new Error(`unexpected command ${command}`);
    }
    return handler(request);
  });
  return calls;
}

const requests = (calls: { command: string; request: unknown }[], command: string) =>
  calls.filter((call) => call.command === command).map((call) => call.request);

beforeEach(() => {
  useLocale.getState().setLocale('de');
  useAi.setState({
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
  });
});
afterEach(() => {
  clearMocks();
});

describe('the checks of the AI assistant', () => {
  it('accepts keys and model names as Rust does', () => {
    expect(isKey('sk-ant-api03-abc_DEF')).toBe(true);
    expect(isKey('')).toBe(false);
    expect(isKey('two words')).toBe(false);
    expect(isKey('zeile\n')).toBe(false);
    expect(isKey('ä')).toBe(false);
    expect(isKey('k'.repeat(513))).toBe(false);
    expect(isModelName('openai', 'ft:gpt-x:org')).toBe(true);
    expect(isModelName('gemini', 'ft:gpt-x:org')).toBe(false);
    expect(isModelName('claude', '-opus')).toBe(false);
    expect(isModelName('claude', 'a'.repeat(129))).toBe(false);
    expect(modelFor(on, 'claude')).toBe('claude-opus-5-6');
    expect(modelFor(on, 'openai')).toBeNull();
    expect(modelFor({ ...on, models: { ...on.models, openai: 'gpt-x' } }, 'openai')).toBe('gpt-x');
    expect(charCount('a😀b')).toBe(3);
  });
});

describe('Settings › KI-Assistent', () => {
  it('is off by default and says what goes where before it is switched on', async () => {
    useAi.setState({ settings: off });
    const calls = mockCommands({
      ai_settings_set: (request) => (request as { settings: AiSettings }).settings,
      ai_key_status: () => noKeys,
    });
    render(<AiSettingsSection />);
    expect(screen.getByTestId('ai-enabled')).not.toBeChecked();
    expect(screen.getByText(t('settings.ai.costs'))).toBeInTheDocument();
    expect(screen.getByText(t('settings.ai.terms'))).toBeInTheDocument();
    expect(screen.queryByTestId('ai-key-field')).not.toBeInTheDocument();
    expect(requests(calls, 'ai_key_status')).toHaveLength(0);

    fireEvent.click(screen.getByTestId('ai-enabled'));
    expect(
      await screen.findByText(t('settings.ai.key.none', { provider: 'Claude (Anthropic)' })),
    ).toBeInTheDocument();
    expect(requests(calls, 'ai_settings_set')).toEqual([{ settings: on }]);
    expect(screen.getByTestId('ai-model-current')).toHaveTextContent('claude-opus-5-6');
  });

  it('puts the key into the key store and never shows it again', async () => {
    useAi.setState({ settings: on });
    let keys = noKeys;
    const calls = mockCommands({
      ai_key_status: () => keys,
      ai_key_set: () => {
        keys = claudeKey;
        return keys;
      },
      ai_key_delete: () => {
        keys = noKeys;
        return keys;
      },
    });
    render(<AiSettingsSection />);
    const field = await screen.findByTestId('ai-key');
    expect(field).toHaveAttribute('type', 'password');
    fireEvent.change(field, { target: { value: 'not a key' } });
    fireEvent.click(screen.getByTestId('ai-key-save'));
    expect(screen.getByTestId('ai-key-invalid')).toHaveTextContent(t('settings.ai.key.invalid'));
    expect(requests(calls, 'ai_key_set')).toHaveLength(0);

    fireEvent.change(field, { target: { value: 'sk-test-1' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByTestId('ai-key-status')).toHaveAttribute('data-saved', 'true');
    });
    expect(requests(calls, 'ai_key_set')).toEqual([{ provider: 'claude', key: 'sk-test-1' }]);
    expect(screen.getByTestId('ai-key')).toHaveValue('');
    expect(screen.queryByDisplayValue('sk-test-1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-key-remove'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-key-status')).toHaveAttribute('data-saved', 'false');
    });
    expect(requests(calls, 'ai_key_delete')).toEqual([{ provider: 'claude' }]);
  });

  it('offers no key field without a key store of the system', async () => {
    useAi.setState({ settings: on });
    mockCommands({ ai_key_status: () => ({ store: 'unavailable', saved: [] }) });
    render(<AiSettingsSection />);
    expect(await screen.findByText(t('settings.ai.store.unavailable'))).toBeInTheDocument();
    expect(screen.queryByTestId('ai-key')).not.toBeInTheDocument();
  });

  it('chooses the provider and its model, typed or from the list of the provider', async () => {
    useAi.setState({ settings: { ...on, provider: 'openai' } });
    const calls = mockCommands({
      ai_key_status: () => ({ store: 'available', saved: ['openai'] }),
      ai_settings_set: (request) => (request as { settings: AiSettings }).settings,
      ai_prepare_models: () =>
        preview({
          provider: 'openai',
          kind: 'models',
          method: 'GET',
          url: 'https://api.openai.com/v1/models',
          model: null,
          fallbacks: false,
          messages: [],
          body: '',
        }),
      ai_send: () => ({ kind: 'models', provider: 'openai', models: ['gpt-a', 'gpt-b'] }),
    });
    render(
      <>
        <AiSettingsSection />
        <AiPreviewDialog />
      </>,
    );
    expect(
      await screen.findByText(t('settings.ai.model.none', { provider: 'ChatGPT (OpenAI)' })),
    ).toBeInTheDocument();
    const model = screen.getByTestId('ai-model');
    fireEvent.change(model, { target: { value: 'bad name' } });
    fireEvent.click(screen.getByTestId('ai-model-save'));
    expect(screen.getByTestId('ai-model-invalid')).toBeInTheDocument();
    fireEvent.change(model, { target: { value: 'gpt-x' } });
    fireEvent.click(screen.getByTestId('ai-model-save'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-model-current')).toHaveTextContent('gpt-x');
    });

    // The model list: previewed first, it sends only the key.
    fireEvent.click(screen.getByTestId('ai-models-load'));
    const dialog = await screen.findByTestId('ai-preview');
    expect(within(dialog).getByTestId('ai-preview-models-only')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('ai-preview-body')).not.toBeInTheDocument();
    expect(requests(calls, 'ai_send')).toHaveLength(0);
    fireEvent.click(within(dialog).getByTestId('ai-preview-send'));
    const list = await screen.findByTestId('ai-model-list');
    expect(requests(calls, 'ai_send')).toEqual([{ token: TOKEN }]);
    fireEvent.change(list, { target: { value: 'gpt-b' } });
    await waitFor(() => {
      expect(screen.getByTestId('ai-model-current')).toHaveTextContent('gpt-b');
    });

    fireEvent.click(screen.getByRole('radio', { name: 'Gemini (Google)' }));
    await waitFor(() => {
      expect(useAi.getState().settings?.provider).toBe('gemini');
    });
    expect(requests(calls, 'ai_settings_set').at(-1)).toEqual({
      settings: {
        enabled: true,
        provider: 'gemini',
        models: { claude: null, openai: 'gpt-b', gemini: null },
      },
    });
  });

  it('switching off ends the conversation and leaves the side bar', async () => {
    useAi.setState({
      settings: on,
      keys: claudeKey,
      conversation: [
        {
          question: { text: 'Frage', attachment: null },
          answer: 'Antwort',
          provider: 'claude',
          model: null,
          truncated: false,
        },
      ],
    });
    useUi.setState({ sideView: 'ai' });
    mockCommands({
      ai_key_status: () => claudeKey,
      ai_settings_set: (request) => (request as { settings: AiSettings }).settings,
    });
    render(<AiSettingsSection />);
    fireEvent.click(screen.getByTestId('ai-enabled'));
    await waitFor(() => {
      expect(useAi.getState().settings?.enabled).toBe(false);
    });
    expect(useAi.getState().conversation).toEqual([]);
    expect(useAi.getState().keys).toBeNull();
    expect(useUi.getState().sideView).toBe('explorer');
    useUi.setState({ sideView: 'explorer' });
  });
});

describe('the side bar KI-Assistent', () => {
  it('shows nothing while the cloud AI is off', () => {
    useAi.setState({ settings: off });
    mockCommands({});
    const { container } = render(<AiPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it('asks, shows the preview and sends only after "Senden"', async () => {
    useAi.setState({ settings: on });
    let answer = 0;
    const calls = mockCommands({
      ai_key_status: () => claudeKey,
      ai_prepare: () => preview(),
      ai_discard: () => null,
      ai_send: () => {
        answer += 1;
        return {
          kind: 'answer',
          text: `Antwort ${String(answer)}`,
          model: 'claude-opus-5-6',
          truncated: false,
        };
      },
    });
    render(
      <>
        <AiPanel />
        <AiPreviewDialog />
      </>,
    );
    expect(
      await screen.findByText(t('ai.panel.empty', { provider: 'Claude (Anthropic)' })),
    ).toBeInTheDocument();
    expect(screen.getByTestId('ai-target')).toHaveTextContent('Claude (Anthropic) · claude-opus-5-6');
    const field = screen.getByTestId('ai-question');
    expect(screen.getByTestId('ai-send')).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Was ist ein Haiku?' } });
    fireEvent.click(screen.getByTestId('ai-send'));

    let dialog = await screen.findByTestId('ai-preview');
    expect(within(dialog).getByTestId('ai-preview-url')).toHaveTextContent(
      'POST https://api.anthropic.com/v1/messages',
    );
    expect(within(dialog).getByTestId('ai-preview-model')).toHaveTextContent('claude-opus-5-6');
    expect(within(dialog).getByTestId('ai-preview-fallbacks')).toBeInTheDocument();
    expect(within(dialog).getByTestId('ai-preview-messages')).toHaveTextContent('Was ist ein Haiku?');
    expect(within(dialog).getByTestId('ai-preview-headers')).toHaveTextContent('x-api-key: ••••••••');
    expect(within(dialog).getByTestId('ai-preview-body')).toHaveTextContent('"model": "claude-opus-5-6"');
    expect(document.activeElement).toBe(within(dialog).getByTestId('ai-preview-cancel'));
    expect(requests(calls, 'ai_prepare')).toEqual([
      { history: [], question: { text: 'Was ist ein Haiku?', attachment: null } },
    ]);
    expect(requests(calls, 'ai_send')).toHaveLength(0);

    // Closing the preview drops the request.
    fireEvent.click(within(dialog).getByTestId('ai-preview-cancel'));
    await waitFor(() => {
      expect(requests(calls, 'ai_discard')).toEqual([{ token: TOKEN }]);
    });
    expect(screen.queryByTestId('ai-preview')).not.toBeInTheDocument();

    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    dialog = await screen.findByTestId('ai-preview');
    fireEvent.click(within(dialog).getByTestId('ai-preview-send'));
    expect(await screen.findByText('Antwort 1')).toBeInTheDocument();
    expect(requests(calls, 'ai_send')).toEqual([{ token: TOKEN }]);
    expect(screen.getByTestId('ai-question')).toHaveValue('');

    // The next question carries the conversation so far.
    fireEvent.change(screen.getByTestId('ai-question'), { target: { value: 'Noch eins?' } });
    fireEvent.click(screen.getByTestId('ai-send'));
    dialog = await screen.findByTestId('ai-preview');
    fireEvent.click(within(dialog).getByTestId('ai-preview-send'));
    expect(await screen.findByText('Antwort 2')).toBeInTheDocument();
    expect(requests(calls, 'ai_prepare').at(-1)).toEqual({
      history: [{ question: { text: 'Was ist ein Haiku?', attachment: null }, answer: 'Antwort 1' }],
      question: { text: 'Noch eins?', attachment: null },
    });
    expect(screen.getAllByTestId('ai-turn')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('ai-new'));
    expect(screen.queryAllByTestId('ai-turn')).toHaveLength(0);
  });

  it('shows why a request failed, and a cancelled request as such', async () => {
    useAi.setState({ settings: on });
    let finish: (value: unknown) => void = () => undefined;
    let fail = true;
    const calls = mockCommands({
      ai_key_status: () => claudeKey,
      ai_prepare: () => preview(),
      ai_cancel: () => {
        finish(
          Promise.resolve().then(() => {
            throw error('AI_CANCELLED', 'error.aiCancelled');
          }),
        );
        return null;
      },
      ai_send: () => {
        if (fail) {
          throw error('AI_REQUEST_REJECTED', 'error.aiRequestRejected', { status: '400' });
        }
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    });
    render(
      <>
        <AiPanel />
        <AiPreviewDialog />
      </>,
    );
    fireEvent.change(await screen.findByTestId('ai-question'), { target: { value: 'Hallo?' } });
    fireEvent.click(screen.getByTestId('ai-send'));
    fireEvent.click(within(await screen.findByTestId('ai-preview')).getByTestId('ai-preview-send'));
    expect(await screen.findByTestId('ai-error')).toHaveTextContent(
      t('error.aiRequestRejected', { status: '400' }),
    );
    // The question stays for another try.
    expect(screen.getByTestId('ai-question')).toHaveValue('Hallo?');

    fail = false;
    fireEvent.click(screen.getByTestId('ai-send'));
    fireEvent.click(within(await screen.findByTestId('ai-preview')).getByTestId('ai-preview-send'));
    fireEvent.click(await screen.findByTestId('ai-cancel'));
    expect(await screen.findByTestId('ai-cancelled')).toHaveTextContent(t('error.aiCancelled'));
    expect(screen.queryByTestId('ai-error')).not.toBeInTheDocument();
    expect(requests(calls, 'ai_cancel')).toHaveLength(1);
  });

  it('opens no preview of a conversation that has ended', async () => {
    useAi.setState({ settings: on, keys: claudeKey });
    let answer: (value: AiPreview) => void = () => undefined;
    const calls = mockCommands({
      ai_prepare: () => new Promise<AiPreview>((resolve) => (answer = resolve)),
      ai_discard: () => null,
    });
    const asked = useAi.getState().prepare({ text: 'Was ist ein Haiku?', attachment: null });
    useAi.getState().newConversation();
    answer(preview());
    expect(await asked).toBe(false);
    expect(useAi.getState().pending).toBeNull();
    expect(requests(calls, 'ai_discard')).toEqual([{ token: TOKEN }]);
  });

  it('points to the settings while a key or a model is missing', async () => {
    useAi.setState({ settings: { ...on, provider: 'gemini' } });
    mockCommands({ ai_key_status: () => ({ store: 'available', saved: ['gemini'] }) });
    render(<AiPanel />);
    expect(await screen.findByTestId('ai-blocker')).toHaveTextContent(t('error.aiModelMissing'));
    expect(screen.getByTestId('ai-target')).toHaveTextContent(t('ai.panel.noModel'));
    fireEvent.click(screen.getByTestId('ai-open-settings'));
    expect(useUi.getState().settingsSection).toBe('ai');
    useUi.getState().closeSettings();
  });

  it('keeps a question that is too long whole, says by how much and does not send it', async () => {
    useAi.setState({ settings: on });
    const calls = mockCommands({ ai_key_status: () => claudeKey });
    render(<AiPanel />);
    const field = await screen.findByTestId<HTMLTextAreaElement>('ai-question');
    // The browser cuts a pasted text at `maxlength` without a word.
    expect(field).not.toHaveAttribute('maxlength');
    const text = `${'😀'.repeat(20_000)}Ende.`;
    fireEvent.change(field, { target: { value: text } });
    expect(field).toHaveValue(text);
    expect(screen.getByTestId('ai-question-too-long')).toHaveTextContent(
      t('ai.panel.questionTooLong', { count: 5 }),
    );
    expect(field).toHaveAccessibleDescription(t('ai.panel.questionTooLong', { count: 5 }));
    expect(screen.getByTestId('ai-send')).toBeDisabled();
    fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    fireEvent.change(field, { target: { value: '😀'.repeat(20_000) } });
    expect(screen.queryByTestId('ai-question-too-long')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-send')).toBeEnabled();
    expect(requests(calls, 'ai_prepare')).toHaveLength(0);
  });

  it('keeps the keyboard in the question field while it waits, and after "Abbrechen"', async () => {
    let answer: () => void = () => undefined;
    mockCommands({
      ai_key_status: () => claudeKey,
      ai_prepare: () => preview(),
      ai_cancel: () => null,
      ai_send: () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ kind: 'answer', text: 'Ja.', model: null, truncated: false });
          };
        }),
    });
    useAi.setState({ settings: on, draft: 'Ist das ein Haiku?' });
    render(
      <>
        <AiPanel />
        <AiPreviewDialog />
      </>,
    );
    const field = await screen.findByTestId('ai-question');
    const button = screen.getByTestId('ai-send');
    button.focus();
    fireEvent.click(button);
    fireEvent.click(within(await screen.findByTestId('ai-preview')).getByTestId('ai-preview-send'));
    await screen.findByTestId('ai-running');
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(field).toHaveAttribute('readonly');
    // The pressed button goes away with the request.
    screen.getByTestId('ai-cancel').focus();
    fireEvent.click(screen.getByTestId('ai-cancel'));
    answer();
    await screen.findByTestId('ai-turn');
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(field).not.toHaveAttribute('readonly');
  });

  it('needs an open document to send its text along', async () => {
    useAi.setState({ settings: on, draft: 'Fasse zusammen.', attach: 'document' });
    const calls = mockCommands({ ai_key_status: () => claudeKey });
    render(<AiPanel />);
    fireEvent.click(await screen.findByTestId('ai-send'));
    expect(await screen.findByTestId('ai-note')).toHaveTextContent(t('ai.panel.noEditor'));
    expect(requests(calls, 'ai_prepare')).toHaveLength(0);
  });

  it('puts only the code of an answer into a code file, and the whole answer into a text', async () => {
    const answer = 'So geht es:\n\n```python\nprint(1)\n```\n\nMehr braucht es nicht.';
    const turn = { answer, provider: 'claude' as const, model: null, truncated: false };
    mockCommands({ ai_key_status: () => claudeKey });
    const surface = { label: 'Text', editable: true, onChange: () => undefined, onBlur: () => undefined };
    const code = openCodeSession({
      ...surface,
      id: 'ext:code',
      text: '',
      language: 'python',
      fileName: 'a.py',
    });
    const text = openSession({ ...surface, id: 'notiz', format: 'txt', text: '' });
    const document = { readOnly: false } as OpenDocument;
    useWorkspace.setState({ active: 'ext:code', open: { 'ext:code': document, notiz: document } });
    useAi.setState({ settings: on, conversation: [{ ...turn, question: { text: '?', attachment: null } }] });
    render(<AiPanel />);
    fireEvent.click(await screen.findByTestId('ai-insert'));
    expect(code.text()).toBe('print(1)');
    useWorkspace.setState({ active: 'notiz' });
    fireEvent.click(screen.getByTestId('ai-insert'));
    expect(text.text()).toBe(answer);
    useWorkspace.setState({ active: null, open: {} });
    closeAllSessions();
  });
});
