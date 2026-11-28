/**
 * Quick selection of the print template (ADR 0030): the templates as
 * radio buttons, the one used last preselected and focused, so Enter goes
 * straight on to the system dialog.
 */
import { useId, useState, type SyntheticEvent } from 'react';
import { Dialog } from '@/components/Dialog';
import { useT } from '@/i18n';
import { useUi } from '@/modules/settings/uiStore';
import { usePrintChoice, type PrintChoiceRequest } from './printChoice';
import { preselectedTemplate } from './printTemplate';

const SECONDARY = 'text-ui inline-flex h-7 items-center gap-2 rounded-pw border border-muted px-3 text-fg';
const PRIMARY =
  'text-ui inline-flex h-7 items-center gap-2 rounded-pw bg-accent px-3 font-medium text-surface';

export function PrintChoiceDialog() {
  const request = usePrintChoice((store) => store.request);
  // A new question starts with its own preselection.
  return request ? <Choice key={request.id} request={request} /> : null;
}

function Choice({ request }: { request: PrintChoiceRequest }) {
  const t = useT();
  const answer = usePrintChoice((store) => store.answer);
  const name = useId();
  const { settings } = request;
  const [selected, setSelected] = useState(() => preselectedTemplate(settings).id);
  const cancel = () => {
    answer(null);
  };
  const confirm = (event?: SyntheticEvent) => {
    event?.preventDefault();
    answer(settings.templates.find((template) => template.id === selected) ?? null);
  };

  return (
    <Dialog
      title={t(request.asPdf ? 'print.choice.titlePdf' : 'print.choice.title')}
      onClose={cancel}
      testId="print-choice"
      width="w-[min(440px,92vw)]"
    >
      <form onSubmit={confirm}>
        <fieldset className="border-0 p-0">
          <legend className="text-ui mb-2 text-muted">{t('print.choice.legend')}</legend>
          <div className="flex max-h-[40vh] flex-col gap-1 overflow-y-auto" role="radiogroup">
            {settings.templates.map((template) => (
              <label key={template.id} className="text-ui flex items-center gap-2 text-fg">
                <input
                  type="radio"
                  name={name}
                  value={template.id}
                  checked={selected === template.id}
                  data-autofocus={selected === template.id ? '' : undefined}
                  data-testid={`print-choice-${template.id}`}
                  onChange={() => {
                    setSelected(template.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      confirm(event);
                    }
                  }}
                />
                <span>{template.name}</span>
                {template.id === settings.defaultTemplate ? (
                  <span className="text-muted">({t('print.template.default')})</span>
                ) : null}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-ui text-accent underline"
            data-testid="print-choice-manage"
            onClick={() => {
              cancel();
              useUi.getState().openSettings('print');
            }}
          >
            {t('print.choice.manage')}
          </button>
          <div className="flex gap-2">
            <button type="button" className={SECONDARY} onClick={cancel}>
              {t('print.choice.cancel')}
            </button>
            <button type="submit" className={PRIMARY} data-testid="print-choice-confirm">
              {t(request.asPdf ? 'print.choice.continuePdf' : 'print.choice.continue')}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
