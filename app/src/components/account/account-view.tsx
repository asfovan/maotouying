import { lazy, Suspense } from "react"
import { AccountAuthEmpty } from "@/components/account/account-auth-empty"
import { KeysTab } from "@/components/account/tabs/keys-tab"
import { MembershipTab } from "@/components/account/tabs/membership-tab"
import { ProfileTab } from "@/components/account/tabs/profile-tab"
import { RedeemTab } from "@/components/account/tabs/redeem-tab"
import { WalletTab } from "@/components/account/tabs/wallet-tab"
import { LoadingState } from "@/components/ui/loading-state"
import { useAppStore, type AccountTab } from "@/stores/app-store"
import { useAuthStore } from "@/stores/auth-store"

const UsageTab = lazy(() => import("@/components/account/tabs/usage-tab"))

const TAB_HEADERS: Record<AccountTab, { title: string; subtitle: string }> = {
  profile: { title: "个人资料", subtitle: "邮箱、昵称与登录密码" },
  keys: { title: "API Key", subtitle: "猫头鹰网关 Key 管理" },
  wallet: { title: "钱包", subtitle: "余额、充值与订单" },
  membership: { title: "会员", subtitle: "VIP 套餐与订阅状态" },
  redeem: { title: "兑换码", subtitle: "兑换码及历史记录" },
  usage: { title: "用量", subtitle: "请求、费用、模型分布与调用明细" },
}

export function AccountView() {
  const tab = useAppStore((s) => s.accountTab)
  const status = useAuthStore((s) => s.status)
  const header = TAB_HEADERS[tab]
  const authenticated = status === "authenticated"

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="shrink-0 border-b bg-muted/20 px-6 py-4">
        <h2 className="text-lg font-semibold">{header.title}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{header.subtitle}</p>
      </header>

      <main className="min-h-0 flex-1 overflow-auto">
        {authenticated ? (
          <>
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
          </>
        ) : (
          <AccountAuthEmpty />
        )}
      </main>
    </div>
  )
}

export default AccountView
