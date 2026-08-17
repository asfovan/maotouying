# LLM Kernel 体检报告与 pi 重构可行性评估

> 本文是 `docs/` 下的辅助笔记,**不是权威规则**。规则以 `AGENTS.md` 为准。
>
> - 评审日期:2026-08-13
> - 评审对象:`app/` 当前 main 分支(`e5b1d66`)的 LLM 内核
> - 对照参考:[earendil-works/pi](https://github.com/earendil-works/pi) HEAD `581d75a`(2026-08-13),npm `@earendil-works/pi-ai@0.84.1` / `@earendil-works/pi-agent-core@0.84.1`,MIT
> - 参考仓库已浅克隆至 `source/pi`(该目录被 `.gitignore` 忽略,不入库)
> - 修订:2026-08-13 二次复核。补充 BUG-1 的 Rust 侧同源问题、修正 P0-1 中关于 `STREAM_INTERRUPTED_PATTERN` 的过时描述,新增第 7 章(传输与解析层 19 项发现,全部经读码核实),动手顺序与复核清单同步更新
> - 2026-08-17 起猫头鹰已退役 VIP / 会员租约；本文涉及会员门禁、租约校验的历史结论已失效，当前边界以 `AGENTS.md` 的登录断言和工作流目录授权为准

## 0. 结论摘要

**不建议用 pi 重写现有 LLM kernel。** 现有骨架(增量摘要压缩、会员门禁、上游错误脱敏、Rust 传输层)设计是合格的,问题集中在五类可定点修复的地方:

1. 一个**已复现的数据损坏 bug**:按字节切片切碎汉字并在每个边界丢失一个字(JS 与 Rust 两侧同源存在)
2. 三个导致"任务跑到一半整个失败"的结构问题:零重试、循环中途不重压缩、两套预算口径不一致
3. 预算系统是**盲估**:从不读取真实 usage,且两套 token 估算系数互相矛盾
4. 多文件读取的三个约束互相打架
5. 传输与解析层存在一批静默吞事件、竞态与死锁隐患(二次复核新增,见第 7 章),其中并行工具调用丢失、finish 终态被吞、信号量死锁三条的严重度不低于原 P0

pi 值得借鉴的是**具体设计**(重试分类器、usage 锚点估算、按行截断),不是它的代码。详见各章「参考做法」与第 10 章存档评估。

---

## 1. 现有 kernel 结构盘点

| 层 | 文件 | 行数 | 职责 |
| --- | --- | --- | --- |
| 传输 | `src-tauri/src/commands/llm.rs` | 405 | reqwest 流式请求、超时/空闲超时、取消、分块事件 |
| 传输桥 | `src/commands/llm.ts` | 18 | `start_llm_stream` / `cancel_llm_stream` invoke |
| 流装配 | `src/lib/llm-client.ts` | 580 | 事件监听、SSE 行缓冲、增量合并、终态判定、Key 轮换 |
| Provider 适配 | `src/lib/llm-providers.ts` | 1327 | anthropic-messages / openai-responses / openai-chat 三种协议的 body 构造与流解析 |
| 模型目录 | `src/lib/zhenguo-models.ts` | 341 | provider / model 定义、能力位、推理档位 |
| Agent 循环 | `src/lib/ai-tool-runner.ts` | 503 | 多轮工具调用、doom loop、并发信号量、预算裁剪、续写 |
| 上下文预算 | `src/lib/llm-context-budget.ts` | 179 | token 估算、有效预算、超限断言 |
| 历史压缩 | `src/lib/chat-context-compaction.ts` | 400 | 增量摘要 + checkpoint + 确定性回退 |
| 工具结果预算 | `src/lib/tool-result-budget.ts` | 134 | 单条/总量截断与占位符 |
| 门禁 | `src/lib/llm-access.ts` | 169 | 会员断言 |
| 错误 | `src/lib/llm-errors.ts` | 149 | 上游错误脱敏与友好文案 |
| 工具集 | `src/lib/ai-tools/*` | 4870 | 领域工具实现 |

调用面:`streamChat` 全仓 13 处实际调用点(连同 import 与定义共 23 处引用),分布在 6 个工作流 + 聊天主链路。

---

## 2. 确定的 BUG(已复现)

### BUG-1 · 按字节切片切碎汉字,每个边界丢失一个字(JS 与 Rust 两侧同源)

**证据**

- `src/lib/ai-tools/read-file.ts:27` — `READ_FILE_DEFAULT_LIMIT = 8192`(字节)
- `src/lib/ai-tools/shared/common.ts:25-33` — `sliceTextByBytes` 直接对 UTF-8 字节数组下刀,两端都可能落在多字节字符中间
- `src/lib/tool-result-budget.ts:21-32` — `sliceByBytes` 同样的问题
- `src-tauri/src/commands/fs.rs:2279-2328` — **Rust 侧 `read_text_file_range` 是同一个 bug**:按字节 `seek` 后 `String::from_utf8_lossy`(`:2325`)把半个字符替换成 `�`,`next_offset = offset + read` 让下一次续读同样从断字节起步;默认 limit 同为 8192(`fs.rs:33`)。txt / md / json / csv / log 等纯文本扩展名走的就是这条 Rust 路径(`read-file.ts:253-256`),**根本不经过 JS 切片**

**复现**

```bash
node -e '
const enc=new TextEncoder(), dec=new TextDecoder();
const s="中华人民共和国合同法".repeat(2000);
const b=enc.encode(s);
console.log("第一段结尾:", JSON.stringify(dec.decode(b.slice(0,8192)).slice(-6)));
console.log("第二段开头:", JSON.stringify(dec.decode(b.slice(8192,16384)).slice(0,6)));
'
```

实际输出:

```
第一段结尾: "和国合同法�"
第二段开头: "�华人民共和"      ← “中” 字整个消失
```

**影响**

`8192` 不是 3 的倍数,中文文档的**每一次续读边界都会踩中**。60KB 的合同分 8 次读,7 个字被替换成 `�` 并丢失。落在金额、日期、当事人姓名上就是事实错误,而且是静默的 —— 模型看不出这里少了一个字。docx/pdf 走 JS 切片,纯文本走 Rust 切片,两条路径都中招。

**参考做法**

pi 的截断工具明确保证 "Never returns partial lines"(`source/pi/packages/agent/src/harness/utils/truncate.ts:9`),按行切,行内不切。

**修复方向**

- **三处必须一起改**:`sliceTextByBytes`、`tool-result-budget.ts` 的 `sliceByBytes`、Rust `read_text_file_range`。只修 JS 两处的话,最常见的纯文本续读仍然每个边界丢一个字
- 切完后检测并回退到最近的完整字符边界(UTF-8 续字节 `0b10xxxxxx` 判定;Rust 侧可用 `str::floor_char_boundary` 思路),或直接改成按行切片 + 行号语义
- `offset` 语义如果改成行号,需要同步更新 `getToolSpec("read_file")` 的参数描述与 `summarizeToolArguments`(`tool-result-budget.ts:76-81`),以及 Rust 命令的参数契约

---

## 3. 导致"任务跑到一半整个失败"的结构问题

### P0-1 · 全链路零重试

**证据**

- `grep -n "retry" src/lib/llm-client.ts src/lib/ai-tool-runner.ts src/lib/llm-errors.ts` → **零命中**
- `p-retry` 已在依赖里,但只用于 `src/lib/account-profile-refresh.ts:17`
- `src/lib/llm-errors.ts:3-4` 的 `STREAM_INTERRUPTED_PATTERN` 名义上负责识别流中断,但它**全是英文正则**,而 Rust 层实际发出的是中文文案(`llm.rs:49-70`,如 `"UPSTREAM_FAILURE: LLM 流式响应传输中断，请重试。"`),**根本匹配不上**——既不能当分类器用,现在连改文案都改不到(另见第 7 章 N-19)

**影响**

第 12 轮遇到 529 overloaded / 流中断 → `ai-tool-runner.ts:234` `throw streamError` → 冒泡到 `use-chat-send.ts:1479` catch → 一个 toast。前 11 轮的 OCR、读文件、抽取全部作废,用户只能从头再来。

**参考做法**

`source/pi/packages/ai/src/utils/retry.ts`(228 行,零依赖)的 `retryAssistantCall`:指数退避 `baseDelayMs * 2^(attempt-1)`,abort 视为终态不重试,并附带一份踩坑攒出来的分类表:

- 可重试:`overloaded` / `rate.?limit` / `429` / `5xx` / `service.?unavailable` / `fetch failed` / `socket hang up` / `stream ended before message_stop` / `connection.?(refused|lost)` / `ENOTFOUND`
- **不**可重试:`insufficient_quota` / `billing` / `quota exceeded` / `out of budget`(账户额度问题,重试只会浪费时间)

**修复方向**

在 `streamChat` 外面包一层,注意四点约束:

1. 只重试"**尚未产出任何 token**"的流;已经流出部分内容的应走续写路径,否则会重复输出
2. 每次重试前必须重新执行 `assertLlmAccess()` —— `AGENTS.md` 规定不得为整段流程缓存会员许可。若重试实现为重新调用 `streamChat` 本身,其入口已含该断言(`llm-client.ts:576`),天然满足,但要在实现里写明这个依赖
3. `AbortSignal` 在退避 sleep 期间也要能中断
4. 分类器必须按**本项目 Rust 层的实际文案**写:以 `UPSTREAM_FAILURE:` 前缀和中文关键词为准,pi 的英文分类表只作参照

### P0-2 · 循环中途不会重新压缩,只会硬失败

**证据**

- `prepareChatContext` 只在 `src/lib/use-chat-send.ts:1194` 调用一次
- `runConversation` 最多跑 15 轮(`ai-tool-runner.ts:22`),每轮向 `conversationMessages` 追加 assistant + tool 消息
- `streamChat` 每次都重新执行 `assertChatRequestFitsContext`(`llm-client.ts:577`)
- 主循环**没有**捕获 `LlmContextBudgetExceededError`,只有两处续写路径检查了它(`ai-tool-runner.ts:289`、`:493`)

**影响**

累积超预算 → 抛错 → 整轮任务死亡。当前的 96KB 工具结果封顶其实是为了绕开这个问题打的补丁,代价是模型看不全材料(见 P0-3)。

**参考做法**

pi 在 loop 内部用 `shouldCompact(contextTokens, contextWindow, settings)` 判断并就地压缩(`source/pi/packages/agent/src/harness/compaction/compaction.ts:246`)。

### P0-3 · 两套工具结果预算口径不一致

| 场景 | 单条上限 | 总上限 | 位置 |
| --- | --- | --- | --- |
| 本轮循环内 | 12 KB | **96 KB** | `ai-tool-runner.ts:23`、`:386` |
| 下一轮从历史重建 | 12 KB | **32 KB** | `chat-store.ts:1006` |
| 落盘持久化 | 24 KB | — | `persist.ts:145` |

**影响**

同一批工具结果,本轮模型看到 96KB,下一轮从历史重建只剩 32KB,超出部分被换成 `<omitted_tool_result>` 占位符(`tool-result-budget.ts:122`)。这是"它刚读过的东西转头就不记得"的机制性来源。

而 96KB ≈ 3 万汉字 ≈ 3 万 token,对比上下文预算 184k token(`204800 × 0.9`)只用了 **1/6**,预算定得过死。

**修复方向**

删掉两个魔数,改成按当前模型的 `getEffectiveInputTokenBudget(config)` 动态分配;活动轮内与历史重建**必须共用同一个分配函数**,保证同一段历史在两条路径下产出一致的内容。

---

## 4. 预算系统是盲估

### P1-1 · 从不读取真实 usage

**证据**

- `src/lib/llm-providers.ts:65` 的 `StreamEvent` 联合类型里**没有** usage 事件
- 只有非流式 responses 解析碰过一次 usage(`:1176`),且只取 reasoning_tokens

整个 app 对"这次请求实际消耗多少 token"零知情。

**参考做法**

`source/pi/packages/agent/src/harness/compaction/compaction.ts:216` 的 `estimateContextTokens`:

> 以**最后一条 assistant 消息的真实 usage** 为锚点,只估算它之后新增的消息。

误差从"整段历史"缩小到"最后一轮尾巴"。

**修复方向**

在流解析里接住 usage:

- Anthropic:`message_delta` 事件的 `usage`
- OpenAI Chat Completions:请求体加 `stream_options: { include_usage: true }`,最后一个 chunk 带 usage
- OpenAI Responses:`response.completed` 事件的 `response.usage`

存进 `DisplayMessage`,压缩与预算判断改为锚点法。

### P1-2 · 两套 token 估算系数互相矛盾

| 模块 | 中文系数 | 使用方 |
| --- | --- | --- |
| `llm-context-budget.ts:92` | `nonAscii × 1.1` | 上下文断言、压缩触发、摘要分块 |
| `cjk-token-estimator.ts:31` | `CJK × 0.8` | 记忆面板、文档脱敏、`memory-context` |

同一份中文,两模块结果差 **37%**。而 DeepSeek / GLM / Kimi 这类中文优化 tokenizer 实际约 0.6–0.7 token/字,Claude 约 0.9–1.0。

**影响**

`1.1` 对国产模型高估约 60%:压缩过早触发(阈值 `0.75 × 184k`)、本来放得下的材料被判"上下文过长"直接拒绝。

**修复方向**

统一到一个估算模块,系数按 provider 分档;有真实 usage 锚点后,估算只用于锚点之后的增量,系数误差影响大幅下降。

### P1-3 · 每次发送都对全量历史做一次无用重算

`chat-context-compaction.ts:265` 为了算一个 `estimatedBefore` 指标,对**全量** `displayMessages` 跑了一次 `chatMessagesToLLM`,而该函数内部会完整执行一遍工具结果预算分配(`chat-store.ts:963-1044`)。长对话下这是每次发送的固定开销,且结果只用于展示。

---

## 5. 多文件读取为什么难受

三个约束互相打架:

| 约束 | 当前值 | pi 对照 |
| --- | --- | --- |
| 单次 `read_file` 默认返回 | 8 KB ≈ 2700 汉字 | 50 KB / 2000 行双限,先到先算 |
| 硬轮次上限 | 15 轮(第 5 轮起插"请批量调用"提示) | 无固定轮次,按 token 预算 |
| 累计工具结果 | 96 KB 封顶,超出变占位符 | 超阈值触发压缩 |

一份 20 页合同要 8–10 次调用才读完,读三份就把轮次和字节预算同时耗光,模型只能"读一半开始答"。

**修复方向**

- 默认 limit 提到 32–50KB,并改按行/按段落切(JS 与 Rust `read_text_file_range` 两侧同步改)
- 轮次上限改成按累计 token 预算而非固定 15 轮,或提到 25–30
- 若单次仍需截断,续读提示要给出**明确可执行的下一步参数**(现有 `formatSlicedText` 已经做到了,保留)

---

## 6. 循环策略上的可疑设计

| 编号 | 位置 | 问题 |
| --- | --- | --- |
| P2-1 | `ai-tool-runner.ts:327` | `failedToolCallSignatures` **一次失败永久拉黑**。某文件因 OCR 超时失败一次,整轮请求内不再执行。对瞬时失败过于武断,应改为"同签名最多重试 1 次" |
| P2-2 | `ai-tool-runner.ts:312-323` | doom loop 计数跨轮累计且包含同轮并行调用,阈值 3。模型合法重试同一页会被误杀 |
| P2-3 | `ai-tool-runner.ts:257-298`、`:466-491` | 输出截断续写**只做一次**,第二次截断直接标 `incomplete`。长文书起草容易踩 |
| P2-4 | `ai-tool-runner.ts:442` | 达到硬上限后的"最终回答"请求仍携带全部 tools,只是 `toolChoice: "none"`。按 `estimateToolDefinitionTokens` 口径,十几个工具轻松几千 token 白烧;部分模型在 `tool_choice=none` 时仍会尝试调用 |

---

## 7. 传输与解析层复核发现(2026-08-13 二次复核新增)

以下 19 项全部经直接读码核实,编号 N-1 ~ N-19。其中 N-1 / N-2 / N-10 的严重度不低于第 3 章的 P0。

### 7.1 流解析(`llm-providers.ts`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-1 | **严重** | `:768` | chat-completions 解析只取 `delta.tool_calls?.[0]`。GLM / MiniMax 等常把整批并行工具调用放进**同一个 chunk** 的数组里,第 2 个起全部静默丢失:不执行、不产生 tool 结果,模型看到的历史与它自己发出的调用不一致,随后重复发起又撞上 doom loop 拉黑(P2-2 连锁) |
| N-2 | **严重** | `:759-790` | 四个分支是 `return` 链(reasoning → tool_call → content → finish)。只要末段正文与 `finish_reason` 同 chunk 下发,finish 事件就被吞;`llm-client.ts:480` 把无 finishReason 判为失败 → 用户看着完整回答被整体作废并弹"LLM 连接在响应完成前结束" |
| N-3 | **严重** | `:363-481`、`:756` | Anthropic 的 switch **没有 `case "error"`**(落 `default` 丢弃),chat-completions 对 `{"error":...}` 帧因无 `choices` 直接 `return null`。上游过载/限流/余额的真实错误全部丢失,统一劣化成不可诊断的"连接提前结束"。仅 responses 协议处理了 error(`:1098`),证明是实现缺口而非设计 |
| N-4 | 中 | `:1269` | `parseStream: (line) => parseAnthropicLine(line, true)` 恒传 `thinkingEnabled=true`。`reasoningMode="disabled"` 时(body 无 `thinking` 字段)`message_start` 仍返回空 thinking 块,`llm-client.ts:470` 恒触发 `onThinkingBlocks`,关推理的 Anthropic 模型每条回复都挂一个空"思考"块并随历史持久化 |
| N-5 | 中 | `:198-204`、`:867-873`、`:282-284` | Anthropic / Responses 把**会话中段**的 system 消息(软硬上限提示、续写提示)抽走上提到顶层 system。续写路径(`ai-tool-runner.ts:251-256`)push 的是 `assistant(截断正文) + system(续写提示)`,上提后请求末条变成 assistant 预填;而非 disabled 模式恒发 `thinking:{type:"adaptive"}`,thinking 与预填并存会被 Anthropic 400(截断正文常以空白结尾还会触发 trailing-whitespace 校验)。**Anthropic 通道的截断续写大概率直接报错** |
| N-6 | 低 | `:1075-1093` | `response.completed` 一律返回 `{finish:"stop"}`,即使 output 全是 `function_call`。当前靠 `toolCalls.length` 判断所以没炸,但 `RunConversationResult.finishReason` 上报值是错的 |

### 7.2 流装配与取消(`llm-client.ts`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-7 | 中高 | `:532-565` + `llm.rs:266/335/338` | 取消与启动竞态:`cancel_llm_stream` 若先于 Rust 端 `insert_active_stream` 执行,`take_active_stream` 返回 None,**取消变 no-op**,请求继续跑满最长 15 分钟;前端 `settled` 已置真,后续事件全部忽略,用户看到"已停止"但 token 照扣。`await startLlmStream` 返回后也没有 `signal.aborted` 复检来补一次取消 |
| N-8 | 中 | `:419-445` | 非流式 `application/json` 分支从不回调 `onFinishReason`。上游因 `max_tokens` 截断时 `runConversation` 拿到 null → `?? "stop"`,续写永不触发,硬切的答案被当成完整 |
| N-9 | 中 | `:342-345`、`:462-466` | `handleParsedEvent` 一旦记下 `streamErrorMessage`,`finalizeSuccess` 直接报错返回。但正文 token 早已经 `onToken` 推给 UI —— 模型正常输出几千字后上游在收尾报一个错,已渲染内容整体作废改成红字 |

### 7.3 Agent 循环(`ai-tool-runner.ts`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-10 | **中高** | `:347-348` | `await semaphore.acquire()` 与 `onToolExecuting?.(...)` 都在 `try` **之外**,`release()` 只在 `finally` 里。`onToolExecuting` 是 UI 回调(会走 `updateMessageParts` / `setStreamingStatusText`),一旦抛错许可永不归还,同名工具后续 `acquire()` 永久挂起 → `Promise.all` 永不结算 → 整轮无超时死锁,只能手动取消 |
| N-11 | 低中 | `:182`、`:345` | 信号量按**工具名**分桶,每种 4 并发,整轮总并发无上限。一轮 10 种工具各 1 次就同时跑 10 个执行(含 OCR 这类重任务),`TOOL_CONCURRENCY_PER_NAME` 名字暗示的总上限并不存在 |

### 7.4 历史压缩(`chat-context-compaction.ts`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-12 | 中高 | `:219-229` + 调用点 `:291/:335/:372` | `trimTurnsToBudget` 第一段循环条件是 `retained.length > max(1, minimumTurns)`,而所有调用点传入的 `minimumTurns` 恰等于初始 `retained.length` —— **收敛到 `0.55 × 预算` 的目标比例是死代码**,只有"超 100% 硬预算才裁"生效。压缩完可以停在 99% 预算,下一条消息立刻再触发 0.75 阈值,**每发一条消息都重跑一次完整摘要 LLM 调用**(额外费用 + 数秒延迟) |
| N-13 | 中 | `:285-318` | 轮次 ≤ 4(`MIN_RECENT_TURNS`)时 `sourceTurns` 为空:不做任何摘要,却插入"已按完整对话轮次省略更早内容"的**假提示**;单轮会话 `while (retained.length > 1)` 恒假,一条都裁不掉。一个提问 + 十几轮大工具输出撑爆预算后,压缩层无所作为,`assertChatRequestFitsContext` 抛"请求上下文过长…请新建对话",**该会话彻底卡死且无自动补救** |
| N-14 | 低 | `:54` | `splitIntoTurns` 直接丢弃 `role === "system"` 的展示消息。未触发压缩走 `chatMessagesToLLM` 原样路径,一触发压缩就改走 `flattenTurns`,两条路径给模型的历史构成不一致 |

### 7.5 Rust 传输(`src-tauri/src/commands/llm.rs`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-15 | 低中 | `:266/:335/:338` | spawn 出的任务在结尾 `take_active_stream` 自注销(`:335`),父函数**之后**才 `insert_active_stream`(`:338`)。快速失败路径(如 `llm_http_client()?` 立即 Err)下自注销先跑,随后插入一个已结束的 JoinHandle 且无人移除,`ACTIVE_LLM_STREAMS` 永久残留。这也是 N-7 取消竞态的服务端一半。应先占位再 spawn |
| N-16 | 低 | `:283-297` | 非 2xx 分支 `read_response_body` 无大小上限,几 MB 的网关 HTML 错误页整体读进内存并拼进错误串经 IPC 发到前端(前端仅展示时截断 600 字);且该分支里读体失败会用 `?` 覆盖真实 HTTP 状态码,401 被上报成通用读取失败 |
| N-17 | 中 | `llm-client.ts:561` + 各调用方 | 聊天链路完全没有 idle timeout:全仓只有 `document-extract-pipeline.ts:349` 传了 `idleTimeoutMs`,`ai-tool-runner` / 压缩摘要的所有 `streamChat` 都没传 → Rust `wait_for_llm_io` 走无超时分支。上游连接不断但停推数据时,聊天静挂满 15 分钟总超时,无法区分"在思考"和"连接已死" |
| N-18 | 低 | `:212-248` | 流事件用 `window.emit` 广播(Tauri v2 的 `Emitter::emit` 发给所有窗口),而应用存在第二个 webview(`stripe_payment.rs:87` 支付窗口),同文件其他地方已在用 `emit_to("main", ...)`;且 `bytes: Vec<u8>` 序列化成 JSON 数字数组,单 chunk IPC 体积膨胀约 4–6 倍,前端还要 `Uint8Array.from` 重建(`llm-client.ts:374`) |

### 7.6 错误文案(`llm-errors.ts`)

| 编号 | 严重度 | 位置 | 问题 |
| --- | --- | --- | --- |
| N-19 | 中 | `llm-errors.ts:3-4` vs `llm.rs:49-70` | `STREAM_INTERRUPTED_PATTERN` 等正则全是英文,Rust 实际发出的是中文 `"UPSTREAM_FAILURE: …"` 文案,全部匹配不上 → `friendlyChatErrorMessage` 走 `return raw`;而聊天错误路径(`use-chat-send.ts:159-160`)直接拿 `error.message`,**没有**经过 `app-error.ts` 的 `CODE:` 前缀剥离 → 用户气泡里出现 `请求失败：UPSTREAM_FAILURE: LLM 流式响应传输中断，请重试。` 这样带内部错误码的文案 |

另:`llm-context-budget.ts` 与 `llm-access.ts` 二次复核未发现新问题;`llm-access` 的拒绝顺序、租约校验与 `ai-tool-runner.ts:358-361` 对会员错误的透传处理均正确。

---

## 8. UI 问题

| 编号 | 位置 | 问题 |
| --- | --- | --- |
| P3-1 | `components/chat/parts/tool-status-bar.tsx:41` | `status === "completed"` 直接 `return null`,工具完成后状态条消失。对话里看不到"读了哪几个文件、搜了什么词"。**律师复核 AI 依据需要这个信息**,建议保留一行可折叠完成态(工具名 + 参数摘要 + 耗时 + 结果大小) |
| P3-2 | `tool-status-bar.tsx:36` | 未知工具直接把英文函数名暴露给用户(`正在执行 run_xxx`) |
| P3-3 | `use-chat-send.ts:1285` | 并行工具(每工具名 4 并发,`ai-tool-runner.ts:20`)共用一行 `streamingStatusText`,互相覆盖,只能看见最后一个 |
| P3-4 | 见 N-19 | `UPSTREAM_FAILURE:` 等机器前缀漏进聊天气泡,与其他入口(走 `toAppError`)行为不一致 |

---

## 9. 建议动手顺序

全部在现有 kernel 内做,**只借 pi 的设计,不引入 pi 依赖**。二次复核后,原 P0 序列插入了三条低成本高收益的新发现。

### P0 · 约一天,风险最低收益最直接

1. 修字节切片:`sliceTextByBytes` + `compactToolResultForBudget` 的 `sliceByBytes` + **Rust `read_text_file_range`**,三处一起改(BUG-1)
2. `semaphore.acquire()` 后的 UI 回调移进 `try`,消除死锁(N-10,一行位置调整)
3. chat-completions 解析改为可组合判断:遍历整个 `delta.tool_calls` 数组、同 chunk 的 content 与 `finish_reason` 都要产出事件(N-1、N-2)
4. `streamChat` 外包一层重试(零 token 已产出 + 按 Rust 实际文案分类 + 重试即重入 `streamChat` 天然重新断言会员)(P0-1)

现有测试可兜底:`src/lib/__tests__/llm-client.test.ts`、`src/stores/__tests__/chat-store.test.ts`。

### P1 · 1–2 天,直接改善多文件读取与错误可诊断性

5. `read_file` 默认 limit 提到 32–50KB,改行语义(JS + Rust 同步)
6. 统一工具结果预算为按 `effectiveInputTokens` 动态计算,干掉 96KB / 32KB 魔数,活动轮与历史重建共用同一分配函数(P0-3)
7. 轮次上限改为按累计 token 预算(第 5 章)
8. 传输层收口:补 Anthropic / chat-completions 的流内 error 分支(N-3)、取消竞态改为先占位再 spawn + `startLlmStream` 返回后复检 `signal.aborted`(N-7、N-15)、聊天链路补 idle timeout(N-17)、错误文案正则对齐 Rust 中文文案并剥离 `UPSTREAM_FAILURE:` 前缀(N-19 / P3-4)

### P2 · 2–3 天,长对话

9. 流解析接住 usage,存进 `DisplayMessage`(P1-1)
10. 用锚点法重写 token 估算,统一 `1.1` / `0.8` 两个系数(P1-2)
11. `runConversation` 循环内就地压缩,替代直接抛错(P0-2);**顺手修** `trimTurnsToBudget` 的死代码与 ≤4 轮无摘要问题(N-12、N-13)
12. 处理第 6 章 P2-1 ~ P2-4,及 N-4(空 thinking 块)、N-5(system 上提破坏 Anthropic 续写)、N-8(JSON 分支 finishReason)、N-9(流末错误作废正文)

### P3 · UI 与低优先级

13. 工具完成态可折叠行、工具名中文化、并行工具多行状态(P3-1 ~ P3-3)
14. N-6、N-11、N-14、N-16、N-18 酌情处理

---

## 10. 附:pi 重构可行性评估(存档)

即便结论是不重构,这部分调研结论仍有参考价值,后续若重新考虑可直接复用。

### 10.1 pi 是什么

`earendil-works/pi`,MIT,88k stars,活跃度极高。monorepo 包含 `agent` / `ai` / `client` / `coding-agent` / `evals` / `protocol` / `server` / `session-backends` / `telemetry` / `tui` 十个包。与本项目相关的只有 `ai`(统一多 provider LLM API)和 `agent`(agent 运行时)。

### 10.2 技术上是可行的(已验证)

| 验证项 | 结论 | 证据 |
| --- | --- | --- |
| 能否在 Tauri WebView 跑 | 可以 | `packages/ai/src/api/anthropic-messages.ts:869-873`、`api/openai-completions.ts:673-676` 均带 `dangerouslyAllowBrowser: true` |
| 能否复用 Rust 传输 | 可以 | `packages/ai/src/types.ts:120-129` 支持注入 `fetch?: FetchFunction` |
| 是否有 node 依赖污染 | 无 | `node:` 导入只出现在 `cli.ts` / `api/bedrock-converse-stream.ts` / `api/openai-codex-responses.ts` / `auth/oauth/*`,核心链路干净 |
| provider 覆盖度 | 完全覆盖 | `providers/` 下有 `deepseek`、`zai`(GLM)、`minimax`、`moonshotai`、`kimi-coding`、`anthropic`、`openai` |
| 自建网关 | 可以 | `createProvider({ id, baseUrl, auth, models, api })`(`models.ts:762`) |

三种协议(`anthropic-messages` / `openai-responses` / `openai-completions`)与 `zhenguo-models.ts:10` 的 `TransportKind` 一一对应。

额外收益:prompt caching(`cache_control`,当前完全没用)、usage 与成本核算、`partial-json` 增量参数解析、thinking level 归一化、constrained sampling。

### 10.3 但风险显著

1. **0.x 破坏性变更极频繁** — `packages/ai/CHANGELOG.md` 中 0.84.0 / 0.82.0 / 0.81.0 / 0.80.x 各有 Breaking Changes 段(重命名接口、移除 `/base` 入口、API 模块整体搬家、移除 provider)。0.80 → 0.84 仅两个月
2. **依赖体积与供应链** — 直接依赖 `openai@6.26.0`、`@anthropic-ai/sdk@0.91.1`、`@google/genai`、`@mistralai/mistralai`、`@aws-sdk/client-bedrock-runtime`,unpacked 3.9MB / 734 文件。实际进 bundle 的只有 anthropic + openai 两个 SDK,但 `node_modules` 与供应链审计面显著变大
3. **原生 web search 缺口** — `grep web_search` 在整个 pi-ai 零命中。`llm-providers.ts:142` 注入的 `{type:"web_search"}` server tool 以及 Anthropic 返回的 `server_tool_use` / `web_search_tool_result` 内容块,pi-ai 的 Anthropic 适配器不认识(`api/anthropic-messages.ts:796` 的 `default:` 分支丢弃)。只能靠 `onPayload` 逆向注入
4. **重试层叠** — SDK 默认 `maxRetries: 2` 会叠在 Rust 传输之上,须显式置 0

### 10.4 为什么不换 Agent 循环

`ai-tool-runner.ts` 的 503 行中,通用循环部分不到 80 行,其余全是业务策略(doom loop、软硬轮次、失败签名去重、按工具名并发信号量、结果字节预算、length 自动续写)。pi 的 `agentLoop`(`packages/agent/src/agent-loop.ts:31`)没有这些,而它的价值主张(session jsonl 持久化、compaction、skills、bash/edit/read/write 工具)对律师工作台是负资产。

### 10.5 必须自留的部分

即便采用 pi-ai,以下必须保留:`content-tool-call-parser.ts`(356 行,正文内 tool call 兜底解析)、`llm-access.ts` 会员门禁、`llm-context-budget.ts`、`lib/long-document` 分块、Rust 传输与超时/取消、`ChatMessage` 持久化形状(pi 用块结构,我们是 OpenAI 风格且 `chat-store.ts:92` 已持久化 `thinkingBlocks`)。

---

## 11. 复核清单

阅读本文时如需自行验证,关键位置:

```
app/src/lib/ai-tools/shared/common.ts:25         # BUG-1 字节切片(JS)
app/src/lib/ai-tools/read-file.ts:27,253         # 8KB 默认 limit / 纯文本走 Rust 路径
app/src-tauri/src/commands/fs.rs:33,2279,2325    # BUG-1 Rust 侧同源(默认 8192 / from_utf8_lossy)
app/src/lib/tool-result-budget.ts:21             # 第二处字节切片
app/src/lib/ai-tool-runner.ts:22,23,234,327,347  # 轮次上限/96KB/无重试/永久拉黑/N-10 死锁点
app/src/stores/chat-store.ts:1006                # 32KB 历史重建预算
app/src/lib/llm-context-budget.ts:92             # ×1.1 系数
app/src/lib/cjk-token-estimator.ts:31            # ×0.8 系数
app/src/lib/llm-providers.ts:65,768,759,363,1269 # StreamEvent 缺 usage / N-1 / N-2 / N-3 / N-4
app/src/lib/llm-client.ts:419,462,532            # N-8 / N-9 / N-7
app/src/lib/chat-context-compaction.ts:219,285   # N-12 死代码 / N-13 假提示
app/src-tauri/src/commands/llm.rs:49,266,335,338 # N-19 文案 / N-7、N-15 竞态时序
app/src/lib/use-chat-send.ts:159,1194,1479       # N-19 前缀不剥离 / 压缩仅一次 / 统一错误出口
app/src/components/chat/parts/tool-status-bar.tsx:41  # 完成态消失

source/pi/packages/ai/src/utils/retry.ts:1-60,165      # 重试分类器与循环
source/pi/packages/agent/src/harness/utils/truncate.ts:1-13  # 按行截断
source/pi/packages/agent/src/harness/compaction/compaction.ts:216,246  # usage 锚点估算
```
