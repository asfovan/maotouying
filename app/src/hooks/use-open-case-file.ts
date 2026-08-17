import { useCallback } from "react"
import { resolveCaseFilePath } from "@/lib/case-file-reference"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"

/**
 * 聊天卡片统一的「打开这个文档」入口。
 *
 * 存在的原因：各卡片过去对路径语义的处理不一致——时间线卡片自己 join casePath，
 * 合同审查卡片直接把 sourceFilePath 透传给 openFileTab。这里统一成「相对、绝对都收」。
 *
 * 不校验文件是否存在：案件记忆 `.zhenguo/memory.md` 这类点开头的文件不会出现在
 * 文件树里，走索引会误判成不存在。
 */
export function useOpenCaseFile(): (rawPath: string) => void {
  const casePath = useAppStore((state) => state.currentCase?.path ?? null)
  const openFileTab = useAppStore((state) => state.openFileTab)

  return useCallback((rawPath: string) => {
    const link = resolveCaseFilePath(rawPath, casePath)
    if (!link) {
      showToast("该文件不在当前案件目录中，无法打开", "error")
      return
    }
    // openFileTab 返回 false 的含义是重载的（路径非法、没有聚焦面板、用户在
    // 「离开当前文件」确认框里取消），所以这里不据此弹错误提示。
    openFileTab(link.absolutePath)
  }, [casePath, openFileTab])
}

/**
 * 判断一个路径能不能开——用于决定要不要给芯片挂 onOpen。
 * 拿不到合法路径时芯片应保持不可点击，而不是点了没反应。
 */
export function useCanOpenCaseFile(): (rawPath: string | null | undefined) => boolean {
  const casePath = useAppStore((state) => state.currentCase?.path ?? null)
  return useCallback(
    (rawPath: string | null | undefined) => Boolean(rawPath && resolveCaseFilePath(rawPath, casePath)),
    [casePath],
  )
}
