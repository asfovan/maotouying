import { lazy, Suspense } from "react"
import { KeysTab } from "@/components/account/tabs/keys-tab"
import { MembershipTab } from "@/components/account/tabs/membership-tab"
import { ProfileTab } from "@/components/account/tabs/profile-tab"
import { RedeemTab } from "@/components/account/tabs/redeem-tab"
import { WalletTab } from "@/components/account/tabs/wallet-tab"
import { LoadingState } from "@/components/ui/loading-state"
import { ScrollArea } from "@/components/ui/scroll-area"
import { useAppStore, type AccountTab } from "@/stores/app-store"

const UsageTab = lazy(() => import("@/components/account/tabs/usage-tab"))

const TAB_HEADERS: Record<AccountTab, { title: string; subtitle?: string }> = {
  profile: { title: "个人资料" },
  keys: { title: "API Key", subtitle: "猫头鹰网关 Key 管理" },
  wallet: { title: "钱包" },
  membership: { title: "猫头鹰会员" },
  redeem: { title: "兑换码" },
  usage: { title: "用量" },
}

export function AccountView() {
  const tab = useAppStore((s) => s.accountTab)
  const header = TAB_HEADERS[tab]

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#FAF9F5]">
      <header className="shrink-0 bg-[#FAF9F5] px-8 pb-2 pt-8">
        <h2 className="text-lg font-semibold">{header.title}</h2>
        {header.subtitle ? (
          <p className="mt-1 text-xs text-muted-foreground">{header.subtitle}</p>
        ) : null}
      </header>

      <ScrollArea
        fadeEdges
        className="min-h-0 flex-1 [--scroll-fade-color:#FAF9F5]"
      >
        <main>
          {tab === "profile" ? <ProfileTab /> : null}
          {tab === "keys" ? <KeysTab /> : null}
          {tab === "wallet" ? <WalletTab /> : null}
          {tab === "membership" ? <MembershipTab /> : null}
          {tab === "redeem" ? <RedeemTab /> : null}
          {tab === "usage" ? (
            <Suspense fallback={<LoadingState text="加载用量..." />}>
              <UsageTab />
            </Suspense>
          ) : null}
        </main>
      </ScrollArea>
    </div>
  )
}

export default AccountView
