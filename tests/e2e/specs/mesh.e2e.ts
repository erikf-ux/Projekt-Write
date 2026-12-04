/**
 * The Mesh in the running app (Phase 11, rebuilt in Phase 15: one network
 * with physics on a canvas, ADR 0029): the whole network at once, the
 * physics settling by itself, keyboard operation (acceptance: "Das Mesh ist
 * auch per Tastatur bedienbar") with the list of neighbours, focusing a
 * node or a subnet without changing the zoom, zooming with a pinch
 * (Ctrl + wheel, as WebView2 delivers a touchpad pinch), dragging a node
 * to pin it with undo, connections with undo, a new layout that leaves
 * pinned nodes alone, suggestions that change nothing until accepted (a
 * rejected one does not come back) and the tag highlight. The data
 * comparison after a run is in Rust (tests/mesh.rs). Runs after
 * search.e2e.ts; closes the Mesh tab again so the session files after it
 * see the tabs they expect.
 */
import { $, browser, expect } from '@wdio/globals';
import { runFromPalette } from '../editing';
import { pinMainWindow } from '../session';

interface Graph {
  nodes: {
    id: string;
    kind: string;
    title: string;
    x: number | null;
    y: number | null;
    pinned: boolean;
    subnetIds: string[];
  }[];
  edges: { id: string; source: string; target: string; kind: string; connectionId: string | null }[];
}

async function invoke<T>(command: string, request: Record<string, unknown>): Promise<T> {
  return browser.execute(
    async (name: string, body: Record<string, unknown>) => {
      const internals = (
        window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }
      ).__TAURI_INTERNALS__;
      return internals.invoke(name, { request: body });
    },
    command,
    request,
  ) as Promise<T>;
}

const network = () => invoke<Graph>('mesh_graph', {});

async function announced(): Promise<string> {
  return $('[data-testid="mesh-announce"]').getText();
}

/** The id of the selected node (the panel beside the network). */
async function selectedNode(): Promise<string> {
  return browser.execute(
    () => document.querySelector('[data-testid="mesh-details"]')?.getAttribute('data-node') ?? '',
  );
}

async function surface(name: string): Promise<string> {
  return browser.execute(
    (key: string) => document.querySelector<HTMLElement>('[data-testid="mesh-surface"]')?.dataset[key] ?? '',
    name,
  );
}

async function settled(): Promise<void> {
  await browser.waitUntil(async () => (await surface('settled')) === 'true', {
    timeout: 30_000,
    timeoutMsg: 'the network did not settle',
  });
}

/** Where a node is on screen (client coordinates), from its stored place and the view. */
async function onScreen(id: string): Promise<{ x: number; y: number }> {
  const node = (await network()).nodes.find((candidate) => candidate.id === id);
  const view = {
    k: Number(await surface('zoom')),
    x: Number(await surface('viewX')),
    y: Number(await surface('viewY')),
  };
  const box = await browser.execute(() => {
    const rect = document.querySelector('[data-testid="mesh-surface"]')?.getBoundingClientRect();
    return { left: rect?.left ?? 0, top: rect?.top ?? 0 };
  });
  return {
    x: box.left + (node?.x ?? 0) * view.k + view.x,
    y: box.top + (node?.y ?? 0) * view.k + view.y,
  };
}

/** A drag on the canvas by synthetic pointer events, with Ctrl if asked. */
async function dragOnCanvas(
  from: { x: number; y: number },
  to: { x: number; y: number },
  keys: { ctrlKey?: boolean } = {},
): Promise<void> {
  await browser.execute(
    (a: { x: number; y: number }, b: { x: number; y: number }, ctrlKey: boolean) => {
      const canvas = document.querySelector('[data-testid="mesh-surface"]');
      const fire = (type: string, x: number, y: number, buttons: number) => {
        canvas?.dispatchEvent(
          new PointerEvent(type, {
            clientX: x,
            clientY: y,
            button: 0,
            buttons,
            ctrlKey,
            pointerId: 7,
            pointerType: 'mouse',
            bubbles: true,
            cancelable: true,
          }),
        );
      };
      fire('pointerdown', a.x, a.y, 1);
      for (let step = 1; step <= 10; step += 1) {
        fire('pointermove', a.x + ((b.x - a.x) * step) / 10, a.y + ((b.y - a.y) * step) / 10, 1);
      }
      fire('pointerup', b.x, b.y, 0);
    },
    from,
    to,
    keys.ctrlKey === true,
  );
}

/** Keyboard focus on the canvas, without a click that would hit a node. */
async function focusCanvas(): Promise<void> {
  await browser.execute(() => {
    document.querySelector<HTMLElement>('[data-testid="mesh-canvas"]')?.focus();
  });
}

/** Chooses a node with "Knoten finden", as a keyboard user would. */
async function find(title: string): Promise<void> {
  const field = $('[data-testid="mesh-find"]');
  await field.click();
  await field.clearValue();
  await field.setValue(title);
  await $(`[data-testid="mesh-find-list"] [role="option"]`).waitForDisplayed();
  await browser.keys('Enter');
  await focusCanvas();
}

const TEXT =
  'Der Leuchtturm steht auf der Klippe. Sein Licht dreht sich jede Nacht über das Meer, Schiffe sehen den Leuchtturm von weitem.';

describe('Mesh (Phase 11, one network since Phase 15)', () => {
  let subnet = '';
  let nord = '';
  let sued = '';
  let ost = '';

  before(async () => {
    await pinMainWindow();
    const created = await invoke<{ subjectId: string }>('subnet_create', { name: 'Küste' });
    subnet = created.subjectId;
    for (const [title, set] of [
      ['Leuchtturm Nord', (id: string) => (nord = id)],
      ['Leuchtturm Süd', (id: string) => (sued = id)],
      ['Leuchtturm Ost', (id: string) => (ost = id)],
    ] as const) {
      const document = await invoke<{ id: string }>('document_create', { title, format: 'md' });
      await invoke('document_save', { id: document.id, text: `${TEXT}\n` });
      await invoke('document_assign', { id: document.id, subnetId: subnet });
      await invoke('document_tag', { id: document.id, name: 'Licht' });
      set(document.id);
    }
  });

  it('opens with Ctrl+Shift+M, draws every element in one network and settles by itself', async () => {
    await browser.keys(['Control', 'Shift', 'm']);
    await $('[data-testid="mesh-surface"]').waitForDisplayed();
    const graph = await network();
    expect(graph.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([subnet, nord, sued, ost]));
    // No views any more: subnets and elements are nodes of the same network.
    expect(graph.nodes.find((node) => node.id === subnet)?.kind).toBe('subnet');
    await settled();
    await browser.waitUntil(async () => Number(await surface('nodes')) >= 4, {
      timeoutMsg: 'the network was not drawn',
    });
    // Settled, the layout was stored: the nodes keep their places.
    await browser.waitUntil(
      async () => (await network()).nodes.find((node) => node.id === nord)?.x !== null,
      { timeoutMsg: 'the settled layout was not stored' },
    );
  });

  it('moves through the network by keyboard; focusing a node or a subnet never changes the zoom', async () => {
    await focusCanvas();
    await browser.keys('ArrowRight');
    await browser.waitUntil(async () => (await selectedNode()) !== '', {
      timeoutMsg: 'no node selected by keyboard',
    });
    expect(await announced()).not.toBe('');
    // Zoomed in by a pinch: a touchpad pinch is Ctrl + wheel in WebView2.
    const before = Number(await surface('zoom'));
    const prevented = await browser.execute(() => {
      const canvas = document.querySelector<HTMLElement>('[data-testid="mesh-surface"]');
      const box = canvas?.getBoundingClientRect();
      let cancelled = true;
      for (let i = 0; i < 10; i += 1) {
        const event = new WheelEvent('wheel', {
          deltaY: -8,
          ctrlKey: true,
          clientX: (box?.left ?? 0) + 200,
          clientY: (box?.top ?? 0) + 150,
          bubbles: true,
          cancelable: true,
        });
        canvas?.dispatchEvent(event);
        cancelled &&= event.defaultPrevented;
      }
      return cancelled;
    });
    expect(prevented).toBe(true);
    // Three times the fingers since Phase 16 (ADR 0033): ten small steps
    // of 8 px zoom by e^2.4, about elevenfold (Phase 15: e^0.8, 2.2-fold).
    await browser.waitUntil(async () => Number(await surface('zoom')) > Math.min(before * 5, 5.9), {
      timeoutMsg: 'the pinch did not zoom strongly',
    });
    const zoom = await surface('zoom');
    // The page itself was not zoomed.
    expect(await browser.execute(() => window.visualViewport?.scale ?? 1)).toBe(1);

    // Found and chosen: selected, with its neighbours in the panel.
    await find('Leuchtturm Nord');
    await browser.waitUntil(async () => (await selectedNode()) === nord, { timeoutMsg: 'not found' });
    await $(`[data-testid="mesh-neighbours"] button[data-node="${subnet}"]`).waitForDisplayed({
      timeoutMsg: 'the subnet is not listed as a neighbour',
    });
    // F highlights the node with its neighbours; the zoom stays.
    await browser.keys('f');
    await browser.waitUntil(async () => (await surface('strong')) !== '', {
      timeoutMsg: 'nothing highlighted',
    });
    expect(await announced()).toMatch(/Nachbarn hervorgehoben|highlighted with its neighbours/);
    // The subnet, chosen in the toolbar: highlighted, panned to, same zoom.
    await browser.execute((id: string) => {
      const select = document.querySelector<HTMLSelectElement>('[data-testid="mesh-subnet"]');
      if (select) {
        select.value = id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, subnet);
    await browser.pause(500);
    expect(await surface('zoom')).toBe(zoom);
    await focusCanvas();
    await browser.keys('Escape');
    await browser.waitUntil(async () => (await surface('strong')) === '', {
      timeoutMsg: 'Escape did not clear the highlight',
    });
    expect(await surface('zoom')).toBe(zoom);
    // A neighbour in the list moves the selection there.
    await $(`[data-testid="mesh-neighbours"] button[data-node="${subnet}"]`).click();
    await browser.waitUntil(async () => (await selectedNode()) === subnet, {
      timeoutMsg: 'the neighbour was not selected',
    });
    expect(await surface('zoom')).toBe(zoom);
  });

  it('connects two documents by keyboard, removes the connection with Delete and undoes it', async () => {
    await find('Leuchtturm Nord');
    await browser.waitUntil(async () => (await selectedNode()) === nord);
    // C starts a connection; the other end is chosen; Enter connects.
    await browser.keys('c');
    await $('[data-testid="mesh-connecting"]').waitForDisplayed();
    await find('Leuchtturm Süd');
    await browser.waitUntil(async () => (await selectedNode()) === sued);
    await browser.keys('Enter');
    const connected = async () =>
      (await network()).edges.find(
        (edge) =>
          edge.kind === 'manual' &&
          [edge.source, edge.target].includes(nord) &&
          [edge.source, edge.target].includes(sued),
      );
    await browser.waitUntil(async () => (await connected()) !== undefined, { timeoutMsg: 'not connected' });

    // E selects a line of the node; Delete removes a confirmed one.
    let found = false;
    for (let step = 0; step < 6 && !found; step += 1) {
      await browser.keys('e');
      found = /^(Verbindung|Connection)/.test(await announced());
    }
    expect(found).toBe(true);
    await browser.keys('Delete');
    await browser.waitUntil(async () => (await connected()) === undefined, {
      timeoutMsg: 'Delete removed nothing',
    });
    // Ctrl+Z brings it back with its id.
    await browser.keys(['Control', 'z']);
    await browser.waitUntil(async () => (await connected()) !== undefined, {
      timeoutMsg: 'undo restored nothing',
    });
    // Shift+F10 opens the context menu of the selection; Escape closes it.
    await focusCanvas();
    await browser.keys(['Shift', 'F10']);
    const menu = $('[role="menu"]');
    await menu.waitForDisplayed({ timeoutMsg: 'no context menu by keyboard' });
    expect(await menu.getText()).toMatch(/hervorheben|Highlight|Verbindung entfernen|Remove connection/);
    await browser.keys('Escape');
    await menu.waitForExist({ reverse: true });
  });

  it('drags a node with the mouse: it stays there, pinned, until undone', async () => {
    await find('Leuchtturm Ost');
    await browser.waitUntil(async () => (await selectedNode()) === ost);
    await settled();
    // The pan to it is over.
    await browser.pause(500);
    // The ring over the selected node says where it is on screen.
    const ring = $('[data-testid="mesh-ring"]');
    await ring.waitForDisplayed();
    const box = await browser.execute(() => {
      const rect = document.querySelector('[data-testid="mesh-ring"]')?.getBoundingClientRect();
      return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 0, y: 0 };
    });
    const before = (await network()).nodes.find((node) => node.id === ost);
    const others = (await network()).nodes
      .filter((node) => node.id === nord || node.id === sued)
      .map((node) => `${node.id}:${String(node.x)},${String(node.y)}`)
      .sort();
    await browser
      .action('pointer', { parameters: { pointerType: 'mouse' } })
      .move({ x: Math.round(box.x), y: Math.round(box.y) })
      .down({ button: 0 })
      .move({ x: Math.round(box.x) + 10, y: Math.round(box.y) + 5, duration: 50 })
      .move({ x: Math.round(box.x) + 60, y: Math.round(box.y) + 40, duration: 200 })
      .up({ button: 0 })
      .perform();
    await browser.waitUntil(
      async () => (await network()).nodes.find((node) => node.id === ost)?.pinned === true,
      {
        timeoutMsg: 'the dragged node was not pinned',
      },
    );
    const after = (await network()).nodes.find((node) => node.id === ost);
    expect(after?.x).not.toBe(before?.x);
    // Only the dragged node moved (ADR 0033): the physics stayed at rest,
    // and the neighbours are where they were.
    expect(await surface('settled')).toBe('true');
    await browser.pause(800);
    expect(
      (await network()).nodes
        .filter((node) => node.id === nord || node.id === sued)
        .map((node) => `${node.id}:${String(node.x)},${String(node.y)}`)
        .sort(),
    ).toEqual(others);
    // Ctrl+Z: back where it was, free again.
    await focusCanvas();
    await browser.keys(['Control', 'z']);
    await browser.waitUntil(
      async () => (await network()).nodes.find((node) => node.id === ost)?.pinned === false,
      {
        timeoutMsg: 'undo did not release the node',
      },
    );
    // Free again, it may settle a little from there.
    const back = (await network()).nodes.find((node) => node.id === ost);
    expect(Math.abs((back?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(40);
  });

  it('connects two documents with Ctrl + drag; neither moves', async () => {
    await settled();
    const connection = async () =>
      (await network()).edges.find(
        (edge) =>
          edge.kind === 'manual' &&
          ((edge.source === ost && edge.target === sued) || (edge.source === sued && edge.target === ost)),
      );
    expect(await connection()).toBeUndefined();
    const places = async () =>
      (await network()).nodes
        .filter((node) => node.id === ost || node.id === sued)
        .map((node) => `${String(node.x)},${String(node.y)}`)
        .join(' ');
    const before = await places();
    await dragOnCanvas(await onScreen(ost), await onScreen(sued), { ctrlKey: true });
    await browser.waitUntil(async () => (await connection()) !== undefined, {
      timeoutMsg: 'Ctrl + drag did not connect',
    });
    await browser.pause(800);
    expect(await places()).toBe(before);
    // Undone again, so the later tests see the network as before.
    await focusCanvas();
    await browser.keys(['Control', 'z']);
    await browser.waitUntil(async () => (await connection()) === undefined, {
      timeoutMsg: 'undo did not remove the connection',
    });
  });

  it('drops a document on another subnet: it becomes its primary subnet', async () => {
    const other = await invoke<{ subjectId: string }>('subnet_create', { name: 'Hafen' });
    await settled();
    await browser.waitUntil(async () => (await network()).nodes.some((node) => node.id === other.subjectId), {
      timeoutMsg: 'the new subnet is not in the network',
    });
    await settled();
    // Everything in view (an earlier test zoomed in), and the new subnet's
    // place stored, so its place on screen is known.
    await $('[data-testid="mesh-fit"]').click();
    await browser.waitUntil(
      async () => (await network()).nodes.find((node) => node.id === other.subjectId)?.x != null,
      { timeoutMsg: 'the new subnet has no stored place' },
    );
    await browser.pause(400);
    const primary = async () => (await network()).nodes.find((node) => node.id === nord);
    await dragOnCanvas(await onScreen(nord), await onScreen(other.subjectId));
    await browser.waitUntil(async () => (await primary())?.subnetIds[0] === other.subjectId, {
      timeoutMsg: 'the subnet did not become the primary one',
    });
    // Still a member of the first subnet, which is no longer primary.
    expect((await primary())?.subnetIds).toEqual([other.subjectId, subnet]);
    // Back to the first subnet as primary for the later tests.
    await invoke('document_set_primary', { id: nord, subnetId: subnet });
  });

  it('lays the network out anew and leaves a pinned node where it is', async () => {
    await invoke('mesh_save_positions', { positions: [{ nodeId: nord, x: 4321, y: 1234, pinned: true }] });
    await settled();
    const place = async (id: string) => {
      const node = (await network()).nodes.find((candidate) => candidate.id === id);
      return `${String(node?.x)},${String(node?.y)}`;
    };
    const before = await place(sued);
    await $('[data-testid="mesh-layout"]').click();
    // Laid out anew and settled, the new places are stored (a small
    // network settles within a fraction of a second).
    await browser.waitUntil(async () => (await place(sued)) !== before, {
      timeoutMsg: 'the layout moved nothing',
    });
    await settled();
    const pinned = (await network()).nodes.find((node) => node.id === nord);
    expect(pinned).toMatchObject({ x: 4321, y: 1234, pinned: true });
    // Undo puts the stored places back.
    await focusCanvas();
    await browser.keys(['Control', 'z']);
    // (Free again, the node may settle a little from there.)
    const near = async () => {
      const [x0, y0] = before.split(',').map(Number);
      const [x1, y1] = (await place(sued)).split(',').map(Number);
      return Math.hypot((x1 ?? 0) - (x0 ?? 0), (y1 ?? 0) - (y0 ?? 0)) < 40;
    };
    const laidOut = await place(sued);
    await browser.waitUntil(near, { timeout: 10_000 }).catch(async () => {
      throw new Error(
        `undo did not put the layout back: before ${before}, laid out ${laidOut}, now ${await place(sued)}; notices: ${await browser.execute(
          () => document.querySelector('[role="status"], [aria-live]')?.textContent ?? '',
        )}`,
      );
    });
  });

  it('suggests similar documents; nothing changes until accepted, a rejected one stays away', async () => {
    const confirmed = async () =>
      (await network()).edges
        .filter((edge) => edge.connectionId !== null)
        .map((edge) => edge.id)
        .sort();
    const before = await confirmed();
    await $('[data-testid="mesh-suggestions-toggle"]').click();
    await $('[data-testid="mesh-suggestions"]').waitForDisplayed();
    await $('[data-testid="mesh-analyze"]').click();
    // Nord and Süd are connected (above): never suggested. Süd and Ost are.
    const item = $(`[data-testid="mesh-suggestion-list"] li[data-nodes~="${sued}"][data-nodes~="${ost}"]`);
    await item.waitForDisplayed({
      timeout: 30_000,
      timeoutMsg: 'the similar lighthouses were not suggested',
    });
    expect(
      await $(
        `[data-testid="mesh-suggestion-list"] li[data-nodes~="${nord}"][data-nodes~="${sued}"]`,
      ).isExisting(),
    ).toBe(false);
    expect(await item.getText()).toMatch(/Tags|Inhalt|tags|content/);
    // The run changed no connection.
    expect(await confirmed()).toEqual(before);
    // Rejected: gone, and a second run does not bring it back.
    await item.$('[data-testid="suggestion-reject"]').click();
    await item.waitForExist({ reverse: true });
    await $('[data-testid="mesh-analyze"]').click();
    await $('[data-testid="mesh-analyze"]').waitForEnabled({ timeout: 30_000 });
    await browser.pause(300);
    expect(await item.isExisting()).toBe(false);
    expect((await network()).edges.some((edge) => edge.kind === 'similarity')).toBe(false);
    // Accepted: a connection of its own kind.
    const next = $(`[data-testid="mesh-suggestion-list"] li[data-nodes~="${nord}"][data-nodes~="${ost}"]`);
    await next.waitForDisplayed({ timeoutMsg: 'Nord and Ost were not suggested' });
    await next.$('[data-testid="suggestion-accept"]').click();
    await browser.waitUntil(async () => (await network()).edges.some((edge) => edge.kind === 'similarity'), {
      timeoutMsg: 'the accepted suggestion made no connection',
    });
    await $('[data-testid="mesh-suggestions-toggle"]').click();
  });

  it('highlights the elements with a tag and dims the others (tags make no edges)', async () => {
    await invoke<{ id: string }>('document_create', { title: 'Hafenkran', format: 'md' });
    // Shown anew (another tab, then back), the Mesh reads subnets and tags again.
    await runFromPalette('media.gallery');
    await browser.keys(['Control', 'Shift', 'm']);
    await browser.waitUntil(
      () =>
        browser.execute(() =>
          [...document.querySelectorAll('[data-testid="mesh-tag"] option')].some(
            (option) => option.textContent === 'Licht',
          ),
        ),
      { timeoutMsg: 'the tag is not offered' },
    );
    const tag = await browser.execute(
      () =>
        [...document.querySelectorAll<HTMLOptionElement>('[data-testid="mesh-tag"] option')].find(
          (option) => option.textContent === 'Licht',
        )?.value,
    );
    expect(tag).toBeDefined();
    // The mouse off the network (a hovered node would show its neighbours
    // instead), nothing selected: only the tag decides.
    await $('[data-testid="mesh-tag"]').moveTo();
    await browser.execute(() => {
      document.querySelector<HTMLElement>('[data-testid="mesh-canvas"]')?.focus();
    });
    await browser.keys('Escape');
    await browser.waitUntil(async () => (await selectedNode()) === '', { timeoutMsg: 'still selected' });
    const choose = (value: string) =>
      browser.execute((wanted: string) => {
        const select = document.querySelector<HTMLSelectElement>('[data-testid="mesh-tag"]');
        if (select) {
          select.value = wanted;
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, value);
    await choose(tag ?? '');
    // The three lighthouses stand out, the rest is dimmed.
    await browser.waitUntil(async () => (await surface('strong')) === '3', {
      timeoutMsg: `the tag did not highlight its three elements (${await surface('strong')})`,
    });
    // Süd and Ost share the tag (their suggestion was rejected above): no
    // edge between them. Tags make no edges.
    const graph = await network();
    expect(
      graph.edges.some(
        (edge) => [edge.source, edge.target].includes(sued) && [edge.source, edge.target].includes(ost),
      ),
    ).toBe(false);
    // "keiner" again: nothing is dimmed.
    await choose('');
    await browser.waitUntil(async () => (await surface('strong')) === '', {
      timeoutMsg: `still highlighted: ${await surface('strong')} nodes, tag ${await browser.execute(
        () => document.querySelector<HTMLSelectElement>('[data-testid="mesh-tag"]')?.value ?? '?',
      )}, clear button ${String(await $('[data-testid="mesh-focus-clear"]').isExisting())}`,
    });
  });

  after(async () => {
    // Close the Mesh tab: the session files after this one count the tabs.
    await browser.execute(() => {
      document.querySelector<HTMLElement>('[data-testid="tabs"] [data-tab="view:mesh"] button')?.click();
    });
  });
});
