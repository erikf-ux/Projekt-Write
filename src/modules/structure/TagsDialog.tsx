/**
 * The tags of one document (section 13): the tags it has, each with a
 * button to take it away, and a field that lists all existing tags as soon
 * as it has the focus (most used first, ADR 0032), filters them while
 * typing and makes a new one from a new name. Tags are a filter, not a
 * hierarchy.
 */
import { X } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { errorText } from '@/components/errorText';
import { useLocale, useT } from '@/i18n';
import type { CommandError } from '@/types/generated/CommandError';
import { useStructureDialogs } from './dialogStore';
import { useElementTitle } from './elementTitle';
import { NO_PLACEMENT, useStructure } from './structureStore';
import { TagCombobox } from './TagCombobox';

export function TagsDialog() {
  const documentId = useStructureDialogs((store) => store.tags);
  return documentId ? <TagsForm key={documentId} documentId={documentId} /> : null;
}

function TagsForm({ documentId }: { documentId: string }) {
  const t = useT();
  const locale = useLocale((store) => store.locale);
  const tags = useStructure((store) => store.tags);
  const placement = useStructure((store) => store.byElement[documentId] ?? NO_PLACEMENT);
  const title = useElementTitle(documentId);
  const [name, setName] = useState('');
  const [error, setError] = useState<CommandError | null>(null);
  const close = () => {
    useStructureDialogs.getState().close();
  };
  const own = placement.tagIds
    .map((id) => tags.find((tag) => tag.id === id))
    .filter((tag): tag is NonNullable<typeof tag> => tag !== undefined);

  const add = async (value: string) => {
    if (value.trim() === '') {
      return;
    }
    const result = await useStructure.getState().tagDocument(documentId, value);
    setError(result);
    if (!result) {
      setName('');
    }
  };

  const remove = async (tagId: string) => {
    const result = await useStructure.getState().untagDocument(documentId, tagId);
    setError(result);
    if (!result) {
      // The button goes with its tag; without this, the focus would be lost.
      document.querySelector<HTMLInputElement>('[data-testid="tags-input"]')?.focus();
    }
  };

  return (
    <Dialog
      title={t('tags.title', { title })}
      onClose={close}
      testId="tags-dialog"
      width="w-[min(480px,92vw)]"
    >
      <div className="text-ui flex flex-col gap-3">
        <ul className="flex flex-wrap gap-1.5" aria-label={t('tags.current')} data-testid="tags-current">
          {own.length === 0 ? <li className="text-muted">{t('tags.none')}</li> : null}
          {own.map((tag) => (
            <li key={tag.id} data-tag={tag.id}>
              <span className="inline-flex h-6 items-center gap-1 rounded-pw border border-muted px-1.5">
                # {tag.name}
                <button
                  type="button"
                  aria-label={t('tags.remove', { tag: tag.name })}
                  className="inline-flex size-4 items-center justify-center rounded-pw text-muted hover:text-fg"
                  onClick={() => void remove(tag.id)}
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              </span>
            </li>
          ))}
        </ul>
        <form
          className="flex flex-col gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            void add(name);
          }}
        >
          <TagCombobox
            label={t('tags.add')}
            query={name}
            onQueryChange={setName}
            exclude={placement.tagIds}
            onPick={(tag) => void add(tag.name)}
            onEnterText={(text) => void add(text)}
            optionAttribute="data-tag-suggestion"
            inputTestId="tags-input"
            listTestId="tags-suggestions"
            autoFocus
            hint={
              <p className="text-muted">
                {t('tags.hint')}
                {name.trim() !== '' &&
                !tags.some(
                  (tag) => tag.name.toLocaleLowerCase(locale) === name.trim().toLocaleLowerCase(locale),
                )
                  ? ` ${t('tags.createHint', { name: name.trim() })}`
                  : ''}
              </p>
            }
          />
          {error ? (
            <p role="alert" className="text-danger">
              {errorText(t, error)}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="text-ui h-7 rounded-pw border border-muted px-3" onClick={close}>
              {t('tags.close')}
            </button>
            <button
              type="submit"
              data-testid="tags-submit"
              className="text-ui h-7 rounded-pw bg-accent px-3 font-medium text-surface disabled:opacity-50"
              disabled={name.trim() === ''}
            >
              {t('tags.addButton')}
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
