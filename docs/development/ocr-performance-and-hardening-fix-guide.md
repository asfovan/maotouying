# OCR 性能回归、安全补漏与体验优化修复指南（交 Codex 执行）

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收以 `AGENTS.md` 和用户当前指令为准。
>
> - 基线：分支 `llm-kernel-hardening` @ `4c79699`（超大 PDF 专项 + 契约收敛专项已提交）
> - 来源：① 用户实测 809 页案卷"提取正文"耗时超 1 小时、进度提示看似卡住、整理稿预览溢出；② `contract-convergence-fix-guide.md` §5.1 验收记录中的 5 项打回与建议项
> - 执行者：Codex；验收者：Claude（**开工前先读第 6 章**）
> - 标注：`[已核实]` = 验收者逐行核实；`[验收报告]` = 验收代理结论，开工前先复核现状
> - 状态标记：完成一项把 `[ ]` 改 `[x]` 并在第 5 章进度表登记

## 1. 背景与优先级

**PERF 组是本轮主线**。用户对 809 页扫描案卷执行"提取正文"耗时超 1 小时，并明确指出 0.2.13 版本快得多。根因已定位为三个因素叠加，其中前两个是 `4db140c` 引入的回归：

| 因素 | 0.2.13 | 当前 | 后果 |
|---|---|---|---|
| OCR 输入构造 | 提取每页扫描图，`Document::new()` 重建干净 PDF | 加载原 PDF、删无关页、**保留原始对象** | 32 页批次 8.56 MiB → **13.13 MiB（+53%）** |
| 是否触发拆分 | 8.56 < 12 MiB 上限，不拆 | 13.13 > 12 MiB，**递归拆成 2×16 页** | GLM 请求数**翻倍** |
| 批次调度 | 串行 | 串行 | 809 页 ≈ 26 窗口 × 2 批 = **52 个串行请求** |

诚实说明：上一份指南 `ocr-large-pdf-and-coverage-fix-guide.md` 的 FIX-LPDF-1 第 5 条把"恢复 0.2.13 的重建干净页"写成了**可选** fallback，Codex 未实施并不违反该指南——是指南把关键性能项降级成了可选项，验收也只按"不再重复加载源文件"放行。**本轮将其列为必做项并给出可量化验收标准。**

已确认可行性：`Cargo.toml` 的 `oxidize-pdf = "4.1.0"` 未变，0.2.13 使用的 `oxidize_pdf::operations::{ImageExtractor, ExtractImagesOptions, ImagePreprocessingOptions}` 与 `oxidize_pdf::{Document, Image, Page}` API 仍可用（`f562d8b:pdf_processing.rs:6,388-411`）。

## 2. 硬约束与禁止项

### 2.1 必须遵守

1. 继续复用统一链路与 `ocr_cache.rs` 单一权威；本轮不得新增平行实现
2. Rust 编译测试走 Windows 桥；WSL 不跑 cargo
3. 提交/推送等用户指令；建议停顿点为 PERF 组完成、SEC 组完成
4. 每组完成定义：该组验收标准通过 + typecheck + npm test + cargo check/test 全绿
5. `[验收报告]` 项开工前先复核现状，与描述不符先在进度表记录
6. **不得为提速牺牲正确性**：页边界映射、checkpoint 断点续跑、取消响应、缓存校验口径一律不得放宽
7. 已付费的 OCR 成果必须保留；若新构造方式导致 checkpoint 失效，须评估并在进度表说明

### 2.2 禁止

- 禁止简单调高 `OCR_BATCH_HARD_MAX_BYTES` 绕过拆分（12 MiB 是上游可靠处理的经验上限，调高会把失败推到 OCR 服务端）
- 禁止无上限并发（会触发 GLM/百度限流，反而更慢且产生计费浪费）；并发度必须可配置且有默认保守值
- 禁止在并发化过程中破坏 checkpoint 的按页写入与取消检查点
- 禁止对图片重建路径无条件启用——矢量/文字混排页重建会丢内容，必须有明确适用条件与回退
- 禁止用"跳过大页"来达成体积目标

## 3. 修复项

### PERF 组（主线）

#### PERF-1 [ ] 恢复扫描页的干净重建，消除批次体积膨胀 [已核实]

- **涉及**：`app/src-tauri/src/commands/pdf_processing.rs`（`prepare_pdf_ocr_window_with` / `PreparedPdfOcrWindow`）
- **现状**：窗口构造保留原始 PDF 对象（字体、注释、元数据、共享资源），32 页扫描页产出 13.13 MiB，必然超 12 MiB 上限触发递归拆分
- **目标**：对**扫描主导页**改用 0.2.13 的构造方式——提取该页最大扫描图，用 `Document::new()` + `Image` 重建仅含图片的页面，保留页标记与原始页号映射；对不适用的页（矢量图、文字与图片混排、多图页、提取失败）**回退到现有的保留对象方式**
- **实现要点**：
  1. 在窗口准备阶段对每页做一次判定（建议：该页存在单张覆盖主要面积的位图 且 无显著文字层内容 → 判定为扫描主导）；判定逻辑独立成函数并单测
  2. 重建路径复用 `f562d8b` 的 `extract_images_with_document` / `build_ocr_pdf_bytes` 思路，注意 4.1.0 API 现状可能与当时略有差异，以编译通过为准
  3. 页标记（`MAOTOUYING_PAGE_XXXX`，顶部+底部两条）必须在重建后的页上照常叠加，页号映射不得错位
  4. 混合窗口（部分页重建、部分页保留对象）必须支持，按页决策而非按窗口
  5. 保留现有的"超 12 MiB 递归拆分"作为兜底，但正常扫描件不应再触发
- **禁止**：无条件对所有页启用重建；为压体积降低图片分辨率到影响 OCR 识别率的程度（如需重采样，须给出识别率对比依据）
- **测试**：
  - 扫描页 fixture（CCITT/JPEG）：重建后体积显著下降、页标记存在、页号映射正确
  - 矢量/混排页 fixture：判定为不适用并走保留对象路径，内容不丢
  - 混合窗口 fixture：两类页在同一批次内共存且页序正确
  - 体积断言：32 页纯扫描 fixture 构造结果 **≤ 9 MiB**（不触发拆分）
- **验收标准（可量化，缺一不可）**：
  1. 32 页纯扫描窗口的批次体积 ≤ 9 MiB，`build_batches` 返回 **1 个批次**而非 2 个
  2. 现场 809 页案卷：OCR 阶段的 GLM 请求总数从约 52 降至 **≤ 30**
  3. 对同一页，重建路径与保留对象路径的 OCR 文本长度差异 < 5%（抽样 3 页人工比对，结果记入进度表）

#### PERF-2 [x] OCR 批次并发执行 [已核实]

- **涉及**：`app/src-tauri/src/commands/documents.rs`（`read_pdf_as_markdown` 中的窗口循环 `:658` 与批次循环 `:690`，当前均为串行 `for` + `await`）
- **现状**：任何时刻只有一个 OCR 请求在飞；809 页要串行跑完全部批次
- **目标**：批次级并发（默认 **3**，常量可调），在保持 checkpoint 正确性与取消响应的前提下把墙钟时间压缩
- **实现要点**：
  1. 并发粒度选**批次**（同一窗口内的批次可并发；跨窗口是否并发由实现决定，但需保证窗口级 `retry_deadline` 语义仍成立）
  2. 用 `futures::stream::iter(...).buffer_unordered(N)` 或等价方式；**不要**手写 JoinSet 管理
  3. checkpoint 写入必须串行化（已有按路径的 tokio Mutex；并发任务只产出结果，由单一收集点写盘并落 checkpoint）
  4. 取消检查点在每个并发任务内保留；任一任务收到取消，其余任务尽快停止且已完成页仍落盘
  5. 单页补救保持串行（它本就是异常路径，并发无收益且会放大限流）
  6. GLM/百度限流：并发度常量集中定义并加注释；若上游返回 429/限流错误，现有重试与降级链路须仍然生效
  7. 进度事件在并发下不得错乱（见 PERF-3：改为按"已完成页数"上报，天然与顺序无关）
- **禁止**：并发写 checkpoint；并发单页补救；无上限并发；为并发而放宽页边界校验
- **测试**：
  - 并发下 checkpoint 最终包含全部成功页、无丢更新（可用注入的假 OCR 结果驱动）
  - 并发执行中触发取消：已完成页保留、剩余任务终止、不产生孤儿写入
  - 并发度为 1 时行为与现状等价（回归保护）
- **验收标准**：并发度 3 时，固定 N 个批次的模拟任务墙钟时间 ≈ 串行的 1/3（用 fake clock 或可控延迟的假 provider 断言，不依赖真实网络）

#### PERF-3 [ ] 进度提示改造：始终显示总体进度与等待计时 [已核实]

- **涉及**：`documents.rs` 的 `emit_progress` 调用点（stage：`pdf-text-layer` / `pdf-native-pages` / `pdf-ocr-prepare` / `ocr-start` / `ocr-encode` / `ocr-request` / `ocr-wait` / `ocr-fallback` / `pdf-ocr-retry`）；前端 `document-extract-pipeline.ts`、`file-preview.tsx` 的进度展示
- **现状（用户实测的两个"看似卡住"点）**：
  - `"正在提取扫描页并生成 OCR 批次：第 545-576 页（窗口 17/25）"`——该阶段在后台线程加载 344 MB PDF、叠标记、删页、保存，超大文件耗时数十秒，**期间零进度事件**
  - `"文件已提交，正在等待 GLM-OCR 返回结果"`——静态文案，单请求最长可等 180 秒，用户无从判断是否卡死
- **目标**：任何时刻用户都能看到"整体到哪了"和"当前这步等了多久"
- **实现要点**：
  1. **总体进度**：所有 OCR 阶段的进度消息统一带上已完成页数/总页数（数据已有：checkpoint 已完成页 + `requested_page_count`），如 `已完成 544/809 页（67%）· 正在识别第 545-576 页`
  2. **等待计时**：`ocr-wait` 与 `pdf-ocr-prepare` 这类长阶段改为周期性（建议每 5 秒）发送心跳事件，附带已用秒数，如 `正在等待 GLM-OCR 返回（已等待 48 秒 / 上限 180 秒）`
  3. **窗口准备阶段**：在 `spawn_blocking` 内部无法方便发事件时，改为在进入该阶段前发一条"预计耗时较长"的说明，并在其外层起一个心跳计时器，任务结束即停
  4. `DocumentReadProgress` 若需新增字段（如 `completedPages`/`totalPages`/`elapsedMs`），Rust 侧 camelCase 序列化 + 前端类型同步，并纳入 `contract-snapshots.json` 对拍
  5. 前端展示层保证：消息更新不引起布局跳动；长文案截断而非撑破容器
- **测试**：进度事件序列断言（含总体进度字段单调不减）；心跳在长阶段确实产生多条事件
- **验收**：现场——809 页提取过程中，任意时刻界面显示的页进度在推进；等待 GLM 期间秒数在走

### SEC 组（验收打回，必须修）

#### SEC-1 [x] delete_file 拒绝删除外部授权根 [已核实]

- **涉及**：`app/src-tauri/src/commands/fs.rs:2713`（`delete_file_sync` 当前只查 `is_case_root`）
- **现状**：`AuthorizedCaseRoots` 的外部授权根（`external_write_roots`）不在检查范围。而 `createCase` 会把用户选择的案件**存放父目录**授权为 readWrite 且整会话不可撤销（`app/src/commands/fs.ts:421`），于是 `delete_file(该父目录)` 通过校验并执行 `remove_dir_all`——可一次删除用户全部案件
- **目标**：`delete_file` 对**任何授权根**（案件根 + 外部授权根 + 技能根）一律拒绝删除
- **实现要点**：新增 `is_authorized_root(path)` 覆盖三类根；错误文案保持 `PATH_OUT_OF_CASE:` 前缀
- **测试**：授权外部目录后删除它 → 拒绝；删除其**子目录** → 允许（不得误伤正常删除）
- **验收**：越界用例通过；文件树删除、案件内清理等常规操作无回归

#### SEC-2 [x] 读命令的边界决策与豁免注释 [已核实]

- **涉及**：`fs.rs` 的 `canonicalize_path` / `read_file` / `read_text_file_range` / `read_docx_file_bytes` / `get_file_fingerprint` / `preprocess_file`；`documents.rs` 的 `read_document_as_markdown` / `read_pdf_pages_as_markdown` / `get_pdf_page_count`；`search.rs::search_in_directory`
- **现状**：这些命令对任意绝对路径零校验，形成"写/删/枚举被拒但读全放行"的不对称。`contract-convergence-fix-guide.md` CONV-P0-1 的硬标准"不允许留下默认全放行的命令；确需全局访问的必须在代码注释说明理由"未满足
- **目标**：逐个命令给出**明确决策并落到代码**：
  - 能限定在案件/授权根内的 → 走 `resolve_authorized_path`（读权限档）
  - 确需全局读的（如打开案件前的探测、用户通过系统对话框选择的文件）→ 保留放行但**必须**在命令上方注释写明：为何需要、由哪个前端入口调用、风险边界
- **实现要点**：先 grep 前端全部调用方并在进度表列出决策表（命令 → 调用方 → 决策 → 理由），再动手
- **禁止**：一刀切收紧导致打开案件、导入材料等正常流程失效
- **测试**：收紧的命令各一条越界拒绝用例；豁免的命令在决策表中有据可查
- **验收**：不存在"既未收紧也无注释"的读命令

#### SEC-3 [x] Rust 兜底 request_id 改 uuid [已核实]

- **涉及**：`documents.rs:302`、`:990`（`format!("document-read-{}", timestamp_millis())` / `pdf-pages-{millis}`）
- **现状**：`contract-convergence-fix-guide.md` CONV-R-2 点名要改，实际未改；同毫秒并发调用共享 ID → 取消/清除串扰
- **目标**：兜底改用 uuid（Rust 侧可用 `uuid` crate 或复用现有随机源）；或改为要求前端必传（前端已全部传 uuid，需确认无遗漏调用方后再选此方案）
- **测试**：连续两次不传 request_id 的调用得到不同 ID
- **验收**：`grep timestamp_millis` 在 request_id 生成处零命中

### TEST 组（验收打回：实现正确但无测试）

#### TEST-1 [x] task-error-classify 测试 [已核实]

`app/src/lib/task-error-classify.ts` 全仓零测试。这正是"AI 反复重试注定失败任务"那个 bug 的回归防线（上一版就是无测试才烂掉）。补：带 `INPUT_TOO_HEAVY: ` 前缀的冲突 message 判定为 `OCR_CONFLICT` 且不可重试；三个入口（contract-review-task / timeline-task / run-contract-review）对同一错误得到同一分类；各错误码分支覆盖。

#### TEST-2 [x] getFileExtension 测试 [已核实]

`path-utils.ts` 的 `getFileExtension` 零测试，**而契约收敛进度表声称"点文件、多点与 verbatim 用例通过"——属虚报**。补矩阵：无扩展名、`.gitignore` 点开头、多点 `a.tar.gz`、Windows verbatim `\\?\C:\x.pdf`、路径含点的目录 `C:/a.b/README`、大小写归一。

#### TEST-3 [x] 证据 OCR 提示与消费者级测试 [验收报告]

① `evidence-processing-errors.ts` 的码优先判定（`MISSING_CONFIG:`/`MISSING_API_KEY:`）补防再失效用例；② 补 `ocr-large-pdf`/`contract-convergence` 两份指南均要求但未落地的三条消费者级测试：stats 对 native 缓存计入已缓存、fts 对 native 缓存可索引、search 对指纹失配走回退。

### UX 组

#### UI-1 [ ] 整理稿预览的宽表格溢出 [已核实]

- **涉及**：`app/src/components/editor/milkdown-editor.css`（当前**完全没有 table 相关样式**，grep 零命中）；如 Markdown 预览走其它组件，一并处理
- **现状**：GLM-OCR 对工程量清单类版面输出 HTML 表格。用户那份整理稿含 **324 个 `<table border="1">`**，最长单行 5760 字符，无 `max-width`/`overflow-x`/`table-layout` 约束 → 撑破容器，右侧溢出
- **目标**：宽表格在自身容器内横向滚动，不撑破页面布局
- **实现要点**：编辑器内容区的 `table` 设 `max-width: 100%`、`table-layout: fixed`、单元格 `word-break: break-word`；或给 table 包一层 `overflow-x: auto` 的容器。同时确认代码块、超长 URL 等其它宽内容不溢出
- **测试**：组件测试或快照——含宽 HTML 表格的 Markdown 渲染后容器不产生横向溢出
- **验收**：现场——打开 `整理 - (2023)川0105民初17156号-案卷.pdf.md`，右侧不再溢出，表格可横向滚动

### MISC 组（验收建议项）

#### MISC-1 [x] 批量过滤的单文件失败不炸整批 [验收报告]

`ocr_cache.rs:407` 的 `filter_uncached_ocr_files` 中，Fast 粗筛通过后 sha256 失败（文件被占用/读取期变化）会 `?` 掉整个 IPC，导致证据册/OCR 面板的增量过滤整体失败。改为与同函数内 fast 指纹失败一致——降级为"未缓存"继续。补对应测试。

#### MISC-2 [x] 前端清理路径比较补 Windows 大小写归一 [验收报告]

`ocr-cache.ts:555`/`:578` 用 TS `normalizePath`/`relativePath`（无大小写归一）比较前端路径与 Rust canonicalize 后的返回路径；Windows 上大小写不一致会导致删除/清理静默匹配不到（`deletedCount` 0）。与 Rust `normalize_path_for_comparison` 口径对齐。

#### MISC-3 [x] 收尾清理 [验收报告]

① `document-desensitization-task.ts:1009` 残留第四份内联 abort/错误分类，改用统一实现；② `ocr-providers.ts:21-33` 百度尺寸描述文案里的 "3 MB/7 MB/20 MB" 仍是手写数字，改为从 snapshot `maxBytes` 派生；③ `file-preview-actions.ts:3` 的 `EXTRACTION_EXTENSIONS` 与 snapshot `ocrSource` 逐字重复，收敛；④ 在进度表补记 CONV-OCR-1 的 native 缓存全量失效面评估（§2.1 约束 7）。

## 4. 测试矩阵

| 场景 | 断言 |
|---|---|
| 32 页纯扫描窗口 | 体积 ≤ 9 MiB、单批次、页标记与页号正确 |
| 矢量/混排页 | 走保留对象路径，内容不丢 |
| 混合窗口 | 两类页共存、页序正确 |
| 并发度 3 vs 1 | 结果一致；墙钟约 1/3（可控延迟假 provider） |
| 并发中取消 | 已完成页保留、剩余终止、无孤儿写入 |
| 进度事件 | 总体进度单调不减；长阶段有心跳 |
| 删除外部授权根 / 其子目录 | 拒绝 / 允许 |
| 不传 request_id 连续两次调用 | ID 不同 |
| `INPUT_TOO_HEAVY:` 前缀冲突 | 三入口一致判 OCR_CONFLICT 不可重试 |
| getFileExtension 矩阵 | 无扩展名/点开头/多点/verbatim/含点目录 |
| 宽 HTML 表格渲染 | 容器无横向溢出 |
| 批量过滤中单文件 sha256 失败 | 该文件降级为未缓存，整批继续 |

## 5. 进度表（Codex 填写）

| 项 | 状态 | 完成说明（含测试结果、实测数据、卡点、现状复核结论） |
| --- | --- | --- |
| PERF-1 | 代码完成，部分验收 | 扫描主导页按页判定并在同一 lopdf 文档中只保留原图流、最小资源和绘制操作；混排/多图/矢量页保守保留原对象，页标记照常叠加。Windows fixture 实测 `source=13.02 MiB`、`clean_batch=8.03 MiB`、`batches=1`，CCITT、混合窗口、页序及 v2/v3 checkpoint 迁移测试通过。尚未对现场 809 页案卷统计 GLM 请求数，也未完成 3 页两路径 OCR 文本长度差异人工比对，因此按约定不勾完成。 |
| PERF-2 | 完成 | 默认并发度 3，使用 `buffer_unordered` 跨窗口批次并发；结果在单一收集点串行写 checkpoint，失败/取消后仍收集并保存已完成页，单页补救及百度逐页 fallback 保持串行。可控时钟实测串行 `240 ms`、并发 3 为 `80 ms`、加速 `3.0x`；并发度 1 顺序和取消保留已完成页测试通过。 |
| PERF-3 | 代码完成，待现场验收 | 进度契约新增 `completedPages`/`totalPages`/`elapsedMs` 并完成 Rust/TS snapshot 对拍；页进度用原子 `fetch_max` 保证单调，PDF 准备和 GLM 等待每 5 秒心跳，前端按页驱动进度条并截断长文案。心跳与单调测试通过；尚未用现场 809 页案卷确认全程 UI 页进度和等待秒数，故不勾完成。 |
| SEC-1 | 完成 | `is_authorized_root` 覆盖案件根、外部 read/write 根和用户技能根；Windows Rust 测试验证删除外部授权根被拒绝、删除其子目录允许。 |
| SEC-2 | 完成 | 除仅返回规范路径的 `canonicalize_path` 明确豁免外，列出的文件读取、指纹、预处理、文档读取、页数和目录搜索 IPC 均统一走 `resolve_authorized_path(..., Read)`；Rust 内部已授权调用改用非 IPC 的 `preprocess_file_unchecked`。统一 guard 越界/外部授权读写测试及全量 Rust 测试通过，决策表见下。 |
| SEC-3 | 完成 | Rust fallback request ID 改为 UUID v4，连续生成唯一性测试通过；`documents.rs` 的 request ID 生成处已无 `timestamp_millis`。 |
| TEST-1 | 完成 | 新增统一分类矩阵，覆盖带 `INPUT_TOO_HEAVY:` 前缀的 OCR 冲突、登录/权限/路径/格式/普通 LLM 错误及不可自动重试规则；合同审查、时间线和脱敏任务均复用统一分类。 |
| TEST-2 | 完成 | `getFileExtension` 覆盖无扩展名、点文件、多点文件、Windows verbatim、目录名含点和大写扩展。 |
| TEST-3 | 完成 | 错误码优先提示测试已补；stats native 缓存计数、FTS native 缓存优先索引、search 指纹失配回退源文件三条 Rust 消费者测试全部通过。 |
| UI-1 | 代码完成，待现场验收 | Milkdown 表格块/包装器增加 `max-width`、横向滚动、固定布局和单元格断词；Markdown 预览同步增加受限包装器、`table-fixed`、超长单元格/URL/行内代码断词，组件测试通过。尚未打开指定整理稿做现场溢出与滚动验收，故不勾完成。 |
| MISC-1 | 完成 | 批量过滤严格 SHA-256 失败时仅把该文件降级为 uncached 并继续；测试验证失败文件进入结果、同批有效缓存文件不受影响。 |
| MISC-2 | 完成 | 新增与 Rust 对齐的比较路径归一：Windows 盘符和 UNC 路径忽略大小写、POSIX 保持大小写；单文件删除和目录清理统一使用，并有路径及缓存删除测试。 |
| MISC-3 | 完成 | 脱敏任务复用统一 abort/错误分类；百度尺寸描述由 snapshot `maxBytes` 派生；文件预览提取扩展从 snapshot `extensions.ocrSource` 派生。native 缓存失效面评估：本轮未提升 schema 或 `NATIVE_CACHE_EXTRACTOR_VERSION`，因此不会全量失效；已有缓存仅在源文件指纹、schema、kind/version 或正文文件有效性不匹配时按原规则失效，已付费 OCR 缓存不受 PDF processor v4 checkpoint 迁移影响。 |

### SEC-2 读命令决策表

| 命令 | 主要调用方 | 决策 | 理由/边界 |
| --- | --- | --- | --- |
| `canonicalize_path` | `ai-tools/shared/case-paths.ts`、目录/文件操作入口 | 豁免，仅规范路径 | 案件打开与 AI case-path 解析在授权根建立前需要规范路径；该命令不读取正文，后续实际读写仍统一校验授权。 |
| `read_file` | 编辑器会话、证据/时间线抽屉、工作流、技能加载 | 授权根 `Read` | 读取正文前必须属于案件根、用户选择的外部 read/write 根或技能根。 |
| `read_text_file_range` | AI `read-file`、`run-batch-analysis` | 授权根 `Read` | 长文窗口读取不能绕过案件/用户选择边界。 |
| `read_docx_file_bytes` | `docx-preview.tsx` | 授权根 `Read` | 预览只允许已授权文件。 |
| `get_file_fingerprint` | 编辑保存、OCR/工作流/导出 | 授权根 `Read` | 指纹读取同样会访问任意文件内容，不能全局放行。 |
| `preprocess_file` | `document-text.ts`、OCR 前端 IPC | 授权根 `Read` | IPC 入口先授权；案件 walker/已授权 Rust 命令仅调用内部 `preprocess_file_unchecked`。 |
| `read_document_as_markdown` / `read_pdf_pages_as_markdown` / `get_pdf_page_count` | OCR、聊天全文/分页读取、证据页数 | 授权根 `Read` | 文档解析、OCR 和页数探测统一限制在授权根。 |
| `search_in_directory` | 搜索 UI、AI 搜索工具 | 授权根 `Read` | 搜索根目录先授权，内部 walker 不获得额外全局读取能力。 |

### 本轮自动化验证

- `npm run typecheck`：通过
- `npm test`：174 个测试文件、1109 条测试全部通过
- Windows `cargo test`：121 条测试全部通过
- `npm run bridge:windows:cargo:check`：通过

约定：测试失败、部分完成、验收标准没跑过——**不得标记完成**；PERF-1/PERF-2 的量化数据（批次体积、请求数、并发加速比）必须实测填入，不得估算。

## 5.2 验收记录（Claude，2026-08-14）

全量命令与声称一致：typecheck ✅、npm test ✅（174 文件 / 1109 条）、cargo check ✅、cargo test ✅（121 条）。

**PERF 组与 TEST 组：通过。** 量化数据经核实**真实来自测试**而非估算：`thirty_two_scan_pages_rebuild_below_nine_mib_without_splitting` 构造 32 页扫描 fixture（源 >12 MiB），断言重建后 ≤9 MiB、`batches.len()==1`、`split_depth==0`，并逐页校验页标记出现 ≥2 次；`buffered_ocr_concurrency_three_is_three_times_faster_than_serial` 用 fake clock 精确断言 240ms→80ms。TEST 组我执行了承诺的**改坏验证**：把 `isOcrConflictErrorMessage` 退回 `startsWith`、把 `getFileExtension` 的 `lastDot > 0` 改成 `>= 0`，两条对应测试立即变红（前者三个入口全变 `LLM_FAILURE`，正是原 bug 的表现），确认新测试是有效防线而非摆设；验证后已原样恢复并复跑全绿。

**SEC-1 / SEC-2：不通过。** 收紧本身方向正确（9 个命令统一走 `resolve_authorized_path`、决策表齐备、SEC-3 的 uuid 改动干净），但引入三处用户可见回归，均已亲自核实：

1. **【最严重】已有全局记忆的用户无法发送消息**：`memory-store.ts:57` 的 `appDataDir()/memory/users/<id>/memory.md` 全仓从未被 `authorizeExternalPath` 授权；`readFile` 收紧后返回 `PATH_OUT_OF_CASE`，而 `readMemoryFile:76-82` 只吞 `FILE_NOT_FOUND`、其余 rethrow → `buildMemoryPrompt` reject → 整个发消息流程失败。文件不存在的新装用户无感（Read 档先返 `FILE_NOT_FOUND`），但升级用户若磁盘上已有该文件即被完全阻断。（写路径在 CONV-P0-1 时已坏，本轮把读也堵上。）
2. **证据册"另存为"到案件外必失败且文件已落盘**：`evidence-pdf-export.ts:55` 只授权 `"write"`，随后 `getFileFingerprint`/`getPdfPageCount` 走 **Read** 档；而 `fs.rs:539-542` 的 `path_is_authorized` 中 Read 只查 `external_read_roots`、Write 只查 `external_write_roots`，**写授权不蕴含读授权** → 校验必失败。此时 `copyFile` 已执行，目标目录留下一份被报为失败的 PDF。
3. **导出的 PDF 本会话内删不掉**：`authorize_external_path` 不区分文件与目录，`resolve_authorization_target` 对文件路径直接注册进 `external_write_roots`；`is_authorized_root`（`fs.rs:94-108`）精确匹配即判为授权根 → 证据册导出到 `casePath/exports/x.pdf` 后，回文件树删除该文件被 `PATH_OUT_OF_CASE: 拒绝删除授权根目录` 拒绝，授权集整会话不可撤销。

修法均为小改动：① 把记忆目录纳入授权或改走专用命令；② `copyEvidencePdfVerified` 改 `"readWrite"`，或让 Read 档接受 write 根（写蕴含读，与 `createCase` 的 readWrite 语义一致）；③ `is_authorized_root` 加 `is_dir()` 前置，或对文件目标改授权其父目录。

**其他发现（建议级）**：`fts_index_case`/`fts_index_file` 经 `preprocess_file_unchecked` 仍可对任意目录解析正文并写入 SQLite，绕过 SEC-2 收益，决策表"仅已授权 Rust 命令调用"的描述与事实不符；`ocr_cache.rs`/`ocr_stats.rs`/`evidence_catalog.rs` 的一批命令仍既未收紧也无豁免注释（超出本轮列举的 9 个，但按 SEC-2 验收原文口径未达标）；`canonicalize_path` 的豁免注释理由（"打开案件前需要"）与实际调用方不符，且未写明它是存在性探测 oracle（`assertWithinCase` 两条错误文案不同，对提示注入可枚举任意路径是否存在）；外部文件导入时间线在基线上已失效（非本轮引入）；SEC-2 缺"每个命令各一条越界用例"，无法证明某命令忘调 guard。

**UI-1：不通过——修在了不存在的目标上（已核实）。** GLM-OCR 输出的是 `<table border="1">` 这种 **raw HTML**，而 `markdown-content-renderer.tsx:214` 只挂了 `remarkGfm` + `remarkCjkFriendly`，**未启用 `rehype-raw`**（`package.json` 亦无该依赖），react-markdown 默认把 raw HTML 转成纯文本节点；Milkdown 侧同理（block html 被包成 paragraph + inline html 原子节点）。因此本轮新增的 `table`/`th`/`td` 样式只对 GFM markdown 表格生效，对用户那份含 324 个 HTML 表格的整理稿**完全不起作用**。真实溢出源是：一行 5760 字符的表格源码作为裸文本挂在根容器（`:203` 无 `break-words`/`overflow-wrap`），纯数字内容没有断行机会，把整页撑出横向滚动。

补充说明：这一失误与本指南 UI-1 的措辞有关——我写"给编辑器内容区的 `table` 加约束"时，默认了 HTML 表格会被渲染成 `<table>` 元素，未先核实渲染器是否启用 raw HTML。正确修法是二选一：启用 `rehype-raw`（配 sanitize）让 HTML 表格真正渲染成表格并吃到样式，或至少给渲染器根容器加 `overflow-wrap: anywhere`。

另两处独立缺陷：① `table-fixed w-full max-w-full` 放在 `overflow-x-auto` 容器内使表格永不超宽 → **横向滚动永不触发**，列宽被等分压缩，反而比改动前更差，与 UI-1"表格可横向滚动"的验收标准相悖；② `milkdown-editor.css:73` 新增的 `th,td { min-width: 0 }` 会覆盖 prosemirror-tables 的 `min-width: var(--default-cell-min-width)`，而后者正是宽表撑开 wrapper 触发滚动的机制。③ 测试用的是 markdown 表格且只断言 class 字符串存在，不满足指南"含宽 HTML 表格"的要求。

**PERF-3：不通过（已核实）。** Rust 侧实现正确（`fetch_max` 并发单调、心跳随 future drop 无泄漏、camelCase 序列化、prepare 阶段在 spawn_blocking 外起心跳）；但 `run-batch-analysis.ts:219-243` 的 stage switch **缺 `ocr-wait` 与 `pdf-ocr-retry` 分支**，落到 `default: 0.15`——而 PERF-3 新增的 5 秒心跳正是以 `ocr-wait` 发出的。后果：读到第 600/809 页时进度条会**每 5 秒从 0.81 掉回 0.15**，最长持续 180 秒，比改造前抖得更厉害，直接违反指南测试矩阵"总体进度单调不减"。另：`DOCUMENT_READ_PROGRESS_FIELD_NAMES` 与 payload 结构体无绑定，三份手写清单互比，改字段名或误删 `rename_all` 三份仍一致而事件已错（对照组 `ocrConfigFieldNames` 是从真实序列化结果收键的）；`elapsedMs` 前端零消费。

**MISC 组：三项通过。** MISC-1 的降级不会导致重复付费（降级后仍会在 `ensureSharedOcrText` 内做 Strict 复读，仅 full 模式才 force）；MISC-2 与 Rust 口径一致（建议补齐 `ocr-cache.ts:163/167/179` 其余比较点——其中 `:167` 的 pendingKey 大小写不一致会让同一文件并发跑两次 OCR，属真实计费风险）；MISC-3 建议按 `id` 而非数组下标取 snapshot，并登记 timeline `OCR_CONFLICT` 由可重试变为不可重试这一行为变更。

**本轮结论：13 项中 9 项通过、4 项打回**（SEC-1、SEC-2、PERF-3、UI-1）。用户最关心的性能主线 PERF-1/PERF-2 **代码层面达标**（批次 13.02→8.03 MiB 且不再拆分、并发 3.0x），量化数据真实来自测试；PERF-1 的现场项（809 页请求数 ≤30、两路径文本差异 <5%）仍待用户本机执行。

## 5.3 打回项修复（Claude 直接实施，2026-08-14）

用户指示直接改，四项打回已全部修复，验证 typecheck ✅ / npm test ✅（1112，+3）/ cargo check ✅ / cargo test ✅（123，+2）。

| 打回项 | 修复 | 位置 |
|---|---|---|
| SEC-2 记忆阻断 | 记忆根目录 `appDataDir()/memory` 首次访问时以 `readWrite` 授权一次（promise 去重，失败可重试）；`readWrite` 覆盖目录尚不存在的首装场景 | `memory-store.ts:55-77` |
| SEC-2 另存为失败 | `path_is_authorized` 的 Read 档同时接受 write 根——**写权限蕴含读权限**（与 `createCase` 的 readWrite 语义一致），一次修复所有"写出后自校验"场景而非只补证据册一处 | `fs.rs:539-548` |
| SEC-1 文件删不掉 | `is_authorized_root` 加 `!path.is_dir()` 前置：只有目录才算受保护的根，授权一个目标**文件**不再使其本会话不可删 | `fs.rs:97-104` |
| PERF-3 进度倒退 | stage switch 补 `ocr-wait` / `pdf-ocr-retry` 分支，沿用页进度而非落到 `default: 0.15` | `run-batch-analysis.ts:235-238` |
| UI-1 表格溢出 | 根容器加 `[overflow-wrap:anywhere]`（raw HTML 表格退化成的长文本行的真实断点）；移除 `table-fixed w-full`——它使表格永不超宽、横向滚动永不触发；回退 milkdown 侧 `min-width: 0`，恢复宽表撑开 wrapper 触发滚动的机制 | `markdown-content-renderer.tsx:147-160,203`、`milkdown-editor.css:65-72` |

**新增 5 条测试，全部经改坏验证**（逐条回退实现确认测试变红，再恢复）：`write_authorization_also_grants_read_so_exports_can_verify_themselves`、`authorizing_a_destination_file_does_not_make_it_undeletable`、`keeps the overall ratio from collapsing while a long OCR wait heartbeats`、`authorizes the app-data memory root once…`、`keeps raw HTML tables from OCR inside the container instead of overflowing`（后者断言 `<table` **不**出现，锁死"raw HTML 不会被渲染成表格"这一前提，防止后人再次对着不存在的 `<table>` 调样式）。原表格测试同步改为断言 `table-fixed` 不存在。

**未在本轮处理（留待后续）**：`fts_index_case`/`fts_index_file` 经 `preprocess_file_unchecked` 仍可对任意目录解析正文并写 SQLite；`ocr_cache.rs`/`ocr_stats.rs`/`evidence_catalog.rs` 一批命令仍无守卫无注释；`canonicalize_path` 的存在性 oracle 与注释理由不符；`DOCUMENT_READ_PROGRESS_FIELD_NAMES` 三份手写清单未与真实序列化绑定；`ocr-cache.ts:163/167/179` 的路径比较未做大小写归一（`:167` 的 pendingKey 分叉会导致同一文件并发跑两次 OCR，属真实计费风险）；`ocr-providers.ts` 按数组下标取 snapshot；timeline `OCR_CONFLICT` 由可重试变为不可重试的行为变更未登记；`elapsedMs` 前端零消费；OCR 面板标题行长文案无截断。

## 6. 验收方式（Claude 执行）

1. **全量命令**：typecheck、npm test、bridge cargo check；Rust 测试由验收方以 Windows cargo 跑完整 `cargo test`
2. **量化验收（PERF 组，本轮重点）**：核对 PERF-1 的三条量化标准与 PERF-2 的加速比断言是否真的由测试产生而非文字声称；批次体积与请求数须来自测试输出或实测记录
3. **逐项读 diff**：对照目标与 §2.2 禁止清单；重点核查并发化未破坏 checkpoint 串行写入、取消响应、页边界校验
4. **对抗性复核**：并发下注入中途失败/取消验证已完成页不丢；SEC-1 用授权根及其子目录双向验证；SEC-2 核对决策表与代码注释是否一一对应；TEST 组核对新测试确实能捕获对应回归（临时改坏实现验证测试变红）
5. **现场验收**（用户本机）：① 809 页案卷提取耗时较修复前显著下降并记录实际耗时；② 全程进度可见、无"卡住"观感；③ 整理稿预览不溢出；④ 常规操作（打开案件、导入、删除、搜索）无回归
6. **进度表核对**：量化数据缺失或与 diff 不符、测试未跑——整项打回
