import { useEffect, useId, useState } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { FileUp, Files, FolderOpen } from "lucide-react"
import {
  fileExists,
  importMaterial,
  importMaterialDirectory,
  listDirectory,
  authorizeExternalPath,
  pathExists,
} from "@/commands/fs"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import {
  countFilesInTree,
  getImportedDirectoryDestination,
  getImportTargetLabel,
  type CaseImportTarget,
} from "@/lib/material-import"
import { basename, joinPath } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"

interface ImportMaterialsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  casePath: string
  initialTarget?: CaseImportTarget
  lockTarget?: boolean
}

type ImportSelection =
  | { kind: "files"; paths: string[] }
  | { kind: "directory"; path: string; fileCount: number }

export function ImportMaterialsDialog({
  open: isOpen,
  onOpenChange,
  casePath,
  initialTarget,
  lockTarget = false,
}: ImportMaterialsDialogProps) {
  const setFileTree = useAppStore((s) => s.setFileTree)
  const targetFieldId = useId()
  const defaultTarget: CaseImportTarget = initialTarget ?? "materials"
  const [target, setTarget] = useState<CaseImportTarget>(defaultTarget)
  const [selection, setSelection] = useState<ImportSelection | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setTarget(defaultTarget)
    } else {
      setSelection(null)
      setErrors([])
      setImporting(false)
    }
  }, [isOpen, defaultTarget])

  async function handleSelectFiles() {
    const selected = await open({
      directory: false,
      multiple: true,
      title: "选择要导入的材料",
    })

    if (!selected) {
      return
    }

    setSelection({
      kind: "files",
      paths: Array.isArray(selected) ? selected : [selected],
    })
    setErrors([])
  }

  async function handleSelectDirectory() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择要导入的文件夹",
    })

    if (!selected || Array.isArray(selected)) {
      return
    }

    await authorizeExternalPath(selected, "read")
    const nodes = await listDirectory(selected)
    setSelection({
      kind: "directory",
      path: selected,
      fileCount: countFilesInTree(nodes),
    })
    setErrors([])
  }

  async function handleImport() {
    if (!selection) {
      setErrors(["请先选择要导入的文件或文件夹"])
      return
    }

    setImporting(true)
    const skipped: string[] = []
    const failed: string[] = []
    let importedCount = 0

    try {
      if (selection.kind === "files") {
        for (const file of selection.paths) {
          const targetPath = joinPath(casePath, target, basename(file))

          if (await fileExists(targetPath)) {
            skipped.push(basename(file))
            continue
          }

          try {
            await importMaterial(casePath, file, target)
            importedCount += 1
          } catch (error) {
            failed.push(
              `${basename(file)}：${error instanceof Error ? error.message : String(error)}`,
            )
          }
        }
      } else {
        if (selection.fileCount === 0) {
          failed.push(`文件夹「${basename(selection.path)}」中没有可导入的文件。`)
        } else {
          const targetPath = getImportedDirectoryDestination(casePath, target, selection.path)

          if (await pathExists(targetPath)) {
            skipped.push(`${basename(selection.path)}（同名文件夹已存在）`)
          } else {
            try {
              importedCount = (await importMaterialDirectory(casePath, selection.path, target)).length
            } catch (error) {
              failed.push(
                `${basename(selection.path)}：${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
        }
      }

      const tree = await listDirectory(casePath)
      setFileTree(tree)

      const nextErrors: string[] = []
      if (skipped.length > 0) {
        nextErrors.push(`已跳过同名项目：${skipped.join("、")}`)
      }
      if (failed.length > 0) {
        nextErrors.push(...failed)
      }
      setErrors(nextErrors)

      if (importedCount > 0) {
        useAppStore.getState().bumpDataVersion()
        if (nextErrors.length === 0) {
          onOpenChange(false)
        }
        const targetLabel = getImportTargetLabel(target)
        showToast(
          selection.kind === "directory"
            ? `已导入文件夹中的 ${importedCount} 个文件到"${targetLabel}"`
            : `已导入 ${importedCount} 个文件到"${targetLabel}"`,
          "success",
        )
      }
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>导入材料</DialogTitle>
        </DialogHeader>

        <DialogBody className="min-w-0 space-y-4 px-0.5 py-2">
          <div className="space-y-3">
            <div className="flex items-center gap-6">
              <Label id={`${targetFieldId}-label`} className="shrink-0">目标目录</Label>
              <RadioGroup
                value={target}
                disabled={lockTarget}
                onValueChange={(value) => {
                  if (value) setTarget(value as CaseImportTarget)
                }}
                aria-labelledby={`${targetFieldId}-label`}
                className="flex w-auto flex-row gap-6"
              >
                <Label
                  htmlFor={`${targetFieldId}-materials`}
                  className={lockTarget ? "cursor-not-allowed opacity-60" : "cursor-pointer"}
                >
                  <RadioGroupItem id={`${targetFieldId}-materials`} value="materials" />
                  materials/ 原始材料
                </Label>
                <Label
                  htmlFor={`${targetFieldId}-evidence`}
                  className={lockTarget ? "cursor-not-allowed opacity-60" : "cursor-pointer"}
                >
                  <RadioGroupItem id={`${targetFieldId}-evidence`} value="evidence" />
                  evidence/ 证据材料
                </Label>
              </RadioGroup>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium">导入源</div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={handleSelectFiles}>
                  <Files className="mr-2 h-4 w-4" />
                  选择文件
                </Button>
                <Button type="button" variant="outline" onClick={handleSelectDirectory}>
                  <FolderOpen className="mr-2 h-4 w-4" />
                  选择文件夹
                </Button>
              </div>
            </div>

            <div className="min-w-0 rounded-xl border border-dashed bg-muted/20 p-4">
              {selection?.kind === "files" ? (
                <div className="min-w-0 space-y-2">
                  <div className="text-sm text-muted-foreground">
                    已选择 {selection.paths.length} 个文件
                  </div>
                  <div className="max-h-36 min-w-0 space-y-1 overflow-y-auto">
                    {selection.paths.map((file) => (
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
              ) : selection?.kind === "directory" ? (
                <div className="space-y-2 text-sm">
                  <div className="font-medium text-foreground">
                    已选择文件夹：{basename(selection.path)}
                  </div>
                  <div className="text-muted-foreground">
                    将保留原文件夹名称与内部结构导入到
                    {" "}
                    <span className="font-mono">
                      {target}/{basename(selection.path)}/
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    当前检测到 {selection.fileCount} 个文件
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-6 text-center text-sm text-muted-foreground">
                  <FileUp className="h-6 w-6" />
                  <p>可一次选择多个文件，或选择一个文件夹批量导入。</p>
                </div>
              )}
            </div>

            <div className="rounded-xl border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
              文件会被复制到 <span className="font-mono">{target}/</span> 下，原文件不会被移动或修改。选择文件夹时会保留原文件夹名称与内部目录结构。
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
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={importing}>
            取消
          </Button>
          <Button onClick={handleImport} disabled={importing || !selection}>
            {importing ? "导入中..." : "导入"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
