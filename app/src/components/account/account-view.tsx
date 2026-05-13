import { KeyRound, UserRound } from "lucide-react"
import { KeysTab } from "@/components/account/tabs/keys-tab"
import { ProfileTab } from "@/components/account/tabs/profile-tab"
import { cn } from "@/lib/utils"
import { useAppStore, type AccountTab } from "@/stores/app-store"

const TABS: readonly {
  id: AccountTab
  label: string
  icon: typeof UserRound
}[] = [
  { id: "profile", label: "个人资料", icon: UserRound },
  { id: "keys", label: "API Key", icon: KeyRound },
]

export function AccountView() {
  const tab = useAppStore((s) => s.accountTab)
  const setTab = useAppStore((s) => s.setAccountTab)

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="shrink-0 border-b bg-muted/20 px-6 py-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">账户</h2>
            <p className="mt-1 text-xs text-muted-foreground">个人资料与 API Key</p>
          </div>
          <nav className="flex items-center gap-1 rounded-lg border bg-background p-1" role="tablist">
            {TABS.map(({ id, label, icon: Icon }) => {
              const active = tab === id
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto">
        {tab === "profile" ? <ProfileTab /> : <KeysTab />}
      </main>
    </div>
  )
}

export default AccountView
