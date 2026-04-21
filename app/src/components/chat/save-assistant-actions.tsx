import type { LucideIcon } from "lucide-react"
import { FilePenLine, NotebookPen } from "lucide-react"
import { ChatMessageActionButton } from "@/components/chat/chat-message-action-button"
import {
  getSaveTargetActionLabel,
  SAVE_TARGETS,
  type SaveTarget,
} from "@/lib/save-target"

const SAVE_TARGET_ICONS: Record<SaveTarget, LucideIcon> = {
  drafts: FilePenLine,
  notes: NotebookPen,
}

interface SaveAssistantActionsProps {
  onSelectTarget: (target: SaveTarget) => void
}

export function SaveAssistantActions({ onSelectTarget }: SaveAssistantActionsProps) {
  return (
    <>
      {SAVE_TARGETS.map((target) => (
        <ChatMessageActionButton
          key={target}
          icon={SAVE_TARGET_ICONS[target]}
          label={getSaveTargetActionLabel(target)}
          onClick={() => onSelectTarget(target)}
        />
      ))}
    </>
  )
}
