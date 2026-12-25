/**
 * The panels of the view tabs: the gallery and one per open medium. Like
 * document panels, all stay mounted once shown and only the active one is
 * visible, so a PDF keeps its page and zoom while another tab is in front.
 */
import { useState } from 'react';
import { panelElementId } from '@/modules/editor/DocumentEditor';
import type { ViewTab } from '@/modules/documents/workspaceStore';
import { MeshPanel } from '@/modules/mesh/MeshPanel';
import { Gallery } from './Gallery';
import { MediaView } from './MediaView';

interface MediaPanelsProps {
  tabs: readonly string[];
  views: Readonly<Record<string, ViewTab>>;
  active: string | null;
  tabElementId: (id: string) => string;
}

export function MediaPanels({ tabs, views, active, tabElementId }: MediaPanelsProps) {
  return (
    <>
      {tabs.map((id) => {
        const view = views[id];
        return view ? (
          <ViewPanel key={id} id={id} view={view} hidden={id !== active} labelledBy={tabElementId(id)} />
        ) : null;
      })}
    </>
  );
}

interface ViewPanelProps {
  id: string;
  view: ViewTab;
  hidden: boolean;
  labelledBy: string;
}

function ViewPanel({ id, view, hidden, labelledBy }: ViewPanelProps) {
  // Like a document tab (ADR 0036), a view restored behind others builds its
  // content when first shown; then it keeps it.
  const [shown, setShown] = useState(!hidden);
  if (!hidden && !shown) {
    setShown(true);
  }
  return (
    <section
      id={panelElementId(id)}
      role="tabpanel"
      aria-labelledby={labelledBy}
      hidden={hidden}
      className="absolute inset-0 flex min-h-0 flex-col bg-surface focus-visible:-outline-offset-2"
      data-view={view.kind}
    >
      {!shown ? null : view.kind === 'gallery' ? (
        <Gallery hidden={hidden} />
      ) : view.kind === 'mesh' ? (
        <MeshPanel hidden={hidden} />
      ) : (
        <MediaView view={view} hidden={hidden} />
      )}
    </section>
  );
}
