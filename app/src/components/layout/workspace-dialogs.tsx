import { lazy, Suspense, type ReactNode } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useAppStore } from "@/stores/app-store"

const AccountNav = lazy(() =>
  import("@/components/account/account-nav").then((module) => ({ default: module.AccountNav })),
)
const AccountView = lazy(() =>
  import("@/components/account/account-view").then((module) => ({ default: module.AccountView })),
)
const SettingsNav = lazy(() =>
  import("@/components/settings/settings-nav").then((module) => ({ default: module.SettingsNav })),
)
const SettingsView = lazy(() =>
  import("@/components/settings/settings-view").then((module) => ({ default: module.SettingsView })),
)
const PermissionsPanel = lazy(() =>
  import("@/components/settings/permissions-panel").then((module) => ({ default: module.PermissionsPanel })),
)
const SettingsAboutView = lazy(() =>
  import("@/components/settings/settings-about").then((module) => ({ default: module.SettingsAboutView })),
)

function LoadingPane() {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      加载中...
    </div>
  )
}

function LargeWorkspaceDialog({
  open,
  onOpenChange,
  title,
  nav,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  nav: ReactNode
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(780px,calc(100vh-3rem))] w-[min(1080px,calc(100vw-3rem))] max-w-none gap-0 overflow-hidden p-0 sm:max-w-none">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <div className="grid h-full min-h-0 grid-cols-[232px_minmax(0,1fr)]">
          <aside className="min-h-0 overflow-hidden border-r border-[#E7E4DB] bg-left-sidebar">
            <Suspense fallback={<LoadingPane />}>{nav}</Suspense>
          </aside>
          <main className="min-h-0 overflow-hidden bg-workspace">
            <Suspense fallback={<LoadingPane />}>{children}</Suspense>
          </main>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function WorkspaceDialogs() {
  const accountDialogOpen = useAppStore((state) => state.accountDialogOpen)
  const settingsDialogOpen = useAppStore((state) => state.settingsDialogOpen)
  const settingsSection = useAppStore((state) => state.settingsSection)
  const setAccountDialogOpen = useAppStore((state) => state.setAccountDialogOpen)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)

  return (
    <>
      <LargeWorkspaceDialog
        open={accountDialogOpen}
        onOpenChange={setAccountDialogOpen}
        title="账户"
        nav={<AccountNav />}
      >
        <AccountView />
      </LargeWorkspaceDialog>

      <LargeWorkspaceDialog
        open={settingsDialogOpen}
        onOpenChange={setSettingsDialogOpen}
        title="设置"
        nav={<SettingsNav />}
      >
        {settingsSection === "llm" ? <SettingsView /> : null}
        {settingsSection === "permissions" ? <PermissionsPanel /> : null}
        {settingsSection === "about" ? <SettingsAboutView /> : null}
      </LargeWorkspaceDialog>
    </>
  )
}
