/**
 * A stand-in for the AI providers (ADR 0045, decision 11): an HTTP server
 * on 127.0.0.1 that answers the way Anthropic, OpenAI and Google do,
 * records every request as received and takes scripted answers.
 *
 * It runs in the WebdriverIO launcher for the whole run (`onPrepare`). The
 * app reaches it through `PW_E2E_AI_ENDPOINT` (honoured by e2e builds
 * only); the specs control it through `/__control/…` (`aiControl`).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** A request as the server received it. */
export interface RecordedRequest {
  method: string;
  path: string;
  /** Header lines in the order received. */
  headers: [string, string][];
  body: string;
}

/** An answer for the next provider request. */
export interface ScriptedAnswer {
  status: number;
  body: string;
  /** Wait this long before answering (to cancel meanwhile). */
  delayMs?: number;
  /** Close the connection instead of answering (no connection). */
  drop?: boolean;
}

export const CLAUDE_ANSWER = 'Ein Haiku hat drei Zeilen mit fünf, sieben und fünf Silben.';
export const OPENAI_ANSWER = 'Antwort von ChatGPT.';
export const GEMINI_ANSWER = 'Antwort von Gemini.';

function json(value: unknown): string {
  return JSON.stringify(value);
}

/** A Messages API answer of Anthropic with `text` (thinking first, empty). */
export function claudeBody(text: string, stopReason = 'end_turn'): string {
  return json({
    id: 'msg_e2e',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-6',
    stop_reason: stopReason,
    content: [
      { type: 'thinking', thinking: '', signature: 'e2e' },
      { type: 'text', text },
    ],
  });
}

/** An error response of Anthropic. */
export function claudeError(type: string, message: string): string {
  return json({ type: 'error', error: { type, message } });
}

/** The default answer of a provider route, or null for an unknown path. */
function answerFor(method: string, path: string, headers: [string, string][]): ScriptedAnswer | null {
  const header = (name: string) => headers.find(([key]) => key.toLowerCase() === name)?.[1];
  if (method === 'POST' && path === '/v1/messages') {
    return { status: 200, body: claudeBody(CLAUDE_ANSWER) };
  }
  if (method === 'POST' && path === '/v1/chat/completions') {
    return {
      status: 200,
      body: json({
        id: 'chatcmpl-e2e',
        object: 'chat.completion',
        model: 'gpt-test',
        choices: [
          { index: 0, message: { role: 'assistant', content: OPENAI_ANSWER }, finish_reason: 'stop' },
        ],
      }),
    };
  }
  if (method === 'POST' && /^\/v1beta\/models\/[A-Za-z0-9._-]+:generateContent$/.test(path)) {
    return {
      status: 200,
      body: json({
        candidates: [{ content: { role: 'model', parts: [{ text: GEMINI_ANSWER }] }, finishReason: 'STOP' }],
        modelVersion: 'gemini-test',
      }),
    };
  }
  if (method === 'GET' && path.split('?')[0] === '/v1/models') {
    // Anthropic and OpenAI share the path; the key header tells them apart.
    return header('authorization')
      ? { status: 200, body: json({ object: 'list', data: [{ id: 'gpt-test-mini' }, { id: 'gpt-test' }] }) }
      : {
          status: 200,
          body: json({
            data: [
              { id: 'claude-sonnet-5-6', type: 'model' },
              { id: 'claude-opus-5-6', type: 'model' },
            ],
            has_more: false,
          }),
        };
  }
  if (method === 'GET' && path.split('?')[0] === '/v1beta/models') {
    return {
      status: 200,
      body: json({
        models: [
          { name: 'models/gemini-test', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/embedding-test', supportedGenerationMethods: ['embedContent'] },
        ],
      }),
    };
  }
  return null;
}

function readBody(request: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

export interface AiServer {
  origin: string;
  close: () => Promise<void>;
}

/** Starts the server on a free port of 127.0.0.1. */
export async function startAiServer(): Promise<AiServer> {
  const recorded: RecordedRequest[] = [];
  const scripted: ScriptedAnswer[] = [];
  const server = http.createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      const path = request.url ?? '/';
      const send = (answer: ScriptedAnswer) => {
        response.writeHead(answer.status, { 'content-type': 'application/json' });
        response.end(answer.body);
      };
      if (path.startsWith('/__control/')) {
        if (request.method === 'POST' && path === '/__control/script') {
          scripted.push(JSON.parse(body) as ScriptedAnswer);
          send({ status: 200, body: '{}' });
        } else if (request.method === 'GET' && path === '/__control/requests') {
          send({ status: 200, body: json(recorded) });
        } else if (request.method === 'POST' && path === '/__control/reset') {
          recorded.length = 0;
          scripted.length = 0;
          send({ status: 200, body: '{}' });
        } else {
          send({ status: 404, body: '{}' });
        }
        return;
      }
      const headers: [string, string][] = [];
      for (let index = 0; index + 1 < request.rawHeaders.length; index += 2) {
        headers.push([request.rawHeaders[index] ?? '', request.rawHeaders[index + 1] ?? '']);
      }
      const method = request.method ?? 'GET';
      recorded.push({ method, path, headers, body });
      const answer = scripted.shift() ?? answerFor(method, path, headers) ?? { status: 404, body: '{}' };
      if (answer.drop) {
        request.socket.destroy();
      } else if (answer.delayMs) {
        const timer = setTimeout(() => {
          send(answer);
        }, answer.delayMs);
        // A cancelled request closes the connection.
        response.on('close', () => {
          clearTimeout(timer);
        });
      } else {
        send(answer);
      }
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** Controls the server from a spec (the origin comes from the launcher). */
export const aiControl = {
  origin(): string {
    const origin = process.env['PW_E2E_AI_ENDPOINT'];
    if (!origin) {
      throw new Error('PW_E2E_AI_ENDPOINT is not set: the AI test server did not start');
    }
    return origin;
  },
  async script(answer: ScriptedAnswer): Promise<void> {
    await fetch(`${aiControl.origin()}/__control/script`, { method: 'POST', body: json(answer) });
  },
  async requests(): Promise<RecordedRequest[]> {
    const response = await fetch(`${aiControl.origin()}/__control/requests`);
    return (await response.json()) as RecordedRequest[];
  },
  async reset(): Promise<void> {
    await fetch(`${aiControl.origin()}/__control/reset`, { method: 'POST' });
  },
};
