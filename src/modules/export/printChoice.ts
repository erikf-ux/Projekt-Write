/**
 * The quick selection of the print template (ADR 0030): before the system
 * dialog, when there is more than one template, a small dialog lists them
 * with the one used last preselected; Enter prints with it.
 */
import { create } from 'zustand';
import type { PrintSettings } from '@/types/generated/PrintSettings';
import type { PrintTemplate } from '@/types/generated/PrintTemplate';

export interface PrintChoiceRequest {
  /** Tells questions apart (each starts with its own preselection). */
  id: number;
  asPdf: boolean;
  settings: PrintSettings;
  resolve: (template: PrintTemplate | null) => void;
}

interface PrintChoiceStore {
  request: PrintChoiceRequest | null;
  /** The chosen template, or `null` for "Abbrechen". */
  answer: (template: PrintTemplate | null) => void;
}

export const usePrintChoice = create<PrintChoiceStore>((set, get) => ({
  request: null,
  answer: (template) => {
    const request = get().request;
    set({ request: null });
    request?.resolve(template);
  },
}));

let asked = 0;

/** Asks for the template; a question still open is cancelled. */
export function choosePrintTemplate(asPdf: boolean, settings: PrintSettings): Promise<PrintTemplate | null> {
  usePrintChoice.getState().answer(null);
  return new Promise((resolve) => {
    asked += 1;
    usePrintChoice.setState({ request: { id: asked, asPdf, settings, resolve } });
  });
}
