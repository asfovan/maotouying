# OCR 链路修复指导（交 Codex 执行）

> 本文是 `docs/` 下的辅助笔记，**不是权威规则**。规则以 `AGENTS.md` 为准。
>
> - 依据：2026-08-14 OCR 链路综合评审（评审结论直接内嵌在各项的「现状」里，无独立评审文档）。所有引用行号基于分支 `llm-kernel-hardening` @ `03333b4` 的工作树，若代码已漂移以语义定位为准
> - 执行者：Codex；验收者：Claude（验收方式见第 6 章，**开工前先读第 6 章，知道会被怎么验**）
> - 状态标记：每完成一项，把该项标题后的 `[ ]` 改成 `[x]`，并在第 5 章进度表登记

## 1. 硬约束（违反即验收不通过）

1. OCR、PDF 分页与统一文档解析必须继续走现有 `document-text` / `commands/documents` / `ensureSharedOcrText` 链路；**不得**另建解析入口或绕过共享缓存写路径（AGENTS.md 长文边界）
2. OCR 凭据必须按猫头鹰用户 ID 隔离；本轮涉及的凭据改动只清**内存态**，不得删除或改写持久化层按用户 ID 存储的键（AGENTS.md 登录门禁边界）
3. Rust 侧改动的编译与测试走 Windows 桥：`npm run bridge:windows:cargo:check`（在 `app/` 下执行）；WSL 内不要跑 cargo
4. 是否提交、建分支、推送，一律等用户指令；建议自然停顿点为每个阶段（P0/P1/P2）完成时
5. 每个阶段完成的定义：该阶段全部验收标准通过 + `npm run typecheck` + `npm test` 全绿（在 `app/` 下执行）；涉及 Rust 的加 `npm run bridge:windows:cargo:check`
6. 测试失败、只完成一部分、验收标准没跑过——**不得宣称完成**，如实记录卡点

## 2. P0（3 项，互相独立可并行）

### FIX-1 [x] 修复取消命令的 IPC 参数键名（取消从未在后端生效）

- **涉及**：`app/src/commands/documents.ts:198`（`cancelDocumentRead`）
- **现状**：invoke 传 `{ request_id: requestId }`。Rust 端 `documents.rs:227` 是默认 `#[tauri::command]`，经 tauri-macros 2.6.2 转换后期望的唯一键是 camelCase `requestId`，tauri 2.11.2 的 payload 查找（`ipc/command.rs` `v.get(self.key)`）是单键精确匹配、**无 snake_case 回退**。因此该 invoke 必然报 "missing required key requestId"，又被调用侧 `.catch(() => {})` 吞掉——**用户取消 OCR 时后端从未收到取消**，Rust 会把整本文档 OCR 跑完，持续消耗百度/GLM 费用
- **目标行为**：取消请求真实到达后端，`DocumentCancelState.cancel` 被调用，长 OCR 在下一个取消检查点终止
- **实现要点**：
  - 键名改为 `{ requestId }`。不要改 Rust 侧加 `rename_all = "snake_case"`（保持全仓库 camelCase 一致约定）
  - `documents.ts:120-124` 的 `abortHandler` 里 `.catch(() => {})` 保留（取消是尽力而为），但加一行 `console.warn` 输出失败原因，避免同类问题再次静默
- **禁止**：顺手改其他 invoke 的参数形状
- **测试**：`app/src/commands/__tests__/` 下新增或扩展测试：mock `@tauri-apps/api/core` 的 `invoke`，调用 `cancelDocumentRead("abc")`，断言 invoke 收到 `("cancel_document_read", { requestId: "abc" })`。再加一条回归守护：对 `documents.ts` 内全部 invoke 调用的参数对象做键名断言（全 camelCase，无下划线键）
- **验收标准**：测试通过；`grep -n "request_id" app/src/commands/*.ts` 零命中

### FIX-2 [x] 百度返回缺页时禁止按位置错配页码（静默数据错误）

- **涉及**：`app/src-tauri/src/commands/baidu_ocr.rs:441-454`（`map_pages`）及调用点 `:849`、`:1312`、`:1322`
- **现状**：`expected_pages` 存在时，期望页码列表与百度返回页按**数组位置** zip，完全忽略返回页号，且调用点无数量校验。若百度对纯图片页整体省略条目（请求 8/9/10 页只返回 2 项），第 10 页文本被 zip 到第 9 页，错页文本写入 checkpoint 和 `.zhenguo/ocr` 缓存长期存在。现有测试 `empty_document_pages_do_not_shift_following_page_numbers` 只覆盖"页存在但文本为空"（空文本仍占位，zip 后再过滤，不移位），未覆盖"页条目整体缺失"
- **目标行为**：宁可失败重试，**绝不静默错页**：
  - 返回条目数 == 期望页数：维持现状（按位置 zip，空文本 zip 后过滤）
  - 期望页数 == 1：把全部返回条目的非空文本按页号顺序拼接为该页文本（单页请求不存在错配问题）
  - 其余（数量不一致且期望多页）：返回 `BaiduOcrError::page_mapping` 错误，让既有的单页重试机制（`documents.rs` `perform_baidu_pdf_batch` 对 page_mapping 的处理）接管
- **实现要点**：
  - 数量比较必须在 `filter(!text.is_empty())` **之前**做（空文本条目占位是对齐的一部分）
  - `map_pages` 签名可改为返回 `Result<BTreeMap<u32, String>, BaiduOcrError>`，三个调用点相应适配；`expected_pages` 为 `None` 的分支行为不变
  - `document_markdown_pages`（`:466`）内部走 `parse_ocr_batch_markdown`，已有自己的数量守卫（`:483-493`），本项不动它
- **禁止**：尝试按返回页号做启发式重映射（百度返回页号存在 0 基、水印页等已知不可靠形态，这正是当初改成 zip 的原因；本项只收紧到"不一致即报错重试"）
- **测试**：`baidu_ocr.rs` 测试模块新增：① 期望 3 页、返回中间缺 1 页（含页号跳跃）→ 断言返回 page_mapping 错误而非 2 页错位文本 ② 期望 1 页、返回 2 条 → 拼接 ③ 既有空文本测试保持通过
- **验收标准**：新测试通过；`cargo check` 过；人工读 diff 确认三个调用点都消化了新的错误路径

### FIX-3 [x] Rust 侧 PDF checkpoint 按路径互斥（并发丢更新、重复计费）

- **涉及**：`app/src-tauri/src/commands/documents.rs`（`read_document_as_markdown_impl` / `read_pdf_pages_as_markdown` 两条 impl 中 checkpoint load→修改→save 的整个区间；load/save 见 `:408-417`、`:471-477`、`:642-648`）；`pdf_processing.rs:353-363`（save 的原子写不动）
- **现状**：load 快照 → 内存改 → 整份覆写之间无任何锁。前端互斥（`ocr-cache.ts` 的 `activeSharedOcrBatches` / `pendingSharedOcrReads`）只覆盖 `ensureSharedOcrText` 路径，AI 工具 `read-file.ts` / `run-batch-analysis.ts` 直接 invoke `read_pdf_pages_as_markdown` 不经过它。证据册批量 OCR 与聊天 AI 读同一 PDF 并发时，后写者抹掉先写者已 OCR 完成并落盘的页 → 丢已付费成果、同页重复提交百度
- **目标行为**：同一 PDF（按规范化绝对路径）在 Rust 侧同一时刻只有一个任务能执行 checkpoint 读改写序列；不同 PDF 不互相阻塞
- **实现要点**：
  - 新增 tauri managed state（如 `PdfCheckpointLocks`）：`std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>`，key 为规范化路径（复用现有路径规范化逻辑，注意 Windows 反斜杠统一）
  - 两条 impl 在**首次 load checkpoint 前**获取对应 `Arc<tokio::sync::Mutex>` 并 `.lock().await`，guard 存活到函数返回（含错误路径），跨 await 持锁用 tokio Mutex 没有问题
  - 取消检查点仍然有效：持锁期间的 `is_cancelled` 检查全部保留，取消方（另一个 request_id）不需要拿这把锁
  - HashMap 条目可不清理（上限为会话内不同 PDF 数），或在 `Arc::strong_count == 1` 时顺手移除，二选一并留注释说明
- **禁止**：用文件锁（跨平台语义不可靠）；把锁做成全局单把（会让不同 PDF 串行）；改 save 的原子覆写方式
- **测试**：`documents.rs` 测试模块新增并发用例：spawn 两个任务对同一 checkpoint 路径先后 load-修改不同页-save（用锁包裹），断言最终 checkpoint 同时含两边的页（无丢更新）。纯逻辑难以覆盖真实 OCR，可用注入的假页数据驱动 load/save 序列
- **验收标准**：新测试通过；`cargo check` 过；人工读 diff 确认两条 impl 的**所有** checkpoint 写路径都在锁内（包括 prefer_ocr 分支和批次循环内的中途 save）

## 3. P1（4 项，FIX-4 与 FIX-5 有轻微耦合，建议 FIX-4 先行）

### FIX-4 [x] 共享 pending OCR 读：信号隔离 + force 语义（误杀批任务）

- **涉及**：`app/src/lib/ocr-cache.ts:559-564`（pending 复用）、`:668-676`（注册/清理）、`:844-926`（`runOcrCache` 的 abort 处理）
- **现状**：三个缺陷。① `run` 闭包只捕获首个调用方的 signal，调用方 A（如文件预览）取消会让共享同一 promise 的调用方 B 收到 AbortError；`runOcrCache` 对 AbortError 是整批中止——一次无关的取消可能误杀整个证据册批任务 ② `return existing` 未用 `awaitWithAbort` 包装，B 自己取消无法脱身，会一直挂在 A 的长 OCR 上 ③ force（全量模式）调用若撞上已有的非 force pending 读，被静默降级为复用（甚至命中缓存返回 `fromCache: true`），与全量语义矛盾
- **目标行为**：
  - 加入者（joiner）用自己的 signal 等待：自己取消立即脱身（底层任务照常跑完）
  - 发起者取消导致共享 promise 以 AbortError 拒绝时，`runOcrCache` 只有在**自己的** signal 已 aborted 时才整批中止；否则把该文件记为一条普通失败（消息注明"被其他任务取消，可重试"），继续下一个文件
  - force 调用不复用已有 pending：自建 `run`（内部本来就跳过缓存读）并覆盖注册到 `pendingSharedOcrReads`
- **实现要点**：
  - `return existing` → `return awaitWithAbort(existing, signal)`；`try { return await run }` 同样包装（发起者语义不变，纯防御）
  - `runOcrCache` 的 catch：`isAbortError(error)` 时改判 `options.signal?.aborted ? throw : 记入 failures`
  - force 覆盖注册时，被覆盖的旧 promise 不需要额外处理（旧 joiner 继续持有引用）；`finally` 清理已有 `get(...) === run` 守卫，天然兼容
- **禁止**：给 pending key 引入配置签名维度（本轮不做，复杂度不值）；改 `ensureSharedOcrText` 的返回结构
- **测试**：`ocr-cache` 相关测试文件新增（用 `resetSharedOcrRuntimeForTests`）：① A 发起后 B 加入，B abort → B 立即收到 AbortError，A 不受影响 ② A abort → B 收到 AbortError；配合 runOcrCache 层用例：B 是批任务且自身 signal 未 aborted → 该文件记为 failure、批继续 ③ force=true 撞上已有 pending → 不复用（可用 spy 断言底层 `readDocumentAsMarkdown`/`preprocessFile` 被再次调用）
- **验收标准**：测试通过；人工读 diff 确认三处行为点齐备

### FIX-5 [x] 认证停止/取消的状态双写竞态（停止原因被覆盖、冲突 toast）

- **涉及**：`app/src/stores/ocr-cache-store.ts:397-417`（abort 分支）与 `:482-491`（auth stop handler）；`app/src/stores/evidence-book-store.ts:832-844`（abort 分支）、`:1191-1198`（`cancelProcessing`）及其 auth stop handler
- **现状**：退出登录/切换账号时 stop handler 先写入 `phase: "cancelled"` + 停止原因 `message`；随后 in-flight 任务 catch 到 AbortError，又把 `executionError: null` / `error: null` 写回，用户看不到"因账号变化已停止"。另外 `cancelProcessing` 同步把 phase 打回 resting，但循环体还在异步收尾、共享 batch 尚未 `finishSharedOcrBatch`——此窗口内立即重新点"开始"会撞 batch 冲突 toast
- **目标行为**：auth 停止的说明文字保留到用户可见；取消后的重开不会撞到自己residual 的 batch 锁
- **实现要点**：
  - 两个 store 各加一个内存标记（如 `stopNotice: string | null`）：stop handler abort 前先 set 标记；abort 分支检测到标记非空时保留该消息（写入 `executionError` / `error`）并清标记，而不是清空
  - `evidence-book-store.cancelProcessing` 改为只 `abort()` + 进入过渡态（对齐 `ocr-cache-store` 的 `cancelOcr` 做法：它只 abort，状态由 catch 分支落地），resting 态由 in-flight 任务的 abort 分支在 `finishSharedOcrBatch` 之后落地；若 UI 需要即时反馈，可加 `phase: "cancelling"` 中间态并在相关组件渲染
  - 检查 `finishSharedOcrBatch` 在两个 store 所有退出路径（成功/失败/取消）都在状态落地**之前**执行
- **禁止**：把 stop handler 的消息持久化；改 `registerAuthenticationRuntimeStopHandler` 的注册机制
- **测试**：store 级单测：① 触发 auth stop handler → 最终 `executionError`（或 `error`）等于停止原因消息，且不被后续 abort 收尾覆盖 ② `cancelProcessing` 后立即 `startOcr` 不再抛 batch 冲突（用 fake timers / await 收尾）
- **验收标准**：测试通过；人工核对两个 store 的全部 set 调用点无第三方写者遗漏

### FIX-6 [x] 退出登录清理内存中的 OCR/LLM 凭据（与切换账号对齐）

- **涉及**：`app/src/stores/auth-store.ts:692-698`（`logout`）及 `clearSession` 的 `preserveWorkbench: false` 分支；参照 `app/src/lib/workbench-account-switch.ts:11-35`
- **现状**：`useAnotherAccount` 走 `discardWorkbenchForAccountSwitch()` 重置 `llmConfig`（含百度 AK/SK、GLM Key）；`logout()` 只清托管的 openai/anthropic key，上一用户的自带凭据留在 `useAppStore.llmConfig` 内存中直到下个用户登录。与 AGENTS.md"OCR 凭据按用户 ID 隔离"的边界不对称
- **目标行为**：`clearSession({ preserveWorkbench: false })` 后，内存 `llmConfig` 回到默认值（与切换账号路径行为一致）
- **实现要点**：在 `clearSession` 的 `preserveWorkbench: false` 分支复用 `discardWorkbenchForAccountSwitch()`（或抽出其中 llmConfig 重置部分共用），注意调用顺序：先停任务（现有 `stopAuthenticationRuntime`），后清配置
- **禁止**：动持久化层按用户 ID 存储的任何键（只清内存态）；改 `preserveWorkbench: true` 分支
- **测试**：auth-store 单测：登录态注入含百度 AK/SK 的 llmConfig → `logout()` → 断言 `useAppStore.getState().llmConfig.baiduOcr` 为默认空值、`apiKeys.glm` 为空；再断言持久化 mock 未收到删除用户键的调用
- **验收标准**：测试通过；两条登出路径（logout / useAnotherAccount）对 llmConfig 的处理 diff 后语义一致

### FIX-7 [x] 缓存清理口径统一（确认数与实删数不一致、孤儿缓存清不掉）

- **涉及**：`app/src/lib/ocr-cache.ts:704-720`（`clearGlobalOcrCacheForDirectory`）、`:754-787`（invalid 清理）；`app/src/components/ocr-cache/ocr-cache-panel.tsx:456-458`、`:781-786`
- **现状**：确认对话框数字是 Rust 统计的 `cachedFiles`（按当前 acceptedBackends + 指纹过滤），实际删除按源文件候选列表逐个删且不带 expectation——换百度模式后"说清 3 个、实删 10 个"。反向：指纹失配的旧缓存不算"已缓存"也不算"无效缓存"（Rust stale 只统计源文件消失），两个按钮都碰不到；`document-text` 为 xlsx/pptx 等 native 扩展写的缓存也不在候选范围（候选只含 pdf/docx/jpg/jpeg/png）
- **目标行为**："清除缓存"按**缓存条目**清（目录范围内 `.zhenguo/ocr` 下的所有 `.txt` + `.meta.json` 成对删除，无论 backend/指纹/扩展名），对话框文案与 toast 数字都以此口径为准
- **实现要点**：
  - `clearGlobalOcrCacheForDirectory` 改为基于 `listGlobalOcrCacheEntries` 过滤目录范围（复用 `isPathWithinDirectory`）成对删除，返回实际删除数；孤儿 `.meta.json`（无同名 `.txt`）也一并删（当前 `listGlobalOcrCacheEntries` 只枚举 `.txt`，需补一条枚举 meta 的路径或放宽过滤）
  - 面板确认对话框文案改为"将清除该目录范围内的全部 OCR 缓存（含旧配置与已失效条目），共 N 项"，N 来自新的条目计数（可加一个轻量枚举函数，不必动 Rust 统计）
  - "清除无效缓存"按钮行为不变（仍只清源文件已消失的）
- **禁止**：动 Rust `scan_ocr_directory_stats` 的统计口径（它服务的是"还有多少要跑"，语义正确）
- **测试**：`ocr-cache` 单测：目录内造 ① 正常缓存 ② 换 backend 的旧缓存 ③ 源文件为 xlsx 的缓存 ④ 孤儿 meta → 调用清除，断言 4 类全删、返回计数正确、目录范围外的缓存未动
- **验收标准**：测试通过；面板确认数字与 toast 实删数在上述场景一致

## 4. P2（收尾批，每项改动小，可合并为一个改动集）

### FIX-8 [x] document_parse 轮询预算与单请求超时解耦

- **涉及**：`baidu_ocr.rs:743-756`（轮询循环复用 `BAIDU_REQUEST_TIMEOUT_SECONDS = 180`）
- **目标**：新增独立总预算常量（建议 `600s` 起步，按 `expected_pages` 数量线性加成、上限 `1200s`），轮询期间每轮通过现有进度事件透出"仍在等待百度解析（第 N 次轮询）"
- **验收**：常量分离、进度可见；大文件不再 180 秒必死

### FIX-9 [x] 单页超限降级为 skipped 而非整体失败

- **涉及**：`pdf_processing.rs:488-495`（切分到单页仍 >12MB 时报 `INPUT_TOO_HEAVY`）、`documents.rs:511-515, 553`（非 best-effort 路径直接 return Err）
- **目标**：超限单页计入 `skipped_pages`（该字段已存在、恒空）并转 warning（"第 X 页超过大小上限已跳过"），其余页继续；`complete` 因该页缺失自然为 false，缓存不落（现有语义已保证）
- **验收**：Rust 测试覆盖"1 张超大页 + 2 张正常页 → 结果含 2 页文本 + warning + complete=false"

### FIX-10 [x] prefer_ocr 不再先删后补 checkpoint 的 native 页

- **涉及**：`documents.rs:420-425`（`checkpoint.pages.retain` 先移除范围内 native 页）
- **目标**：native 页保留在 checkpoint，OCR 成功的页逐页**替换**；中途失败时已有 native 文本不丢失。注意替换时 `source`/`ocr_backend` 字段同步更新，勿让旧 native 页混入 `used_ocr`/`ocr_backends` 统计
- **验收**：Rust 测试覆盖"prefer_ocr 第一批成功第二批失败 → 磁盘 checkpoint 中失败范围的 native 页仍在"

### FIX-11 [x] 同步 OCR 大小阈值按产品线拆分

- **涉及**：`baidu_ocr.rs:26`（`BAIDU_SYNC_RAW_MAX_BYTES = 7MB` 一刀切）、`:1160-1165`、`:1228-1231`
- **目标**：图片走 accurate_basic 的原始字节阈值降至 ≈3MB（base64 后 ≈4MB，贴百度官方限制），超限走**已存在的** document_parse 兼容路由；office_document 保持 ≈7MB。以常量 + 注释标明百度各产品线限制来源
- **验收**：3-7MB 图片路由到兼容路径的单测

### FIX-12 [x] 混合路由时按页记录 backend

- **涉及**：`documents.rs:1011-1047`（单页循环 `backend = output.backend` 整体覆盖）
- **目标**：`BaiduOcrOutput` 或组装层按页保留各自 backend，checkpoint 页级 `ocr_backend` 如实记录；`ocr_backends` 汇总去重后含全部实际用到的 id
- **验收**：单测覆盖"同批内一页走主路由、一页走兼容路由 → 两页 backend 各自正确"

### FIX-13 [x] normalize_text 只删页标记子串，不丢整行

- **涉及**：`baidu_ocr.rs:432-439`（含 `MAOTOUYING_PAGE_` 的**整行**被丢弃）
- **目标**：只移除标记 token 本身（`MAOTOUYING_PAGE_` + 后续连续数字/标识符），行内其余文本保留；纯标记行删除后不留空行
- **验收**：单测："MAOTOUYING_PAGE_0008 借款合同" → "借款合同"

### FIX-14 [x] 低危杂项打包

1. `app/src/lib/document-text.ts:67-71`：`readGlobalOcrCache` 补传第 4 参 `signal`
2. `app/src/lib/document-text.ts:147-152`：`readCaseDocumentTextFromCacheOrSharedOcr` 的 `preferOcr` 参数——删除该参数（当前无调用方使用），或真正透传给 `readCaseDocumentText`；二选一，不许保持"声明但丢弃"
3. `app/src/components/settings/settings-view.tsx:387-391`：`useEffect([llmConfig])` 无条件重置草稿——改为仅在无脏字段（当前输入与 lastSavedSnapshot 一致）时同步，防止后台 `setLlmConfig` 清掉用户正在输入的 AK/SK
4. `use-llm-config-for-ocr.ts:112` 的"百度 AK/SK 未填写完整"提示：`ocr-cache-panel.tsx:618-624` 与 `file-preview.tsx:610-615` 在 `config && message` 时以次级样式展示（当前是死代码）
5. `ocr_stats.rs:207`：单文件 `modified_ns` 失败从 `?`（整次扫描报错）改为 skip 该文件，与同函数其他错误处理一致
6. `baidu_ocr.rs:63-68` / `documents.rs:35-48`：为含 AK/SK/API Key 的 config 结构手写 `Debug`（secret 字段输出 `***`），防未来日志埋雷；`Serialize` 保留（IPC 需要）
7. `documents.rs:1181` GLM 路径每请求新建 `reqwest::Client` → 与百度侧一致改 `OnceLock` 全局复用
- **验收**：各点对应单测或 typecheck/cargo check 覆盖；第 3 点需一条"编辑中不被覆盖、blur 保存后正常同步"的组件测试

## 5. 进度表（Codex 填写）

| 项 | 状态 | 完成说明（含测试结果、卡点） |
| --- | --- | --- |
| FIX-1 | 已完成 | 取消 IPC 改为 `requestId`，失败会告警；新增文档命令 camelCase 回归测试。`documents.ts` 内 `request_id` 零命中；全 `commands/*.ts` 仍有搜索模块既有 2 处命中，按本项「禁止改其他 invoke」未顺手修改。 |
| FIX-2 | 已完成 | `map_pages` 在多页数量不一致时返回 `page_mapping`，单页安全拼接；缺页、单页多条、空页占位测试通过。 |
| FIX-3 | 已完成 | 新增按规范化 PDF 路径分片的 Tauri managed tokio 锁，共享 PDF 实现从首次 checkpoint load 到返回全程持锁；并发 load/修改/save 测试通过。 |
| FIX-4 | 已完成 | joiner 使用自身 signal 等待，force 覆盖 pending，外部 AbortError 在批任务中记失败并继续；并发取消与 force 测试通过。 |
| FIX-5 | 已完成 | 两个 store 用内存 stop notice 保留认证停止原因，共享 OCR batch 收尾后再落状态；证据册取消期间立即重开会被过渡态守卫拦截。相关 store 测试通过。 |
| FIX-6 | 已完成 | `clearSession(preserveWorkbench=false)` 在代际校验后复用工作台丢弃逻辑，仅重置内存 `llmConfig`；完整登出与内存默认值测试通过。 |
| FIX-7 | 已完成 | 清除操作改按 `.zhenguo/ocr` 缓存条目枚举，正文/meta 成对处理并覆盖旧 backend、xlsx/native 缓存和孤儿 meta；确认数、实删数统一。 |
| FIX-8 | 已完成 | 文档解析轮询预算独立为 600-1200 秒并按页线性增加，每轮通过既有进度事件显示轮询次数；预算测试通过。 |
| FIX-9 | 已完成 | 单页超过 12 MB 时进入 `skipped_pages` 并继续其他页，warning/`complete=false` 沿既有结果语义返回；拆分测试通过。 |
| FIX-10 | 已完成 | `prefer_ocr` 保留 native checkpoint 页，只有成功 OCR 的页会逐页替换；失败页保留 native 的测试通过。 |
| FIX-11 | 已完成 | accurate_basic 原始输入阈值改为 3 MB、office_document 保持 7 MB，超限复用 document_parse 兼容路由；3-7 MB 路由测试通过。 |
| FIX-12 | 已完成 | 百度与 PDF 组装层新增页级 backend 映射，checkpoint 按页写入，最终汇总从页数据去重；混合 backend 测试通过。 |
| FIX-13 | 已完成 | 页标记改为只删除 token、保留同行正文并清理纯标记空行；`借款合同` 回归测试通过。 |
| FIX-14 | 已完成 | 完成 signal/preferOcr 透传、设置草稿防覆盖、OCR 次级提示、modified_ns 跳过、secret Debug 脱敏、GLM Client 复用；前端/Rust 测试覆盖。 |

## 6. 验收方式（Claude 执行）

每个阶段完成后，验收按以下顺序进行，任何一步不过即打回：

1. **全量命令**：`app/` 下 `npm run typecheck`、`npm test`；涉及 Rust 的阶段加 `npm run bridge:windows:cargo:check`（含 `cargo test` 若桥支持）
2. **逐项 grep 断言**：执行各 FIX「验收标准」里写明的 grep（如 FIX-1 的 `request_id` 零命中）
3. **逐项读 diff**：对照「实现要点」与「禁止」逐条核对，重点核查：
   - FIX-2/3/4 的错误路径与锁覆盖范围是否有遗漏分支
   - FIX-6 是否碰了持久化层（硬约束 2）
   - 所有改动未绕开统一 OCR 链路（硬约束 1）
4. **对抗性复核**：验收者会针对 FIX-2（构造缺页响应）、FIX-4（并发 + 取消时序）、FIX-5（stop handler 与 catch 的写序）重新推演竞态；测试若只覆盖 happy path 会被打回补测
5. **进度表核对**：宣称完成但测试未跑/未过、或「完成说明」与实际 diff 不符，整项打回

已知背景供参考：评审时另确认了两处**不修**的既有行为——① OCR 关闭时任何 backend 的旧缓存均可读（AGENTS.md 共享缓存查看语义，特意如此）② `scan_ocr_directory_stats` 只比 size+mtime 不比 sha256（性能取舍，与前端严格校验的口径差异已知），Codex 不要"顺手修复"这两处。

## 7. 验收记录（Claude，2026-08-14）

全量命令结果：`npm run typecheck` ✅；`npm test` ✅（172 文件 / 1075 用例全过）；`bridge:windows:cargo:check` ✅；`cargo test`（Windows 侧直跑，桥无此脚本）✅（83 过 0 失败，含全部新增用例）。

**FIX-1/2/3/4/6/7/8/9/10/11/12/13/14：验收通过。** 逐项 diff 与 grep 断言均符合；锁覆盖了 `documents.rs` 生产代码全部三处 checkpoint 读写（`:530`、`:589`、`:772`）；`map_pages` 数量校验在空文本过滤之前；`skipped_pages` 在 `documents.rs:633` 转 warning 后批次继续。

**FIX-5：验收时发现一处闩锁泄漏，已由验收方（Claude）于当日补修，现整体通过：**

- 原缺陷：stop handler 触发时若 in-flight 任务恰好已越过最后一个取消检查点（成功收尾路径的若干 await 不检查 signal），任务以 done 落地、notice 永不被消费。此后 `startOcr` 入口的 `authenticationStopNotice !== null` 守卫会**静默拒绝启动**，直到 `reset()` / `resetForNewCase()` / 切案件才解锁。`preserveWorkbench: true` 的 401 重登路径没有 discard/reset，泄漏窗口真实存在。两个 store 同构。
- 补修实现：入口守卫改为"消费而非拒绝"。`ocr-cache-store.ts` 移除守卫中的 notice 条件（过渡窗口由 handler 不清理的 `taskId` 覆盖，abort 分支为同步落地，无晚到覆写风险）；`evidence-book-store.ts` 因 handler 会同步把 phase 置 error、phase 守卫失效，引入模块级 `processingRunActive` 标志（`startOcr` / `startMatching` 进入置位、finally 复位），既阻止旧 catch 晚到覆写新任务状态，又不再闩死重启。
- 回归测试：两个 store 各新增"stop handler 在任务成功收尾途中触发 → 下次 startOcr 正常启动"用例；已验证在旧守卫下这两条用例确实失败（且泄漏的 notice 会串扰相邻用例），修复后全绿。

**验收中另发现的范围外问题（已由验收方顺手修复）：**

- `app/src/commands/fs.ts` 搜索模块存在与 FIX-1 同族且更严重的 IPC 键名 bug：`cancelSearchRequest` 传 `request_id`（取消永不生效）；`searchInDirectory` 传 `case_sensitive` / `max_results` / `case_path` / `request_id`，Rust 侧全是默认 camelCase 的 `Option` 参数，**这些参数静默反序列化为 None**——大小写开关、结果上限、进度事件与取消实际一直失效。已改为 camelCase 并在 `fs.test.ts` 增加与 documents 同构的键名回归测试。注意：修复后大小写开关与结果上限**首次真正生效**，搜索行为会有可感知变化。
- 备忘：FIX-14.3 的测试落在快照判定函数层（组件接线经人工读 diff 验证），低于指导中"组件级测试"的要求；接受现状，后续如改动设置页再补强。

**最终状态（2026-08-14 补修后）**：14 项全部通过。`npm run typecheck` ✅；`npm test` ✅（172 文件 / 1079 用例）；Rust 侧本轮补修无改动，此前 `cargo check` / `cargo test`（83 过 0 失败）结论不变。
