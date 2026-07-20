import { OVERVIEW_TAB_ID } from "@/lib/workspace-session"

export const WORKSPACE_TAB_MIN_WIDTH = 96
export const WORKSPACE_TAB_MAX_WIDTH = 224
export const WORKSPACE_TAB_GAP = 4
export const WORKSPACE_TAB_OVERFLOW_BADGE_WIDTH = 36

interface WorkspaceTabOverflowItem {
  id: string
}

interface CalculateWorkspaceTabOverflowOptions<T extends WorkspaceTabOverflowItem> {
  tabs: readonly T[]
  activeTabId: string
  availableWidth: number
  naturalWidths: Readonly<Record<string, number>>
  minTabWidth?: number
  maxTabWidth?: number
  gap?: number
  overflowBadgeWidth?: number
  overviewTabId?: string
}

export interface WorkspaceTabOverflowLayout {
  visibleIds: string[]
  overflowIds: string[]
  widths: Record<string, number>
}

function clampWidth(width: number | undefined, minWidth: number, maxWidth: number): number {
  if (!Number.isFinite(width)) {
    return minWidth
  }
  return Math.min(maxWidth, Math.max(minWidth, width ?? minWidth))
}

function fitWidths(
  ids: readonly string[],
  naturalWidths: Readonly<Record<string, number>>,
  availableWidth: number,
  minWidth: number,
  maxWidth: number,
): Record<string, number> {
  if (ids.length === 0) {
    return {}
  }

  const bases = ids.map((id) => clampWidth(naturalWidths[id], minWidth, maxWidth))
  const baseTotal = bases.reduce((sum, width) => sum + width, 0)
  if (baseTotal <= availableWidth) {
    return Object.fromEntries(ids.map((id, index) => [id, bases[index] ?? minWidth]))
  }

  const minimumTotal = ids.length * minWidth
  if (availableWidth <= minimumTotal) {
    return Object.fromEntries(ids.map((id) => [id, minWidth]))
  }

  let low = 0
  let high = 1
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const scale = (low + high) / 2
    const total = bases.reduce(
      (sum, width) => sum + Math.max(minWidth, width * scale),
      0,
    )
    if (total > availableWidth) {
      high = scale
    } else {
      low = scale
    }
  }

  return Object.fromEntries(
    ids.map((id, index) => [
      id,
      Math.max(minWidth, (bases[index] ?? minWidth) * low),
    ]),
  )
}

export function calculateWorkspaceTabOverflow<T extends WorkspaceTabOverflowItem>({
  tabs,
  activeTabId,
  availableWidth,
  naturalWidths,
  minTabWidth = WORKSPACE_TAB_MIN_WIDTH,
  maxTabWidth = WORKSPACE_TAB_MAX_WIDTH,
  gap = WORKSPACE_TAB_GAP,
  overflowBadgeWidth = WORKSPACE_TAB_OVERFLOW_BADGE_WIDTH,
  overviewTabId = OVERVIEW_TAB_ID,
}: CalculateWorkspaceTabOverflowOptions<T>): WorkspaceTabOverflowLayout {
  if (tabs.length === 0) {
    return { visibleIds: [], overflowIds: [], widths: {} }
  }

  const ids = tabs.map((tab) => tab.id)
  const safeAvailableWidth = Math.max(0, availableWidth)
  const allTabsWidth = ids.length * minTabWidth + Math.max(0, ids.length - 1) * gap

  if (allTabsWidth <= safeAvailableWidth) {
    const widthBudget = safeAvailableWidth - Math.max(0, ids.length - 1) * gap
    return {
      visibleIds: [...ids],
      overflowIds: [],
      widths: fitWidths(ids, naturalWidths, widthBudget, minTabWidth, maxTabWidth),
    }
  }

  let visibleCount = 1
  for (let count = tabs.length - 1; count >= 1; count -= 1) {
    const requiredWidth = count * minTabWidth + count * gap + overflowBadgeWidth
    if (requiredWidth <= safeAvailableWidth) {
      visibleCount = count
      break
    }
  }

  const visibleIndexes = new Set<number>()
  for (let index = 0; index < Math.min(visibleCount, tabs.length); index += 1) {
    visibleIndexes.add(index)
  }

  const overviewIndex = tabs.findIndex((tab) => tab.id === overviewTabId)
  if (overviewIndex >= 0 && !visibleIndexes.has(overviewIndex)) {
    const lastVisibleIndex = Math.max(...visibleIndexes)
    visibleIndexes.delete(lastVisibleIndex)
    visibleIndexes.add(overviewIndex)
  }

  const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId)
  if (activeIndex >= 0 && !visibleIndexes.has(activeIndex) && visibleIndexes.size > 1) {
    const replaceableIndexes = [...visibleIndexes]
      .filter((index) => index !== overviewIndex)
      .sort((a, b) => b - a)
    const lastReplaceableIndex = replaceableIndexes[0]
    if (lastReplaceableIndex !== undefined) {
      visibleIndexes.delete(lastReplaceableIndex)
      visibleIndexes.add(activeIndex)
    }
  }

  const orderedVisibleIndexes = [...visibleIndexes].sort((a, b) => a - b)
  const visibleIds = orderedVisibleIndexes.map((index) => ids[index] as string)
  const visibleIdSet = new Set(visibleIds)
  const overflowIds = ids.filter((id) => !visibleIdSet.has(id))
  const widthBudget = Math.max(
    visibleIds.length * minTabWidth,
    safeAvailableWidth - overflowBadgeWidth - visibleIds.length * gap,
  )

  return {
    visibleIds,
    overflowIds,
    widths: fitWidths(
      visibleIds,
      naturalWidths,
      widthBudget,
      minTabWidth,
      maxTabWidth,
    ),
  }
}
