import { create } from "zustand"
import type { TimelineGenerationProgress } from "@/lib/timeline-generator"

interface TimelineGenerationStore {
  progress: TimelineGenerationProgress | null
  setProgress: (progress: TimelineGenerationProgress | null) => void
  targetDirectory: string
  setTargetDirectory: (dir: string) => void
}

export const useTimelineGenerationStore = create<TimelineGenerationStore>((set) => ({
  progress: null,
  setProgress: (progress) => set({ progress }),
  targetDirectory: "",
  setTargetDirectory: (targetDirectory) => set({ targetDirectory }),
}))
