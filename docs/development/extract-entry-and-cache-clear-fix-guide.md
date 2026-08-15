# 提取入口与缓存清理修复指南（交 Codex 执行）

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收以 `AGENTS.md` 和用户当前指令为准。
>
> - 基线：分支 `llm-kernel-hardening` @ `7f290fb`
> - 执行者：Codex；验收者：Claude（**开工前先读第 5 章**）
> - 标注：`[已核实]` = 验收者已读过对应代码

## 1. 背景：两个问题同源

用户点"清除缓存"后重新"提取正文"，发现**什么都没重跑**。排查确认这不是删除失败，而是三层缓存里只清了中间一层：

| 层级 | 位置 | 当前"清除缓存"是否清理 | 命中后的效果 |
|---|---|---|---|
| 第 0 层 | `drafts/整理稿/整理 - X.md` | ❌ 不清 | **直接返回旧稿，整条链路都不进入** |
| 中间层 | `.zhenguo/ocr/<相对路径>.txt` + `.meta.json` | ✅ 清了 | 跳过 OCR/解析 |
| 底层 | `.zhenguo/pdf-processing/<相对路径>.pdf.json`（逐页 OCR 断点） | ❌ 不清 | 跳过真实 OCR 请求，从断点重建正文 |

而 `canReuseOrganizedDraft`（`document-extract-pipeline.ts:148`）**只校验整理稿自身元数据与源文件指纹，完全不检查下层缓存是否存在** [已核实]。所以清掉中间层后，第 0 层照样命中——用户视角就是"清除缓存是个假动作"。

两个修复项因此是配套的：**FIX-A** 让用户能显式发起"重新提取"（绕过第 0 层），**FIX-B** 让"清除缓存"真正清到底层。任一单独做都不能解决用户的问题。

## 2. 硬约束与禁止

1. **整理稿是用户产出物**：`drafts/整理稿/*.md` 可能已被用户手工编辑。清除缓存**不得删除或覆盖**它；只有用户显式点"重新提取"才允许重写
2. **删除底层 checkpoint 会产生真实费用**：清掉 `.zhenguo/pdf-processing` 后重新提取会重新调用 GLM/百度 OCR。UI 必须在确认前明确告知，不得静默删除
3. 删除范围严格限定在当前案件目录内，复用既有的案件边界校验；不得因为清理逻辑绕过 `path_guard`
4. 不得删除非本功能产生的文件（`.zhenguo` 下还有 evidence-book、timeline、search.db 等，均不在清理范围）
5. Rust 改动走 Windows 桥；提交等用户指令
6. 测试失败、部分完成——不得标记完成

**禁止**：为"让清除看起来有效"而删除整理稿；把 checkpoint 删除做成默认勾选项；用通配符批量删除 `.zhenguo` 下的目录。

## 3. 修复项

### FIX-A [ ] 已有整理稿时改为"重新提取"，并提供预览入口 [已核实]

- **涉及**：`app/src/components/editor/file-preview.tsx`（`workspaceAction` 按钮区 `:272-290`、`getExtractButtonLabel()`、`handleExtract()`、已有的 `openGeneratedDraft()` `:147`）
- **现状**：无论有没有整理稿，按钮一律显示"提取正文"；点击后走 `reuseExisting: true`（`:202`），有整理稿就直接打开旧稿——用户无法从这里发起重跑
- **目标行为**：
  1. **检测**当前文件是否已有整理稿：路径用现成的 `buildDocumentDraftPath(casePath, filePath)`（`@/lib/ocr-draft`），存在性用 `fileExists`。结果需随文件切换与提取完成而刷新
  2. **有整理稿时**：按钮文案/`aria-label`/`tooltip` 改为"重新提取"，点击走 `reuseExisting: false`，强制跳过第 0 层缓存重跑整条链路
  3. **有整理稿时**在其旁边**增加一个预览按钮**（建议 `Eye` 图标，lucide-react 已在用），`aria-label`/`tooltip` 为"查看整理稿"，点击直接打开已存在的 MD——复用现成的 `openGeneratedDraft(path, content)`（读文件内容后调用即可，它已处理 `openFileTab` + `setFileContent`）
  4. **无整理稿时**：保持现状（单个"提取正文"按钮，`reuseExisting: true`），不显示预览按钮
- **实现要点**：
  - 存在性检测是异步的，要避免闪烁：检测未完成前按钮保持现状而不是先渲染错的文案
  - 检测失败（IO 异常）时按"无整理稿"降级处理，不要阻断按钮可用性
  - 提取任务运行中（`activeTask?.status === "running"`）时两个按钮的禁用逻辑与现状一致
  - 文案在窄工具栏里要能放下；`workspaceHeader` 与非 header 两种布局都要覆盖
- **禁止**：把"重新提取"做成二次确认弹窗（用户明确要一键重跑）；预览按钮改写文件
- **测试**：① 有整理稿 → 渲染"重新提取" + 预览按钮，点击提取时传入 `reuseExisting: false` ② 无整理稿 → 只有"提取正文"，传入 `reuseExisting: true` ③ 点击预览调用 `openFileTab` 且不触发任何写入
- **验收**：对一个已有整理稿的 PDF，按钮显示"重新提取"，点预览能打开 MD，点重新提取会真正重跑

### FIX-B [ ] "清除缓存"同时清理中间层与底层 [已核实]

- **涉及**：`app/src/lib/ocr-cache.ts`（`clearGlobalOcrCacheForDirectory` `:614`、`listGlobalOcrCacheEntriesForDirectory` `:592`、`countGlobalOcrCacheEntriesForDirectory` `:605`）、`app/src/stores/ocr-cache-store.ts`（`clearCacheForDir` `:287`）、`app/src/components/ocr-cache/ocr-cache-panel.tsx`（确认对话框与 toast）
- **现状**：只删 `.zhenguo/ocr` 下的 `.txt` + `.meta.json`；`.zhenguo/pdf-processing/*.json` 完全不动，导致重新提取时 OCR 阶段整批命中断点、不发一次真实请求
- **目标行为**：
  1. 清理范围扩展为**两层**：`.zhenguo/ocr/<相对路径>.txt` + `.meta.json`（现有）**与** `.zhenguo/pdf-processing/<相对路径>.pdf.json`（新增）
  2. 与现有逻辑一致地按**目录范围**过滤（复用 `isPathWithinDirectory` 的口径），只清当前选中目录范围内的条目
  3. 计数与文案同口径：确认对话框显示的数量必须等于实际删除量，并**分别列出**两类（例：`将清除该目录范围内的正文缓存 N 项、OCR 断点 M 项`）
  4. **确认对话框必须明确警告费用**：清除 OCR 断点后重新提取需重新调用 OCR 服务并产生费用。这是本项最重要的 UI 要求
  5. 整理稿（`drafts/整理稿`）**仍然不在清理范围**——它由 FIX-A 的"重新提取"覆盖
- **实现要点**：
  - 底层 checkpoint 的路径规则见 `pdf_processing.rs:388 checkpoint_path`：`<case>/.zhenguo/pdf-processing/<相对路径>.pdf.json`（相对路径与源文件一致，扩展名后追加 `.json`）[已核实]
  - 枚举方式与现有 `.zhenguo/ocr` 的做法保持一致（`listDirectory` 递归 + 相对路径还原），不要新写一套路径解析
  - 孤儿文件（源文件已删除）也应被清理，与现有 `clearInvalidGlobalOcrCacheForDirectory` 的语义不冲突即可
  - `.meta.json.bak` 这类备份残留目前不在清理范围，会长期堆积——顺带纳入或在进度表说明取舍
- **禁止**：删除 `.zhenguo` 下与本功能无关的任何文件；跳过案件边界校验
- **测试**：目录内造 ① 正文缓存 ② 对应 checkpoint ③ 目录范围外的同类文件 ④ 孤儿 checkpoint → 清除后前两类与孤儿被删、范围外未动、返回计数正确且与对话框展示一致
- **验收**：清除后重新提取，OCR 阶段确实重新发起请求（可通过进度提示中出现"正在识别 PDF 第 X-Y 页"判断）

### FIX-C [ ] 面板文案与清理口径对齐 [建议]

`ocr-cache-panel.tsx` 底部当前写"统计只读取文件元数据；实际使用缓存时仍会校验完整 SHA-256"。清理范围扩大后，补一句说明三层缓存的关系与整理稿不在清理范围内，避免用户再次困惑。

---

## 3.1 OCR 入口统一化（追加，2026-08-15）

### 背景：哪些差异是分层，哪些是遗漏 [已核实]

三个入口（聊天 `read_file`、聊天全文分析、按钮"提取正文"）最终都进同一个 `read_pdf_as_markdown`（`documents.rs:701`），**缓存、checkpoint、引擎路由、GLM 节流窗口、checkpoint 路径锁均已共享**。以下差异属于**正当分层，禁止统一**：

| 差异 | 保留理由 |
|---|---|
| 页窗口 20 / 12 / 整文件 | 聊天里问"第 50 页写了什么"若按整文件 OCR，需等数十分钟并产生大额费用，功能不可用 |
| partial 容忍度 | `AGENTS.md` 明文规定：`read_file` 只用于按需窗口读取，不得声称完整覆盖；全文分析与提取正文必须完整 |
| 单页补救做不做 | 上一条的必然衍生 |
| 聊天 330 秒超时 vs 后台任务无超时 | 交互式响应性 vs 后台跑完 |

**真正需要统一的是"抢占上游资源的规则"，不是"怎么用"。** 以下四项为实现遗漏，无正当理由。

### FIX-D [ ] GLM 并发上限改为全局信号量 [已核实，最高优先]

- **涉及**：`app/src-tauri/src/commands/documents.rs`（`OCR_BATCH_CONCURRENCY` `:49`、`request_glm_ocr_bytes`、已有的 `GLM_NEXT_REQUEST_AT` 全局节流 `:201`）
- **现状**：`OCR_BATCH_CONCURRENCY = 2` 限制的是**单次 `read_pdf_as_markdown` 调用内部**的批次并发，而上游配额是**账户级**的。提取正文（2）与聊天读文件（2）同时进行时实际并发为 4，超过智谱 GLM-OCR 的并发上限 2。目前仅靠 `GLM_MIN_REQUEST_INTERVAL_MS = 400` 的全局最小间隔兜底——能缓解突发，但不是硬保证
- **目标行为**：GLM-OCR 的**在途请求总数**由全局信号量约束，不论有多少入口、多少次并发调用
- **实现要点**：
  1. 新增全局 `static GLM_OCR_PERMITS: Semaphore`（`tokio::sync::Semaphore::const_new`，许可数 = 上游并发上限 2，常量集中定义并注明来源）
  2. 在 `request_glm_ocr_bytes` 真正发出请求前 acquire、请求结束（含错误与超时路径）释放——用 RAII guard，**不要手工 release**，避免出错路径漏还许可导致永久饿死
  3. **acquire 必须可取消**：与现有 `wait_until_document_cancelled` 组合（`tokio::select!`），否则用户取消后任务仍卡在等许可
  4. 保留 `OCR_BATCH_CONCURRENCY` 作为**单任务内**的并发上限（防止单个大文件独占全部许可），与全局信号量并存、语义分工在注释中写明
  5. 百度侧已有全局节流（`baidu_ocr.rs` 的 `BAIDU_SYNC_MIN_INTERVAL_MS` + QPS 退避，经 `runtime()` 静态共享），本项**不动百度**；若后续也要许可制，另立项
- **禁止**：把许可数做成"每任务"；用 `try_acquire` 失败即报错（应当等待）；在持有许可期间做 base64 编码等 CPU 工作（应只覆盖网络往返）
- **测试**：① 许可数为 2 时，并发发起 4 个模拟请求，任意时刻在途不超过 2（用可控延迟的假请求 + 计数器断言峰值）② 取消时等待许可的任务能及时退出 ③ 请求返回错误后许可被归还（连续多轮不会耗尽）
- **验收**：`grep` 确认所有 GLM 请求出口都经过许可；上述三条测试通过

### FIX-E [ ] `best_effort` 改为显式参数 [已核实]

- **涉及**：`documents.rs:737` `let best_effort = page_range.is_some();`，及 `read_document_as_markdown` / `read_pdf_pages_as_markdown` 两个命令入口
- **现状**："缺页时是否容忍不补救"这一语义靠"调用方有没有传页范围"反推。今天恰好等价，但这是巧合而非契约：**将来任何人给"提取正文"加一个页范围参数，它会静默变成 best-effort、不再补救缺页，且没有任何测试会红**
- **目标行为**：由调用方显式声明，语义与页范围解耦
- **实现要点**：
  1. `read_pdf_as_markdown` 增加显式入参（如 `best_effort: bool`），删除由 `page_range` 反推的写法
  2. **保持当前行为不变**：`read_document_as_markdown` 传 `false`（补救缺页）；`read_pdf_pages_as_markdown` 传 `true`（不补救）。本项只做显式化，**不得顺手改变任何入口的实际行为**
  3. 若前端需要控制（如让全文分析也补救缺页），可预留 IPC 参数但默认值必须与现状一致；改变默认值属于行为变更，需单独立项
- **测试**：同一份 fixture 下 `best_effort=false` 会触发单页补救、`true` 不触发；两个命令入口传入的值与现状一致（防止显式化时写反）
- **验收**：`grep "page_range.is_some()"` 在 best_effort 语义处零命中

### FIX-F [ ] 聊天路径纳入统一 OCR 运行登记（只登记，不互斥）[已核实]

- **涉及**：`app/src/lib/ai-tools/read-file.ts`、`app/src/lib/ocr-cache.ts` 的 `beginSharedOcrBatch`/`finishSharedOcrBatch`/`getActiveSharedOcrBatch`、`app/src/components/ocr-cache/ocr-cache-panel.tsx`
- **现状**：`beginSharedOcrBatch` 仅在 `evidence-book-store:699` 与 `ocr-cache-store:345` 两处调用；聊天 `read_file` 直接 invoke 后端，完全绕过。数据正确性由 Rust 侧 checkpoint 路径锁保障（不会写坏），但**上游配额被共享而彼此不可见**，用户也无从知道"AI 正在后台读某个 PDF"
- **目标行为**：聊天触发的 OCR 也登记到同一份运行状态，**但不参与互斥**
- **实现要点**：
  1. **明确设计决策：只登记不阻塞**。聊天是交互式的，让 AI 工具卡在互斥锁上会造成对话假死；真正的资源保护由 FIX-D 的全局信号量承担。登记的价值是**可见性与诊断**
  2. 因此需要区分两种登记：现有的"独占批处理"（证据册 / OCR 面板，互斥）与新增的"后台读取"（聊天，不互斥）。可给 `SharedOcrBatchHandle` 加类型标记，或另设轻量登记表——**不要把聊天塞进现有的互斥集合**，否则会让证据册任务被聊天阻塞
  3. OCR 面板可展示"AI 正在读取 X"，但不得因此禁用面板按钮
  4. 登记必须在所有退出路径（成功、失败、取消、超时）注销，复用既有 `batch-lifecycle` 的释放句柄模式
- **禁止**：让聊天读取阻塞证据册/面板任务；让面板任务阻塞聊天
- **测试**：① 聊天读取期间，面板任务仍可启动（不互斥）② 登记在超时/取消路径也被注销 ③ 证据册与面板之间的既有互斥行为不变
- **验收**：既有互斥测试全绿；新增"聊天登记不阻塞"用例

### FIX-G [ ] GLM 并发上限纳入跨语言 snapshot [建议]

`contract-snapshots.json` 已收录 `ocrTimeouts`（含 `chatTimeoutMs` 与 Rust 窗口预算的关系断言，`contract-snapshots.test.ts:58-61`）[已核实]，但**并发上限不在其中**——而这正是本轮限流事故的根因。建议把 GLM 并发上限（2，来源：智谱开放平台）写入 snapshot，Rust 侧断言 `OCR_BATCH_CONCURRENCY` 与信号量许可数均不超过它。这样上游调整限额时只需改一处，且任何一侧偷偷调高都会让测试变红。

## 4. 测试矩阵

| 场景 | 断言 |
|---|---|
| 有整理稿 | 按钮为"重新提取"、存在预览按钮、提取传 `reuseExisting: false` |
| 无整理稿 | 按钮为"提取正文"、无预览按钮、传 `reuseExisting: true` |
| 点击预览 | 打开对应 MD，无任何文件写入 |
| 清除缓存 | 正文缓存与 checkpoint 均被删；目录范围外未受影响 |
| 清除计数 | 对话框数字 == 实际删除量，且两类分别列出 |
| 清除后重新提取 | OCR 阶段重新发起请求，而非命中断点 |
| 整理稿 | 清除缓存后仍然存在，未被删除或覆盖 |
| 并发 4 个模拟 GLM 请求 | 任意时刻在途 ≤ 2（全局许可峰值断言） |
| 等待许可期间取消 | 及时退出，不卡在 acquire |
| 请求失败后连续多轮 | 许可被归还，不会逐渐耗尽 |
| `best_effort` 两种取值 | false 触发单页补救、true 不触发；两个命令入口取值与现状一致 |
| 聊天读取进行中 | 面板/证据册任务仍可启动；既有互斥行为不变 |
| 聊天读取超时/取消 | 运行登记被注销，不残留 |
| 并发上限被调高 | snapshot 对拍测试变红 |

## 5. 验收方式（Claude 执行）

1. **全量命令**：`npm run typecheck`、`npm test`、`npm run bridge:windows:cargo:check`；Rust 侧由验收方以 Windows cargo 跑 `cargo test`
2. **改坏验证**：FIX-A/FIX-B 的新测试须逐条回退实现确认变红
3. **逐项读 diff**：核对 §2 硬约束，重点确认整理稿未被删除、清理未越出案件边界、费用警告确实出现在确认对话框而非仅写在文档里
4. **口径一致性**：确认对话框计数、toast 计数、实际删除量三者一致（这是上一轮遗留过的同类问题）
5. **统一化项的专项核查**：FIX-D 需确认许可覆盖**所有** GLM 出口且用 RAII 归还（人为在错误路径注入失败，验证许可不泄漏）；FIX-E 需确认两个命令入口的取值与改动前**行为一致**（这是显式化，不是行为变更）；FIX-F 需确认聊天登记**没有**被塞进互斥集合
6. **现场验收**（用户执行）：① 对已有整理稿的文件确认按钮文案与预览可用 ② 清除缓存后重新提取，确认 OCR 真的重跑 ③ 确认整理稿未被误删 ④ 提取正文进行中同时在聊天里让 AI 读另一个 PDF，确认两者都能完成且不触发限流

## 6. 进度表（Codex 填写）

| 项 | 状态 | 完成说明（含测试结果、卡点） |
| --- | --- | --- |
| FIX-A | 未开始 | |
| FIX-B | 未开始 | |
| FIX-C | 未开始 | |
| FIX-D | 未开始 | |
| FIX-E | 未开始 | |
| FIX-F | 未开始 | |
| FIX-G | 未开始 | |

**开工前提**：FIX-D 会改动 OCR 的并发与许可控制。**动手前先确认没有正在运行的 OCR 任务**（用户可能正在跑大文件验收），否则会干扰其结果；FIX-A~C 与 FIX-D~G 互不依赖，可分批提交。
