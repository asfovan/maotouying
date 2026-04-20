import { useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Template } from "@/types/template"

interface TemplatePickDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  templates: Template[]
  onConfirm: (template: Template) => void
}

export function TemplatePickDialog({
  open,
  onOpenChange,
  templates,
  onConfirm,
}: TemplatePickDialogProps) {
  const [selectedId, setSelectedId] = useState<string>("")

  const selectedTemplate = templates.find((item) => item.id === selectedId) ?? templates[0]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>选择模板</DialogTitle>
          <DialogDescription>选择本次起草要使用的案件模板或用户模板。</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 md:grid-cols-[280px_1fr]">
          <div className="space-y-2 rounded-xl border p-3">
            {templates.map((template) => (
              <button
                key={template.id}
                type="button"
                onClick={() => setSelectedId(template.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${
                  (selectedTemplate?.id ?? template.id) === template.id
                    ? "border-primary bg-primary/5"
                    : "border-transparent hover:border-border hover:bg-muted/40"
                }`}
              >
                <div className="font-medium">{template.name}</div>
                <div className="text-xs text-muted-foreground">
                  {template.scope === "case" ? "案件级" : "用户级"} / {template.category}
                </div>
              </button>
            ))}
          </div>

          <div className="space-y-3 rounded-xl border p-4">
            <div>
              <div className="text-lg font-semibold">{selectedTemplate?.name ?? "未选择模板"}</div>
              <div className="text-sm text-muted-foreground">
                {selectedTemplate?.description || "该模板未填写说明。"}
              </div>
            </div>
            <pre className="max-h-[40vh] overflow-y-auto rounded-lg bg-muted/50 p-3 text-xs whitespace-pre-wrap">
              {selectedTemplate?.body ?? "暂无模板正文"}
            </pre>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            onClick={() => {
              if (selectedTemplate) {
                onConfirm(selectedTemplate)
              }
            }}
            disabled={!selectedTemplate}
          >
            使用模板
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
