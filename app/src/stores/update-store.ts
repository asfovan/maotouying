import { create } from "zustand"
import type { AvailableUpdate } from "@/lib/updater"

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "up_to_date"; checkedAt: number }
  | { kind: "available"; available: AvailableUpdate }
  | { kind: "downloading"; available: AvailableUpdate; downloaded: number; total: number }
  | { kind: "installing"; available: AvailableUpdate }
  | { kind: "error"; message: string; checkedAt: number; available?: AvailableUpdate }

interface UpdateStore {
  state: UpdateState
  setState: (next: UpdateState) => void
  reset: () => void
}

export const useUpdateStore = create<UpdateStore>((set) => ({
  state: { kind: "idle" },
  setState: (next) => set({ state: next }),
  reset: () => set({ state: { kind: "idle" } }),
}))
