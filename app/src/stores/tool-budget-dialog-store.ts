import { create } from "zustand"

interface ToolBudgetDialogStore {
  hardLimit: number | null
  show: (hardLimit: number) => void
  close: () => void
}

export const useToolBudgetDialogStore = create<ToolBudgetDialogStore>((set) => ({
  hardLimit: null,
  show: (hardLimit) => set({ hardLimit }),
  close: () => set({ hardLimit: null }),
}))
