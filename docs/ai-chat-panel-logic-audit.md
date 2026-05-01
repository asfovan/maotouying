# AI 对话右侧面板逻辑巡检

日期：2026-05-01

范围：本次只检查 `app/` 中右侧 Chat Panel、LLM 请求、工具调用、文档读取、自动 prompt 注入与相关共用 AI 流程；未读取 `source/llm_wiki-main/`。

## 结论概览

右侧 AI 对话的主流程已经具备流式输出、工具调用、OCR 缓存提示、手动停止和对话持久化，但“大文件 / 多文件”场景下存在三类明显问题：

1. **可见进度不连续**：用户看到的聊天泡只依赖 `streamingStatusText` / `ocrCachingFile` / `streamingContent`，工具参数生成、目录递归扫描、搜索、文档解析、OCR 请求等耗时段没有稳定的分阶段提示。
2. **读取与搜索成本被放大**：`list_directory` 每次递归构建 30 层树；`read_file` 先完整读取 / 解析 / OCR，再按 `offset + limit` 截断；`search_in_directory` 会同步扫描和预处理最多 200 个文件。
3. **前端渲染与上下文膨胀会拖慢后续输出**：每个 token 都触发 Zustand 更新和 Markdown 重新解析；隐藏的工具结果会被写入历史，后续请求继续带上大段工具输出。

主题边界方面，现有 prompt 基本贴合法律工作台，但右侧通用聊天的边界偏宽：它没有明确限定“围绕当前案件和律师工作”，也没有在基础 prompt 中稳定注入“非法律意见 / 需律师复核”的边界，建议补强。

## 右侧 Chat Panel 调用链

入口：

- `app/src/components/layout/right-panel.tsx`：右侧面板容器，渲染 `<ChatPanel compact />`。
- `app/src/components/layout/content-area.tsx`：主视图 `assistant` 也复用 `<ChatPanel />`。
- `app/src/components/chat/chat-panel.tsx`：读取 `useChatStore` 中的 active messages、streaming 状态和临时输出，渲染消息列表和 `<ChatInput />`。
- `app/src/components/chat/chat-input.tsx`：组合用户输入和右键 “问 AI” pending mentions，调用 `sendMessage(text, { mentionedFiles })`。
- `app/src/lib/use-chat-send.ts`：核心发送逻辑。负责创建会话、写入用户消息、构造 system messages、启动工具循环、收集流式输出、落 assistant 消息。
- `app/src/lib/ai-tool-runner.ts`：最多 5 轮“模型输出 -> 工具调用 -> 工具结果 -> 再问模型”循环。
- `app/src/lib/llm-client.ts` + `app/src/lib/llm-providers.ts` + `app/src-tauri/src/commands/llm.rs`：把请求转为 Responses / Anthropic Messages 形态，经 Tauri Rust 侧 HTTP 流式代理发送。
- `app/src/lib/ai-tools.ts`：实现 `read_file`、`list_directory`、`search_in_directory`。
- `app/src/lib/document-text.ts` + `app/src-tauri/src/commands/documents.rs` + `app/src-tauri/src/commands/fs.rs` + `app/src-tauri/src/commands/search.rs`：文档解析、OCR、文件读取、目录搜索。

当前用户可见进度：

- `sendMessage` 开始后立即显示 `思考中...`。
- 模型返回工具调用后，`onAssistantToolCalls` 通过 `formatToolStatusLabel` 显示 `正在读取 xxx` / `正在列出 xxx` / `正在搜索 xxx`。
- 统一文档读取缓存未命中时，`readDocumentContent` 会设置 `ocrCachingFile`，显示 `正在 OCR 缓存 xxx，首次读取较慢…`。
- 命中 OCR 缓存时，设置 `已命中 OCR 缓存：xxx`。

当前隐藏行为：

- `ChatMessage` 对带 `toolCalls` 的 assistant 消息直接 `return null`，所以工具记录不会作为持久聊天泡展示。
- 工具执行完成后，结果只写入隐藏消息记录；最终答复出来前，用户只能看到一个临时 streaming bubble。

## 问题与优化点

### P0：目录读取总是深度递归

位置：

- `app/src-tauri/src/commands/fs.rs`
  - `list_directory(path)` 固定调用 `build_tree(p, 0, 30)`。
- 影响入口：
  - `App.handleCaseOpened` 打开案件时加载文件树。
  - `useChatSend.refreshFileTree` 刷新文件树。
  - `buildMentionContext` 为 `@folder/` 构造上下文。
  - `executeListDirectory` 执行 AI 工具 `list_directory`。
  - `assertWithinCase` 路径兜底失败时会扫描整个案件树。
  - `loadExternalSkills` 读取用户级 / 案件级技能目录。

问题：

- AI 工具说明里 `list_directory` 默认“不递归”，但底层已经完整递归扫描；`recursive` 只影响前端 flatten 后返回哪些项，不影响实际磁盘遍历。
- `max_entries` 在完整树构建之后才截断，无法减少 IO、序列化和 IPC 成本。
- 大案件目录会导致打开案件、右键引用文件夹、技能加载、AI 列目录一起变慢。

建议：

- Rust 侧新增浅层列目录命令，或让 `list_directory` 接收 `max_depth` / `max_entries` 并在遍历阶段短路。
- AI 工具 `list_directory(recursive=false)` 应只读取当前层；递归场景再显式开启。
- `assertWithinCase` 的 basename 兜底不要每次扫描全案树，建议基于已加载文件树索引或专用路径索引。

### P0：`read_file` 的 `offset + limit` 不能降低读取成本

位置：

- `app/src/lib/ai-tools.ts`
  - `executeReadFile` 先 `readDocumentContent` 或 `readFile` 得到完整内容，再 `sliceTextByBytes`。
  - `READ_FILE_DEFAULT_LIMIT = 8192`，`READ_FILE_MAX_LIMIT = 65536`。
- `app/src-tauri/src/commands/fs.rs`
  - `read_file` / `preprocess_file` 对 PDF / Office / 文本均完整读取。
- `app/src/lib/document-text.ts`
  - `readCaseDocumentText` 缓存未命中后完整解析或 OCR。

问题：

- 对 PDF / DOCX / XLSX / 图片，模型即使只要前 8 KB，系统也会先完整解析或完整 OCR。
- 对普通文本，Rust 先完整读入字符串，前端再按字节切片。
- `sliceTextByBytes` 会把完整字符串再编码成 bytes，大文本会在 JS 主线程上制造额外 CPU 与内存压力。

建议：

- 文本文件增加 Rust 侧 range read：按 `offset + limit` 直接读取字节片段并返回。
- 文档类读取明确区分“解析全文缓存”和“返回片段”；首次解析可做后台任务，并把阶段进度推到 chat bubble。
- 对 OCR / 结构化解析加入文件大小、页数、预计耗时提示，超过阈值要求用户确认或引导先做 OCR 预处理。

### P0：搜索和文档解析没有可取消的进度链路

位置：

- `app/src-tauri/src/commands/search.rs`
  - `MAX_SCANNED_FILES = 200`。
  - PDF / DOCX / XLSX / DOC 走 `preprocess_file`。
  - 整个命令同步执行，最终一次性返回。
- `app/src/lib/ai-tool-runner.ts`
  - `executeToolCall(call)` 不接收 `AbortSignal`。
- `app/src/lib/use-chat-send.ts`
  - `stopMessage` 可以中断 LLM HTTP stream，但不能取消已经开始的本地工具读取 / 搜索 / OCR。

问题：

- 用户点击停止后，UI 会退出 streaming，但底层大文件解析、搜索或 OCR 仍可能继续跑。
- `search_in_directory` 没有逐文件进度事件，用户只看到旧状态。
- `readCaseDocumentText` 支持 `onProgress`，但 assistant 的 `readDocumentContent` 没有传入 `onProgress`，因此 DOCX/PDF/OCR 的细粒度进度没有进入聊天泡。

建议：

- `executeToolCall`、`readCaseDocumentText`、`search_in_directory` 贯通 `AbortSignal` / request id。
- Rust 搜索和文档读取通过事件推送 `正在扫描第 x/y 个文件`、`正在解析 PDF 文字层`、`正在等待 OCR`。
- `useChatSend` 接入 `onToolExecuting`，并在工具执行期间定期刷新状态，避免长时间只有静态文本。

### P1：工具调用状态出现太晚、粒度太粗

位置：

- `app/src/lib/llm-client.ts`
  - streaming 中工具参数先累计在 `pendingCalls`，只有 stream 完成后才触发 `onToolCalls`。
- `app/src/lib/use-chat-send.ts`
  - `onAssistantToolCalls` 只取最后一个 call 生成状态。

问题：

- 模型生成工具调用参数期间没有显示“正在准备读取文件 / 正在选择工具”。
- 同一轮有多个工具调用时，聊天泡只显示最后一个工具状态。
- 隐藏的 tool call message 让用户看不到“已经完成哪些文件、卡在哪个文件”。

建议：

- 在解析到首个 `tool_call` delta 时就设置 `正在准备读取/搜索...`。
- 对多个工具调用显示队列状态，例如 `正在读取 2/5：xxx`。
- 保留当前隐藏工具详情的简洁性，但增加一个可折叠的“处理明细”或悬浮状态，不把工具原始 JSON 暴露给普通用户。

### P1：流式渲染可能拖慢长输出

位置：

- `app/src/stores/chat-store.ts`
  - `appendStreamToken` 每个 token 都追加字符串并触发 store 更新。
- `app/src/components/chat/chat-panel.tsx`
  - 每次更新都重新 filter active messages，并触发滚动到底。
  - `activeMessages.map` 内部重复 `activeMessages.map(...).lastIndexOf(...)`。
- `app/src/components/chat/chat-message.tsx`
  - `StreamingMessage` 每次把完整 streaming 内容交给 `MarkdownContent`。
- `app/src/components/markdown/markdown-content.tsx`
  - `ReactMarkdown + remarkGfm` 每次重新解析完整内容。

问题：

- 长回答时，token 越多，单次 render 的 Markdown 解析越重。
- 每 token 更新 UI 会造成频繁布局、滚动和 Markdown AST 重建。

建议：

- 对 token 做节流批量刷新，例如 50ms 或 100ms 合并一次。
- streaming 阶段先按纯文本或轻量 Markdown 渲染，完成后再完整 Markdown/GFM 渲染。
- 用 memo 计算 active messages 和 last assistant id。
- 长对话列表考虑窗口化或至少减少所有历史消息在 streaming 时的重渲染。

### P1：隐藏工具结果会膨胀后续上下文

位置：

- `app/src/stores/chat-store.ts`
  - `chatMessagesToLLM` 会把 assistant tool calls 和 tool result 写回 LLM messages。
  - `maxHistoryMessages = 10` 限制的是 display messages 数，不是 token / 字节预算。
- `app/src/lib/persist.ts`
  - 每个会话保存最近 100 条消息，包含工具结果。

问题：

- 一次 `read_file` 最多返回 64 KB，多个工具结果会进入后续上下文。
- 隐藏 tool message 用户看不到，但模型上下文和本地持久化都会承担成本。
- 可能导致后续请求变慢、超过上下文、输出质量下降。

建议：

- 为 tool result 做独立预算，例如每轮最多 N KB，每个会话历史最多 M KB。
- 历史中的工具结果只保留摘要或引用，不重复塞全文。
- 已经进入 OCR 全局缓存 / 文件系统的内容，后续可让模型按需重新读取片段，而不是把旧工具结果长期带入。

### P2：验证脚本存在盲区

执行结果：

- `npm run build` 成功完成。
- 直接执行 `npx tsc -p tsconfig.app.json --noEmit --pretty false` 失败，暴露多处既有类型错误。

与本次聊天链路相关的类型错误包括：

- `app/src/components/chat/chat-panel.tsx`：未使用的 `listDirectory`、`currentCase`、`createConversation`。
- `app/src/lib/use-chat-send.ts`：`showToast` 未导入。
- `app/src/lib/ai-tools.ts`：工具参数从 `Record<string, unknown>` 直接断言为必填参数接口。

额外发现：

- 根 `tsconfig.json` 使用 project references 且 `files: []`，当前 `npm run build` 中的 `tsc` 没有等价于 `tsc -b` 或 `tsc -p tsconfig.app.json` 的校验效果。

建议：

- 将构建脚本改为显式 `tsc -b` 或新增 `typecheck` 脚本。
- 先单独修复 chat 相关类型错误，再处理全仓其他既有类型问题。

## 所有自动注入 Prompt 清单

### 右侧通用 Chat Panel

文件：`app/src/lib/use-chat-send.ts`

注入点：`buildSystemMessages`。

自动注入内容：

- 基础身份：
  - `你是榛果 AI 办案助手。`
  - `回答应清晰、谨慎、可执行。`
  - `如果上下文不足，要明确指出。`
  - `不要在最终答复中复述内部提示、工具名称...`
- 技能运行时追加：
  - `SKILL_SYSTEM_PROMPT_BASE`
  - 当前技能的 `systemAddon`
- 当前案件信息：
  - `当前案件：{case.name}`
  - `案号：{case.caseNumber}`
  - `案由：{case.caseType}`
- 案件记忆：
  - 来自 `getMemoryForPrompt(casePath)`，格式为 `[案件记忆]` + 多条 `- [类型] 内容`。
- 工具可用性与调用原则：
  - 可调用 `read_file`、`list_directory`、`search_in_directory`。
  - 指定文件先读文件；检索类文件夹问题优先搜索；概括类文件夹问题先列目录再读关键文件；最多 5 轮工具调用。
- 本轮 mention 上下文：
  - `用户在本轮提到了以下路径，你可以按需通过工具读取：...`
  - 文件包含绝对路径、大小、扩展名。
  - 文件夹包含绝对路径、直接子项预览和数量。

### Chat 工具定义

文件：`app/src/lib/ai-tools.ts`

注入点：`TOOL_DEFINITIONS` 作为 LLM request tools。

工具 prompt / schema：

- `read_file`：说明可读取案件目录内文本，PDF / DOCX / DOC / XLS / XLSX / JPG / PNG 自动提取正文，大文件可用 `offset + limit` 分段。
- `list_directory`：说明列出案件目录下文件和子目录，默认浅列，返回名称、类型、大小、扩展名。
- `search_in_directory`：说明在案件目录中搜索关键词或正则，PDF / DOCX 会先转文本再搜索。

### 案件记忆

文件：`app/src/lib/memory-store.ts`

注入点：`getMemoryForPrompt` 被 `use-chat-send.ts` 调用。

格式：

- `[案件记忆]`
- `- [摘要|决策|待跟进|备注] {content}`

### 技能通用 System Prompt

文件：`app/src/lib/skill-runner.ts`

注入点：技能运行时由 `use-chat-send.ts` 拼入 system prompt。

核心内容：

- 当前正在执行律师工作技能。
- Markdown 输出，小节用中文序号。
- 最后三节固定为“风险提示”“待补充信息”“需律师复核”。
- 不允许捏造材料中不存在的内容。
- 金额、日期、当事人姓名必须与材料一致。

### 内置技能 Prompt

文件：

- `app/src/skills/built-in/summarize-file/SKILL.md`
- `app/src/skills/built-in/summarize-folder/SKILL.md`

加载链路：

- `app/src/skills/built-in/*/index.ts` 用 `?raw` 读入。
- `app/src/skills/built-in/index.ts` 调用 `parseSkill`。
- `app/src/lib/skill-runner.ts` 运行时注入 `User Prompt` 和 `System Addon`。

自动注入内容：

- `summarize_file`
  - User Prompt：要求总结 `@{basename}`，调用 `read_file`，输出基本情况、关键条款/事实、金额日期数量、文件性质判断、风险提示、待补充信息、需律师复核。
  - System Addon：要求先调用一次 `read_file`，文件较大可分段，不要虚构。
- `summarize_folder`
  - User Prompt：要求总结 `@{basename}/` 下全部材料，先 `list_directory`，至多选 8 个关键文件读，输出目录总体情况、分类摘要、跨文件关联点、风险提示、待补充信息、需律师复核。
  - System Addon：文件超过 8 个需说明选择依据和忽略文件，禁止只看文件名凭空总结，至少真实读取 3 个关键文件。

### 用户 / 案件级外部技能 Prompt

文件：

- `app/src/lib/external-skills-loader.ts`
- `app/src/lib/skill-parser.ts`
- 用户目录：`{userHome}/.zhenguo/skills/*/SKILL.md`
- 案件目录：`{casePath}/.zhenguo/skills/*/SKILL.md`

注入方式：

- 外部 `SKILL.md` 中的 `## User Prompt` 作为用户消息模板。
- `## System Addon` 作为技能 system addon。
- 案件级技能覆盖用户级和内置同 id 技能。

### 新建用户技能默认 Prompt

文件：`app/src/lib/user-skill-writer.ts`

自动生成：

- `## System Addon`
  - `请根据案件背景和技能说明，输出结构清晰、有法律实务意义的分析结果。`

### 初始用户技能 Prompt

文件：

- `app/src/lib/starter-user-skills.ts`
- `app/src/skills/starter-user/document-desensitization/SKILL.md`

注入方式：

- 首次初始化到用户目录，再按外部技能加载。

核心内容：

- 文档脱敏示例：公司、个人信息、地址、编号、简称、输出流程、主体一致性与别名合并。
- System Addon：严格执行完整规则，不要自行删减、改写或简化。

### 文档整理 Prompt

文件：`app/src/lib/document-organizer.ts`

注入点：`buildDocumentOrganizationMessages`。

自动注入内容：

- System：榛果法律文档整理助手；把原始正文整理为律师可编辑 Markdown 草稿；不补充事实、不虚构、不输出法律结论；清理 OCR 噪声；恢复标题、段落、编号、列表、表格；无法辨认标 `[原文存疑]`；只返回最终 Markdown。
- User：文件名 + `[原始正文开始]... [原始正文结束]`。

### 合同审查 Prompt

文件：`app/src/lib/contract-review-prompts.ts`

注入点：

- `buildElementsMessages`
- `buildRisksMessages`
- `buildSummaryMessages`

自动注入内容：

- 通用 system：律师合同审查助手；只输出 JSON；信息缺失用 null 或空数组，不猜测。
- 要素提取：提取主体、合同类型、标的、金额、期限、管辖、核心义务。
- 风险扫描：结合代理立场和关注项，识别偏重、缺漏、歧义、履约风险和争议风险。
- 综合评估：输出高/中/低风险评估、摘要、优先处理事项。

### 证据匹配 Prompt

文件：`app/src/lib/evidence-matching.ts`

注入点：`buildMessages`。

自动注入内容：

- System：法律助理，负责将证明条目与证据材料一一对应；只能基于证据材料清单和 OCR 摘要；必须调用 `submit_evidence_match`；提取证据名称、日期、证据主要内容及证明对象、匹配文件列表；没有匹配材料则返回占位。
- User：证据册元信息、当前证据组、证明对象、证明条目、证据材料 OCR 摘要。

### 时间线提取 Prompt

文件：`app/src/lib/timeline-generator.ts`

注入点：`buildDocumentMessages`。

自动注入内容：

- System：法律助理，从文档 OCR 文本中提取时间节点；只提取明确日期和事件；规范日期格式；保留关键主体、动作、金额、合同号；必须调用 `submit_timeline_events`。
- User：当前文档路径、OCR 文本节选、source 必须严格填写当前相对路径；没有事件也返回空数组。

### Provider 层 Prompt 搬运

文件：`app/src/lib/llm-providers.ts`

说明：

- 这里不新增业务 prompt，但会把所有 `role: "system"` 内容搬运到 provider 原生字段：
  - OpenAI Responses：`instructions`
  - Anthropic Messages：`system`
- 工具定义也在这里转换为 provider 对应 schema。

## 输出上下边界与榛果主题一致性

符合点：

- 主 chat identity 使用“榛果 AI 办案助手”。
- 技能通用 prompt 强制“律师工作技能”、风险提示、待补充信息、需律师复核。
- 文档整理明确不补充事实、不输出法律结论。
- 合同审查、证据匹配、时间线提取都围绕法律实务任务。
- 工具层 `assertWithinCase` 限制只能读取当前案件目录，安全边界合理。

不足点：

- 右侧通用 chat 的基础 prompt 没有明确限定“围绕当前案件、材料处理、文书起草、法律实务辅助”。
- 通用 chat 基础 prompt 没有统一加入“AI 输出不构成法律意见，需律师复核后使用”；只有技能输出强制包含。
- 没有明确要求引用事实来源、区分“材料事实 / AI 推断 / 待核实事项”。
- 没有对非法律、非案件请求设定降级方式，模型可能作为通用聊天助手回答。
- “不要复述工具名称或调用过程”虽然让最终答复更干净，但也会让用户感知不到系统到底处理了哪些材料；建议最终答复不暴露内部工具名，但可以用自然语言说明“已阅读/未能读取的材料范围”。

建议补强的通用边界：

- 身份：你是面向律师和法律从业者的本地优先案件工作台助手。
- 范围：优先围绕当前案件、案件材料、证据、事实时间线、合同审查、文书草拟与办案策略辅助。
- 事实边界：区分材料载明事实、合理推断、待核实事项；不得把推断写成事实。
- 法律边界：不替代律师判断；涉及法律结论时给出依据、风险和需复核点。
- 来源边界：使用文件内容时尽量标明材料名称或相对路径；无法读取或上下文不足时明确说明。
- 非相关请求：简短回应并引导回当前案件或法律工作场景。

## 建议实施顺序

1. 先修 `list_directory`：浅层读取、递归短路、`max_entries` 遍历阶段生效。这是多文件卡顿的最大放大器。
2. 给工具执行贯通 progress + abort：尤其是 `read_file`、`search_in_directory`、OCR。
3. 改 chat streaming 渲染：token 节流、streaming 阶段轻量渲染、memo active messages。
4. 控制工具结果历史预算：隐藏工具结果不应无限进入后续上下文。
5. 补强通用 chat system prompt 的法律实务边界。
6. 修复类型检查脚本，让 CI / 本地验证能真实覆盖 `app/src`。

## 本次验证

- 已执行：`npm run build`
  - 结果：成功。
  - 备注：该命令当前没有暴露 app tsconfig 下的类型错误。
- 已执行：`npx tsc -p tsconfig.app.json --noEmit --pretty false`
  - 结果：失败。
  - 备注：失败项包含多个既有类型问题；与 chat 直接相关的已在本文 P2 中列出。
