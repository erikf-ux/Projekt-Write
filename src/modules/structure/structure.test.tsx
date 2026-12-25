import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrompt } from '@/components/prompt/promptStore';
import { useLocale } from '@/i18n';
import { Explorer, EXPLORER_DRAG_TYPE } from '@/modules/documents/Explorer';
import { useExplorer } from '@/modules/documents/explorerStore';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useMedia } from '@/modules/media/mediaStore';
import { useUi } from '@/modules/settings/uiStore';
import type { DocumentSummary } from '@/types/generated/DocumentSummary';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import type { StructureState } from '@/types/generated/StructureState';
import type { StructureUpdate } from '@/types/generated/StructureUpdate';
import type { SubnetSummary } from '@/types/generated/SubnetSummary';
import { Breadcrumbs } from './Breadcrumbs';
import { useStructureDialogs } from './dialogStore';
import { SubnetDialog } from './SubnetDialog';
import { SubnetPicker } from './SubnetPicker';
import { TagManager } from './TagManager';
import { TagsDialog } from './TagsDialog';
import { addPlacements, useStructure, type Placement } from './structureStore';
import { buildIndex, lowestContrast, normalizeHex, pathLabel, subtree } from './tree';

const focusTextSession = vi.hoisted(() => vi.fn());
vi.mock(import('@/modules/editor/session'), async (original) => ({
  ...(await original()),
  focusTextSession,
}));

const P = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b31';
const R = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b32';
const W = '1f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b33';
const DOC = '2f8a9a4e-6c39-4d6b-9b7e-6c0f5d2a1b3c';

function subnet(id: string, name: string, parentId: string | null = null): SubnetSummary {
  return {
    id,
    name,
    description: '',
    color: 'green',
    parentId,
    createdAt: '2026-11-05T10:00:00.000Z',
    updatedAt: '2026-11-05T10:00:00.000Z',
  };
}

function doc(id: string, title: string): DocumentSummary {
  return {
    id,
    title,
    format: 'md',
    sizeBytes: 0,
    createdAt: '2026-11-05T10:00:00.000Z',
    updatedAt: '2026-11-05T10:00:00.000Z',
    originalName: null,
    favoritedAt: null,
    lastOpenedAt: null,
    archivedAt: null,
    deletedAt: null,
  };
}

const SUBNETS = [subnet(P, 'Projekte'), subnet(R, 'Roman', P), subnet(W, 'Wissen')];

function update(extra: Partial<StructureUpdate> = {}): StructureUpdate {
  return {
    subnets: SUBNETS,
    tags: [],
    documents: [],
    media: [],
    history: { undo: null, redo: null },
    step: null,
    subjectId: null,
    ...extra,
  };
}

function answered(): StructureState {
  return {
    subnets: SUBNETS,
    tags: [{ id: 't1', name: 'Entwurf', createdAt: '', updatedAt: '' }],
    // By position in SUBNETS and tags: W, R and 'Entwurf' (Phase 22).
    documents: { ids: [DOC], subnets: [[2, 1]], tags: [[0]] },
    media: { ids: [], subnets: [], tags: [] },
    history: { undo: null, redo: null },
  };
}

/** What `structure_state` answers; each answer is a copy, as from Rust. */
let structureState = answered;

const calls: { command: string; request: Record<string, unknown> }[] = [];
const initialWorkspace = useWorkspace.getState();

beforeEach(() => {
  calls.length = 0;
  structureState = answered;
  useLocale.setState({ locale: 'de' });
  mockIPC((command, args) => {
    const request = (args as { request?: Record<string, unknown> } | undefined)?.request ?? {};
    calls.push({ command, request });
    switch (command) {
      case 'structure_state':
        return structureState();
      case 'subnet_create':
        return update({
          step: { action: 'subnetCreate', subject: String(request['name']) },
          history: { undo: { action: 'subnetCreate', subject: String(request['name']) }, redo: null },
          subjectId: 'new',
        });
      case 'structure_undo':
        return update({
          step: { action: 'subnetCreate', subject: 'Neu' },
          history: { undo: null, redo: { action: 'subnetCreate', subject: 'Neu' } },
        });
      case 'subnet_move':
        if (request['parentId'] === R) {
          throw { code: 'SUBNET_CYCLE', messageKey: 'error.subnetCycle' };
        }
        return update({ step: { action: 'subnetMove', subject: 'Projekte' } });
      case 'document_move':
      case 'document_assign':
      case 'subnet_delete':
      case 'tag_merge':
      case 'document_untag':
        return update({ step: { action: 'documentMove', subject: 'Kapitel' } });
      case 'tag_rename':
        throw { code: 'TAG_NAME_TAKEN', messageKey: 'error.tagNameTaken', details: { existing: 't1' } };
      default:
        return null;
    }
  });
});

afterEach(() => {
  clearMocks();
  useStructure.getState().reset();
  useStructureDialogs.getState().close();
  useExplorer.getState().reset();
  useWorkspace.setState(initialWorkspace, true);
  useUi.setState({ notice: null });
  usePrompt.setState({ queue: [] });
});

describe('subnet tree helpers', () => {
  it('knows paths, subtrees and colours that reach 3:1 everywhere', () => {
    const index = buildIndex(SUBNETS, 'de');
    expect(pathLabel(index, R)).toBe('Projekte › Roman');
    expect([...subtree(index, P)].sort()).toEqual([P, R].sort());
    expect(normalizeHex(' #D9480F ')).toBe('#d9480f');
    expect(normalizeHex('red')).toBeNull();
    expect(lowestContrast('#d9480f')).toBeGreaterThanOrEqual(3);
    expect(lowestContrast('#ffffff')).toBeLessThan(3);
  });
});

describe('structure store', () => {
  it('reads subnets and tags of the start by their position (Phase 22)', () => {
    const byElement: Record<string, Placement> = {};
    const tags = [
      { id: 't0', name: 'Eins', createdAt: '', updatedAt: '' },
      { id: 't1', name: 'Zwei', createdAt: '', updatedAt: '' },
    ];
    addPlacements(
      byElement,
      { ids: ['a', 'b', 'c'], subnets: [[2, 0], [], [7, 1]], tags: [[1, 0], [0], [5]] },
      SUBNETS,
      tags,
    );
    expect(byElement).toEqual({
      a: { subnetIds: [W, P], tagIds: ['t1', 't0'] },
      b: { subnetIds: [], tagIds: ['t0'] },
      // A position outside the lists is left out.
      c: { subnetIds: [R], tagIds: [] },
    });
  });

  it('takes over what Rust answers and offers to undo every step', async () => {
    await useStructure.getState().load();
    expect(useStructure.getState().byElement[DOC]?.subnetIds).toEqual([W, R]);
    expect(useStructure.getState().byElement[DOC]?.tagIds).toEqual(['t1']);
    const result = await useStructure.getState().createSubnet({ name: 'Neu' });
    expect(result).toEqual({ id: 'new', error: null });
    const notice = useUi.getState().notice;
    expect(notice?.params?.['what']).toBe('Subnetz „Neu“ angelegt');
    expect(notice?.action?.labelKey).toBe('structure.undo');
    act(() => {
      notice?.action?.run();
    });
    await waitFor(() => {
      expect(calls.map((call) => call.command)).toContain('structure_undo');
    });
    await waitFor(() => {
      expect(useUi.getState().notice?.key).toBe('structure.undone');
    });
    expect(useStructure.getState().history.redo?.subject).toBe('Neu');
  });

  it('asks before deleting a subnet and passes the choice for its subnets', async () => {
    await useStructure.getState().load();
    const deleting = useStructure.getState().deleteSubnet(P);
    await waitFor(() => {
      expect(usePrompt.getState().queue).toHaveLength(1);
    });
    expect(usePrompt.getState().queue[0]?.request.params).toMatchObject({ name: 'Projekte', children: 1 });
    usePrompt.getState().answer('withChildren');
    await deleting;
    expect(calls.find((call) => call.command === 'subnet_delete')?.request).toEqual({
      id: P,
      withChildren: true,
    });
  });

  it('offers to merge when a tag is renamed to an existing name', async () => {
    await useStructure.getState().load();
    useStructure.setState({
      tags: [
        { id: 't1', name: 'Entwurf', createdAt: '', updatedAt: '' },
        { id: 't2', name: 'Skizze', createdAt: '', updatedAt: '' },
      ],
    });
    const renaming = useStructure.getState().renameTag('t2', 'entwurf');
    await waitFor(() => {
      expect(usePrompt.getState().queue).toHaveLength(1);
    });
    expect(usePrompt.getState().queue[0]?.request.params).toEqual({ source: 'Skizze', target: 'Entwurf' });
    usePrompt.getState().answer('merge');
    await renaming;
    expect(calls.find((call) => call.command === 'tag_merge')?.request).toEqual({
      sourceId: 't2',
      targetId: 't1',
    });
  });
});

describe('subnet dialog', () => {
  it('accepts an own colour only with 3:1 contrast in both designs', async () => {
    await useStructure.getState().load();
    useStructureDialogs.getState().openSubnet({ mode: 'create', parentId: null });
    render(<SubnetDialog />);
    fireEvent.change(screen.getByTestId('subnet-name'), { target: { value: 'Eigen' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Eigene Farbe' }));
    fireEvent.change(screen.getByTestId('subnet-color-hex'), { target: { value: '#fafafa' } });
    expect(screen.getByTestId('subnet-color-contrast').textContent).toContain('Zu wenig Kontrast');
    expect(screen.getByTestId<HTMLButtonElement>('subnet-save').disabled).toBe(true);
    fireEvent.change(screen.getByTestId('subnet-color-hex'), { target: { value: '#D9480F' } });
    expect(screen.getByTestId<HTMLButtonElement>('subnet-save').disabled).toBe(false);
    fireEvent.click(screen.getByTestId('subnet-save'));
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'subnet_create')?.request).toEqual({
        name: 'Eigen',
        color: '#d9480f',
        description: '',
      });
    });
  });
});

describe('subnet picker', () => {
  it('never offers a subnet below itself and moves to the chosen one', async () => {
    await useStructure.getState().load();
    useStructureDialogs.getState().openPicker({ mode: 'moveSubnet', subnetId: P });
    render(<SubnetPicker />);
    const list = screen.getByRole('listbox');
    const choices = [...list.querySelectorAll('[data-subnet-choice]')].map((entry) => entry.textContent);
    expect(choices).toEqual(['Oberste Ebene', 'Wissen']);
    fireEvent.click(within(list).getByText('Wissen'));
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'subnet_move')?.request).toEqual({ id: P, parentId: W });
    });
  });

  it('marks the primary subnet and moves a document with the keyboard', async () => {
    await useStructure.getState().load();
    useWorkspace.setState({ documents: [doc(DOC, 'Kapitel')] });
    useStructureDialogs.getState().openPicker({ mode: 'moveDocument', documentId: DOC });
    render(<SubnetPicker />);
    expect(screen.getByRole('option', { name: /Wissen/ }).textContent).toContain('primär');
    const search = screen.getByTestId('subnet-picker-search');
    fireEvent.change(search, { target: { value: 'roman' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'document_move')?.request).toEqual({
        id: DOC,
        subnetId: R,
      });
    });
  });
});

describe('subnet picker in a large library', () => {
  it('names a medium, keeps the current subnet in view and says how many are left out', () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    useStructure.setState({
      loaded: true,
      subnets: Array.from({ length: 130 }, (_, index) =>
        subnet(`s${String(index)}`, `Thema ${String(index)}`),
      ),
    });
    useMedia.setState({ media: [{ id: 'bild', title: 'Skizze' } as MediaSummary] });
    useStructureDialogs.getState().openPicker({ mode: 'assignDocument', documentId: 'bild' });
    render(<SubnetPicker />);
    expect(screen.getByRole('dialog').textContent).toContain('„Skizze“ zuordnen zu');
    expect(screen.getByText('30 weitere – tippen grenzt ein')).toBeTruthy();
    const search = screen.getByTestId('subnet-picker-search');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(scrolled.at(-1)).toBe(search.getAttribute('aria-activedescendant'));
    useMedia.setState({ media: [] });
  });
});

describe('tag dialogs', () => {
  const tag = (id: string, name: string) => ({ id, name, createdAt: '', updatedAt: '' });

  it('lists tags in the order of the language and merges only when asked to', async () => {
    useStructure.setState({
      loaded: true,
      // As Rust sends them: by code point.
      tags: [tag('a', 'Archiv'), tag('z', 'Zitat'), tag('u', 'Übung')],
    });
    useStructureDialogs.getState().openTagManager();
    render(<TagManager />);
    const names = [...document.querySelectorAll('[data-managed-tag]')].map((row) =>
      row.getAttribute('data-managed-tag'),
    );
    expect(names).toEqual(['a', 'u', 'z']);

    const archive = document.querySelector('[data-managed-tag="a"]') as HTMLElement;
    fireEvent.click(within(archive).getByText('Zusammenführen …'));
    const choice = screen.getByTestId('tag-merge-target');
    expect([...choice.querySelectorAll('option')].map((option) => option.textContent)).toEqual([
      'Tag wählen …',
      'Übung',
      'Zitat',
    ]);
    // The arrow keys change a closed list at once: that must not merge yet.
    fireEvent.change(choice, { target: { value: 'u' } });
    fireEvent.change(choice, { target: { value: 'z' } });
    expect(calls.some((call) => call.command === 'tag_merge')).toBe(false);
    fireEvent.click(within(archive).getByText('Abbrechen'));
    expect(screen.queryByTestId('tag-merge-target')).toBeNull();

    fireEvent.click(within(archive).getByText('Zusammenführen …'));
    fireEvent.change(screen.getByTestId('tag-merge-target'), { target: { value: 'z' } });
    fireEvent.click(within(archive).getByText('Zusammenführen'));
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'tag_merge')?.request).toEqual({
        sourceId: 'a',
        targetId: 'z',
      });
    });
  });

  it('names a medium and keeps the focus after taking a tag away', async () => {
    useStructure.setState({
      loaded: true,
      tags: [tag('t', 'Entwurf')],
      byElement: { bild: { subnetIds: [], tagIds: ['t'] } },
    });
    useMedia.setState({ media: [{ id: 'bild', title: 'Skizze' } as MediaSummary] });
    useStructureDialogs.getState().openTags('bild');
    render(<TagsDialog />);
    expect(screen.getByRole('dialog').textContent).toContain('Tags: Skizze');
    const remove = screen.getByRole('button', { name: 'Tag „Entwurf“ entfernen' });
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('tags-input'));
    });
    useMedia.setState({ media: [] });
  });
});

describe('breadcrumbs', () => {
  it('separate the title from "Nicht zugeordnet", as from a subnet', () => {
    render(<Breadcrumbs documentId="ohne-subnetz" title="Kapitel" />);
    const nav = screen.getByRole('navigation', { name: 'Pfad des Dokuments' });
    expect(nav.textContent).toContain('Nicht zugeordnet›Kapitel');
  });

  it('show the path of the primary subnet, the others and the tags', async () => {
    await useStructure.getState().load();
    render(<Breadcrumbs documentId={DOC} title="Kapitel" />);
    const nav = screen.getByRole('navigation', { name: 'Pfad des Dokuments' });
    expect(nav.textContent).toContain('Wissen›Kapitel');
    expect(screen.getByTestId('breadcrumbs-others').textContent).toContain('Roman');
    expect(screen.getByTestId('breadcrumbs-tags').textContent).toContain('#Entwurf');
    fireEvent.click(screen.getByText('Roman'));
    expect(useExplorer.getState().reveal?.key).toBe(`s:${R}`);
    expect(useExplorer.getState().expanded.has(P)).toBe(true);
  });
});

describe('Explorer with subnets', () => {
  function transfer(data: Record<string, string>) {
    return {
      types: Object.keys(data),
      getData: (type: string) => data[type] ?? '',
      setData: () => undefined,
      dropEffect: 'move',
      effectAllowed: 'all',
    };
  }

  it('moves and assigns by drag and drop and undoes with Ctrl+Z', async () => {
    await useStructure.getState().load();
    useWorkspace.setState({ documents: [doc(DOC, 'Kapitel')], listLoaded: true });
    useExplorer.getState().expandPath([P, R, W]);
    render(<Explorer onNewDocument={() => undefined} />);
    const tree = screen.getByRole('tree');
    // One document, two places; the further one carries a mark.
    const rows = tree.querySelectorAll(`[data-document="${DOC}"]`);
    expect(rows).toHaveLength(2);
    expect(tree.querySelector(`[data-subnet-member="${R}"][data-secondary]`)).not.toBeNull();

    const projects = tree.querySelector(`[data-subnet="${P}"]`) as HTMLElement;
    const data = transfer({ [EXPLORER_DRAG_TYPE]: JSON.stringify({ kind: 'document', id: DOC }) });
    fireEvent.dragOver(projects, { dataTransfer: data });
    fireEvent.drop(projects, { dataTransfer: data });
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'document_move')?.request).toEqual({
        id: DOC,
        subnetId: P,
      });
    });
    // jsdom has no DragEvent: the Ctrl key is set on the event by hand.
    const withControl = createEvent.drop(projects, { dataTransfer: data });
    Object.defineProperty(withControl, 'ctrlKey', { value: true });
    fireEvent(projects, withControl);
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'document_assign')?.request).toEqual({
        id: DOC,
        subnetId: P,
      });
    });
    // A subnet onto a subnet becomes its child (Rust refuses cycles).
    const wissen = tree.querySelector(`[data-subnet="${W}"]`) as HTMLElement;
    fireEvent.drop(wissen, {
      dataTransfer: transfer({ [EXPLORER_DRAG_TYPE]: JSON.stringify({ kind: 'subnet', id: P }) }),
    });
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'subnet_move')?.request).toEqual({ id: P, parentId: W });
    });
    // Into its own subnet: Rust refuses, and the Explorer says so (F-29).
    const roman = tree.querySelector(`[data-subnet="${R}"]`) as HTMLElement;
    fireEvent.drop(roman, {
      dataTransfer: transfer({ [EXPLORER_DRAG_TYPE]: JSON.stringify({ kind: 'subnet', id: P }) }),
    });
    await waitFor(() => {
      expect(useUi.getState().notice?.error?.code).toBe('SUBNET_CYCLE');
    });
    // Files from outside are not Explorer items.
    const before = calls.length;
    fireEvent.drop(wissen, { dataTransfer: transfer({ Files: '' }) });
    expect(calls.length).toBe(before);

    fireEvent.keyDown(tree, { key: 'z', ctrlKey: true });
    await waitFor(() => {
      expect(calls.map((call) => call.command)).toContain('structure_undo');
    });
  });

  it('gives a new document in a subnet a free title and the cursor', async () => {
    await useStructure.getState().load();
    const createDocument = vi.fn(() => Promise.resolve('neu'));
    useWorkspace.setState({
      documents: [doc('x', 'Unbenannt')],
      listLoaded: true,
      createDocument,
      active: null,
    });
    render(<Explorer onNewDocument={() => undefined} />);
    const roman = screen.getByRole('tree').querySelector(`[data-subnet="${W}"]`) as HTMLElement;
    fireEvent.contextMenu(roman);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Neues Dokument hier' }));
    await waitFor(() => {
      expect(calls.find((call) => call.command === 'document_assign')?.request).toEqual({
        id: 'neu',
        subnetId: W,
      });
    });
    expect(createDocument).toHaveBeenCalledWith('Unbenannt 2');
    await waitFor(() => {
      expect(focusTextSession).toHaveBeenCalledWith('neu');
    });
  });
});

describe('loading the structure again (REV-21)', () => {
  const values = () => {
    const { subnets, tags, byElement } = useStructure.getState();
    return { subnets, tags, byElement };
  };

  it('keeps the values when nothing changed, so that the Mesh does not load twice', async () => {
    structureState = () => structuredClone(answered());
    await useStructure.getState().load();
    const before = values();
    await useStructure.getState().load();
    const after = values();
    expect(after.subnets).toBe(before.subnets);
    expect(after.tags).toBe(before.tags);
    expect(after.byElement).toBe(before.byElement);
  });

  it.each<[string, Partial<StructureState>, 'subnets' | 'tags' | 'byElement']>([
    ['a renamed subnet', { subnets: [subnet(P, 'Werke'), ...SUBNETS.slice(1)] }, 'subnets'],
    [
      'a new tag',
      { tags: [...answered().tags, { id: 't2', name: 'Neu', createdAt: '', updatedAt: '' }] },
      'tags',
    ],
    ['another primary subnet', { documents: { ids: [DOC], subnets: [[1, 2]], tags: [[0]] } }, 'byElement'],
    ['one subnet less', { documents: { ids: [DOC], subnets: [[2]], tags: [[0]] } }, 'byElement'],
    ['a removed tag', { documents: { ids: [DOC], subnets: [[2, 1]], tags: [[]] } }, 'byElement'],
    ['another document', { documents: { ids: ['x'], subnets: [[2, 1]], tags: [[0]] } }, 'byElement'],
    ['a document less', { documents: { ids: [], subnets: [], tags: [] } }, 'byElement'],
    ['a medium more', { media: { ids: ['m'], subnets: [[0]], tags: [[]] } }, 'byElement'],
  ])('takes over %s', async (_, change, key) => {
    await useStructure.getState().load();
    const before = values();
    structureState = () => ({ ...answered(), ...change });
    await useStructure.getState().load();
    expect(values()[key]).not.toBe(before[key]);
    expect(values()[key]).not.toEqual(before[key]);
  });
});
