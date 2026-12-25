import { useMedia } from '@/modules/media/mediaStore';
import { useWorkspace } from '@/modules/documents/workspaceStore';

/** The title of a document or medium, for the dialogs that work on both. */
export function useElementTitle(id: string | null): string {
  const document = useWorkspace((store) => store.documents.find((entry) => entry.id === id)?.title);
  const medium = useMedia((store) => store.media.find((entry) => entry.id === id)?.title);
  return document ?? medium ?? '';
}
