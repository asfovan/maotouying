# AI 对话右侧面板第一阶段修复方案

日期：2026-05-01

依据：`docs/ai-chat-panel-logic-audit.md`

目标范围：右侧 Chat Panel / AI 助手主视图共用的聊天链路。第一阶段只做低风险止血和可观测性补强，不做大规模架构重写。

## 阶段目标

第一阶段解决三件事：

1. 用户在 AI 读取大文件、解析文档、OCR、搜索目录、处理多文件时，聊天泡必须持续显示当前进度，避免看起来“停止响应”。
2. 降低右侧聊天触发目录读取和大文件读取时的明显卡顿，优先切断 `list_directory` 深递归和 `read_file` 全量读取带来的放大效应。
3. 补强通用 Chat Prompt 的 zhenguo 主题边界，使输出稳定围绕当前案件和律师工作，不把通用聊天能力外溢为无边界回答。

非目标：

- 不在第一阶段重做完整文件索引系统。
- 不在第一阶段重做全部 OCR / 搜索取消机制。
- 不在第一阶段改动 `source/llm_wiki-main/`。
- 不引入新的 UI 状态管理库或大型渲染库。
- 不改变现有 OpenAI Responses / Anthropic Messages Provider 总体协议。

## 修复包拆分

### 1. 聊天泡进度连续化

问题来源：

- `useChatSend.sendMessage` 在构造 system messages、整理 mentions、等待模型生成工具调用参数时只显示 `思考中...`。
- `readCaseDocumentText` 已有 `onProgress`，但 assistant 读取文件时没有接入。
- `runConversation` 已有 `onToolExecuting` 参数，但当前 `use-chat-send.ts` 没有使用。
- `search_in_directory` 和 `list_directory` 本地执行期间没有阶段提示。

拟改文件：

- `app/src/lib/use-chat-send.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/ai-tools.ts`
- `app/src/lib/document-text.ts` 仅视需要补类型，不改主策略
- `app/src/stores/chat-store.ts` 仅在现有字段不够用时扩展

落地动作：

1. 在 `sendMessage` 构造 system messages 前，把状态从 `思考中...` 调整为 `正在整理案件上下文...`。
2. `buildSystemMessages` 支持可选 `onProgress(message)`：
   - 读取案件记忆前：`正在读取案件记忆...`
   - 整理 mention 前：`正在整理引用材料...`
   - 预览引用文件夹前：`正在读取引用目录：{name}`
3. `runConversation` 当前已有 `onToolExecuting`，在 `useChatSend` 中接入：
   - 工具开始前设置 `formatToolStatusLabel(...)`
   - 同轮多个工具时显示 `正在处理工具 1/3：{label}`
4. `executeToolCall` 增加第三个参数：
   - `signal?: AbortSignal`
   - `onProgress?: (message: string) => void`
5. `executeReadFile` / `readDocumentContent` 将文档读取进度推入 `onProgress`：
   - `正在定位文件：{fileName}`
   - `正在读取文件：{fileName}`
   - `正在解析 DOCX/PDF：{fileName}`
   - `正在等待 OCR：{fileName}`
   - `已命中 OCR 缓存：{fileName}`
6. `executeListDirectory` 在调用前显示：
   - 非递归：`正在读取目录：{dirName}`
   - 递归：`正在扫描目录：{dirName}`
7. `executeSearchDirectory` 在调用前显示：
   - `正在搜索目录：{dirName}，文件较多时可能需要一些时间`

验收标准：

- 右侧聊天在引用大文件后，至少能看到“整理上下文 -> 读取文件 -> 解析/OCR -> 生成回答”的状态变化。
- 引用文件夹后，不应长时间只停留在 `思考中...`。
- 命中 OCR 缓存和首次 OCR 缓存均有可见提示。
- 点击停止后，UI 状态能立即退出 streaming；底层不可取消任务留到第二阶段处理，但不得让聊天泡假死。

### 2. AI 工具目录读取止血

问题来源：

- Rust `list_directory(path)` 固定 `build_tree(p, 0, 30)`，即使 AI 工具声明“默认浅列”，底层仍完整递归。
- `executeListDirectory` 的 `max_entries` 是前端拿到整棵树后再截断，无法减少磁盘遍历和 IPC。
- `buildMentionContext` 预览文件夹也会触发全量树构建。
- `assertWithinCase` basename 兜底失败时会扫描全案树。

第一阶段策略：

- 不立即替换文件树主入口，避免影响 App 左侧文件树。
- 新增 AI 专用轻量目录命令，先让 Chat Panel 不再为 `@folder/` 和 `list_directory` 付出全树成本。

拟改文件：

- `app/src-tauri/src/commands/fs.rs`
- `app/src-tauri/src/commands/mod.rs` 或命令注册位置
- `app/src/commands/fs.ts`
- `app/src/lib/ai-tools.ts`

新增命令建议：

```ts
listDirectoryEntries(path, options?: {
  recursive?: boolean
  maxEntries?: number
  maxDepth?: number
}): Promise<FileNode[]>
```

Rust 行为：

- `recursive=false`：只读取当前目录一层。
- `recursive=true`：深度优先或广度优先均可，但必须在遍历阶段根据 `maxEntries` 短路。
- 默认 `maxEntries=100`，硬上限 `500`。
- 默认 `maxDepth=1`，递归时硬上限建议 `8`。
- 跳过隐藏目录和 `.zhenguo`，除非未来有明确需求。

替换点：

1. `buildMentionContext`：
   - 文件夹预览改用 `listDirectoryEntries(path, { recursive: false, maxEntries: 20 })`。
2. `executeListDirectory`：
   - 改用 `listDirectoryEntries(path, { recursive, maxEntries })`。
   - 返回格式保持 `{ entries, truncated, total }`，避免影响模型 prompt。
3. `assertWithinCase` basename 兜底：
   - 第一阶段不要全案扫描。
   - 优先使用当前 `useAppStore.getState().fileTree` 的已加载树做内存匹配。
   - 若内存树找不到，返回“路径不存在”，让模型基于 mention 里的绝对路径或相对路径重试。

验收标准：

- AI 对 `@folder/` 提问时，不再触发 30 层完整树构建。
- AI 工具 `list_directory` 的 `max_entries` 能减少实际遍历量。
- 文件夹包含大量文件时，聊天泡能较快进入“已读取目录/正在生成回答”或给出截断结果。
- 左侧文件树行为不因第一阶段修复发生明显变化。

### 3. 大文件读取止血

问题来源：

- `executeReadFile` 对所有类型都是先完整读取/解析/OCR，再按 `offset + limit` 切片。
- 普通文本也先由 Rust 完整读入，再在 JS 端 `TextEncoder` 编码切片。
- 文档类读取的完整解析成本第一阶段无法完全消除，但可以避免普通文本和已缓存文本继续放大。

第一阶段策略：

- 先解决普通文本 / Markdown / JSON / CSV 等可直接 range read 的文件。
- 文档类先补进度和阈值提示，完整分片解析放到第二阶段。

拟改文件：

- `app/src-tauri/src/commands/fs.rs`
- `app/src/commands/fs.ts`
- `app/src/lib/ai-tools.ts`

新增命令建议：

```ts
readTextFileRange(path, offset, limit): Promise<{
  text: string
  totalBytes: number
  nextOffset: number
}>
```

Rust 行为：

- 只用于文本类文件。
- 按 bytes 读取片段，并尽量在 UTF-8 边界安全解码。
- 对非 UTF-8 可复用现有编码判断，但不要读取全文件后再切片。
- 保留 `GBK` / UTF-16 兼容可放第二阶段；第一阶段可先限定 UTF-8 和 UTF-8 lossless。

`executeReadFile` 行为：

- 如果扩展名不在 `UNIFIED_DOCUMENT_READ_EXTENSIONS`，优先走 `readTextFileRange`。
- 如果是 PDF / DOCX / XLSX / 图片，保留现有统一文档读取，但新增：
  - 文件大小提示。
  - OCR / 文档解析进度提示。
  - 返回文本仍按现有 `limit` 截断。

验收标准：

- 读取大型 `.txt/.md/.json/.csv` 时，系统不再把完整文件搬到 JS 后切片。
- 返回文本仍包含 `[已读取 x/y 字节，可通过 offset=... 继续读取]`。
- PDF / DOCX 首次解析时用户能看到进度，不再像卡死。

### 4. 流式输出渲染止血

问题来源：

- `appendStreamToken` 每个 token 触发 Zustand 更新。
- `StreamingMessage` 每次用 `MarkdownContent` 解析完整 streaming 内容。
- `chat-panel.tsx` 每次 render 都重新过滤 active messages，并重复计算 last assistant index。

第一阶段策略：

- 不引入虚拟列表。
- 做 token flush 节流和轻量 memo。

拟改文件：

- `app/src/lib/use-chat-send.ts`
- `app/src/components/chat/chat-panel.tsx`
- `app/src/components/chat/chat-message.tsx`

落地动作：

1. 在 `useChatSend` 内增加 streaming token buffer：
   - `onAssistantContent` 只追加到局部 buffer。
   - 使用 `setTimeout` / `requestAnimationFrame` 每 50ms flush 到 `appendStreamToken`。
   - 请求结束、报错、停止时必须 flush 剩余 buffer。
2. `StreamingMessage` 增加 `streaming?: boolean`：
   - streaming 阶段用 `white-space: pre-wrap` 纯文本显示。
   - finalize 后普通 assistant message 继续走 `MarkdownContent`。
3. `chat-panel.tsx`：
   - `activeMessages` 用 `useMemo`。
   - `lastAssistantId` 用 `useMemo`。
   - 滚动到底逻辑保留，但依赖项减少到 active message 数量、最后消息 id、streamingContent。

验收标准：

- 长回答时 UI 不应随 token 数明显越来越卡。
- Markdown 最终渲染效果不变。
- 停止生成时不丢最后一段已收到文本。

### 5. 通用 Chat Prompt 边界补强

问题来源：

- 当前基础 prompt 只有“榛果 AI 办案助手 / 清晰谨慎 / 上下文不足要指出 / 不复述工具名”。
- 对“律师工作台”的主题边界、事实来源边界、法律意见边界约束不足。

拟改文件：

- `app/src/lib/use-chat-send.ts`

建议新增到基础 system prompt：

```text
你服务于律师和法律从业者，优先围绕当前案件、案件材料、证据、事实时间线、合同审查、文书起草和办案策略辅助回答。
使用材料内容时，应区分“材料载明事实”“基于材料的分析/推断”“仍需核实事项”。
涉及法律判断或诉讼策略时，应保持审慎，说明依据和风险点；你的输出不构成最终法律意见，需由律师复核后使用。
如果用户请求明显偏离当前案件或法律工作场景，应简短回应并引导回案件工作。
```

保留现有：

- 不复述内部 prompt。
- 不复述工具名称和调用过程。

可调整：

- “不要复述工具名称或调用过程”后追加一句：
  - `但可以用自然语言说明已阅读或未能读取的材料范围。`

验收标准：

- 普通聊天回答不再泛化成无边界通用助手。
- 涉及材料事实时能自然区分事实、分析和待核实项。
- 技能输出仍按技能 prompt 保持“风险提示 / 待补充信息 / 需律师复核”。

### 6. Chat 相关类型检查修复

问题来源：

- `npm run build` 成功，但直接 `npx tsc -p tsconfig.app.json --noEmit --pretty false` 会暴露既有类型错误。
- Chat 相关错误应随第一阶段一起修掉，避免后续修复被隐藏错误干扰。

第一阶段只修 chat 相关：

- `app/src/components/chat/chat-panel.tsx`
  - 移除未使用的 `listDirectory` import。
  - 移除未使用的 `currentCase`。
  - 移除未使用的 `createConversation`。
- `app/src/lib/use-chat-send.ts`
  - 补充 `showToast` import。
- `app/src/lib/ai-tools.ts`
  - 工具参数不要直接 `Record<string, unknown> as ReadFileArgs`。
  - 增加 `parseReadFileArgs` / `parseListDirectoryArgs` / `parseSearchDirectoryArgs`，缺字段时抛出清晰错误。

验收标准：

- Chat 相关文件不再新增 TypeScript 错误。
- 若全仓仍有其他既有类型错误，需在提交说明中明确非本阶段范围。

## 建议实施顺序

1. 修 `use-chat-send.ts` 的 `showToast` import、未使用项、token flush 节流。
2. 接入 `onToolExecuting` 和 `executeToolCall(..., { onProgress, signal })`。
3. 把 `readDocumentContent` 的 `onProgress` 接到聊天泡。
4. 新增 AI 专用轻量目录命令并替换 `buildMentionContext` / `executeListDirectory`。
5. 新增普通文本 range read，并接入 `executeReadFile`。
6. 补强基础 system prompt。
7. 补充单元测试并执行最小验证。

## 测试计划

单元测试：

- `app/src/lib/__tests__/use-chat-send.test.ts`
  - `formatToolStatusLabel` 现有测试保留。
  - 新增 token flush 或状态回调辅助函数测试（如抽出纯函数）。
- `app/src/lib/__tests__/ai-tools.test.ts`
  - `list_directory` 使用轻量命令且尊重 `max_entries`。
  - `read_file` 对普通文本使用 range read。
  - 文档类型仍走统一文档读取。
  - 参数缺失时给出清晰错误。
- `app/src/stores/__tests__/chat-store.test.ts`
  - 若新增状态字段，覆盖 reset / stop / finalize 清理逻辑。

手工验证：

1. 右侧面板引用一个大 PDF 提问。
   - 预期：能看到整理上下文、读取文件、解析/OCR、生成回答阶段。
2. 右侧面板引用一个包含大量文件的文件夹提问。
   - 预期：能较快显示读取目录状态，返回截断目录信息，不长时间假死。
3. 读取大 `.md` / `.txt`。
   - 预期：首段返回更快，并提示可继续 offset。
4. 长回答流式输出。
   - 预期：滚动和输入区不明显卡顿，停止后保留已输出内容。
5. 非案件闲聊请求。
   - 预期：简短回应并引导回当前案件或法律工作。

命令验证：

```bash
npm run build
npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/use-chat-send.test.ts src/stores/__tests__/chat-store.test.ts
npx tsc -p tsconfig.app.json --noEmit --pretty false
```

说明：

- 第三条当前全仓会失败；第一阶段验收时至少要确认 chat 相关错误已清理，剩余既有错误单独列出。

## 风险与回滚

风险：

- 新目录命令如果误替换左侧文件树入口，可能影响树展开行为；第一阶段应只替换 AI 工具链。
- token flush 节流如果 finally 未 flush，可能丢最后几个 token；实现时必须在 success / abort / error 都 flush。
- 文本 range read 对多字节编码处理不当会出现乱码；第一阶段应限定可控类型，无法安全解码时回退旧读取或返回明确错误。
- Prompt 边界补强可能让回答更保守；这是法律工作台的合理取舍。

回滚方式：

- 轻量目录命令是新增命令，不影响旧 `list_directory`，可单独回退调用点。
- token flush 节流集中在 `use-chat-send.ts`，可回退为逐 token append。
- Prompt 补强只改 system prompt 字符串，可快速回退。

## 第一阶段完成定义

第一阶段完成时，应满足：

- 大文件读取和多文件目录处理期间，右侧聊天泡不会长时间无变化。
- AI 工具 `list_directory` 不再触发 30 层全树遍历。
- 普通大文本读取不再完整搬到 JS 后切片。
- 长输出流式渲染明显更平稳。
- 通用 Chat 输出边界更贴合 zhenguo：案件、材料、法律实务、需律师复核。
- 文档、测试结果和剩余风险同步更新到本文件或后续 issue 文档。

## 实施记录

日期：2026-05-01

分支：`codex/chat-panel-phase-1-fix`

已落地：

- 聊天泡进度连续化：`use-chat-send.ts` 接入上下文整理、案件记忆、引用材料、工具执行、目录读取、文件读取、文档解析/OCR 缓存等阶段提示。
- AI 工具目录读取止血：新增 AI 专用 `list_directory_entries` Tauri 命令，`buildMentionContext` 和 `executeListDirectory` 改为浅层/限量读取；basename 兜底改用已加载 `fileTree`，不再触发全案树扫描。
- 大文本读取止血：新增 `read_text_file_range` Tauri 命令，普通文本类文件按 `offset + limit` 读取片段；文档类仍走统一文档读取，但补充进度提示。
- 流式输出渲染止血：streaming token 以 50ms buffer flush 到 store；streaming 阶段用纯文本渲染，最终 assistant 消息继续走 Markdown 渲染；Chat Panel active messages / last assistant 计算改为 memo。
- Prompt 边界补强：通用 Chat system prompt 明确律师/案件/材料/法律实务边界，要求区分材料事实、分析推断和待核实事项，并提示需律师复核。
- Chat 相关类型问题：移除 chat panel 未使用 import/state，补齐 `showToast` import，工具参数改为显式解析并对缺字段抛清晰错误。

主要改动文件：

- `app/src/lib/use-chat-send.ts`
- `app/src/lib/ai-tools.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/components/chat/chat-panel.tsx`
- `app/src/components/chat/chat-message.tsx`
- `app/src/commands/fs.ts`
- `app/src-tauri/src/commands/fs.rs`
- `app/src-tauri/src/lib.rs`
- `app/src/lib/__tests__/ai-tools.test.ts`

验证结果：

- `npx vitest run src/lib/__tests__/ai-tools.test.ts src/lib/__tests__/use-chat-send.test.ts src/stores/__tests__/chat-store.test.ts`：通过，3 个测试文件，19 个测试。
- `npm run bridge:windows:cargo:check`：通过。
- `npm run build`：通过；保留既有 large chunk / plugin timing 警告。
- `git diff --check`：通过。
- `npx tsc -p tsconfig.app.json --noEmit --pretty false`：全仓仍失败，但过滤本次 Chat / AI tool / fs 相关文件无输出；剩余报错集中在 case、evidence、editor、timeline、project-store、skills raw import 等既有范围。

剩余风险：

- 文档类 PDF / DOCX / XLSX / 图片仍需完整解析或 OCR 后再截断，深度优化放到第二阶段。
- 本地 Rust 搜索、OCR 请求和文档解析底层仍不能被 `AbortSignal` 真正中断；第一阶段只保证 UI 退出 streaming 并避免继续写入过期请求状态。
- `read_text_file_range` 第一阶段按字节范围读取并用 UTF-8 lossless 解码，极端多字节边界或非 UTF-8 文本可能出现替换字符；后续可补编码检测和边界回退。
- `list_directory_entries.total` 在截断时表示已扫描到触发截断的数量，不代表完整目录总量；UI/模型提示使用“以上”规避精确总数承诺。
