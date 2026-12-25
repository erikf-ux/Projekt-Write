/**
 * Phase 23, the AI assistant (ADR 0045) in the real app, against the
 * stand-in for the providers on 127.0.0.1 (aiServer.ts; only e2e builds
 * follow `PW_E2E_AI_ENDPOINT`, release builds know no redirection).
 *
 * Off by default: no command, no side bar. Allowed in Settings ›
 * KI-Assistent with a key (e2e builds keep it in memory instead of the key
 * store of the system) and a model. Every request opens the preview first;
 * only its "Senden" sends, and the server receives what the preview showed,
 * with the key in place of its mask. Answers paste at the cursor, a running
 * request can be cancelled, provider errors read understandably. Claude,
 * ChatGPT and Gemini each answer. At the end the cloud AI is switched off
 * again, and neither a key nor any text of the conversation is in
 * settings.json or the log.
 *
 * Runs after settings-transfer.e2e.ts in the same library and leaves the
 * tab active it found.
 */
import fs from 'node:fs';
import path from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { ariaProblems } from '../a11y';
import {
  CLAUDE_ANSWER,
  GEMINI_ANSWER,
  OPENAI_ANSWER,
  aiControl,
  claudeBody,
  claudeError,
  type RecordedRequest,
} from '../aiServer';
import {
  activeDocumentId,
  activeEditor,
  newDocument,
  runFromPalette,
  typeText,
  waitUntilReadyForInput,
} from '../editing';
import { appDirs, root } from '../sandbox';
import { closeSettings, openSettings, pinMainWindow } from '../session';

const de = JSON.parse(fs.readFileSync(path.join(root, 'src', 'i18n', 'de.json'), 'utf8')) as Record<
  string,
  string
>;

const KEYS = {
  claude: 'sk-ant-e2e-Schluessel-0001',
  openai: 'sk-e2e-Schluessel-0002',
  gemini: 'AIza-e2e-Schluessel-0003',
} as const;
const SENTENCE = 'Die Linde blüht im Juni.';
const QUESTIONS = {
  selection: 'Welcher Baum ist das?',
  followUp: 'Und wann blüht sie?',
  cancelled: 'Wie hoch wird eine Linde?',
  openai: 'Was ist ein Sonett?',
  gemini: 'Was ist ein Limerick?',
};
const FOLLOW_UP_ANSWER = 'Die Linde blüht im Frühsommer.';
const TRUNCATED_ANSWER = 'Linden werden bis zu vierzig';

/** What the preview shows (the technical view is folded, so read from the page). */
interface Previewed {
  provider: string;
  url: string;
  model: string | null;
  fallbacks: boolean;
  modelsOnly: boolean;
  messages: { role: string; parts: string[] }[];
  headers: string;
  body: string;
  cancelFocused: boolean;
}

function readSettings(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(appDirs, 'config', 'settings.json'), 'utf8')) as Record<
    string,
    unknown
  >;
}

interface StoredAi {
  enabled?: boolean;
  provider?: string;
  models?: Record<string, string | null>;
}

function aiSettings(): StoredAi {
  const value = readSettings()['ai'];
  return typeof value === 'object' && value !== null ? value : {};
}

async function previewed(): Promise<Previewed> {
  await $('[data-testid="ai-preview"]').waitForDisplayed({ timeoutMsg: 'no preview' });
  return browser.execute(() => {
    const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
    return {
      provider: text('ai-preview-provider') ?? '',
      url: text('ai-preview-url') ?? '',
      model: text('ai-preview-model'),
      fallbacks: document.querySelector('[data-testid="ai-preview-fallbacks"]') !== null,
      modelsOnly: document.querySelector('[data-testid="ai-preview-models-only"]') !== null,
      messages: [...document.querySelectorAll('[data-testid="ai-preview-messages"] > li')].map((item) => ({
        role: item.getAttribute('data-role') ?? '',
        parts: [...item.querySelectorAll('p')].map((part) => part.textContent),
      })),
      headers: text('ai-preview-headers') ?? '',
      body: text('ai-preview-body') ?? '',
      cancelFocused: document.activeElement?.getAttribute('data-testid') === 'ai-preview-cancel',
    };
  });
}

async function sendPreviewed(): Promise<void> {
  await $('[data-testid="ai-preview-send"]').click();
  await $('[data-testid="ai-preview"]').waitForExist({ reverse: true, timeoutMsg: 'the preview stays open' });
}

/** The request reached the server as the preview showed it, the key in place of its mask. */
function expectSentAsPreviewed(preview: Previewed, request: RecordedRequest, key: string): void {
  expect(`${request.method} ${aiControl.origin()}${request.path}`).toBe(preview.url);
  const shown = preview.headers.split('\n').map((line) => {
    const colon = line.indexOf(': ');
    return [line.slice(0, colon), line.slice(colon + 2)] as const;
  });
  expect(request.headers.map(([name]) => name.toLowerCase())).toEqual(shown.map(([name]) => name));
  expect(request.headers.slice(0, -1).map(([, value]) => value)).toEqual(
    shown.slice(0, -1).map(([, value]) => value),
  );
  expect(request.headers.at(-1)?.[1]).toContain(key);
  expect(shown.at(-1)?.[1]).not.toContain(key);
  expect(request.body).toBe(preview.body);
}

/** Types a question, chooses what goes along and clicks "Senden …". */
async function ask(question: string, attach: 'none' | 'selection' | 'document' = 'none'): Promise<void> {
  const field = $('[data-testid="ai-question"]');
  await field.waitForEnabled();
  await field.setValue(question);
  await browser.waitUntil(async () => (await field.getValue()) === question, {
    timeoutMsg: 'the question was not typed',
  });
  await $(`[data-testid="ai-panel"] [data-attach="${attach}"]`).click();
  await $('[data-testid="ai-send"]').click();
}

async function answers(): Promise<string[]> {
  return browser.execute(() =>
    [...document.querySelectorAll('[data-testid="ai-answer"]')].map((answer) => answer.textContent),
  );
}

async function waitForAnswer(text: string): Promise<void> {
  await browser.waitUntil(async () => (await answers()).includes(text), {
    timeoutMsg: `no answer "${text}"`,
  });
}

async function paletteOffers(command: string): Promise<boolean> {
  await browser.keys(['Control', 'Shift', 'p']);
  const palette = $('[data-testid="command-palette"]');
  await palette.waitForDisplayed();
  const offered = await $(`[data-testid="command-palette"] [data-command="${command}"]`).isExisting();
  await browser.keys('Escape');
  await palette.waitForExist({ reverse: true });
  return offered;
}

async function saveKey(key: string): Promise<void> {
  const status = $('[data-testid="ai-key-status"]');
  await expect(status).toHaveAttribute('data-saved', 'false');
  await $('[data-testid="ai-key"]').setValue(key);
  await $('[data-testid="ai-key-save"]').click();
  await expect(status).toHaveAttribute('data-saved', 'true');
  // The field is empty again: the key is never shown. It empties once the
  // save has returned, a render after the status, so wait for it.
  await browser.waitUntil(async () => (await $('[data-testid="ai-key"]').getValue()) === '', {
    timeoutMsg: 'the key field kept the key',
  });
}

async function listedModels(): Promise<string[]> {
  await $('[data-testid="ai-model-list"]').waitForDisplayed({ timeoutMsg: 'no model list' });
  return browser.execute(() =>
    [...document.querySelectorAll<HTMLOptionElement>('[data-testid="ai-model-list"] option')].map(
      (option) => option.value,
    ),
  );
}

/**
 * Chooses a model in the list. Clicks of the embedded WebDriver are
 * untrusted and select no option, so the page makes the choice as the
 * browser would: the value, then `change`.
 */
async function chooseModel(model: string): Promise<void> {
  const list = await $('[data-testid="ai-model-list"]').getElement();
  await browser.execute(
    (select: HTMLElement, value: string) => {
      if (!(select instanceof HTMLSelectElement)) {
        throw new Error('the model list is no select element');
      }
      select.focus();
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    list,
    model,
  );
  await expect($('[data-testid="ai-model-current"]')).toHaveText(expect.stringContaining(model));
}

const SELECTED_TAB = '[data-testid="tabs"] [role="tab"][aria-selected="true"]';

/** A new document with Ctrl+N, also when no tab is open yet. */
async function openNewDocument(): Promise<string> {
  if (await $(SELECTED_TAB).isExisting()) {
    return newDocument();
  }
  await waitUntilReadyForInput();
  await browser.keys(['Control', 'n']);
  await $(SELECTED_TAB).waitForExist({ timeoutMsg: 'Ctrl+N opened no document' });
  return activeDocumentId();
}

/** Clicks into the writing surface of the active tab, if one is shown. */
async function focusWritingSurface(): Promise<void> {
  const surface = $('[role="tabpanel"]:not([hidden]) [data-testid="editor"]');
  if (await surface.isDisplayed()) {
    await surface.click();
  }
}

/** Selects all text of the active writing surface. */
async function selectAllText(): Promise<void> {
  await (await activeEditor()).click();
  await browser.execute(() => {
    const editor = [
      ...document.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-testid="editor"]'),
    ].find((element) => element.offsetParent !== null);
    if (!editor) {
      throw new Error('no writing surface');
    }
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await browser.pause(150);
}

/** Puts the caret at the end of the active writing surface. */
async function caretToEnd(): Promise<void> {
  await (await activeEditor()).click();
  await browser.execute(() => {
    const editor = [
      ...document.querySelectorAll<HTMLElement>('[role="tabpanel"]:not([hidden]) [data-testid="editor"]'),
    ].find((element) => element.offsetParent !== null);
    if (!editor) {
      throw new Error('no writing surface');
    }
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await browser.pause(150);
}

describe('AI assistant (Phase 23)', () => {
  const origin = aiControl.origin();
  let startTab = '';
  let testTab = '';

  before(async () => {
    await pinMainWindow();
    await closeSettings();
    await aiControl.reset();
    startTab = (await $(SELECTED_TAB).isExisting()) ? await activeDocumentId() : '';
  });

  // One failed test must not leave the cloud AI on for the files after this one.
  after(async () => {
    if (await $('[data-testid="ai-preview"]').isExisting()) {
      await $('[data-testid="ai-preview-cancel"]').click();
    }
    await closeSettings();
    if (aiSettings().enabled === true) {
      await openSettings('ai');
      await $('[data-testid="ai-enabled"]').click();
      await browser.waitUntil(() => aiSettings().enabled === false);
      await closeSettings();
    }
  });

  it('is off until it is allowed in the settings', async () => {
    expect(aiSettings().enabled ?? false).toBe(false);
    await expect($('[data-testid="activity-bar"] [data-command="ai.focus"]')).not.toBeExisting();
    expect(await paletteOffers('ai.focus')).toBe(false);
    await focusWritingSurface();
    await browser.keys(['Control', 'Shift', 'a']);
    await browser.pause(500);
    await expect($('[data-testid="ai-panel"]')).not.toBeExisting();

    await openSettings('ai');
    await expect($('[data-testid="ai-enabled"]')).not.toBeSelected();
    await expect($('[data-testid="ai-terms"]')).toHaveText(
      expect.stringContaining(de['settings.ai.costs'] ?? '?'),
    );
    await expect($('[data-testid="ai-key-field"]')).not.toBeExisting();
    expect(await ariaProblems('[data-testid="settings-dialog"]')).toEqual([]);
  });

  it('allows the cloud AI with a key that stays out of settings.json', async () => {
    await $('[data-testid="ai-enabled"]').click();
    await expect($('[data-testid="ai-enabled"]')).toBeSelected();
    await saveKey(KEYS.claude);
    await expect($('[data-testid="ai-model-current"]')).toHaveText(
      expect.stringContaining('claude-opus-5-6'),
    );
    expect(readSettings()['ai']).toEqual({
      enabled: true,
      provider: 'claude',
      models: { claude: null, openai: null, gemini: null },
    });
    expect(JSON.stringify(readSettings())).not.toContain(KEYS.claude);
    expect(await ariaProblems('[data-testid="settings-dialog"]')).toEqual([]);
  });

  it('loads the models of the provider only after a preview', async () => {
    await $('[data-testid="ai-models-load"]').click();
    const preview = await previewed();
    expect(preview.provider).toBe(de['ai.provider.claude']);
    expect(preview.url).toBe(`GET ${origin}/v1/models?limit=1000`);
    expect(preview.modelsOnly).toBe(true);
    expect(preview.body).toBe('');
    expect(preview.cancelFocused).toBe(true);
    expect(await aiControl.requests()).toEqual([]);
    expect(await ariaProblems('[data-testid="ai-preview"]')).toEqual([]);

    await sendPreviewed();
    expect(await listedModels()).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6']);
    const [request, ...more] = await aiControl.requests();
    expect(more).toEqual([]);
    expect(request).toBeDefined();
    expectSentAsPreviewed(preview, request as RecordedRequest, KEYS.claude);
    await chooseModel('claude-sonnet-5-6');
    await browser.waitUntil(() => aiSettings().models?.['claude'] === 'claude-sonnet-5-6', {
      timeoutMsg: 'the model was not saved',
    });
    await closeSettings();
  });

  it('opens with Ctrl+Shift+A and asks about the selection after a preview', async () => {
    await closeSettings();
    await expect($('[data-testid="activity-bar"] [data-command="ai.focus"]')).toBeExisting();
    testTab = await openNewDocument();
    await (await activeEditor()).click();
    await typeText(SENTENCE);
    await browser.waitUntil(async () => (await (await activeEditor()).getText()).includes(SENTENCE));
    await selectAllText();

    await browser.keys(['Control', 'Shift', 'a']);
    await $('[data-testid="ai-panel"]').waitForDisplayed({ timeoutMsg: 'Ctrl+Shift+A opens no side bar' });
    await browser.waitUntil(() => browser.execute(() => document.activeElement?.id === 'pw-ai-question'), {
      timeoutMsg: 'the question field has no focus',
    });
    await expect($('[data-testid="ai-target"]')).toHaveText(
      `${de['ai.provider.claude'] ?? '?'} · claude-sonnet-5-6`,
    );

    await aiControl.reset();
    await ask(QUESTIONS.selection, 'selection');
    const preview = await previewed();
    expect(preview.url).toBe(`POST ${origin}/v1/messages`);
    expect(preview.model).toBe('claude-sonnet-5-6');
    expect(preview.fallbacks).toBe(true);
    expect(preview.cancelFocused).toBe(true);
    expect(preview.messages).toHaveLength(1);
    const [message] = preview.messages;
    expect(message?.role).toBe('user');
    expect(message?.parts).toHaveLength(2);
    expect(message?.parts[0]).toMatch(new RegExp(`^${de['ai.request.selection'] ?? '?'}\\n\\n`));
    expect(message?.parts[0]).toContain(SENTENCE);
    expect(message?.parts[1]).toBe(QUESTIONS.selection);
    const body = JSON.parse(preview.body) as Record<string, unknown>;
    expect(body['model']).toBe('claude-sonnet-5-6');
    expect(body['fallbacks']).toBe('default');
    // Nothing leaves before "Senden" in the preview.
    expect(await aiControl.requests()).toEqual([]);

    await sendPreviewed();
    await waitForAnswer(CLAUDE_ANSWER);
    const requests = await aiControl.requests();
    expect(requests).toHaveLength(1);
    expectSentAsPreviewed(preview, requests[0] as RecordedRequest, KEYS.claude);
    expect(await $('[data-testid="ai-question"]').getValue()).toBe('');
    expect(await ariaProblems('[data-testid="ai-panel"]')).toEqual([]);
  });

  it('pastes the answer at the cursor', async () => {
    await caretToEnd();
    await $('[data-testid="ai-insert"]').click();
    await expect($('[data-testid="ai-note"]')).toHaveText(de['ai.panel.inserted'] ?? '?');
    await browser.waitUntil(async () => (await (await activeEditor()).getText()).includes(CLAUDE_ANSWER), {
      timeoutMsg: 'the answer was not pasted',
    });
    expect(await (await activeEditor()).getText()).toContain(SENTENCE);
  });

  it('sends the conversation so far along with the next question', async () => {
    await aiControl.reset();
    await aiControl.script({ status: 200, body: claudeBody(FOLLOW_UP_ANSWER) });
    await ask(QUESTIONS.followUp);
    const preview = await previewed();
    expect(preview.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(preview.messages[0]?.parts[1]).toBe(QUESTIONS.selection);
    expect(preview.messages[1]?.parts).toEqual([CLAUDE_ANSWER]);
    expect(preview.messages[2]?.parts).toEqual([QUESTIONS.followUp]);
    await sendPreviewed();
    await waitForAnswer(FOLLOW_UP_ANSWER);
    expect(await $$('[data-testid="ai-turn"]').length).toBe(2);
  });

  it('cancels a running request', async () => {
    await aiControl.reset();
    await aiControl.script({ status: 200, body: claudeBody('Zu spät.'), delayMs: 60_000 });
    await ask(QUESTIONS.cancelled);
    await previewed();
    await sendPreviewed();
    await $('[data-testid="ai-running"]').waitForDisplayed({ timeoutMsg: 'no running request shown' });
    // Kept as it is, and the keyboard stays with it.
    await expect($('[data-testid="ai-question"]')).toHaveAttribute('readonly');
    await browser.waitUntil(() => browser.execute(() => document.activeElement?.id === 'pw-ai-question'), {
      timeoutMsg: 'the question field lost the focus',
    });
    await browser.waitUntil(async () => (await aiControl.requests()).length === 1, {
      timeoutMsg: 'the request did not reach the server',
    });
    await $('[data-testid="ai-cancel"]').click();
    await expect($('[data-testid="ai-cancelled"]')).toHaveText(de['error.aiCancelled'] ?? '?');
    await expect($('[data-testid="ai-running"]')).not.toBeExisting();
    await expect($('[data-testid="ai-question"]')).not.toHaveAttribute('readonly');
    await browser.waitUntil(() => browser.execute(() => document.activeElement?.id === 'pw-ai-question'), {
      timeoutMsg: 'the focus did not come back to the question field',
    });
    // The question stays for another try; no answer arrives late.
    expect(await $('[data-testid="ai-question"]').getValue()).toBe(QUESTIONS.cancelled);
    expect(await $$('[data-testid="ai-turn"]').length).toBe(2);
  });

  it('reports errors of the provider understandably', async () => {
    const cases: [Parameters<typeof aiControl.script>[0], string][] = [
      [{ status: 401, body: claudeError('authentication_error', 'invalid x-api-key') }, 'error.aiKeyInvalid'],
      [{ status: 429, body: claudeError('rate_limit_error', 'rate limited') }, 'error.aiLimitReached'],
      [{ status: 404, body: claudeError('not_found_error', 'model: x') }, 'error.aiModelUnknown'],
      [{ status: 200, body: '', drop: true }, 'error.aiConnectionFailed'],
    ];
    for (const [answer, key] of cases) {
      await aiControl.script(answer);
      await $('[data-testid="ai-send"]').click();
      await previewed();
      await sendPreviewed();
      await expect($('[data-testid="ai-error"]')).toHaveText(de[key] ?? '?');
    }
    await aiControl.script({ status: 200, body: claudeBody(TRUNCATED_ANSWER, 'max_tokens') });
    await $('[data-testid="ai-send"]').click();
    await previewed();
    await sendPreviewed();
    await waitForAnswer(TRUNCATED_ANSWER);
    await expect($('[data-testid="ai-error"]')).not.toBeExisting();
    await expect($$('[data-testid="ai-truncated"]')[0]).toHaveText(de['ai.panel.truncated'] ?? '?');
  });

  it('starts a new conversation', async () => {
    expect(await $$('[data-testid="ai-turn"]').length).toBe(3);
    await runFromPalette('ai.newConversation');
    await expect($('[data-testid="ai-turn"]')).not.toBeExisting();
    await expect($('[data-testid="ai-empty"]')).toBeDisplayed();
  });

  it('asks ChatGPT and Gemini as well', async () => {
    await openSettings('ai');
    await $('[data-provider="openai"]').click();
    await browser.waitUntil(() => aiSettings().provider === 'openai');
    await saveKey(KEYS.openai);
    await $('[data-testid="ai-model"]').setValue('gpt-test');
    await $('[data-testid="ai-model-save"]').click();
    await expect($('[data-testid="ai-model-current"]')).toHaveText(expect.stringContaining('gpt-test'));
    await closeSettings();

    await aiControl.reset();
    await expect($('[data-testid="ai-target"]')).toHaveText(`${de['ai.provider.openai'] ?? '?'} · gpt-test`);
    await ask(QUESTIONS.openai);
    let preview = await previewed();
    expect(preview.url).toBe(`POST ${origin}/v1/chat/completions`);
    expect(preview.fallbacks).toBe(false);
    const body = JSON.parse(preview.body) as Record<string, unknown>;
    expect(body['model']).toBe('gpt-test');
    expect(body['store']).toBe(false);
    await sendPreviewed();
    await waitForAnswer(OPENAI_ANSWER);
    let requests = await aiControl.requests();
    expect(requests).toHaveLength(1);
    expectSentAsPreviewed(preview, requests[0] as RecordedRequest, KEYS.openai);

    await openSettings('ai');
    await $('[data-provider="gemini"]').click();
    await browser.waitUntil(() => aiSettings().provider === 'gemini');
    await saveKey(KEYS.gemini);
    await aiControl.reset();
    await $('[data-testid="ai-models-load"]').click();
    preview = await previewed();
    expect(preview.url).toBe(`GET ${origin}/v1beta/models?pageSize=1000`);
    await sendPreviewed();
    // Only models that answer (generateContent) are listed.
    expect(await listedModels()).toEqual(['gemini-test']);
    await chooseModel('gemini-test');
    await closeSettings();

    await $('[data-testid="ai-new"]').click();
    await expect($('[data-testid="ai-turn"]')).not.toBeExisting();
    await aiControl.reset();
    await ask(QUESTIONS.gemini);
    preview = await previewed();
    expect(preview.url).toBe(`POST ${origin}/v1beta/models/gemini-test:generateContent`);
    expect(preview.messages).toEqual([{ role: 'user', parts: [QUESTIONS.gemini] }]);
    await sendPreviewed();
    await waitForAnswer(GEMINI_ANSWER);
    requests = await aiControl.requests();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.at(-1)?.[0].toLowerCase()).toBe('x-goog-api-key');
    expectSentAsPreviewed(preview, requests[0] as RecordedRequest, KEYS.gemini);
  });

  it('switched off, offers no command and no side bar, and leaves no trace', async () => {
    await openSettings('ai');
    await $('[data-testid="ai-enabled"]').click();
    await expect($('[data-testid="ai-enabled"]')).not.toBeSelected();
    await browser.waitUntil(() => aiSettings().enabled === false, {
      timeoutMsg: 'still allowed in settings.json',
    });
    await expect($('[data-testid="ai-key-field"]')).not.toBeExisting();
    await closeSettings();

    await expect($('[data-testid="ai-panel"]')).not.toBeExisting();
    await expect($('[data-testid="activity-bar"] [data-command="ai.focus"]')).not.toBeExisting();
    await focusWritingSurface();
    await browser.keys(['Control', 'Shift', 'a']);
    await browser.pause(500);
    await expect($('[data-testid="ai-panel"]')).not.toBeExisting();
    expect(await paletteOffers('ai.focus')).toBe(false);
    expect(await paletteOffers('ai.newConversation')).toBe(false);

    // Neither a key nor anything of the conversation is in settings.json or the log.
    const settings = fs.readFileSync(path.join(appDirs, 'config', 'settings.json'), 'utf8');
    const log = fs.readFileSync(path.join(appDirs, 'logs', 'project-write.log'), 'utf8');
    const secrets = [
      ...Object.values(KEYS),
      SENTENCE,
      ...Object.values(QUESTIONS),
      CLAUDE_ANSWER,
      FOLLOW_UP_ANSWER,
      TRUNCATED_ANSWER,
      OPENAI_ANSWER,
      GEMINI_ANSWER,
    ];
    expect(secrets.filter((secret) => settings.includes(secret))).toEqual([]);
    expect(secrets.filter((secret) => log.includes(secret))).toEqual([]);
    // What the log keeps: provider, kind, outcome and time.
    expect(log).toMatch(/ai claude answer: status 200 in \d+ ms/);
    expect(log).toMatch(/ai claude answer: cancelled after \d+ ms/);
    expect(log).toMatch(/ai gemini models: status 200 in \d+ ms/);

    // Back to the tab this file found.
    await browser.keys(['Control', 'w']);
    await $(`[data-testid="tabs"] [data-tab="${testTab}"]`).waitForExist({ reverse: true });
    if (startTab !== '') {
      await $(`[data-testid="tabs"] [data-tab="${startTab}"]`).click();
      await browser.waitUntil(async () => (await activeDocumentId()) === startTab);
    }
  });
});
