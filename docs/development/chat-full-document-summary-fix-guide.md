# 聊天全文总结失败收敛、状态语义与页窗可观测性修复指南

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收仍以 `AGENTS.md` 和用户当前指令为准。
>
> - 现场基线：2026-08-15，`gpt-5.6-luna · max`，809 页 / 344,059,572 bytes 扫描 PDF
> - 本文是 `ocr-large-pdf-and-coverage-fix-guide.md` 的聊天层补充，不重复实现其中已经完成的 PDF 窗口准备、checkpoint 原子写、单页补救预算、页边界诊断和完整性传播
> - 本专项不引入第三方依赖；它修复现有内部工具契约、状态机和 UI 投影，不属于需要新增外部能力的场景
> - 实施者开工前必须检查工作树并保留用户现有修改；本文编写时已有 `ai-tool-runner.ts`、`ocr-cache.ts` 及其测试的未提交改动
> - 复核补充（Claude，2026-08-14）：标注 `(补充)` 的小节为增量内容——第 2.5、2.6、4.3、10.1 节与 FIX-CHAT-FULL-0；第 8 节新增第 0 步，第 9 节新增第 7 条，第 7 节新增 3 行，第 10 与 12 节的顺序按复核调整。其余为 Codex 原文
> - 四条补充结论：现场基线被一条已修 bug 污染（清除缓存从未删过 checkpoint）；「重复调用」是 UI 摘要说谎导致的误诊，据此收紧去重会打断合法翻页；本方案定位的 best-effort 只解释了「为什么不补救」，没有解释「为什么第一次就失败」，后者必须先取证；**本方案全部护栏都挂在「用户明确要求全文总结」这一措辞触发的路径上，换个问法即全部失效（第 4.4 节）**
> - 第 4.4 节的定调：**不要试图用规则去管路由**。路由是判断题，交给模型裁量；覆盖率是事实题，由应用强制渲染。只要「实际读了多少」始终可见，路由判断出错就是一句话可纠正的小事，而不是静默事故。据此否决了「超过 N 页必须走全文」这类机械规则——`告诉我 76-80 页的内容` 就是它的反例

## 1. 结论摘要

本次故障不是“模型读得慢”，而是以下四层问题叠加：

1. `run_batch_analysis(scope="file")` 正确接管了全文请求，但分页命令固定使用 best-effort 模式；第 1～12 页 OCR 缺少稳定页边界后，任务以 `partial` 返回，未进入全文总结模型阶段。
2. 聊天 UI 把“工具函数正常返回”错误等同于“业务结果完整完成”：批量任务 `status=partial` 仍显示“案件材料批量分析已完成”，正文页窗 `complete=false` 仍显示“文件读取已完成”。
3. 模型在全文工具返回 partial 后，违反系统提示，降级为多轮 `read_file` 扫页；这些调用参数不同，因此普通的“相同参数重复调用”保护无法阻止。
4. `read_file` 的 UI 参数摘要只显示 `offset-limit`，隐藏 `start_page/end_page`，导致不同页窗全部看起来像同一个 `0-65536`。

最终修复目标：

- 全文任务继续统一走 `run_batch_analysis` 和现有长文执行器。
- 全文批处理的 PDF 页窗使用“要求完整”的受控恢复模式；普通聊天局部读取继续使用 best-effort。
- 工具执行状态与业务结果状态分离，`partial`、`cancelled` 不得显示为绿色“已完成”。
- 全文工具一旦返回需要人工处理或续跑的 partial，同一请求立即停止新增工具轮次，不得降级为 `read_file` 扫卷。
- UI 展示真实页范围、缺页数、覆盖情况和恢复动作；结果字节数只表示返回载荷大小，不表示正文覆盖率。

## 2. 现场证据与准确解释

### 2.1 批量任务并未完成

现场批量任务真实结果：

```text
status=partial
totalFiles=1
completedFiles=0
failedFiles=1
processedThisRun=0
canResume=true
```

任务 checkpoint 记录：

- PDF 共 809 页。
- 当前窗口为第 1～12 页。
- 第 1～10、12 页缺失，仅第 11 页形成稳定正文。
- OCR backend 为 `glm:glm-ocr`。
- `nextPage=1`，没有完成任何批量分析窗口，也没有最终综合结果。

因此，约 65 秒后出现的“案件材料批量分析已完成”只代表前端收到了一个未抛异常的 JSON 字符串，不代表全文任务完成。

### 2.2 后续读取不是相同参数死循环，但仍是错误降级

原始工具参数依次为：

```text
1-12
13-44, 45-76, 77-108, 109-140
730-749, 750-769, 770-789, 790-809
```

截至用户停止生成：

- 请求过第 1～140 页和第 730～809 页。
- 第 141～729 页尚未请求。
- 多数已请求页只返回“尚未提取正文”的 placeholder 和 OCR 诊断。
- PDF 分页 checkpoint 中只有 8 页正文缓存，其中第 89 页来自此前的单页问答。
- 第 790～809 页调用记录为 `aborted`，对应用户停止整次生成。

这些调用的 `start_page/end_page` 不同，现有按“工具名 + 完整参数”计算签名的 doom-loop 保护不会触发。不能通过降低重复阈值、按路径粗暴去重或降低全局工具轮次来解决本问题。

### 2.3 `0-65536` 的真实含义

`0-65536` 是正文结果的 UTF-8 字节切片参数：

```text
offset=0
limit=65536
```

它不是页码。当前 `summarizeToolArguments("read_file")` 忽略了 `start_page/end_page`，所以所有 PDF 页窗均显示相同摘要。返回的 `2.7 KB`、`21.1 KB` 还包含 placeholder、缺页列表和诊断信息，不能用来判断成功读取了多少正文。

### 2.4 聊天模型与 OCR 模型不是同一层

- `榛果API / gpt-5.6-luna · max`：聊天规划、工具选择与后续文本分析模型。
- `glm:glm-ocr`：本次 PDF 扫描页的正文识别 backend。

根本提取失败发生在 OCR 层；Luna 的错误在于收到 partial 后选择了不允许的降级路径。

### 2.5 现场基线可能被污染：「清除缓存」从未删除过 checkpoint(补充)

用户在这次现场复现前执行过「清除缓存」，但当时该操作**根本没有删除 `.zhenguo/pdf-processing/` 下的任何 checkpoint**。

成因：`ocr-cache.ts` 用 `fileExists()` 探测 checkpoint 根目录是否存在，而 `src/commands/fs.ts:307` 的 `fileExists` 按契约**对目录恒返回 false**：

```ts
export async function fileExists(path: string): Promise<boolean> {
  const entry = await findPathEntry(path)
  return Boolean(entry && !entry.is_dir)   // 目录 → false
}
```

于是 `listPdfProcessingCheckpointEntriesForDirectory` 恒返回空数组，checkpoint 从未被统计、也从未被清除；成功提示里的「OCR 断点 N 项」一直是 0。该 bug 已在工作树修复（改用 `pathExists`），并补了针对目录语义的回归测试。

对本专项的影响，实施者必须注意：

1. 现场那次 809 页运行**是在残留 checkpoint 之上跑的**，第 1～12 页的缺页状态可能来自更早的失败运行，不一定是本次 OCR 的真实表现。
2. 在确认根因和做现场验收前，必须先用**修复后的**清除缓存真正清空 `pdf-processing/`，否则测的是脏状态。
3. 清除只删 `.pdf.json` 文件，不删空目录；确认是否清空要看文件而非文件夹是否存在。

### 2.6 「重复调用」是 UI 摘要造成的误诊，不得据此收紧去重(补充)

第 2.2 节的结论值得单独强调，因为它已经导致过一次误判。

现场界面上连续出现多行完全相同的 `...pdf:0-65536`，据此很容易得出「模型在死循环重复同一调用」的结论并去收紧去重逻辑。**这是错的**：真实参数是 `1-12 / 13-44 / 45-76 / …` 一路递增，模型在正常翻页。

它们显示相同，是因为 `tool-result-budget.ts` 的 `summarizeToolArguments("read_file")` 只取 `path/offset/limit`，`start_page/end_page` 根本没进摘要：

```ts
case "read_file": {
  const offset = ...
  const limit = ...
  return `${path}:${offset}-${rangeEnd}`   // 页码丢失
}
```

结论：

- **FIX-CHAT-FULL-5 应当最先做**。它成本极低，却是本次误诊的直接来源；不修它，后续任何现场排查都在读一份会说谎的日志。
- 按路径或按 `offset/limit` 去重都会打断模型合法的翻页，已列入第 4.2 节禁止项。
- 另有一处独立的真实缺陷已在工作树修复：`ai-tool-runner.ts` 每轮开头对**所有**签名做减半衰减，导致「每轮重复一次同一调用」永远累加不到阈值 3，跨轮 doom-loop 保护实际失效。修复为「只衰减本轮未出现的签名」，并新增「整轮调用全部被拦则立即收尾」。该修复与本专项正交，实施者**不要回退，也不要重复实现**。

## 3. 目标状态机

> **前置条件(补充)**：本状态机从「已经正确进入全文路径」开始。**如何进入**这一步本身是未解决的问题，见第 4.4 节与 FIX-CHAT-FULL-8。本章所有护栏只在 `run_batch_analysis` 这条路径上生效；模型若一开始就选了 `read_file`，下面任何一条都不会触发。

```text
用户明确要求某个文件的全文总结
        |
        v
run_batch_analysis(scope=file)
        |
        +-- completed
        |      -> 生成最终全文总结
        |      -> UI：绿色“全文分析已完成”
        |
        +-- partial + action=resume
        |      -> 仅允许使用同一 taskId 续跑
        |      -> 禁止新建同文件任务、禁止 read_file 扫卷
        |
        +-- partial + action=preprocess_then_resume
        |      -> 保存 checkpoint
        |      -> 立即停止本轮工具循环
        |      -> UI：黄色“全文分析未完成”+ 缺页 + 恢复说明
        |
        +-- cancelled
        |      -> UI：中性“已取消，进度已保留”
        |
        +-- failed
               -> UI：红色失败 + 可核对错误
```

任何 `partial/cancelled/failed` 路径都不得产出或暗示“已完整阅读 809 页”。

## 4. 修复范围与硬约束

### 4.1 必须遵守

1. 继续复用 `commands/documents`、`document-text`、OCR checkpoint 和 `@/lib/long-document`，禁止新增平行 PDF/OCR 读取器。
2. 全文任务必须以完整性为终态条件；缺任一必需页时只能保留 partial checkpoint。
3. 普通单页或局部页窗问答仍可返回 partial，但必须明确标注，且不得被后续逻辑当作全文证据。
4. 工具的 transport/execution 状态与业务 outcome 必须分离，不能继续使用“是否抛异常”推断完整性。
5. 续跑必须绑定原 taskId、当前用户、当前文件和当前案件；不得静默恢复其他案件或其他文件的历史任务。
6. 新增持久化字段必须向后兼容旧聊天记录；旧消息缺字段时安全降级，不强制清空历史。
7. 诊断和 UI 元数据不得保存完整 OCR 正文、密钥或额外案件敏感内容。

### 4.2 禁止的快速修复

- 禁止只改提示词，继续依赖模型自觉停止。
- 禁止把 `status=partial` 改成顶层 `error` 来伪装修复；partial checkpoint 是有效、可恢复的业务状态。
- 禁止将不同页窗按“同一路径”一律判为重复调用，这会破坏合法的局部分页问答。
- 禁止降低 `HARD_TOOL_ROUND_LIMIT` 或 PDF 页窗并发数来掩盖错误控制流。
- 禁止取消 OCR 完整性检查、缺页检查或长文完整性检查。
- 禁止使用结果字节数、耗时或“工具已返回”推断正文覆盖率。
- 禁止在 `run_batch_analysis` partial 后使用 `read_file`、`list_directory` 或新建同文件 batch task 作为降级方案。

### 4.3 本方案尚未回答的问题：OCR 为什么第一次就失败(补充)

第 1 节把根因定位在「分页命令固定 best-effort，缺页后直接 partial」。这个判断对，但**只解释了「为什么不补救」，没有解释「为什么第 1～12 页里有 11 页一开始就没出正文」**。

best-effort 的含义是**遇到缺页放行**，不是**导致缺页**。如果底层失败是凭据、配额、并发或单页内容为空，那么切到 required 模式只会把「快速失败」变成「慢速失败」——每页多花 180 秒预算，最后仍然 partial，现场表现会更糟。

但「多页响应缺少稳定页边界」不能直接归入 required 无效。当前 Rust 实现会把缺失页转成**单页补救请求**；单页响应即使没有 `MAOTOUYING_PAGE_xxxx` 标记，只要正文非空也能按唯一页号归属。因此必须继续区分「多页边界稳定丢失、单页可用」和「连单页也稳定失败」。Claude 补充提出先取证的方向正确，但原先二分表把这两类稳定失败合并了，结论过宽。

因此 FIX-CHAT-FULL-1 开工前必须先完成 FIX-CHAT-FULL-0，用证据回答：这 11 页是**可以重试成功**的，还是**根本提取不出来**的。

三种结论对应不同修法：

| 结论 | 说明 | 对应修法 |
| --- | --- | --- |
| 瞬时失败(超时、限流、并发) | 重试即可成功 | required 模式的受控补救是对的，FIX-1 按原方案做 |
| 稳定的多页边界丢失，但单页响应有正文 | 同一多页批次会反复缺标记；单页无需边界标记即可归属 | required 的受控单页补救仍然有效，但必须评估请求数、费用与窗口预算 |
| 稳定的单页失败(凭据、永久上游错误、单页内容为空或不可解析) | 单页补救仍无正文 | required 模式无效甚至有害；应快速失败 + 明确告知用户先做 OCR 预处理，并优先保证 FIX-3/4 的状态语义正确 |

在拿到结论前，**不得**把 required 模式当成既定修法直接落地。

### 4.4 更根本的问题：路由依赖用户措辞，而模型缺少判断依据(补充)

本文档反复使用「用户明确要求某个文件的全文总结」「总结全文」作为触发条件。**这是治标。** 换一种同样是全文意图的问法就绕过了全部护栏：

```text
看一看所有内容
文档都写了些什么
这个卷宗讲了什么事
帮我过一遍这个案卷
```

已核实的实现事实：

1. **代码里没有任何关键词匹配。** 走 `read_file` 还是 `run_batch_analysis` 完全由模型判断，全仓搜不到对「总结/全文」的路由判定（`use-chat-send.ts:1041` 那条正则只服务于文档脱敏工作流，与此无关）。
2. **系统提示给的触发条件本身就是措辞式的**：`use-chat-send.ts:841 / 851 / 919` 三处的原话都是「用户**明确要求**完整总结、全文抽取或全面分析时」。模型必须先把用户的话归类成「明确要求全文」，而上面四种问法都不像。
3. **更关键：模型没有做这个判断的依据。** `mention-context.ts:55` 给单个引用文件注入的上下文只有

   ```text
   - `@xxx.pdf`（文件，<绝对路径>，扩展名 pdf）
   ```

   **没有页数、没有字节数**（目录分支反而给了子项大小）。也就是说模型面对 809 页 / 344 MB 的卷宗时，看到的和面对一页纸的收据完全一样。它无法按体量做机械判断，只能猜措辞。

**为什么这比原故障更危险**：原故障至少**看起来**是坏的——批量任务失败、页窗刷屏、用户会察觉。而路由走偏的失败是**静默**的：模型 `read_file` 读到前 20 页，给出一段流畅、自信、看起来完整的「文档都写了些什么」，用户没有任何线索知道另外 789 页从未被读过。对律师而言这是更严重的事故。

#### 4.4.1 不要用机械规则去管路由

一个自然的念头是把路由规则改成对文件体量的机械判断，例如「引用文件超过 N 页时，除非用户点名了具体页码或章节，任何需要跨页回答的问题都必须走 `run_batch_analysis`」。

**这条路不要走。** 反例立刻就有：

```text
告诉我 76-80 页的内容
```

这是跨页问题，按上述规则会对 809 页卷宗触发全文 OCR，为 5 页的问题付出全书的代价。而想修补它，就得再加「用户点名了具体页码时除外」——**这个例外本身又是一个需要语义判断的口子**。自然语言的边界穷举不完，每补一个例外都是把猜措辞的问题从一处挪到另一处。

正确的分解是：

| | 性质 | 归属 |
| --- | --- | --- |
| 走哪条读取路径 | 判断题，依赖对用户意图的理解 | **交给模型自由裁量** |
| 实际读到了多少 | 事实题，系统本来就知道 | **由系统强制兜底** |

关键推论：**只要覆盖率如实可见，路由判断错了就是廉价且可纠正的。** 用户看到「本次回答基于第 1–20 页 / 共 809 页」，说一句「读全部」即可，损失只是一轮对话。反过来，若覆盖率不可见，同一个错误就是静默事故。

所以修复的重点不是让模型少犯错，而是**让它的错误可见、可纠正**。

#### 4.4.2 两条措施

见 FIX-CHAT-FULL-8：

- **8a，把体量事实给模型（只提供信息，不加硬规则）**：mention 上下文补上 PDF 页数与文件字节数。目的不是据此强制路由，而是让模型在裁量时**有依据**——知道这是 809 页，它才可能主动说「通读需要较长时间，是先看开头还是整本通读？」。现在它连厚薄都不知道，只能盲猜。
- **8b，覆盖率由应用渲染，不靠模型自述（这一条是主机制）**：一轮结束时系统已知实际完整读到的范围。**由应用直接把覆盖率作为 UI 元素挂在回答上**，数据来自工具 outcome，模型无法遗漏或含糊。同时注入系统约束禁止做文档级断言，但那只是补充——**机制不能建立在「模型愿意如实说」之上**。

两条的分工：8a 提升裁量质量（软），8b 保证事实不丢（硬）。**8b 才是本节的治本措施**；8a 即使全部失效，只要 8b 在，失败也是可见可纠正的。

## 5. 总体设计

### 5.1 引入工具业务结果 sidecar，不改变 LLM 正文载荷

保留现有工具向 LLM 返回的 `string` 内容，新增仅供应用内部消费的结构化 outcome：

```ts
export type ToolOutcomeStatus =
  | "completed"
  | "partial"
  | "failed"
  | "cancelled"

export type ToolRecoveryAction =
  | "none"
  | "resume"
  | "preprocess_then_resume"

export type ToolFailureKind =
  | "ocr_incomplete"
  | "analysis_incomplete"
  | "budget_exhausted"
  | "cancelled"
  | "unknown"

export interface ToolOutcome {
  status: ToolOutcomeStatus
  recoveryAction: ToolRecoveryAction
  failureKind?: ToolFailureKind
  taskId?: string
  path?: string
  startPage?: number
  endPage?: number
  totalPages?: number
  completedPages?: number
  missingPages?: number[]
  completedFiles?: number
  failedFiles?: number
  pendingFiles?: number
  hint?: string
}

export interface ToolExecutionResponse {
  content: string
  outcome?: ToolOutcome
}
```

推荐以兼容方式落地：

1. `AiToolContext` 增加可选的 `setOutcome(outcome)` 或等价 sidecar 回调。
2. 新增 `executeToolCallDetailed`，内部执行现有工具并返回 `{ content, outcome }`。
3. 现有 `executeToolCall` 保持返回 `string`，供不需要 outcome 的调用方和存量测试继续使用。
4. `runConversation.executeToolCall` 暂时兼容 `string | ToolExecutionResponse`，内部统一规范化。
5. `onToolResult` 增加可选 outcome 参数；LLM 历史仍只注入 `content`，不把内部 UI sidecar 重复塞入上下文。

不得在 `use-chat-send.ts`、ToolStatusBar 和 runner 中分别用不同正则解析中文结果。若短期需要从现有返回值推导，必须集中在一个纯函数中，并把 `run_batch_analysis` JSON status、`read_file` 固定状态头视为正式契约，同时安排 sidecar 替换。

### 5.2 PDF 页窗显式区分 best-effort 与 required

当前 Rust `read_pdf_pages_as_markdown` 固定使用 `PAGE_RANGE_BEST_EFFORT=true`。应把完整性模式变成内部显式参数：

```ts
type PdfPageReadCompleteness = "best_effort" | "required"

interface ReadPdfPagesOptions {
  // existing fields...
  completeness?: PdfPageReadCompleteness
}
```

目标路由：

| 调用方 | completeness | 行为 |
| --- | --- | --- |
| 普通聊天 `read_file` | `best_effort` | 返回已有页并明确 partial，不执行无边界补救 |
| `run_batch_analysis` PDF 窗口 | `required` | 复用现有受控单页补救与预算；预算耗尽才返回 partial |
| 点击“提取正文” | `required` | 保持现有全文严格行为 |
| 预览 | `best_effort` | 不写完整缓存、不宣称完整 |

实现要求：

- 默认值保持 `best_effort`，避免改变普通聊天行为。
- `run_batch_analysis` 必须显式传 `required`，不能依赖默认值。
- required 模式继续使用现有单页 180 秒、窗口 300 秒预算和成功页先落 checkpoint 的实现。
- required 模式仍可能返回 `complete=false`；此时上层保存 task checkpoint，并进入失败收敛，不得继续模型分析。
- 前端传入的是内部枚举，不把该开关暴露给 LLM 工具参数。

### 5.3 用确定性 continuation policy 收敛全文失败

新增纯策略模块，例如：

```text
app/src/lib/ai-tool-continuation-policy.ts
```

输入：本轮工具调用、参数、outcome、当前请求内已完成工具状态。

输出：

```ts
type ToolContinuationDecision =
  | { action: "continue" }
  | {
      action: "finalize"
      reason: "full_document_partial" | "full_document_cancelled"
      finalInstruction: string
    }
```

规则：

1. `run_batch_analysis(scope=file)` 返回 `completed`：允许模型直接输出最终结果，不需要再读同一文件。
2. 返回 `partial + recoveryAction=resume`：只允许下一调用为相同 taskId 的 `run_batch_analysis(resume_task_id=...)`；同一请求最多自动续跑 1 次，仍未完成即 finalize，防止对同一失败窗口无限重试。
3. 返回 `partial + recoveryAction=preprocess_then_resume`：立即 finalize，本请求不再向模型暴露工具。
4. 返回 `cancelled`：立即 finalize，说明已取消且 checkpoint 已保留。
5. 同一请求已经调用过某文件的 `run_batch_analysis(scope=file)` 后，模型再次调用该文件的 `read_file` 时，执行层返回稳定错误码 `FULL_DOCUMENT_FALLBACK_FORBIDDEN`，并触发 finalize；不能只靠提示词。
6. completed/partial 的工具结果都先写入聊天记录和 checkpoint，再做 continuation 决策，确保 UI 和恢复信息不丢失。

finalize 时追加系统约束并以 `tools: undefined` 发起最终回答：

- 准确说明未完成的页范围或文件数。
- 说明 checkpoint 已保留及下一步动作。
- 禁止声称完成全文阅读。
- 禁止再次调用任何工具。

该策略应由 `use-chat-send` 注入 runner，runner 只负责执行决定，不把全文业务规则硬编码进通用 kernel。

### 5.4 UI 同时展示 execution status 与 semantic outcome

`MessagePart` 保留现有执行状态，并新增可选业务 outcome：

```ts
type ToolPart = {
  type: "tool"
  status: "pending" | "running" | "completed" | "error"
  outcome?: "completed" | "partial" | "failed" | "cancelled"
  // existing fields...
}
```

推荐映射：

| execution status | outcome | UI |
| --- | --- | --- |
| completed | completed | 绿色：`文件读取已完成` / `全文分析已完成` |
| completed | partial | 黄色：`文件页段读取不完整` / `全文分析未完成` |
| completed | cancelled | 中性：`已取消，进度已保留` |
| error | failed | 红色：`执行失败` |
| running | - | 现有 loading |

同时调整：

- `ChatProcessStatus` 增加 `warning`，使用黄色提示，不把 partial 当 error，也不显示绿色勾。
- `task_progress.status` 增加 `partial` 或等价终态；partial 进度条必须保留可见，不能像 `done` 一样直接隐藏。
- `run_batch_analysis` 显示 `完成 0/1 · 缺失 11 页 · 可恢复`。
- `read_file` 显示 `第 13-44/809 页 · 完整 0/32 页`，而不是只显示载荷字节范围。
- `resultBytes` 可继续显示，但文案和布局不得暗示它是覆盖率。
- `aborted` 显示为取消，不显示为普通“文件读取失败”。

### 5.5 页窗参数摘要必须包含真实范围

调整 `summarizeToolArguments("read_file")`：

```text
PDF 文件名 · 第 13-44 页 · 文本上限 64 KB
```

普通文本文件继续显示：

```text
文件名 · 字节 0-65536
```

规则：

1. 存在 `start_page/end_page` 时优先显示页范围。
2. 同时存在页范围和 offset/limit 时，offset/limit 作为次级元数据，不得替代页范围。
3. 显示文件名或案件相对路径，默认不铺满绝对路径。
4. 参数摘要顺序按请求顺序展示；并发完成顺序可由耗时决定，但页范围不能丢失。

### 5.6 partial 结果不得注册为“完整成功结果”

当前 `registerToolResultRef` 主要依据顶层 error 判断是否注册。修复后：

- `outcome=completed`：按现有规则注册。
- `outcome=partial`：默认不注册为可替代完整结果的 ref；若保留 ref，必须携带 completeness，并禁止全文任务把它当完整来源。
- `outcome=failed/cancelled`：不注册。

模型需要继续批量任务时应使用 `resume_task_id`，而不是通过 `read_by_ref` 取回一份不完整正文再自行拼接。

### 5.7 同文件续跑必须复用 taskId

`run_batch_analysis` 返回值和 outcome 应明确包含：

- `taskId`
- `status`
- `canResume`
- `recoveryAction`
- `missingPages` 或失败文件摘要
- 安全的 `hint`

同一会话中用户说“继续”“恢复全文总结”时：

1. 只在当前会话最近一次、同案件、同规范化文件路径的 partial task 中查找候选。
2. 找到唯一候选后使用 `resume_task_id`，不得新建 task。
3. 存在多个候选或文件指纹变化时不自动选择，向用户说明。
4. `preprocess_then_resume` 状态在 OCR 未新增成功页前不得自动连续重试同一窗口。
5. 可增加“完成正文提取后继续”按钮，但按钮只是恢复入口，不绕过登录、会员和工作流授权检查。

## 6. 分级修复项

### FIX-CHAT-FULL-0 [ ] P0：先查清 OCR 失败根因(补充，FIX-1 的前置)

**目的：** 回答第 4.3 节的问题——第 1～12 页里那 11 页是瞬时失败、稳定的多页边界丢失但单页可用，还是连单页也稳定失败。这不是写代码的项，是**取证**项，结论决定 FIX-1 的形态。

**已有只读证据（Codex，2026-08-16）：**

- 已找到两个独立 batch task 对第 1～12 页的真实调用；两次 `checkpointHitPages=[]`，均只解析第 11 页，检测标记均为 11、12，响应长度分别为 6816 / 6817 字符。
- 随后的聊天页窗在第 11 页已命中 checkpoint 后再次请求其余 11 页，只检测到第 12 页标记但没有第 12 页正文，结果 0/11。
- 多个其他页窗同样是 HTTP 成功、返回数千至数万字符，但绝大多数页没有稳定标记；没有看到凭据、401、429 或请求超时证据。
- 因此可以排除「偶发的一次多页请求失败」，当前最符合第 4.3 节第二行：**稳定的多页边界归属失败**。缺失页在多页模式下的重试成功率为 0%；但真实单页补救尚未取证，不能据此直接启用全文 required。

**前置动作：**

1. 用**已修复的**清除缓存清空该案件的 `pdf-processing/`（见第 2.5 节），确认目录下已无 `.pdf.json`。
2. 在干净状态下先对同一 PDF 单独触发一次第 1～12 页的读取；若仍是边界丢失，只选择 1 个缺失页做一次单页补救验证，不要直接启动 809 页全文付费 OCR。

**必须取到的证据：**

- 每一页失败的**具体错误**：区分 HTTP 状态、超时、内容为空、页边界解析失败。`documents.rs` 的 best-effort 分支（`:1191`、`:1279`）目前吞掉了 `Err`，取证期间需要把这些错误落到日志或诊断字段，不能只看到「missing」。
- 第 11 页与其余 11 页的差异：为什么只有它成功。是页面本身是文字层，还是 OCR 恰好返回了。
- 同一批页**重试**一次的结果：现有记录已经证明多页重试仍稳定失败；下一步真正缺少的是一个缺失页的单页补救结果。
- OCR backend 与凭据来源确认：`glm:glm-ocr` 属用户自带凭据，需确认配额与并发限制未被触发。

**验收：** 在进度表里写明结论属于第 4.3 节表格的哪一行，并分别附上多页重试成功率和单页补救成功率。结论为「稳定的单页失败」时，FIX-CHAT-FULL-1 必须重新设计后再实施。

### FIX-CHAT-FULL-1 [ ] P0：全文批处理页窗使用 required 模式（依赖 FIX-0 结论）

**涉及：**

- `app/src/commands/documents.ts`
- `app/src-tauri/src/commands/documents.rs`
- `app/src/lib/ai-tools/run-batch-analysis.ts`
- `app/src/lib/ai-tools/read-file.ts`

**验收：**

- `run_batch_analysis` 的 PDF 页窗会执行现有受控单页补救。
- `read_file` 仍保持 best-effort，不因局部问答触发长时间全页补救。
- strict 页窗预算结束后仍缺页时返回 partial，已成功页已在 checkpoint。

### FIX-CHAT-FULL-2 [ ] P0：引入并贯穿 ToolOutcome

**涉及：**

- `app/src/lib/ai-tools/context.ts`
- `app/src/lib/ai-tools/registry.ts`
- `app/src/lib/ai-tools/index.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/ai-tools/run-batch-analysis.ts`
- `app/src/lib/ai-tools/read-file.ts`
- `app/src/stores/chat-store.ts`
- `app/src/lib/persist.ts`

**验收：**

- runner、聊天记录和 UI 得到同一份结构化 outcome。
- LLM 工具结果正文保持现有 content，不因 sidecar 双倍膨胀。
- 旧聊天消息没有 outcome 时可正常加载。

### FIX-CHAT-FULL-3 [ ] P0：全文 partial 后确定性停止降级工具调用

**涉及：**

- 新增 `app/src/lib/ai-tool-continuation-policy.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/use-chat-send.ts`
- 对应定向测试

**验收：**

- 复现现场 batch partial 后，`executeToolCall` 不再收到任何同文件 `read_file`。
- 最终回答准确说明未完成、缺页和恢复方式。
- 不触发 hard-limit 文案，不误报 doom-loop。
- 普通“第 89 页说了什么”仍可调用一次 `read_file(start_page=89,end_page=89)`。

### FIX-CHAT-FULL-4 [ ] P0：partial/cancelled UI 语义修正

**涉及：**

- `app/src/lib/message-parts.ts`
- `app/src/lib/use-chat-send.ts`
- `app/src/components/chat/blocks/chat-process-line.tsx`
- `app/src/components/chat/parts/tool-status-bar.tsx`
- `app/src/components/chat/parts/task-progress-inline.tsx`
- `app/src/components/chat/parts/message-parts-renderer.tsx`

**验收：**

- `status=partial` 不显示绿色勾或“已完成”。
- `aborted` 显示“已取消”，不是红色文件读取失败。
- partial 任务进度和恢复说明在历史消息中仍可见。

### FIX-CHAT-FULL-5 [ ] P0：页码感知的工具参数摘要

**涉及：**

- `app/src/lib/tool-result-budget.ts`，或拆出专用 UI argument formatter
- `app/src/lib/__tests__/use-chat-send.test.ts`
- `app/src/components/chat/__tests__/tool-status-bar.test.tsx`

**验收：**

- 页窗 13～44 显示真实页码。
- 普通文本 offset/limit 行为不变。
- 绝对路径不会挤掉关键页码。

### FIX-CHAT-FULL-8 [ ] P0：路由与覆盖率不依赖用户措辞(补充)

见第 4.4 节。分两层，可分别验收。

**8a — 把体量事实给模型（软措施，只给信息）**

涉及：`app/src/lib/ai-tools/mention-context.ts`、`app/src/lib/use-chat-send.ts`（第 841/851/919 三处提示）

- mention 上下文为单个引用文件补上体量：文件字节数；PDF 补页数（复用 `getPdfPageCount`，注意它对超大 PDF 的耗时，必要时加超时与失败降级，取不到就明确写「页数未知」而不是省略）。
- 三处提示做**两点**调整，都不引入硬规则：
  1. 补充跨措辞的等价示例，说明「看一看所有内容」「文档都写了些什么」「过一遍这个案卷」与「总结全文」是同一类意图，不要求出现「全文/总结」字样。
  2. 明确赋予裁量权与澄清权：体量很大且意图不明确时，**允许也鼓励模型先说明代价并向用户确认**（「这份 809 页，通读耗时较长，是先看开头还是整本通读？」），而不是默默读一部分就作答。
- **禁止**：不得写成「超过 N 页必须走 `run_batch_analysis`」之类的机械规则，参见第 4.4.1 节的 `76-80 页` 反例。
- 验收：`buildMentionContext` 输出含页数或字节数（取不到时写「页数未知」）；提示含跨措辞示例与澄清授权。断言对象是构造出的消息文本，不依赖真实模型行为。

**8b — 覆盖率由应用渲染（硬措施，主机制）**

涉及：`app/src/lib/ai-tool-runner.ts`、`app/src/lib/use-chat-send.ts`、`app/src/lib/message-parts.ts`、聊天输出组件、FIX-CHAT-FULL-2 的 outcome

- 一轮结束时，由应用汇总本轮各文件的**工具实际提取/分析覆盖范围**，并作为 **UI 元素挂在回答上**渲染，例如：

  ```text
  本轮材料读取范围：(2023)川0105民初17156号-案卷.pdf 第 1-20 页 / 共 809 页
  ```

- **数据来自工具 outcome，由应用渲染，不是模型自述。** 模型可能遗漏、含糊或措辞粉饰，机制不能建立在它愿意如实说之上。注意 runner 仍可能按上下文预算截断工具正文，所以这里不得无条件写成「回答已看到/基于这些页」；能严格证明的是工具提取与分析覆盖。
- 附加（非主机制）：覆盖不全时注入系统约束，禁止文档级断言（「本文档主要内容是……」）。这是锦上添花，失效不影响上一条。
- 该机制**与走哪条工具路径、用户如何提问都无关**；`read_file` 路径同样适用。
- 完整覆盖时不显示覆盖率条，避免每条回答都挂噪音。
- **落地顺序**：完整实现依赖 FIX-2 的 outcome，但可先落一个最小版本——按第 5.1 节的要求，把「从现有返回值推导覆盖率」集中到**一个纯函数**里（`read_file` 的 `[正文提取状态：partial]` 头、batch 的 status JSON 都视为正式契约），FIX-2 落地后把该函数的数据源换成 outcome，消费方不动。
- 验收：模拟「只完整读到 809 页中的第 1–20 页」，断言回答上渲染出覆盖率且页数正确；完整覆盖时不渲染；模型输出文本被替换成任意内容时覆盖率仍在（证明不依赖模型自述）。

### FIX-CHAT-FULL-6 [ ] P1：partial task 的同会话恢复与防重复新建

**涉及：**

- `app/src/lib/use-chat-send.ts`
- `app/src/stores/chat-store.ts`
- `app/src/lib/ai-tools/run-batch-analysis.ts`
- 可选恢复操作组件

**验收：**

- 用户说“继续”时使用原 taskId。
- 文件指纹变化或候选不唯一时不自动恢复。
- 需要先补 OCR 时不会无变化地连续重试。

### FIX-CHAT-FULL-7 [ ] P1：历史消息 outcome 兼容与 partial ref 收紧

**涉及：**

- `app/src/lib/persist.ts`
- `app/src/lib/tool-result-refs.ts`
- `app/src/lib/use-chat-send.ts`

**验收：**

- 新 partial 结果不会注册成完整成功 ref。
- 现场旧会话重新打开后，能从已保存的 batch JSON `status=partial` 恢复黄色未完成状态；无法安全推导时保持中性，不误标绿色完成。

## 7. 测试矩阵

测试必须使用脱敏合成数据和 mock，不把现场 PDF、OCR 正文或案件信息复制进仓库。

| 场景 | 关键断言 |
| --- | --- |
| 全文 batch 第 1～12 页完整 | outcome=completed；允许总结；UI 绿色完成 |
| 全文 batch 缺 1 页，严格补救成功 | 成功页先落 checkpoint；窗口最终 complete；进入长文分析 |
| 全文 batch 补救预算耗尽 | outcome=partial；taskId/missing/hint 存在；不调用总结模型 |
| batch 返回 `status=partial, completedFiles=0, failedFiles=1` | UI 黄色未完成；不得显示“案件材料批量分析已完成” |
| batch partial 后模型请求 `read_file` 同文件 | 被 continuation policy 阻止；不实际执行 OCR |
| batch partial 后模型请求新建同文件 batch | 阻止新建；要求原 taskId 或结束 |
| batch partial 可直接 resume | 只允许同 taskId 续跑；同一请求最多自动续跑 1 次 |
| batch partial 需要预处理 | 立即 finalize；不自动重复失败窗口 |
| 普通第 89 页问答 | `read_file(89,89)` 正常；不受全文 guard 影响 |
| 合法局部连续页问答 | 不按路径粗暴去重不同页窗 |
| `read_file` 返回 complete=false | outcome=partial；UI 黄色；不注册完整 ref |
| `read_file` 第 790～809 页被停止 | outcome=cancelled；显示“已取消” |
| 页窗参数摘要 | 显示“第 13-44/809 页”，不只显示 `0-65536` |
| 普通文本参数摘要 | 继续显示字节范围 |
| 四个并发页窗完成顺序不同 | 每一行仍保留自己的页范围 |
| 旧消息缺 outcome | 可加载；不崩溃；可安全推导 partial 时修正展示 |
| 清除缓存后 checkpoint 真被删除(补充) | `pdf-processing/` 下 `.pdf.json` 归零；断点计数不再恒为 0 |
| 引用 809 页 PDF 时的 mention 上下文(补充) | 含页数或字节数；取不到时明确写「页数未知」 |
| 提示文本(补充) | 含跨措辞示例与澄清授权；**不含**「超过 N 页必须走 batch」之类硬规则 |
| 只完整读到 20/809 页(补充) | 回答上渲染出覆盖率且页数正确 |
| 同上，但把模型输出替换成任意文本(补充) | 覆盖率仍在——证明不依赖模型自述 |
| 完整覆盖(补充) | 不渲染覆盖率条，避免噪音 |
| 「告诉我 76-80 页的内容」(补充) | 不触发全文 OCR；只读该页段；覆盖率如实显示 5 页 |
| 同一调用每轮重复一次(补充) | 跨轮 doom-loop 在第 3 次触发；整轮全被拦时立即收尾 |
| 不同页窗连续调用(补充) | 不触发 doom-loop；每行摘要保留各自页范围 |
| partial tool result ref | 不可作为完整结果被 `read_by_ref` 静默复用 |
| completed tool result ref | 现有注册和预算压缩行为不变 |
| OpenAI/Anthropic 等不同 provider | continuation policy 行为一致，不依赖模型厂商 |
| LLM 会员在新调用前失效 | 维持现有统一断言，不因 resume 绕过授权 |

建议新增或扩展测试文件：

- `app/src/lib/__tests__/run-batch-analysis.test.ts`
- `app/src/lib/__tests__/ai-tool-runner.test.ts`
- `app/src/lib/__tests__/use-chat-send.test.ts`
- 新增 `app/src/lib/__tests__/ai-tool-continuation-policy.test.ts`
- `app/src/lib/__tests__/ai-tools.test.ts`
- `app/src/lib/__tests__/persist.test.ts`
- `app/src/components/chat/__tests__/tool-status-bar.test.tsx`
- `app/src/components/chat/__tests__/chat-blocks.test.tsx`
- Rust `documents.rs` 的 best-effort/required 契约测试

## 8. 现场验收步骤

使用用户本机原文件，不复制到仓库。

**第 0 步（必做，补充）**：先用修复后的「清除缓存」清空该案件的 `pdf-processing/`，并确认目录下已无 `.pdf.json` 文件。现场首次复现是在残留 checkpoint 之上跑的（第 2.5 节），不清干净就无法判断改动是否真的生效。

1. 新开会话发送：

   ```text
   @(2023)川0105民初17156号-案卷.pdf
   第89页说了些啥
   ```

   预期：只出现“第 89 页”读取；结果完整时绿色完成。

2. 随后发送：

   ```text
   @(2023)川0105民初17156号-案卷.pdf
   总结一下全文
   ```

3. 若 strict OCR 成功：

   - 只看到一个可续跑的全文批处理任务。
   - 页窗口按 checkpoint 推进。
   - 不出现聊天模型自行发起的 `read_file` 扫卷。
   - 809 页全部完成后才生成最终全文总结。

4. 若 strict OCR 仍因页边界或预算失败：

   - UI 显示“全文分析未完成”，列出失败页段和可恢复 taskId。
   - 不显示绿色“案件材料批量分析已完成”。
   - 不再出现后续 `read_file`。
   - 最终文字只说明限制和恢复方式，不输出伪全文摘要。

5. 点击停止：

   - 当前调用显示“已取消，进度已保留”。
   - 已成功 OCR 页仍在 checkpoint。
   - 再次继续时复用同一 taskId。

6. 关闭并重新打开该会话：

   - partial/cancelled 状态仍正确。
   - 页范围仍可见。
   - 不因历史持久化退化为绿色完成。

## 9. 自动化验收

在 `app/` 下执行：

```bash
npm run typecheck
npm test
npm run bridge:windows:cargo:check
```

涉及 Rust 单元测试时按仓库约定使用 Windows cargo：

```text
C:\Users\Administrator\.cargo\bin\cargo.exe
```

并执行：

```bash
git diff --check
```

自动化验收必须证明：

1. 全文 batch 页窗走 required，普通 `read_file` 走 best-effort。
2. partial/cancelled outcome 从工具层贯穿到 runner、持久化和 UI。
3. batch partial 后没有任何同文件 `read_file` 被执行。
4. 页码摘要不再被字节摘要覆盖。
5. 旧聊天数据向后兼容。
6. 完整结果的既有工具 ref、上下文预算和 provider 行为没有回归。
7. 第 10.1 节列出的工作树既有改动没有被回退：doom-loop 只衰减本轮未出现的签名、整轮全被拦时收尾、上下文按单次请求测量并压缩后继续、checkpoint 根目录用 `pathExists` 探测。这些各自都有测试，全量测试通过即可覆盖。

## 10. 推荐实施顺序(已按复核调整)

1. **FIX-CHAT-FULL-5：先补齐真实页范围。** 成本最低，且它就是本次误诊的来源（第 2.6 节）。不先修它，后面每一步排查读到的日志都是错的。
2. **FIX-CHAT-FULL-8b（最小版本）：把覆盖率渲染出来。** 先用一个纯函数从现有返回值推导覆盖率并挂到回答上。这是全套修复里唯一与措辞、与工具路径都无关的护栏——**它一旦到位，路由判断出错就从静默事故降级为一句「读全部」即可纠正的小事**，后续所有项的风险随之下降。
3. **FIX-CHAT-FULL-8a：把文件体量给模型。** 低成本，提升模型裁量质量并让它有能力主动澄清。注意这是软措施，**不要退化成机械路由规则**（第 4.4.1 节）。
4. **FIX-CHAT-FULL-0：取证 OCR 失败根因。** 在干净 checkpoint 上重跑，判定瞬时失败还是稳定失败。结论决定下一步的形态。
5. FIX-CHAT-FULL-1：按 FIX-0 的结论让全文入口使用严格页窗恢复；若结论为稳定失败，先重新设计再动手。
6. FIX-CHAT-FULL-3：堵住 batch partial 后的 `read_file` 降级。
7. FIX-CHAT-FULL-4：修正用户可见状态，消除“失败但显示完成”。
8. FIX-CHAT-FULL-2：建立统一 outcome 契约，并把第 2 步那个推导函数的数据源切换到 outcome（消费方不动）。**放在这里而不是更早**：它跨工具层、内核、持久化和 UI，落地面最大；前面几项能先各自用现有契约交付可验证的价值，等根因清楚后再统一抽象，返工风险更小。若实施中发现 3/4 离开 outcome 无法干净落地，可把它提前，但需在进度表说明。
9. P0 全量测试通过后现场复测 809 页文件，**并至少用一种不含「全文/总结」字样的问法复测一次**。
10. FIX-CHAT-FULL-6/7：完成跨轮恢复、旧历史修正和 ref 收紧。

不要等 P1 全部完成后才复测；P0 的现场验收是继续实施的门槛。

### 10.1 工作树既有改动，不要回退(补充)

实施者接手时，工作树已有以下未提交改动，与本专项正交，**不要回退也不要重复实现**：

- `ai-tool-runner.ts`：doom-loop 衰减改为只作用于本轮未出现的签名；新增「整轮调用全部被拦则立即收尾」；上下文压力改为按单次请求测量并在拥挤时压缩后继续；`HARD_TOOL_ROUND_LIMIT` 为 120，定位是失控兜底而非工作限制。
- `ocr-cache.ts`：checkpoint 根目录探测改用 `pathExists`（第 2.5 节）。
- 聊天输出区的过程行/结果卡改版及相应测试。

若本专项需要修改上述文件，请在既有改动之上增量修改。

## 11. 完成定义

同时满足以下条件，本专项才可关闭：

- 任何只覆盖了部分内容的回答，都由应用渲染出真实覆盖范围；与用户如何提问、模型选了哪条工具路径都无关，也不依赖模型自述。
- 路由仍由模型裁量，不引入按体量或措辞的机械规则；裁量错误可由用户一句话纠正，不构成静默事故。
- 「告诉我 76-80 页的内容」这类局部问题不会因任何规则被升级为全文 OCR。
- 全文页窗会自动使用现有受控单页补救，不再因 best-effort 固定模式过早失败。
- partial/cancelled 永远不显示绿色“已完成”。
- batch partial 后，同一请求不会实际执行任何同文件 `read_file`。
- 用户能看到真实页范围、缺页数、覆盖进度和恢复动作。
- 续跑复用原 taskId，不因模型重新规划而从头新建任务。
- 任一必需页缺失时不保存、不输出、不宣称完整全文总结。
- 809 页现场文件的取消、重启和续跑路径经过人工验收。

## 12. 进度表（实施者填写）

按第 10 节的实施顺序排列。

| 项 | 状态 | 完成说明、测试与卡点 |
| --- | --- | --- |
| FIX-CHAT-FULL-5 | 已完成 | 页窗优先显示真实页码与文本上限；普通文本继续显示字节范围；页窗完整数按本次请求页数计算（如 0/32），不再误用全卷页数作分母 |
| FIX-CHAT-FULL-8b | 已完成 | 应用基于 outcome 渲染「本轮工具提取/分析范围」；PDF 显示页范围，普通大文本/非 PDF 文档显示字节范围；完整覆盖自动隐藏；正文载荷截断保持保守可见；partial 且缺页列表不可解析时按零已知覆盖处理，不猜测整窗成功 |
| FIX-CHAT-FULL-8a | 已完成 | mention 补文件大小、PDF 页数（5 秒失败降级）；三处提示补跨措辞示例和澄清权，无机械页数规则；同时消除 mention 内“涉及内容必须先 read_file”与全文 batch 路由的旧提示冲突 |
| FIX-CHAT-FULL-0 | 部分完成 | 现有三次真实多页证据表明稳定边界归属失败，多页缺失页重试成功率 0%；仍缺干净 checkpoint 下 1 个缺失页的真实单页补救，未擅自触发付费 OCR |
| FIX-CHAT-FULL-1 | 暂缓 | 依赖 FIX-0 的单页样本；尚未把 batch 切到 required，避免在未知成本下对 809 页触发大量单页请求 |
| FIX-CHAT-FULL-3 | 已完成 | 新增确定性 continuation policy；preprocess partial 立即收尾，resume 只允许原 taskId 一次；同文件 read_file/新任务不会执行 |
| FIX-CHAT-FULL-4 | 已完成 | partial 黄色、cancelled 中性并保留进度；工具状态与任务进度写入历史消息 |
| FIX-CHAT-FULL-2 | 已完成 | ToolOutcome sidecar 已贯穿工具、runner、聊天记录、持久化和 UI；LLM 正文载荷仍为原字符串 |
| FIX-CHAT-FULL-6 | 未开始 |  |
| FIX-CHAT-FULL-7 | 已完成 | 新产生的 partial/failed/cancelled 结果不再注册为完整工具 ref；outcome 与覆盖 UI 的异常历史数据会保守清洗。**旧会话回推已补齐**（Claude，2026-08-16）：`persist.ts` 的 `backfillLegacyToolOutcomes` 在加载时用既有 `toolCall.result` 经 `inferToolOutcome` 回推 outcome；结果被持久化预算截断时**不推导**（截断信封没有 `status`，硬推会把已完成任务误标成未完成），保持中性。两条测试覆盖正反两面 |

约定：代码只完成一部分、测试未跑或现场仍出现伪完成/降级扫卷时，不得把对应项标记完成。是否提交、合并、推送和发版一律等待用户当前指令。

## 13. 2026-08-16 实施复核与验证记录

本轮在 Claude 补充基础上完成代码复核。补充的总体方向成立，尤其是先修真实页窗可观测性、先取证 OCR 根因、路由交给模型而覆盖事实交给应用三点。实施时保留两项必要修正：

1. 覆盖信息只能表述为**工具实际提取/分析范围**，不能无条件写成「最终回答基于这些页」，因为 runner 可能按上下文预算压缩工具正文。
2. 稳定的多页页边界失败不能直接推出 required 无效；Rust 的真实单页补救无需多页标记即可归属正文，仍需一个干净 checkpoint 下的单页样本决定 FIX-CHAT-FULL-1。

最终代码审查额外收紧：

- partial 状态头存在但缺页列表为「未明确」或不可解析时，旧结果推导为零已知覆盖，避免把整段页窗误算成功。
- 普通大文本与非 PDF 文档的 `offset/limit` 字节覆盖进入同一应用 UI，避免只读前 64 KB 时静默作整份文件断言。
- 多个页窗合并时，任一工具正文载荷曾被截断，`payloadComplete=false` 保守保留，不被后续完整窗口覆盖。
- 持久化覆盖 sidecar 会过滤非法路径、越界页码、无效范围和不可用条目，旧历史缺字段仍可加载。
- 同一全文任务仅允许原 taskId 自动续跑一次；另起同文件任务和降级 `read_file` 均有 runner 回归测试。
- 文件 scope 与目录/case scope 的 partial 文案分开，目录批处理不再误显示为「全文分析未完成」。
- runner 压缩历史后会清空旧工具结果的消息索引，避免旧结果覆盖新 assistant 消息；doom-loop 提前收尾也不再误报达到 hard limit。

自动验证结果：

```text
npm run typecheck   通过
npm test            181 个测试文件、1177 项测试全部通过
npm run build       通过（仅有既存的动态导入与大 chunk 警告）
git diff --check    通过
```

本轮未修改 Rust，故未运行 Windows `cargo check`。也未清除现场 OCR checkpoint、未调用付费 OCR、未启动 809 页全文任务。当前尚不能关闭本专项：FIX-CHAT-FULL-0 的真实单页补救样本、FIX-CHAT-FULL-1、跨轮自动恢复以及 809 页人工验收仍待完成。

## 14. 2026-08-16 验收与补齐记录（Claude）

### 14.1 验收结论

对第 13 节的实施做了独立验收，**未采信自报数字，全部重跑**：

```text
npm run typecheck   通过
npm test            181 文件 / 1177 项全部通过（与自报一致）
git diff --check    干净
cargo check         不适用——src-tauri/ 零改动，已核实
```

逐条核对第 9 节：

- §9.4 页码摘要：通过。有页码时显示「文件名 · 第 13-44 页 · 文本上限 64 KB」，普通文本仍为字节范围。
- §9.7 既有改动未被回退：通过。六项全在（doom-loop 只衰减本轮未出现的签名、整轮全被拦时收尾、上下文按单次请求测量、压缩后继续、上限 120、`pathExists`）。
- 8a 未混入被禁止的机械规则：通过。已搜索「超过 N 页必须走 batch」类规则，无。
- 8b 覆盖率由应用渲染：通过。`document_coverage` 是独立 MessagePart，由专门组件从结构化数据渲染，与模型正文完全解耦。
- FIX-4 partial 语义：通过。`ChatProcessStatus` 新增 `warning`，file/directory scope 文案分离。
- §9.5 向后兼容：通过。
- **§9.1 未达成**：`completeness`/`required` 在代码中不存在，Rust `PAGE_RANGE_BEST_EFFORT` 仍固定 `true`。与 FIX-1「暂缓」自报一致。

### 14.2 本轮补齐

**守卫的反向测试**（验收中发现的缺口）：`ai-tool-continuation-policy.ts` 原有 4 条测试全是「该拦的拦住了」，没有一条验证「不该拦的没被拦」。守卫类组件只有单向覆盖，将来放宽条件不会有测试报警。已补三条：

- 无前置全文任务时，`read_file(89,89)` 正常执行，守卫完全透明。
- 全文任务 `completed` 后不产生限制，后续读取照常。
- **固化**一个设计后果：resumable partial 之后连**无关工具**（如另一目录的 `list_directory`）也会被拦，复合请求会丢掉后半截。这是第 5.3 节规则 2 的直接推论，实现忠实；固化为测试是为了将来收窄这个范围时是一次**可见的决定**，而不是无声漂移。

**FIX-CHAT-FULL-7 剩余项**：`persist.ts` 新增 `backfillLegacyToolOutcomes`，加载时用既有 `toolCall.result` 经 `inferToolOutcome` 回推旧会话的 outcome。

一个必须避开的陷阱：持久化上限 24 KB，超限结果会被包成 `{truncated:true, preview:...}` 信封。此时 `parsed.status` 读不到，`inferToolOutcome` 对 batch 会一律落到 `partial`——**把已完成的任务误标成未完成**，比不显示更糟。因此截断结果一律不推导，保持中性。正反两条测试覆盖。

复跑：`npm run typecheck` 通过，`npm test` **181 文件 / 1182 项**全部通过。

### 14.3 未完成项与原因

以下三项本轮**没有做**，原因不是遗漏：

| 项 | 未做原因 |
| --- | --- |
| FIX-CHAT-FULL-0 剩余取证 | 需要在干净 checkpoint 上对真实 809 页 PDF 触发**付费 OCR**，并观察单页补救成功率。这既产生实际费用，也需要在 Windows 侧运行应用，代理环境无法执行，且不应擅自代用户决定花钱 |
| FIX-CHAT-FULL-1 | 按第 4.3 节约定依赖 FIX-0 结论。现有证据（多页缺失重试成功率 0%）倾向「稳定失败」，若成立则 required 模式无效甚至有害——会把快速失败变成每页 180 秒的慢速失败。在拿到单页样本前实施属于赌博 |
| FIX-CHAT-FULL-6 | 跨轮自动恢复依赖「同文件 partial task 唯一候选」的判定，而该判定的正确性取决于 FIX-0/1 之后 partial 的真实产生条件。先做会基于一个可能被推翻的前提 |

**因此本专项仍不能关闭。** 当前状态的准确表述是：**原始故障从「静默降级、给出看似完整的答案」变成了「明确显示未完成、如实报告覆盖范围、不再降级扫卷」——失败从隐蔽变可见，但尚未变成成功。** 对 809 页扫描件说「总结全文」目前仍会失败。

下一步的唯一阻塞项是 FIX-0 的单页样本，需要用户决定是否授权在真实文件上跑一次付费 OCR。
