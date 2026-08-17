import { useEffect, useMemo, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Lightbulb, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useWorkflowConfigs } from "@/hooks/use-workflow-configs"
import type { WorkflowConfig } from "@/lib/api/workflows"
import { enterConfiguredWorkflow } from "@/lib/workflow-entry"
import { WORKFLOW_META, type WorkflowMeta } from "@/lib/workflow-meta"
import { useAppStore } from "@/stores/app-store"

export const ASSISTANT_WELCOME_TIPS = [
  "从文件树点击或右键“问 AI”，可引用指定材料",
  "开启多选引用后，可一次带入多个文件或文件夹",
  "历史会话按案件保存，随时可以回来继续",
  "AI 可结合案件材料起草文书、整理要点和生成办案记录",
  "合同审查、证据册、时间线和文档脱敏可直接从下方进入",
  "输入 / 可选择合同审查、时间线、文档脱敏和北大法宝命令",
  "使用 /contract 审查引用或当前打开的合同",
  "使用 /timeline 提取引用文件；无引用时更新全案时间线",
  "使用 /desensitize 脱敏引用或当前打开的文档",
  "输入 /fabao，可直接查询案例、案号、法规和法条原文",
  "示例：/fabao 用人单位违法解除劳动合同，劳动者可以主张哪些赔偿或补偿？",
  "需要比较裁判倾向时，可在 /fabao 后写明争议事实和希望对比的角度",
] as const

export const ASSISTANT_GREETINGS = {
  morning: [
    "早上好，今天想先处理哪件事？",
    "咖啡已就位，我们从今天最重要的事项开始吧",
    "早安，先把最费脑的那份材料交给我",
    "新的一天，从最关键的问题开始吧",
    "晨光正好，先把今天的办案清单理一理",
    "早上好，证据和思路都可以慢慢摊开",
    "早安，先把今天最重要的争点找出来",
    "上午好，清醒的时候适合处理复杂证据",
    "新一天开场，先从一份材料开始",
    "早上好，我已经准备好陪你梳理案情",
    "晨间状态不错，先攻克最棘手的问题",
  ],
  afternoon: [
    "下午好，先解决最费时间的那一步",
    "午后继续，材料我来帮你梳理",
    "下午好，今天最难啃的是哪份文件？",
    "下午茶先放一边，我陪你把重点圈出来",
    "午后脑力续航中，下一项交给我吧",
    "下午好，把零散材料交给我串成线索",
    "午后继续推进，先确认下一步办案重点",
    "下午好，需要我帮你核对哪项事实？",
    "精神续杯完成，我们继续处理案件",
    "午后时间，适合把争议焦点再压实一些",
  ],
  evening: [
    "晚上好，收尾工作也可以交给我",
    "辛苦了，我们把今天的思路落成文字",
    "夜色上线，别让关键线索溜走",
    "晚上好，今天的待办还剩哪一件？",
    "华灯初上，适合把零散线索串起来",
    "晚上好，把今天的成果整理成一份清单吧",
    "忙了一天，剩下的材料我陪你处理",
    "夜幕刚落，正好复盘今天的案件进展",
    "晚上好，需要我帮你把观点写得更清楚吗？",
    "今天辛苦了，我们把最后几个问题收好尾",
  ],
  late: [
    "还没休息？我陪你把最后一段理清",
    "夜深了，复杂材料慢慢拆",
    "先把关键点记下来，明天会轻松一点",
    "夜猫子模式已开启，我还在线",
    "深夜灵感别丢，先让我替你整理成稿",
    "夜已经深了，先把最重要的结论留下",
    "还在忙？我帮你减少一点重复整理",
    "深夜办案模式，复杂问题我们一步一步来",
    "别急着硬撑，把材料交给我先梳理一遍",
    "最后冲刺之前，先确认有没有遗漏的线索",
  ],
} as const

export type AssistantGreetingPeriod = keyof typeof ASSISTANT_GREETINGS

export function getAssistantGreetingPeriod(hour: number): AssistantGreetingPeriod {
  if (hour >= 5 && hour < 12) return "morning"
  if (hour >= 12 && hour < 18) return "afternoon"
  if (hour >= 18 && hour < 23) return "evening"
  return "late"
}

export function getAssistantWorkflowItems(configs: WorkflowConfig[]): Array<{
  config: WorkflowConfig
  meta: WorkflowMeta
}> {
  return configs.flatMap((config) => {
    const meta = WORKFLOW_META[config.key]
    return meta ? [{ config, meta }] : []
  })
}

function RotatingText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  const reduceMotion = useReducedMotion()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={text}
        initial={reduceMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
        transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
        className={className}
      >
        {text}
      </motion.span>
    </AnimatePresence>
  )
}

export function AssistantWelcomeHeader({ conversationId }: { conversationId: string | null }) {
  const reduceMotion = useReducedMotion()
  const greetingPool = useMemo(
    () => ASSISTANT_GREETINGS[getAssistantGreetingPeriod(new Date().getHours())],
    [conversationId],
  )
  const [rotationIndex, setRotationIndex] = useState(0)

  useEffect(() => {
    setRotationIndex(0)
    if (reduceMotion) return

    let timerId: number | null = null
    const start = () => {
      if (timerId !== null || document.visibilityState === "hidden") return
      timerId = window.setInterval(() => {
        setRotationIndex((current) => current + 1)
      }, 6000)
    }
    const stop = () => {
      if (timerId === null) return
      window.clearInterval(timerId)
      timerId = null
    }
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") stop()
      else start()
    }

    start()
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    }
  }, [conversationId, reduceMotion])

  const tip = ASSISTANT_WELCOME_TIPS[rotationIndex % ASSISTANT_WELCOME_TIPS.length]
  const greeting = greetingPool[rotationIndex % greetingPool.length]

  return (
    <div className="flex w-full min-w-0 flex-col items-center text-center">
      <div className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-[#F1F0EC] py-1 pl-1 pr-3.5 text-[13px] text-muted-foreground shadow-[0_1px_2px_rgb(37_38_34/4%)] dark:bg-muted">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#DDE2DE] text-[#395446] dark:bg-[#344039] dark:text-[#B5D0BF]">
          <Lightbulb className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
        </span>
        <RotatingText text={tip} className="min-w-0 break-words leading-5" />
      </div>
      <h2 className="mt-7 min-h-[1.25em] text-balance text-[clamp(18px,4.5cqw,31.5px)] font-medium leading-[1.15] tracking-[1px] text-foreground">
        <RotatingText text={greeting} />
      </h2>
    </div>
  )
}

export function AssistantWelcomeActions() {
  const { data: configs } = useWorkflowConfigs()
  const workflowItems = getAssistantWorkflowItems(configs)
  const setSettingsDialogOpen = useAppStore((state) => state.setSettingsDialogOpen)
  const setSettingsSection = useAppStore((state) => state.setSettingsSection)
  const setLlmSettingsSection = useAppStore((state) => state.setLlmSettingsSection)

  function openLlmSettings() {
    setSettingsSection("llm")
    setLlmSettingsSection("chat-model")
    setSettingsDialogOpen(true)
  }

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center justify-center gap-2" aria-label="AI 助手快捷工作流">
      {workflowItems.map(({ config, meta }) => {
        const Icon = meta.icon
        return (
          <Button
            unstyled
            variant="ghost"
            type="button"
            key={config.key}
            onClick={() => enterConfiguredWorkflow(meta, config)}
            className="inline-flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[#E1E4DE] px-4 text-xs font-medium text-[#29483A] transition-[background-color,color,transform] hover:bg-[#2D4739] hover:text-white active:translate-y-px dark:bg-muted dark:text-foreground dark:hover:bg-[#2D4739] dark:hover:text-white"
          >
            <Icon className="size-4" strokeWidth={1.8} aria-hidden="true" />
            <span>{meta.title}</span>
          </Button>
        )
      })}
      <Button
        unstyled
        variant="ghost"
        type="button"
        onClick={openLlmSettings}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-[#E1E4DE] text-[#29483A] transition-[background-color,color,transform] hover:bg-[#2D4739] hover:text-white active:translate-y-px dark:bg-muted dark:text-foreground dark:hover:bg-[#2D4739] dark:hover:text-white"
        tooltip="打开 LLM 设置"
        aria-label="打开 LLM 设置"
      >
        <Settings2 className="size-4.5" strokeWidth={1.8} aria-hidden="true" />
      </Button>
    </div>
  )
}
