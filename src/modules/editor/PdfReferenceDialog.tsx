/**
 * "PDF-Verweis bearbeiten …" (ADR 0031): text, the page the reference opens
 * on, and whether it shows pages of the PDF in the document (all, or a
 * selection such as `1-3, 5`) at what width. The same fields for the pages
 * appear in "PDF-Verweis einfügen …" (`MediaPicker`).
 */
import { useId, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '@/components/Dialog';
import { useT } from '@/i18n';
import { mediaById, useMedia } from '@/modules/media/mediaStore';
import { mediaReference, parseMediaReference } from '@/modules/media/mediaUrl';
import { normalizePageSelection, normalizeWidth } from './schema/pageSelection';
import { PDF_REFERENCE, pdfReferenceAttributes, referenceAt } from './schema/pdfReference';
import { getSession } from './session';

/** Widths offered for shown pages; `''` is the whole line. */
export const PAGE_WIDTHS = ['', '75%', '50%', '33%', '25%'] as const;

interface PdfReferenceDialogStore {
  request: { tab: string; position: number } | null;
  open: (tab: string, position: number) => void;
  close: () => void;
}

export const usePdfReferenceDialog = create<PdfReferenceDialogStore>((set) => ({
  request: null,
  open: (tab, position) => {
    set({ request: { tab, position } });
  },
  close: () => {
    set({ request: null });
  },
}));

/** The reference "PDF-Verweis bearbeiten" works on in a tab, or null. */
export function selectedPdfReference(tab: string): number | null {
  const selection = getSession(tab)?.editor.state.selection;
  return selection ? referenceAt(selection) : null;
}

/** What the fields hold: how pages are shown, the selection and the width. */
export interface PagesChoice {
  show: 'none' | 'all' | 'selection';
  selection: string;
  /** `''` for the whole line. */
  width: string;
}

export const NO_PAGES: PagesChoice = { show: 'none', selection: '', width: '' };

/** The choice of stored attributes. */
export function pagesChoice(pages: string | null, width: string | null): PagesChoice {
  if (pages === null) {
    return NO_PAGES;
  }
  return pages === 'all'
    ? { show: 'all', selection: '', width: width ?? '' }
    : { show: 'selection', selection: pages.replace(/,/g, ', '), width: width ?? '' };
}

/**
 * The attributes of a choice: `pages` and `width`, or `null` if the
 * selection is not valid.
 */
export function pagesAttributes(choice: PagesChoice): { pages: string | null; width: string | null } | null {
  if (choice.show === 'none') {
    return { pages: null, width: null };
  }
  const pages = choice.show === 'all' ? 'all' : normalizePageSelection(choice.selection);
  if (pages === null) {
    return null;
  }
  return { pages, width: normalizeWidth(choice.width) };
}

const FIELD = 'h-8 rounded-pw border border-muted bg-surface px-2 text-fg';

/** "Seiten im Dokument zeigen": none, all or a selection, and the width. */
export function PagesFields({
  choice,
  onChange,
  touched,
  disabled,
}: {
  choice: PagesChoice;
  onChange: (choice: PagesChoice) => void;
  touched: boolean;
  /** The medium is no PDF. */
  disabled: boolean;
}) {
  const t = useT();
  const showId = useId();
  const selectionId = useId();
  const widthId = useId();
  const invalid = touched && pagesAttributes(choice) === null;
  return (
    <fieldset className="flex flex-wrap items-end gap-3" disabled={disabled}>
      <label htmlFor={showId} className="flex flex-col gap-1">
        {t('editor.pdf.showPages')}
        <select
          id={showId}
          className={FIELD}
          value={choice.show}
          data-testid="pdf-pages-show"
          onChange={(event) => {
            onChange({ ...choice, show: event.target.value as PagesChoice['show'] });
          }}
        >
          <option value="none">{t('editor.pdf.showNone')}</option>
          <option value="all">{t('editor.pdf.showAll')}</option>
          <option value="selection">{t('editor.pdf.showSelection')}</option>
        </select>
      </label>
      {choice.show === 'selection' ? (
        <label htmlFor={selectionId} className="flex min-w-0 flex-1 flex-col gap-1">
          {t('editor.pdf.selection')}
          <input
            id={selectionId}
            type="text"
            className={`${FIELD} aria-[invalid=true]:border-danger`}
            value={choice.selection}
            placeholder="1-3, 5"
            aria-invalid={invalid}
            data-testid="pdf-pages-selection"
            onChange={(event) => {
              onChange({ ...choice, selection: event.target.value });
            }}
          />
          {invalid ? (
            <span className="text-danger" role="alert">
              {t('editor.pdf.selectionInvalid')}
            </span>
          ) : null}
        </label>
      ) : null}
      {choice.show !== 'none' ? (
        <label htmlFor={widthId} className="flex flex-col gap-1">
          {t('editor.pdf.width')}
          <select
            id={widthId}
            className={FIELD}
            value={choice.width}
            data-testid="pdf-pages-width"
            onChange={(event) => {
              onChange({ ...choice, width: event.target.value });
            }}
          >
            {PAGE_WIDTHS.map((width) => (
              <option key={width} value={width}>
                {width === '' ? t('editor.pdf.widthFull') : width}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {disabled ? <p className="w-full text-muted">{t('editor.pdf.notPdf')}</p> : null}
    </fieldset>
  );
}

export function PdfReferenceDialog() {
  const request = usePdfReferenceDialog((state) => state.request);
  if (!request) {
    return null;
  }
  const node = getSession(request.tab)?.editor.state.doc.nodeAt(request.position);
  if (node?.type.name !== PDF_REFERENCE) {
    return null;
  }
  return (
    <ReferenceForm
      key={`${request.tab}:${String(request.position)}`}
      tab={request.tab}
      position={request.position}
      initial={pdfReferenceAttributes({ type: PDF_REFERENCE, attrs: node.attrs })}
    />
  );
}

function ReferenceForm({
  tab,
  position,
  initial,
}: {
  tab: string;
  position: number;
  initial: ReturnType<typeof pdfReferenceAttributes>;
}) {
  const t = useT();
  const target = parseMediaReference(initial.href);
  const medium = useMedia((state) => (target ? mediaById(state, target.id) : undefined));
  const [text, setText] = useState(initial.text);
  const [pageText, setPageText] = useState(target?.page ? String(target.page) : '');
  const [choice, setChoice] = useState(() => pagesChoice(initial.pages, initial.width));
  const [touched, setTouched] = useState(false);
  const textId = useId();
  const pageId = useId();
  const pageCount = medium?.pageCount ?? null;
  const pageValue = pageText.trim();
  const page = /^\d{1,6}$/.test(pageValue) ? Number(pageValue) : null;
  const pageInvalid =
    pageValue !== '' && (page === null || page < 1 || (pageCount !== null && page > pageCount));
  const isPdf = medium === undefined || medium.kind === 'pdf';

  const close = () => {
    usePdfReferenceDialog.getState().close();
    getSession(tab)?.editor.commands.focus();
  };
  const apply = () => {
    setTouched(true);
    const pages = isPdf ? pagesAttributes(choice) : { pages: null, width: null };
    if (!target || pageInvalid || pages === null) {
      return;
    }
    const editor = getSession(tab)?.editor;
    usePdfReferenceDialog.getState().close();
    if (editor?.state.doc.nodeAt(position)?.type.name !== PDF_REFERENCE) {
      return;
    }
    editor
      .chain()
      .focus()
      .setNodeSelection(position)
      .updateAttributes(PDF_REFERENCE, {
        href: mediaReference(target.id, page),
        text: text.trim() === '' ? initial.text : text.trim(),
        ...pages,
      })
      .run();
  };
  return (
    <Dialog
      title={t('editor.pdf.edit')}
      onClose={close}
      testId="pdf-reference-dialog"
      width="w-[min(520px,92vw)]"
    >
      <form
        className="text-ui flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <label htmlFor={textId} className="flex flex-col gap-1">
          {t('editor.pdf.text')}
          <input
            id={textId}
            type="text"
            className={FIELD}
            value={text}
            maxLength={500}
            autoFocus
            data-autofocus
            data-testid="pdf-reference-text"
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
        </label>
        {isPdf ? (
          <label htmlFor={pageId} className="flex flex-col gap-1">
            {t('editor.pdf.target')}
            <input
              id={pageId}
              type="text"
              inputMode="numeric"
              className={`${FIELD} w-32 aria-[invalid=true]:border-danger`}
              value={pageText}
              aria-invalid={touched && pageInvalid}
              data-testid="pdf-reference-page"
              onChange={(event) => {
                setPageText(event.target.value);
              }}
            />
            {touched && pageInvalid ? (
              <span className="text-danger" role="alert">
                {t('editor.pdf.targetInvalid', { count: pageCount ?? 1 })}
              </span>
            ) : null}
          </label>
        ) : null}
        <PagesFields choice={choice} onChange={setChoice} touched={touched} disabled={!isPdf} />
        <div className="flex justify-end gap-2">
          <button type="button" className="h-7 rounded-pw border border-muted px-3" onClick={close}>
            {t('media.cancel')}
          </button>
          <button
            type="submit"
            className="h-7 rounded-pw bg-accent px-3 font-medium text-surface"
            data-testid="pdf-reference-apply"
          >
            {t('editor.pdf.apply')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
