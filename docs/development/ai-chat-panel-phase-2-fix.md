# AI 对话右侧面板第二阶段修复方案

日期：2026-05-01

依据：

- `docs/ai-chat-panel-logic-audit.md`
- `docs/development/ai-chat-panel-phase-1-fix.md`

当前前提：第一阶段已经完成，右侧 Chat Panel 已具备阶段进度提示、AI 专用浅目录命令、普通文本 range read、streaming token 节流和基础 prompt 边界补强。

## 阶段目标

第二阶段继续处理第一阶段留下的三个风险：

1. 工具调用生成参数期间，用户能更早看到“正在准备读取 / 搜索 / 列目录”，而不是等模型整段 tool call stream 完成后才变化。
2. `search_in_directory` 进入本地大量文件扫描时，前端能接收逐步进度，用户点击停止后能向 Rust 搜索命令发送取消信号。
3. 隐藏工具结果不再无限进入后续 LLM 历史和本地持久化，避免大段 `read_file` / `search_in_directory` 结果拖慢后续对话。

非目标：

- 不在第二阶段重做完整文件索引系统。
- 不在第二阶段重写 PDF / Office / 图片 OCR 的底层解析器。
- 不在第二阶段引入新的长任务队列或数据库。
- 不改动 `source/llm_wiki-main/`。

## 修复包拆分

### 1. 工具调用早期状态

问题来源：

- `llm-client.ts` 当前只在 stream 完成后触发 `onToolCalls`。
- 模型生成工具名和参数 delta 的阶段，聊天泡仍可能停留在旧状态。

拟改文件：

- `app/src/lib/llm-client.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/use-chat-send.ts`
- `app/src/lib/__tests__/use-chat-send.test.ts`

落地动作：

1. `StreamCallbacks` 增加 `onToolCallDelta(call)`。
2. 解析到 `tool_call` delta 并合并到 pending call 后，立即回调当前工具草稿。
3. `runConversation` 增加 `onToolCallDelta(call, round)` 并传给 `streamChat`。
4. `useChatSend` 在工具名出现后显示：
   - `正在准备读取文件`
   - `正在准备列出目录`
   - `正在准备搜索`
   - 如果参数中已有 path，则显示目标文件 / 目录名。

验收标准：

- 模型开始生成工具调用时，聊天泡不再长时间停留在 `思考中...`。
- 最终工具执行状态仍保持第一阶段的 `正在读取 / 正在搜索 / 正在列出`。

### 2. 搜索进度与取消

问题来源：

- Rust `search_in_directory` 同步扫描最多 200 个文件，期间没有前端进度事件。
- 用户点击停止时只能中断 LLM HTTP stream，不能通知已开始的 Rust 搜索提前退出。

拟改文件：

- `app/src-tauri/src/commands/search.rs`
- `app/src-tauri/src/lib.rs`
- `app/src/commands/fs.ts`
- `app/src/lib/ai-tools.ts`
- `app/src/lib/__tests__/ai-tools.test.ts`

落地动作：

1. Rust 搜索命令支持可选 `request_id`。
2. 新增 `SearchCancelState` 和 `cancel_search_request(request_id)` 命令。
3. 搜索扫描期间通过 Tauri event `search-directory-progress` 推送：
   - `正在搜索目录...`
   - `正在扫描第 x 个文件：{fileName}`
   - `正在解析可检索文档：{fileName}`
4. 前端 `searchInDirectory` wrapper 支持：
   - `signal?: AbortSignal`
   - `onProgress?: (message) => void`
5. `executeSearchDirectory` 把 chat 的 `AbortSignal` 和 `onProgress` 传给搜索 wrapper。

验收标准：

- 大目录搜索期间聊天泡会随扫描文件变化。
- 点击停止后前端会调用 `cancel_search_request`，Rust 搜索循环在下一个检查点退出并返回 `aborted`。
- 停止后的过期搜索结果不会写回聊天消息。

### 3. 隐藏工具结果上下文预算

问题来源：

- `chatMessagesToLLM` 会把隐藏 tool result 原样放回后续 LLM messages。
- 单次 `read_file` 可能达到 64 KB，多次工具调用会快速膨胀上下文。
- `saveChatHistory` 当前按最近 100 条消息保存，但没有限制单条工具结果大小。

拟改文件：

- `app/src/stores/chat-store.ts`
- `app/src/stores/__tests__/chat-store.test.ts`
- `app/src/lib/persist.ts`

落地动作：

1. 增加工具结果预算常量：
   - 后续 LLM 历史：每个工具结果最多 12 KB。
   - 本地持久化：每个工具结果最多 24 KB。
2. 超过预算时，替换为结构化摘要：
   - 工具名
   - 原始字节数
   - 预览字节数
   - 前段预览
   - 提示模型如需完整内容应重新读取更小片段。
3. `chatMessagesToLLM` 转换历史时使用 12 KB 预算。
4. `saveChatHistory` 写入前使用 24 KB 预算，避免 `.zhenguo/chats/*.json` 持续膨胀。

验收标准：

- 后续 LLM 请求不再携带超大隐藏工具全文。
- 当前同一轮工具调用结果仍可原样提供给模型生成最终回答。
- 历史文件中不会无限保存大段工具结果。

## 测试计划

单元测试：

- `app/src/lib/__tests__/use-chat-send.test.ts`
  - 覆盖 `formatToolPreparingStatusLabel`。
- `app/src/lib/__tests__/ai-tools.test.ts`
  - 覆盖 `search_in_directory` 会透传 `signal` 与 `onProgress`。
- `app/src/stores/__tests__/chat-store.test.ts`
  - 覆盖大工具结果进入 LLM 历史时被压缩为摘要。
  - 覆盖小工具结果保持原样。

命令验证：

```bash
npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/use-chat-send.test.ts src/stores/__tests__/chat-store.test.ts
npm run bridge:windows:cargo:check
npm run build
git diff --check
```

说明：

- `npx tsc -p tsconfig.app.json --noEmit --pretty false` 在第一阶段记录中仍有全仓既有错误；第二阶段只要求不新增 Chat / AI tool / search / persist 相关错误。

## 风险与回滚

风险：

- Rust 搜索取消依赖扫描循环检查点，正在执行单个 PDF / DOCX 解析时仍可能需要等该文件解析函数返回。
- 工具结果摘要会让后续对话失去旧工具结果的完整上下文；这是刻意取舍，模型可按需重新读取文件片段。
- Tauri event 监听如未清理会泄漏；前端 wrapper 必须在 success / error / abort 后释放监听。

回滚方式：

- 工具调用早期状态只新增回调，可移除 `onToolCallDelta` 调用点。
- 搜索取消是新增 `request_id` 和取消命令；旧调用不传 `request_id` 时仍按原同步搜索行为运行。
- 工具结果预算集中在 `chat-store.ts` / `persist.ts`，可单独回退。

## 第二阶段完成定义

第二阶段完成时，应满足：

- 模型准备工具调用时有可见状态。
- 搜索目录期间有逐步状态，并可由停止按钮触发取消请求。
- 隐藏工具结果进入后续上下文和本地历史前受到大小预算约束。
- 文档、测试结果和剩余风险同步更新到本文件。

## 实施记录

日期：2026-05-01

分支：`codex/ai-chat-panel-phase-2`

已落地：

- 工具调用早期状态：`llm-client.ts` 在 streaming tool call delta 阶段触发 `onToolCallDelta`；`ai-tool-runner.ts` 透传回 `use-chat-send.ts`；聊天泡可在工具名出现时显示“正在准备读取 / 列出 / 搜索”。
- 搜索进度与取消：Rust `search_in_directory` 支持 `request_id`，新增 `SearchCancelState` 与 `cancel_search_request`；搜索期间通过 `search-directory-progress` 推送扫描和解析状态；前端 `searchInDirectory` wrapper 负责监听事件、传递 `AbortSignal` 并在停止时发送取消请求。
- 隐藏工具结果上下文预算：新增 `tool-result-budget.ts`，后续 LLM 历史每个工具结果默认压缩到 12 KB 预算，本地持久化每个工具结果默认压缩到 24 KB 预算；超出预算时写入结构化摘要和预览。
- 测试覆盖：补充 `formatToolPreparingStatusLabel`、搜索 signal/progress 透传、小工具结果保持原样、大工具结果进入 LLM 历史前压缩等测试。

主要改动文件：

- `app/src/lib/llm-client.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/use-chat-send.ts`
- `app/src/commands/fs.ts`
- `app/src/lib/ai-tools.ts`
- `app/src-tauri/src/commands/search.rs`
- `app/src-tauri/src/lib.rs`
- `app/src/lib/tool-result-budget.ts`
- `app/src/stores/chat-store.ts`
- `app/src/lib/persist.ts`
- `app/src/lib/__tests__/ai-tools.test.ts`
- `app/src/lib/__tests__/use-chat-send.test.ts`
- `app/src/stores/__tests__/chat-store.test.ts`

验证结果：

- `npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/use-chat-send.test.ts src/stores/__tests__/chat-store.test.ts`：通过，3 个测试文件，23 个测试。
- `npm run bridge:windows:cargo:check`：通过。
- `npm run build`：通过；仍保留既有 large chunk / plugin timing 警告。
- `git diff --check`：通过。
- `npx tsc -p tsconfig.app.json --noEmit --pretty false`：仍因全仓既有类型问题失败；输出未涉及本阶段改动的 Chat / AI tool / search / persist 文件。

环境说明：

- WSL 环境没有 `cargo`，所以未执行本地 `cargo fmt --manifest-path app/src-tauri/Cargo.toml`；已用 Windows 桥接 `cargo check` 验证 Rust 编译。
- 本文件位于 `docs/`，当前仓库 `.gitignore` 会忽略新增 docs 文件；如需提交该文档，需要显式 `git add -f docs/development/ai-chat-panel-phase-2-fix.md`。

剩余风险：

- 搜索取消仍是检查点式取消：扫描循环可以提前退出，但单个 PDF / DOCX / XLSX 正在解析时仍需等当前解析函数返回。
- PDF / DOCX / XLSX / 图片读取仍未实现真正的片段级解析或 OCR 中断；这仍属于后续阶段。
- 工具结果预算会压缩后续历史中的旧工具全文；如果用户追问依赖完整旧结果，模型需要重新调用工具读取更小片段。
