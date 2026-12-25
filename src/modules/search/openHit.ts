/**
 * Opens a hit of the global search "an der Fundstelle" (section 19).
 *
 * * A document opens in its tab; the find bar searches the first marked
 *   word of the snippet and the first result is selected and scrolled to.
 * * A medium opens in its view; a PDF at the first page whose text holds
 *   the first marked word (Phase 18, ADR 0038), otherwise as it was.
 * * A subnet, and anything in the trash, is shown in the Explorer.
 */
import { useLocale } from '@/i18n';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useExplorer } from '@/modules/documents/explorerStore';
import { useFind } from '@/modules/editor/find/findStore';
import { getSession } from '@/modules/editor/session';
import { useStructure } from '@/modules/structure/structureStore';
import { buildIndex, pathTo } from '@/modules/structure/tree';
import { call } from '@/services/ipc';
import type { SearchHit } from '@/types/generated/SearchHit';
import { fold } from './wordFilter';

/** How long to wait for the editor of a document that is opening. */
const EDITOR_WAIT_MS = 3000;

/** The first marked word of a snippet, if any. */
export function firstHitText(hit: SearchHit): string | null {
  const part = hit.snippet.find((piece) => piece.hit && piece.text.trim() !== '');
  return part ? part.text.trim() : null;
}

/** The first page of a PDF whose text holds the first marked word of the hit. */
export async function hitPage(hit: SearchHit): Promise<number | null> {
  const term = firstHitText(hit);
  if (hit.kind !== 'pdf' || term === null) {
    return null;
  }
  const result = await call('media_text_pages', { id: hit.id });
  if (!result.ok) {
    return null;
  }
  const wanted = fold(term);
  return result.value.find((page) => fold(page.text).includes(wanted))?.page ?? null;
}

function showInExplorer(key: string, path: readonly string[] = []): void {
  useExplorer.getState().revealRow(key, path);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 16);
  });
}

/** Waits for the editor of `id`, then finds `term` in it. */
async function findInDocument(id: string, term: string): Promise<void> {
  const until = performance.now() + EDITOR_WAIT_MS;
  while (performance.now() < until) {
    const document = useWorkspace.getState().open[id];
    const session = getSession(id);
    if (document?.loaded && session) {
      useFind.getState().open(id, false, term);
      // Options of an earlier search in this document would miss the word.
      useFind.getState().change(id, { caseSensitive: false, wholeWord: false, regex: false });
      // The find bar runs the search when it renders.
      for (let frame = 0; frame < 30; frame += 1) {
        await nextFrame();
        if (session.searchResults().count > 0) {
          session.revealFirstResult();
          return;
        }
      }
      // The word is in the title, a tag or a subnet: a find bar without
      // results would only confuse. The search goes with it, or it would mark
      // what is typed later; the cursor goes back into the text.
      if (useFind.getState().bars[id]?.term === term) {
        const inBar = globalThis.document.activeElement?.closest('[data-testid="find-bar"]') != null;
        session.clearSearch();
        useFind.getState().close(id);
        if (inBar) {
          session.focus();
        }
      }
      return;
    }
    await nextFrame();
  }
}

export async function openHit(hit: SearchHit): Promise<void> {
  const media = hit.kind === 'image' || hit.kind === 'pdf' || hit.kind === 'attachment';
  if (hit.kind === 'subnet') {
    const { subnets } = useStructure.getState();
    const index = buildIndex(subnets, useLocale.getState().locale);
    const path = pathTo(index, hit.id).map((subnet) => subnet.id);
    showInExplorer(`s:${hit.id}`, path.slice(0, -1));
    return;
  }
  if (hit.deleted) {
    useExplorer.getState().toggleGroup('trash', true);
    showInExplorer(media ? `trash:m-${hit.id}` : `trash:${hit.id}`);
    return;
  }
  if (media) {
    useWorkspace.getState().openMedia(hit.id, await hitPage(hit));
    return;
  }
  const opened = await useWorkspace.getState().openDocument(hit.id);
  const term = firstHitText(hit);
  if (opened && term) {
    await findInDocument(hit.id, term);
  }
}
