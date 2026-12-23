/**
 * What the page is doing when it hangs, through the DevTools protocol of
 * WebView2 (Windows only). End-to-end builds open the port on 127.0.0.1
 * (`app_context` in src-tauri/src/lib.rs); release builds have no such
 * port. Used only to explain a hang in the CI log (F-78).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { root } from './sandbox';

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
 * What a hung page and the app are doing (F-78): the JavaScript stack if
 * a script runs, else the page state and whether the app still answers
 * the page; then the native stack of the app's main thread. Ends a
 * running script, so the page answers again.
 */
export async function pageStack(): Promise<string> {
  if (process.platform !== 'win32') {
    return 'no DevTools port on this platform';
  }
  const parts = [await javaScriptState()];
  parts.push(`Native: ${nativeStacks()}`);
  parts.push(`Crashes: ${crashEvidence()}`);
  return parts.join('\n');
}

async function javaScriptState(): Promise<string> {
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
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('the DevTools connection failed'));
      });
    });
    const client = new Client(socket);
    const lines: string[] = [];
    void client.call('Debugger.enable');
    const paused = client.event('Debugger.paused', 5_000);
    void client.call('Debugger.pause');
    const event = (await paused) as { callFrames?: CallFrame[]; reason?: string } | null;
    if (event) {
      const frames = (event.callFrames ?? []).slice(0, 30).map((frame) => {
        const file = frame.url.split('/').pop() ?? frame.url;
        return `  at ${frame.functionName || '(anonymous)'} (${file}:${String(frame.location.lineNumber + 1)}:${String(frame.location.columnNumber + 1)})`;
      });
      lines.push(`paused (${event.reason ?? 'unknown'}):`, ...frames);
      void client.call('Runtime.terminateExecution');
      await client.call('Debugger.resume', {}, 5_000);
    } else {
      lines.push('the page did not pause within 5 s: no JavaScript running');
    }
    lines.push(`page: ${await client.evaluate(PAGE_STATE)}`);
    lines.push(`app: ${await client.evaluate(APP_PROBE)}`);
    return lines.join('\n');
  } catch (error) {
    return String(error);
  } finally {
    socket.close();
  }
}

/** A running watch of the page's JavaScript heap; see `watchHeap`. */
export interface HeapWatch {
  /** Ends the watch: the largest heap seen, and the stack if it paused. */
  stop(): Promise<string>;
}

/**
 * Watches the JavaScript heap of the page through DevTools while a test
 * types (F-78, CI run 160: WebView2's renderer died of a V8 out-of-memory
 * error at line 5001). The heap is only reported between scripts, so a
 * script that runs for 1 s without an answer, or a heap past
 * `limitBytes`, makes it take the script's stack. Windows only; null
 * elsewhere or without a page target.
 */
export async function watchHeap(limitBytes = 400_000_000): Promise<HeapWatch | null> {
  if (process.platform !== 'win32') {
    return null;
  }
  let socket: WebSocket;
  try {
    const response = await fetch(`http://127.0.0.1:${String(activePort() ?? DEVTOOLS_PORT)}/json/list`);
    const page = ((await response.json()) as Target[]).find(
      (target) => target.type === 'page' && target.webSocketDebuggerUrl,
    );
    if (!page?.webSocketDebuggerUrl) {
      return null;
    }
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => {
        resolve();
      });
      socket.addEventListener('error', () => {
        reject(new Error('the DevTools connection failed'));
      });
    });
  } catch {
    return null;
  }
  const client = new Client(socket);
  await client.call('Debugger.enable');
  // Written by the loop and by `stop`, so kept in one object.
  const state: { largest: number; report: string | null; running: boolean } = {
    largest: 0,
    report: null,
    running: true,
  };
  // Up to three stacks 300 ms apart, each time letting the script go on:
  // a script that only runs long finishes; one that fills the heap shows
  // where.
  const pause = async (why: string) => {
    const samples: string[] = [why];
    for (const round of [1, 2, 3]) {
      const paused = client.event('Debugger.paused', 3_000);
      void client.call('Debugger.pause');
      const event = (await paused) as { callFrames?: CallFrame[] } | null;
      if (!event) {
        samples.push(`stack ${String(round)}: the page did not pause within 3 s`);
        break;
      }
      const frames = (event.callFrames ?? []).slice(0, 40).map((frame) => {
        const file = frame.url.split('/').pop() ?? frame.url;
        return `  at ${frame.functionName || '(anonymous)'} (${file}:${String(frame.location.lineNumber + 1)}:${String(frame.location.columnNumber + 1)})`;
      });
      samples.push(`stack ${String(round)}:`, ...frames);
      await client.call('Debugger.resume', {}, 3_000);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    state.report = samples.join('\n');
  };
  const loop = (async () => {
    while (state.running && state.report === null) {
      const usage = (await client.call('Runtime.getHeapUsage', {}, 1_000)) as { usedSize?: number } | null;
      // `stop` may have ended the watch while the call was out.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set by stop()
      if (!state.running) {
        break;
      }
      if (usage?.usedSize === undefined) {
        await pause(`no heap answer within 1 s (largest ${String(Math.round(state.largest / 1e6))} MB)`);
        break;
      }
      state.largest = Math.max(state.largest, usage.usedSize);
      if (usage.usedSize > limitBytes) {
        await pause(`heap at ${String(Math.round(usage.usedSize / 1e6))} MB`);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();
  return {
    async stop() {
      state.running = false;
      await loop;
      socket.close();
      return `largest heap ${String(Math.round(state.largest / 1e6))} MB${state.report === null ? '' : `\n${state.report}`}`;
    },
  };
}

/** What the page shows; evaluated through DevTools, not WebDriver. */
const PAGE_STATE = `(() => {
  const completion = document.querySelector('.cm-tooltip-autocomplete');
  return JSON.stringify({
    visibility: document.visibilityState,
    focus: document.hasFocus(),
    completion: completion ? completion.querySelectorAll('li').length : null,
    active: document.activeElement ? document.activeElement.className : null,
    lines: document.querySelectorAll('.cm-line').length,
  });
})()`;

/**
 * Whether the app still answers the page: on Windows the answers of
 * commands and of WebDriver scripts pass its main thread.
 */
const APP_PROBE = `(async () => {
  const start = performance.now();
  const call = window.__TAURI_INTERNALS__.invoke('plugin:app|version').then(
    () => 'answered',
    (error) => 'refused (' + String(error) + ')',
  );
  const late = new Promise((resolve) => setTimeout(() => resolve('no answer'), 5000));
  const outcome = await Promise.race([call, late]);
  return outcome + ' after ' + Math.round(performance.now() - start) + ' ms';
})()`;

/** A small DevTools protocol client. */
class Client {
  private id = 0;
  private readonly waiting = new Map<number, (result: unknown) => void>();
  private readonly listeners = new Map<string, (params: unknown) => void>();

  constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        method?: string;
        result?: unknown;
        params?: unknown;
      };
      if (message.id !== undefined) {
        this.waiting.get(message.id)?.(message.result ?? null);
        this.waiting.delete(message.id);
      } else if (message.method) {
        this.listeners.get(message.method)?.(message.params ?? null);
      }
    });
  }

  call(method: string, params: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<unknown> {
    this.id += 1;
    const id = this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve(null);
      }, timeoutMs);
      this.waiting.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });
  }

  event(method: string, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.listeners.delete(method);
        resolve(null);
      }, timeoutMs);
      this.listeners.set(method, (params) => {
        clearTimeout(timer);
        this.listeners.delete(method);
        resolve(params);
      });
    });
  }

  async evaluate(expression: string): Promise<string> {
    const answer = (await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result?: { value?: unknown };
      exceptionDetails?: { text?: string };
    } | null;
    if (!answer) {
      return 'no answer from the page within 10 s';
    }
    if (answer.exceptionDetails) {
      return `error: ${answer.exceptionDetails.text ?? 'unknown'}`;
    }
    return String(answer.result?.value);
  }
}

/** The Windows debugger of the CI image (Windows SDK). */
const CDB = [
  'C:\\Program Files (x86)\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe',
  'C:\\Program Files\\Windows Kits\\10\\Debuggers\\x64\\cdb.exe',
];

/**
 * Native stacks read by cdb without stopping the processes (-pv): the
 * app's main thread with the symbols of the debug build, then the
 * WebView2 browser, GPU and renderer processes (Edge has no symbols here,
 * so its frames are module offsets; system calls still show whether a
 * thread waits or computes). Symbols come only from the build folder: no symbol server,
 * no network. Without cdb, the states of the app's threads.
 */
function nativeStacks(): string {
  try {
    const list = execFileSync('tasklist', ['/FI', 'IMAGENAME eq project-write.exe', '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
    });
    const pid = /"project-write\.exe","(\d+)"/.exec(list)?.[1];
    if (!pid) {
      return 'no project-write.exe running';
    }
    const cdb = CDB.find((file) => fs.existsSync(file));
    if (!cdb) {
      const threads = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `foreach ($i in 1,2) { (Get-Process -Id ${pid}).Threads | Select-Object -First 8 Id,ThreadState,WaitReason,@{n='cpu';e={$_.TotalProcessorTime.TotalMilliseconds}} | Format-Table -AutoSize | Out-String; Start-Sleep -Seconds 2 }`,
        ],
        { encoding: 'utf8', timeout: 60_000 },
      );
      return `no cdb; threads of ${pid}, twice 2 s apart (first is the main thread):\n${threads}`;
    }
    const symbols = path.join(root, 'src-tauri', 'target', 'debug');
    const parts = [
      `app ${pid}, main thread:\n${debuggerOutput(cdb, pid, symbols, '~0k 40; !runaway 3; qd')}`,
    ];
    // Every WebView2 process as "pid type"; the renderers draw the page.
    const processes = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedgewebview2.exe' } | ForEach-Object { '{0} {1}' -f $_.ProcessId, ([regex]::Match([string]$_.CommandLine, '--type=([a-z-]+)').Groups[1].Value) }",
      ],
      { encoding: 'utf8', timeout: 60_000 },
    )
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^\d+/.test(line));
    parts.push(`WebView2 processes: ${processes.join(', ') || 'none'}`);
    // The browser process routes DevTools and input, the GPU process draws
    // the frames, the renderer runs the page (CI run 158: its main thread
    // waited idle for tasks). All threads of the first two, then CPU time
    // again 3 s later: a loop moves, a wait stays.
    const inspected = processes
      .map((line) => {
        const [pid = '', type = ''] = line.split(' ');
        return { pid, type: type === '' ? 'browser' : type };
      })
      .filter(({ type }) => ['browser', 'gpu-process', 'renderer'].includes(type));
    for (const round of [1, 2]) {
      for (const { pid: child, type } of inspected) {
        const commands =
          round === 2
            ? '!runaway 3; qd'
            : type === 'renderer'
              ? '~0k 25; !runaway 3; qd'
              : '~*k 12; !runaway 3; qd';
        parts.push(`${type} ${child} (${String(round)}):\n${debuggerOutput(cdb, child, symbols, commands)}`);
      }
      if (round === 1) {
        execFileSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 3'], { timeout: 30_000 });
      }
    }
    return parts.join('\n');
  } catch (error) {
    return `failed: ${String(error).slice(0, 2_000)}`;
  }
}

/**
 * What WebView2 left in its user data folder: the crash dumps of Crashpad
 * (CI run 159: no renderer was running any more) with the faulting stack,
 * and the lines of its log (e2e builds turn logging on) that name a
 * crash, a fatal check or a terminated renderer.
 */
function crashEvidence(): string {
  const folder = process.env['WEBVIEW2_USER_DATA_FOLDER'];
  if (!folder || !fs.existsSync(folder)) {
    return 'no WebView2 user data folder';
  }
  const files = fs
    .readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const parts: string[] = [];
  const dumps = files.filter((file) => file.endsWith('.dmp'));
  parts.push(`${String(dumps.length)} crash dump(s)`);
  const cdb = CDB.find((file) => fs.existsSync(file));
  for (const dump of dumps.slice(-2)) {
    if (!cdb) {
      parts.push(`${dump} (no cdb)`);
      continue;
    }
    try {
      const output = execFileSync(cdb, ['-z', dump, '-c', '.lastevent; .ecxr; kn 30; q'], {
        encoding: 'utf8',
        timeout: 120_000,
        env: { ...process.env, _NT_SYMBOL_PATH: '', _NT_ALT_SYMBOL_PATH: '' },
      });
      const start = output.indexOf('Last event');
      parts.push(`${path.basename(dump)}:\n${output.slice(start >= 0 ? start : 0).slice(0, 6_000)}`);
    } catch (error) {
      parts.push(`cdb failed on ${dump}: ${String(error).slice(0, 1_000)}`);
    }
  }
  for (const log of files.filter((file) => /debug\.log$/i.test(file))) {
    const lines = fs
      .readFileSync(log, 'utf8')
      .split(/\r?\n/)
      .filter((line) => /crash|fatal|check failed|terminat|renderer|gpu|killed|bad message/i.test(line));
    parts.push(`${path.basename(log)} (${String(lines.length)} lines):\n${lines.slice(-60).join('\n')}`);
  }
  return parts.join('\n');
}

/** What cdb prints for `commands`, from the first command up to its end. */
function debuggerOutput(cdb: string, pid: string, symbols: string, commands: string): string {
  try {
    const output = execFileSync(cdb, ['-pv', '-p', pid, '-y', symbols, '-c', commands], {
      encoding: 'utf8',
      timeout: 120_000,
      env: { ...process.env, _NT_SYMBOL_PATH: symbols, _NT_ALT_SYMBOL_PATH: '' },
    });
    const first = commands.split(';')[0] ?? commands;
    const start = output.indexOf(first);
    const end = output.indexOf('quit:');
    return output.slice(start >= 0 ? start : 0, end > start ? end : undefined).slice(0, 8_000);
  } catch (error) {
    return `cdb failed: ${String(error).slice(0, 1_000)}`;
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
