# AI 对话右侧面板第三阶段修复方案

日期：2026-05-01

依据：

- `docs/ai-chat-panel-logic-audit.md`
- `docs/development/ai-chat-panel-phase-1-fix.md`
- `docs/development/ai-chat-panel-phase-2-fix.md`

当前前提：第一、第二阶段已经完成，右侧 Chat Panel 已具备阶段进度提示、AI 专用浅目录命令、普通文本 range read、streaming token 节流、工具调用早期状态、搜索进度/取消和隐藏工具结果预算。

## 阶段目标

第三阶段继续处理文档读取链路的剩余风险：

1. 用户点击停止后，正在进行的 PDF / DOCX / 图片 OCR 文档读取应收到取消信号，避免停止后仍继续回写聊天状态或缓存。
2. `readCaseDocumentText`、共享 OCR 缓存和底层 `read_document_as_markdown` 之间贯通 `AbortSignal` / `request_id`。
3. 停止后的过期文档读取结果不得写回聊天消息、OCR 缓存或案件索引。

非目标：

- 不在第三阶段重写 PDF / Office / 图片解析器。
- 不在第三阶段实现真正的 PDF 页级 / DOCX 段落级 range read。
- 不引入新的长任务队列、数据库或文件索引系统。
- 不改动 `source/llm_wiki-main/`。

## 修复包拆分

### 1. 文档读取取消命令

问题来源：

- `read_document_as_markdown` 已通过 `document-read-progress` 推送进度，但没有取消命令。
- `readDocumentAsMarkdown` 前端 wrapper 不接收 `AbortSignal`。
- 用户停止聊天后，底层 OCR HTTP 请求或文档解析仍可能继续执行。

拟改文件：

- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/lib.rs`
- `app/src/commands/documents.ts`

落地动作：

1. Rust 新增 `DocumentCancelState`。
2. 新增 `cancel_document_read(request_id)` 命令。
3. `read_document_as_markdown` 接收取消状态并在关键阶段检查：
   - 开始前
   - 原生解析前后
   - OCR 编码前后
   - OCR 请求等待期间
   - OCR 响应解析后
4. 前端 `readDocumentAsMarkdown` 支持 `signal?: AbortSignal`，停止时调用 `cancel_document_read`。

验收标准：

- 点击停止后，前端会向 Rust 文档读取命令发送取消请求。
- Rust 在检查点返回 `aborted`。
- OCR HTTP 等待阶段可尽快被取消。

### 2. 共享 OCR / 文档读取信号贯通

问题来源：

- `executeReadFile` 已传入 `AbortSignal`，但 `readCaseDocumentText` 和 `ensureSharedOcrText` 没有接收。
- 原生解析或 OCR 完成后，即使聊天已经停止，仍可能继续写入全局 OCR 缓存和触发索引。

拟改文件：

- `app/src/lib/ai-tools.ts`
- `app/src/lib/document-text.ts`
- `app/src/lib/ocr-cache.ts`

落地动作：

1. `ReadCaseDocumentTextOptions` 增加 `signal?: AbortSignal`。
2. `EnsureSharedOcrTextOptions` 增加 `signal?: AbortSignal`。
3. 在读取缓存、原生解析、OCR 返回、写缓存、索引前后检查 `signal.aborted`。
4. `executeReadFile` 将工具执行 `signal` 传给 `readCaseDocumentText`。
5. 文档读取进度只在请求仍有效时更新聊天状态。

验收标准：

- 停止后的文档读取结果不会写入工具结果或最终 assistant 消息。
- 停止后的文档读取不会继续写 OCR 缓存和触发 FTS 索引。
- 已有文件预览、合同审查、时间线等不传 `signal` 的调用保持兼容。

### 3. 测试与验证

拟改文件：

- `app/src/lib/__tests__/ai-tools.test.ts`
- `app/src/lib/__tests__/document-text.test.ts`
- `app/src/lib/__tests__/ocr-cache.test.ts`

测试计划：

```bash
npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/document-text.test.ts src/lib/__tests__/ocr-cache.test.ts
npm run bridge:windows:cargo:check
npm run build
git diff --check
```

说明：

- 文档读取取消仍依赖检查点；正在进行的单个同步 PDF / DOCX 解析需要等当前解析函数返回。
- OCR HTTP 请求等待阶段应通过取消状态提前结束。

## 第三阶段完成定义

第三阶段完成时，应满足：

- `read_file` 读取 PDF / DOCX / 图片时可贯通聊天停止信号。
- 前端停止会调用 Rust 文档读取取消命令。
- 停止后的文档读取不会继续污染聊天状态、OCR 缓存和后续索引。
- 文档、测试结果和剩余风险同步更新到本文件。

## 实施记录

日期：2026-05-01

分支：`codex/ai-chat-panel-phase-3`

已落地：

- 文档读取取消命令：Rust 新增 `DocumentCancelState` 与 `cancel_document_read`；`read_document_as_markdown` 在开始、原生解析、OCR 编码、OCR HTTP 等待、响应解析等关键阶段检查取消状态；OCR HTTP 等待阶段使用 `tokio::select!` 尽快响应取消。
- 前端取消桥接：`readDocumentAsMarkdown` 支持 `signal?: AbortSignal`，监听 abort 后调用 `cancel_document_read(request_id)`，并清理 Tauri event listener。
- 信号贯通：`executeReadFile` 将工具执行 `AbortSignal` 传给 `readCaseDocumentText`；`readCaseDocumentText` 继续传给 `ensureSharedOcrText` / `readDocumentAsMarkdown`。
- 过期结果保护：共享 OCR 读取在缓存读取、原生解析、OCR 返回、写缓存、FTS 索引和 data version bump 前后检查取消状态；停止后的文档读取不会继续写入 OCR 缓存或索引。
- 进度回写保护：AI 工具文档读取进度在 `signal.aborted` 后不再更新聊天状态，也不再覆盖新的流式状态。
- 测试覆盖：补充 `read_file` 向统一文档读取传递 signal、原生解析 abort 后不持久化、共享 OCR 向底层文档读取传递 signal、OCR 返回后 abort 不写缓存等用例。

主要改动文件：

- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/lib.rs`
- `app/src-tauri/Cargo.toml`
- `app/src-tauri/Cargo.lock`
- `app/src/commands/documents.ts`
- `app/src/lib/ai-tools.ts`
- `app/src/lib/document-text.ts`
- `app/src/lib/ocr-cache.ts`
- `app/src/lib/__tests__/ai-tools.test.ts`
- `app/src/lib/__tests__/document-text.test.ts`
- `app/src/lib/__tests__/ocr-cache.test.ts`

验证结果：

- `npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/document-text.test.ts src/lib/__tests__/ocr-cache.test.ts`：通过，3 个测试文件，29 个测试。
- `npm run bridge:windows:cargo:check`：通过。
- `npm run build`：通过；仍保留既有 large chunk / plugin timing 警告。
- `git diff --check`：通过。

环境说明：

- 已通过 Windows 侧 Cargo 执行 `cargo fmt --manifest-path E:\zhenguo\app\src-tauri\Cargo.toml`；随后撤回了本阶段无关 Rust 文件的纯格式化噪音，只保留实际改动文件。
- 本文件位于 `docs/`，当前仓库 `.gitignore` 会忽略新增 docs 文件；如需提交该文档，需要显式 `git add -f docs/development/ai-chat-panel-phase-3-fix.md`。

剩余风险：

- PDF / DOCX 原生结构化解析仍是单个同步解析任务，取消需要等当前 `preprocess_file` 返回后才能生效。
- OCR 文件编码仍是单个 `spawn_blocking` 任务，超大文件编码期间无法中途打断；编码完成后的 HTTP 等待可以提前取消。
- 如果多个功能同时复用同一个 pending OCR 读取，取消语义仍以实际发起底层读取的一方为准；第三阶段未重做共享任务引用计数。
- 仍未实现 PDF 页级、DOCX 段落级或 OCR 分页级 range read，这属于后续性能阶段。
