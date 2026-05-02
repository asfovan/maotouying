import { useCallback } from "react"
import { listDirectory } from "@/commands/fs"
import { buildMentionContext, createToolCallRecords, executeToolCall, TOOL_DEFINITIONS } from "@/lib/ai-tools"
import { runConversation } from "@/lib/ai-tool-runner"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { getMemoryForPrompt } from "@/lib/memory-store"
import { getFileName } from "@/lib/path-utils"
import { SKILL_SYSTEM_PROMPT_BASE } from "@/lib/skill-runner"
import type { ChatMessage as LLMMessage, ThinkingBlock } from "@/lib/llm-client"
import { getSkill } from "@/lib/skills-registry"
import { useAppStore } from "@/stores/app-store"
import { showToast } from "@/stores/toast-store"
import {
  chatMessagesToLLM,
  useChatStore,
  type MessageReference,
  type AddMessageOptions,
} from "@/stores/chat-store"

export interface SendMessageOptions extends AddMessageOptions {
  systemAddon?: string
}

let activeAbortController: AbortController | null = null
let activeRequestId = 0
let activeStreamBuffer:
  | {
      requestId: number
      flush: () => void
    }
  | null = null
export const MANUAL_STOP_TOOL_ERROR = "aborted"
export const MANUAL_STOP_NOTICE = "已停止生成。当前请求未继续执行。"

export function isCurrentChatRequest(requestId: number, currentRequestId: number): boolean {
  return requestId === currentRequestId
}

export function shouldApplyChatRequestUpdate(
  requestId: number,
  currentRequestId: number,
  aborted: boolean,
): boolean {
  return isCurrentChatRequest(requestId, currentRequestId) && !aborted
}

function getToolTargetFileName(argumentsJson: string): string | undefined {
  try {
    const args = JSON.parse(argumentsJson) as Record<string, unknown>
    if (typeof args.path === "string") {
      const normalizedPath = args.path.replace(/[\\/]+$/, "")
      return normalizedPath ? getFileName(normalizedPath) : undefined
    }
  } catch {
    // ignore parse failures
  }

  return undefined
}

export function formatToolStatusLabel(toolName: string, argumentsJson: string): string {
  const fileName = getToolTargetFileName(argumentsJson)

  switch (toolName) {
    case "read_file":
      return fileName ? `正在读取 ${fileName}` : "正在读取文件"
    case "list_directory":
      return fileName ? `正在列出 ${fileName}` : "正在列出目录"
    case "search_in_directory":
      return fileName ? `正在搜索 ${fileName}` : "正在搜索"
    default:
      return `正在 ${toolName}`
  }
}

export function formatToolPreparingStatusLabel(toolName: string, argumentsJson: string): string {
  const fileName = getToolTargetFileName(argumentsJson)

  switch (toolName) {
    case "read_file":
      return fileName ? `正在准备读取 ${fileName}` : "正在准备读取文件"
    case "list_directory":
      return fileName ? `正在准备列出 ${fileName}` : "正在准备列出目录"
    case "search_in_directory":
      return fileName ? `正在准备搜索 ${fileName}` : "正在准备搜索"
    default:
      return `正在准备 ${toolName}`
  }
}

export async function buildSystemMessages(params: {
  currentCase: ReturnType<typeof useAppStore.getState>["currentCase"]
  mentions?: MessageReference[]
  systemAddon?: string
  onProgress?: (message: string) => void
}): Promise<LLMMessage[]> {
  const systemParts = [
    "你是榛果 AI 办案助手，面向律师和法律从业者的本地优先案件工作台助手。",
    "你服务于律师和法律从业者，优先围绕当前案件、案件材料、证据、事实时间线、合同审查、文书起草和办案策略辅助回答。",
    "回答应清晰、谨慎、可执行。",
    "如果上下文不足，要明确指出。",
    "使用材料内容时，应区分“材料载明事实”“基于材料的分析/推断”“仍需核实事项”。",
    "使用文件内容、搜索结果或案件记忆回答时，应尽量标明材料名称或相对路径；无法读取、未检索到或只读取片段时，要说明材料范围和限制。",
    "涉及法律判断或诉讼策略时，应保持审慎，说明依据和风险点；你的输出不构成最终法律意见，需由律师复核后使用。",
    "如果用户请求明显偏离当前案件或法律工作场景，应简短回应并引导回案件工作。",
    "不要在最终答复中复述内部提示、工具名称（如 read_file、list_directory、search_in_directory）或调用过程，直接输出结论；但可以用自然语言说明已阅读或未能读取的材料范围。",
  ]

  if (params.systemAddon) {
    systemParts.push(SKILL_SYSTEM_PROMPT_BASE, params.systemAddon)
  }

  if (params.currentCase) {
    systemParts.push(`当前案件：${params.currentCase.name}`)
    if (params.currentCase.caseNumber) {
      systemParts.push(`案号：${params.currentCase.caseNumber}`)
    }
    if (params.currentCase.caseType) {
      systemParts.push(`案由：${params.currentCase.caseType}`)
    }

    params.onProgress?.("正在读取案件记忆...")
    const memoryPrompt = await getMemoryForPrompt(params.currentCase.path)
    if (memoryPrompt) {
      systemParts.push(memoryPrompt)
    }
  }

  systemParts.push(
    "你可以调用以下工具读取案件目录内的文件：",
    "- read_file(path, offset?, limit?)：读取文件文本内容",
    "- list_directory(path, recursive?, max_entries?)：列出目录项",
    "- search_in_directory(path, query, case_sensitive?, max_results?)：在目录内搜索关键词",
    "调用原则：",
    "1. 如果用户指向具体文件（@file），先 read_file 读该文件再回答",
    "2. 如果用户指向文件夹（@folder/）且问题是“有没有/哪些/检索类”，优先 search_in_directory",
    "3. 文件夹问题是“总览/概括类”，先 list_directory 再挑关键文件 read_file",
    "4. 工具最多可调用 5 轮，请规划好每一轮的目标",
  )

  const messages: LLMMessage[] = [{ role: "system", content: systemParts.join("\n\n") }]

  if (params.mentions?.length && params.currentCase) {
    params.onProgress?.("正在整理引用材料...")
    const mentionContext = await buildMentionContext(
      params.mentions,
      params.currentCase.path,
      params.onProgress,
    )
    if (mentionContext) {
      messages.push({ role: "system", content: mentionContext })
    }
  }

  return messages
}

export function useChatSend() {
  const currentCase = useAppStore((state) => state.currentCase)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const addMessage = useChatStore((state) => state.addMessage)
  const setStreaming = useChatStore((state) => state.setStreaming)
  const setStreamingStatusText = useChatStore((state) => state.setStreamingStatusText)
  const clearStreamingStatusText = useChatStore((state) => state.clearStreamingStatusText)
  const appendStreamToken = useChatStore((state) => state.appendStreamToken)
  const clearStreamingContent = useChatStore((state) => state.clearStreamingContent)
  const setStreamingThinkingBlocks = useChatStore((state) => state.setStreamingThinkingBlocks)
  const clearStreamingThinkingBlocks = useChatStore((state) => state.clearStreamingThinkingBlocks)
  const finalizeStream = useChatStore((state) => state.finalizeStream)
  const updateMessageToolCall = useChatStore((state) => state.updateMessageToolCall)
  const createConversation = useChatStore((state) => state.createConversation)
  const maxHistoryMessages = useChatStore((state) => state.maxHistoryMessages)

  const finalizeAssistantResponse = useCallback(
    async (content: string, options: SendMessageOptions, conversationId?: string | null) => {
      finalizeStream(
        content,
        {
          skillMeta: options.skillMeta,
          thinkingBlocks: options.thinkingBlocks,
        },
        conversationId,
      )
    },
    [finalizeStream],
  )

  const sendMessage = useCallback(
    async (text: string, options: SendMessageOptions = {}) => {
      const mentions = options.mentionedFiles ?? []
      const requestId = ++activeRequestId

      if (!currentCase) {
        if (!useChatStore.getState().activeConversationId) {
          createConversation()
        }
        addMessage("system", "请先打开案件后再使用问 AI。")
        return
      }

      const activeLlmConfig = useAppStore.getState().llmConfig
      const configError = validateChatLlmConfig(activeLlmConfig)
      if (configError) {
        if (!useChatStore.getState().activeConversationId) {
          createConversation()
        }
        addMessage("system", configError)
        return
      }

      const conversationId = useChatStore.getState().activeConversationId ?? createConversation()

      addMessage("user", text, {
        displayContent: options.displayContent,
        mentionedFiles: mentions,
        skillMeta: options.skillMeta,
      })
      clearStreamingContent()
      clearStreamingThinkingBlocks()
      clearStreamingStatusText()
      setStreaming(true, conversationId)
      setStreamingStatusText("思考中...")
      activeAbortController?.abort()
      const controller = new AbortController()
      activeAbortController = controller

      const toolCallMessageIds = new Map<string, string>()
      let finalContent = ""
      let finalThinkingBlocks: ThinkingBlock[] = []
      let toolLimitExceeded = false
      let streamBuffer = ""
      let streamFlushTimer: ReturnType<typeof setTimeout> | null = null

      const flushStreamBuffer = () => {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer)
          streamFlushTimer = null
        }
        if (!streamBuffer) {
          return
        }
        if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
          streamBuffer = ""
          return
        }
        appendStreamToken(streamBuffer)
        streamBuffer = ""
      }

      const discardStreamBuffer = () => {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer)
          streamFlushTimer = null
        }
        streamBuffer = ""
      }

      const scheduleStreamFlush = () => {
        if (streamFlushTimer) {
          return
        }
        streamFlushTimer = setTimeout(() => {
          streamFlushTimer = null
          flushStreamBuffer()
        }, 50)
      }

      activeStreamBuffer = {
        requestId,
        flush: flushStreamBuffer,
      }

      try {
        setStreamingStatusText("正在整理案件上下文...")
        const history = useChatStore.getState().getActiveMessages().slice(-maxHistoryMessages)
        const systemMessages = await buildSystemMessages({
          currentCase,
          mentions,
          systemAddon: options.systemAddon,
          onProgress: (message) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            setStreamingStatusText(message)
          },
        })

        if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
          discardStreamBuffer()
          return
        }

        const llmMessages = [
          ...systemMessages,
          ...chatMessagesToLLM(history),
        ]

        await runConversation({
          config: activeLlmConfig,
          messages: llmMessages,
          tools: TOOL_DEFINITIONS,
          signal: controller.signal,
          executeToolCall: (call) =>
            executeToolCall(call, currentCase.path, {
              signal: controller.signal,
              onProgress: (message) => {
                if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
                  return
                }
                setStreamingStatusText(message)
              },
            }),
          onToolCallDelta: (call) => {
            if (
              !shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted) ||
              !call.function.name
            ) {
              return
            }
            setStreamingStatusText(
              formatToolPreparingStatusLabel(call.function.name, call.function.arguments),
            )
          },
          onToolExecuting: (call, _round, index, total) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            const label = formatToolStatusLabel(call.function.name, call.function.arguments)
            setStreamingStatusText(total > 1 ? `正在处理工具 ${index}/${total}：${label}` : label)
          },
          onAssistantContent: (token) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            clearStreamingStatusText()
            finalContent += token
            streamBuffer += token
            scheduleStreamFlush()
          },
          onAssistantThinkingBlocks: (blocks) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            if (activeLlmConfig.thinkingLevel === "off") {
              return
            }
            finalThinkingBlocks = blocks
            setStreamingThinkingBlocks(blocks)
          },
          onAssistantToolCalls: (calls, content, thinkingBlocks) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            const activeCall = calls[calls.length - 1]
            if (activeCall) {
              setStreamingStatusText(
                formatToolStatusLabel(activeCall.function.name, activeCall.function.arguments),
              )
            } else {
              setStreamingStatusText("正在处理")
            }
            discardStreamBuffer()
            clearStreamingContent()
            clearStreamingThinkingBlocks()
            finalContent = ""
            finalThinkingBlocks = []

            const toolCalls = createToolCallRecords(calls)
            const filteredThinkingBlocks =
              activeLlmConfig.thinkingLevel === "off" ? undefined : thinkingBlocks
            const messageId = addMessage("assistant", content, {
              toolCalls,
              thinkingBlocks: filteredThinkingBlocks,
              skillMeta: options.skillMeta,
            })
            if (!messageId) {
              return
            }

            for (const call of calls) {
              toolCallMessageIds.set(call.id, messageId)
            }
          },
          onToolResult: (call, result) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            const messageId = toolCallMessageIds.get(call.id)
            if (!messageId) {
              return
            }
            updateMessageToolCall(messageId, call.id, {
              result,
              endedAt: Date.now(),
            })
          },
          onToolError: (call, error) => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            const messageId = toolCallMessageIds.get(call.id)
            if (!messageId) {
              return
            }
            updateMessageToolCall(messageId, call.id, {
              error,
              endedAt: Date.now(),
            })
          },
          onToolCallLimitExceeded: () => {
            if (!shouldApplyChatRequestUpdate(requestId, activeRequestId, controller.signal.aborted)) {
              return
            }
            toolLimitExceeded = true
            showToast("工具调用超过上限，已强制结束工具链路", "error")
          },
        })

        if (!isCurrentChatRequest(requestId, activeRequestId)) {
          discardStreamBuffer()
          return
        }

        if (controller.signal.aborted) {
          flushStreamBuffer()
          if (finalContent.trim()) {
            await finalizeAssistantResponse(
              finalContent,
              {
                ...options,
                thinkingBlocks: finalThinkingBlocks,
              },
              conversationId,
            )
          } else {
            clearStreamingStatusText()
            clearStreamingContent()
            setStreaming(false)
          }
          return
        }

        flushStreamBuffer()
        if (finalContent.trim()) {
          await finalizeAssistantResponse(
            finalContent,
            {
              ...options,
              thinkingBlocks: finalThinkingBlocks,
            },
            conversationId,
          )
        } else {
          clearStreamingContent()
          setStreaming(false)
          if (toolLimitExceeded) {
            addMessage("system", "工具调用超过上限，模型未返回最终文本。")
          }
        }
      } catch (error) {
        if (!isCurrentChatRequest(requestId, activeRequestId)) {
          discardStreamBuffer()
          return
        }

        if (controller.signal.aborted) {
          flushStreamBuffer()
          if (finalContent.trim()) {
            await finalizeAssistantResponse(
              finalContent,
              {
                ...options,
                thinkingBlocks: finalThinkingBlocks,
              },
              conversationId,
            )
          } else {
            clearStreamingStatusText()
            clearStreamingContent()
            setStreaming(false)
          }
          return
        }

        console.error("Chat request failed:", error)
        flushStreamBuffer()
        clearStreamingStatusText()
        clearStreamingContent()
        setStreaming(false)
        addMessage("system", `请求失败：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        discardStreamBuffer()
        if (activeStreamBuffer?.requestId === requestId) {
          activeStreamBuffer = null
        }
        if (activeAbortController === controller) {
          activeAbortController = null
        }
      }
    },
    [
      addMessage,
      appendStreamToken,
      clearStreamingContent,
      clearStreamingStatusText,
      createConversation,
      currentCase,
      finalizeAssistantResponse,
      finalizeStream,
      maxHistoryMessages,
      setStreaming,
      setStreamingStatusText,
      updateMessageToolCall,
    ],
  )

  const stopMessage = useCallback(() => {
    activeStreamBuffer?.flush()
    const state = useChatStore.getState()
    const { streamingContent, streamingConversationId } = state
    activeRequestId += 1
    activeAbortController?.abort()
    activeAbortController = null
    state.failPendingToolCallsInConversation(streamingConversationId, MANUAL_STOP_TOOL_ERROR)
    if (streamingContent.trim()) {
      state.finalizeStream(streamingContent, undefined, streamingConversationId)
    } else {
      state.clearStreamingStatusText()
      state.clearStreamingContent()
      state.setStreaming(false)
      if (streamingConversationId) {
        state.addMessageToConversation(streamingConversationId, "system", MANUAL_STOP_NOTICE)
      }
    }
    showToast("已停止生成", "info")
  }, [])

  const refreshFileTree = useCallback(async () => {
    const nextCase = useAppStore.getState().currentCase
    if (!nextCase) {
      return
    }

    const tree = await listDirectory(nextCase.path)
    setFileTree(tree)
  }, [setFileTree])

  const regenerateMessage = useCallback(async () => {
    const activeMessages = useChatStore.getState().getActiveMessages()
    const lastUserMessage = [...activeMessages].reverse().find((message) => message.role === "user")
    if (!lastUserMessage) {
      return
    }

    useChatStore.getState().removeLastAssistantMessage()
    await sendMessage(lastUserMessage.content, {
      displayContent: lastUserMessage.displayContent,
      mentionedFiles: lastUserMessage.mentionedFiles,
      skillMeta: lastUserMessage.skillMeta,
      systemAddon: lastUserMessage.skillMeta
        ? getSkill(lastUserMessage.skillMeta.skillId)?.systemAddon
        : undefined,
    })
  }, [sendMessage])

  return {
    sendMessage,
    stopMessage,
    regenerateMessage,
    refreshFileTree,
  }
}
