import { useState, type FormEvent } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { AlertCircle, FolderOpen, Loader2 } from "lucide-react"
import { createCase } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ensureStarterUserSkillsInitialized } from "@/lib/starter-user-skills"
import { formatAppErrorDetail, toAppError } from "@/lib/app-error"
import { validateCaseName } from "@/lib/case-name"
import { basename, joinPath } from "@/lib/path-utils"
import { showToast } from "@/stores/toast-store"
import type { Case } from "@/types/case"

interface CreateCaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (targetCase: Case) => void | Promise<void>
}

type ErrorField = "name" | "parentDir" | "form" | null

const INITIAL_FORM = {
  name: "",
  parentDir: "",
  caseNumber: "",
  caseType: "",
}

function getErrorMessage(error: unknown): string {
  return formatAppErrorDetail(toAppError(error))
}

export function CreateCaseDialog({
  open: isOpen,
  onOpenChange,
  onCreated,
}: CreateCaseDialogProps) {
  const [form, setForm] = useState(INITIAL_FORM)
  const [error, setError] = useState("")
  const [errorField, setErrorField] = useState<ErrorField>(null)
  const [creating, setCreating] = useState(false)
  const [pickingDirectory, setPickingDirectory] = useState(false)
  const trimmedCaseName = form.name.trim()
  const trimmedParentDir = form.parentDir.trim()
  const parentAlreadyUsesCaseName = Boolean(
    trimmedCaseName
    && trimmedParentDir
    && basename(trimmedParentDir).toLocaleLowerCase("en-US")
      === trimmedCaseName.toLocaleLowerCase("en-US"),
  )
  const finalCasePath = trimmedCaseName && trimmedParentDir
    ? joinPath(trimmedParentDir, trimmedCaseName)
    : ""

  function clearErrorFor(field: Exclude<ErrorField, "form" | null>) {
    if (errorField === field) {
      setError("")
      setErrorField(null)
    }
  }

  function resetDialog() {
    setError("")
    setErrorField(null)
    setForm(INITIAL_FORM)
    setPickingDirectory(false)
  }

  async function handleBrowse() {
    if (creating || pickingDirectory) return
    setPickingDirectory(true)

    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: "选择案件存放位置",
      })

      if (selected) {
        setForm((prev) => ({ ...prev, parentDir: selected }))
        clearErrorFor("parentDir")
      }
    } catch (browseError) {
      setError(`无法打开目录选择器：${getErrorMessage(browseError)}`)
      setErrorField("form")
    } finally {
      setPickingDirectory(false)
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating) return

    const caseNameError = validateCaseName(form.name)
    if (caseNameError) {
      setError(caseNameError)
      setErrorField("name")
      return
    }

    if (!form.parentDir.trim()) {
      setError("请选择案件存放位置")
      setErrorField("parentDir")
      return
    }

    if (parentAlreadyUsesCaseName) {
      setError("存放位置已经是同名目录，请选择它的上一级目录，避免创建重复嵌套文件夹。")
      setErrorField("parentDir")
      return
    }

    setCreating(true)
    setError("")
    setErrorField(null)

    try {
      const targetCase = await createCase(
        form.parentDir.trim(),
        form.name.trim(),
        form.caseNumber.trim() || undefined,
        form.caseType.trim() || undefined,
      )

      try {
        const userHome = await getUserHome()
        await ensureStarterUserSkillsInitialized(userHome)
      } catch (starterSkillError) {
        console.error("Failed to initialize starter user skills:", starterSkillError)
        showToast(
          `预置技能初始化失败：${getErrorMessage(starterSkillError)}`,
          "error",
        )
      }

      await onCreated(targetCase)
      onOpenChange(false)
      resetDialog()
    } catch (createError) {
      setError(getErrorMessage(createError))
      setErrorField("form")
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (creating) return
        if (!nextOpen) {
          resetDialog()
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        size="lg"
        className="gap-0 p-0"
        showCloseButton={!creating}
        aria-describedby="create-case-description"
      >
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void handleCreate(event)}>
          <DialogHeader className="border-b border-border/70 px-5 py-5 pr-14 sm:px-6">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                <FolderOpen className="size-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-lg">新建案件</DialogTitle>
                <DialogDescription id="create-case-description" className="mt-1.5 max-w-lg leading-5">
                  选择一个本地位置，猫头鹰会创建独立案件文件夹并初始化标准目录。
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <DialogBody className="space-y-5 px-5 py-5 sm:px-6 sm:py-6">
            <div className="space-y-2">
              <Label htmlFor="case-name">
                案件名称
                <span className="text-destructive" aria-hidden="true">*</span>
              </Label>
              <Input
                id="case-name"
                value={form.name}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, name: event.target.value }))
                  clearErrorFor("name")
                }}
                placeholder="例如：张三诉李四合同纠纷"
                className="h-10"
                autoFocus
                autoComplete="off"
                disabled={creating}
                aria-invalid={errorField === "name"}
                aria-describedby={errorField === "name" ? "create-case-error" : undefined}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="case-parent-dir">
                父目录（案件存放位置）
                <span className="text-destructive" aria-hidden="true">*</span>
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="case-parent-dir"
                  value={form.parentDir}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, parentDir: event.target.value }))
                    clearErrorFor("parentDir")
                  }}
                  placeholder="选择或输入本地父目录"
                  className="h-10 flex-1"
                  autoComplete="off"
                  disabled={creating}
                  aria-invalid={errorField === "parentDir"}
                  aria-describedby={errorField === "parentDir" ? "create-case-error" : undefined}
                />
                <Button
                  variant="outline"
                  size="lg"
                  className="h-10 shrink-0"
                  onClick={() => void handleBrowse()}
                  type="button"
                  disabled={creating || pickingDirectory}
                >
                  {pickingDirectory ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FolderOpen className="size-4" aria-hidden="true" />
                  )}
                  选择位置
                </Button>
              </div>
              {finalCasePath ? (
                <p
                  className={parentAlreadyUsesCaseName
                    ? "break-all text-xs leading-5 text-destructive"
                    : "break-all text-xs leading-5 text-muted-foreground"}
                >
                  {parentAlreadyUsesCaseName
                    ? "当前父目录已与案件同名，请选择上一级目录。"
                    : `最终路径：${finalCasePath}`}
                </p>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  将在所选父目录下新建以案件名称命名的文件夹。
                </p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="case-number">案号</Label>
                <Input
                  id="case-number"
                  value={form.caseNumber}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, caseNumber: event.target.value }))
                  }
                  placeholder="可选"
                  className="h-10"
                  autoComplete="off"
                  disabled={creating}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="case-type">案由</Label>
                <Input
                  id="case-type"
                  value={form.caseType}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, caseType: event.target.value }))
                  }
                  placeholder="可选"
                  className="h-10"
                  autoComplete="off"
                  disabled={creating}
                />
              </div>
            </div>

            <div className="rounded-2xl border border-border/70 bg-muted p-4">
              <p className="text-xs font-medium text-foreground">将自动创建标准目录</p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                {["materials/", "evidence/", "timeline/", "drafts/", "notes/", "exports/"].map((folder) => (
                  <code key={folder} className="rounded-lg border border-border/70 bg-card px-2 py-1 font-mono">
                    {folder}
                  </code>
                ))}
              </div>
            </div>

            {error ? (
              <div
                id="create-case-error"
                className="flex items-start gap-2.5 rounded-xl border border-destructive/20 bg-destructive/8 px-3 py-2.5 text-sm text-destructive"
                role="alert"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="min-w-0 break-words leading-5">{error}</p>
              </div>
            ) : null}
          </DialogBody>

          <DialogFooter className="m-0 rounded-none rounded-b-xl px-5 py-4 sm:px-6">
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-10"
              onClick={() => onOpenChange(false)}
              disabled={creating}
            >
              取消
            </Button>
            <Button type="submit" size="lg" className="h-10 min-w-28" disabled={creating}>
              {creating ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  正在创建
                </>
              ) : (
                <>
                  <FolderOpen className="size-4" aria-hidden="true" />
                  创建案件
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
