/**
 * Measurements of the app process for section 6, taken from outside the
 * page:
 *
 * * "Kaltstart bis zur Eingabemöglichkeit" (≤ 2 s): from the moment the
 *   operating system created the app process to the frame in which the
 *   workbench takes input (`pw:ready-for-input`, src/app/readyMark.ts).
 *   The test service starts the app; the WebDriver session begins later,
 *   so the page keeps the mark until the test reads it. Both times are
 *   wall-clock times of the same machine. What the number does not
 *   include: an empty file cache (the binary, WebKitGTK or WebView2 and the
 *   library were read before on the test machine) – a start after a reboot
 *   can take longer.
 * * "Arbeitsspeicher im Leerlauf, ohne LanguageTool" (≤ 500 MB): the
 *   memory of the app process and of every process it started (the
 *   webview processes of WebKitGTK, or msedgewebview2 under Windows).
 *   Linux: proportional set size (PSS, shared pages divided among the
 *   processes that share them) and resident set size (RSS, shared pages
 *   counted in every process) from /proc. Windows: working set and private
 *   bytes from Win32_Process. The target is checked against PSS on Linux
 *   and private bytes on Windows; RSS and the working set count shared
 *   libraries more than once and are logged for comparison.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { browser } from '@wdio/globals';
import { measured } from './measurements';
import { appDirs, application, sandbox } from './sandbox';

export interface AppProcess {
  pid: number;
  /** When the process was created (ms since the epoch). */
  startedAt: number;
}

export interface ProcessMemory {
  name: string;
  pid: number;
  /** Bytes; PSS on Linux, private bytes on Windows. */
  own: number;
  /** Bytes; RSS on Linux, working set on Windows. */
  resident: number;
}

/** Megabytes as in the target (10^6 bytes). */
const MB = 1_000_000;

function powershell(script: string): string {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

/** The fields of /proc/<pid>/stat after the command name (field 3 on). */
function statFields(pid: number): string[] | null {
  try {
    const stat = fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  } catch {
    return null;
  }
}

function linuxPids(): number[] {
  return fs
    .readdirSync('/proc')
    .filter((entry) => /^\d+$/.test(entry))
    .map(Number);
}

let clockTicks: number | undefined;

/** Clock ticks per second of /proc/<pid>/stat (usually 100). */
function ticksPerSecond(): number {
  if (clockTicks === undefined) {
    try {
      clockTicks = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim()) || 100;
    } catch {
      clockTicks = 100;
    }
  }
  return clockTicks;
}

/** The running app under test (the newest process of its binary). */
export function appProcess(): AppProcess {
  if (process.platform === 'win32') {
    const name = path.basename(application, '.exe');
    const answer = powershell(
      `$p = Get-Process -Name '${name}' | Sort-Object StartTime | Select-Object -Last 1; ` +
        `"$($p.Id) $(([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds())"`,
    ).trim();
    const [pid, startedAt] = answer.split(' ').map(Number);
    if (!pid || !startedAt) {
      throw new Error(`the app process was not found: "${answer}"`);
    }
    return { pid, startedAt };
  }
  const binary = fs.realpathSync(application);
  const ticks = ticksPerSecond();
  let newest: { pid: number; start: number } | null = null;
  for (const pid of linuxPids()) {
    let exe: string;
    try {
      exe = fs.readlinkSync(`/proc/${String(pid)}/exe`).replace(/ \(deleted\)$/, '');
    } catch {
      continue;
    }
    const start = Number(statFields(pid)?.[19]);
    if (exe === binary && Number.isFinite(start) && (newest === null || start > newest.start)) {
      newest = { pid, start };
    }
  }
  if (newest === null) {
    throw new Error(`no process of ${binary} is running`);
  }
  // Uptime and the clock read together: the start relative to now.
  const uptime = Number(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
  const now = Date.now();
  return { pid: newest.pid, startedAt: now - (uptime - newest.start / ticks) * 1000 };
}

/** The app process and every process it started, with their memory. */
export function processTreeMemory(root: number): ProcessMemory[] {
  if (process.platform === 'win32') {
    // Parents, start times and command lines from CIM, memory from
    // Get-Process (bytes). A process that started in between is in CIM only;
    // it has no memory figures.
    const rows = JSON.parse(
      powershell(
        '$m = @{}; Get-Process | ForEach-Object { $m[$_.Id] = @($_.WorkingSet64, $_.PrivateMemorySize64) }; ' +
          'Get-CimInstance Win32_Process | ForEach-Object { $v = $m[[int]$_.ProcessId]; ' +
          '[pscustomobject]@{ Id = $_.ProcessId; Parent = $_.ParentProcessId; Name = $_.Name; ' +
          'Created = $(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }); ' +
          'Line = [string]$_.CommandLine; ' +
          'WorkingSet = $(if ($v) { $v[0] } else { $null }); Private = $(if ($v) { $v[1] } else { $null }) } } | ' +
          'ConvertTo-Json -Compress',
      ),
    ) as {
      Id: number;
      Parent: number;
      Name: string;
      Created: number;
      Line: string;
      WorkingSet: number | null;
      Private: number | null;
    }[];
    // Windows hands out process ids again, and a process keeps the id of its
    // parent after that has ended. A system service could so name the app as
    // its parent: CI run 146 counted 141 processes, the virus scanner among
    // them. A real child starts after its parent.
    const created = new Map(rows.map((row) => [row.Id, row.Created]));
    const childOf = (row: { Parent: number; Created: number }) =>
      row.Created >= (created.get(row.Parent) ?? Number.POSITIVE_INFINITY);
    // The webview processes are children of the app; those that use the
    // WebView2 folder of the tests count too, wherever they hang.
    const webviewData = path.join(sandbox, 'webview2').toLowerCase();
    const tree = new Set([root]);
    for (const row of rows) {
      if (row.Line.toLowerCase().includes(webviewData)) {
        tree.add(row.Id);
      }
    }
    for (let grown = true; grown;) {
      grown = false;
      for (const row of rows) {
        if (tree.has(row.Parent) && !tree.has(row.Id) && childOf(row)) {
          tree.add(row.Id);
          grown = true;
        }
      }
    }
    return rows
      .filter((row) => tree.has(row.Id))
      .map((row) => ({
        name: row.Name,
        pid: row.Id,
        own: row.Private ?? 0,
        resident: row.WorkingSet ?? 0,
      }));
  }
  const parents = new Map<number, number>();
  for (const pid of linuxPids()) {
    const parent = Number(statFields(pid)?.[1]);
    if (Number.isFinite(parent)) {
      parents.set(pid, parent);
    }
  }
  const tree = new Set([root]);
  for (let grown = true; grown;) {
    grown = false;
    for (const [pid, parent] of parents) {
      if (tree.has(parent) && !tree.has(pid)) {
        tree.add(pid);
        grown = true;
      }
    }
  }
  const kib = (text: string, field: string) =>
    Number(new RegExp(`^${field}:\\s+(\\d+) kB`, 'm').exec(text)?.[1] ?? 0) * 1024;
  const result: ProcessMemory[] = [];
  for (const pid of tree) {
    try {
      const rollup = fs.readFileSync(`/proc/${String(pid)}/smaps_rollup`, 'utf8');
      const name = fs.readFileSync(`/proc/${String(pid)}/comm`, 'utf8').trim();
      result.push({ name, pid, own: kib(rollup, 'Pss'), resident: kib(rollup, 'Rss') });
    } catch {
      // The process ended in between.
    }
  }
  return result;
}

/**
 * Waits for the mark of the first frame that takes input and returns the
 * time from the start of the process to it.
 */
export async function coldStartMs(): Promise<{
  ms: number;
  /** Of that: until the page began to load, and until the library began to open. */
  page: number;
  library: number;
  /** Stages in the interface (F-68): tree loaded, Explorer shown, tabs back. */
  tree: number;
  explorer: number;
  session: number;
  /** The start in detail (Phase 22), for the log. */
  details: string;
  process: AppProcess;
}> {
  await browser.waitUntil(
    () => browser.execute(() => performance.getEntriesByName('pw:ready-for-input').length > 0),
    { timeout: 60_000, timeoutMsg: 'the workbench did not mark that it takes input' },
  );
  const times = await browser.execute((commands: string[]) => {
    const at = (name: string) => performance.getEntriesByName(name)[0]?.startTime ?? Number.NaN;
    return {
      origin: performance.timeOrigin,
      ready: at('pw:ready-for-input'),
      library: at('pw:library-opening'),
      tree: at('pw:tree-loaded'),
      explorer: at('pw:explorer-ready'),
      session: at('pw:session-restored'),
      html: (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
        ?.responseEnd,
      scripts: Math.max(
        ...performance
          .getEntriesByType('resource')
          .filter((entry) => /\.js($|\?)/.test(entry.name))
          .map((entry) => (entry as PerformanceResourceTiming).responseEnd),
      ),
      run: at('pw:script-run'),
      calls: commands.map((command) => {
        const entry = performance.getEntriesByName(`pw:call:${command}`)[0];
        return entry ? [entry.startTime, entry.startTime + entry.duration] : null;
      }),
    };
  }, START_COMMANDS);
  const app = appProcess();
  const page = times.origin - app.startedAt;
  const from = (value: number | undefined) =>
    value === undefined || !Number.isFinite(value) || value <= 0 ? '–' : (page + value).toFixed(0);
  const rust = rustStartFromLog(app.startedAt);
  const details = [
    `Rust setup from ${rust.setup}, window created at ${rust.window}, library ready at ${rust.ready}`,
    `index.html at ${from(times.html)}, scripts at ${from(times.scripts)}, script runs at ${from(times.run)}`,
    START_COMMANDS.map((command, index) => {
      const call = times.calls[index];
      return `${command} ${call ? `${from(call[0])}–${from(call[1])}` : '–'}`;
    }).join(', '),
  ].join('; ');
  return {
    ms: page + times.ready,
    page,
    library: page + times.library,
    tree: page + times.tree,
    explorer: page + times.explorer,
    session: page + times.session,
    details,
    process: app,
  };
}

/** Commands of the start the interface times (src/services/ipc.ts). */
const START_COMMANDS = ['ui_state', 'library_status', 'documents_list', 'structure_state', 'media_list'];

/**
 * When Rust began its setup, when the window was there and when the library
 * was open, in ms after the process start, from the app log (Phase 22); "–"
 * when the log lacks them.
 */
function rustStartFromLog(startedAt: number): { setup: string; window: string; ready: string } {
  let log = '';
  try {
    log = fs.readFileSync(path.join(appDirs, 'logs', 'project-write.log'), 'utf8');
  } catch {
    // No log: both unknown.
  }
  const at = (pattern: RegExp) => {
    const stamp = [...log.matchAll(pattern)].at(-1)?.[1];
    const ms = stamp === undefined ? Number.NaN : Date.parse(stamp) - startedAt;
    return Number.isFinite(ms) ? `${ms.toFixed(0)} ms` : '–';
  };
  return {
    setup: at(/^(\S+) INFO +project_write_lib: Project Write \S+ starting/gm),
    window: at(/^(\S+) INFO +project_write_lib: main window created/gm),
    ready: at(/^(\S+) INFO +project_write_lib::services::session: library ready at start/gm),
  };
}

/** Sums the memory of the process tree and describes it for the log. */
export function memorySummary(processes: ProcessMemory[]): {
  ownMB: number;
  residentMB: number;
  text: string;
} {
  const own = processes.reduce((sum, entry) => sum + entry.own, 0) / MB;
  const resident = processes.reduce((sum, entry) => sum + entry.resident, 0) / MB;
  const [ownName, residentName] = process.platform === 'win32' ? ['private', 'working set'] : ['PSS', 'RSS'];
  const parts = [...processes]
    .sort((a, b) => b.own - a.own)
    .map((entry) => `${entry.name} ${(entry.own / MB).toFixed(0)}`)
    .join(', ');
  return {
    ownMB: own,
    residentMB: resident,
    text: `${ownName} ${own.toFixed(0)} MB, ${residentName} ${resident.toFixed(0)} MB in ${String(processes.length)} processes (${ownName} in MB: ${parts})`,
  };
}

/** Section 6 targets and the limits a CI machine must stay below (only the trend counts there). */
const COLD_START_TARGET_MS = 2_000;
const COLD_START_LIMIT_MS = 5 * COLD_START_TARGET_MS;
const IDLE_MEMORY_TARGET_MB = 500;
const IDLE_MEMORY_LIMIT_MB = 3 * IDLE_MEMORY_TARGET_MB;
/** Idle: this long after the workbench took input, nothing touched in between. */
export const IDLE_AFTER_START_MS = 10_000;

/** The last library opening in the app log and the log after it; `undefined` without one. */
function lastOpeningInLog(): { steps: string; after: string } | undefined {
  let log: string;
  try {
    log = fs.readFileSync(path.join(appDirs, 'logs', 'project-write.log'), 'utf8');
  } catch {
    return undefined;
  }
  const opening = [...log.matchAll(/library \S+ opened \([^)]*\) in (\d+ ms \([^)]*\))/g)].at(-1);
  const steps = opening?.[1];
  if (opening === undefined || steps === undefined) {
    return undefined;
  }
  // Only what follows this opening, not the lines of an earlier start.
  return { steps, after: log.slice(opening.index + opening[0].length) };
}

/**
 * The step times of the last library opening and of the trash cleaned up
 * before the lists of the start could read (Phase 22), from the app log
 * (F-67, ADR 0040); `undefined` when the log has none.
 */
export function openingStepsFromLog(): string | undefined {
  const opening = lastOpeningInLog();
  if (opening === undefined) {
    return undefined;
  }
  const trash = /library ready at start, trash cleaned up in (\d+) ms/.exec(opening.after)?.[1];
  return trash === undefined
    ? opening.steps
    : `${opening.steps}; trash cleaned up in ${trash} ms before the lists`;
}

/**
 * How long the retention of versions took that runs a few seconds after
 * the last opening at start (ADR 0042, decision 9), in ms; `undefined`
 * while it has not run.
 */
export function historyRetentionFromLog(): number | undefined {
  const opening = lastOpeningInLog();
  const ms = opening && /history retention after the start in (\d+) ms/.exec(opening.after)?.[1];
  return ms === undefined ? undefined : Number(ms);
}

/**
 * Measures the start of the app process the test service just started
 * and, after a pause without input, the memory of its process tree; logs
 * both with the other measurements (measurements.ts). `label` names the
 * library and the situation; `memory: false` measures the start only.
 */
export async function measureStartAndIdleMemory(label: string, options = { memory: true }): Promise<void> {
  const start = await coldStartMs();
  measured(
    `Cold start to input (${process.platform}, ${label}): ${start.ms.toFixed(0)} ms (target ≤ ${String(COLD_START_TARGET_MS)} ms; page loading from ${start.page.toFixed(0)} ms, library opening from ${start.library.toFixed(0)} ms, tree from ${start.tree.toFixed(0)} ms, Explorer from ${start.explorer.toFixed(0)} ms, tabs from ${start.session.toFixed(0)} ms)`,
  );
  measured(`Start in detail (${process.platform}, ${label}): ${start.details}`);
  const steps = openingStepsFromLog();
  if (steps !== undefined) {
    measured(`Opening the library in Rust (${process.platform}, ${label}): ${steps}`);
  }
  if (!(start.ms > 0 && start.ms < COLD_START_LIMIT_MS)) {
    throw new Error(`cold start ${start.ms.toFixed(0)} ms is outside 0 to ${String(COLD_START_LIMIT_MS)} ms`);
  }
  if (!options.memory) {
    return;
  }
  const elapsed = await browser.execute(() => {
    const mark = performance.getEntriesByName('pw:ready-for-input')[0];
    return performance.now() - (mark?.startTime ?? 0);
  });
  await browser.pause(Math.max(0, IDLE_AFTER_START_MS - elapsed));
  const retention = historyRetentionFromLog();
  if (retention !== undefined) {
    measured(`History retention after the start (${process.platform}, ${label}): ${String(retention)} ms`);
  }
  const memory = memorySummary(processTreeMemory(start.process.pid));
  measured(
    `Idle memory without LanguageTool (${process.platform}, ${label}, ${String(IDLE_AFTER_START_MS / 1000)} s after input was possible): ${memory.text} (target ≤ ${String(IDLE_MEMORY_TARGET_MB)} MB)`,
  );
  checkMemory(memory.ownMB);
}

/**
 * The memory of the running app after `idleMs` without input; for the
 * report, e.g. after the load tests. Logged only: the target is the idle
 * start, measured by `measureStartAndIdleMemory`.
 */
export async function measureMemory(label: string, idleMs = IDLE_AFTER_START_MS): Promise<void> {
  await browser.pause(idleMs);
  const memory = memorySummary(processTreeMemory(appProcess().pid));
  measured(
    `Memory without LanguageTool (${process.platform}, ${label}, after ${String(idleMs / 1000)} s without input): ${memory.text}`,
  );
}

function checkMemory(ownMB: number): void {
  if (ownMB > IDLE_MEMORY_LIMIT_MB) {
    throw new Error(`memory ${ownMB.toFixed(0)} MB is above ${String(IDLE_MEMORY_LIMIT_MB)} MB`);
  }
}
