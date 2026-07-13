# ZHENGUO LLM 逻辑评估（Claude 版）

日期：2026-05-03
作者视角：Claude
配套阅读：`docs/llm-opencode-logic-audit.md`（CODEX 版，先行落地）

本报告与 CODEX 版并列存在。CODEX 已经把"是什么、怎么改、四阶段路线"讲全了，本报告**不复读**那些叙述，只把读者需要的现状信息收紧成可量化事实，然后把篇幅留给：CODEX 没强调的几条观察、一张三栏借鉴矩阵、一个**通用而非专项**的最短闭环。读者即便没看过 CODEX 报告也能完整理解结论。

> 关于"脱敏"：用户以脱敏 9-304 笔录为引子提出问题，但意图是通用——律师的任务是开放集（合同改写、文书起草、证据梳理、案例对比、批注、翻译、问答……），任意"对文档做处理"的请求今天都会在通用聊天里撞到同一堵墙。本报告**不把脱敏路由当主菜**，主菜是去掉那堵墙。脱敏只在第 11 节作为可选附加优化出现。

---

## 1. 30 秒结论

通用聊天体感慢的根因不是流式渲染，是 agent 链路的能力上限被代码写死在"只读检索 + 文本回答"上：

- 没有任何写/编辑工具，模型只能把"处理后全文"塞进 final assistant text 流式吐回。
- agent 循环 5 轮硬上限、工具并发零节流、零 DOOM_LOOP 防呆。读长文档容易把轮次烧光。
- 工具结果按字节反向预算（newest-first）压缩，旧的 read 内容可能整条 omitted，模型仍在引用 → 幻觉风险。

修复方向是**通用产出物通道**而不是为每种律师任务凿一条专用工具：

- 给通用聊天补一组通用写/编辑工具（`write_text_file` / `propose_text_patch`），并把"产出物"作为消息部件渲染，不再让全文流回 assistant text。
- 同时修掉循环韧性的几个低成本短板（DOOM_LOOP、工具并发节流、工具结果省略提示、thinking 历史丢弃、白名单一致性）。

这套通用能力一旦补上，脱敏只是它的一个调用方，合同改写/笔录摘要/证据梳理也是。

---

## 2. 用户痛点的可量化拆解

把"任意一种对文档做处理的任务"拆开看，今天都走同一条路径：

| 步骤 | 实际行为 | 可量化约束 |
| --- | --- | --- |
| 模型读取目标文件 | 调 `read_file` | 默认 8KB / 上限 65KB（`app/src/lib/ai-tools.ts` L74-124）。长文档需要多次 read。 |
| 工具循环 | `runConversation` 多轮 read | `MAX_TOOL_ROUNDS = 5` 硬编码（`app/src/lib/ai-tool-runner.ts`），第 5 轮强制 `toolChoice: "none"`。读完文档剩余轮次接近 0。 |
| 模型想"产出"任何东西 | 没有写/编辑工具可调 | `TOOL_DEFINITIONS` 仅 `read_file` / `list_directory` / `search_in_directory`。无论是改写、起草、摘要、批注、归纳，模型唯一选择都是把成果塞进 final assistant text。 |
| 全文流式回吐 | UI 按 token 渲染 | `app/src/lib/use-chat-send.ts` 已经做了 50ms token 合并刷新，但全文长度本身决定了体感。 |
| 多轮读后历史压缩 | 工具结果被截断 | `app/src/stores/chat-store.ts` L436-532：单条 12KB / 总量 32KB，逆向（newest-first）分配 → 旧 chunk 被压缩 → 模型可能"边写边漏前文结构"。 |

无论用户提的是"脱敏这份笔录"、"把这份合同改成乙方视角"、"为这批证据生成时间线"还是"把这份判决摘成两段"，都会卡在第 3、第 5 步。第 3 步逼模型把所有产出当 final text 流式吐；第 5 步让长任务在多轮里失忆。

所以瓶颈不是"流式不够快"，是"链路终点错了 + 链路本身不够稳"。

---

## 3. ZHENGUO 现状速览

供未读过 CODEX 报告的读者作为现状底座：

| 层 | 文件 | 关键约束 |
| --- | --- | --- |
| 入口 / 流控 | `app/src/lib/use-chat-send.ts`（572 行） | 50ms token 合并刷新，AbortController 隔离并发流 |
| Agent 循环 | `app/src/lib/ai-tool-runner.ts`（157 行） | 最多 5 轮，工具用 `Promise.all` 并发，无节流，无 DOOM_LOOP |
| 流解析 | `app/src/lib/llm-client.ts`（387 行） | SSE + 单体 JSON 双形态，按 `requestId` 隔离 |
| Provider 适配 | `app/src/lib/llm-providers.ts`（816 行） | 手写 OpenAI Responses 与 Anthropic Messages 两套解析 |
| Rust 转发 | `app/src-tauri/src/commands/llm.rs`（239 行） | 连接 20s / 请求 15min，URL 白名单仅 `https://api.zhenguo.ai/`（L75） |
| 工具 | `app/src/lib/ai-tools.ts`（702 行） | 3 个**只读**工具，`assertWithinCase` 限制案件目录内 |
| 历史预算 | `app/src/stores/chat-store.ts` L436-532 | 单条 12KB / 总量 32KB，newest-first 分配 |
| 脱敏流水线 | `app/src/components/document-desensitization/document-desensitization-runner.tsx`（587 行） | 独立后台任务，输出 `drafts/...` 草稿；与通用聊天**完全断开**——但这是症状之一，不是根因 |

---

## 4. OPENCODE 关键结构对照

只列与本报告判断相关的能力，按"ZHENGUO 是否具备"标注。源文件全部在 `source/opencode-dev/packages/opencode/src/`：

| 能力 | OPENCODE 实现位置 | ZHENGUO |
| --- | --- | --- |
| Agent loop 状态机 | `session/processor.ts`，return `compact \| stop \| continue` | 5 轮硬循环 |
| DOOM_LOOP 防呆 | `session/processor.ts` L24, L306-329，相同工具相同参数 3 次即中止 | **完全没有** |
| Message parts | `session/message-v2.ts` 共 11 种（text/reasoning/tool/file/step-start/step-finish/patch/snapshot/compaction/subtask/retry/agent） | 单一 content 字符串 + 独立 `toolCalls` 字段 |
| 工具数量与抽象 | `tool/` 13 个工具，每个工具统一 schema + permission + 截断 | 3 个只读 + switch 分发 |
| write/edit | 写前 `createTwoFilesPatch`，文件级 Semaphore，BOM/换行归一（`tool/edit.ts`、`tool/write.ts`） | 无 |
| apply_patch | 解析 `*** Add/Delete/Update File:` hunk（`patch/index.ts` L75-187） | 无 |
| Permission | `permission/index.ts`，allow/deny/ask × once/always/reject，外部目录单独类型 | 仅 `assertWithinCase` 静态边界 |
| Snapshot | `snapshot/index.ts`，git shadow index，每 step track / step-finish patch | 仅 `drafts/` 版本 |
| Provider | `session/llm.ts` L336，`ai` SDK 的 `streamText` | 手写两套 SSE 解析 |

---

## 5. CODEX 没强调、值得单列的观察

每条都给具体定位。这些观察对**任意律师任务**都成立，不限于脱敏。

### 5.1 白名单与产品宣传不一致

`app/src-tauri/src/commands/llm.rs` 的 `ensure_allowed_url`（L75）只允许 `https://api.zhenguo.ai/` 前缀。但 `AGENTS.md` 写"自定义 OpenAI 兼容端点（流式调用 + tool use），MiniMax 等模型通过端点接入"。这两条事实不能同时为真：要么所有 provider 走 `api.zhenguo.ai` 中转，要么允许配置直连。任意一条没有明确，都会让用户在切换 provider 时遇到"前端配置生效但 Rust 静默拒绝"的体验。

需要的不是改代码，是先在 docs 里把承诺锁死，再决定 `ensure_allowed_url` 是改成允许列表配置项还是保持硬编码。

### 5.2 关闭 thinking 后历史 thinking 块被丢弃

`app/src/lib/llm-providers.ts` 的 `buildAnthropicMessagesBody`（L162）用三元 `thinkingActive(config.thinkingLevel) ? (message.thinkingBlocks ?? []) : []`。一旦用户把 thinking 等级降到关闭，再下一轮拼装上下文时**所有历史 assistant 消息上挂着的 thinking blocks 会被整体丢弃**。Anthropic 的 extended thinking 在跨轮使用时需要把历史 thinking block（含 `signature`）一起带回去，否则后续 tool use 链路可能失去推理依据。中途切换 thinking 等级是常见操作，这是隐性 bug。

### 5.3 工具并发零节流

`app/src/lib/ai-tool-runner.ts` 用 `Promise.all(toolCalls.map(...))` 一次性发起所有工具调用，没有任何上限。如果模型一次返回 30 个 `read_file`，会同时打 30 路 IO + Rust 解析。OPENCODE 在工具层用 Semaphore（`tool/edit.ts` L35-45 是文件级锁的例子）。最低成本的修补是：同名工具的并发上限 4 或 8，跨工具不限。

### 5.4 工具结果反向预算可能让旧结果完全省略

`app/src/stores/chat-store.ts` L499 的 `compactToolResultForBudget` 是 newest-first 分配。在长会话里，最早的 `read_file` 内容可能整条 omitted。但模型的最终回答仍然在引用那次读取，于是出现"模型用上下文里已经被省略的内容生成回答"。这不是预算逻辑写错了，是**预算无法保证语义连续性**。需要在工具结果省略时同时塞回一个"省略占位 + 路径 + 行范围 + 重新读取建议"的提示，让模型知道"那段内容现在不可见，需要重新读取"。

### 5.5 DOOM_LOOP 完全缺位

模型在长文档场景里反复 `read_file` 同一文件不同 offset 是常见行为，5 轮上限很容易撞顶。OPENCODE 的 `DOOM_LOOP_THRESHOLD = 3`（同工具同参数 3 次中止）是面向同一类问题的最小防呆。ZHENGUO 一行没有。

### 5.6 通用聊天没有结构化产出物通道

`grep -r "write_file\|edit_file\|propose_patch" app/src/lib/ai-tools.ts` 为空。模型即便已读完文件、已生成产出，也只能把产出当 assistant text 流式吐回。**这是用户痛点的最直接根因**——脱敏只是它最显眼的一个例子，合同改写、文书起草、笔录摘要等一切"产出文本"的任务都同样命中。

### 5.7 5 轮上限 + 无产出工具 = 任务被截断

5 轮上限本身可以接受，但与"无写工具"叠加后形成强约束：长文档要 3-4 轮 read，模型剩 1-2 轮就必须把全文产出塞进 final text。换言之，**两条限制单独看都不致命，叠加后才把链路锁死**。改其中一条（加写工具，让产出不占轮次）就足以解锁绝大多数律师任务。

### 5.8 脱敏分块按字符不按字节（脱敏专项，仅作记录）

`app/src/lib/document-desensitization-processing.ts` L24 的 `getDocumentDesensitizationChunkSize` 取 `min(12000, maxContextSize / 10)`，单位是字符。CJK 一字符多字节，模型 token 预算 ≠ 字符数。在中文比例很高的法律文档里，这个估算偏宽松，存在单块超出真实 token 预算的边界。

### 5.9 脱敏实体合并按 title 去重，无冲突检测（脱敏专项，仅作记录）

`mergeDocumentDesensitizationResults`（document-desensitization-entity-replace.ts，L95-114）按 `title` 去重。但分块独立请求 LLM 抽取实体时，同一公司在 A 块可能被映射成 `公司A`、在 B 块可能被映射成 `公司B`。合并阶段不检测这类冲突，最终文档里同一实体可能用了两个化名。

---

## 6. 借鉴矩阵：直接借 / 改造借 / 不要借

按风险 × 收益分三类。

### 直接借（低风险高收益，先动）

- **DOOM_LOOP 检测**：同工具同参数 3 次即中止，附带"再次循环已被阻止"的工具结果提示。改动只在 `ai-tool-runner.ts`。
- **工具并发 Semaphore**：同名工具并发 4-8。改动只在 `ai-tool-runner.ts`。
- **工具结果省略占位**：被预算压掉的工具结果不要直接 omitted，要换成 `"<已省略：path=..., range=..., 请用 read_file 重新读取>"`。改动只在 `chat-store.ts`。
- **`ai` SDK `streamText` 的事件契约**：即便短期不引 SDK 本身，把 `llm-client.ts` 的内部事件 union（content / thinking / tool_call / finish）对齐它的命名和形状，未来迁移成本骤降。

### 改造借（高收益但要本地化）

- **通用 write/edit/patch 工具家族**（这是主菜）：
  - `write_text_file(path, content, mode: "create_draft" | "overwrite_draft", baseSha256?)`：建/改文本文件，覆盖必须 base hash 校验。
  - `propose_text_patch(path, replacements: Array<{ old, new, occurrence? }>, baseSha256, summary)`：结构化局部替换，比 oldString/newString 更适合中文长文档。
  - `emit_review_notes(notes: Array<{ severity, location, message }>)`：把"建议人工复核"做成结构化产出物，不混在 assistant text 里。
  - 三个工具都不直接落盘，先生成 proposal → UI diff → 用户确认 → 再写。
- **Message parts**：OPENCODE 11 种过多，律师场景缩到 5 个就够：`text` / `tool` / `patch` / `file` / `task_progress`。`reasoning` 和 `subtask` 不需要暴露给 UI。任务卡片 + diff 预览全部走 parts，不再走 assistant text。
- **Permission once/always/reject**：保留三档，但权限轴换成 `read_case` / `write_new_draft` / `overwrite_draft` / `overwrite_material`。覆盖材料/证据默认拒绝，永远不能 always。
- **Snapshot**：保留"修改前留旧版本"的思路，**不要照搬 git shadow index**。案件目录混合大量 PDF/扫描件/图片，git 全量扫描成本不可接受。落到文件级 `.zhenguo/ai-edits/{id}.json`，只对本次写入的文本文件保存旧内容副本 + diff + 复核状态。
- **5 轮上限改成软上限**：达到 5 轮时不立刻 `toolChoice: "none"`，而是注入一条"请决定是直接产出还是申请追加 5 轮"的系统消息，给长任务一条延长通道。

### 不要借

- **bash 工具**：律师工作台默认开放 shell 风险过高。
- **LSP / Format 钩子**：法律 Markdown 不需要代码诊断或格式化。
- **任意路径 write/edit + external_directory permission**：与 ZHENGUO "案件目录默认沙箱"产品定位冲突。
- **多 provider 插件生态**：短期复杂度高，且与"统一中转 `api.zhenguo.ai`"如果是承诺的话直接冲突。

---

## 7. 用户痛点的最短闭环（通用，不针对脱敏）

按"动一处就立即解锁一类律师任务"的优先级排，整个闭环 ≤ 6 步：

1. **加循环韧性三件套**（半天）：在 `app/src/lib/ai-tool-runner.ts` 加 DOOM_LOOP 检测 + 同名工具并发上限；在 `app/src/stores/chat-store.ts` 把 omitted 工具结果换成"省略占位 + 重读建议"。这一步不动 UI、不动工具表，但循环立刻变稳。
2. **加 `write_text_file` 工具**：在 `app/src/lib/ai-tools.ts` 注册，permission 默认仅允许在案件目录的 `drafts/` / `notes/` 下**新建**。覆盖必须走第 3 步的 patch 通道。
3. **加 `propose_text_patch` 工具**：参数为结构化 `replacements` 数组 + `baseSha256` + `summary`。工具不直接写盘，落到一个 `pending-patch` 的本地状态。
4. **UI 任务卡片 + diff 预览**：在 `chat-message.tsx` 按工具名渲染卡片：`write_text_file` 显示"已生成 drafts/xxx.md（N 字）"，`propose_text_patch` 显示 diff 预览 + "应用 / 拒绝 / 重新生成"。**不再让产出物走 assistant text**。
5. **系统提示更新**：在 `use-chat-send.ts` 的系统提示加一段：用户要求"改写 / 起草 / 摘要 / 标注 / 整理"等产出物类任务时，**首选** `write_text_file` 或 `propose_text_patch`，不要把成果直接写在回答里。
6. **5 轮软上限**：在 `ai-tool-runner.ts` 把第 5 轮的 `toolChoice: "none"` 改成"询问模型是否需要追加轮次"。给长任务一条出口，避免被截断。

验证方法：在通用聊天里给同一份长 .md，分别要求"脱敏"、"改成乙方视角"、"摘成 200 字"、"标注疑点"，预期都看到"任务卡片 + drafts/ 路径 / diff 预览"，不再看到长 Markdown 流式吐回。**这一闭环对所有律师产出物任务都成立**，不限脱敏。

---

## 8. 中期路线（与 CODEX 排序不同）

我的优先级排序：

1. **P0**：第 7 节最短闭环（2-3 天）。
2. **P1**：修复 5.1（白名单一致性）和 5.2（thinking 历史丢弃）两个隐性 bug，不动架构。
3. **P1**：5.4 之外更系统的"工具结果引用 / 摘要"机制——长会话里把每次读过的文件存成可重用的命名引用，而不是依赖反向预算。
4. **P2**：Message parts 重构（text/tool/patch/file/task_progress 5 类）。第 7 节闭环用"按工具名特判"先走通，再回头做完整 parts 抽象。
5. **P2**：Tool registry 抽象（替换 switch 分发）。等工具数量到 6+ 再做。
6. **P3**：是否引入 `ai` SDK 的 `streamText`，最后再评估。
7. **P4**：业务功能整合到通用工具链路（详见第 12 节）。脱敏（原"可选附加"）已经验证"业务功能 = 通用聊天里的工具"形态可行；P4 把合同审查 / 时间线 / 证据匹配也整合进来，按价值优先级增量做：4-A 合同审查 → 4-B 时间线 → 4-C 证据匹配。
8. **可选附加**（已落地）：脱敏专项工具 `run_document_desensitization`。详见第 11 节。原本是 P0 之上的快捷方式，Phase 3 S2 完成后已成为 P4 整合范式的范本。

与 CODEX 的差异：CODEX 把脱敏路由 + message parts 都放 P0/P1，我把脱敏专项降为可选附加，把通用 write/patch 抬成 P0；message parts 也降到 P2，因为按工具名特判的卡片渲染先做就够了，不必拿完整 parts 重构挡在最短闭环前面。

---

## 9. 风险与开放问题

- **通用写工具的越权风险**：`write_text_file` 即便限制在 `drafts/` / `notes/`，模型仍可能在用户没明确要求落盘时主动写文件。系统提示要明确"仅在用户明确要求生成文件 / 草稿 / 文档时调用"，并把"建议要不要保存"作为模型的默认询问行为。
- **`propose_text_patch` 的 base hash 失效**：用户中途编辑文件后 base hash 会失效。UI 必须给一条明确的"重新生成 patch"路径，否则用户会反复点确认失败。
- **5 轮软上限的成本**：追加轮次意味着更长的 LLM 调用时间和更高 token 费用。要在系统提示里告诉模型"仅在确实需要时申请追加"，并在 UI 上让用户能看到当前轮次。
- **大文档 diff 渲染本身可能卡顿**：单 hunk 超过 N 行折叠，整体超过 M 行只显示替换清单。具体 N、M 待定。
- **`api.zhenguo.ai` 中转是否最终承诺**：如果是，写进 docs；如果不是，`ensure_allowed_url` 必须改成可配置。这是 5.1 的开放问题，先于代码动作要先做产品决定。
- **结构化产出 vs 自由问答的边界**：律师有大量纯问答型任务（"这条是不是构成不可抗力？"），不应该被结构化工具劫持。系统提示需要清晰区分"产出物任务"和"问答任务"。

---

## 10. 关键文件参考

实施层（ZHENGUO）：

- `app/src/lib/use-chat-send.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/llm-client.ts`
- `app/src/lib/llm-providers.ts`
- `app/src-tauri/src/commands/llm.rs`
- `app/src/lib/ai-tools.ts`
- `app/src/stores/chat-store.ts`
- `app/src/stores/background-task-store.ts`
- `app/src/components/document-desensitization/document-desensitization-runner.tsx`（脱敏专项参考）
- `app/src/lib/document-extract-pipeline.ts`
- `app/src/lib/document-desensitization-processing.ts`
- `app/src/lib/document-desensitization-prompts.ts`
- `app/src/lib/document-desensitization-entity-replace.ts`

参考层（OPENCODE，`source/opencode-dev/packages/opencode/src/`）：

- `session/processor.ts`（agent loop，DOOM_LOOP_THRESHOLD）
- `session/message-v2.ts`（11 种 parts 定义）
- `session/llm.ts`（`streamText` 入口）
- `tool/edit.ts`、`tool/write.ts`、`tool/apply_patch.ts`
- `patch/index.ts`（patch hunk 解析）
- `permission/index.ts`（once/always/reject）
- `snapshot/index.ts`（git shadow index）

---

## 11. 附：脱敏专项的可选优化

把脱敏作为附加项收录在这里，强调它**不在 P0 路径上**，只是第 7 节通用闭环跑通后可以叠加的效率优化。

第 7 节的 `propose_text_patch` 已经能让 LLM 在"脱敏这份笔录"任务里走结构化产出（识别敏感项 → 生成 replacements → diff 预览 → 落盘），用户痛点已经解决。但现有脱敏流水线（`document-desensitization-runner.tsx`）做了更精细的事：本地 regex 字段批量替换、跨块实体合并、化名映射保持一致。这些是"脱敏比通用改写更适合用专门流水线"的场景。

可选优化：

- 把核心业务从 React 组件抽到 `app/src/lib/document-desensitization-task.ts`，单独成 `run_document_desensitization` 工具，作为 P0 通用工具之上的快捷方式。
- 修 5.8（按 token 估算分块）和 5.9（实体化名冲突检测）。

但即便这一节完全不做，律师在通用聊天里说"脱敏这份笔录"也已经能通过第 7 节的 `propose_text_patch` 拿到合理结果——脱敏不再是堵点，只是一个可以做得更精的场景。

> **更新（Phase 3 S2 已落地）**：脱敏专项已经按本节方案整合进通用聊天，`run_document_desensitization` 工具挂 `general_chat` toolset，系统提示路由到位（`use-chat-send.ts:387`）。本节内容保留为整合范式的最早范本，第 12 节展开后续 P4 整合路线。

---

## 12. Phase 4：四大业务功能整合到通用工具链路

### 12.1 背景

ZHENGUO 当前有四个独立业务功能，全部直接调 `streamChat`（grep 已确认 `contract-review-panel.tsx:17,133`、`timeline-generator.ts:5,237`、`evidence-matching.ts:1,233`、Phase 3 已落地的 `document-desensitization-task.ts`），绕开 `use-chat-send` / `ai-tool-runner` / `ai-tools` registry。这是历史路径——每个功能上线时各自写一套。

后果：

- 跨功能串联（先脱敏 → 再合同审查 → 再生成时间线）当前必须切面板、手动喂结果。
- LLM 调用的循环韧性（DOOM_LOOP / Semaphore / 软上限 / refId）只服务通用聊天，四大功能享受不到。
- 维护成本：每加一个 provider、每修一个隐性 bug，要在四个独立链路里各确认一遍。

Phase 3 S2 已经把脱敏整合（`run_document_desensitization` + `general_chat` toolset + 系统提示路由 + UI 卡片）。形态被生产环境验证可行。P4 把另外三个也整合。

### 12.2 整合范式

每个功能按统一三步整合（脱敏范本）：

1. **抽 `lib/{feature}-task.ts`**：业务函数从组件层抽出，组件只剩 UI 状态机和触发。参考 Phase 3 S2 的 `document-desensitization-task.ts`。
2. **注册 `ai-tools/run-{feature}.ts`**：标 `toolsets: ["general_chat", "document_task"]`，按需声明 permissions（合同审查只读 → `["read_case"]`；时间线写文件 → `["write_new_draft"]`）。
3. **UI 卡片以 message part 渲染**：脱敏复用了现有 `file` part / `patch` part；但合同审查（risk list）、时间线（event series）、证据匹配（match table）的结果是结构化数据，需要扩展 part 体系。

### 12.3 message parts 体系扩展（Phase 4 唯一基建增量）

Phase 2 把 message parts 压到 5 类（`text` / `tool` / `patch` / `file` / `task_progress`）是为了不过度设计。P4 三个新功能都需要结构化展示，统一扩展第 6 类：

```ts
| { type: "analysis_result"; resultId: string; analysisType: "contract_review" | "timeline_extraction" | "evidence_match"; summary: string }
```

详细数据存新建的 `analysis-result-store`，UI 按 `analysisType` 路由到对应 card 组件（`contract-review-result-card` / `timeline-events-card` / `evidence-match-card`）。

这样 part 体系只 +1 类，三个功能共用，未来再加新业务功能（"判决检索 / 引证检查"等）只要扩 `analysisType` 枚举值，不必再动 part 体系本身。

### 12.4 价值预期

| 维度 | 预期 |
| --- | --- |
| 用户 · 跨功能串联场景 | **质变**——一段对话完成"脱敏 → 审查 → 修改建议"，原本要切 3 面板 |
| 用户 · 单功能场景 | **持平**（旧面板保留作为快捷入口）或小幅下降（多了模型意图识别一步） |
| 维护 · LLM 调用底层 | **统一**——provider 升级、隐性 bug 修一处全功能受益 |
| 维护 · 循环韧性 | **共享**——DOOM_LOOP / Semaphore / 软上限 / refId 自动应用到四大功能 |
| 维护 · 加新功能成本 | **骤降**——一个工具文件 + toolset 标签，复用全部基建 |

成本：约 9-11 天（合同审查 3-4 + 时间线 3-4 + 证据匹配 3）+ 部分 part 基建增量（1-2 天）。

### 12.5 增量优先级

不一次性整合三个功能。按律师工作流真实价值排序：

- **4-A 合同审查（高优先级）**：与脱敏的串联是律师工作流最常见组合（先脱敏笔录 → 再审查关联合同 → 起草修改建议）。**先落地这一个**。
- **4-B 时间线提取（中优先级）**：跨案件材料综合，与证据匹配强关联。等 4-A 跑通有真实使用数据再决定。
- **4-C 证据匹配（中优先级）**：与时间线绑定较紧，建议与 4-B 一起做或不做。

### 12.6 非目标

- **旧业务面板不强制废弃**：作为快捷入口保留——专用 UI 在"我就是要审查这份合同"的单功能场景仍然最快。整合是为跨功能串联场景服务。
- **不重新设计 LLM 调用底层**：`llm-client.ts` / `llm-providers.ts` / `llm.rs` 不变。整合只动业务层和 UI 层。
- **不为整合一次性开发新基建**：`message parts +1 类` 与 `analysis-result-store` 是这次唯一的基建增量。
- **不动 Phase 1-3 已稳定的能力**：循环韧性 / permission / patch record / refId 全部保留原状。

### 12.7 风险

- **意图误判**：用户说"看一下这份合同"，模型该不该调 `run_contract_review`？工具描述里要明确"仅在用户明确要求审查/分析合同风险时调用"，并在系统提示里给反例（"看一下" / "概览" / "讲讲" 等模糊用语应该直接回答而非调工具）。
- **轮次撞顶**：合同审查工具如果设计成"分段审查"会快速撞 5 轮软上限。建议设计成单次重工具（一次返回全部 risk list），保持工具调用 1 轮内完成。
- **part 体系扩展破坏旧消息**：Phase 2 已经定 LegacyChatMessage 兜底无 parts 字段的旧消息。P4 扩展 part 类型时旧消息无 `analysis_result` part 不报错（自然没有就没有），但 UI 渲染需要确认对未知 `analysisType` 的兼容（未来加新枚举值时旧版本应用看到老消息不挂）。

落地路径：本报告末尾的 P4 排序就是 4-A → 4-B → 4-C，每个 Phase 自己一份开发文档。Phase 4-A 文档：`docs/development/llm-phase4a-contract-review-integration.md`。
