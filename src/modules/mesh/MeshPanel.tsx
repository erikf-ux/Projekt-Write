/**
 * The Mesh as a main view in its own tab (section 11, 15, ADR 0029): one
 * network, a toolbar (find, subnet, tag, filters), the canvas, a panel
 * with the selected node and its neighbours (the accessible way through
 * the network: real buttons, read by screen readers), a live region and
 * the keyboard (section 6: "Alle Funktionen per Tastatur").
 *
 * Keys on the canvas: arrows move the selection to the nearest node in
 * that direction, Enter opens (a subnet: highlights it), F highlights the
 * node with its neighbours, P pins or releases it, C starts a connection
 * (choose the other end, Enter), E selects the next line of the node,
 * Entf removes a selected confirmed connection, Escape clears connecting,
 * focus and selection in that order, + and - zoom, 0 shows everything, L
 * arranges anew (Shift: pinned nodes too), Ctrl+Z undoes, Shift+F10 or
 * the context menu key opens the menu. Focusing never changes the zoom;
 * the view only pans to what was chosen.
 */
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { type MessageKey, useT } from '@/i18n';
import { ContextMenu, type ContextMenuItem, type ContextMenuState } from '@/components/ContextMenu';
import { useWorkspace } from '@/modules/documents/workspaceStore';
import { useStructure } from '@/modules/structure/structureStore';
import { registries } from '@/extensions/registries';
import { wordFilter } from '@/modules/search/wordFilter';
import type { MeshNode } from '@/types/generated/MeshNode';
import type { MeshPosition } from '@/types/generated/MeshPosition';
import { hasFocus } from './highlight';
import { useMesh } from './meshStore';
import { buildNetwork, inSubnet, type Line } from './network';
import { MESH_RENDERER, type MeshCanvasControl } from './renderer';
import { nearest } from './spatial';
import { SuggestionsPanel } from './SuggestionsPanel';
import { useSuggestions } from './suggestionStore';
import { useUi } from '@/modules/settings/uiStore';

/** Neighbours listed in the panel at most. */
const NEIGHBOURS_SHOWN = 50;
/** Hits of "Knoten finden" at most. */
const FIND_HITS = 12;

export function MeshPanel({ hidden }: { hidden: boolean }) {
  // The renderer comes from the registry (ADR 0027); the entry and its
  // component stay the same for the life of the app.
  const MeshCanvas = registries.meshRenderers.require(MESH_RENDERER).component;
  const t = useT();
  const mesh = useMesh();
  const { graph, selected, selectedEdge, focus, filter, memberships } = mesh;
  const [control, setControl] = useState<MeshCanvasControl | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(0);
  const tags = useStructure((state) => state.tags);
  const suggestionsOpen = useSuggestions((state) => state.open);
  const toggleSuggestions = useSuggestions((state) => state.toggle);

  // Shown again, or the structure changed (Explorer, undo): drawn anew.
  const structureSubnets = useStructure((state) => state.subnets);
  const structureElements = useStructure((state) => state.byElement);
  useEffect(() => {
    if (!hidden) {
      void useMesh.getState().load();
    }
  }, [hidden, mesh.generation, structureSubnets, structureElements]);
  // Shown: subnets and tags fresh (imports and other windows change them).
  useEffect(() => {
    if (!hidden) {
      void useStructure.getState().load();
    }
  }, [hidden]);
  // L and Shift+L (also from the command palette) ask the canvas.
  const layoutRequest = mesh.layoutRequest;
  useEffect(() => {
    if (layoutRequest > 0) {
      control?.relayout();
    }
    // Only a new request lays out; a new control alone does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutRequest]);

  const network = useMemo(() => (graph ? buildNetwork(graph, filter) : null), [graph, filter]);

  const titleOf = useCallback((node: MeshNode) => node.title || t('document.untitled'), [t]);
  const zoomSpeed = useUi((state) => state.state?.settings.zoomSpeed ?? 1);

  const byId = useCallback(
    (id: string | null | undefined): MeshNode | undefined => {
      if (!id || !network) {
        return undefined;
      }
      const index = network.index.get(id);
      return index === undefined ? undefined : network.nodes[index];
    },
    [network],
  );

  const neighboursOf = useCallback(
    (id: string): MeshNode[] => {
      const index = network?.index.get(id);
      if (!network || index === undefined) {
        return [];
      }
      return (network.neighbours[index] ?? [])
        .map((other) => network.nodes[other])
        .filter((node): node is MeshNode => node !== undefined)
        .sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
    },
    [network, titleOf],
  );

  const announceNode = useCallback(
    (node: MeshNode | undefined) => {
      setAnnouncement(
        node
          ? t(`mesh.announce.${node.kind}` as MessageKey, {
              name: titleOf(node),
              count: node.count,
              neighbours: neighboursOf(node.id).length,
            })
          : '',
      );
    },
    [neighboursOf, t, titleOf],
  );

  const selectOne = useCallback(
    (id: string | null) => {
      useMesh.getState().select(id ? [id] : []);
      announceNode(byId(id));
      if (id) {
        control?.centerOn(id);
      }
    },
    [announceNode, byId, control],
  );

  const focusSubnet = useCallback(
    (id: string | null) => {
      useMesh.getState().setFocus({ subnet: id });
      const subnet = byId(id);
      const index = id ? network?.index.get(id) : undefined;
      if (subnet && network && index !== undefined) {
        const members = [...inSubnet(network, index)].map((i) => network.nodes[i]?.id ?? '');
        control?.showNodes(members);
        setAnnouncement(t('mesh.subnetAnnounce', { name: titleOf(subnet), count: subnet.count }));
      }
    },
    [byId, control, network, t, titleOf],
  );

  const toggleNodeFocus = useCallback(
    (node: MeshNode) => {
      const state = useMesh.getState();
      if (state.focus.node === node.id) {
        state.setFocus({ node: null });
        setAnnouncement(t('mesh.focusCleared'));
        return;
      }
      state.setFocus({ node: node.id });
      control?.centerOn(node.id);
      setAnnouncement(t('mesh.focusAnnounce', { name: titleOf(node) }));
    },
    [control, t, titleOf],
  );

  const open = useCallback(
    (node: MeshNode) => {
      if (node.kind === 'document') {
        void useWorkspace.getState().openDocument(node.id);
      } else if (node.kind === 'media') {
        useWorkspace.getState().openMedia(node.id);
      } else {
        focusSubnet(node.id);
      }
    },
    [focusSubnet],
  );

  const setPinned = useCallback(
    (node: MeshNode, pinned: boolean) => {
      const spot = control?.positions().find((position) => position.id === node.id);
      if (!spot) {
        return;
      }
      const before: MeshPosition[] =
        node.x === null || node.y === null
          ? []
          : [{ nodeId: node.id, x: node.x, y: node.y, pinned: node.pinned }];
      void useMesh
        .getState()
        .savePositions(
          [{ nodeId: node.id, x: Math.round(spot.x * 10) / 10, y: Math.round(spot.y * 10) / 10, pinned }],
          before,
        );
      setAnnouncement(t(pinned ? 'mesh.pinnedDone' : 'mesh.unpinnedDone'));
    },
    [control, t],
  );

  const startConnect = useCallback(
    (id: string) => {
      setConnectFrom(id);
      setAnnouncement(t('mesh.connectStart'));
    },
    [t],
  );

  const connect = useCallback((a: string, b: string) => {
    setConnectFrom(null);
    void useMesh.getState().connect(a, b);
  }, []);

  const unassign = useCallback((elementId: string, subnetId: string) => {
    void useStructure
      .getState()
      .unassign(elementId, subnetId)
      .then(() => useMesh.getState().load());
  }, []);

  const nodeMenu = useCallback(
    (node: MeshNode, x: number, y: number) => {
      const items: ContextMenuItem[] = [];
      if (node.kind === 'document' || node.kind === 'media') {
        items.push({
          id: 'open',
          label: t('mesh.menu.open'),
          onSelect: () => {
            open(node);
          },
        });
      } else {
        items.push({
          id: 'subnet',
          label: t('mesh.menu.focusSubnet'),
          onSelect: () => {
            focusSubnet(node.id);
          },
        });
      }
      items.push(
        {
          id: 'focus',
          label: useMesh.getState().focus.node === node.id ? t('mesh.menu.focusOff') : t('mesh.menu.focus'),
          onSelect: () => {
            toggleNodeFocus(node);
          },
        },
        {
          id: 'connect',
          label: t('mesh.menu.connect'),
          onSelect: () => {
            startConnect(node.id);
          },
        },
        {
          id: 'pin',
          label: node.pinned ? t('mesh.menu.unpin') : t('mesh.menu.pin'),
          onSelect: () => {
            setPinned(node, !node.pinned);
          },
        },
      );
      // Section 15: "Das Entfernen aus einem Subnetz läuft über das Kontextmenü."
      if (node.kind !== 'subnet') {
        for (const subnetId of node.subnetIds) {
          const subnet = byId(subnetId);
          if (subnet) {
            items.push({
              id: `unassign:${subnetId}`,
              label: t('mesh.menu.unassign', { name: titleOf(subnet) }),
              onSelect: () => {
                unassign(node.id, subnetId);
              },
            });
          }
        }
      }
      setMenu({ x, y, items, label: t('mesh.menu.label') });
    },
    [byId, focusSubnet, open, setPinned, startConnect, t, titleOf, toggleNodeFocus, unassign],
  );

  const edgeMenu = useCallback(
    (line: Line, x: number, y: number) => {
      if (!network) {
        return;
      }
      const items: ContextMenuItem[] = [];
      const source = network.nodes[line.source];
      const target = network.nodes[line.target];
      const connection = line.connectionId;
      if (connection) {
        items.push({
          id: 'remove',
          label: t('mesh.menu.remove'),
          onSelect: () => void useMesh.getState().disconnect(connection),
        });
      } else if (line.kind === 'membership' && source && target && source.kind !== 'subnet') {
        // Derived from the assignment: changed there (section 15).
        items.push({
          id: 'unassign',
          label: t('mesh.menu.unassign', { name: titleOf(target) }),
          onSelect: () => {
            unassign(source.id, target.id);
          },
        });
      } else if (source && source.kind !== 'subnet') {
        // A reference: changed in the text it comes from.
        items.push({
          id: 'source',
          label: t('mesh.menu.openSource', { name: titleOf(source) }),
          onSelect: () => {
            open(source);
          },
        });
      }
      if (items.length > 0) {
        setMenu({ x, y, items, label: t('mesh.menu.label') });
      }
    },
    [network, open, t, titleOf, unassign],
  );

  const current = selected[0] ?? null;
  const currentNode = byId(current);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!network || event.target !== event.currentTarget) {
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      void mesh.undo();
      return;
    }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      const lineIndex = selectedEdge === null ? undefined : network.lineIndex.get(selectedEdge);
      const line = lineIndex === undefined ? undefined : network.lines[lineIndex];
      if (line) {
        edgeMenu(line, box.left + box.width / 2, box.top + box.height / 2);
      } else if (currentNode) {
        nodeMenu(currentNode, box.left + box.width / 2, box.top + box.height / 2);
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        event.preventDefault();
        const drawn = control?.positions() ?? [];
        if (!current) {
          selectOne(network.nodes[0]?.id ?? null);
          return;
        }
        const from = drawn.find((node) => node.id === current);
        const next = from
          ? nearest(
              from,
              event.key,
              drawn.filter((node) => node.id !== current),
            )
          : null;
        if (next) {
          selectOne(next);
        }
        return;
      }
      case 'Enter': {
        event.preventDefault();
        if (connectFrom && current && current !== connectFrom) {
          connect(connectFrom, current);
          return;
        }
        if (currentNode) {
          open(currentNode);
        }
        return;
      }
      case 'f':
      case 'F':
        if (currentNode) {
          event.preventDefault();
          toggleNodeFocus(currentNode);
        }
        return;
      case 'p':
      case 'P':
        if (currentNode) {
          event.preventDefault();
          setPinned(currentNode, !currentNode.pinned);
        }
        return;
      case 'c':
      case 'C':
        if (current) {
          event.preventDefault();
          startConnect(current);
        }
        return;
      case 'e':
      case 'E': {
        const index = current ? network.index.get(current) : undefined;
        if (index === undefined) {
          return;
        }
        event.preventDefault();
        const touching = (network.linesOf[index] ?? [])
          .map((i) => network.lines[i])
          .filter((line): line is Line => line !== undefined && (memberships || line.kind !== 'membership'));
        if (touching.length === 0) {
          return;
        }
        const at = touching.findIndex((line) => line.id === selectedEdge);
        const line = touching[(at + 1) % touching.length];
        if (line) {
          mesh.selectEdge(line.id);
          const other = network.nodes[line.source === index ? line.target : line.source];
          setAnnouncement(
            `${t(`mesh.edge.${line.kind}` as MessageKey)}${other ? `: ${titleOf(other)}` : ''}${
              line.connectionId ? '' : ` – ${t('mesh.derived')}`
            }`,
          );
        }
        return;
      }
      case 'Delete': {
        const lineIndex = selectedEdge === null ? undefined : network.lineIndex.get(selectedEdge);
        const line = lineIndex === undefined ? undefined : network.lines[lineIndex];
        if (line?.connectionId) {
          event.preventDefault();
          void mesh.disconnect(line.connectionId);
        } else if (line) {
          setAnnouncement(t('mesh.derivedCannotDelete'));
        }
        return;
      }
      case 'Escape':
        if (connectFrom) {
          setConnectFrom(null);
          setAnnouncement('');
        } else if (hasFocus(focus)) {
          mesh.clearFocus();
          setAnnouncement(t('mesh.focusCleared'));
        } else {
          mesh.select([]);
        }
        return;
      case 'l':
      case 'L':
        event.preventDefault();
        void mesh.autoLayout(event.shiftKey);
        return;
      case '+':
        control?.zoomBy(1.25);
        return;
      case '-':
        control?.zoomBy(0.8);
        return;
      case '0':
        control?.fit();
        return;
      default:
    }
  };

  const subnets = useMemo(
    () =>
      (network?.nodes ?? [])
        .filter((node) => node.kind === 'subnet')
        .sort((a, b) => titleOf(a).localeCompare(titleOf(b))),
    [network, titleOf],
  );

  const hits = useMemo(() => {
    if (query.trim() === '' || !network) {
      return [];
    }
    const matches = wordFilter(query);
    const found: MeshNode[] = [];
    for (const node of network.nodes) {
      if (matches(titleOf(node))) {
        found.push(node);
        if (found.length >= FIND_HITS) {
          break;
        }
      }
    }
    return found;
  }, [network, query, titleOf]);

  const neighbours = current ? neighboursOf(current) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="mesh">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-muted/40 px-2 py-1 text-xs">
        <div className="relative">
          <input
            type="search"
            className="w-44 rounded border border-muted/40 bg-surface px-1.5 py-0.5"
            placeholder={t('mesh.find')}
            aria-label={t('mesh.find')}
            role="combobox"
            aria-expanded={hits.length > 0}
            // Only while the list is there: aria-controls must name an element.
            {...(hits.length > 0 ? { 'aria-controls': 'pw-mesh-find-list' } : {})}
            aria-autocomplete="list"
            {...(hits[hit] ? { 'aria-activedescendant': `pw-mesh-find-${String(hit)}` } : {})}
            data-testid="mesh-find"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHit(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setHit((value) => Math.min(value + 1, Math.max(0, hits.length - 1)));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setHit((value) => Math.max(0, value - 1));
              } else if (event.key === 'Enter') {
                const node = hits[hit];
                if (node) {
                  event.preventDefault();
                  setQuery('');
                  selectOne(node.id);
                }
              } else if (event.key === 'Escape') {
                setQuery('');
              }
            }}
          />
          {query.trim() !== '' && hits.length === 0 ? (
            <p
              role="status"
              className="absolute left-0 top-full z-20 mt-1 w-72 rounded border border-muted/40 bg-surface px-2 py-1.5 text-muted shadow"
              data-testid="mesh-find-none"
            >
              {t('mesh.findNone')}
            </p>
          ) : null}
          {hits.length > 0 ? (
            <ul
              id="pw-mesh-find-list"
              role="listbox"
              aria-label={t('mesh.find')}
              className="absolute left-0 top-full z-20 mt-1 max-h-72 w-72 overflow-auto rounded border border-muted/40 bg-surface py-1 shadow"
              data-testid="mesh-find-list"
            >
              {hits.map((node, i) => (
                <li
                  key={node.id}
                  id={`pw-mesh-find-${String(i)}`}
                  role="option"
                  aria-selected={i === hit}
                  className={`cursor-pointer truncate px-2 py-1 ${i === hit ? 'bg-accent/20' : ''}`}
                  data-node={node.id}
                  onMouseDown={(event) => {
                    // Keeps the focus in the field.
                    event.preventDefault();
                  }}
                  onClick={() => {
                    setQuery('');
                    selectOne(node.id);
                  }}
                >
                  {titleOf(node)}
                  <span className="ml-1 text-muted">{t(`mesh.kind.${node.kind}` as MessageKey)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <label className="flex items-center gap-1">
          {t('mesh.subnetFocus')}
          <select
            className="max-w-40 rounded border border-muted/40 bg-surface px-1"
            data-testid="mesh-subnet"
            value={focus.subnet ?? ''}
            onChange={(event) => {
              focusSubnet(event.target.value === '' ? null : event.target.value);
            }}
          >
            <option value="">{t('mesh.subnetNone')}</option>
            {subnets.map((subnet) => (
              <option key={subnet.id} value={subnet.id}>
                {titleOf(subnet)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          {t('mesh.highlightTag')}
          <select
            className="max-w-40 rounded border border-muted/40 bg-surface px-1"
            data-testid="mesh-tag"
            value={focus.tag ?? ''}
            onChange={(event) => {
              mesh.setFocus({ tag: event.target.value === '' ? null : event.target.value });
            }}
          >
            <option value="">{t('mesh.highlightNone')}</option>
            {tags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tag.name}
              </option>
            ))}
          </select>
        </label>
        {focus.node !== null ? (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={focus.depth === 2}
              data-testid="mesh-depth"
              onChange={(event) => {
                mesh.setFocus({ depth: event.target.checked ? 2 : 1 });
              }}
            />
            {t('mesh.depth2')}
          </label>
        ) : null}
        {hasFocus(focus) ? (
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-muted/30"
            data-testid="mesh-focus-clear"
            onClick={() => {
              mesh.clearFocus();
              setAnnouncement(t('mesh.focusCleared'));
            }}
          >
            {t('mesh.focusClear')}
          </button>
        ) : null}
        <fieldset className="flex items-center gap-2">
          <legend className="sr-only">{t('mesh.filter.label')}</legend>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={filter.media}
              data-testid="mesh-filter-media"
              onChange={(event) => {
                mesh.setFilter({ media: event.target.checked });
              }}
            />
            {t('mesh.filter.media')}
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={filter.archived}
              data-testid="mesh-filter-archived"
              onChange={(event) => {
                mesh.setFilter({ archived: event.target.checked });
              }}
            />
            {t('mesh.filter.archived')}
          </label>
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={memberships}
              data-testid="mesh-filter-memberships"
              onChange={(event) => {
                mesh.setMemberships(event.target.checked);
              }}
            />
            {t('mesh.filter.memberships')}
          </label>
        </fieldset>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-muted/30"
            data-testid="mesh-suggestions-toggle"
            aria-pressed={suggestionsOpen}
            onClick={toggleSuggestions}
          >
            {t('mesh.suggestions')}
          </button>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 hover:bg-muted/30 disabled:opacity-50"
            data-testid="mesh-layout"
            disabled={!graph}
            onClick={() => void mesh.autoLayout(false)}
          >
            {t('mesh.layout')}
          </button>
        </div>
        {graph && graph.hidden > 0 ? (
          <span className="text-warning" data-testid="mesh-hidden" role="status">
            {t('mesh.hidden', { count: graph.hidden })}
          </span>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          className="group relative min-h-0 min-w-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-accent"
          tabIndex={0}
          role="application"
          aria-label={t('mesh.canvas')}
          aria-describedby="pw-mesh-help"
          data-testid="mesh-canvas"
          onKeyDown={onKeyDown}
        >
          {graph && network ? (
            <Suspense fallback={<p className="p-4 text-sm text-muted">{t('mesh.loading')}</p>}>
              <MeshCanvas
                graph={graph}
                network={network}
                selected={selected}
                selectedEdge={selectedEdge}
                focus={focus}
                memberships={memberships}
                connectFrom={connectFrom}
                restore={mesh.restore}
                zoomSpeed={zoomSpeed}
                titleOf={titleOf}
                onSelect={(ids) => {
                  mesh.select(ids);
                  announceNode(byId(ids[0]));
                }}
                onSelectEdge={mesh.selectEdge}
                onOpen={open}
                onMoved={(positions, before) => void mesh.savePositions(positions, before)}
                onSettled={(positions) => void mesh.saveLayout(positions)}
                onConnect={connect}
                onDropOnSubnet={(elementId, subnetId) => {
                  // Dropped on a subnet: a member of it, and it is the primary
                  // subnet, so the colour is that of the subnet (ADR 0033).
                  void (async () => {
                    const structure = useStructure.getState();
                    const member = byId(elementId)?.subnetIds.includes(subnetId) === true;
                    const failed = member ? null : await structure.assign(elementId, subnetId);
                    if (failed === null) {
                      await structure.setPrimary(elementId, subnetId);
                    }
                    await useMesh.getState().load();
                  })();
                }}
                onDropElement={(elementId) => {
                  if (network.index.has(elementId)) {
                    selectOne(elementId);
                  }
                }}
                onNodeMenu={nodeMenu}
                onEdgeMenu={edgeMenu}
                onReady={setControl}
              />
            </Suspense>
          ) : (
            <p className="p-4 text-sm text-muted">
              {mesh.error ? t(mesh.error.messageKey as MessageKey) : t('mesh.loading')}
            </p>
          )}
        </div>
        {currentNode ? (
          <aside
            className="flex w-64 shrink-0 flex-col gap-2 overflow-auto border-l border-muted/40 bg-sidebar p-2 text-xs"
            aria-label={t('mesh.details')}
            data-testid="mesh-details"
            data-node={currentNode.id}
          >
            <div>
              <p className="break-words font-semibold">{titleOf(currentNode)}</p>
              <p className="text-muted">
                {t(`mesh.kind.${currentNode.kind}` as MessageKey)}
                {currentNode.kind === 'subnet' ? ` · ${t('mesh.count', { count: currentNode.count })}` : ''}
                {currentNode.pinned ? ` · ${t('mesh.pinned')}` : ''}
              </p>
              {currentNode.kind !== 'subnet' ? (
                <p className="text-muted">
                  {currentNode.subnetIds.length > 0
                    ? t('mesh.inSubnets', {
                        names: currentNode.subnetIds
                          .map((id) => byId(id))
                          .filter((node): node is MeshNode => node !== undefined)
                          .map(titleOf)
                          .join(', '),
                      })
                    : t('mesh.noSubnet')}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className="rounded border border-muted/40 px-1.5 py-0.5 hover:bg-muted/30"
                data-testid="mesh-details-open"
                onClick={() => {
                  open(currentNode);
                }}
              >
                {currentNode.kind === 'subnet' ? t('mesh.menu.focusSubnet') : t('mesh.menu.open')}
              </button>
              <button
                type="button"
                className="rounded border border-muted/40 px-1.5 py-0.5 hover:bg-muted/30"
                aria-pressed={focus.node === currentNode.id}
                data-testid="mesh-details-focus"
                onClick={() => {
                  toggleNodeFocus(currentNode);
                }}
              >
                {t('mesh.menu.focus')}
              </button>
              <button
                type="button"
                className="rounded border border-muted/40 px-1.5 py-0.5 hover:bg-muted/30"
                data-testid="mesh-details-connect"
                onClick={() => {
                  startConnect(currentNode.id);
                }}
              >
                {t('mesh.menu.connect')}
              </button>
              <button
                type="button"
                className="rounded border border-muted/40 px-1.5 py-0.5 hover:bg-muted/30"
                data-testid="mesh-details-pin"
                onClick={() => {
                  setPinned(currentNode, !currentNode.pinned);
                }}
              >
                {currentNode.pinned ? t('mesh.menu.unpin') : t('mesh.menu.pin')}
              </button>
            </div>
            <section aria-label={t('mesh.neighbours', { count: neighbours.length })}>
              <h3 className="mb-1 font-semibold">{t('mesh.neighbours', { count: neighbours.length })}</h3>
              {neighbours.length === 0 ? (
                <p className="text-muted">{t('mesh.noNeighbours')}</p>
              ) : (
                <ul className="flex flex-col" data-testid="mesh-neighbours">
                  {neighbours.slice(0, NEIGHBOURS_SHOWN).map((node) => (
                    <li key={node.id}>
                      <button
                        type="button"
                        className="w-full truncate rounded px-1 py-0.5 text-left hover:bg-muted/30"
                        data-node={node.id}
                        onClick={() => {
                          if (connectFrom && connectFrom !== node.id) {
                            connect(connectFrom, node.id);
                          } else {
                            selectOne(node.id);
                          }
                        }}
                      >
                        {titleOf(node)}
                        <span className="ml-1 text-muted">{t(`mesh.kind.${node.kind}` as MessageKey)}</span>
                      </button>
                    </li>
                  ))}
                  {neighbours.length > NEIGHBOURS_SHOWN ? (
                    <li className="px-1 text-muted">
                      {t('mesh.neighboursMore', { count: neighbours.length - NEIGHBOURS_SHOWN })}
                    </li>
                  ) : null}
                </ul>
              )}
            </section>
          </aside>
        ) : null}
        {suggestionsOpen ? <SuggestionsPanel /> : null}
      </div>
      <p id="pw-mesh-help" className="sr-only">
        {t('mesh.help')}
      </p>
      <p className="sr-only" aria-live="polite" data-testid="mesh-announce">
        {announcement}
      </p>
      {menu ? (
        <ContextMenu
          {...menu}
          onClose={() => {
            setMenu(null);
          }}
        />
      ) : null}
      {connectFrom ? (
        <p className="border-t border-muted/40 px-2 py-1 text-xs" role="status" data-testid="mesh-connecting">
          {t('mesh.connectStart')}
        </p>
      ) : null}
    </div>
  );
}
