import { useEffect, useMemo, useState } from "react"
import { Copy, FileText, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  copyTemplateToDrafts,
  copyUserTemplateToCase,
  extractTemplatePlaceholders,
  listTemplates,
  renderTemplateBody,
} from "@/lib/template-store"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { Template } from "@/types/template"

export function TemplatesPanel() {
  const currentCase = useAppStore((state) => state.currentCase)
  const dataVersion = useAppStore((state) => state.dataVersion)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)
  const setActiveView = useAppStore((state) => state.setActiveView)
  const [templates, setTemplates] = useState<Template[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("")

  useEffect(() => {
    if (!currentCase) {
      setTemplates([])
      return
    }

    void listTemplates(currentCase.path).then((items) => {
      setTemplates(items)
      setSelectedTemplateId((current) => current || items[0]?.id || "")
    })
  }, [currentCase, dataVersion])

  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) ?? templates[0],
    [selectedTemplateId, templates],
  )

  if (!currentCase) {
    return null
  }

  async function handleCopyToDrafts(template: Template) {
    const rendered = renderTemplateBody(template, {
      currentCase,
    })
    const savedPath = await copyTemplateToDrafts(currentCase.path, template, rendered)
    showToast(`模板已复制到草稿：${savedPath}`, "success")
    setActiveView("assistant")
  }

  async function handleCopyToCase(template: Template) {
    const savedPath = await copyUserTemplateToCase(currentCase.path, template)
    showToast(`模板已复制到当前案件：${savedPath}`, "success")
    bumpDataVersion()
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight">模板中心</h2>
              <p className="text-sm text-muted-foreground">统一管理用户级和案件级文书模板。</p>
            </div>
            <Button type="button" variant="outline" size="icon-sm" onClick={() => bumpDataVersion()} title="重新加载模板">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-2 rounded-2xl border bg-card p-3 shadow-sm">
            {templates.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => setSelectedTemplateId(template.id)}
                className={`w-full rounded-xl border px-3 py-3 text-left ${
                  (selectedTemplate?.id ?? template.id) === template.id
                    ? "border-primary bg-primary/5"
                    : "border-transparent hover:border-border hover:bg-muted/40"
                }`}
              >
                <div className="font-medium">{template.name}</div>
                <div className="text-xs text-muted-foreground">
                  {template.scope === "case" ? "案件级模板" : "用户级模板"} / {template.category}
                </div>
                {template.description && (
                  <div className="mt-1 text-xs text-muted-foreground">{template.description}</div>
                )}
              </button>
            ))}
            {templates.length === 0 && (
              <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                当前未扫描到模板。可在 `{currentCase.path}/templates/` 或用户目录 `.zhenguo/templates/` 放置 Markdown 模板。
              </div>
            )}
          </div>
        </div>

        <div className="space-y-4 rounded-2xl border bg-card p-6 shadow-sm">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-primary" />
                <h3 className="text-2xl font-semibold">{selectedTemplate?.name ?? "选择模板"}</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                {selectedTemplate?.description || "选择左侧模板后，可预览正文、占位符并复制到草稿。"}
              </p>
            </div>

            {selectedTemplate && (
              <div className="flex gap-2">
                {selectedTemplate.scope === "user" && (
                  <Button type="button" variant="outline" onClick={() => void handleCopyToCase(selectedTemplate)}>
                    <Copy className="mr-2 h-4 w-4" />
                    复制到当前案件
                  </Button>
                )}
                <Button type="button" onClick={() => void handleCopyToDrafts(selectedTemplate)}>
                  复制到 drafts
                </Button>
              </div>
            )}
          </div>

          {selectedTemplate ? (
            <>
              <div className="flex flex-wrap gap-2">
                {extractTemplatePlaceholders(selectedTemplate).map((item) => (
                  <span key={item} className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {`{${item}}`}
                  </span>
                ))}
              </div>
              <pre className="max-h-[60vh] overflow-y-auto rounded-xl bg-muted/50 p-4 text-sm whitespace-pre-wrap">
                {selectedTemplate.body}
              </pre>
            </>
          ) : (
            <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              暂无模板可预览。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
