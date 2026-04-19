import { useEffect, useMemo, useState } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { FileUp, Files } from "lucide-react"
import { fileExists, importMaterial, listDirectory } from "@/commands/fs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { MATERIAL_CATEGORIES } from "@/lib/case-folders"
import { basename } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { MaterialCategory } from "@/types/case"

interface ImportMaterialsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  casePath: string
}

export function ImportMaterialsDialog({
  open: isOpen,
  onOpenChange,
  casePath,
}: ImportMaterialsDialogProps) {
  const setFileTree = useAppStore((s) => s.setFileTree)
  const [category, setCategory] = useState<MaterialCategory>("contracts")
  const [files, setFiles] = useState<string[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (!isOpen) {
      setCategory("contracts")
      setFiles([])
      setErrors([])
      setImporting(false)
    }
  }, [isOpen])

  const selectedCategory = useMemo(
    () => MATERIAL_CATEGORIES.find((item) => item.value === category) ?? MATERIAL_CATEGORIES[0],
    [category],
  )

  async function handleSelectFiles() {
    const selected = await open({
      directory: false,
      multiple: true,
      title: "选择要导入的材料",
    })

    if (!selected) {
      return
    }

    setFiles(Array.isArray(selected) ? selected : [selected])
  }

  async function handleImport() {
    if (files.length === 0) {
      setErrors(["请先选择要导入的文件"])
      return
    }

    setImporting(true)
    const skipped: string[] = []
    const failed: string[] = []
    let importedCount = 0

    try {
      for (const file of files) {
        const targetPath = `${casePath}/materials/${category}/${basename(file)}`

        if (await fileExists(targetPath)) {
          skipped.push(basename(file))
          continue
        }

        try {
          await importMaterial(casePath, file, category)
          importedCount += 1
        } catch (error) {
          failed.push(`${basename(file)}：${String(error)}`)
        }
      }

      const tree = await listDirectory(casePath)
      setFileTree(tree)

      const nextErrors: string[] = []
      if (skipped.length > 0) {
        nextErrors.push(`已跳过同名文件：${skipped.join("、")}`)
      }
      if (failed.length > 0) {
        nextErrors.push(...failed)
      }
      setErrors(nextErrors)

      if (importedCount > 0) {
        const summary = `已导入 ${importedCount} 个文件到“${selectedCategory.label}”`
        if (nextErrors.length === 0) {
          onOpenChange(false)
        }
        showToast(summary, "success")
      }
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl overflow-hidden">
        <DialogHeader>
          <DialogTitle>导入材料</DialogTitle>
        </DialogHeader>

        <div className="min-w-0 space-y-4 py-2">
          <div className="min-w-0 space-y-3">
            <div className="text-sm font-medium">目标分类</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {MATERIAL_CATEGORIES.map((item) => {
                const selected = category === item.value

                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setCategory(item.value)}
                    className={`rounded-xl border px-3 py-3 text-left transition-colors ${
                      selected
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <div className="text-sm font-medium">{item.label}</div>
                    <div className="mt-1 text-xs text-muted-foreground">{item.description}</div>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium">文件</div>
              <Button type="button" variant="outline" onClick={handleSelectFiles}>
                <Files className="mr-2 h-4 w-4" />
                选择文件
              </Button>
            </div>

            <div className="min-w-0 rounded-xl border border-dashed bg-muted/20 p-4">
              {files.length > 0 ? (
                <div className="min-w-0 space-y-2">
                  <div className="text-sm text-muted-foreground">已选择 {files.length} 个文件</div>
                  <div className="max-h-36 min-w-0 space-y-1 overflow-y-auto">
                    {files.map((file) => (
                      <TruncatedTextTooltip
                        key={file}
                        text={basename(file)}
                        className="rounded-md bg-background px-2 py-1 text-sm"
                        tooltipClassName="max-w-md"
                        align="start"
                      />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-6 text-center text-sm text-muted-foreground">
                  <FileUp className="h-6 w-6" />
                  <p>点击“选择文件”后可一次导入多个材料。</p>
                </div>
              )}
            </div>

            <div className="rounded-xl border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
              文件会被复制到 <span className="font-mono">materials/{category}/</span> 下，原文件不会被移动或修改。
            </div>
          </div>

          {errors.length > 0 && (
            <div className="min-w-0 space-y-1 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {errors.map((error) => (
                <p key={error} className="break-all">
                  {error}
                </p>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={importing}>
            取消
          </Button>
          <Button onClick={handleImport} disabled={importing || files.length === 0}>
            {importing ? "导入中..." : "导入"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
