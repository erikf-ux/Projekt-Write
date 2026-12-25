/** Which document the history dialogs belong to (`HistoryDialog.tsx`). */
import { create } from 'zustand';

interface HistoryStore {
  /** The document whose versions are shown. */
  documentId: string | null;
  /** The document a name is asked for ("Version speichern"). */
  naming: string | null;
  open: (id: string) => void;
  close: () => void;
  askName: (id: string | null) => void;
}

export const useHistory = create<HistoryStore>((set) => ({
  documentId: null,
  naming: null,
  open: (id) => {
    set({ documentId: id });
  },
  close: () => {
    set({ documentId: null });
  },
  askName: (id) => {
    set({ naming: id });
  },
}));
