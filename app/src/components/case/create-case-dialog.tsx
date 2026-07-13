import { useState } from "react"
import { open } from "@tauri-apps/plugin-dialog"
import { FolderOpen } from "lucide-react"
import { createCase } from "@/commands/fs"
import { getUserHome } from "@/commands/system"
import { Button } from "@/components/ui/button"
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ensureStarterUserSkillsInitialized } from "@/lib/starter-user-skills"
import { validateCaseName } from "@/lib/case-name"
import { showToast } from "@/stores/toast-store"
import type { Case } from "@/types/case"

interface CreateCaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (targetCase: Case) => void
}

const INITIAL_FORM = {
  name: "",
  parentDir: "",
  caseNumber: "",
  caseType: "",
}

export function CreateCaseDialog({
  open: isOpen,
  onOpenChange,
  onCreated,
}: CreateCaseDialogProps) {
  const [form, setForm] = useState(INITIAL_FORM)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)

  async function handleBrowse() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "选择案件存放位置",
    })

    if (selected) {
      setForm((prev) => ({ ...prev, parentDir: selected }))
    }
  }

  async function handleCreate() {
    const caseNameError = validateCaseName(form.name)
    if (caseNameError) {
      setError(caseNameError)
      return
    }

    if (!form.parentDir.trim()) {
      setError("请选择案件存放位置")
      return
    }

    setCreating(true)
    setError("")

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
          `预置技能初始化失败：${starterSkillError instanceof Error ? starterSkillError.message : String(starterSkillError)}`,
          "error",
        )
      }

      onCreated(targetCase)
      onOpenChange(false)
      setForm(INITIAL_FORM)
    } catch (err) {
      setError(String(err))
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setError("")
          setForm(INITIAL_FORM)
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>新建案件</DialogTitle>
        </DialogHeader>
        <p className="text-xs leading-relaxed text-muted-foreground">
          将在所选「存放位置」下,以「案件名称」为名创建文件夹,并初始化{" "}
          <code className="rounded bg-muted px-1 py-0.5">materials/</code>、
          <code className="rounded bg-muted px-1 py-0.5">evidence/</code>、
          <code className="rounded bg-muted px-1 py-0.5">drafts/</code>、
          <code className="rounded bg-muted px-1 py-0.5">notes/</code>、
          <code className="rounded bg-muted px-1 py-0.5">exports/</code> 子目录。
        </p>
        <div className="flex flex-col gap-4 py-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="case-name">案件名称</Label>
            <Input
              id="case-name"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="例如：张三 v 李四 合同纠纷"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="case-parent-dir">存放位置</Label>
            <div className="flex gap-2">
              <Input
                id="case-parent-dir"
                value={form.parentDir}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, parentDir: event.target.value }))
                }
                placeholder="/Users/you/cases"
                className="flex-1"
              />
              <Button variant="outline" size="icon" onClick={handleBrowse} type="button">
                <FolderOpen className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="case-number">案号</Label>
              <Input
                id="case-number"
                value={form.caseNumber}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, caseNumber: event.target.value }))
                }
                placeholder="可选"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="case-type">案由</Label>
              <Input
                id="case-type"
                value={form.caseType}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, caseType: event.target.value }))
                }
                placeholder="可选"
              />
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleCreate} disabled={creating}>
            {creating ? "创建中..." : "创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
