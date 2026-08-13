# LLM Kernel 修复指导(交 Codex 执行)

> 本文是 `docs/` 下的辅助笔记,**不是权威规则**。规则以 `AGENTS.md` 为准。
>
> - 依据:`docs/development/llm-kernel-review.md`(2026-08-13 二次复核版)。问题背景、证据与复现都在那边,本文只写**怎么修**。所有引用行号基于 main `e5b1d66`,若代码已漂移以语义定位为准
> - 执行者:Codex;验收者:Claude(验收方式见第 6 章,**开工前先读第 6 章,知道会被怎么验**)
> - 状态标记:每完成一项,把该项标题后的 `[ ]` 改成 `[x]`,并在第 5 章进度表登记

## 1. 硬约束(违反即验收不通过)

1. 所有模型调用仍必须统一进入 `@/lib/llm-client` 的 `streamChat`;重试层不得绕开它,也**不得为整段重试流程缓存会员许可**——每次重试重新走 `streamChat` 入口即天然重新执行 `assertLlmAccess()`(`llm-client.ts:576`),实现时不得把断言挪出或者短路
2. **不引入 pi 及其任何子包为依赖**,只借设计;也不新增其他第三方依赖(`p-retry` 已在依赖里,可用可不用)
3. Rust 侧改动的编译检查走 Windows 桥:`npm run bridge:windows:cargo:check`(在 `app/` 下执行);WSL 内不要跑 cargo build
4. 是否提交、建分支、推送,一律等用户指令;建议自然停顿点为每个阶段(P0/P1/P2/P3)完成时
5. 每个阶段完成的定义:该阶段全部验收标准通过 + `npm run typecheck` + `npm test` 全绿(在 `app/` 下执行);涉及 Rust 的加 `npm run bridge:windows:cargo:check`
6. 测试失败、只完成一部分、验收标准没跑过——**不得宣称完成**,如实记录卡点

## 2. P0(4 项,先做,互相独立可并行)

### FIX-1 [x] 修三处 UTF-8 字节切片(评审 BUG-1)

- **涉及**:`app/src/lib/ai-tools/shared/common.ts:20-34`(`sliceTextByBytes`)、`app/src/lib/tool-result-budget.ts:21-32`(`sliceByBytes`)、`app/src-tauri/src/commands/fs.rs:2279-2329`(`read_text_file_range`)
- **现状**:三处都按字节硬切,边界落在多字节字符中间时产生 `�` 并丢字;`nextOffset`/`next_offset` 停在断字节上,续读再丢一次
- **目标行为**:切片永不切碎字符。起点若落在续字节(`0b10xxxxxx`)上则**前移**到下一个字符首字节;终点若切碎字符则**回退**到最近的完整字符边界;`nextOffset` 必须等于调整后的实际终点,使连续续读拼接后与原文逐字节相等
- **实现要点**:
  - JS 两处:抽一个共用的边界对齐辅助(放 `common.ts` 并导出,`tool-result-budget.ts` 引用它;注意后者只切头部、offset 恒 0,只需终点回退),对 `Uint8Array` 判断 `(byte & 0xc0) === 0x80`
  - Rust:对 `buffer` 终点用「向前找首字节」回退(等价 `floor_char_boundary`,该 API 仍是 nightly,不要用,手写循环);offset 起点前移同理,前移量要计入 `next_offset` 的基准。合法 UTF-8 处理后可直接 `String::from_utf8`;真读到非法字节(文件本身损坏)保留 `from_utf8_lossy` 兜底
  - `sliceTextByBytes` 返回的 `totalBytes` 语义不变(全文总字节数)
- **禁止**:改 `offset` 参数语义(仍是字节偏移,行语义是 FIX-5 的事,两项别混在一个改动里)
- **测试**:
  - JS 新增 `app/src/lib/__tests__/byte-slice.test.ts`(或并入现有相关测试文件):用 `"中华人民共和国合同法".repeat(2000)`,从 0 开始按 `limit=8192` 连续切到尾,断言 ① 各段无 `�` ② 各段拼接 === 原文 ③ `nextOffset` 单调递增且最终等于 `totalBytes`;另加一条 offset 落在续字节中间的用例(如 offset=1)
  - Rust 在 `fs.rs` 尾部 `#[cfg(test)]` 模块加同构测试(写临时文件,连续 range 读,断言拼接相等、无 U+FFFD)
- **验收标准**:上述测试通过;`grep` 确认 `decoder.decode(bytes.slice(` 的裸切用法在这三处消失

### FIX-2 [x] 信号量回调移入 try(评审 N-10)

- **涉及**:`app/src/lib/ai-tool-runner.ts:347-348`
- **现状**:`await semaphore.acquire()` 之后、`try` 之前调用 `onToolExecuting?.(...)`,回调抛错则许可永不归还,同名工具后续调用永久挂起
- **目标行为**:`acquire()` 成功后,任何后续代码(包括 UI 回调)抛错都必须归还许可
- **实现要点**:把 `onToolExecuting?.(...)` 移到 `try` 块第一行即可,`release()` 保持在 `finally`。不要额外吞掉回调的异常语义(该抛的照抛,只是许可要还)
- **测试**:`app/src/lib/__tests__/ai-tool-runner.test.ts` 新增:`onToolExecuting` 第一次调用抛错时,① `runConversation` 以异常或错误结果**结算**(不无限挂起,用 `vi.waitFor`/超时保护) ② 同名工具的后续调用仍能执行(证明许可已归还)
- **验收标准**:测试通过;读 diff 确认 `acquire()` 与 `try` 之间没有任何可抛错语句

### FIX-3 [x] chat-completions 解析改多事件(评审 N-1 / N-2)

- **涉及**:`app/src/lib/llm-providers.ts:756-793`(`parseChatCompletionsLine`)、`app/src/lib/llm-client.ts`(`handleParsedEvent` 及两处调用方,约 `:342`、`:459`)
- **现状**:四个分支 `return` 互斥,一个 chunk 只产出一个事件:`delta.tool_calls` 只取 `[0]`,同 chunk 携带 content + `finish_reason`(或 reasoning + content)时后者被吞
- **目标行为**:一个 chunk 里 reasoning / 全部 tool_calls / content / finish_reason **同时存在时全部产出**,顺序:thinking → tool_call(按数组序)→ content → finish
- **实现要点**:
  - `ProviderConfig.parseStream` 签名放宽为 `(line: string) => StreamEvent | StreamEvent[] | null`;`llm-client.ts` 侧把 `handleParsedEvent` 的入参归一化成数组遍历(注意 `:459` 附近 flush 残行的那处调用也要适配)
  - anthropic / responses 两个解析器**不改行为**,类型上自然兼容单事件返回
  - `mapChatCompletionsFinishReason` 复用现有实现
- **禁止**:改 `StreamEvent` 各成员的形状(FIX-9 才加 usage 成员)
- **测试**:`app/src/lib/__tests__/llm-providers.test.ts`(无则新建)三个用例:① 单 chunk `delta.tool_calls` 含 2 个不同 index 的调用 → 产出 2 个 `tool_call` 事件,index/id/name 正确 ② 单 chunk `delta.content` + `finish_reason:"stop"` → 产出 content 与 finish 两个事件 ③ 单 chunk reasoning + content → 两个事件。再加一条 llm-client 集成用例:模拟流的最后一个 chunk 同带正文与 finish_reason,断言**不再**触发「LLM 连接在响应完成前结束」错误
- **验收标准**:测试通过;`grep -n "tool_calls?.\[0\]" app/src/lib/llm-providers.ts` 零命中

### FIX-4 [x] streamChat 重试层(评审 P0-1)

- **涉及**:新建 `app/src/lib/llm-retry.ts`;改 `app/src/lib/ai-tool-runner.ts`、`app/src/lib/chat-context-compaction.ts` 内所有 `streamChat` 调用点改经重试包装(其余调用点本阶段不动,后续按需接入)
- **现状**:全链路零重试,第 N 轮一次 529/流中断就作废整个任务
- **目标行为**:`streamChatWithRetry(config, messages, callbacks, options)`——仅当**本次尝试尚未产出任何 token**(无 content、无 tool_call delta、无 thinking)且错误可重试时,指数退避后重来,最多 3 次尝试(1 次原始 + 2 次重试)
- **实现要点**:
  - 包装层内给 callbacks 做代理,记录「是否已交付任何增量」;已交付则任何错误直接抛出(续写是既有路径的职责,不在本项范围)
  - 可重试分类**按本项目 Rust 实际文案与错误形态**写,不照抄 pi 英文表:`UPSTREAM_FAILURE:` 前缀、`^HTTP 5\d\d`、`429`、`overloaded`、`rate limit`;**不可重试**:`MEMBERSHIP_REQUIRED`、`INSUFFICIENT_BALANCE`、`^HTTP 40[13]`、`LlmContextBudgetExceededError`、abort。分类函数导出,供测试直接断言
  - 退避 `500ms × 2^(n-1)`,sleep 用可被 `AbortSignal` 中断的实现(`signal.aborted` 时立即返回,不再重试)
  - 每次重试就是重新调用 `streamChat`,入口自带 `assertLlmAccess()`;若断言抛出会员错误,按不可重试处理直接冒泡(见硬约束 1)
- **禁止**:在包装层缓存任何会员/租约状态;给已产出内容的流做重试
- **测试**:新建 `app/src/lib/__tests__/llm-retry.test.ts`:① 首次抛 `UPSTREAM_FAILURE: …` 第二次成功 → 总共 2 次调用,最终成功 ② 抛 `MEMBERSHIP_REQUIRED: …` → 1 次调用即抛,不重试 ③ 首次已 onToken 后抛错 → 不重试直接抛 ④ 退避期间 abort → 立即结束,不再发起下一次 ⑤ 分类函数的正反向断言表
- **验收标准**:测试通过;`ai-tool-runner.ts` / `chat-context-compaction.ts` 中 `grep streamChat(` 的直呼调用已全部换成包装(或经统一出口)

## 3. P1(4 项,FIX-6 依赖 FIX-1 完成)

### FIX-5 [x] read_file 默认窗口 8KB→32KB(评审 §5)

- **涉及**:`app/src/lib/ai-tools/read-file.ts:27-28`、`app/src-tauri/src/commands/fs.rs:33`
- **目标行为**:JS `READ_FILE_DEFAULT_LIMIT` 与 Rust `TEXT_RANGE_DEFAULT_LIMIT` 同步改为 `32768`;`READ_FILE_MAX_LIMIT`/`TEXT_RANGE_HARD_LIMIT` 不动;续读提示(`formatSlicedText`)保留现状
- **实现要点**:确认 `getToolSpec("read_file")` 的参数描述里若写死了 8192 字样要同步改;`summarizeToolArguments`(`tool-result-budget.ts:76-81`)无硬编码不用动
- **说明**:评审建议的「行语义切片」**本轮不做**(牵连 offset 契约与工具描述,收益可由 32KB + FIX-1 边界修复覆盖大半);若后续要做,单独立项
- **测试**:现有 `ai-tools` 测试若断言了 8192,同步更新
- **验收标准**:两侧常量一致为 32768;typecheck、npm test、cargo check 过

### FIX-6 [x] 工具结果预算统一动态分配(评审 P0-3)

- **涉及**:`app/src/lib/tool-result-budget.ts`(新分配函数的家)、`app/src/lib/ai-tool-runner.ts:23,:380-395`(96KB 魔数与活动轮分配)、`app/src/stores/chat-store.ts:963-1044`(32KB 历史重建)、`app/src/lib/llm-context-budget.ts:56`(`getEffectiveInputTokenBudget`)
- **现状**:活动轮 96KB / 历史重建 32KB 两套魔数,同一批结果两条路径产出不一致,是「刚读的转头不记得」的机制来源
- **目标行为**:新纯函数(建议 `resolveToolResultBudget(effectiveInputTokens)`,返回 `{ perResultBytes, totalBytes }`)统一供两条路径调用;推荐口径:`totalBytes = effectiveInputTokens × 0.35 × 3`(按 ~3 字节/ token 折算,即约 35% 预算给工具结果,184k 预算下 ≈ 190KB),`perResultBytes = min(totalBytes / 4, 48KB)`;两个旧常量删除或仅作下限兜底
- **实现要点**:
  - 活动轮(`ai-tool-runner`)与历史重建(`chat-store.chatMessagesToLLM`)**必须调同一个函数**,输入同为当前 config 的 `getEffectiveInputTokenBudget`
  - `chatMessagesToLLM` 当前拿不到 config 的话,把预算数值作为参数传入,调用方(含 `chat-context-compaction.ts`、`use-chat-send.ts` 链路)统一计算后下传;不要在 store 里另起一套读取 config 的旁路
  - 持久化上限 `TOOL_RESULT_PERSIST_MAX_BYTES`(24KB)**不动**——落盘口径与 LLM 口径分离是有意的
- **测试**:`chat-store.test.ts` 与 `ai-tool-runner.test.ts`:同一批工具结果,活动轮分配与历史重建分配在相同预算输入下产出**逐字节一致**;预算传 0/极小值时退化行为不抛错
- **验收标准**:`grep -n "96 \* 1024\|32 \* 1024" app/src/lib/ai-tool-runner.ts app/src/lib/tool-result-budget.ts` 中作为 LLM 预算的魔数消失(24KB 持久化除外);一致性测试过

### FIX-7 [x] 轮次上限改按累计 token 预算(评审 §5)

- **涉及**:`app/src/lib/ai-tool-runner.ts:21-22`(`SOFT_TOOL_ROUND_LIMIT`/`HARD_TOOL_ROUND_LIMIT`及使用处)
- **目标行为**(推荐方案):保留一个高位安全轮次上限(30)防失控,真正的停止条件改为「累计请求 token 估算(用 `estimateChatRequestTokens` 现成函数)达到 `effectiveInputTokens × 0.8`」;软提示(现第 5 轮插入的「请批量调用」)改为在累计达 50% 时插入一次
- **实现要点**:两个导出常量有测试引用,同步更新;达到 token 停止条件后走现有的「最终回答」路径(`:442` 附近),行为与现在打到硬上限一致
- **降档方案**(若上述改动测试面过大):仅把 15→25、软提示 5→8,并在代码注释标注 TODO 指向本文档。**默认做推荐方案**,降档需在进度表里说明原因
- **测试**:`ai-tool-runner.test.ts`:构造大工具结果使累计预算先于轮次触顶 → 断言提前进入最终回答;小结果场景 30 轮上限仍兜底
- **验收标准**:测试过;`HARD_TOOL_ROUND_LIMIT` 不再是唯一停止条件

### FIX-8 [x] 传输层收口(评审 N-3 / N-7 / N-15 / N-17 / N-19)

- **涉及**:`app/src/lib/llm-providers.ts`、`app/src/lib/llm-client.ts`、`app/src-tauri/src/commands/llm.rs`、`app/src/lib/llm-errors.ts`、`app/src/lib/use-chat-send.ts:159-160`
- **四个子项**:
  1. **流内 error 分支(N-3)**:`parseAnthropicLine` 的 switch 加 `case "error"`(取 `parsed.error?.message`/`type`,产出 `{type:"error", message}`);`parseChatCompletionsLine` 在 `choices` 缺失时检查顶层 `parsed.error` 同样产出 error 事件。参照 responses 已有实现(`:1098-1108`)的消息提取方式
  2. **取消竞态(N-7/N-15)**:`llm.rs` 改为**先 `insert_active_stream` 占位、后 spawn**。占位与真实 JoinHandle 的衔接:先插入一个标记(如 `Option<JoinHandle>` 为 None 或改用取消令牌 `CancellationToken` 风格的 `Arc<AtomicBool>`+abort handle),spawn 后回填;`cancel_lm_stream` 对「已占位未回填」的条目也要能标记取消,任务启动后自查标记即退。任务结尾的自注销(`:335`)保留但要能容忍条目已被取消方取走。TS 侧 `llm-client.ts` 在 `await startLlmStream(...)` 返回后补一次 `if (options.signal?.aborted && !settled)` 复检,命中则主动 `cancelLlmStream` 并走 abort 清理
  3. **聊天 idle timeout(N-17)**:`llm-client.ts` 给 `idleTimeoutMs` 设默认值(新常量 `DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000`,`undefined` 时采用;显式传 `null` 保持关闭,保住 `document-extract-pipeline.ts:348-349` 现状语义)
  4. **错误文案对齐(N-19)**:`llm-errors.ts` 的 `STREAM_INTERRUPTED_PATTERN` 等正则补上 Rust 中文文案关键词(`UPSTREAM_FAILURE`、`流式响应传输中断`、`流式响应读取超时`、`无法连接到 LLM 服务`、`请求超时`,见 `llm.rs:49-70`);`friendlyChatErrorMessage` 输出前统一剥离 `UPSTREAM_FAILURE:` 前缀(可复用/参照 `app-error.ts` 的 `CODE:` 剥离逻辑),保证气泡里不出现机器前缀
- **测试**:① providers 测试:Anthropic error 帧、chat-completions `{"error":...}` 帧 → error 事件 ② llm-errors 测试:每条 Rust 文案 → 匹配为流中断类且输出无 `UPSTREAM_FAILURE:` 前缀 ③ Rust 侧 cargo check 过(竞态修复的时序难单测,验收以读码为主)
- **验收标准**:测试过;`llm.rs` 中 `insert_active_stream` 先于 `spawn`;`llm-client.ts` 有 startLlmStream 后的 aborted 复检;聊天链路默认 idle timeout 生效

## 4. P2 与 P3(概要指引,P0/P1 验收通过后再动工)

> 这一章各项动工前,若发现与 P0/P1 落地后的代码形态有出入,以代码为准、回到评审文档对应条目理解意图,不要照抄本节字面。

### FIX-9 [x] 接住真实 usage(评审 P1-1)

`StreamEvent` 加 `{ type: "usage"; inputTokens?: number; outputTokens?: number }`;Anthropic 取 `message_delta.usage` + `message_start` 的 `message.usage.input_tokens`;chat-completions 请求体加 `stream_options:{include_usage:true}`(**仅** openai-chat 协议,逐 provider 确认网关兼容,不兼容的跳过);responses 取 `response.completed` 的 `response.usage`。`llm-client` 透传新回调 `onUsage`,`use-chat-send` 存进 `DisplayMessage`(新可选字段,持久化向后兼容:旧记录无该字段不报错)。验收:三协议的解析测试 + 一条含 usage 的消息持久化往返测试。

### FIX-10 [x] 统一 token 估算 + 锚点法(评审 P1-2,依赖 FIX-9)

`cjk-token-estimator.ts` 并入 `llm-context-budget.ts` 的 `estimateTextTokens`(或反向,二选一,全仓只留一个实现);中文系数按 provider 分档:`anthropic/openai ≈ 1.0`,`deepseek/glm/kimi/minimax ≈ 0.75`(系数表放 `zhenguo-models.ts` 随模型目录维护)。压缩触发与预算断言改锚点法:有最近 assistant usage 时,`已知 usage + 估算(锚点之后的增量)`;无锚点回退全量估算。验收:估算模块唯一(grep 旧模块引用为零)、锚点/回退两条路径测试。

### FIX-11 [x] 循环内就地压缩 + 压缩死代码(评审 P0-2 / N-12 / N-13)

- `runConversation` 主循环捕获 `LlmContextBudgetExceededError`:捕获后调用压缩(把 `prepareChatContext` 的核心抽成可对 `conversationMessages` 复用的函数)重建本轮请求,**每轮最多压缩一次**,压缩后仍超限才抛
- `trimTurnsToBudget`(`chat-context-compaction.ts:219-229`):修死代码——第一段收敛循环的 `minimumTurns` 应传**允许裁到的最小保留数**(如 1),而不是当前保留数;裁剪目标 `0.55 × 预算` 真正生效
- ≤4 轮分支(`:285-318`):裁不动时不再插入「已省略更早内容」假提示;改为对**超大工具结果消息**单独降级(复用 FIX-6 的分配函数以更小预算重算),仍不行才抛预算错误
- 验收:压缩测试新增「压缩后停在 ≤0.6 预算」断言;单轮大工具输出场景不再直接死会话

### FIX-12 [x] 循环策略与解析杂项(评审 P2-1~4 / N-4 / N-5 / N-8 / N-9)

- P2-1:`failedToolCallSignatures` 改计数,同签名第 2 次失败才拉黑
- P2-2:doom loop 计数每轮开始时衰减(减半或清零),同轮并行重复仍计
- P2-3:续写次数 1→2(常量化)
- P2-4:最终回答请求不再携带 tools(`tools: undefined`,`toolChoice` 一并去掉)
- N-4:`buildAnthropicProvider` 的 `parseStream` 按 `reasoningMode !== "disabled"` 决定 `thinkingEnabled`(该值构造 provider 时可从 config 求出)
- N-5:Anthropic / Responses 的 body 构造中,**位于首条非 system 消息之后**的 system 消息不再上提,改为包装成 `user` 角色注入(如 `<system_instruction>…</system_instruction>` 包裹);首部 system 仍上提
- N-8:非流式 JSON 分支解析 `finish_reason`/`stop_reason` 并回调 `onFinishReason`
- N-9:`finalizeSuccess` 里已 `deliveredContent` 且有 `streamErrorMessage` 时:不作废正文,改走 `onFinishReason("stop")` + `onDone`,错误以非致命方式上报(新增可选回调 `onNonFatalError`,聊天侧渲染为消息尾部警示);未交付任何内容时维持现行为
- 验收:每条一个针对性测试;N-5 需附一条「续写请求在 Anthropic 协议下末条消息不是 assistant」的断言

### FIX-13 [x] UI(评审 P3-1~3)

- 完成态保留一行可折叠摘要(工具中文名 + `summarizeToolArguments` 摘要 + 结果字节数),默认折叠
- 未知工具名兜底文案不裸露函数名(「正在执行工具」+ 摘要)
- 并行工具状态:`streamingStatusText` 改为按 toolCallId 的 map 渲染多行(上限 4 行 + 「等 N 项」)
- 验收:组件测试 + 手测截图

### FIX-14 [x] 低优先杂项(评审 N-6 / N-11 / N-14 / N-16 / N-18)

- N-6:responses `response.completed` 时若 output 含 `function_call` → `finish: "tool_calls"`
- N-11:加全局并发上限常量(建议 6),与按名信号量叠加
- N-14:`splitIntoTurns` 保留 system 展示消息(并入相邻 turn)
- N-16:`read_response_body` 加 256KB 上限;读体失败不覆盖 HTTP 状态码(错误串带上 status)
- N-18:`emit_*` 改 `emit_to("main", …)`;`bytes` 改 base64 字符串传输(TS 侧同步解码,**注意 AGENTS.md 的 base64 图片禁令针对图片文件,此处是网络流字节,不冲突,但要在 PR 说明里写明**)——此条改动面大,可拆独立提交
- 验收:逐条 grep/测试抽查

## 5. 进度表(Codex 更新)

| 项 | 状态 | 完成说明 / 卡点 |
| --- | --- | --- |
| FIX-1 | 已完成 | JS/Rust UTF-8 起止边界对齐；新增连续续读与续字节 offset 测试 |
| FIX-2 | 已完成 | `onToolExecuting` 移入 `try`；回调失败后许可可归还并执行等待调用 |
| FIX-3 | 已完成 | chat-completions 支持单 chunk 多事件与全部并行 tool calls；客户端统一遍历 |
| FIX-4 | 已完成 | 新增零增量最多 3 次可中断重试；每次重入 `streamChat` 重新执行会员断言 |
| FIX-5 | 已完成 | JS/Rust 默认读取窗口及工具 schema 同步为 32768，硬上限不变 |
| FIX-6 | 已完成 | 新增动态预算与统一批量分配器；活动轮/历史重建显式使用相同有效 token 预算并通过逐字节一致测试 |
| FIX-7 | 已完成 | 30 轮安全兜底；累计请求估算达 50% 插一次提示、达 80% 转最终回答 |
| FIX-8 | 已完成 | 补协议 error 帧、Rust 先占位后 spawn、启动后取消复检、90 秒默认 idle timeout 与中文错误清理 |
| FIX-9 | 已完成 | 三协议解析 usage，客户端透传，工具轮/最终回答写入消息并通过持久化往返测试 |
| FIX-10 | 已完成 | 删除旧 CJK 估算模块；统一估算器按 provider 系数分档，最近 assistant usage 作为输入锚点 |
| FIX-11 | 已完成 | agent 每轮最多一次就地压缩；目标裁剪可降到 1 轮，≤4 轮先降级工具结果且不再插假提示 |
| FIX-12 | 已完成 | 失败允许一次重试、doom 衰减、两次续写、最终请求无 tools；补关闭推理/中段 system/JSON 终态/非致命尾错 |
| FIX-13 | 已完成 | 完成态保留默认折叠的中文工具摘要、参数摘要与结果字节数；未知工具不泄露函数名；实时状态按调用 ID 最多展示 4 行并汇总余项；截图见 `docs/development/screenshots/fix-13-tool-status.png` |
| FIX-14 | 已完成 | Responses 工具终态、全局并发 6、压缩保留 system 展示消息、Rust 256KB 错误体与主窗口 base64 网络字节 IPC 均已实现并测试 |

## 6. 验收方式(Claude 执行,Codex 开工前必读)

每阶段提验收时,验收方会做:

1. **全量命令**:`npm run typecheck`、`npm test`;涉及 Rust 的 `npm run bridge:windows:cargo:check`
2. **机检断言**(示例,逐项对应上文验收标准):
   - FIX-1:跑 UTF-8 连续切片 repro(JS 脚本 + Rust 测试),拼接逐字节相等
   - FIX-2:读 diff,`acquire()` 与 `try` 之间无语句;跑对应测试
   - FIX-3:`grep "tool_calls?.\[0\]"` 零命中;组合 chunk 测试过
   - FIX-4:`grep` 确认 runner/压缩内无裸 `streamChat(`;分类表测试过;无任何会员状态缓存
   - FIX-6:两路径一致性测试;魔数 grep
   - FIX-8:`llm.rs` 时序读码;文案正则测试;前缀不外漏
3. **抽读关键 diff**:每项至少抽 1 处实现要点核对(如 FIX-4 的退避可中断、FIX-11 的每轮最多压缩一次)
4. **回归红线**:`AGENTS.md` 的会员门禁与 `streamChat` 唯一入口不得被任何改动削弱;`document-extract-pipeline` 的 idle/total timeout 语义不变;`TOOL_RESULT_PERSIST_MAX_BYTES` 持久化口径不变

验收不通过的项会在进度表标注原因退回;通过后由用户决定提交与合并。

## 7. 验收记录

### 2026-08-13 · FIX-1 ~ FIX-14 全部验收通过(Claude)

- 全量命令(验收方独立重跑):`npm run typecheck` 通过;`npm test` 167 文件 / 1028 项全部通过;`npm run bridge:windows:cargo:check` 通过(exit 0)
- 机检断言逐项通过,要点:
  - FIX-1:`alignUtf8ByteRange` 起点前移 + 终点回退,`nextOffset` 对齐;Rust `fs.rs:2357-2376` 同构实现;JS/Rust 连续续读测试均断言拼接逐字节相等(`byte-slice.test.ts`、`read_text_file_range_preserves_utf8_across_continuations`)。注:`decoder.decode(bytes.slice(…))` 字样仍在,但入参已是对齐后的 `start/end`,语义合规
  - FIX-2:`onToolExecuting` 已在 `try` 内;双层信号量(按名 + 全局)finally 配对正确
  - FIX-3:`tool_calls?.[0]` 零命中;`parseStream` 签名放宽为 `StreamEvent | StreamEvent[] | null`,anthropic/responses 未改行为
  - FIX-4:`llm-retry.ts` 零增量判定、可中断退避、每次重入 `streamChat`(入口 `assertLlmAccess` 保留于 `llm-client.ts:632`);runner/压缩内无裸 `streamChat(` 调用;无会员状态缓存
  - FIX-5:JS/Rust/工具 schema 三处同步 32768,硬上限未动
  - FIX-6:96KB/32KB 魔数消失,`resolveToolResultBudget` 为唯一分配口径;`TOOL_RESULT_PERSIST_MAX_BYTES` 保持 24KB
  - FIX-7:采用推荐方案(30 轮兜底 + 累计估算 50% 软提示 / 80% 转最终回答)
  - FIX-8:两协议补 `case "error"`;Rust 先占位(`insert_active_stream` 带 `cancelled` 标记)后 spawn、`attach_active_stream_handle` 处理已取消分支;TS 侧 `startLlmStream` 返回后有 `aborted && !settled` 复检;`DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000` 且显式 `null` 语义保留;错误正则已含中文文案,`UPSTREAM_FAILURE:` 前缀在 `friendlyChatErrorMessage` 内剥离
  - FIX-9:三协议 usage 事件、`stream_options.include_usage`、`onUsage` 透传、persist 归一化
  - FIX-10:`cjk-token-estimator.ts` 已删除;`PROVIDER_CJK_TOKEN_RATIOS`(1.0 / 0.75)入模型目录;锚点法在 `llm-context-budget.ts:167-183`
  - FIX-11:循环内压缩带 `compressedThisRound` 每轮一次守卫;`trimTurnsToBudget` 各调用点 `minimumTurns=1`,0.55 目标真正生效;假提示文案已改为如实描述
  - FIX-12:失败计数 ≥2 才拉黑、doom loop 每轮减半衰减、续写 2 次、最终回答请求不带 tools;`thinkingEnabled` 按配置传;中段 system 以 `<system_instruction>` user 包装;JSON 分支回调 `onFinishReason`;已交付正文时错误走 `onNonFatalError` 不作废
  - FIX-13:完成态 `<details>` 折叠行(中文名 + 参数摘要 + 字节数)、未知工具不露函数名、并行状态 4 行 + 汇总;截图目视核对通过
  - FIX-14:responses `function_call` → `tool_calls` 终态、全局并发 6、压缩保留 system 展示消息、错误体 256KB 上限、`emit_to("main")` + 网络字节 base64(注释已说明与图片 base64 禁令无关)
- 回归红线全部守住:会员门禁与 `streamChat` 唯一入口未削弱;`document-extract-pipeline.ts` 零改动;持久化 24KB 口径不变
- 后续:改动均在工作区未提交,是否提交/合并等用户指令
