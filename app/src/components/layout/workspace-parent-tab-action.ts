import { cn } from "@/lib/utils"

const WORKSPACE_PARENT_TAB_ACTION_BASE_CLASS =
  "flex h-7 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[#DEDCD3] disabled:cursor-not-allowed disabled:opacity-45"

export function workspaceParentTabActionClass(selected: boolean): string {
  return cn(
    WORKSPACE_PARENT_TAB_ACTION_BASE_CLASS,
    selected && "bg-[#DEDCD3] text-[#495C52]",
  )
}

export function workspaceParentTabIconActionClass(selected: boolean): string {
  return cn(
    workspaceParentTabActionClass(selected),
    !selected && "text-[#7E7F7E]",
  )
}
