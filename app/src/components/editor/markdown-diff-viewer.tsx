import { diffLines } from "diff"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { SavedVersion } from "@/lib/draft-versions"

interface MarkdownDiffViewerProps {
  contentA: string
  contentB: string
  versionA: SavedVersion
  versionB: SavedVersion
  onClose: () => void
}

export function MarkdownDiffViewer({
  contentA,
  contentB,
  versionA,
  versionB,
  onClose,
}: MarkdownDiffViewerProps) {
  const changes = diffLines(contentA, contentB)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div className="flex items-center gap-3 text-xs">
          <span className="rounded bg-red-100 px-2 py-0.5 text-red-700 dark:bg-red-900/30 dark:text-red-300">
            {versionA.id}：{versionA.label}
          </span>
          <span className="text-muted-foreground">→</span>
          <span className="rounded bg-green-100 px-2 py-0.5 text-green-700 dark:bg-green-900/30 dark:text-green-300">
            {versionB.id}：{versionB.label}
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onClose}
          tooltip="关闭版本对比"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 overflow-auto p-4 font-mono text-xs">
        {changes.map((part, index) => {
          if (part.added) {
            return (
              <div
                key={index}
                className="whitespace-pre-wrap bg-green-50 text-green-800 dark:bg-green-900/20 dark:text-green-300"
              >
                {part.value.split("\n").filter(Boolean).map((line, lineIndex) => (
                  <div key={lineIndex} className="flex gap-2">
                    <span className="w-4 shrink-0 select-none text-green-500">+</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            )
          }

          if (part.removed) {
            return (
              <div
                key={index}
                className="whitespace-pre-wrap bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-300"
              >
                {part.value.split("\n").filter(Boolean).map((line, lineIndex) => (
                  <div key={lineIndex} className="flex gap-2">
                    <span className="w-4 shrink-0 select-none text-red-500">−</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            )
          }

          return (
            <div key={index} className="whitespace-pre-wrap text-muted-foreground">
              {part.value.split("\n").filter(Boolean).map((line, lineIndex) => (
                <div key={lineIndex} className="flex gap-2">
                  <span className="w-4 shrink-0 select-none"> </span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
