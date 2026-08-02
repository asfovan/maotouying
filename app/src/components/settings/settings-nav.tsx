import { Button } from "@/components/ui/button"
import {
  BarChart3,
  Bot,
  Crown,
  Info,
  KeyRound,
  Landmark,
  Settings2,
  ShieldCheck,
  Ticket,
  UserRound,
  Wallet,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useAppStore, type AccountTab } from "@/stores/app-store"

const ACCOUNT_ITEMS: readonly {
  id: AccountTab
  label: string
  icon: typeof UserRound
}[] = [
  { id: "profile", label: "个人资料", icon: UserRound },
  { id: "keys", label: "API Key", icon: KeyRound },
  { id: "wallet", label: "钱包", icon: Wallet },
  { id: "membership", label: "猫头鹰会员", icon: Crown },
  { id: "redeem", label: "兑换码", icon: Ticket },
  { id: "usage", label: "用量", icon: BarChart3 },
]

const NAV_ITEM_CLASS =
  "flex w-full items-center gap-2 rounded-md px-8 py-1.5 text-sm transition-[background-color,color,transform,box-shadow]"
const ACTIVE_ITEM_CLASS =
  "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
const INACTIVE_ITEM_CLASS =
  "text-muted-foreground hover:bg-surface-hover hover:text-foreground"

export function SettingsNav() {
  const settingsSection = useAppStore((s) => s.settingsSection)
  const setSettingsSection = useAppStore((s) => s.setSettingsSection)
  const accountTab = useAppStore((s) => s.accountTab)
  const setAccountTab = useAppStore((s) => s.setAccountTab)

  function openAccountTab(tab: AccountTab) {
    setAccountTab(tab)
    setSettingsSection("account")
  }

  return (
    <div className="flex h-full flex-col">
      <div className="px-3 pb-2 pt-[13px] text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        设置
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 px-2 py-1 text-sm font-medium text-foreground">
            <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>账户</span>
          </div>
          {ACCOUNT_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = settingsSection === "account" && accountTab === id
            return (
              <Button
                unstyled
                variant="ghost"
                key={id}
                type="button"
                onClick={() => openAccountTab(id)}
                className={cn(
                  NAV_ITEM_CLASS,
                  active ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
              </Button>
            )
          })}
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-2 px-2 py-1 text-sm font-medium text-foreground">
            <Settings2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span>系统设置</span>
          </div>
          <Button
            unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("pkulaw")}
            className={cn(
              NAV_ITEM_CLASS,
              settingsSection === "pkulaw" ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
            )}
          >
            <Landmark className="h-3.5 w-3.5 shrink-0" />
            <span>北大法宝</span>
          </Button>
          <Button
            unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("llm")}
            className={cn(
              NAV_ITEM_CLASS,
              settingsSection === "llm" ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
            )}
          >
            <Bot className="h-3.5 w-3.5 shrink-0" />
            <span>LLM 设置</span>
          </Button>
          <Button
            unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("permissions")}
            className={cn(
              NAV_ITEM_CLASS,
              settingsSection === "permissions" ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
            )}
          >
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>权限管理</span>
          </Button>
          <Button
            unstyled
            variant="ghost"
            type="button"
            onClick={() => setSettingsSection("about")}
            className={cn(
              NAV_ITEM_CLASS,
              settingsSection === "about" ? ACTIVE_ITEM_CLASS : INACTIVE_ITEM_CLASS,
            )}
          >
            <Info className="h-3.5 w-3.5 shrink-0" />
            <span>关于与更新</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
