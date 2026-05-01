# AI 对话右侧面板第四阶段修复方案

日期：2026-05-01

依据：

- `docs/ai-chat-panel-logic-audit.md`
- `docs/development/ai-chat-panel-phase-1-fix.md`
- `docs/development/ai-chat-panel-phase-2-fix.md`
- `docs/development/ai-chat-panel-phase-3-fix.md`

当前前提：第一至第三阶段已经完成，右侧 Chat Panel 已具备阶段进度提示、AI 专用浅目录命令、普通文本 range read、streaming token 节流、工具调用早期状态、搜索进度/取消、隐藏工具结果单条预算和文档读取取消。

## 阶段目标

第四阶段继续处理隐藏工具结果进入后续上下文的剩余风险：

1. 后续 LLM 历史不只限制单个工具结果，还要限制一次请求内所有历史工具结果的总字节数。
2. 总预算不足时，优先保留较新的工具结果；较旧工具结果降级为结构化引用摘要，提示模型按需重新读取文件片段。
3. 保持 tool call 历史协议完整：凡保留 assistant tool call 的地方，都要保留对应 tool result 消息，不能留下不匹配的工具调用历史。

非目标：

- 不在第四阶段引入向量索引、数据库或长期摘要系统。
- 不在第四阶段实现 PDF 页级、DOCX 段落级或 OCR 分页级 range read。
- 不在第四阶段修改当前同一轮工具结果传给模型生成最终回答的行为。
- 不改动 `source/llm_wiki-main/`。

## 修复包拆分

### 1. 工具结果总预算

问题来源：

- 第二阶段已把单个工具结果压缩到 12 KB，但 `maxHistoryMessages = 10` 限制的是显示消息数量，不是字节或 token。
- 最近 10 条历史里如果包含多个 `read_file` / `search_in_directory` 工具结果，后续请求仍可能携带数十 KB 隐藏内容。

拟改文件：

- `app/src/lib/tool-result-budget.ts`
- `app/src/stores/chat-store.ts`

落地动作：

1. 增加 `TOOL_RESULT_LLM_HISTORY_TOTAL_MAX_BYTES`。
2. `chatMessagesToLLM` 在转换历史前，从新到旧为已完成工具结果分配预算：
   - 单个工具结果仍不超过 `TOOL_RESULT_LLM_HISTORY_MAX_BYTES`。
   - 所有历史工具结果合计不超过总预算。
   - 新工具结果优先拿到预算。
3. 预算不足的旧工具结果写入结构化摘要，包含：
   - `omitted: true`
   - 工具名
   - 原始字节数
   - 参数摘要
   - 提示如需完整内容应重新读取更小片段。
4. error 类型工具结果保持小 JSON，继续传回模型。

验收标准：

- 多个大工具结果进入后续 LLM 历史时，总体上下文大小受控。
- 较新的工具结果优先保留预览。
- 旧工具结果不会因为被省略而破坏 tool call / tool result 成对结构。

### 2. 测试与验证

拟改文件：

- `app/src/stores/__tests__/chat-store.test.ts`

测试计划：

```bash
npx vitest run src/stores/__tests__/chat-store.test.ts
npm run build
git diff --check
```

说明：

- 本阶段只收紧历史上下文；当前同一轮 `runConversation` 内的工具结果仍完整进入模型，以保证最终回答质量。
- 旧工具结果降级为摘要会牺牲少量跨轮连续性，这是为了换取稳定的上下文成本；模型可按需重新调用工具读取更小片段。

## 第四阶段完成定义

第四阶段完成时，应满足：

- 后续 LLM 历史中的隐藏工具结果有单条预算和总预算。
- 总预算耗尽时，旧工具结果以结构化引用摘要保留，不保留大段正文。
- 相关单元测试通过。
- 文档、测试结果和剩余风险同步更新到本文件。

## 实施记录

日期：2026-05-01

分支：`codex/ai-chat-panel-phase-4`

已落地：

- 工具结果总预算：新增 `TOOL_RESULT_LLM_HISTORY_TOTAL_MAX_BYTES = 32 * 1024`，`chatMessagesToLLM` 在转换历史时对所有已完成历史工具结果统一分配预算。
- 新结果优先：预算分配从新到旧执行，较新的工具结果优先保留原文或截断预览；较旧大结果在预算不足时降级为 `omitted: true` 的结构化摘要。
- 协议完整性：保留 assistant tool call 时仍保留对应 tool result 消息；省略旧结果时只替换 tool result 内容，不留下孤立工具调用。
- 未完成工具调用保护：历史转换时只保留已完成且有 result / error 的工具调用；如果异常残留未完成工具调用，不再带回 LLM 请求。
- 摘要信息：省略摘要记录工具名、原始字节数、参数预览，并提示模型如需完整内容应重新读取更小片段。
- 测试覆盖：补充未完成工具调用不会进入历史、多条大工具结果进入 LLM 历史时总字节数不超过预算、旧结果被省略、新结果保留预览、tool call / tool result 成对存在的用例。

主要改动文件：

- `app/src/lib/tool-result-budget.ts`
- `app/src/stores/chat-store.ts`
- `app/src/stores/__tests__/chat-store.test.ts`
- `docs/development/ai-chat-panel-phase-4-fix.md`

验证结果：

- `npx vitest run src/stores/__tests__/chat-store.test.ts`：通过，1 个测试文件，7 个测试。
- `npm run build`：通过；仍保留既有 large chunk / plugin timing 警告。
- `git diff --check`：通过。

环境说明：

- 本阶段未改 Rust 代码，未执行 `npm run bridge:windows:cargo:check`。
- 本文件位于 `docs/`，当前仓库 `.gitignore` 会忽略新增 docs 文件；如需提交该文档，需要显式 `git add -f docs/development/ai-chat-panel-phase-4-fix.md`。

剩余风险：

- 总预算只作用于后续历史上下文；当前同一轮工具调用结果仍完整传给模型用于生成最终回答。
- 旧工具结果被省略后，跨轮追问可能需要模型重新读取文件片段，连续性会弱于保留全文。
- 省略摘要仍会占用少量上下文；在极端大量工具调用历史下，后续仍可考虑把更旧的整组 tool call 交换从历史中移除，并用普通 assistant 摘要替代。
