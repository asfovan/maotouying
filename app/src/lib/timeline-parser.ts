export interface TimelineTreeNode {
  level: 1 | 2 | 3
  label: string
  children: TimelineTreeNode[]
  events: string[]
}

export interface ParsedTimeline {
  roots: TimelineTreeNode[]
  unknown: string[]
}

function createNode(level: 1 | 2 | 3, label: string): TimelineTreeNode {
  return {
    level,
    label,
    children: [],
    events: [],
  }
}

function isUnknownHeading(label: string): boolean {
  return /^日期不明$/i.test(label.trim())
}

export function parseTimelineMarkdown(markdown: string): ParsedTimeline {
  if (!markdown.trim()) {
    return { roots: [], unknown: [] }
  }

  const roots: TimelineTreeNode[] = []
  const unknown: string[] = []
  const lines = markdown.split(/\r?\n/)

  let currentYear: TimelineTreeNode | null = null
  let currentMonth: TimelineTreeNode | null = null
  let currentDay: TimelineTreeNode | null = null
  let inUnknownSection = false
  let currentEvents: string[] | null = null

  for (const line of lines) {
    const yearMatch = line.match(/^# (.+)$/)
    if (yearMatch) {
      const label = yearMatch[1]?.trim() ?? ""
      inUnknownSection = isUnknownHeading(label)
      currentYear = null
      currentMonth = null
      currentDay = null
      currentEvents = inUnknownSection ? unknown : null

      if (!inUnknownSection) {
        currentYear = createNode(1, label)
        roots.push(currentYear)
      }

      continue
    }

    const monthMatch = line.match(/^## (.+)$/)
    if (monthMatch && currentYear && !inUnknownSection) {
      currentMonth = createNode(2, monthMatch[1]?.trim() ?? "")
      currentYear.children.push(currentMonth)
      currentDay = null
      currentEvents = currentMonth.events
      continue
    }

    const dayMatch = line.match(/^### (.+)$/)
    if (dayMatch && currentMonth && !inUnknownSection) {
      currentDay = createNode(3, dayMatch[1]?.trim() ?? "")
      currentMonth.children.push(currentDay)
      currentEvents = currentDay.events
      continue
    }

    const eventMatch = line.match(/^[-*+] (.+)$/)
    if (eventMatch) {
      if (inUnknownSection) {
        unknown.push(eventMatch[1])
        currentEvents = unknown
        continue
      }

      const target = currentDay ?? currentMonth ?? currentYear
      if (!target) {
        continue
      }

      target.events.push(eventMatch[1])
      currentEvents = target.events
      continue
    }

    const nestedEventMatch = line.match(/^\s+[-*+] (.+)$/)
    if (nestedEventMatch && currentEvents?.length) {
      const lastIndex = currentEvents.length - 1
      currentEvents[lastIndex] = `${currentEvents[lastIndex]}\n${line.trimEnd()}`
    }
  }

  return {
    roots,
    unknown,
  }
}
