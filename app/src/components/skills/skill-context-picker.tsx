import { Button } from "@/components/ui/button"
import { getFileName } from "@/lib/path-utils"
import type { Skill } from "@/lib/skills-registry"

interface SkillContextPickerProps {
  skill: Skill
  currentCase: boolean
  selectedPath: string | null
  selectedKind?: "file" | "directory"
  onRun: () => void
}

function getStatus(props: SkillContextPickerProps): {
  label: string
  disableButton: boolean
} {
  const { skill, currentCase, selectedPath, selectedKind } = props

  if (!currentCase) {
    return {
      label: "请先打开案件",
      disableButton: false,
    }
  }

  if (skill.contextType === "none") {
    return {
      label: "无需选择上下文",
      disableButton: false,
    }
  }

  if (!selectedPath) {
    return {
      label: "请先在文件树选择文件/文件夹",
      disableButton: true,
    }
  }

  if (skill.contextType === "file" && selectedKind !== "file") {
    return {
      label: "此技能需要选择文件",
      disableButton: true,
    }
  }

  if (skill.contextType === "folder" && selectedKind !== "directory") {
    return {
      label: "此技能需要选择文件夹",
      disableButton: true,
    }
  }

  return {
    label: `已选：${getFileName(selectedPath)}${selectedKind === "directory" ? "/" : ""}`,
    disableButton: false,
  }
}

export function SkillContextPicker(props: SkillContextPickerProps) {
  const status = getStatus(props)

  return (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
      <span className="text-xs text-muted-foreground">{status.label}</span>
      <Button type="button" size="sm" onClick={props.onRun} disabled={status.disableButton}>
        运行技能
      </Button>
    </div>
  )
}
