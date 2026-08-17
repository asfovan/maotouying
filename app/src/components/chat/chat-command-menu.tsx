import {
  Scale,
  ShieldAlert,
  Timer,
  Umbrella,
  type LucideIcon,
} from "lucide-react"
import {
  ComboboxItem,
  ComboboxList,
  ComboboxRoot,
} from "@/components/ui/combobox"
import type {
  ChatSlashCommand,
  ChatSlashCommandDefinition,
} from "@/lib/chat-slash-commands"
import { cn } from "@/lib/utils"

const COMMAND_ICONS: Record<ChatSlashCommand, LucideIcon> = {
  "/fabao": Scale,
  "/contract": ShieldAlert,
  "/timeline": Timer,
  "/desensitize": Umbrella,
}

export function ChatCommandMenu({
  commands,
  statuses,
  highlightedIndex,
  onSelect,
}: {
  commands: readonly ChatSlashCommandDefinition[]
  /** 命令可选,但当前不满足授权条件时显示的短状态,例如「需登录」。 */
  statuses?: Partial<Record<ChatSlashCommand, string>>
  highlightedIndex: number
  onSelect: (command: ChatSlashCommandDefinition) => void
}) {
  return (
    <ComboboxRoot<ChatSlashCommandDefinition>
      inline
      open
      autoComplete="none"
      items={[...commands]}
      itemToStringLabel={(item) => `${item.title} ${item.command} ${item.description}`}
    >
      <ComboboxList
        aria-label="聊天斜杠命令"
        className="absolute inset-x-0 bottom-[calc(100%+10px)] z-50 rounded-xl border border-[#E5E7E5] bg-white text-[13px] text-[#252622] shadow-lg dark:border-border dark:bg-card dark:text-foreground"
      >
        {commands.map((command, index) => {
          const Icon = COMMAND_ICONS[command.command]
          const status = statuses?.[command.command]
          return (
            <ComboboxItem
              key={command.command}
              value={command}
              index={index}
              className={cn(
                "m-0.5 grid w-[calc(100%-4px)] grid-cols-[13px_auto_auto_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-lg px-2! py-1.5! text-[13px] leading-5 text-[#252622] hover:bg-[#F3F4F3] data-highlighted:bg-[#F3F4F3] data-highlighted:text-[#252622] dark:text-foreground dark:hover:bg-muted dark:data-highlighted:bg-muted dark:data-highlighted:text-foreground",
                index === highlightedIndex && "bg-[#F3F4F3] dark:bg-muted",
                status && "opacity-60",
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelect(command)}
            >
              <Icon className="size-[13px] self-center text-[#566B5F]" aria-hidden="true" />
              <span className="whitespace-nowrap font-medium">{command.title}</span>
              <code className="whitespace-nowrap rounded-full bg-[#F3F4F3] px-1.5 py-0.5 text-xs leading-4 text-[#5F655F] dark:bg-muted dark:text-muted-foreground">
                {command.command}
              </code>
              <span className="min-w-0 truncate text-[13px] leading-5 text-[#969A96] dark:text-muted-foreground/75">
                {command.description}
              </span>
              {status ? (
                <span className="whitespace-nowrap rounded-full border border-[#E5E7E5] px-1.5 py-0.5 text-xs leading-4 text-[#969A96] dark:border-border dark:text-muted-foreground/75">
                  {status}
                </span>
              ) : null}
            </ComboboxItem>
          )
        })}
      </ComboboxList>
    </ComboboxRoot>
  )
}
