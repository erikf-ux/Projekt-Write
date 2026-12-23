/**
 * Phase 7, "Der Explorer bleibt mit der Referenzbibliothek flüssig", first
 * half: provides the reference library (section 6; ADR 0010 and 0017) and
 * makes it the library of the next start. reference.e2e.ts measures there.
 *
 * Full size on every platform: 10,000 documents, 500 subnets, 1,000 tags.
 * Windows writes every file synchronously and needs about 100 s for it
 * (F-33). A library built by an earlier run with the same size is used
 * again.
 *
 * Runs after crash-recovered.e2e.ts; ends the app.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { browser, expect } from '@wdio/globals';
import { appDirs, referenceCache, referenceGenerator } from '../sandbox';
import { pinMainWindow, waitUntilAppEnded } from '../session';

/** The full reference library (section 6). */
const REFERENCE_DOCUMENTS = 10_000;
const REFERENCE_MEDIA = 5_000;
/** `GENERATOR_VERSION` in src-tauri/examples/reference_library/generate.rs. */
const REFERENCE_GENERATOR = 5;
const library = path.join(referenceCache, `reference-library-${String(REFERENCE_DOCUMENTS)}`);
/**
 * The copy a run opens. The app writes into a library (the text of the
 * PDFs it reads, new documents, versions), so the kept one stays as the
 * generator left it and every run starts from a fresh copy.
 */
const working = `${library}-run`;

/** Whether `library` holds a reference library of this size and seed (with media since Phase 8). */
function usable(): boolean {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(library, 'library.json'), 'utf8')) as {
      referenceLibrary?: { seed?: number; documents?: number; media?: number; generator?: number };
    };
    return (
      manifest.referenceLibrary?.seed === 2026 &&
      manifest.referenceLibrary.documents === REFERENCE_DOCUMENTS &&
      manifest.referenceLibrary.media === REFERENCE_MEDIA &&
      manifest.referenceLibrary.generator === REFERENCE_GENERATOR &&
      fs.existsSync(path.join(library, 'database', 'projectwrite.db'))
    );
  } catch {
    return false;
  }
}

/** Waits until every file under `folder` is on the disk. */
function flushToDisk(folder: string): void {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) {
      const fd = fs.openSync(path.join(entry.parentPath, entry.name), 'r+');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
  }
}

describe('Reference library for the Explorer (Phase 7)', () => {
  before(async () => {
    await pinMainWindow();
  });

  it('provides the reference library and opens it at the next start', async function () {
    this.timeout(1_200_000);
    if (!usable()) {
      if (!fs.existsSync(referenceGenerator)) {
        throw new Error(
          `${referenceGenerator} is missing; build it with "cargo build --manifest-path src-tauri/Cargo.toml --example reference_library"`,
        );
      }
      fs.mkdirSync(referenceCache, { recursive: true });
      // No shell: the arguments are passed as they are.
      const output = execFileSync(
        referenceGenerator,
        ['--out', library, '--documents', String(REFERENCE_DOCUMENTS), '--force'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
      );
      console.log(output.trim());
      expect(output).toMatch(new RegExp(`documents: +${String(REFERENCE_DOCUMENTS)} `));
    }
    expect(usable()).toBe(true);
    fs.rmSync(working, { recursive: true, force: true });
    fs.cpSync(library, working, { recursive: true });
    // Written to the disk before the app starts: otherwise the system writes
    // the copy back while the cold start is measured (CI run 154, 3 s more).
    flushToDisk(working);

    // The app ends; its configuration then names the reference library.
    await browser.closeWindow().catch((error: unknown) => {
      if (!String(error).includes('All window handles were removed')) {
        throw error;
      }
    });
    await waitUntilAppEnded();
    const file = path.join(appDirs, 'config', 'settings.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    settings['libraryPath'] = working;
    // The tabs belong to the other library.
    delete settings['session'];
    fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  });
});
