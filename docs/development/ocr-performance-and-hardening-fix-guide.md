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

#### PERF-2 [ ] OCR 批次并发执行 [已核实]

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

#### SEC-1 [ ] delete_file 拒绝删除外部授权根 [已核实]

- **涉及**：`app/src-tauri/src/commands/fs.rs:2713`（`delete_file_sync` 当前只查 `is_case_root`）
- **现状**：`AuthorizedCaseRoots` 的外部授权根（`external_write_roots`）不在检查范围。而 `createCase` 会把用户选择的案件**存放父目录**授权为 readWrite 且整会话不可撤销（`app/src/commands/fs.ts:421`），于是 `delete_file(该父目录)` 通过校验并执行 `remove_dir_all`——可一次删除用户全部案件
- **目标**：`delete_file` 对**任何授权根**（案件根 + 外部授权根 + 技能根）一律拒绝删除
- **实现要点**：新增 `is_authorized_root(path)` 覆盖三类根；错误文案保持 `PATH_OUT_OF_CASE:` 前缀
- **测试**：授权外部目录后删除它 → 拒绝；删除其**子目录** → 允许（不得误伤正常删除）
- **验收**：越界用例通过；文件树删除、案件内清理等常规操作无回归

#### SEC-2 [ ] 读命令的边界决策与豁免注释 [已核实]

- **涉及**：`fs.rs` 的 `canonicalize_path` / `read_file` / `read_text_file_range` / `read_docx_file_bytes` / `get_file_fingerprint` / `preprocess_file`；`documents.rs` 的 `read_document_as_markdown` / `read_pdf_pages_as_markdown` / `get_pdf_page_count`；`search.rs::search_in_directory`
- **现状**：这些命令对任意绝对路径零校验，形成"写/删/枚举被拒但读全放行"的不对称。`contract-convergence-fix-guide.md` CONV-P0-1 的硬标准"不允许留下默认全放行的命令；确需全局访问的必须在代码注释说明理由"未满足
- **目标**：逐个命令给出**明确决策并落到代码**：
  - 能限定在案件/授权根内的 → 走 `resolve_authorized_path`（读权限档）
  - 确需全局读的（如打开案件前的探测、用户通过系统对话框选择的文件）→ 保留放行但**必须**在命令上方注释写明：为何需要、由哪个前端入口调用、风险边界
- **实现要点**：先 grep 前端全部调用方并在进度表列出决策表（命令 → 调用方 → 决策 → 理由），再动手
- **禁止**：一刀切收紧导致打开案件、导入材料等正常流程失效
- **测试**：收紧的命令各一条越界拒绝用例；豁免的命令在决策表中有据可查
- **验收**：不存在"既未收紧也无注释"的读命令

#### SEC-3 [ ] Rust 兜底 request_id 改 uuid [已核实]

- **涉及**：`documents.rs:302`、`:990`（`format!("document-read-{}", timestamp_millis())` / `pdf-pages-{millis}`）
- **现状**：`contract-convergence-fix-guide.md` CONV-R-2 点名要改，实际未改；同毫秒并发调用共享 ID → 取消/清除串扰
- **目标**：兜底改用 uuid（Rust 侧可用 `uuid` crate 或复用现有随机源）；或改为要求前端必传（前端已全部传 uuid，需确认无遗漏调用方后再选此方案）
- **测试**：连续两次不传 request_id 的调用得到不同 ID
- **验收**：`grep timestamp_millis` 在 request_id 生成处零命中

### TEST 组（验收打回：实现正确但无测试）

#### TEST-1 [ ] task-error-classify 测试 [已核实]

`app/src/lib/task-error-classify.ts` 全仓零测试。这正是"AI 反复重试注定失败任务"那个 bug 的回归防线（上一版就是无测试才烂掉）。补：带 `INPUT_TOO_HEAVY: ` 前缀的冲突 message 判定为 `OCR_CONFLICT` 且不可重试；三个入口（contract-review-task / timeline-task / run-contract-review）对同一错误得到同一分类；各错误码分支覆盖。

#### TEST-2 [ ] getFileExtension 测试 [已核实]

`path-utils.ts` 的 `getFileExtension` 零测试，**而契约收敛进度表声称"点文件、多点与 verbatim 用例通过"——属虚报**。补矩阵：无扩展名、`.gitignore` 点开头、多点 `a.tar.gz`、Windows verbatim `\\?\C:\x.pdf`、路径含点的目录 `C:/a.b/README`、大小写归一。

#### TEST-3 [ ] 证据 OCR 提示与消费者级测试 [验收报告]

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

#### MISC-1 [ ] 批量过滤的单文件失败不炸整批 [验收报告]

`ocr_cache.rs:407` 的 `filter_uncached_ocr_files` 中，Fast 粗筛通过后 sha256 失败（文件被占用/读取期变化）会 `?` 掉整个 IPC，导致证据册/OCR 面板的增量过滤整体失败。改为与同函数内 fast 指纹失败一致——降级为"未缓存"继续。补对应测试。

#### MISC-2 [ ] 前端清理路径比较补 Windows 大小写归一 [验收报告]

`ocr-cache.ts:555`/`:578` 用 TS `normalizePath`/`relativePath`（无大小写归一）比较前端路径与 Rust canonicalize 后的返回路径；Windows 上大小写不一致会导致删除/清理静默匹配不到（`deletedCount` 0）。与 Rust `normalize_path_for_comparison` 口径对齐。

#### MISC-3 [ ] 收尾清理 [验收报告]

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
| PERF-1 | 未开始 | |
| PERF-2 | 未开始 | |
| PERF-3 | 未开始 | |
| SEC-1 | 未开始 | |
| SEC-2 | 未开始 | |
| SEC-3 | 未开始 | |
| TEST-1 | 未开始 | |
| TEST-2 | 未开始 | |
| TEST-3 | 未开始 | |
| UI-1 | 未开始 | |
| MISC-1 | 未开始 | |
| MISC-2 | 未开始 | |
| MISC-3 | 未开始 | |

约定：测试失败、部分完成、验收标准没跑过——**不得标记完成**；PERF-1/PERF-2 的量化数据（批次体积、请求数、并发加速比）必须实测填入，不得估算。

## 6. 验收方式（Claude 执行）

1. **全量命令**：typecheck、npm test、bridge cargo check；Rust 测试由验收方以 Windows cargo 跑完整 `cargo test`
2. **量化验收（PERF 组，本轮重点）**：核对 PERF-1 的三条量化标准与 PERF-2 的加速比断言是否真的由测试产生而非文字声称；批次体积与请求数须来自测试输出或实测记录
3. **逐项读 diff**：对照目标与 §2.2 禁止清单；重点核查并发化未破坏 checkpoint 串行写入、取消响应、页边界校验
4. **对抗性复核**：并发下注入中途失败/取消验证已完成页不丢；SEC-1 用授权根及其子目录双向验证；SEC-2 核对决策表与代码注释是否一一对应；TEST 组核对新测试确实能捕获对应回归（临时改坏实现验证测试变红）
5. **现场验收**（用户本机）：① 809 页案卷提取耗时较修复前显著下降并记录实际耗时；② 全程进度可见、无"卡住"观感；③ 整理稿预览不溢出；④ 常规操作（打开案件、导入、删除、搜索）无回归
6. **进度表核对**：量化数据缺失或与 diff 不符、测试未跑——整项打回
