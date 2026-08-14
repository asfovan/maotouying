import { Button } from "@/components/ui/button"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { convertFileSrc } from "@tauri-apps/api/core"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  ChevronRight,
  ChevronDown,
  Copy,
  ExternalLink,
  FileSearch,
  Folder,
  FolderOpen,
  Link2,
  MessageSquarePlus,
  Printer,
  RefreshCw,
  Save as SaveIcon,
  ShieldCheck,
  Sparkles,
  Timer,
  Trash2,
} from "lucide-react"
import { authorizeExternalPath, copyFile, deleteFile, readFile } from "@/commands/fs"
import { FileTypeIcon } from "@/components/ui/file-type-icon"
import { ScrollArea } from "@/components/ui/scroll-area"
import { TruncatedTextTooltip } from "@/components/ui/truncated-text-tooltip"
import { useOcrAvailability } from "@/hooks/use-llm-config-for-ocr"
import { getCaseFolderInfo } from "@/lib/case-folders"
import { shouldAutoExpandTreeNode } from "@/lib/material-import"
import {
  readCaseDocumentText,
  UNIFIED_DOCUMENT_READ_EXTENSIONS,
} from "@/lib/document-text"
import { getFileCategory } from "@/lib/file-types"
import { TIMELINE_SUPPORTED_EXTENSIONS } from "@/lib/timeline-generator"
import { getWorkflowActionDecision } from "@/lib/workflow-authorization"
import {
  formatPathForClipboard,
  getFileExtension,
  getFileName,
  relativePath,
  resolvePath,
} from "@/lib/path-utils"
import { useRunSkill, type SkillRunTarget } from "@/hooks/use-run-skill"
import { useAppStore } from "@/stores/app-store"
import { useSkillCatalogStore } from "@/stores/skill-catalog-store"
import { useEvidenceBookStore } from "@/stores/evidence-book-store"
import { useTimelineGenerationStore } from "@/stores/timeline-generation-store"
import { useTimelineEventsStore } from "@/stores/timeline-events-store"
import { useDocumentDesensitizationStore } from "@/stores/document-desensitization-store"
import { showErrorToast, showToast } from "@/stores/toast-store"
import {
  getDirtyDocuments,
  useEditorSessionStore,
} from "@/stores/editor-session-store"
import type { FileNode } from "@/types/case"
import type { Skill } from "@/lib/skill-types"
import type { FolderSkillExecutionPlan } from "@/lib/folder-skill-types"
import { FolderSkillPlanSummary } from "@/components/skills/folder-skill-plan-summary"
import { usePkulawDocumentAction } from "@/hooks/use-pkulaw-document-action"

type ContextMenuState =
  | {
      x: number
      y: number
      target: "blank"
    }
  | {
      x: number
      y: number
      target: "file" | "dir"
      node: FileNode
    }

const SUBMENU_OFFSET = 4

function comparablePath(path: string): string {
  const resolved = resolvePath(path).replace(/\/+$/, "")
  return /^[A-Za-z]:\//.test(resolved) || resolved.startsWith("//")
    ? resolved.toLocaleLowerCase("en-US")
    : resolved
}

function isSamePath(first: string | null | undefined, second: string | null | undefined) {
  return Boolean(first && second && comparablePath(first) === comparablePath(second))
}

async function revealNodeInFileManager(node: FileNode) {
  if (node.is_dir) {
    await openPath(node.path)
  } else {
    await revealItemInDir(node.path)
  }
}

async function copyNodePath(path: string) {
  const copiedPath = formatPathForClipboard(path)
  await navigator.clipboard.writeText(copiedPath)
  showToast(`已复制路径：${copiedPath}`, "success")
}

function isPathAffected(targetPath: string, candidatePath: string | null | undefined) {
  if (!candidatePath) {
    return false
  }

  const normalizedTarget = comparablePath(targetPath)
  const normalizedCandidate = comparablePath(candidatePath)

  return (
    normalizedCandidate === normalizedTarget ||
    normalizedCandidate.startsWith(`${normalizedTarget}/`)
  )
}

function TreeNode({
  node,
  depth,
  activeFilePath,
  onSelectFile,
  onOpenMenu,
}: {
  node: FileNode
  depth: number
  activeFilePath: string | null
  onSelectFile: (node: FileNode) => void
  onOpenMenu: (event: React.MouseEvent, target: "file" | "dir", node: FileNode) => void
}) {
  const [expanded, setExpanded] = useState(() =>
    shouldAutoExpandTreeNode({
      depth,
      node,
    }),
  )
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)

  const paddingLeft = 12 + depth * 16

  useEffect(() => {
    if (node.is_dir && activeFilePath && isPathAffected(node.path, activeFilePath)) {
      setExpanded(true)
    }
  }, [activeFilePath, node.is_dir, node.path])

  if (node.is_dir) {
    return (
      <div>
        <Button unstyled
          variant="ghost"
          onClick={() => setExpanded((current) => !current)}
          onContextMenu={(event) => onOpenMenu(event, "dir", node)}
          className="flex w-full min-w-0 items-center gap-1 rounded-md border border-transparent py-1 pr-2 text-sm text-muted-foreground transition-[background-color,border-color,color] hover:bg-border hover:text-foreground"
          style={{ paddingLeft }}
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <TruncatedTextTooltip
            text={node.name}
            className="flex-1 text-left"
            tooltipClassName="max-w-md"
            side="right"
            align="start"
          />
        </Button>
        {expanded && node.children?.map((child) => (
          <TreeNode
            key={child.path}
            node={child}
            depth={depth + 1}
            activeFilePath={activeFilePath}
            onSelectFile={onSelectFile}
            onOpenMenu={onOpenMenu}
          />
        ))}
      </div>
    )
  }

  const isSelected = isSamePath(activeFilePath, node.path)

  return (
    <Button unstyled
      variant="ghost"
      onClick={() => onSelectFile(node)}
      onContextMenu={(event) => {
        setSelectedFile(node.path)
        onOpenMenu(event, "file", node)
      }}
      className={`flex w-full min-w-0 items-center gap-1 rounded-md border py-1 pr-2 text-sm transition-[background-color,border-color,color] ${
        isSelected
          ? "border-border bg-workspace font-medium text-foreground"
          : "border-transparent text-muted-foreground hover:bg-border hover:text-foreground"
      }`}
      style={{ paddingLeft: paddingLeft + 14 }}
    >
      <FileTypeIcon filePath={node.path} />
      <TruncatedTextTooltip
        text={node.name}
        className="flex-1 text-left"
        tooltipClassName="max-w-md"
        side="right"
        align="start"
      />
    </Button>
  )
}

function escapeHtml(input: string) {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function isContractFile(path: string): boolean {
  const ext = getFileExtension(path)
  return ext === "pdf" || ext === "docx" || ext === "doc"
}

function isDocumentDesensitizationFile(path: string): boolean {
  const ext = getFileExtension(path)
  return UNIFIED_DOCUMENT_READ_EXTENSIONS.has(ext) || ext === "md" || ext === "markdown" || ext === "txt"
}

async function printFile(
  node: FileNode,
  options: {
    casePath?: string | null
    ocrConfig?: ReturnType<typeof useOcrAvailability>["config"]
  },
) {
  const { casePath, ocrConfig } = options
  const category = getFileCategory(node.path)
  const title = getFileName(node.path)

  if (category === "image") {
    const src = convertFileSrc(node.path)
    const printWindow = window.open("", "_blank", "width=960,height=720")
    if (!printWindow) {
      throw new Error("无法打开打印窗口")
    }

    printWindow.document.write(`
      <html>
        <head><title>${escapeHtml(title)}</title></head>
        <body style="margin:0;display:flex;align-items:center;justify-content:center;background:#fff;">
          <img src="${src}" style="max-width:100%;max-height:100vh;object-fit:contain;" />
          <script>
            const img = document.querySelector('img');
            if (img) {
              img.onload = () => { window.print(); };
            }
          <\/script>
        </body>
      </html>
    `)
    printWindow.document.close()
    return
  }

  if (category === "audio" || category === "video" || category === "unknown") {
    throw new Error("该文件类型暂不支持打印")
  }

  let content = ""
  const extension = getFileExtension(node.path)

  if (UNIFIED_DOCUMENT_READ_EXTENSIONS.has(extension)) {
    if (!casePath) {
      throw new Error("未打开案件，无法打印当前文件正文。")
    }

    const result = await readCaseDocumentText({
      casePath,
      absoluteFilePath: node.path,
      ocrConfig,
      owner: "print",
      bumpDataVersion: true,
    })
    content = result.text
  } else {
    content = await readFile(node.path)
  }

  const printWindow = window.open("", "_blank", "width=960,height=720")
  if (!printWindow) {
    throw new Error("无法打开打印窗口")
  }

  printWindow.document.write(`
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
        <style>
          body { margin: 32px; font-family: "Segoe UI", sans-serif; color: #111827; }
          h1 { margin: 0 0 16px; font-size: 20px; }
          pre { white-space: pre-wrap; word-break: break-word; font: 14px/1.7 ui-monospace, SFMono-Regular, Menlo, monospace; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(title)}</h1>
        <pre>${escapeHtml(content)}</pre>
        <script>window.onload = () => window.print();<\/script>
      </body>
    </html>
  `)
  printWindow.document.close()
}

export function FileTree({ onRefresh }: { onRefresh?: () => void | Promise<void> }) {
  const fileTree = useAppStore((s) => s.fileTree)
  const currentCase = useAppStore((s) => s.currentCase)
  const activeFilePath = useAppStore((state) => {
    const pane = state.workspacePanes.find(
      (item) => item.id === state.focusedWorkspacePaneId,
    ) ?? state.workspacePanes[0]
    const activeTab = pane?.tabs.find((tab) => tab.id === pane.activeTabId)
    return activeTab?.type === "file" ? activeTab.path : null
  })
  const selectedFile = useAppStore((s) => s.selectedFile)
  const addPendingChatMention = useAppStore((s) => s.addPendingChatMention)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)
  const setFileContent = useAppStore((s) => s.setFileContent)
  const setActiveView = useAppStore((s) => s.setActiveView)
  const openWorkspaceView = useAppStore((s) => s.openWorkspaceView)
  const openFileTab = useAppStore((s) => s.openFileTab)
  const removeFileTabsUnderPath = useAppStore((s) => s.removeFileTabsUnderPath)
  const contractReviewFile = useAppStore((s) => s.contractReviewFile)
  const setContractReviewFile = useAppStore((s) => s.setContractReviewFile)
  const documentDesensitizationFile = useAppStore((s) => s.documentDesensitizationFile)
  const setDocumentDesensitizationFile = useAppStore((s) => s.setDocumentDesensitizationFile)
  const requestDocumentDesensitizationRun = useAppStore((s) => s.requestDocumentDesensitizationRun)
  const evidencePreviewFile = useEvidenceBookStore((s) => s.previewFile)
  const setEvidencePreviewFile = useEvidenceBookStore((s) => s.setPreviewFile)
  const timelinePreviewFile = useTimelineEventsStore((s) => s.previewFile)
  const setTimelinePreviewFile = useTimelineEventsStore((s) => s.setPreviewFile)
  const pendingGenerationTarget = useTimelineGenerationStore((s) => s.pendingGenerationTarget)
  const setPendingGenerationTarget = useTimelineGenerationStore((s) => s.setPendingGenerationTarget)
  const { runSkill } = useRunSkill()
  const catalogSkills = useSkillCatalogStore((state) => state.skills)
  const ocrAvailability = useOcrAvailability()
  const pkulawDocumentAction = usePkulawDocumentAction()
  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [skillSubmenuTop, setSkillSubmenuTop] = useState<number | null>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FileNode | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [largeFolderSkill, setLargeFolderSkill] = useState<{
    skillId: string
    skillName: string
    plan: FolderSkillExecutionPlan
    target: SkillRunTarget
  } | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  function closeSkillMenu() {
    setSkillSubmenuTop(null)
  }

  function openSkillMenu(event: React.MouseEvent<HTMLButtonElement> | React.FocusEvent<HTMLButtonElement>) {
    setSkillSubmenuTop(event.currentTarget.getBoundingClientRect().top)
  }

  function openBlankMenu(event: React.MouseEvent) {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY, target: "blank" })
    closeSkillMenu()
  }

  useEffect(() => {
    if (!menu) {
      return
    }

    const closeMenu = () => setMenu(null)
    window.addEventListener("click", closeMenu)
    window.addEventListener("blur", closeMenu)

    return () => {
      window.removeEventListener("click", closeMenu)
      window.removeEventListener("blur", closeMenu)
    }
  }, [menu])

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) {
      setMenuPosition(null)
      return
    }

    const rect = menuRef.current.getBoundingClientRect()

    const margin = 8
    let top = menu.y
    let left = menu.x
    if (top + rect.height + margin > window.innerHeight) {
      top = Math.max(margin, window.innerHeight - rect.height - margin)
    }
    if (left + rect.width + margin > window.innerWidth) {
      left = Math.max(margin, window.innerWidth - rect.width - margin)
    }
    setMenuPosition(top === menu.y && left === menu.x ? null : { top, left })
  }, [menu, skillSubmenuTop])

  function isProtectedCaseDirectory(node: FileNode) {
    if (!currentCase || !node.is_dir) {
      return false
    }

    const relativeNodePath = relativePath(currentCase.path, node.path)
    return Boolean(getCaseFolderInfo(relativeNodePath))
  }

  function clearDeletedPathState(targetPath: string) {
    for (const document of getDirtyDocuments()) {
      if (isPathAffected(targetPath, document.filePath)) {
        useEditorSessionStore.getState().clearDirty(document.casePath, document.filePath)
      }
    }

    if (isPathAffected(targetPath, selectedFile)) {
      setSelectedFile(null)
      setFileContent("")
    }
    removeFileTabsUnderPath(targetPath)

    if (isPathAffected(targetPath, contractReviewFile)) {
      setContractReviewFile(null)
    }

    if (isPathAffected(targetPath, documentDesensitizationFile)) {
      setDocumentDesensitizationFile(null)
    }

    if (isPathAffected(targetPath, evidencePreviewFile)) {
      setEvidencePreviewFile(null)
    }

    if (isPathAffected(targetPath, timelinePreviewFile)) {
      setTimelinePreviewFile(null)
    }

    if (isPathAffected(targetPath, pendingGenerationTarget)) {
      setPendingGenerationTarget(null)
    }

    useAppStore.setState((state) => ({
      pendingChatMentions: state.pendingChatMentions.filter(
        (mention) => !isPathAffected(targetPath, mention.path),
      ),
    }))
  }

  function requestDelete(node: FileNode) {
    setMenu(null)
    closeSkillMenu()

    if (isProtectedCaseDirectory(node)) {
      showToast("系统内置目录不可删除。", "error")
      return
    }

    setDeleteTarget(node)
  }

  function addNodeToChat(node: FileNode, kind: "file" | "directory") {
    addPendingChatMention({
      title: getFileName(node.path),
      path: node.path,
      kind,
    })
  }

  function askAiAboutNode(node: FileNode, kind: "file" | "directory") {
    if (openWorkspaceView("assistant")) {
      addNodeToChat(node, kind)
    }
  }

  function handleSelectFile(node: FileNode) {
    if (openFileTab(node.path)) {
      addNodeToChat(node, "file")
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return
    }

    setDeleting(true)

    try {
      await deleteFile(deleteTarget.path)
      clearDeletedPathState(deleteTarget.path)
      await onRefresh?.()
      showToast(
        deleteTarget.is_dir
          ? `已删除文件夹：${deleteTarget.name}`
          : `已删除文件：${deleteTarget.name}`,
        "success",
      )
      setDeleteTarget(null)
    } catch (error) {
      showErrorToast(error, { operation: "删除" })
    } finally {
      setDeleting(false)
    }
  }

  async function requestSkillRun(skill: Skill, node: FileNode) {
    const result = await runSkill(skill.id, {
      target: {
        path: node.path,
        kind: node.is_dir ? "directory" : "file",
      },
    })
    if (result.status === "requires-confirmation") {
      setLargeFolderSkill({
        skillId: skill.id,
        skillName: skill.name,
        plan: result.plan,
        target: result.target,
      })
    }
  }

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  return (
    <>
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => {
        if (!open && !deleting) {
          setDeleteTarget(null)
        }
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget?.is_dir ? "删除文件夹" : "删除文件"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.is_dir
                ? `即将删除「${deleteTarget.name}」及其内部全部内容。此操作不可撤销。`
                : `即将删除文件「${deleteTarget?.name ?? ""}」。此操作不可撤销。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={() => void handleConfirmDelete()}>
              {deleting ? "删除中..." : "确认删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(largeFolderSkill)} onOpenChange={(open) => {
        if (!open) {
          setLargeFolderSkill(null)
        }
      }}>
        <AlertDialogContent size="md">
          <AlertDialogHeader>
            <AlertDialogTitle>仍然运行「{largeFolderSkill?.skillName ?? "技能"}」？</AlertDialogTitle>
            <AlertDialogDescription>
              已完成目录预检。请确认下面的处理策略、工作量和覆盖范围。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {largeFolderSkill ? <FolderSkillPlanSummary plan={largeFolderSkill.plan} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="default"
              onClick={() => {
                const pending = largeFolderSkill
                setLargeFolderSkill(null)
                if (pending) {
                  void runSkill(pending.skillId, {
                    target: pending.target,
                    confirmedPlan: pending.plan,
                    confirmedPlanId: pending.plan.planId,
                  }).then((result) => {
                    if (result.status === "requires-confirmation") {
                      setLargeFolderSkill({
                        ...pending,
                        plan: result.plan,
                        target: result.target,
                      })
                    }
                  })
                }
              }}
            >
              仍然运行
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ScrollArea
        hideScrollbar
        data-app-context-menu="allowed"
        className="h-full min-w-0 overflow-hidden rounded-xl bg-[#F2EEE6]"
        onContextMenu={openBlankMenu}
      >
        <div
          className="relative min-h-full p-2"
        >
          {fileTree.map((node) => (
            <TreeNode
              key={node.path}
              node={node}
              depth={0}
              activeFilePath={activeFilePath}
              onSelectFile={handleSelectFile}
              onOpenMenu={(event, target, targetNode) => {
                event.preventDefault()
                event.stopPropagation()
                setMenu({
                  x: event.clientX,
                  y: event.clientY,
                  target,
                  node: targetNode,
                })
                closeSkillMenu()
              }}
            />
          ))}
          {menu && createPortal(
            <>
              <div
                ref={menuRef}
                className="fixed z-[90] min-w-32 rounded-lg border bg-popover p-1 shadow-lg"
                style={{
                  top: menuPosition?.top ?? menu.y,
                  left: menuPosition?.left ?? menu.x,
                }}
              >
              <Button unstyled
                variant="ghost"
                type="button"
                onMouseEnter={closeSkillMenu}
                onFocus={closeSkillMenu}
                onClick={() => {
                  setMenu(null)
                  onRefresh?.()
                }}
                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
              >
                <RefreshCw className="h-4 w-4" />
                刷新
              </Button>
              {menu.target === "file" && menu.node && (
                <>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={() => {
                      setMenu(null)
                      askAiAboutNode(menu.node, "file")
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    问 AI
                  </Button>
                  {/\.md$/i.test(menu.node.path) ? (
                    <>
                      <Button unstyled
                        variant="ghost"
                        type="button"
                        onMouseEnter={closeSkillMenu}
                        onFocus={closeSkillMenu}
                        onClick={() => {
                          const filePath = menu.node.path
                          setMenu(null)
                          void pkulawDocumentAction.run({
                            action: "verify_provisions",
                            filePath,
                          })
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        法条校验
                      </Button>
                      <Button unstyled
                        variant="ghost"
                        type="button"
                        onMouseEnter={closeSkillMenu}
                        onFocus={closeSkillMenu}
                        onClick={() => {
                          const filePath = menu.node.path
                          setMenu(null)
                          void pkulawDocumentAction.run({
                            action: "get_linked_content",
                            filePath,
                          })
                        }}
                        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                      >
                        <Link2 className="h-4 w-4" />
                        生成法条链接
                      </Button>
                    </>
                  ) : null}
                  {TIMELINE_SUPPORTED_EXTENSIONS.has(
                    getFileExtension(menu.node.path),
                  ) && (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onMouseEnter={closeSkillMenu}
                      onFocus={closeSkillMenu}
                      onClick={() => {
                        setMenu(null)
                        const decision = getWorkflowActionDecision("timeline", "execute")
                        if (decision.allowed) {
                          setPendingGenerationTarget(menu.node.path)
                        } else {
                          setPendingGenerationTarget(null)
                          showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
                        }
                        setActiveView("timeline")
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    >
                      <Timer className="h-4 w-4" />
                      提取时间线
                    </Button>
                  )}
                  {isContractFile(menu.node.path) && (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onMouseEnter={closeSkillMenu}
                      onFocus={closeSkillMenu}
                      onClick={() => {
                        setMenu(null)
                        setContractReviewFile(menu.node.path)
                        setActiveView("contract-review")
                        const decision = getWorkflowActionDecision("contract_review", "execute")
                        if (!decision.allowed) {
                          showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    >
                      <FileSearch className="h-4 w-4" />
                      合同审查
                    </Button>
                  )}
                  {isDocumentDesensitizationFile(menu.node.path) && (
                    <Button unstyled
                      variant="ghost"
                      type="button"
                      onMouseEnter={closeSkillMenu}
                      onFocus={closeSkillMenu}
                      onClick={() => {
                        setMenu(null)
                        const decision = getWorkflowActionDecision(
                          "document_desensitization",
                          "execute",
                        )
                        if (!openWorkspaceView("document-desensitization")) {
                          return
                        }

                        const desensitizationStore = useDocumentDesensitizationStore.getState()
                        setDocumentDesensitizationFile(menu.node.path)
                        desensitizationStore.resetForNewFile(menu.node.path)
                        if (decision.allowed) {
                          desensitizationStore.prepareNewRun()
                          requestDocumentDesensitizationRun(menu.node.path)
                        } else {
                          showToast(decision.message, decision.reason === "disabled" ? "warning" : "info")
                        }
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      文档脱敏
                    </Button>
                  )}
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={openSkillMenu}
                    onMouseEnter={openSkillMenu}
                    onFocus={openSkillMenu}
                    className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm ${
                      skillSubmenuTop !== null ? "bg-accent" : "hover:bg-accent"
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                    应用技能 ▸
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        await copyNodePath(menu.node.path)
                      } catch (error) {
                        showErrorToast(error, { operation: "复制路径" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <Copy className="h-4 w-4" />
                    复制路径
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        await revealNodeInFileManager(menu.node)
                      } catch (error) {
                        showErrorToast(error, { operation: "打开" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <ExternalLink className="h-4 w-4" />
                    打开所在位置
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        const destination = await saveDialog({
                          defaultPath: menu.node.path,
                          title: "另存为",
                        })
                        if (!destination) {
                          return
                        }
                        await authorizeExternalPath(destination, "write")
                        await copyFile(menu.node.path, destination)
                        showToast(`已另存为 ${destination}`, "success")
                      } catch (error) {
                        showErrorToast(error, { operation: "另存为" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <SaveIcon className="h-4 w-4" />
                    另存为
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        await printFile(menu.node, {
                          casePath: currentCase?.path,
                          ocrConfig: ocrAvailability.config,
                        })
                      } catch (error) {
                        showErrorToast(error, { operation: "打印" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <Printer className="h-4 w-4" />
                    打印
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={() => requestDelete(menu.node)}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4" />
                    删除
                  </Button>
                </>
              )}
              {menu.target === "dir" && menu.node && (
                <>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={() => {
                      setMenu(null)
                      askAiAboutNode(menu.node, "directory")
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    问 AI
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onClick={openSkillMenu}
                    onMouseEnter={openSkillMenu}
                    onFocus={openSkillMenu}
                    className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm ${
                      skillSubmenuTop !== null ? "bg-accent" : "hover:bg-accent"
                    }`}
                  >
                    <Sparkles className="h-4 w-4" />
                    应用技能 ▸
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        await copyNodePath(menu.node.path)
                      } catch (error) {
                        showErrorToast(error, { operation: "复制路径" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <Copy className="h-4 w-4" />
                    复制路径
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={async () => {
                      setMenu(null)
                      try {
                        await revealNodeInFileManager(menu.node)
                      } catch (error) {
                        showErrorToast(error, { operation: "打开" })
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                  >
                    <FolderOpen className="h-4 w-4" />
                    打开所在位置
                  </Button>
                  <Button unstyled
                    variant="ghost"
                    type="button"
                    onMouseEnter={closeSkillMenu}
                    onFocus={closeSkillMenu}
                    onClick={() => requestDelete(menu.node)}
                    disabled={isProtectedCaseDirectory(menu.node)}
                    className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm ${
                      isProtectedCaseDirectory(menu.node)
                        ? "cursor-not-allowed text-muted-foreground opacity-50"
                        : "text-destructive hover:bg-destructive/10"
                    }`}
                    tooltip={isProtectedCaseDirectory(menu.node) ? "系统内置目录不可删除" : "删除"}
                  >
                    <Trash2 className="h-4 w-4" />
                    删除
                  </Button>
                </>
              )}
              </div>
              {skillSubmenuTop !== null && menu.target !== "blank" && (
                <div
                  className="fixed z-[91] min-w-32 rounded-lg border bg-popover p-1 shadow-lg"
                  style={{
                    top: skillSubmenuTop,
                    right:
                      window.innerWidth -
                      (menuPosition?.left ?? menu.x) +
                      SUBMENU_OFFSET,
                  }}
                >
                  {catalogSkills.filter((skill) => (
                    skill.contextType === "none"
                    || (menu.target === "file" && skill.contextType === "file")
                    || (menu.target === "dir" && skill.contextType === "folder")
                  )).map((skill) => (
                    <Button unstyled
                      variant="ghost"
                      key={skill.id}
                      type="button"
                      onClick={() => {
                        const targetNode = menu.node
                        setMenu(null)
                        closeSkillMenu()
                        void requestSkillRun(skill, targetNode)
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                    >
                      <skill.iconComponent className="h-4 w-4" />
                      {skill.name}
                    </Button>
                  ))}
                </div>
              )}
            </>,
            document.body,
          )}
        </div>
      </ScrollArea>
    </>
  )
}
