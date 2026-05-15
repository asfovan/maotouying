import { Loader2 } from "lucide-react"
import { usePublicSettings } from "@/hooks/use-public-settings"
import { MarkdownContentRenderer } from "@/components/markdown/markdown-content-renderer"

export function CustomerServiceContactNav() {
  const { data, isLoading, error } = usePublicSettings()
  const contactInfo = typeof data?.contact_info === "string" ? data.contact_info.trim() : ""

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        客服联系方式
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm">
        {isLoading && !data ? (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            加载中...
          </div>
        ) : contactInfo ? (
          <MarkdownContentRenderer content={contactInfo} />
        ) : (
          <div className="text-muted-foreground">
            {error ? `无法加载客服联系方式：${error}` : "暂未配置客服联系方式"}
          </div>
        )}
      </div>
    </div>
  )
}
