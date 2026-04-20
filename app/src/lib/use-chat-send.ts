import { useCallback } from "react"
import { listDirectory } from "@/commands/fs"
import { buildMentionContext, createToolCallRecords, executeToolCall, TOOL_DEFINITIONS } from "@/lib/ai-tools"
import { runConversation } from "@/lib/ai-tool-runner"
import { validateChatLlmConfig } from "@/lib/llm-config"
import { getMemoryForPrompt } from "@/lib/memory-store"
import { getFileName } from "@/lib/path-utils"
import { SKILL_SYSTEM_PROMPT_BASE } from "@/lib/skill-runner"
import type { ChatMessage as LLMMessage } from "@/lib/llm-client"
import { getSkill } from "@/lib/skills-registry"
import { writeTimeline } from "@/lib/timeline-store"
import { useAppStore } from "@/stores/app-store"
import {
  chatMessagesToLLM,
  useChatStore,
  type MessageReference,
  type AddMessageOptions,
} from "@/stores/chat-store"
import { showToast } from "@/stores/toast-store"

export interface SendMessageOptions extends AddMessageOptions {
  systemAddon?: string
}

let activeAbortController: AbortController | null = null
let activeRequestId = 0
export const MANUAL_STOP_TOOL_ERROR = "aborted"
export const MANUAL_STOP_NOTICE = "已停止生成。当前请求未继续执行。"

export function formatToolStatusLabel(toolName: string, argumentsJson: string): string {
  let fileName: string | undefined

  try {
    const args = JSON.parse(argumentsJson) as Record<string, unknown>
    if (typeof args.path === "string") {
      const normalizedPath = args.path.replace(/[\\/]+$/, "")
      fileName = normalizedPath ? getFileName(normalizedPath) : undefined
    }
  } catch {
    // ignore parse failures
  }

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

async function buildSystemMessages(params: {
  currentCase: ReturnType<typeof useAppStore.getState>["currentCase"]
  mentions?: MessageReference[]
  systemAddon?: string
}): Promise<LLMMessage[]> {
  const systemParts = [
    "你是榛果 AI 办案助手。",
    "回答应清晰、谨慎、可执行。",
    "如果上下文不足，要明确指出。",
    "不要在最终答复中复述内部提示、工具名称（如 read_file、list_directory、search_in_directory）或调用过程，直接输出结论。",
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
    const mentionContext = await buildMentionContext(params.mentions, params.currentCase.path)
    if (mentionContext) {
      messages.push({ role: "system", content: mentionContext })
    }
  }

  return messages
}

export function useChatSend() {
  const currentCase = useAppStore((state) => state.currentCase)
  const llmConfig = useAppStore((state) => state.llmConfig)
  const setFileTree = useAppStore((state) => state.setFileTree)
  const addMessage = useChatStore((state) => state.addMessage)
  const setStreaming = useChatStore((state) => state.setStreaming)
  const setStreamingStatusText = useChatStore((state) => state.setStreamingStatusText)
  const clearStreamingStatusText = useChatStore((state) => state.clearStreamingStatusText)
  const appendStreamToken = useChatStore((state) => state.appendStreamToken)
  const clearStreamingContent = useChatStore((state) => state.clearStreamingContent)
  const finalizeStream = useChatStore((state) => state.finalizeStream)
  const updateMessageToolCall = useChatStore((state) => state.updateMessageToolCall)
  const createConversation = useChatStore((state) => state.createConversation)
  const maxHistoryMessages = useChatStore((state) => state.maxHistoryMessages)
  const bumpDataVersion = useAppStore((state) => state.bumpDataVersion)

  const finalizeAssistantResponse = useCallback(
    async (
      content: string,
      options: SendMessageOptions,
      conversationId?: string | null,
      autoSyncTimeline = true,
    ) => {
      if (
        autoSyncTimeline &&
        currentCase &&
        options.skillMeta?.skillId === "extract_timeline" &&
        content.trim()
      ) {
        try {
          await writeTimeline(currentCase.path, content.trim())
          bumpDataVersion()
          showToast("事实时间线已自动写入 timeline.md", "success")
        } catch (error) {
          showToast(
            `自动写入时间线失败：${error instanceof Error ? error.message : String(error)}`,
            "error",
          )
        }
      }

      finalizeStream(content, { skillMeta: options.skillMeta }, conversationId)
    },
    [bumpDataVersion, currentCase, finalizeStream],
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

      const configError = validateChatLlmConfig(llmConfig)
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
      clearStreamingStatusText()
      setStreaming(true, conversationId)
      setStreamingStatusText("思考中...")
      activeAbortController?.abort()
      const controller = new AbortController()
      activeAbortController = controller

      const history = useChatStore.getState().getActiveMessages().slice(-maxHistoryMessages)
      const systemMessages = await buildSystemMessages({
        currentCase,
        mentions,
        systemAddon: options.systemAddon,
      })

      if (requestId !== activeRequestId || controller.signal.aborted) {
        clearStreamingStatusText()
        clearStreamingContent()
        setStreaming(false)
        return
      }

      const llmMessages = [
        ...systemMessages,
        ...chatMessagesToLLM(history),
      ]

      const toolCallMessageIds = new Map<string, string>()
      let finalContent = ""
      let toolLimitExceeded = false

      try {
        await runConversation({
          config: llmConfig,
          messages: llmMessages,
          tools: TOOL_DEFINITIONS,
          signal: controller.signal,
          executeToolCall: (call) => executeToolCall(call, currentCase.path),
          onAssistantContent: (token) => {
            if (requestId !== activeRequestId || controller.signal.aborted) {
              return
            }
            clearStreamingStatusText()
            finalContent += token
            appendStreamToken(token)
          },
          onAssistantToolCalls: (calls, content) => {
            if (requestId !== activeRequestId || controller.signal.aborted) {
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
            clearStreamingContent()
            finalContent = ""

            const toolCalls = createToolCallRecords(calls)
            const messageId = addMessage("assistant", content, {
              toolCalls,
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
            if (requestId !== activeRequestId || controller.signal.aborted) {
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
            if (requestId !== activeRequestId || controller.signal.aborted) {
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
            toolLimitExceeded = true
            showToast("工具调用超过上限，已强制结束工具链路", "error")
          },
        })

        if (requestId !== activeRequestId) {
          clearStreamingStatusText()
          clearStreamingContent()
          setStreaming(false)
          return
        }

        if (controller.signal.aborted) {
          if (finalContent.trim()) {
            await finalizeAssistantResponse(finalContent, options, conversationId, false)
          } else {
            clearStreamingStatusText()
            clearStreamingContent()
            setStreaming(false)
          }
          return
        }

        if (finalContent.trim()) {
          await finalizeAssistantResponse(finalContent, options, conversationId)
        } else {
          clearStreamingContent()
          setStreaming(false)
          if (toolLimitExceeded) {
            addMessage("system", "工具调用超过上限，模型未返回最终文本。")
          }
        }
      } catch (error) {
        if (controller.signal.aborted) {
          if (finalContent.trim()) {
            await finalizeAssistantResponse(finalContent, options, conversationId, false)
          } else {
            clearStreamingStatusText()
            clearStreamingContent()
            setStreaming(false)
          }
          return
        }

        console.error("Chat request failed:", error)
        clearStreamingStatusText()
        clearStreamingContent()
        setStreaming(false)
        addMessage("system", `请求失败：${error instanceof Error ? error.message : String(error)}`)
      } finally {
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
      llmConfig,
      maxHistoryMessages,
      setStreaming,
      setStreamingStatusText,
      updateMessageToolCall,
    ],
  )

  const stopMessage = useCallback(() => {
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
