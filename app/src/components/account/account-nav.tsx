import { Button } from "@/components/ui/button"
import { BarChart3, Crown, KeyRound, Ticket, UserRound, Wallet } from "lucide-react"
import { AccountAuthEmpty } from "@/components/account/account-auth-empty"
import { useAppStore, type AccountTab } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"

const ITEMS: readonly { id: AccountTab; label: string; icon: typeof UserRound }[] = [
  { id: "profile", label: "个人资料", icon: UserRound },
  { id: "keys", label: "API Key", icon: KeyRound },
  { id: "wallet", label: "钱包", icon: Wallet },
  { id: "membership", label: "会员", icon: Crown },
  { id: "redeem", label: "兑换码", icon: Ticket },
  { id: "usage", label: "用量", icon: BarChart3 },
]

export function AccountNav() {
  const accountTab = useAppStore((s) => s.accountTab)
  const setAccountTab = useAppStore((s) => s.setAccountTab)
  const status = useAuthStore((s) => s.status)
  const authenticated = status === "authenticated"

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        账户
      </div>
      {authenticated ? (
        <div className="space-y-1 p-3">
          {ITEMS.map(({ id, label, icon: Icon }) => {
            const active = accountTab === id
            return (
              <Button unstyled
                variant="ghost"
                key={id}
                type="button"
                onClick={() => setAccountTab(id)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-[background-color,color,transform,box-shadow] ${
                  active
                    ? "-translate-y-px bg-selected-surface font-medium text-foreground shadow-[0_1px_2px_rgb(37_38_34_/_10%)]"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </Button>
            )
          })}
        </div>
      ) : (
        <AccountAuthEmpty compact />
      )}
    </div>
  )
}
