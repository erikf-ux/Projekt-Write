/**
 * What the page is doing when it hangs, through the DevTools protocol of
 * WebView2 (Windows only). The E2E runner opens the port on 127.0.0.1
 * (wdio.conf.ts); release builds have no such port. Used only to explain
 * a hang in the CI log (F-78).
 */

/** The DevTools port of the app's WebView2 in the E2E tests. */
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
  const response = await fetch(`http://127.0.0.1:${String(DEVTOOLS_PORT)}/json/list`);
  const targets = (await response.json()) as Target[];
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
