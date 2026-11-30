/**
 * The renderer of the Mesh (ADR 0029): one 2D canvas with the whole
 * network, its physics in a web worker, a minimap and zoom buttons. The
 * drawing and the pointer live in scene.ts; this component only creates
 * the scene, hands it the props and sizes it.
 *
 * `touch-action: none` on the canvas: touch gestures belong to the Mesh,
 * the webview neither scrolls nor zooms the page there.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { EXPLORER_DRAG_TYPE } from '@/modules/documents/Explorer';
import type { MeshRendererProps } from './renderer';
import { MeshScene } from './scene';

export function MeshCanvas(props: MeshRendererProps) {
  const t = useT();
  const wrapper = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const minimap = useRef<HTMLCanvasElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const scene = useRef<MeshScene | null>(null);
  const latest = useRef(props);

  // The scene reads the props of the last render (for its callbacks).
  useLayoutEffect(() => {
    latest.current = props;
  });

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) {
      return;
    }
    const created = new MeshScene(element, minimap.current, ring.current, () => latest.current);
    scene.current = created;
    created.update();
    latest.current.onReady(created.control());
    const box = wrapper.current;
    const measure = () => {
      if (box) {
        created.resize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
      }
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (box) {
      observer?.observe(box);
    }
    // The zoom of the interface changes the pixel ratio, not the size.
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      created.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    scene.current?.update();
  }, [
    props.graph,
    props.network,
    props.selected,
    props.selectedEdge,
    props.focus,
    props.memberships,
    props.connectFrom,
    props.restore,
    props.titleOf,
  ]);

  const zoom = (factor: number) => {
    scene.current?.control().zoomBy(factor);
  };

  return (
    <div
      ref={wrapper}
      className="relative h-full w-full overflow-hidden"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(EXPLORER_DRAG_TYPE)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'link';
        }
      }}
      onDrop={(event) => {
        const data = event.dataTransfer.getData(EXPLORER_DRAG_TYPE);
        if (!data) {
          return;
        }
        event.preventDefault();
        let item: { kind?: string; id?: string };
        try {
          item = JSON.parse(data) as { kind?: string; id?: string };
        } catch {
          return;
        }
        if (item.id && (item.kind === 'document' || item.kind === 'media')) {
          scene.current?.drop(item.id, event.clientX, event.clientY);
        }
      }}
    >
      <canvas
        ref={canvas}
        className="absolute inset-0 block h-full w-full"
        style={{ touchAction: 'none' }}
        data-testid="mesh-surface"
        aria-hidden
      />
      <div
        ref={ring}
        className="pointer-events-none absolute left-0 top-0 rounded-full outline-accent group-focus-visible:outline-2"
        style={{ display: 'none' }}
        data-testid="mesh-ring"
        aria-hidden
      />
      <canvas
        ref={minimap}
        className="absolute bottom-2 left-2 h-[110px] w-[160px] rounded border border-muted/40 bg-surface/90"
        style={{ touchAction: 'none' }}
        data-testid="mesh-minimap"
        aria-hidden
      />
      <div className="absolute bottom-2 right-2 flex flex-col overflow-hidden rounded border border-muted/40 bg-surface">
        <button
          type="button"
          className="p-1.5 hover:bg-muted/30"
          aria-label={t('mesh.zoomIn')}
          title={t('mesh.zoomIn')}
          data-testid="mesh-zoom-in"
          onClick={() => {
            zoom(1.25);
          }}
        >
          <Plus size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="p-1.5 hover:bg-muted/30"
          aria-label={t('mesh.zoomOut')}
          title={t('mesh.zoomOut')}
          data-testid="mesh-zoom-out"
          onClick={() => {
            zoom(0.8);
          }}
        >
          <Minus size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="p-1.5 hover:bg-muted/30"
          aria-label={t('mesh.fit')}
          title={t('mesh.fit')}
          data-testid="mesh-fit"
          onClick={() => {
            scene.current?.control().fit();
          }}
        >
          <Maximize size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}

export default MeshCanvas;
