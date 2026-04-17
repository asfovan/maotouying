import { Button } from "@/components/ui/button"

const PLANNED_COMMANDS = [
  "总结当前文件",
  "总结当前文件夹",
  "生成事实时间线",
  "生成证据目录",
  "按模板起草文书",
]

export function CommandsPlaceholder() {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-2xl rounded-2xl border bg-card p-8 shadow-sm">
        <div className="space-y-2">
          <h2 className="text-2xl font-semibold">命令中心（即将推出）</h2>
          <p className="text-sm text-muted-foreground">
            以下命令将在 Phase 3 上线。
          </p>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {PLANNED_COMMANDS.map((label) => (
            <Button key={label} variant="outline" disabled className="justify-start">
              {label}
            </Button>
          ))}
        </div>

        <p className="mt-6 text-sm text-muted-foreground">敬请期待。</p>
      </div>
    </div>
  )
}
