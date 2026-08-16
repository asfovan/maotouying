import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { StreamingMessage } from "@/components/chat/chat-message"
import {
  formatToolDuration,
  getBatchDiagnostics,
  ToolStatusBar,
} from "@/components/chat/parts/tool-status-bar"
import { TaskProgressInline } from "@/components/chat/parts/task-progress-inline"
import { DocumentCoverageNotice } from "@/components/chat/parts/document-coverage-notice"
import { MessagePartsRenderer } from "@/components/chat/parts/message-parts-renderer"

describe("ToolStatusBar", () => {
  it("states completion in the summary line with arguments, size and duration", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-1",
          name: "read_file",
          status: "completed",
          argumentsSummary: "materials/合同.md:0-32768",
          resultBytes: 4096,
          durationMs: 12_400,
        }}
      />,
    )

    expect(html).toContain("文件读取已完成")
    expect(html).toContain("materials/合同.md:0-32768")
    expect(html).toContain("4.0 KB")
    expect(html).toContain("12 秒")
    expect(html).not.toContain("展开项保留本次调用摘要")
  })

  it("keeps one decimal on short durations and drops it on long ones", () => {
    expect(formatToolDuration(3_400)).toBe("3.4 秒")
    expect(formatToolDuration(12_400)).toBe("12 秒")
    expect(formatToolDuration(450)).toBe("450 毫秒")
    expect(formatToolDuration(95_000)).toBe("1 分 35 秒")
    expect(formatToolDuration(undefined)).toBeNull()
  })

  it("offers no disclosure when the summary line already says everything", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-3",
          name: "web_search",
          status: "completed",
          argumentsSummary: "短查询",
        }}
      />,
    )

    expect(html).toContain("联网搜索已完成")
    expect(html).not.toContain("aria-expanded")
  })

  it("keeps the pending wrench still instead of presenting it as active work", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-pending",
          name: "run_batch_analysis",
          status: "pending",
        }}
      />,
    )

    expect(html).toContain("正在批量分析案件材料")
    expect(html).not.toContain("animate-spin")
  })

  it("renders batch OCR, timing, and result-budget diagnostics in the disclosure", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-diagnostics",
          name: "run_batch_analysis",
          status: "completed",
          argumentsSummary: '{"instruction":"请通读并总结这份超长案卷全文"}',
          outcome: {
            status: "completed",
            recoveryAction: "none",
            scope: "file",
            diagnostics: {
              checkpointHitPages: 809,
              requestedPages: 809,
              ocrBatchTasks: 0,
              ocrPagesPersisted: 0,
              boundaryCompleteBatches: 0,
              boundaryIncompleteBatches: 0,
              singlePageRetryAttempts: 0,
              singlePageRetrySuccesses: 0,
              llmRequestCount: 72,
              llmRequestDurationMs: 95_000,
              pdfPreparationReadDurationMs: 4_000,
              pdfWindowPhaseDurationMs: 35_000,
              pdfWindowMaxConcurrency: 3,
              resultTruncated: false,
              resultStoredBytes: 16_276,
            },
          },
        }}
      />,
    )

    expect(html).toContain("OCR 缓存 809/809 页")
    expect(html).toContain("OCR 批次任务 0")
    expect(html).toContain("单页补救 0 页")
    expect(html).toContain("页窗并发 3 路")
    expect(html).toContain("aria-expanded")
    expect(html.indexOf("OCR 缓存 809/809 页")).toBeLessThan(
      html.indexOf("请通读并总结这份超长案卷全文"),
    )
  })

  it("does not reveal unknown function names", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-2",
          name: "internal_secret_tool",
          status: "running",
          argumentsSummary: "合同.pdf",
        }}
      />,
    )

    expect(html).toContain("正在执行工具")
    expect(html).toContain("合同.pdf")
    expect(html).not.toContain("internal_secret_tool")
  })

  it("renders partial batch outcomes as a warning instead of completion", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-partial",
          name: "run_batch_analysis",
          status: "completed",
          argumentsSummary: "案卷.pdf",
          outcome: {
            status: "partial",
            recoveryAction: "preprocess_then_resume",
            failureKind: "ocr_incomplete",
            scope: "file",
            completedFiles: 0,
            failedFiles: 1,
            pendingFiles: 0,
            missingPages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12],
            canResume: true,
            hint: "缺失第 1-10、12 页",
          },
        }}
      />,
    )

    expect(html).toContain("全文分析未完成")
    expect(html).toContain("可恢复")
    expect(html).toContain("缺失 11 页")
    expect(html).not.toContain("案件材料批量分析已完成")
  })

  it("uses the requested window as the read_file completion denominator", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-window",
          name: "read_file",
          status: "completed",
          argumentsSummary: "案卷.pdf · 第 13-44 页 · 文本上限 64.0 KB",
          outcome: {
            status: "partial",
            recoveryAction: "preprocess_then_resume",
            scope: "file",
            startPage: 13,
            endPage: 44,
            totalPages: 809,
            completedPages: 0,
          },
        }}
      />,
    )

    expect(html).toContain("完整 0/32 页")
    expect(html).toContain("文档共 809 页")
    expect(html).not.toContain("完整 0/809 页")
  })

  it("keeps directory batch partial labels generic", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-directory-partial",
          name: "run_batch_analysis",
          status: "completed",
          outcome: {
            status: "partial",
            recoveryAction: "resume",
            scope: "directory",
          },
        }}
      />,
    )

    expect(html).toContain("批量材料分析未完成")
    expect(html).not.toContain("全文分析未完成")
  })

  it("renders cancellation as neutral retained progress", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-cancelled",
          name: "read_file",
          status: "error",
          outcome: {
            status: "cancelled",
            recoveryAction: "none",
            failureKind: "cancelled",
          },
        }}
      />,
    )

    expect(html).toContain("已取消，进度已保留")
    expect(html).not.toContain("文件读取失败")
  })

  it("surfaces a resume on the process line and in its details", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-resumed",
          name: "run_batch_analysis",
          status: "completed",
          outcome: {
            status: "completed",
            recoveryAction: "none",
            scope: "file",
            diagnostics: {
              resumedTaskId: "batch-3bdb0a52",
              resumedAnalysedWindows: 2,
              resumedAnalysedPages: 24,
              checkpointHitPages: 43,
              requestedPages: 43,
              ocrBatchTasks: 0,
            },
          },
        }}
      />,
    )

    expect(html).toContain("续跑 2 段（24 页已分析）")
    // The collapsible panel is not in the closed markup, so assert the detail
    // lines through the builder that feeds it.
    expect(getBatchDiagnostics({
      type: "tool",
      toolCallId: "tool-resumed",
      name: "run_batch_analysis",
      status: "completed",
      outcome: {
        status: "completed",
        recoveryAction: "none",
        scope: "file",
        diagnostics: {
          resumedTaskId: "batch-3bdb0a52",
          resumedAnalysedWindows: 2,
          resumedAnalysedPages: 24,
        },
      },
    })).toContain("续跑任务 batch-3bdb0a52：续跑 2 段（24 页已分析）")
  })

  it("does not report a resume that carried nothing over as zero progress", () => {
    const html = renderToStaticMarkup(
      <ToolStatusBar
        part={{
          type: "tool",
          toolCallId: "tool-resumed-empty",
          name: "run_batch_analysis",
          status: "completed",
          outcome: {
            status: "completed",
            recoveryAction: "none",
            scope: "file",
            diagnostics: {
              resumedTaskId: "batch-3bdb0a52",
              resumedAnalysedWindows: 0,
              resumedAnalysedPages: 0,
            },
          },
        }}
      />,
    )

    expect(html).toContain("续跑（无已分析进度）")
    expect(html).not.toContain("续跑 0 段")
  })
})

describe("TaskProgressInline", () => {
  it("keeps the running progress bar but leaves the live message to the shimmer status", () => {
    const html = renderToStaticMarkup(
      <TaskProgressInline
        part={{
          type: "task_progress",
          taskId: "batch-running",
          label: "正在并行分析案卷第 25-36 页（本阶段已用时 7 秒）",
          progressRatio: 0.35,
          status: "running",
        }}
      />,
    )

    expect(html).not.toContain("正在并行分析案卷")
    expect(html).toContain("35%")
    expect(html).toContain("width:35%")
  })

  it("restores the static label after a task becomes partial", () => {
    const html = renderToStaticMarkup(
      <TaskProgressInline
        part={{
          type: "task_progress",
          taskId: "batch-partial",
          label: "全文分析未完成：进度已保留",
          progressRatio: 0.35,
          status: "partial",
        }}
      />,
    )

    expect(html).toContain("全文分析未完成：进度已保留")
    expect(html).toContain("35%")
  })
})

describe("MessagePartsRenderer batch terminal progress", () => {
  it("keeps the live progress bar out of the terminal batch result", () => {
    const html = renderToStaticMarkup(
      <MessagePartsRenderer
        messageId="message-batch-failed"
        parts={[
          {
            type: "tool",
            toolCallId: "batch-failed",
            name: "run_batch_analysis",
            status: "error",
            outcome: {
              status: "failed",
              recoveryAction: "none",
              failureKind: "unknown",
            },
          },
          {
            type: "task_progress",
            taskId: "batch-failed",
            label: "批量材料分析失败",
            progressRatio: 0,
            status: "error",
          },
        ]}
      />,
    )

    expect(html).toContain("案件材料批量分析失败")
    expect(html).not.toContain("批量材料分析失败")
  })
})

describe("StreamingMessage parallel tool status", () => {
  it("renders each supplied status line", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={[
          "正在读取 合同一.pdf",
          "正在读取 合同二.pdf",
          "正在搜索 证据目录",
          "正在执行合同审查",
          "等 2 项",
        ]}
      />,
    )

    expect(html).toContain("正在读取 合同一.pdf")
    expect(html).toContain("正在读取 合同二.pdf")
    expect(html).toContain("正在搜索 证据目录")
    expect(html).toContain("正在执行合同审查")
    expect(html).toContain("等 2 项")
  })

  it("sweeps the status text instead of spinning an icon, and keeps timing in Chinese", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在加载记忆文件"]} workingStatusText="已用时 12 秒" />,
    )

    expect(html).toContain("status-shimmer")
    expect(html).toContain("已用时 12 秒")
    expect(html).not.toContain("working...")
    expect(html).not.toContain("animate-spin")
  })

  it("gives every parallel status its own icon instead of crowding one", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={["正在加载记忆文件", "正在准备生成文本产出物"]}
        workingStatusText="已用时 1 分 12 秒"
      />,
    )

    expect(html.match(/data-slot="marker-icon"/g)).toHaveLength(2)
    // The elapsed time belongs to the turn, so it stays on the first row only.
    expect(html.match(/已用时 1 分 12 秒/g)).toHaveLength(1)
  })

  it("drops the model header while continuing a turn that already rendered one", () => {
    const modelMeta = { providerId: "openai" as const, modelId: "gpt-5.6-luna", label: "gpt-5.6-luna" }
    const fresh = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在归并"]} modelMeta={modelMeta} />,
    )
    const continued = renderToStaticMarkup(
      <StreamingMessage content="" statusLines={["正在归并"]} modelMeta={modelMeta} isTurnContinuation />,
    )

    expect(fresh).toContain("gpt-5.6-luna")
    expect(continued).not.toContain("gpt-5.6-luna")
    expect(continued).toContain("正在归并")
  })

  it("alternates the indicator shape so concurrent rows are told apart", () => {
    const html = renderToStaticMarkup(
      <StreamingMessage
        content=""
        statusLines={["正在加载记忆文件", "正在准备生成文本产出物", "正在搜索证据目录"]}
        workingStatusText="已用时 12 秒"
      />,
    )

    expect(html.match(/status-circle/g)).toHaveLength(2)
    expect(html.match(/status-blocks/g)).toHaveLength(1)
  })
})

describe("DocumentCoverageNotice", () => {
  it("renders application-owned partial coverage independently of answer text", () => {
    const html = renderToStaticMarkup(
      <DocumentCoverageNotice
        part={{
          type: "document_coverage",
          coverage: [{
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 809,
            coveredPageRanges: [{ startPage: 1, endPage: 20 }],
            missingPages: [],
            coveredByteRanges: [],
            status: "completed",
          }],
        }}
      />,
    )

    expect(html).toContain("本轮工具提取/分析范围")
    expect(html).toContain("案卷.pdf")
    expect(html).toContain("第 1-20 页 / 共 809 页")
  })

  it("renders application-owned byte coverage for a sliced text result", () => {
    const html = renderToStaticMarkup(
      <DocumentCoverageNotice
        part={{
          type: "document_coverage",
          coverage: [{
            path: "/cases/demo/materials/长文本.txt",
            totalBytes: 200_000,
            coveredPageRanges: [],
            missingPages: [],
            coveredByteRanges: [{ startByte: 0, endByte: 65_536 }],
            status: "completed",
            payloadComplete: false,
          }],
        }}
      />,
    )

    expect(html).toContain("字节 0-65536")
    expect(html).toContain("共 195.3 KB")
    expect(html).toContain("完整 64.0 KB")
  })

  it("records a successful resume, which complete coverage alone cannot show", () => {
    const html = renderToStaticMarkup(
      <DocumentCoverageNotice
        part={{
          type: "document_coverage",
          coverage: [{
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 43,
            coveredPageRanges: [{ startPage: 1, endPage: 43 }],
            missingPages: [],
            coveredByteRanges: [],
            status: "completed",
            reuse: {
              resumedTaskId: "batch-3bdb0a52",
              analysedWindows: 2,
              analysedPages: 24,
              checkpointHitPages: 43,
              requestedPages: 43,
              ocrBatchTasks: 0,
            },
          }],
        }}
      />,
    )

    expect(html).toContain("本轮复用了已有进度")
    expect(html).toContain("续跑任务 batch-3bdb0a52")
    expect(html).toContain("沿用已分析 2 段（24 页）")
    expect(html).toContain("OCR 缓存命中 43/43 页")
    expect(html).toContain("新增 OCR 批次 0")
    // The reuse line replaces the range recital; repeating "第 1-43 页 / 共 43 页"
    // under a heading that already says the run was complete is pure noise.
    expect(html).not.toContain("第 1-43 页")
  })

  it("keeps the incomplete heading when a resumed run still fell short", () => {
    const html = renderToStaticMarkup(
      <DocumentCoverageNotice
        part={{
          type: "document_coverage",
          coverage: [{
            path: "/cases/demo/materials/案卷.pdf",
            totalPages: 43,
            coveredPageRanges: [{ startPage: 1, endPage: 24 }],
            missingPages: [],
            coveredByteRanges: [],
            status: "partial",
            reuse: {
              resumedTaskId: "batch-3bdb0a52",
              analysedWindows: 1,
              analysedPages: 12,
            },
          }],
        }}
      />,
    )

    expect(html).toContain("本轮工具提取/分析不完整")
    expect(html).toContain("续跑任务 batch-3bdb0a52")
    expect(html).toContain("第 1-24 页 / 共 43 页")
  })
})
