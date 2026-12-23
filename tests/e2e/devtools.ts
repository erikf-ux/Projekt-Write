/**
 * What the page is doing when it hangs, through the DevTools protocol of
 * WebView2 (Windows only). End-to-end builds open the port on 127.0.0.1
 * (`app_context` in src-tauri/src/lib.rs); release builds have no such
 * port. Used only to explain a hang in the CI log (F-78).
 */

import fs from 'node:fs';
import path from 'node:path';

/** `E2E_DEVTOOLS_PORT` in src-tauri/src/lib.rs. */
export const DEVTOOLS_PORT = 9229;

interface Target {
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

interface CallFrame {
  functionName: string;
  url: string;
  location: { lineNumber: number; columnNumber: number };
}

/**
 * Pauses the page, returns its JavaScript stack and ends the script that
 * runs, so the page answers again. Without a running script it says so.
 */
export async function pageStack(timeoutMs = 10_000): Promise<string> {
  if (process.platform !== 'win32') {
    return 'no DevTools port on this platform';
  }
  const port = activePort() ?? DEVTOOLS_PORT;
  let targets: Target[];
  try {
    const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`);
    targets = (await response.json()) as Target[];
  } catch (error) {
    return `no DevTools on port ${String(port)} (${String(error)}; DevToolsActivePort ${activePort() === null ? 'missing' : 'present'})`;
  }
  const page = targets.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
  if (!page?.webSocketDebuggerUrl) {
    return `no page among ${String(targets.length)} DevTools targets`;
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const send = (method: string, params: Record<string, unknown> = {}) => {
    id += 1;
    socket.send(JSON.stringify({ id, method, params }));
  };
  try {
    return await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        resolve(`the page did not pause within ${String(timeoutMs)} ms (no JavaScript running?)`);
      }, timeoutMs);
      socket.addEventListener('open', () => {
        send('Debugger.enable');
        send('Debugger.pause');
      });
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(String(event.data)) as {
          method?: string;
          params?: { callFrames?: CallFrame[]; reason?: string };
        };
        if (message.method !== 'Debugger.paused') {
          return;
        }
        clearTimeout(timer);
        const frames = (message.params?.callFrames ?? []).slice(0, 30).map((frame) => {
          const file = frame.url.split('/').pop() ?? frame.url;
          return `  at ${frame.functionName || '(anonymous)'} (${file}:${String(frame.location.lineNumber + 1)}:${String(frame.location.columnNumber + 1)})`;
        });
        send('Runtime.terminateExecution');
        send('Debugger.resume');
        resolve(
          frames.length > 0
            ? `paused (${message.params?.reason ?? 'unknown'}):\n${frames.join('\n')}`
            : 'paused without a JavaScript stack',
        );
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        resolve('the DevTools connection failed');
      });
    });
  } finally {
    socket.close();
  }
}

/**
 * The port WebView2 wrote into DevToolsActivePort of its user data folder,
 * or null without such a file.
 */
function activePort(): number | null {
  const folder = process.env['WEBVIEW2_USER_DATA_FOLDER'];
  if (!folder || !fs.existsSync(folder)) {
    return null;
  }
  for (const entry of fs.readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name === 'DevToolsActivePort') {
      const port = Number(fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8').split('\n')[0]);
      return Number.isInteger(port) && port > 0 ? port : null;
    }
  }
  return null;
}
