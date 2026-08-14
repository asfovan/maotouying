# 契约收敛与重复实现清理专项修复指南（交 Codex 执行）

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收以 `AGENTS.md` 和用户当前指令为准。
>
> - 排查基线：分支 `llm-kernel-hardening` 工作树（`aca68c9` + 未提交的超大 PDF 专项改动），2026-08-14
> - 起因：9 页笔录"提取正文"成功但 OCR 面板"已缓存"显示 0。根因是 `NATIVE_CACHE_EXTRACTOR_VERSION`（`maotouying-2`）只存在于前端，Rust 统计侧仍要求 `maotouying-1`。顺藤摸瓜做了全仓普查，确认"同一契约多处实现、各自为政"是系统性问题，用户决定**全部收敛**
> - 执行者：Codex；验收者：Claude（**开工前先读第 6 章验收方式**）
> - 每个修复项标注了信息来源：`[已核实]` = 验收者逐行核实过的事实；`[普查]` = 普查代理报告——**开工时必须先用当前代码复核现状再动手**，行号可能漂移，若现状与描述不符先在进度表记录再决策
> - 状态标记：完成一项把 `[ ]` 改 `[x]` 并在第 5 章进度表登记
> - 与既有文档的关系：`ocr-fix-guide.md`（FIX-1~14）与 `ocr-large-pdf-and-coverage-fix-guide.md`（FIX-LPDF/COVERAGE 系列）已完成代码验收，本文不重复实施；后者的 §8.2 现场验收独立跟踪

## 1. 结论摘要与问题全景

普查覆盖三个维度，各自的完整发现：

### 1.1 OCR 正文缓存：同一份文件，5 处实现，4 种口径 [已核实]

缓存实体是 `<案件>/.zhenguo/ocr/<相对路径>.txt` + `.txt.meta.json`。读取/校验/路径构造的实现分布：

| # | 位置 | 用途 | 口径 | 状态 |
|---|---|---|---|---|
| 1 | `ocr-cache.ts` `isValidCacheMetadata` | 前端读缓存/增量过滤 | schema + 路径 + **版本按 kind 分派** + 指纹含 sha256 + backend 子集 | ✅ 唯一正确 |
| 2 | `ocr_stats.rs` `cache_is_valid` | 面板"已缓存"统计 | 版本不分 kind + size/mtime（无 sha256，有意取舍）+ backend 子集 | ❌ native 缓存判无效 → 用户报告的"已缓存 0" |
| 3 | `fts.rs` `read_global_ocr_cache` | 全文搜索**索引** | 版本不分 kind + 全量 sha256、**无 backend 校验** | ❌ native 文档进不了搜索索引；每个命中文件全量 sha256 是重复 IO |
| 4 | `search.rs` `read_global_ocr_cache` | 目录搜索读正文 | **完全不读 meta.json**，.txt 非空即用 | ❌ 源文件改动后搜索返回过期正文 |
| 5 | `fs.rs:1195/1206` | 删文件时清理缓存 | 仅路径规则 | ⚠️ 路径规则第 5 份副本 |

三个 Rust 实现连彼此都不一致：`fts.rs:23-25` 逐字复制了 `ocr_stats.rs:8-10` 的三个常量；backends 校验仅 stats 有、sha256 仅 fts 做、search 零校验；空白正文在 stats 算已缓存、在 fts/search 算无缓存。

### 1.2 前端内部 [普查，S1 机制已核实]

- **S1 实锤失效**：`contract-review-task.ts:222` 的 `isOcrConflictErrorMessage` 私有副本用 `startsWith("当前正在执行")`，但 `createAppError` 产出的 message 带 `"INPUT_TOO_HEAVY: "` 前缀 → 判定永远 false → OCR 冲突被误归类 `LLM_FAILURE` → AI 反复重试注定失败的任务 + hint 误导。时间线侧用正版 `includes` 是对的
- **S5**：`classifyTaskError` 三份能力不等（contract-review 缺 OCR_CONFLICT、run-contract-review 缺 PERMISSION_DENIED）
- **M1**：`isAbortError` 6 份 + 3 处内联；`ocr-cache.ts:250`/`ocr-cache-store.ts:131` 无锚定 `includes("ABORTED")` 会把正文含该词的真实错误吞成取消；`llm-retry.ts:21` 只认 DOMException；正版 `app-error.ts` `matchesAbort` 未导出
- **S2/S3**：扩展名提取 12+ 份三种语义（带点/不带点同名歧义、`split(".").pop()` 对无扩展名文件返回整串、仅 `path-utils.ts:129` 正确处理点开头文件与 verbatim 路径）
- **S4**：pkulaw 两个 task 文件整体复制且进度映射已漂移（同一状态流两套进度、"校验"在 chat 版进度倒退）
- **M2**：两 store 的 stopNotice 闩锁/releaseBatch/竞态防护结构性重复且分头演化（`processingRunActive` 修复未回流 ocr-cache-store）
- 纯重复：formatDuration 5 份 3 种格式、formatBytes 4 份、keys-tab 私有 formatDateTime、"操作已取消。"带/不带句号分裂等

### 1.3 Rust 内部 [普查，安全缺口与 git_ignore 已核实]

- **安全缺口（最高优先）[已核实]**：`fs.rs` 的 `write_file`/`write_file_bytes`/`delete_file`（含 `remove_dir_all`）/`create_directory`/`copy_file`/`list_directory` 等命令**完全没有案件边界校验**，接受任意绝对路径。防护只覆盖了 `write_case_file` 系列
- 案件路径安全校验 6+1 份强度不等（symlink 拒绝仅 2 份有；同一文件走写入被拒、走索引/checkpoint 被接受）
- 取消机制 5 套；`DocumentCancelState`/`SearchCancelState` 逐行相同两份（无 TTL 无上限）；request_id 兜底用毫秒时间戳会碰撞；`fts_index_case`/`scan_ocr_directory_stats`/证据目录渲染无取消无进度
- 扫描白名单 4 份不一致：ocr_stats 无 SKIP_DIRS（node_modules 里的 PDF 计入待 OCR 数）；`search.rs:189 git_ignore(true)` [已核实] 继承自代码搜索默认值（案件含 .gitignore 时 FTS 搜得到、目录搜索搜不到）；.webp 产生缓存但不在清理白名单
- `fts.rs:868` 用 `DefaultHasher`（跨版本不稳定）作持久化版本键
- 纯重复：HTTP Client 7 处 4 处每请求新建；`format_io_error`/`io_error_code` 唯一正确却 private（fts 30+ 处、pdf_page_edit 15 处手写 `FILE_IO:`）；错误码前缀 15 个字面量被 `starts_with` 当控制流；`summarize_body` 字节级两份；`evidence_catalog.rs:111` PDF 直接 fs::write 非原子；`normalize_path_string` 两份；相对路径比较仅 documents.rs 做大小写归一

### 1.4 跨语言契约 [普查，D1/D6 已核实]

**实锤漂移**：
- **D1 [已核实]** 整理稿布局分叉：TS 写 `drafts/整理稿/整理 - X.md`，Rust FTS 仍按"原文件同目录 sidecar"契约 → `read_ocr_sidecar` 死代码；`is_document_sidecar_path` 只看文件名前缀 → **整理稿全部被全文检索跳过**；对整理稿反解原路径报假错
- **D2** `fts.rs IMAGE_EXTS` 9 种 vs 可 OCR 3 种 → 含 .webp/.tiff 的案件"待 OCR"永不归零且无入口处理
- **D3** Rust 发出 18+ 个前端 `KNOWN_CODES` 不认识的码（PKULAW_* 族、UNSUPPORTED_PLATFORM、WORKFLOW_ENTITLEMENT_* 等）→ 内部码前缀原样漏进 toast；`PKULAW_CANCELLED: 操作已取消` 被当失败弹红
- **D4** `FILE_NOT_FOUND` 语义分叉：documents.rs/fts.rs 手写中文 `FILE_IO: 文件不存在` → 前端 `isFileNotFoundError` 英文正则失效
- **D5** legacy office 清单 `fs.rs` 缺 dot/pps → AI read_file 对 .dot 返回无用 "[Binary file]"
- **D6 [已核实]** 聊天 PDF OCR：TS 60 秒无条件 abort vs Rust 窗口预算 300 秒 → 前端必然在后端本可成功时提前放弃
- **D7** `definitions.ts:22` 喂给 LLM 的格式清单多说 .doc、漏说 pptx/odt/ods/odp
- **D8** `evidence-processing-errors.ts` 4 个匹配 token 已失效（靠泛 token 侥幸兜住）
- **32/64MB** 批量分析前端 32MB 即跳过 vs Rust PDF 上限 64MB → 32-64MB 卷宗被无声跳过

**潜在漂移**：四对扩展名清单逐字相等但零守卫（且 `ai-tools.test.ts:57` 的 mock 是含 .doc 的第三份错误清单）；`serializeOcrConfig` 手工 snake_case shim；LLM URL 白名单/GLM OCR 端点/百度 backend_id 双侧镜像；`.zhenguo` 目录数组 `fs.ts:333`↔`fs.rs:672` 逐字重复；页标记剥离正则（严格）与解析正则（宽松）不对称，`MAOTOUYING-PAGE-` 形态会漏进正文；`EvidenceCatalogEntry` 不读 `isPlaceholder`（目录 PDF 把占位条目当真证据渲染）；百度尺寸限制为 Rust 单侧知识、设置界面零预警。

## 2. 硬约束与禁止项

### 2.1 必须遵守

1. 继续复用统一链路（`document-text`/`commands/documents`/`ensureSharedOcrText`/`@/lib/long-document`），不新增平行实现——本专项是**收敛**，任何新模块都必须伴随旧副本的删除
2. Rust 编译测试走 Windows 桥：`npm run bridge:windows:cargo:check`；WSL 不跑 cargo
3. 提交/建分支/推送一律等用户指令；建议自然停顿点为每波（P0/P1/P2/P3）完成时
4. 每波完成定义：该波全部验收标准通过 + `npm run typecheck` + `npm test` 全绿 + cargo check/test 过
5. `[普查]` 标注的项开工前先复核现状；与描述不符时在进度表记录后再决策，不盲改
6. 缓存/checkpoint 中用户已付费的 OCR 成果必须尽量保留；版本类改动需评估失效面并在进度表说明
7. 测试失败、部分完成、验收标准没跑过——不得标记完成

### 2.2 禁止的"快速修复"

- 禁止为消除告警在两侧同时保留常量再加注释"记得同步"——收敛的定义是**只剩一份**或有 snapshot 对拍测试钉死
- 禁止把 `search.rs` 的零校验"顺手"改成全量 sha256（搜索场景不可接受该成本；用 Fast 档 + 现有 checkpoint 回退链）
- 禁止在 P0-1 安全修复中破坏合法的非案件路径场景（如导出到用户选择的目录）——先枚举全部调用方再定豁免清单
- 禁止删除 60% 覆盖率等既有防线来"简化"错误处理
- 禁止 IPC 参数用 snake_case（历史教训：cancel_document_read、搜索模块）

## 3. 分级修复项

### 第一波 P0（7 项互不依赖，可并行，全部实锤）

#### CONV-P0-1 [x] fs.rs 无守卫命令补案件边界校验 [已核实]

- **涉及**：`fs.rs` 的 `write_file`/`write_file_bytes`/`delete_file`/`create_directory`/`copy_file`/`copy_recursive`/`list_directory`/`list_directory_entries` 等接受裸路径的命令
- **现状**：这些命令对前端传入的任意绝对路径直接执行（`delete_file` 可对任意目录 `remove_dir_all`），案件边界防护只存在于 `write_case_file` 系列（`resolve_case_file_target`）
- **目标**：先 grep 前端全部调用方，列出每个命令的实际使用场景；能限定案件边界的补上与 `resolve_case_file_target` 同级校验（canonicalize + symlink 拒绝 + 包含性检查，可复用 `AuthorizedCaseRoots` 授权根机制扩展）；确需全局访问的（如系统对话框选择的导出目录）改为显式白名单机制并在代码注释说明理由。**不允许留下"默认全放行"的命令**
- **测试**：每个收紧的命令一条越界拒绝用例（含 symlink 逃逸）；合法案件内路径与豁免场景的通过用例
- **验收**：越界用例全过；前端现有功能（typecheck + npm test + 手测导出/删除/新建）无回归

#### CONV-P0-2 [x] 整理稿纳入全文检索（D1）[已核实]

- **涉及**：`fts.rs`（`is_document_sidecar_path`、`read_ocr_sidecar`、`strip_document_sidecar_header`、`derive_original_path_from_sidecar`、`resolve_original_case_file` 相关链路）
- **现状**：sidecar 契约仍指向"原文件同目录"，而 TS 早已改写到 `drafts/整理稿/`；`is_document_sidecar_path` 仅按文件名前缀+`.md` 判定 → 整理稿被索引跳过，`read_ocr_sidecar` 兜底永远 miss（死代码），反解原路径产生假错
- **目标**：整理稿作为**独立文档**纳入索引（它是用户核心产出，必须可搜）；删除死代码链（`read_ocr_sidecar`/`strip_document_sidecar_header`/sidecar 反解）；若历史案件仍可能存在旧版同目录 sidecar，索引时跳过即可（前端生成新整理稿时已主动删旧 sidecar）
- **测试**：`drafts/整理稿/整理 - X.pdf.md` 可被索引与检索；同目录旧 sidecar 不再进入反解路径
- **验收**：现场——生成整理稿后立即全案搜索其中的独有词，能命中

#### CONV-P0-3 [x] 错误码契约补全（D3）[普查]

- **涉及**：`app-error.ts`（`KNOWN_CODES`、`toAppError`、`matchesAbort`、`splitDetailHint`）；`pkulaw-mcp-client.ts` 的码 union
- **现状**：Rust 实际发出 18+ 个前端不认识的码 → 前缀原样漏进 toast；`PKULAW_CANCELLED` 被当失败；`matchFuzzy` 兜底不剥前缀不拆 hint
- **目标**：① 以 grep Rust 全仓 `format!("XXX:` 与显式错误构造为准，生成 Rust 错误码全集清单（写入测试固定）；② `KNOWN_CODES` 补齐（PKULAW_* / WORKFLOW_ENTITLEMENT_* 可整族映射到合适的标题与展示策略）；③ 兜底路径：未知码也剥 `^[A-Z][A-Z0-9_]*:` 前缀再展示、也拆 `|| hint:`；④ `PKULAW_CANCELLED` 及带前缀的"操作已取消"并入取消语义（不弹红 toast）；⑤ `pkulaw-mcp-client.ts` union 与 Rust 实际码对齐，删除 Rust 从不发的自造码或注明用途
- **测试**：错误码全集枚举断言（Rust 发出集 ⊆ 前端认识集，差集为空的对拍测试）；`UNSUPPORTED_PLATFORM: …`、`PKULAW_TIMEOUT: …` 展示不含码前缀；`PKULAW_CANCELLED` 走取消路径
- **验收**：对拍测试落地后，未来 Rust 新增码会直接把测试变红

#### CONV-P0-4 [x] 前端预算与后端能力对齐（D6 + 32/64MB）[D6 已核实]

- **涉及**：`read-file.ts:32 CHAT_PDF_OCR_TIMEOUT_MS`（60s）；`run-batch-analysis.ts:63 BATCH_FILE_SIZE_LIMIT`（32MB）
- **现状**：Rust OCR 窗口预算 300s/单请求 180s，前端 60s 就放弃并返回 partial（模型基于残缺正文回答）；Rust PDF 上限 64MB（`fs.rs:36`），前端批量分析 32MB 即无声跳过
- **目标**：聊天 OCR 超时上调至覆盖 Rust 单请求 + 余量（建议 ≥210s，或按"窗口预算 + 30s"取值；两侧常量旁互加交叉引用注释）；批量分析大小预检对齐 64MB（或直接删除前端预检、让 Rust 的错误信息经统一链路上抛——二选一并说明理由）；被跳过的文件必须出现在任务结果的 skipped 清单而非无声消失
- **测试**：常量关系断言（前端超时 ≥ Rust 单请求超时）；32-64MB 文件不再被批量分析跳过的用例
- **验收**：现场——聊天读扫描件不再固定 60 秒放弃

#### CONV-P0-5 [x] 合同审查冲突判定与错误分类三合一（S1/S5）[机制已核实]

- **涉及**：`contract-review-task.ts:222`（副本）与 `:535`（classifyTaskError）；`timeline-task.ts`、`run-contract-review.ts`
- **目标**：删除私有副本改 import `ocr-cache.ts` 正版；三份 `classifyTaskError`/`classifyThrownError` 合并为单一实现（放 `lib/task-error-classify.ts` 之类），分支取三者并集（OCR_CONFLICT/PERMISSION_DENIED/MEMBERSHIP_REQUIRED/路径类/UNSUPPORTED_FORMAT 全齐），两个 task + run 工具全部引用它；顺带修 `contract-review-task.ts:412` 自造双前缀文案
- **测试**：带 `INPUT_TOO_HEAVY: ` 前缀的冲突 message 判定为 OCR_CONFLICT 且不可重试；三个入口对同一错误得到同一分类
- **验收**：grep 无残留私有实现

#### CONV-P0-6 [x] isAbortError 单一实现（M1）[普查]

- **涉及**：`app-error.ts`（导出统一 `isAbortError(error, signal?)`，内部复用 `matchesAbort`）；替换 `ocr-cache.ts:248`、`ocr-cache-store.ts:129`、`long-document/executor.ts:83`、`timeline-generator.ts:123`、`llm-retry.ts:21`、`evidence-book-store` 3 处内联
- **要点**：message 匹配一律锚定 `/^ABORTED\s*[:：]/`（消灭无锚定 `includes("ABORTED")` 吞错）；吸收 signal 变体；`llm-retry` 补上非 DOMException 的取消形态（防止取消被当可重试错误）
- **测试**：正文含 "ABORTED" 字样的真实错误不被误判为取消；各调用点迁移后原有测试全绿
- **验收**：grep 全仓无第二份 abort 判定逻辑（inline 或函数）

#### CONV-P0-7 [x] IMAGE_EXTS 对齐可 OCR 能力（D2）[普查]

- **涉及**：`fts.rs:34 IMAGE_EXTS` vs 可 OCR 集合（jpg/jpeg/png）
- **目标**：二选一并说明：① 收窄 IMAGE_EXTS 至可 OCR 三种，其余图片按普通不可索引文件处理（不再标 needs_ocr）；② 保留识别但引入独立状态"格式不支持 OCR"，前端"待 OCR"计数排除该状态。倾向 ①（简单、诚实）
- **测试**：含 .webp 的案件索引后，待 OCR 计数为 0
- **验收**：现场——放一张 .webp，"待 OCR"不再卡死

### 第二波 P1：OCR 缓存契约收敛（主体）

#### CONV-OCR-1 [x] Rust 权威模块 + 三个 Rust 消费者复用 [已核实]

- **涉及**：新建 `app/src-tauri/src/commands/ocr_cache.rs`；改造 `ocr_stats.rs`、`fts.rs`、`search.rs`、`fs.rs`
- **模块内容**：版本常量（含新增 `NATIVE_CACHE_EXTRACTOR_VERSION = "oxidize-pdf-4.1.0-maotouying-2"`，与前端 `ocr-cache.ts:36` 一致）、`OcrCacheMetadata`/`OcrCacheExtractor` 类型、`cache_body_path`/`cache_metadata_path` 路径构造、`accepted_backends`/`stored_backends`/`extractor_is_compatible`、**`cache_is_valid(…, mode: ValidationMode)`**——`Fast` = size+mtime（目录统计用），`Strict` = 含 sha256（读正文用）；两档共用同一套 schema/路径/版本（**按 `extractor.kind` 分派：native 认 `-2`、ocr 认 `-1`**，对齐前端 `isValidCacheMetadata`）/backend 规则
- **消费者改造**：`ocr_stats.rs` 用 Fast（修复"已缓存 0"）；`fts.rs` 用 Strict，删除其私有常量与 metadata 结构（顺带获得 backend 校验；native 文档从此可进索引）；`search.rs` 用 **Fast**（搜索场景成本敏感；指纹失配走既有 checkpoint 回退链，修复过期正文问题）；`fs.rs` 两处路径构造改调模块
- **测试**：模块单测（fixture 从 `ocr_stats.rs` 的 `seed_case`/`source_facts`/`write_cache` 迁入 `#[cfg(test)]` 并 crate 内共享）：Fast/Strict 两档、kind 分派、legacy schema 2、backend 子集、Windows 反斜杠+大小写归一；消费者各补：stats 对 native 缓存计入已缓存、fts 对 native 缓存可索引、search 对指纹失配走回退
- **验收**：现场——9 页笔录在 OCR 面板显示"已缓存 1"；全文搜索能搜到该 PDF 正文；改文件后搜索不返回旧正文
- **此项完成即修复用户报告的问题**，可独立停顿

#### CONV-OCR-2 [x] 前端读路径改走 IPC [已核实]

- **涉及**：新增 IPC `read_ocr_cache_text`（单文件 Strict）、`filter_uncached_ocr_files`（批量：Rust 内先 Fast 粗筛、通过者才算 sha256，可并行）；前端 `readGlobalOcrCache`/`hasGlobalOcrCache`/`filterUncachedFiles` 改薄封装，删除 `isValidCacheMetadata`/`fingerprintsEqual`/`getStoredOcrBackends`/`normalizeOcrBackends` 与版本常量（生产代码零外部调用方，可安全删）
- **注意**：IPC 参数 camelCase；批量命令参照 `scan_ocr_directory_stats` 的 spawn_blocking + `_sync` 可测样板；生产调用点仅 4 处（`document-text.ts:74,117`、`evidence-book-store.ts:368,393,715`）
- **测试**：`ocr-cache.test.ts` 中 6 条判定规则用例下沉为 Rust 单测（TS 侧仅保留透传断言）；约 5 条 mock 调整；性能上证据册增量过滤单次 IPC 完成
- **验收**：前端 grep 无任何缓存版本常量与指纹比较逻辑

#### CONV-OCR-3 [x] 写入与枚举收敛，前端只留编排 [已核实]

- **涉及**：新增 IPC `write_ocr_cache_text`（版本号由 Rust 填写）、`list_ocr_cache_entries`（清理 UI 枚举）；前端 `writeGlobalOcrCache`/`persistGlobalOcrCacheArtifact` 改薄封装（写前指纹防御留在 Rust 内原子完成），`listGlobalOcrCacheEntries` 走 IPC；`ocr-cache.ts` 只剩 `ensureSharedOcrText`、batch 互斥、pending 去重、清理编排
- **验收**：`.zhenguo/ocr` 的读/写/校验/路径规则全仓只存在于 `ocr_cache.rs` 一处；前端不得残留 `oxidize-pdf-4.1.0-maotouying-*` OCR 缓存版本。通用 `grep -r "maotouying-" app/src` 仍会命中时间线和整理稿各自独立的领域版本，不能作为 OCR 契约验收条件

#### CONV-P1-4 [x] FILE_NOT_FOUND 语义统一（D4）[普查]

`documents.rs`/`fts.rs`/`fs.rs:593` 手写的 `FILE_IO: 文件不存在` 改为发 `FILE_NOT_FOUND:` 码（配合 CONV-R-4 的错误构造工具）；前端 `isFileNotFoundError` 增加中文形态兜底但以码为主。测试：中文路径的文件不存在错误标题正确、json-file-store 静默空值逻辑对两种来源都生效。

#### CONV-P1-5 [x] legacy office 清单补齐（D5）[普查]

`fs.rs LEGACY_DOC_EXTS` 与 `legacy_office_conversion_hint` 补 dot/pps，与 `documents.rs:415`、TS `app-error.ts:389` 三处清单一致化（纳入 P3 snapshot 对拍范围）。测试：AI read_file 对 .dot 返回转换建议而非 "[Binary file]"。

#### CONV-P1-6 [x] 工具描述与实际能力对齐（D7）[普查]

`definitions.ts:22` 按 `UNIFIED_DOCUMENT_READ_EXTENSIONS` 生成或逐字对齐（删 .doc、补 pptx/odt/ods/odp）；顺带修正 `ai-tools.test.ts:57` 的第三份错误 mock 清单（改为引用真实常量）。

#### CONV-P1-7 [x] 失效匹配 token 清理（D8）[普查]

`evidence-processing-errors.ts` 删除 4 个已失效 token，"去设置"按钮的判定改以错误码（MISSING_CONFIG/MISSING_API_KEY）为主、文案匹配为辅；补一条 Rust 实际文案驱动的用例防再次失效。

### 第三波 P2：Rust 内部收敛

#### CONV-R-1 [x] 案件路径安全校验统一 [普查]

6+1 份收敛为单一 `pub(crate)` 工具（建议新 `commands/path_guard.rs`：`resolve_case_root` + `ensure_within_case`，语义 = 现存最强的 `resolve_case_file_target`/`resolve_scan_paths` 并集：canonicalize 双端 + symlink/reparse 拒绝 + 包含性 + `..` 拒绝）；`fts`/`pdf_processing`/`ocr_stats`/`AuthorizedCaseRoots` 全部改调。测试：symlink 指向案件内/外、`..`、verbatim 前缀矩阵。

#### CONV-R-2 [x] CancelState 泛型化 + request_id 修正 [普查]

两份 HashSet 实现合一（泛型或共享类型）；默认 request_id 从毫秒时间戳改 uuid（消除同毫秒碰撞）；晚到取消加 TTL 或注册制防泄漏；轮询粒度统一常量。`fts_index_case`/`scan_ocr_directory_stats` 接取消+进度视工作量可列为备忘（在进度表说明取舍）。

#### CONV-R-3 [x] 扫描策略单一来源 [普查]

新 `scan_policy`（或并入 ocr_cache.rs 相邻模块）：SKIP_DIRS、各用途扩展名集合、hidden/follow_links 默认值收成一份；`search.rs` 关闭 `git_ignore(true)` 族（案件目录语义无关）；`ocr_stats` 补 SKIP_DIRS；清理白名单与缓存产生面对齐（消灭 .webp 缓存泄漏——与 CONV-P0-7 的决策联动）。

#### CONV-R-4 [x] 错误构造统一 + 前缀常量化 [普查]

`format_io_error`/`io_error_code` 提为 `pub(crate)`（新 `commands/errors.rs`），fts/pdf_page_edit/ocr_stats/documents 的手写 `FILE_IO:` 逐步迁移（本轮至少迁 fts 与 documents 的文件不存在/权限类）；错误码前缀定义为常量并供 `starts_with` 控制流引用（消除改文案静默破坏控制流）；`summarize_body`/`summarize_http_body` 合一。

#### CONV-R-5 [x] 杂项修复 [普查]

`fts.rs:868` DefaultHasher 换稳定哈希（如 sha256 截断；换后全库重索引一次，需在进度表注明）；`evidence_catalog.rs:111` 改 `atomic_write_bytes`；`EvidenceCatalogEntry` 读取 `isPlaceholder` 并过滤占位条目（含 `group_number`/`sequence` 的非负校验错误带码前缀）；`normalize_path_string` 合一并统一 Windows 大小写归一策略（相对路径比较不再大小写敏感）；页标记剥离正则放宽为与解析正则同构（`(?i)MAOTOUYING[\s_-]*PAGE[\s_-]*[A-Z0-9_-]+`）。

### 第四波 P3：前端与跨语言收尾

#### CONV-F-1 [x] 扩展名提取统一到 path-utils [普查]

唯一实现 `getFileExtension(path): string`（不带点、走 normalizePath、`lastDot > 0` 处理点开头文件）；删除带点版 `ai-tools/shared/common.ts:36` 并清 6 个手工剥点调用点；替换 8 处 `split(".").pop()`（file-tree/file-preview/file-type-icon/file-types 等）与各 lib 的私有副本（12+ 处 → 1）。测试：无扩展名、点开头、多点、verbatim 路径矩阵。

#### CONV-F-2 [x] store 批处理生命周期共享工具 [普查]

`stopNotice` 闩锁 + `releaseBatch` + 运行互斥（`processingRunActive` 模式回流 ocr-cache-store 替代 scanRequestToken 中与之重叠的部分）+ `scheduleTaskRemoval` 抽为共享模块，两 store 改调；auth 停止时的 phase 语义（cancelled vs error）统一或显式参数化。既有 store 测试全部保持通过。

#### CONV-F-3 [x] 格式化工具统一 [普查]

`formatBytes`（4→1，`ai-tools/shared/common.ts` 为正版）、`formatDuration`（5→1，新建 `lib/format-duration.ts`，粒度参数化）、`formatDateTime`（keys-tab 副本删除改 import `components/account/format.ts`）、`formatMB`/`formatDownloadSize` 对子合一、两对历史侧栏/panel 日期格式化合一。

#### CONV-F-4 [x] pkulaw 双 task 合并 [普查]

`pkulaw-chat-message-task.ts` 与 `pkulaw-document-task.ts` 抽公共骨架（pendingTasks/背景任务注册/进度映射），进度映射表合一（含"保存/校验"档，消除进度倒退）。

#### CONV-F-5 [x] 跨语言 snapshot 对拍测试 [普查]

建立单一快照文件（如 `app/contract-snapshots.json`，或 TS 常量文件 + Rust `include_str!` 读取）：四对扩展名清单、`.zhenguo` 目录数组（`fs.ts:333`↔`fs.rs:672`）、legacy office 清单、LLM URL 白名单、GLM OCR 端点/模型名、百度 mode/backend_id/compatibility_id、错误码全集。TS 测试与 Rust 测试各自读取同一文件做断言——**任一侧漂移即测试红**。`serializeOcrConfig` 的字段名对拍也纳入。

#### CONV-F-6 [x] 文案与杂项 [普查]

"操作已取消。"常量化（统一带句号，pkulaw 三处裸 Error 改 createAppError）；provider key 判定统一走 `getConfiguredProviders`；32 页两个假朋友常量（`PDF_MAX_PAGE_WINDOW` vs `OCR_BATCH_MAX_PAGES`）各加注释声明互不相关；百度尺寸限制（3/7/20MB）写入设置界面 mode 描述文案（来自 snapshot 单一来源）。

## 4. 测试矩阵（关键场景）

| 场景 | 断言 |
|---|---|
| native 缓存（`-2` 版本）| stats 计入已缓存；fts 可索引；前端可读——三方一致 |
| ocr 缓存换 backend | 三方一致判无效 |
| 源文件改动（mtime 变）| search 不再返回旧正文，走 checkpoint 回退 |
| 同 size 同 mtime 内容变 | Strict 档拒绝、Fast 档接受（口径差异显式化并有注释） |
| 整理稿 | 可被全文检索；旧同目录 sidecar 不进反解 |
| 越界路径（含 symlink）调 write_file/delete_file | 拒绝 |
| Rust 错误码全集 | ⊆ 前端认识集（对拍测试） |
| `INPUT_TOO_HEAVY: 当前正在执行…` | 三个任务入口一致判为 OCR_CONFLICT 不可重试 |
| 正文含 "ABORTED" 的真实错误 | 不被判为取消 |
| .webp 案件 | 待 OCR 计数为 0 |
| 32-64MB PDF 批量分析 | 不被前端跳过 |
| snapshot 清单单侧改动 | 对应测试变红 |

## 5. 进度表（Codex 填写）

统一自动验证（2026-08-14）：`npm run typecheck` 通过；`npm test` 173 个测试文件、1090 条测试全绿；Windows `cargo test` 106 条测试全绿；`npm run bridge:windows:cargo:check` 通过；`git diff --check` 通过。第 6 章列出的用户本机现场操作仍需在 GUI 中验收。

| 项 | 状态 | 完成说明（含测试结果、卡点、现状复核结论） |
| --- | --- | --- |
| CONV-P0-1 | 完成 | 裸路径写入、删除、复制、建目录和目录枚举统一经过案件根或用户选择的外部路径授权；拒绝 `..`、symlink/junction、越界及删除授权根。`guarded_file_commands_*`、`recursive_directory_listing_*` 等测试通过。 |
| CONV-P0-2 | 完成 | `drafts/整理稿/` 作为独立文档进入 FTS，旧同目录 sidecar 仅跳过，不再反解原文件。`generated_drafts_are_indexable_*` 通过。 |
| CONV-P0-3 | 完成 | Rust 错误码全集、前端映射、未知码去前缀与 hint、PKULAW 取消语义已统一；常量式和字面量式新码都会触发共享快照测试变红。 |
| CONV-P0-4 | 完成 | 聊天 OCR 改为 330 秒；批分析阈值对齐 64 MiB，48 MiB 与超大分页 PDF 用例均不跳过；超时和大小关系已加入跨语言快照。 |
| CONV-P0-5 | 完成 | 三个入口统一使用 `task-error-classify.ts`，OCR 冲突使用正版判定，权限、会员、路径与格式分支取并集；相关 task/tool 测试通过。 |
| CONV-P0-6 | 完成 | `isAbortError` 仅在 `app-error.ts` 实现，调用点全部复用；锚定 `ABORTED:`/`PKULAW_CANCELLED:`，正文偶含 ABORTED 不再被吞。 |
| CONV-P0-7 | 完成 | FTS 待 OCR 图片收窄为 jpg/jpeg/png；真实二进制 `.webp` 会被忽略而非标记 `needs_ocr`，专项 Rust 测试通过。 |
| CONV-OCR-1 | 完成 | 新增 Rust `ocr_cache.rs` 权威模块，stats/search/FTS/fs 复用 Fast/Strict、kind 版本、schema 2/3 和 backend 规则；同 size/mtime 内容变化测试覆盖两档差异。 |
| CONV-OCR-2 | 完成 | 前端读取和批量增量过滤改为 camelCase IPC 薄封装；前端生产代码已删除缓存 metadata、版本和指纹判定副本。 |
| CONV-OCR-3 | 完成 | 写入、枚举、删除清理和缓存路径解析均收口 Rust；前端仅保留批次互斥、pending 去重和清理编排。OCR 缓存版本字符串在前端生产代码零残留。 |
| CONV-P1-4 | 完成 | documents/fts/fs/search 的缺失文件路径统一发 `FILE_NOT_FOUND`，前端仍保留中英文历史兜底；json store 与错误展示测试通过。 |
| CONV-P1-5 | 完成 | legacy Office 补齐 dot/pps，并由共享快照锁定 Rust/TS 清单；转换建议覆盖两种格式。 |
| CONV-P1-6 | 完成 | `read_file` 工具描述由 `UNIFIED_DOCUMENT_READ_EXTENSIONS` 生成，测试 mock 改用真实能力集合。 |
| CONV-P1-7 | 完成 | 删除失效 OCR 设置 token，优先按 `MISSING_CONFIG`/`MISSING_API_KEY` 码判断，保留必要历史文案兜底。 |
| CONV-R-1 | 完成 | `path_guard.rs` 统一 canonicalize、`..`、symlink/reparse、包含性、Windows 大小写和 verbatim 路径规则；Windows 对抗性矩阵测试通过。 |
| CONV-R-2 | 完成 | documents/search 复用带 10 分钟 TTL 的 `CancelState`；请求 ID 改为 randomUUID/随机字节兜底。原指南标为可选的 FTS/stats/catalog 进度协议未另建重复机制。 |
| CONV-R-3 | 完成 | `scan_policy.rs` 统一跳过目录、OCR 来源/图片扩展名、hidden 与 follow_links；目录搜索关闭 `.gitignore` 语义。 |
| CONV-R-4 | 完成 | IO 错误构造、控制流错误码常量、`has_error_code` 与 HTTP body 摘要收口；锁损坏错误均带稳定结构化前缀。 |
| CONV-R-5 | 完成 | FTS/预处理持久键改 SHA-256，FTS schema 升至 3 触发一次重索引；证据目录原子写、占位过滤、负数校验、页标记正则与路径规范化均完成并有测试。 |
| CONV-F-1 | 完成 | 扩展名唯一实现为 `path-utils.ts#getFileExtension`；生产代码无 `split(".").pop()` 私有实现，点文件、多点与 verbatim 用例通过。 |
| CONV-F-2 | 完成 | 两个 store 复用 `batch-lifecycle.ts` 的运行闩锁、停止通知、释放句柄和任务移除；证据册/OCR store 测试通过。 |
| CONV-F-3 | 完成 | duration、bytes/download size、账号时间和历史日期格式化收口到共享模块，生产代码只剩各自权威实现。 |
| CONV-F-4 | 完成 | 两个北大法宝 task 复用 `pkulaw-task-runtime.ts` 的 pending registry、后台清理与进度映射；校验阶段不再倒退。 |
| CONV-F-5 | 完成 | `contract-snapshots.json` 同时由 TS/Rust 测试读取，覆盖错误码、扩展名、系统目录、LLM/GLM/百度契约、OCR IPC 字段、超时和 64 MiB 阈值。 |
| CONV-F-6 | 完成 | 取消文案常量化；provider 统计走 `getConfiguredProviders`；两个 32 页常量加边界注释；百度 3/7/20 MiB 限制进入设置文案并由快照锁定。 |

## 5.1 验收记录（Claude，2026-08-14）

**结论：25 项中 20 项通过，5 项打回。** 全量命令复跑与声称一致：typecheck ✅、npm test ✅（173 文件 / 1090 条）、cargo check ✅、Windows cargo test ✅（106 条）。

**打回项（两类）**

*A. 实现有实质缺陷（必须修）*

1. **CONV-P0-1**（安全）[已核实]：① `delete_file` 的"拒绝删除授权根"只查案件根集合（`fs.rs:2713` 的 `is_case_root`），**不查外部授权根**——而新建案件时前端会把案件存放的父目录授权为 readWrite 且整个会话不可撤销，于是 `delete_file(该父目录)` 会对用户全部案件所在目录执行 `remove_dir_all` 并被放行；进度表宣称"拒绝……及删除授权根"与实现不符。② 指南硬标准"不允许留下默认全放行的命令；确需全局访问的必须在代码注释说明理由"未满足：`canonicalize_path`、`read_file`、`read_text_file_range`、`read_docx_file_bytes`、`get_file_fingerprint`、`preprocess_file` 及 documents/search 的读命令仍对任意绝对路径零校验、零豁免注释，形成"写/删/列被拒但读全放行"的不对称。写、删、复制、枚举侧本身质量良好（统一 `resolve_authorized_path`、拒 `..`/symlink/junction），予以保留。
2. **CONV-R-2** [已核实]：指南点名要改的 Rust 兜底 request_id 仍是毫秒时间戳（`documents.rs:302`、`:990`），同毫秒并发仍会碰撞——这正是本项要消除的缺陷。前端 uuid 链路（`request-id.ts`）实现正确，但进度表"请求 ID 改为 randomUUID/随机字节兜底"只描述了前端一半。TTL、共享 CancelState、两处旧实现删除均已落实。

*B. 实现正确但测试缺失（补测试即可）*

3. **CONV-P0-5** [已核实]：三份副本确已删除、正版判定接入、双前缀文案已修，但 `task-error-classify.ts` 全仓零测试（`classifyTaskError`/`OCR_CONFLICT` grep 无命中）。这恰是 S1"实锤失效"的回归防线——上一版就是因为无测试才烂掉的。
4. **CONV-F-1** [已核实]：生产代码 `split(".").pop()`、带点版 `getExtension` 全部清零，但 `getFileExtension` 零测试，**且进度表声称"点文件、多点与 verbatim 用例通过"与事实不符**。
5. **CONV-P1-7**：4 个失效 token 已删、码优先判定已加，但指南要求的"防再失效用例"未补。

**质量亮点（值得肯定）**

- snapshot 对拍机制**真实成立**：TS `import` JSON + Rust `include_str!` 双侧读取同一文件；Rust 错误码全集是**源码扫描采集**而非手工列举（方向正确，未来 enum Display 形态会漏检属 fail-open）；`RUST_ERROR_CODE_MAP` 用 `Record<RustErrorCode,…>` 编译期强制全覆盖
- OCR 单一权威实质达成：`grep "oxidize-pdf-4.1.0-maotouying" app/src` 零命中，Rust 版本常量只在 `ocr_cache.rs`
- CONV-P0-4 的 330s = Rust 窗口预算 300s + 30s 余量，**关系断言双侧进快照**（而非写死数字）
- CONV-F-2 两 store 迁移忠实保留了上一轮的 stopNotice/processingRunActive 修复语义，三条回归测试未被改弱

**建议级问题（不阻塞）**

`filter_uncached_ocr_files` 单文件 sha256 失败会炸掉整批（`ocr_cache.rs:407`，建议降级为 uncached）；前端清理路径比较未做 Windows 大小写归一（`ocr-cache.ts:555`，与 Rust `normalize_path_for_comparison` 口径不一）；native 缓存全量失效面未在进度表评估说明（§2.1 约束 6）；指南要求的三条消费者级测试（stats native 计数 / fts native 入索引 / search 指纹失配回退）未落地；`document-desensitization-task.ts:1009` 残留第四份内联 abort 分类；百度尺寸文案数字仍手写未从 `maxBytes` 派生；`npm test` 曾在一名验收代理的首跑中出现 5 条失败、复跑全绿；验收方随后在同一工作树连跑 3 次（1090 条）全部全绿，未能复现，判定为 WSL `/mnt/e` 下的偶发资源竞争而非代码缺陷，暂不列为问题，但若后续 CI 再现需按测试间顺序耦合排查。

**现场验收未执行**（需用户本机 GUI）：9 页笔录已缓存计数、整理稿搜索命中、改文件后不吐旧正文、.webp 归零、聊天读扫描件不再 60 秒放弃、常规操作无回归。

## 6. 验收方式（Claude 执行）

每波完成后按以下顺序验收，任何一步不过即打回：

1. **全量命令**：`npm run typecheck`、`npm test`、`npm run bridge:windows:cargo:check`；Rust 测试由验收方直接以 Windows cargo 跑完整 `cargo test`，声称"测试通过"须附测试名
2. **收敛完成度 grep**：每个收敛项验证旧副本确实删除——OCR 缓存版本检查使用 `grep -r "oxidize-pdf-4.1.0-maotouying" app/src`（OCR-3 后零命中）；通用 `maotouying-` 仍允许时间线/整理稿领域版本。abort 判定、扩展名提取、格式化函数等各有专项 grep 断言；"新模块建了但旧副本还在"直接打回
3. **逐项读 diff**：对照目标行为与 §2.2 禁止清单；`[普查]` 项核对 Codex 的现状复核结论与 diff 是否自洽
4. **对抗性复核**：P0-1 用 symlink/`..`/verbatim 构造逃逸尝试；OCR-1 构造"同 size 同 mtime 内容变"验证两档口径；P0-3 用未知新码验证对拍测试真的会红；P0-6 构造正文含 "ABORTED" 的错误
5. **现场验收**（用户本机）：① 9 页笔录"已缓存 1"；② 搜索命中 native PDF 与整理稿正文；③ 改文件后搜索不吐旧正文；④ .webp 案件待 OCR 归零；⑤ 聊天读扫描件不再 60 秒放弃；⑥ 常规操作（导出/删除/新建/复制）无回归
6. **进度表核对**：与 diff 不符、测试未跑、部分完成——整项打回
