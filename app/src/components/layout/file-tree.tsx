import { useEffect, useState } from "react"
import { convertFileSrc } from "@tauri-apps/api/core"
import { save as saveDialog } from "@tauri-apps/plugin-dialog"
import {
  ChevronRight,
  ChevronDown,
  Copy,
  File,
  Folder,
  MessageSquarePlus,
  Printer,
  RefreshCw,
  Save as SaveIcon,
} from "lucide-react"
import { copyFile, preprocessFile, readFile } from "@/commands/fs"
import { ScrollArea } from "@/components/ui/scroll-area"
import { getFileCategory } from "@/lib/file-types"
import { getFileName } from "@/lib/path-utils"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import type { FileNode } from "@/types/case"

interface ContextMenuState {
  x: number
  y: number
  target: "blank" | "file" | "dir"
  node?: FileNode
}

function TreeNode({
  node,
  depth,
  casePath,
  onOpenMenu,
}: {
  node: FileNode
  depth: number
  casePath: string
  onOpenMenu: (event: React.MouseEvent, target: "file" | "dir", node: FileNode) => void
}) {
  const [expanded, setExpanded] = useState(depth < 1)
  const selectedFile = useAppStore((s) => s.selectedFile)
  const setSelectedFile = useAppStore((s) => s.setSelectedFile)

  const isSelected = selectedFile === node.path
  const paddingLeft = 12 + depth * 16

  if (node.is_dir) {
    return (
      <div>
        <button
          onClick={() => setExpanded(!expanded)}
          onContextMenu={(event) => onOpenMenu(event, "dir", node)}
          className="flex w-full items-center gap-1 py-1 text-sm text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
          style={{ paddingLeft }}
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          )}
          <Folder className="h-3.5 w-3.5 shrink-0 text-blue-400" />
          <span className="truncate">{node.name}</span>
        </button>
        {expanded && node.children?.map((child) => (
          <TreeNode
            key={child.path}
            node={child}
            depth={depth + 1}
            casePath={casePath}
            onOpenMenu={onOpenMenu}
          />
        ))}
      </div>
    )
  }

  return (
    <button
      onClick={() => setSelectedFile(node.path)}
      onContextMenu={(event) => {
        setSelectedFile(node.path)
        onOpenMenu(event, "file", node)
      }}
      className={`flex w-full items-center gap-1 py-1 text-sm ${
        isSelected
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-accent-foreground"
      }`}
      style={{ paddingLeft: paddingLeft + 14 }}
    >
      <File className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{node.name}</span>
    </button>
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

async function printFile(node: FileNode) {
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
  if (category === "pdf" || category === "document") {
    try {
      await preprocessFile(node.path)
    } catch {
      // Best effort; fall back to direct read.
    }
  }
  content = await readFile(node.path)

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

export function FileTree({ onRefresh }: { onRefresh?: () => void }) {
  const fileTree = useAppStore((s) => s.fileTree)
  const currentCase = useAppStore((s) => s.currentCase)
  const addPendingChatMention = useAppStore((s) => s.addPendingChatMention)
  const setRightPanelCollapsed = useAppStore((s) => s.setRightPanelCollapsed)
  const [menu, setMenu] = useState<ContextMenuState | null>(null)

  function openBlankMenu(event: React.MouseEvent) {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY, target: "blank" })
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

  if (!currentCase) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
        未打开案件
      </div>
    )
  }

  return (
    <ScrollArea
      className="h-full min-w-0 overflow-hidden"
      onContextMenu={openBlankMenu}
    >
      <div
        className="relative min-h-full p-2"
      >
        <div className="mb-2 px-2 text-xs font-semibold uppercase text-muted-foreground">
          {currentCase.name}
        </div>
        {fileTree.map((node) => (
          <TreeNode
            key={node.path}
            node={node}
            depth={0}
            casePath={currentCase.path}
            onOpenMenu={(event, target, targetNode) => {
              event.preventDefault()
              event.stopPropagation()
              setMenu({
                x: event.clientX,
                y: event.clientY,
                target,
                node: targetNode,
              })
            }}
          />
        ))}
        {menu && (
          <div
            className="fixed z-[90] min-w-32 rounded-lg border bg-popover p-1 shadow-lg"
            style={{ top: menu.y, left: menu.x }}
          >
            <button
              type="button"
              onClick={() => {
                setMenu(null)
                onRefresh?.()
              }}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
            >
              <RefreshCw className="h-4 w-4" />
              刷新
            </button>
            {menu.target === "file" && menu.node && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null)
                    addPendingChatMention({
                      title: getFileName(menu.node.path),
                      path: menu.node.path,
                      kind: "file",
                    })
                    setRightPanelCollapsed(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  问 AI
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setMenu(null)
                    try {
                      await navigator.clipboard.writeText(menu.node.path)
                      showToast(`已复制路径：${menu.node.path}`, "success")
                    } catch (error) {
                      showToast(`复制路径失败：${String(error)}`, "error")
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <Copy className="h-4 w-4" />
                  复制路径
                </button>
                <button
                  type="button"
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
                      await copyFile(menu.node.path, destination)
                      showToast(`已另存为 ${destination}`, "success")
                    } catch (error) {
                      showToast(`另存为失败：${String(error)}`, "error")
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <SaveIcon className="h-4 w-4" />
                  另存为
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setMenu(null)
                    try {
                      await printFile(menu.node)
                    } catch (error) {
                      showToast(`打印失败：${String(error)}`, "error")
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <Printer className="h-4 w-4" />
                  打印
                </button>
              </>
            )}
            {menu.target === "dir" && menu.node && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMenu(null)
                    addPendingChatMention({
                      title: getFileName(menu.node.path),
                      path: menu.node.path,
                      kind: "directory",
                    })
                    setRightPanelCollapsed(false)
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  问 AI
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setMenu(null)
                    try {
                      await navigator.clipboard.writeText(menu.node.path)
                      showToast(`已复制路径：${menu.node.path}`, "success")
                    } catch (error) {
                      showToast(`复制路径失败：${String(error)}`, "error")
                    }
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
                >
                  <Copy className="h-4 w-4" />
                  复制路径
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </ScrollArea>
  )
}
