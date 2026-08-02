import {
  BookOpenCheck,
  Gavel,
  Library,
  ScanSearch,
  type LucideIcon,
} from "lucide-react"
import {
  ComboboxItem,
  ComboboxList,
  ComboboxRoot,
} from "@/components/ui/combobox"
import type { PkulawChatCommandDefinition } from "@/lib/pkulaw-chat-commands"
import { cn } from "@/lib/utils"

const COMMAND_ICONS: Record<PkulawChatCommandDefinition["command"], LucideIcon> = {
  "/anhao": ScanSearch,
  "/fatiao": BookOpenCheck,
  "/anli": Gavel,
  "/fagui": Library,
}

export function PkulawCommandMenu({
  commands,
  highlightedIndex,
  onSelect,
}: {
  commands: readonly PkulawChatCommandDefinition[]
  highlightedIndex: number
  onSelect: (command: PkulawChatCommandDefinition) => void
}) {
  return (
    <ComboboxRoot<PkulawChatCommandDefinition>
      inline
      open
      autoComplete="none"
      items={[...commands]}
      itemToStringLabel={(item) => `${item.title} ${item.command} ${item.description}`}
    >
      <ComboboxList
        aria-label="北大法宝 MCP 工具"
        className="absolute inset-x-0 bottom-[calc(100%+10px)] z-50 rounded-xl border bg-popover text-popover-foreground shadow-lg"
      >
        {commands.map((command, index) => {
          const Icon = COMMAND_ICONS[command.command]
          return (
            <ComboboxItem
              key={command.command}
              value={command}
              index={index}
              className={cn(
                "grid grid-cols-[20px_auto_auto_minmax(0,1fr)] items-center gap-x-2.5",
                index === highlightedIndex && "bg-accent text-accent-foreground",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelect(command)}
            >
              <Icon className="size-4 self-center text-[#566B5F]" aria-hidden="true" />
              <span className="whitespace-nowrap font-medium">{command.title}</span>
              <code className="whitespace-nowrap text-xs text-muted-foreground">{command.command}</code>
              <span className="min-w-0 truncate text-xs leading-5 text-muted-foreground">
                {command.description}
              </span>
            </ComboboxItem>
          )
        })}
      </ComboboxList>
    </ComboboxRoot>
  )
}
