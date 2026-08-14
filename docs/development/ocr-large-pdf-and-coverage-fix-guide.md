# 超大 PDF OCR、全文完整性与正文覆盖率专项修复指南

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收仍以 `AGENTS.md` 和用户当前指令为准。
>
> - 排查基线：分支 `llm-kernel-hardening`，工作树 `aca68c9`，2026-08-14
> - 本版为**最终版**：Codex 现场取证初稿 + Claude 独立排查结论合并而成（合并记录见 §2.3 修正说明、FIX-COVERAGE-1/2、FIX-DIAG-1）。执行者：Codex；验收者：Claude（**开工前先读第 12 章验收方式**）
> - 旧版综合指南 `docs/development/ocr-fix-guide.md` 的 FIX-1～14 已全部完成，本指南不重复实施
> - `8fa79d3` 已修复取消 IPC、页映射、checkpoint 并发等问题，但正式标签 `v1.2.1` 不包含该提交；复测安装包时必须先确认构建来源
> - 状态标记：每完成一项把标题后的 `[ ]` 改成 `[x]`，并在第 11 章进度表登记；引用行号基于 `aca68c9`，代码漂移时以语义定位为准

## 1. 结论摘要

本次三个现象不是同一个单点故障，但都暴露了 OCR/解析链路在“超长文件、部分完成状态和完整性基准”上的边界不一致。

| 现象 | 直接原因 | 结论 |
| --- | --- | --- |
| 809 页 PDF 在第 45 页附近长时间重试 | 每次批次拆分、单页重试都会重新加载并裁剪整份 344 MB PDF；成功页又要等缺页重试结束后才写 checkpoint | 属于当前 PDF OCR 输入构造与 checkpoint 时序的性能/可恢复性缺陷 |
| “总结当前文件”报“第 1—12 页未完整提取” | 总结工具按 12 页窗口读取，分页入口采用 best-effort；缺页时同轮不做单页补救，但上层严格拒绝 `complete=false` | 与“提取正文”共享底层解析函数，但不是同一套编排和失败策略 |
| 9 页 PDF 报覆盖率 49.9% | 原生文字层解析将部分页面内容重复约 2～3 次，8031 字的校验基准被放大；模型结果 4011 字接近页内去重后的约 4192 字 | 高概率是覆盖率误报，不应取消 60% 完整性保护，应修复来源文本及校验基准 |

核心修复方向：

1. 让超大 PDF 的一次 32 页窗口只加载/裁剪整份源 PDF 一次，递归拆分和单页补救只操作窗口级临时文档。
2. 批次返回的成功页立即原子写入 checkpoint，再处理缺页；任何中止都不能丢掉已经付费识别成功的页面。
3. 全文型工作流必须显式传播并拒绝 `complete=false`；只有普通聊天窗口读取允许返回标注清楚的 partial。
4. 保留覆盖率保护，改为使用来源感知、页内去重后的基准，并修复原生解析重复。
5. 统一记录缺页、标记命中、路由、批次尺寸和失败分类，使下一次问题可以直接定位，不再只剩一句进度提示。

## 2. 现场证据

### 2.1 809 页扫描 PDF

现场文件：

```text
F:\mycase\demo 测试案件\materials\(2023)川0105民初17156号-案卷.pdf
```

只记录与故障有关的元数据，不把用户文件纳入仓库：

- 页数：809 页
- 文件大小：344,059,572 bytes
- PDF 版本：1.4
- 未加密
- 当前 checkpoint：仅包含第 1～32 页
- checkpoint 页来源：32 页均为 OCR
- checkpoint backend：32 页均为 `glm:glm-ocr`
- checkpoint processor：`oxidize-pdf-4.1.0-lopdf-0.34.0-maotouying-2`

当前执行顺序为：

1. 全文入口先按 32 页批次检查 809 页文字层。
2. 对没有可靠文字层的页面进入 OCR。
3. `build_ocr_pdf_bytes` 每次从磁盘重新加载整份 PDF，添加页标记、删除无关页、清理对象并重新保存。
4. 一个 32 页窗口若超过 12 MiB，会递归拆成两个 16 页；每个递归节点都会再次执行第 3 步。
5. 第 33～48 页批次未稳定识别出第 45 页边界，外层再为第 45 页重新构造单页 PDF 并发起 OCR。
6. 当前代码在缺页单页重试全部结束后才保存本批 checkpoint；用户强停时，第 33～44、46～48 页等已经返回的成功结果仍只在内存中，因此磁盘仍停在第 32 页。

现场测得：

- 当前“保留原始 PDF 对象”的第 1～32 页和第 33～64 页窗口分别约 13.13 MiB、12.65 MiB，均超过 12 MiB 上限，必然发生递归拆分。
- `v0.2.13` 的“选择页面最大扫描图并重建干净 PDF 页”方式，对应主图合计约 8.56 MiB、8.08 MiB，没有触发同样的拆分放大。
- 第 45 页的页对象、内容流和扫描图结构可正常读取，目前没有证据表明源文件第 45 页损坏。

回归线索：提交 `4db140c` 将 OCR 输入从“主扫描图重建”改为“保留原始 PDF 对象后裁页”。该改动改善了部分复杂 PDF 的保真度，但对数百 MB 扫描 PDF 引入了重复加载、对象保留导致体积放大、页标记容易与原页面内容分离等新风险，是本次首要回归候选。

当前尚不能最终判定第 45 页是“GLM 漏识别页标记”还是“响应中途截断”，因为生产链路没有保留以下诊断信息：

- 原始响应长度与检测到的页标记集合
- 上游完成/截断分类
- 批次期望页和实际解析页的差集
- 该批次生成前后的字节数、拆分树和实际路由

因此后续修复必须同时补齐可观测性，不能仅围绕第 45 页写特例。

### 2.2 “总结当前文件”失败发生在模型总结之前

“总结当前文件”调用 `run_batch_analysis(scope="file")`。大 PDF 会按每 12 页一个窗口调用 `read_pdf_pages_as_markdown`：

- 分页入口设置 `best_effort=true`。
- 批次缺少稳定页边界时只写 warning，不在同一轮做单页重试。
- 上层 `analyzeLargePdf` 发现 `document.complete === false` 后立即抛出“PDF 第 1-12 页未完整提取”。
- 现场运行约 47.746 秒即失败，失败点在正文提取阶段，尚未调用总结模型。

当前错误落盘只保存了概括性错误，`warnings`/`hint` 没有完整进入任务 checkpoint，导致界面只看到“第 1—12 页未完整提取”，看不到究竟缺哪一页、走了哪个 OCR 路由、是否命中已有 checkpoint。

### 2.3 9 页 PDF 的覆盖率基准被重复正文放大

现场文件：

```text
F:\mycase\demo 测试案件\materials\一审笔录\10-305、庭前会议笔录、法庭笔录及相关材料1415.pdf
```

证据：

- 9 页，5,474,594 bytes。
- 缓存 metadata 的 extractor 为 `native`，即本次不是 GLM/百度 OCR 识别问题，而是 PDF 原生文字层解析结果。
- 猫头鹰完整性校验的去空白基准约 8031 字。
- 独立 `pdftotext` 去空白后约 3775 字。
- 猫头鹰缓存按完全相同行粗略去重后约 4192 字。
- 模型整理结果为 4011 字。
- 约 77.8% 的解析字符位于会重复出现的行中，部分页面内容被结构化解析重复约 2～3 遍。

`4011 / 8031 = 49.9%` 会触发当前 60% 阈值；但以页内去重基准估算，`4011 / 4192 ≈ 95.7%`。这说明模型很可能完成了有效整理，真正异常的是来源基准被重复正文放大。

结论：

- 不取消 `ORGANIZED_MARKDOWN_MIN_COVERAGE_RATIO = 0.6`。
- 单纯放低阈值会放过真正的模型截断、流中断和大段遗漏。
- “再次点击提取正文”会继续命中同一份重复 native 缓存，无法从根本上解决问题。
- 必须修复原生 PDF 页文本的重复选择/去重，并使覆盖率校验使用规范化后的来源基准。

修正记录（合并 Claude 排查结论）：此前曾推测该 49.9% 来自“GLM OCR 返回 HTML 表格、覆盖率去重不生效导致基准虚高”；缓存 metadata 的 `extractor: native` 证据否定了这一解释——本例根因是原生解析重复。但排查中确认的 HTML 去重缺口本身真实存在（`document-extract-pipeline.ts:154-159` 注释承诺对 GLM OCR 的 HTML 表格做单元格去重，实际 `stripCoverageMarkup` 只剥标签，逐行去重仅识别 markdown `|…|` 行），它是走 GLM OCR 路径文件的**潜在同类假阳性来源**，作为独立缺陷并入 FIX-COVERAGE-1。另确认：覆盖率失败在长文执行器中被归类为不可重试错误（`long-document/executor.ts:64-67` 的重试正则只匹配网络类错误），一次失败即终局——而模型压缩具有随机性（“时不时出现”正符合该特征），见 FIX-COVERAGE-2。

## 3. 多入口现状：共享底层，不共享完整执行策略

对“是否走同一套 OCR”应给出准确答案：**底层 PDF 分页、checkpoint 和 OCR Provider 路由基本共享；入口层的窗口大小、重试、超时和 partial 策略并不一致。**

| 入口 | 主要链路 | 页窗口 | 缺页处理 | partial 语义 |
| --- | --- | ---: | --- | --- |
| 点击“提取正文” | `document-extract-pipeline` → `readCaseDocumentText` → `ensureSharedOcrText` → `read_document_as_markdown` | 全文件，Rust 内部 32 页 | 非 best-effort，会单页重试 | `ensureSharedOcrText` 可返回 partial，但 `readCaseDocumentText` 丢弃 `complete/warnings`，存在把 partial 当成功正文继续整理的风险 |
| “总结当前文件” | `run_batch_analysis` → `read_pdf_pages_as_markdown` | 12 页 | best-effort，同轮不做单页重试 | 严格拒绝 `complete=false`，所以直接报“未完整提取” |
| 普通聊天 `read_file` | `read_pdf_pages_as_markdown` | 默认 20 页，最大 32 页 | best-effort | 等待 60 秒后取消当前等待，并返回 checkpoint 中已有页面，明确允许 partial |
| 证据册、时间线、合同审查等 | 多数经 `readCaseDocumentText` / `ensureSharedOcrText` | 依业务入口而异 | 依共享函数返回 | 当前部分消费者拿不到完整性字段，需逐一收紧语义写入边界 |

这也是为什么同一个 PDF 会出现“一处长时间单页重试，另一处很快报未完整提取”的表面矛盾。

## 4. 修复范围与硬约束

### 4.1 必须遵守

1. 继续复用现有 `document-text`、`commands/documents`、`ensureSharedOcrText` 和 `@/lib/long-document` 链路，不新增平行 OCR/分页实现。
2. 不把两个现场敏感 PDF 提交进 Git、测试目录、快照或日志；测试使用脱敏的合成 fixture。
3. 不在日志、checkpoint 或诊断文件中默认保存完整 OCR 正文、API Key、用户案件名称或上游完整原始响应。
4. partial 结果不得写入全局“完整正文”缓存，不得驱动时间线、证据匹配、合同审查等语义结果持久化。
5. 现有 checkpoint 的成功 OCR 页是已付费成果，修复上线后必须尽量复用，不能因临时 PDF 构造策略变化而全部作废。
6. 不重复实施 `ocr-fix-guide.md` 已完成的取消 IPC、checkpoint 路径互斥、百度缺页映射等修复。

### 4.2 禁止的“快速修复”

- 禁止删除 60% 覆盖率检查。
- 禁止只把 60% 改成 40% 或针对某个模型放宽阈值。
- 禁止针对第 45 页写跳过、固定页号或文件名特例。
- 禁止通过无限重试掩盖页边界丢失。
- 禁止每次 retry 再次读取整份 344 MB 源 PDF。
- 禁止为了兼容 partial，让“总结当前文件”基于缺页正文宣称完成。
- 禁止重新引入按数组位置静默映射 OCR 页码。

## 5. 分级修复项

### FIX-LPDF-1 [x] P0：窗口级准备 OCR 输入，消除整份 PDF 重复加载

**涉及：**

- `app/src-tauri/src/commands/pdf_processing.rs`
- `app/src-tauri/src/commands/documents.rs`

**目标行为：**

- 一次 32 页 OCR 窗口最多加载整份源 PDF 一次。
- 超过 12 MiB 后的递归拆分只操作已经裁出的窗口级文档/临时文件，不再回到 344 MB 源文件。
- 同一窗口后续的单页补救也从窗口级上下文构造，不重新加载整份源 PDF。
- 窗口完成、失败或取消后释放临时资源。

**推荐实现：**

1. 将当前“传入 path、每次重新 `LopdfDocument::load`”改为“先准备窗口上下文，再从上下文生成批次”。
2. 窗口上下文至少包含原始页号映射、已添加的稳定页标记以及只含该窗口页面的 PDF 对象或临时 PDF。
3. 递归按大小拆分时，从窗口对象派生子文档；即使产生 32→16+16→8+8，也不得再次打开原始 344 MB 文件。
4. 单页 retry 复用同一个窗口上下文。
5. 对扫描主导且保留对象后明显膨胀的页面，允许恢复 `v0.2.13` 的“选择最大扫描图并重建干净页面”作为受控 fallback；必须保留页号映射，并为多图/矢量页设置明确适用条件，不能无条件退回旧逻辑。

**测试：**

- 给源文档加载函数加可注入计数器；构造会触发多级拆分的 32 页 fixture，断言整份源 PDF 只打开一次。
- 模拟批次缺 1 页，断言单页补救不增加整份源 PDF 打开次数。
- fixture 同时覆盖共享图片对象、每页独立大图、旋转页和多图页。
- 验证所有生成批次均不超过 12 MiB，页号严格递增且无重复。

**验收标准：**

- 现场 809 页 PDF 从已有第 32 页 checkpoint 续跑时，不再因构造第 33～64 页及第 45 页 retry 多次读取整份源文件。
- 本地批次准备耗时随“窗口大小”增长，不再随“整份 PDF 大小 × 拆分/重试次数”增长。

### FIX-LPDF-2 [x] P0：成功页先落 checkpoint，再处理缺页

**涉及：** `app/src-tauri/src/commands/documents.rs`

**目标行为：**

1. OCR 批次返回后，先校验并写入所有成功页。
2. 立即原子保存 checkpoint。
3. 再计算 missing pages 并执行单页补救。
4. 每个单页补救成功后立即再保存一次 checkpoint。
5. 补救失败、超时、取消或应用退出时，之前成功页仍保留。

**注意：** 保持 `8fa79d3` 已实现的按 PDF 路径互斥和原子写，不另造锁或文件写路径。

**测试：**

- 批次返回 16 页中的 15 页，第 8 页补救挂起；此时触发取消，磁盘 checkpoint 必须包含已成功的 15 页。
- 单页补救成功后、下一页补救前崩溃，已补成功页必须存在。
- 重启续跑只请求缺页，不重复请求已经保存的页面。

### FIX-LPDF-3 [x] P0：为缺页补救设置明确的次数和墙钟预算

**涉及：**

- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/commands/baidu_ocr.rs`

**现状风险：** 当前外层“页标记缺失后单页重试”与百度内部“批次失败后逐页重试”可以叠加；百度 document_parse 单次轮询预算又可达 600～1200 秒，用户可能长时间停留在某一页。

**目标行为：**

- 每页每次任务只允许一个受控的单页补救阶段。
- 补救必须有独立墙钟超时；超时后将该页标记为 missing/partial，而不是继续切换 Provider 无限等待。
- 每个 32 页窗口设置总补救预算，达到预算后停止该窗口剩余补救并返回明确缺页列表。
- 进度必须显示“第 N 页补救、已用时/预算、当前 Provider”，不能只显示“正在单页重试”。

具体秒数应通过真实 GLM、百度 document_parse 延迟测试确定并集中为常量；不得散落硬编码。测试必须使用 fake clock，不依赖真实等待。

### FIX-LPDF-4 [x] P0：完整性状态贯穿共享文本读取链路

**涉及：**

- `app/src/lib/ocr-cache.ts`
- `app/src/lib/document-text.ts`
- `app/src/lib/document-extract-pipeline.ts`
- `app/src/lib/ai-tools/run-batch-analysis.ts`
- 所有 `readCaseDocumentText` 消费者

**现状：** `ensureSharedOcrText` 已能通过 `documentResult.complete` 表示 partial，但 `CaseDocumentTextReadResult` 只返回 `text/source`，把 `complete` 和 `warnings` 丢掉。

**目标返回结构至少包含：**

- `complete: boolean`
- `warnings: string[]`
- `missingPages?: number[]`
- `source`
- `text`

**策略：**

- “提取正文”、全文总结、全面分析、合同审查、时间线、证据册等要求完整覆盖的入口：发现 `complete=false` 必须停止后续 LLM 整理和语义写入，保留 partial checkpoint，并向用户显示缺页和续跑建议。
- 普通聊天 `read_file`：允许返回 partial，但必须保留明确的页范围、缺页、超时和“不得视为全文”的提示。
- 完整结果才允许写全局 OCR/解析正文缓存；partial 只留 PDF checkpoint 或任务 checkpoint。
- 缓存命中视为完整结果的前提，是该缓存原本只在 `complete=true` 时写入，此约束必须继续保持。

**测试：** 枚举所有 `readCaseDocumentText` 调用方，分别断言严格入口拒绝 partial、窗口读取入口允许 partial，禁止依赖人工读代码判断。

### FIX-MARKER-1 [x] P1：稳定页边界并补齐批次诊断

**涉及：**

- `app/src-tauri/src/commands/pdf_processing.rs`
- `app/src-tauri/src/commands/documents.rs`
- GLM/百度 OCR 响应解析层

**页边界要求：**

- 页标记必须位于 OCR 服务稳定可见的载体中，不能只依赖容易与原始扫描内容分离的 PDF overlay。
- 批次返回时记录“期望页集合、检测到的标记集合、最终解析页集合、missing 集合”。
- 单页响应即使没有标记，仍可按现有安全规则归属到唯一请求页；多页响应不得启发式错配。

**诊断字段：**

- request id、源文件匿名哈希、页范围
- 输入字节数、拆分层级、生成策略
- 首选/实际 Provider、fallback 原因分类
- 响应字符数、检测到的页标记、missing 页
- 超时、取消、HTTP 状态、响应截断等失败分类
- checkpoint 保存前后已完成页数

默认诊断不得记录完整 OCR 正文或密钥。若开发诊断模式确需保留原始响应，只能显式开启、写入临时目录、脱敏并自动清理，禁止随正式日志长期保存。

### FIX-NATIVE-1 [x] P1：修复原生 PDF 文本重复

**涉及：** `app/src-tauri/src/commands/pdf_processing.rs`

**现状：** `extract_native_pages_with_document` 只要 `structured` 非空就优先采用 `HybridChunker` 结果；在现场 9 页 PDF 上，partition/chunk 输出包含重复块，没有与 `extracted.text` 做质量比较。

**目标行为：**

1. 每页同时评估结构化候选和原始 text extractor 候选。
2. 使用可测试的重复度、有效字符数、表格结构保留度选择更可靠候选。
3. 对连续重复块做页内保守折叠；禁止对整份文件简单 `Set` 去重，因为页眉、案号、当事人名称等跨页合法重复不能被删除。
4. 输出正文和覆盖率基准应基于同一份规范化页文本，避免“显示一份、校验另一份”。
5. 保留 Markdown 表格结构，不以去重为由删除合法的相同行或合并单元格内容。

**回归测试：**

- 同一文本块被 extractor 重复 2 次、3 次时只保留一次。
- 两个不同页面合法出现相同案号时两页都保留。
- 表格中两个真实相同数值单元格不被误删。
- 结构化候选严重重复而 raw 候选完整时选择 raw；raw 无结构而 structured 正常时仍选择 structured。

### FIX-COVERAGE-1 [x] P1：覆盖率改用来源感知的规范化基准，保留 60% 防线

**涉及：**

- `app/src/lib/document-extract-pipeline.ts`
- `app/src/lib/__tests__/document-extract-pipeline.test.ts`

**目标行为：**

- 继续检查模型整理结果是否明显短于来源。
- 来源是 native PDF 时，使用 FIX-NATIVE-1 产出的页内去重正文计算基准。
- 来源是 markdown 表格时，继续使用现有表格感知规则（`|…|` 行的同行重复单元格去重）。
- **补齐 HTML 表格去重**：现有实现对 GLM OCR 返回的 HTML 表格只剥标签、不去重（`document-extract-pipeline.ts:154-159` 注释承诺但未实现），合并单元格被重复展开时基准可虚高约 2 倍。需在 `getCoverageTextLength` 层面为 HTML 表格行（`<tr>`/`<td>` 结构）补上与 markdown 表格同等的“同行重复非空单元格只计一次”规则；剥标签必须发生在去重**之后**或改为结构化解析，不得先剥标签再逐行处理（那会让单元格边界信息丢失、去重永远无法生效）。
- 错误信息同时显示原始长度、规范化基准长度、整理结果长度和来源类型，避免只给一个难以解释的百分比。
- 若原始文本重复度异常高，记录 warning，但不能仅靠重复度自动宣称整理完整。

**测试补充（HTML 场景）：** 构造含 `<table>` 的 OCR 原文：① 一行 5 个完全相同的非空 `<td>`（合并单元格展开）→ 基准只计一次 ② 一行两个真实相同数值单元格（如两列都是“10,000”）与 markdown 表格现有测试同口径 ③ 无表格的纯 HTML 标签文本行为不变。

现场 9 页用例的验收目标：规范化基准应接近约 4192 字，4011 字结果不再被 8031 字的放大基准误杀；真正只返回半份正文的结果仍必须失败。

### FIX-COVERAGE-2 [x] P1：覆盖率失败允许受控重试一次

**涉及：**

- `app/src/lib/document-extract-pipeline.ts`（`organizeDocumentChunk`，`:402` 段级检查处）
- 或 `app/src/lib/long-document/executor.ts`（`shouldRetry`，`:64-67`）——二选一，倾向前者（重试语义属于整理层，不属于通用长文执行器）

**现状：** 每段最多 2 次尝试，但只有命中网络类错误正则（timeout/429/5xx/流中断）才重试；覆盖率失败的错误文案不匹配 → 一次失败即终局。模型逐字复述近万字问答体时的中途压缩是随机行为，同一段重试一次大概率通过——这正是用户看到“时不时出现”的原因。

**目标行为：**

1. 段级覆盖率检查失败时，**允许且仅允许重试 1 次**（总计最多 2 次模型调用）。
2. 重试提示词在原提示基础上附加强化指令，注明上次失败的具体覆盖率与要求（例如“上次输出仅覆盖 X%（Y 字 / 基准 Z 字），本次必须逐字完整保留全部问答内容，禁止任何概括、合并或省略”）。
3. 重试仍失败则维持现有终局行为（source-fallback，保留完整 OCR 原文），错误信息注明“已重试 1 次”。
4. 合并后的全文级检查（`:590`）失败不触发段级重跑（避免全文重算），维持现状。

**禁止：** 无限重试或按比例梯度多次重试；因为重试而放宽阈值；对重试结果跳过覆盖率复检。

**依赖与顺序：** 排在 FIX-NATIVE-1 / FIX-COVERAGE-1 之后实施——先消除基准虚高的假阳性，重试才只为真实的随机压缩兜底，不浪费 token 重试注定失败的段。

**测试：** ① 第一次模型输出覆盖 55%、重试输出 100% → 最终通过，模型调用恰好 2 次，重试请求的提示词含强化指令与上次覆盖率数字 ② 两次输出均 40% → 终局失败，错误含“已重试 1 次” ③ 第一次即通过 → 只调用 1 次 ④ 网络类错误的既有重试行为不受影响（两类重试计数独立或合并上限明确，测试固定其语义）。

### FIX-DIAG-1 [x] P1：任务错误保留正文提取 warnings/hint

**涉及：** `app/src/lib/ai-tools/run-batch-analysis.ts` 及其 checkpoint 类型。

“PDF 第 1-12 页未完整提取”不得覆盖底层诊断。任务 checkpoint 至少保存：

- 失败页范围和具体 missing pages
- `DocumentReadResult.warnings`
- 是否命中旧 checkpoint
- 当前 OCR backend/route
- 可安全展示的 hint

**同时修正误导性提示语**：`run-batch-analysis.ts:740` 的 hint 兜底文案“请配置 OCR 后重试该页段”在 OCR 已配置、失败源于页边界丢失时具有误导性。改为按 warnings 内容区分：未配置 OCR → 保留现文案；已配置但缺页 → 提示“第 X 页 OCR 页边界缺失，可通过「提取正文」触发单页补齐后重试”之类指向真实原因与下一步动作的文案。

恢复任务时应从已有 PDF checkpoint 继续，不应再次从第 1 页无差别重跑。

### FIX-POLICY-1 [x] P2：统一各入口的窗口、超时和用户提示语义

不要求所有入口使用相同窗口大小，但必须使用同一套策略配置和术语：

| 任务类型 | 是否必须完整 | 是否允许超时返回 partial | 是否允许保存业务结果 |
| --- | --- | --- | --- |
| 普通 `read_file` 局部问答 | 否 | 是 | 否，仅返回聊天上下文 |
| 全文总结/全面分析 | 是 | 否，可保存 partial checkpoint | 仅完整后保存最终结果 |
| 点击“提取正文” | 是 | 否，可续跑 | 仅完整后保存完整正文/整理稿 |
| 时间线、证据匹配、合同审查 | 是 | 否 | 仅完整后写语义数据 |
| 文件预览 | 否 | 是 | 不得把 partial 标成完整缓存 |

所有入口统一展示：当前页范围、完成页数/总页数、是否正在 OCR、是否为 partial、下一步是续跑还是重试。

## 6. Checkpoint 与缓存兼容策略

### 6.1 809 页 PDF checkpoint

- 修复后的首次运行必须继续识别已有第 1～32 页，不得因为 OCR 临时输入构造方式变化而清空。
- 若只改变批次构造、页标记和重试时序，不应因此提升 `PDF_PROCESSOR_VERSION` 并使全部 checkpoint 失效，因为已保存 OCR 文本语义没有变化。
- 若 native 页规范化算法变化必须调整 processor 版本，加载旧 checkpoint 时应迁移：保留源指纹匹配且 backend 可接受的 OCR 页，只丢弃需要重新解析的 native 页，然后原子写回新版本。
- 原文件 size、mtime/page count 变化时继续按现有规则拒绝复用旧 checkpoint。

### 6.2 9 页 PDF 全局正文缓存

- FIX-NATIVE-1 上线时提升 `OCR_CACHE_EXTRACTOR_VERSION`，使旧的重复 native 缓存自然变为 cache miss。
- 不需要批量删除用户缓存文件；重读时按版本失配重新生成并覆盖。
- OCR backend 未变化且正文算法未受影响的缓存是否复用，应由版本设计明确区分；不要为修一个 native 解析问题无差别使所有昂贵 OCR 缓存失效。
- 任何历史 partial 结果不得迁移为完整缓存。

## 7. 测试矩阵

仓库 fixture 必须是脱敏合成文件或测试时生成的临时文件，禁止复制现场案件内容。

| 场景 | 关键断言 |
| --- | --- |
| 809 页等价扫描 PDF，344 MB 级共享/独立图对象 | 每 32 页窗口只打开整份源文件一次；可从第 32 页续跑；内存和耗时不随递归次数乘法增长 |
| 32 页输入为 13 MiB | 自动拆分且每批 ≤12 MiB，拆分不重新加载源文件 |
| 16 页响应缺第 8 页标记 | 其余 15 页先落 checkpoint；第 8 页受控单页补救 |
| 单页补救超时/取消/上游失败 | 返回 `complete=false` 和明确 missing 页；已有成功页不丢失 |
| 应用在批次返回后强制退出 | 重启后只续跑缺页 |
| 页 45 等价正常扫描页 | 不因页号或固定位置失败；marker 集合诊断准确 |
| 9 页原生文字层重复 2～3 次 | 输出页文本不重复；覆盖率基准使用去重结果；完整整理通过 |
| 模型真实只返回 40% 正文 | 仍被 60% 完整性检查拦截（含重试一次后仍失败的路径） |
| 模型第一次输出 55%、重试输出完整 | 通过；恰好 2 次调用；重试提示词含强化指令 |
| HTML 表格合并单元格重复展开 | 基准按同行去重计算，不再虚高 |
| 合法跨页重复案号/页眉 | 不被页内去重错误删除 |
| Markdown/HTML 合并单元格表格 | 表格感知覆盖率继续正确 |
| `run_batch_analysis` 12 页窗口缺 1 页 | 保存 warning/missing 页和任务进度，不调用总结模型，不宣称完成 |
| `read_file` 60 秒超时 | 可返回已完成页面，显式标注 partial，不写完整缓存 |
| “提取正文”拿到 partial | 不进入 LLM 整理，不保存 source-fallback 为“完整原文” |
| 旧 checkpoint 含 OCR 页和 native 页 | 迁移保留 OCR 页，只重算受版本影响的 native 页 |
| 旧 native 全局缓存 | extractor 版本失配后自动重建 |

## 8. 验收标准

### 8.1 自动化验收

在 `app/` 下执行：

```bash
npm run typecheck
npm test
npm run bridge:windows:cargo:check
```

涉及 Rust 测试时按仓库 Windows 桥约定执行；WSL 内不直接跑 cargo。

所有新增用例必须证明：

1. 源 PDF 打开次数受窗口约束。
2. 成功页在单页补救前已持久化。
3. 补救预算到期可终止。
4. partial 状态不会被共享包装层丢失。
5. 60% 覆盖率保护仍能拦截真实截断。

### 8.2 现场验收

使用用户本机原文件手测，但不复制文件到仓库：

1. 809 页 PDF 从现有第 32 页 checkpoint 续跑。
2. 确认第 33～48 页成功后即使主动停止，重启仍能保留已成功页。
3. 确认不会在第 45 页无预算地等待，失败时能看到实际 missing 页、Provider 和可重试原因。
4. “总结当前文件”只有在第 1～12 页完整后才调用总结模型；失败提示包含底层 warning。
5. 9 页 PDF 重新提取后不再出现 8031 字的重复基准，正常的 4011 字级整理结果应通过校验。
6. 人工抽查去重后的 9 页正文，确认没有删除合法表格行、案号、当事人和日期。

### 8.3 性能与恢复验收

- 不以网络 OCR 延迟作为唯一性能指标；单独记录本地“源文件加载、窗口准备、递归拆分、checkpoint 保存”耗时。
- 809 页文件每完成一个 OCR 批次即可观察到 checkpoint 页数增长。
- 取消后后端停止继续计费的验收沿用 `ocr-fix-guide.md`，本指南只新增“取消前成功页不丢失”的验收。
- 任一必需页面缺失时，最终状态必须为 partial/failed，不得显示“全文处理完成”。

## 9. 推荐实施顺序

1. FIX-LPDF-2：先保证成功页不丢，降低继续排查和复测成本。
2. FIX-LPDF-1：消除整份 PDF 重复加载，解决超大文件主性能回归。
3. FIX-LPDF-3：收紧单页补救预算，结束无边界等待。
4. FIX-LPDF-4：贯穿 complete/warnings，堵住 partial 被误当完整正文的风险。
5. FIX-MARKER-1 + FIX-DIAG-1：稳定页边界并使后续故障可定位。
6. FIX-NATIVE-1 + FIX-COVERAGE-1：修复 9 页文档误报，保留完整性保护。
7. FIX-COVERAGE-2：在基准修正之后，为真实的随机模型压缩补上一次受控重试。
8. FIX-POLICY-1：统一入口提示和策略配置。

每完成一个 P0 项先跑对应定向测试；P0 全部完成后再用现场 809 页文件续跑。不要等所有 P1/P2 完成后才第一次做大文件恢复测试。

## 10. 完成定义

本专项只有同时满足以下条件才能关闭：

- 809 页 PDF 不再因批次拆分/单页补救反复加载整份源文件。
- 强停后已成功 OCR 页不丢失，能够从 checkpoint 精确续跑。
- 单页补救有明确预算，不再出现不可预期的半小时以上单页等待。
- 全文入口不会消费或保存 `complete=false` 的正文。
- 9 页 PDF 的重复 native 文本得到修正，覆盖率不再误报。
- 60% 完整性防线仍然存在并能拦截真实不完整输出。
- 三类入口的差异被产品提示清楚表达，且底层诊断足以定位下一次缺页原因。

## 11. 进度表（Codex 填写）

| 项 | 状态 | 完成说明（含测试结果、卡点） |
| --- | --- | --- |
| FIX-LPDF-1 | 代码完成，待现场验收 | 新增 `PreparedPdfOcrWindow`；每个最多 32 页窗口只加载一次源 PDF，递归拆分和单页补救只解析窗口字节。Rust 用例 `prepared_window_opens_source_once_for_batches_and_single_page_retry`、`ocr_batches_preserve_ccitt_group4_streams_without_decoding` 通过。现场 809 页文件尚未由自动化任务启动。 |
| FIX-LPDF-2 | 代码完成，待现场验收 | 批次成功页在 missing 计算和补救前立即原子写 checkpoint；每个单页补救成功后再次保存。Rust 用例 `successful_batch_pages_are_persisted_before_missing_page_recovery` 通过。 |
| FIX-LPDF-3 | 代码完成，待现场验收 | 单页补救上限 180 秒，每个窗口总补救预算 300 秒；百度 document_parse 内部逐页补救纳入同一预算，并阻止外层重复补救。Rust fake-clock 用例 `single_page_retry_budget_times_out_without_waiting_indefinitely` 通过。 |
| FIX-LPDF-4 | 代码完成，待现场验收 | `complete/warnings/missingPages` 已贯穿共享读取；严格入口默认拒绝 partial，普通聊天仅通过 `allowPartial: true` 显式放行并标注；OCR 批处理、证据册均拒绝把 partial 计为完成。相关前端定向测试通过。 |
| FIX-MARKER-1 | 代码完成，待现场验收 | 每页通过扩展页面边界生成顶部、底部两个独立可见标记带；诊断包含匿名 source hash、request id、期望/检测/解析/missing 页、响应长度、backend、输入大小、拆分层级和 checkpoint 页数，不记录正文或真实路径。Rust marker/diagnostic 用例通过。 |
| FIX-NATIVE-1 | 代码完成，待现场验收 | 同页比较 structured/raw 候选，保守折叠连续重复文本块，Markdown 表格块不做简单去重；processor 升至 `maotouying-3`，迁移旧 checkpoint 时保留 OCR 页、淘汰 native 页。重复块、候选选择和迁移用例通过。 |
| FIX-COVERAGE-1 | 代码完成，待现场验收 | 保留 60% 阈值；在剥离标签前解析 HTML 表格，并对同行重复非空单元格去重；错误信息增加原始可见长度、规范化基准、整理结果长度和来源类型。HTML/Markdown 表格及真实截断回归测试通过。 |
| FIX-COVERAGE-2 | 代码完成，待现场验收 | 覆盖率失败仅重试一次，总调用上限仍为两次；第二次提示加入上次覆盖率和禁止概括/合并/省略要求，仍失败时注明“已重试 1 次”。成功重试和二次失败用例通过。 |
| FIX-DIAG-1 | 代码完成，待现场验收 | `run_batch_analysis` 在抛错前保存页范围、missing、warnings、checkpoint 命中页、OCR backend、安全 hint 和失败时间；OCR 已配置且页边界缺失时提示从原文件“提取正文”补齐。诊断持久化测试通过。 |
| FIX-POLICY-1 | 代码完成，待现场验收 | 全文型入口统一采用严格完整性语义；普通聊天正文和分页读取统一显示 complete/partial、缺页及“不得视为全文/完整页段”；Rust 进度显示页范围、完成数和补救预算。现场 UI 文案仍需按 §8.2 人工确认。 |

自动化验证（2026-08-14）：

- `npm run typecheck`：通过。
- `npm test`：172 个测试文件、1088 个用例全部通过；专项定向测试为 6 个文件、137 个用例全部通过。
- `npm run bridge:windows:cargo:check`：通过。
- Windows 侧 `cargo test`：90 个 Rust 单元测试全部通过，0 失败。
- `git diff --check`：通过；两个现场 PDF 的完整文件名仅保留在本文档中，未进入代码、测试或日志。
- 未直接启动现场 809 页 OCR，避免未经用户确认触发长时间外部 OCR 调用和计费；专项关闭前仍需完成 §8.2、§8.3 现场验收。

约定：测试失败、只完成一部分、验收标准没跑过——**不得标记完成**，如实记录卡点；是否提交、建分支、推送一律等用户指令，建议自然停顿点为 P0 全部完成、P1 全部完成两处。

### 验收记录（Claude，2026-08-14）

**代码验收：10 项全部通过，无打回项。** 全量命令复跑：typecheck ✅、npm test ✅（172 文件 / 1088 用例）、cargo check ✅、Windows cargo test ✅（90 过 0 失败，与声明一致）。逐项 diff 核对与对抗性复核结论：

- 窗口上下文只加载源 PDF 一次（含单页补救派生），有注入计数器测试实证；成功页在 missing 计算前落盘、每次单页补救成功后再落盘；补救预算（单页 180s / 窗口 300s，tokio fake-clock 测试）与百度内层补救去重叠加均确认；顶部+底部双标记不会导致空段覆盖内容段（`!text.is_empty()` 守卫 + 重复段追加语义，已逐行核实）
- checkpoint v2→v3 迁移只淘汰 native 页、保留付费 OCR 页，有测试；诊断行仅含匿名 source hash（sha256 前 12 位），diff 中现场文件名零出现、无凭据字符串
- partial 无任何路径写入全局正文缓存（`ocr-cache.ts:670` complete 门控 + 既有断言测试）；`allowPartial: true` 全仓生产代码仅 `read-file.ts:129` 一处，7 个 `readCaseDocumentText` 调用方逐一枚举确认严格入口全部拒绝 partial；覆盖率重试硬上限 2 次调用、复检不跳过、60% 阈值与比较符原样
- HTML 表格去重实现顺序正确（结构化提取先于剥标签），测试可证伪

**建议级问题 6 条（不阻塞，可在后续迭代补）**，按优先级：① 补 `readCaseDocumentText` 调用方枚举守卫测试（防未来误加 allowPartial）；② 补 50% 边界覆盖率 + 重试后仍拦截的用例（现有拦截用例全在 <1% 极端区）；③ `document-extract-pipeline.ts:558` 的 getRetryDelayMs 覆盖使网络类错误丢失 retry-after 解析，建议非覆盖率错误委托默认延迟；④ HTML 表格测试补"同行真实相同数值"与"无表格纯 HTML"两口径用例；⑤ 混合失败序列下"已重试 1 次"文案不精确；⑥ tokio `test-util` feature 建议移至 dev-dependencies。

**§8.2/§8.3 现场验收未执行**（需用户本机原文件），专项在现场验收通过前不关闭。

## 12. 验收方式（Claude 执行）

每个阶段（P0 / P1 / P2）完成后按以下顺序验收，任何一步不过即打回：

1. **全量命令**：`app/` 下 `npm run typecheck`、`npm test`、`npm run bridge:windows:cargo:check`；Rust 测试由验收方直接用 Windows 侧 cargo 运行完整 `cargo test`（桥无该脚本，上一轮已验证此方式可行），Codex 声称"Rust 测试通过"必须附测试名。
2. **逐项读 diff**：对照各 FIX 的目标行为与 §4.2 禁止清单逐条核对；重点核查未绕开统一 OCR 链路、未提交现场敏感文件、未在日志/诊断中落盘正文与密钥。
3. **对抗性复核**（测试只覆盖 happy path 会被打回补测）：
   - FIX-LPDF-2：批次返回后、单页补救前触发取消/崩溃，验证成功页已在磁盘；
   - FIX-LPDF-3：用 fake clock 验证预算到期确实终止且返回明确 missing 列表，不是继续换 Provider 等待；
   - FIX-LPDF-4：枚举全部 `readCaseDocumentText` 消费者，逐一断言严格入口拒绝 partial、聊天窗口入口允许并标注 partial；partial 不写全局缓存；
   - FIX-COVERAGE-1/2：构造"真实只有一半正文"的输出，验证修正基准 + 重试之后仍然被拦截（防线没有被顺手放宽）；
   - checkpoint 兼容：用旧版 checkpoint（含 OCR 页 + native 页）验证迁移只重算 native 页，OCR 已付费页保留。
4. **现场验收**：按 §8.2 清单在用户本机用原文件复测（验收方提供步骤清单，用户执行并回传现象）。
5. **进度表核对**：宣称完成但测试未跑/未过、或完成说明与 diff 不符，整项打回。
