/**
 * The context menu of a medium: the same entries in the Explorer and in the
 * gallery. What it offers depends on where the medium is shown.
 */
import type { ContextMenuItem } from '@/components/ContextMenu';
import type { useT } from '@/i18n';
import { useMedia } from '@/modules/media/mediaStore';
import { useUi } from '@/modules/settings/uiStore';
import { useStructureDialogs } from '@/modules/structure/dialogStore';
import { useStructure } from '@/modules/structure/structureStore';
import type { CommandError } from '@/types/generated/CommandError';
import type { MediaSummary } from '@/types/generated/MediaSummary';
import { useWorkspace } from './workspaceStore';

/** Shows what went wrong in a structural action started from a menu. */
export function report(result: Promise<CommandError | null>): void {
  void result.then((error) => {
    if (error) {
      useUi.getState().showNotice({ tone: 'error', key: 'structure.failed', error });
    }
  });
}

interface Place {
  /** The subnet the medium is listed in, if any. */
  subnet?: { id: string; name: string; secondary: boolean };
  inTrash?: boolean;
}

export function mediaMenuItems(
  medium: MediaSummary,
  t: ReturnType<typeof useT>,
  { subnet, inTrash = false }: Place = {},
): ContextMenuItem[] {
  const media = useMedia.getState;
  const structure = useStructure.getState;
  const dialogs = useStructureDialogs.getState;
  if (inTrash) {
    return [
      { id: 'restore', label: t('explorer.restore'), onSelect: () => void media().restore(medium.id) },
      { id: 'purge', label: t('explorer.purge'), onSelect: () => void media().purge(medium.id) },
    ];
  }
  const favorite = medium.favoritedAt !== null;
  const archived = medium.archivedAt !== null;
  const items: ContextMenuItem[] = [
    {
      id: 'open',
      label: t('explorer.media.open'),
      onSelect: () => {
        useWorkspace.getState().openMedia(medium.id);
      },
    },
    {
      id: 'openExternal',
      label: t('media.view.openExternal'),
      onSelect: () => void media().openExternal(medium.id),
    },
    {
      id: 'favorite',
      label: favorite ? t('explorer.unfavorite') : t('explorer.favorite'),
      onSelect: () => void media().setFavorite(medium.id, !favorite),
    },
  ];
  if (!archived) {
    items.push(
      {
        id: 'moveTo',
        label: t('structure.moveTo'),
        onSelect: () => {
          dialogs().openPicker({ mode: 'moveDocument', documentId: medium.id });
        },
      },
      {
        id: 'assignTo',
        label: t('structure.assignTo'),
        onSelect: () => {
          dialogs().openPicker({ mode: 'assignDocument', documentId: medium.id });
        },
      },
    );
  }
  if (subnet) {
    if (subnet.secondary) {
      items.push({
        id: 'primary',
        label: t('structure.makePrimary', { subnet: subnet.name }),
        onSelect: () => {
          report(structure().setPrimary(medium.id, subnet.id));
        },
      });
    }
    items.push({
      id: 'unassign',
      label: t('structure.removeFrom', { subnet: subnet.name }),
      onSelect: () => {
        report(structure().unassign(medium.id, subnet.id));
      },
    });
  }
  items.push(
    {
      id: 'tags',
      label: t('tags.edit'),
      onSelect: () => {
        dialogs().openTags(medium.id);
      },
    },
    {
      id: 'archive',
      label: archived ? t('explorer.unarchive') : t('explorer.archive'),
      onSelect: () => void media().archive(medium.id, !archived),
    },
    {
      id: 'delete',
      label: t('explorer.delete'),
      shortcut: t('keys.delete'),
      onSelect: () => void media().remove(medium.id),
    },
  );
  return items;
}
