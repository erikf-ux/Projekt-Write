/**
 * Opening the links of the writing surface (section 12, ADR 0032).
 *
 * * Internal links (`pwrite://<id>`, inserted with `[[`) and relative links
 *   that name a document of the library (`kapitel-2.md`, as imported
 *   Markdown has them) open as a tab of the app: in a new tab
 *   (`Ctrl + Klick`, middle click, "In neuem Tab öffnen") or in place of the
 *   current one ("Öffnen"). The current tab is replaced only once it is
 *   saved; otherwise the link opens in a new tab and nothing is lost.
 * * Media (`pwmedia://<id>`, a PDF on its page) open in their own tab.
 * * Web links (http, https, mailto) go to the system browser through Rust
 *   (`link_open`, which checks the address again). The app loads nothing.
 */
import { useWorkspace, hasUnsavedChanges } from '@/modules/documents/workspaceStore';
import { mediaById, useMedia } from '@/modules/media/mediaStore';
import { parseMediaReference } from '@/modules/media/mediaUrl';
import { useUi } from '@/modules/settings/uiStore';
import { call } from '@/services/ipc';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import { internalLinkTarget } from './schema/extensions';

export type LinkKind = 'internal' | 'relative' | 'media' | 'web' | 'anchor' | 'other';

/** What a link points to, from its address alone. */
export function linkKind(href: string): LinkKind {
  const value = href.trim();
  if (internalLinkTarget(value) !== null) {
    return 'internal';
  }
  if (parseMediaReference(value) !== null) {
    return 'media';
  }
  if (/^(?:https?:\/\/|mailto:)\S/i.test(value)) {
    return 'web';
  }
  if (value.startsWith('#')) {
    return 'anchor';
  }
  if (value !== '' && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) && !value.startsWith('//')) {
    return 'relative';
  }
  return 'other';
}

/** Whether a link can open as a tab of the app (and so also in a new one). */
export function opensAsDocument(kind: LinkKind): boolean {
  return kind === 'internal' || kind === 'relative';
}

const DOCUMENT_EXTENSIONS = /\.(?:md|markdown|txt|pwrite)$/i;

/**
 * The library document a relative link names: by the file name it was
 * imported with, else by its title (with or without `.md`, `.txt`,
 * `.pwrite`). Folders, `?query` and `#part` are ignored; only one match
 * counts, documents in the trash never.
 */
export function resolveRelativeLink(href: string, documents: readonly DocumentSummary[]): string | null {
  const path = href.trim().split(/[?#]/, 1)[0] ?? '';
  let name = path.split('/').filter(Boolean).at(-1) ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // An address with a stray `%` is compared as it is.
  }
  const wanted = name.toLowerCase();
  if (wanted === '') {
    return null;
  }
  const alive = documents.filter((document) => document.deletedAt === null);
  const unique = (matches: readonly DocumentSummary[]) =>
    matches.length === 1 ? (matches[0]?.id ?? null) : null;
  const byFile = alive.filter((document) => document.originalName?.toLowerCase() === wanted);
  if (byFile.length > 0) {
    return unique(byFile);
  }
  const title = wanted.replace(DOCUMENT_EXTENSIONS, '');
  return unique(alive.filter((document) => document.title.toLowerCase() === title));
}

/** The library document a link opens, or null (also for unknown ones). */
export function linkedDocument(href: string, documents: readonly DocumentSummary[]): string | null {
  const kind = linkKind(href);
  if (kind === 'internal') {
    return internalLinkTarget(href);
  }
  return kind === 'relative' ? resolveRelativeLink(href, documents) : null;
}

/** Where a document link opens. */
export type LinkTarget = 'newTab' | 'currentTab';

/**
 * Opens a link. `source` is the tab the link is in: "currentTab" replaces
 * it with the linked document.
 */
export async function openLink(href: string, target: LinkTarget, source: string | null): Promise<void> {
  const kind = linkKind(href);
  if (kind === 'media') {
    const medium = parseMediaReference(href.trim());
    if (!medium || !mediaById(useMedia.getState(), medium.id)) {
      useUi.getState().showNotice({ tone: 'error', key: 'editor.mediaGone' });
      return;
    }
    useWorkspace.getState().openMedia(medium.id, medium.page);
    return;
  }
  if (opensAsDocument(kind)) {
    const workspace = useWorkspace.getState();
    const id = linkedDocument(href, workspace.documents);
    const known = workspace.documents.find((document) => document.id === id);
    if (!id || !known || known.deletedAt !== null) {
      useUi.getState().showNotice({ tone: 'error', key: 'links.missing' });
      return;
    }
    await (target === 'currentTab' && source ? openInPlace(source, id) : workspace.openDocument(id));
    return;
  }
  if (kind === 'anchor') {
    // A part of this document: nothing to open.
    return;
  }
  const result = await call('link_open', { url: href.trim() });
  if (!result.ok) {
    useUi.getState().showNotice({ tone: 'error', key: 'error.linkOpenFailed', error: result.error });
  }
}

/**
 * Shows `id` in place of the tab `source`. A document that is open already
 * is only shown; a tab with unsaved changes stays and the document opens
 * beside it.
 */
async function openInPlace(source: string, id: string): Promise<boolean> {
  const workspace = useWorkspace.getState();
  if (source === id || workspace.open[id]) {
    return workspace.openDocument(id);
  }
  const saved = await workspace.flush(source);
  const current = useWorkspace.getState().open[source];
  if (!saved || !current || current.state !== 'saved' || hasUnsavedChanges(current)) {
    return useWorkspace.getState().openDocument(id);
  }
  const index = useWorkspace.getState().tabs.indexOf(source);
  if (!(await useWorkspace.getState().openDocument(id))) {
    return false;
  }
  useWorkspace.getState().moveTab(id, index);
  await useWorkspace.getState().closeTab(source);
  return true;
}
