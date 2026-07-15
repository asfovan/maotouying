# 猫头鹰仓库修复实施文档

> 实施日期：2026-07-13
> 评估输入：`docs/repository-deep-assessment-2026-07-13.md`
> 修复基线：`main` / `f49aba4` / 应用版本 `0.2.8`
> 执行环境：WSL 编辑，Windows 原生 Rust/Tauri 工具链验证
> macOS 边界：本轮原修复未包含 macOS 平台专属实现；2026-07-14 补充实机问题诊断，2026-07-15 完成第 8.4、8.5 节代码修复、macOS Keychain 接入和本机自动化验证。签名公证与 20 次实机循环仍需按第 9 节人工执行

## 1. 实施结论

本轮已完成评估报告中 Windows 侧和通用代码可直接落地的高风险修复：

- P1 共 13 项：全部完成代码修复和最低必要回归测试。
- P2 共 15 项：13 项完成；P2-01、P2-08 已阻断主要风险但仍有架构残项；P2-07 已完成 Windows Credential Manager 与 macOS Keychain。
- P3 共 3 项：全部完成。
- 前端回归为 71 个测试文件、344 项测试全部通过；Windows Rust 14 项测试全部通过。
- `npm audit` 与 `npm audit --omit=dev` 均为 0 漏洞。
- 当前生产构建最大应用 JavaScript chunk 为约 453.12 KB（按需加载的 PDF.js legacy 预览层），另有约 1.10 MB 的独立 PDF.js legacy worker 仅在进入 PDF 预览时加载；评估时的 821 KB/919 KB 级主应用大 chunk 和警告已消除。

2026-07-14 的 macOS 实机诊断新增两项高优先级未解决问题：WebKit 原生 PDF 插件会在证据装册/目录预览时崩溃并导致应用回到案件总览；装册页与页码计算使用不同的目录扫描方式，会静默漏掉 `evidence/` 子目录中的已绑定 PDF。因此，本文原有 Windows/通用修复结论不应解读为证据装册工作流已经完成跨平台验收。

2026-07-15 已完成对应代码修复：普通材料、证据目录和装册 PDF 均改由按需加载的 PDF.js Canvas 在应用内分页渲染，不再依赖 WebKit PDFPlugin，系统应用打开仅作为加载失败兜底。PDF 文件通过受已打开案件规范化根目录限制的 Tauri 原始二进制 IPC 传入；PDF.js legacy 主线程、worker、CMap、标准字体和 wasm 均随安装包发布，可兼容 macOS 14.3 WebKit，以及未嵌入 `STSong-Light`、依赖 `UniGB-UCS2-H` 的合法 PDF。页码计算、装册和目录预检统一使用递归候选集并保留完整案件相对路径；任何缺失、不支持、非法引用或解析失败的输入都会阻断生成，Rust 合并器不再静默跳过并以原子写保留旧完整输出。macOS debug 构建默认不访问 Keychain，避免每次重编译后对多个凭据项连续弹授权框；release 仍使用 Keychain。前端 73 个测试文件、364 项测试、生产构建，以及 macOS Rust 20 项测试、fmt/check/clippy 均通过；演示案件的目录与装册 PDF 已完成一次应用内实机预览。跨平台安装包与 20 次真实操作循环仍待人工验收。

本轮最重要的结果是建立了四条统一底座：

1. 以 SHA-256、纳秒 mtime、size、schema/parser/model version 为基础的文件新鲜度判断。
2. 案件边界内的安全创建、原子写、备份、compare-and-set 和 dirty document 保护。
3. 长文档分块、资源预算、结构化归并和明确的“不静默截断”语义。
4. 带 manifest、map/reduce、checkpoint、恢复和完整覆盖规则的批量文件任务执行器。

状态含义：

- `已修复`：实现与最低必要自动化验证均完成。
- `已缓解`：高风险路径已被阻断，但完整架构迁移仍需后续工作。
- `代码已修复 / 实机待验收`：实现和自动化验证完成，但仍需真实安装包或重复操作验收。

## 2. P1 修复矩阵

| ID | 实际落地 | 验证重点 | 状态 |
| --- | --- | --- | --- |
| P1-01 | OCR 缓存记录规范相对路径、SHA-256、size、纳秒 mtime、schema、提取器与 OCR 模型；旧缓存不再无条件可信 | 同路径替换、同 size/mtime 内容变化、OCR 模型变化均会失效 | 已修复 |
| P1-02 | 整理稿文件名加入完整相对路径 hash，并保存源路径与 fingerprint 元数据 | 不同目录同 basename 不串档；来源或元数据不匹配时不复用 | 已修复 |
| P1-03 | 时间线按 12,000 字符、800 字符重叠进行全文 map/reduce，合并来源引用并设置 480,000 字符安全上限 | 尾部日期可提取，块边界事件与多来源引用不丢失 | 已修复 |
| P1-04 | 文本探测只读固定前缀；PDF/Office/OCR/ZIP/表格/搜索增加文件、解压、条目、输出和扫描预算；所有原生提取器统一 64 MB 输出上限 | 超限明确返回 `INPUT_TOO_HEAVY`，不再无界读取或静默截断 | 已修复 |
| P1-05 | TS/Rust 双层案件名校验，按 Unicode 字符计数；拒绝路径片段、Windows 保留名、尾部点/空格和同名目标；专用创建命令要求目标不存在 | `..`、分隔符、保留名、同名目录与边界长度 | 已修复 |
| P1-06 | 案件、文件和预览增加 generation/request token；case-scoped store 写入校验；聊天自动保存捕获 casePath、按案件独立串行并可取消订阅 | A 慢 B 快不回写 B，自动保存不跨案件 | 已修复 |
| P1-07 | auth generation、refresh token compare-and-set 和 logout 失效机制阻断在途刷新复活会话 | refresh 中 logout、切账号不会恢复旧 token | 已修复 |
| P1-08 | 文本补丁、草稿覆盖与写文本工具统一执行纯文本扩展名策略；二进制容器在提案和应用阶段均被拒绝 | PDF/DOCX/XLSX 等不能被纯文本覆盖 | 已修复 |
| P1-09 | 新建目标校验最近存在父目录的 canonical path；Rust case-root 写命令拒绝 symlink/junction 越界 | 案件内链接指向外部时不能创建或覆盖文件 | 已修复 |
| P1-10 | 目录复制拒绝 source/destination 包含关系，不跟随 symlink/junction，失败时清理本次新建目标 | 复制自身、复制到子目录、目录链接环 | 已修复 |
| P1-11 | 通用文件写改为同目录临时文件 + 原子替换；JSON 写入保留 `.bak`；NotFound/Permission/Parse 分类；聊天使用 A/B 快照和串行写入 | 截断 JSON 不降级为空，写失败保留旧文件和备份 | 已修复 |
| P1-12 | 新增全局 dirty registry；切视图、切案件、Windows 关闭窗口均检查未保存文档；保存使用 fingerprint CAS 检测外部修改 | 导航、切案、退出和外部编辑不会静默丢稿 | 已修复 |
| P1-13 | 移除 `[REQUEST_MORE_ROUNDS]` 隐藏协议；5 轮改为自动软边界，最多 15 个真实工具轮次；最后强制无工具收尾；当前链路结果预算 96 KB；新增确定性批处理器 | 不在第 6 轮误报硬上限，大批文件有 manifest、进度、失败和恢复状态 | 已修复 |

## 3. P2/P3 修复矩阵

| ID | 实际落地与残项 | 状态 |
| --- | --- | --- |
| P2-01 | 已把现有 AbortSignal 继续传入 OCR、时间线、证据等共享链路，并在原生解析前后增加取消检查。Rust 内部的同步 CPU 解析库仍不能在函数执行中途抢占，只能做阶段检查 | 已缓解 |
| P2-02 | 草稿版本目录按完整文件名/路径隔离；删除与超过 50 条裁剪时同步删除物理版本文件 | 已修复 |
| P2-03 | 解绑证据文件时按剩余引用集合清理 page map，仍被其他条目引用的映射会保留 | 已修复 |
| P2-04 | 每批证据匹配结果、proof item 状态和 table entries 写入同一 JSON checkpoint | 已修复 |
| P2-05 | FTS freshness key 使用 size、纳秒 mtime 和 parser schema；failed 可重试；扩展名集合补齐 | 已修复 |
| P2-06 | 重启后缺少内存 patch 的历史卡片显示为失效并禁用应用按钮，不再伪装为可执行 | 已修复 |
| P2-07 | Windows/macOS 使用 `keyring 4.1.4` 分别接入 Credential Manager 和 Keychain；auth token 与供应商 API Key 从明文 Store 成功写入系统凭据后才删除旧值，拒绝授权或迁移失败时保留旧数据 | 已修复 |
| P2-08 | OCR URL 只允许受控 HTTPS/本地开发地址；CSP 从任意 `http:/https:` 收紧到必要域；asset 初始 scope 改为空并按案件授权；AI 写入已走 case-root 安全命令。通用 Tauri `read_file/write_file/delete_file` 仍接受绝对路径，打开过的案件 asset 授权也会累计到进程退出，完整 command 迁移仍待后续 | 已缓解 |
| P2-09 | Markdown、更新说明、设置页等外链统一经过 HTTPS 校验后交给 Tauri opener | 已修复 |
| P2-10 | 合同审查改为 12,000/800 分块 map/reduce，风险、摘要消费归并后的结构化内容；全文上限 480,000 字符 | 已修复 |
| P2-11 | 合同审查和脱敏的业务结果成功但历史保存失败时返回 partial success，并向 UI 显示警告 | 已修复 |
| P2-12 | 普通编辑器加载时记录 fingerprint，保存时使用 compare-and-set；外部修改会阻断覆盖 | 已修复 |
| P2-13 | Milkdown 升级至 7.21.3；构建/脚手架包移入 devDependencies；lockfile 更新；两组 npm audit 均为 0 | 已修复 |
| P2-14 | 新增 Windows CI：typecheck、Vitest、build、npm audit、cargo fmt/check/test/clippy、静态 release preflight 和 rustsec audit；新增 Dependabot npm/cargo 周任务 | 已修复 |
| P2-15 | TS 路径工具保留 UNC 双前导斜杠，并覆盖 resolve/join/relative 路径矩阵 | 已修复 |
| P3-01 | 目录列表即使返回项达到上限，也继续轻量计数，`total` 表示真实总数，`truncated` 表示返回列表被截断 | 已修复 |
| P3-02 | Milkdown 改为 `CrepeBuilder` 按需 feature，Vite/Rolldown 增加 vendor code splitting；最大 JS chunk 从 821 KB/919 KB 级降至约 358.93 KB | 已修复 |
| P3-03 | 结构化分析 payload 跟随聊天快照持久化，并设置单项 256 KB、单消息合计 384 KB 预算；超限时保留摘要而不写入大 payload | 已修复 |

## 4. “工具调用超过上限”与大量文件处理

### 4.1 5 轮从来不等于 5 个文件

旧实现中的 5 是 **LLM → 工具 → LLM 的往返轮次软边界**，不是工具个数，也不是文件个数。同一轮可以并行发起多个工具调用；旧代码已经允许同名工具最多并发 4 个。

旧问题在于：第 6 轮能否继续依赖模型输出精确的 `[REQUEST_MORE_ROUNDS]` 隐藏标记。模型没有输出该标记时，UI 会统一提示“工具调用超过上限”，即使任务只是没有按协议申请续轮，并非真正耗尽系统预算。

现在的普通工具链行为是：

1. 第 5、10 轮之后由应用自动允许继续，并提示模型检查未处理文件；不再要求隐藏标记。
2. 最多允许 15 个真实工具轮次。
3. 达到 15 轮后，应用再发起一次 `toolChoice: none` 的最终收尾，让模型明确说明已完成、缺失和建议，而不是继续调用工具。
4. 同一运行链路回送给模型的工具结果总预算为 96 KB；超出后返回压缩摘要/省略说明，避免几十个全文把上下文撑爆。

### 4.2 新增 `run_batch_analysis`

大量文件不再依赖模型逐个猜 path。`run_batch_analysis` 在一个高层工具调用内部完成确定性循环：

```text
扫描范围 -> 生成 manifest -> 文件 fingerprint -> 分块 map
         -> 单文件 reduce -> checkpoint -> 全任务 reduce
```

关键参数和限制：

| 项目 | 当前值 |
| --- | --- |
| 默认每次处理文件数 | 20 |
| `max_files_per_run` 上限 | 50 |
| manifest 条目上限 | 5,000，递归深度 8 |
| 单文件大小上限 | 32 MB |
| 单文件正文上限 | 120,000 字符 |
| 单次工具执行正文总预算 | 600,000 字符 |
| 分块 | 12,000 字符，重叠 800 字符 |
| 单项结构化结果预算 | 16 KB |
| checkpoint | `.zhenguo/batch-tasks/{taskId}.json` |

每个文件状态为 `pending / processing / completed / failed / skipped`。默认只在以下条件全部满足时返回 `completed`：

- `pending = 0`
- `failed = 0`
- `skipped = 0`，或用户明确设置 `allow_skipped = true`

取消、达到单次文件/字符预算或部分失败时返回 `partial` 和 `taskId`。后续用 `resume_task_id` 继续；默认会重试失败文件。恢复时会重新验证案件边界和 fingerprint，源文件发生变化的已完成项会重新排队，避免把旧结果混入新归并。

用户侧推荐表达：

- “请用批量分析处理当前案件所有 PDF/DOCX，逐份提取日期、金额、主体和争议点；未完成就用 taskId 继续。”
- “继续批处理任务 `batch-...`，重试失败项，并列出仍未覆盖的文件。”
- 若目录超过安全预算，按子目录或材料类型拆分；不要要求普通聊天用 `read_file` 一次吞下任意数量全文。

因此，“一次性”现在表示用户只需给出一次任务目标，应用可以在一个批处理任务中稳定维护大量文件的游标和 checkpoint；对于特别大的案件，安全预算仍会要求按同一 taskId 续跑，而不是承诺无限上下文或无限费用。

### 4.3 Codex 如何处理大量仓库文件

Codex 不受本应用 `ai-tool-runner.ts` 的 5/15 轮配置约束，但同样不是把整个仓库无限塞进模型上下文。仓库评估采用的是确定性工具循环：

- 用 `rg --files`、`rg`、Git diff 等命令一次扫描和过滤大量文件。
- 只读取命中位置及必要上下文，不逐文件把全文送入模型。
- 用类型检查、测试、构建和静态分析对整批代码做确定性验证。
- 把大任务拆成可复核阶段，并使用工作树、文档和测试结果作为 checkpoint。

优势来自批量命令、过滤、结构化状态和可恢复执行，而不是“没有任何上限”。

## 5. 开源候选评估与选型记录

检索/比较时间为 2026-07-13。星标只用于当时的社区规模参考，不作为唯一选型标准。

| 能力 | 候选 | 比较结论 | 选型 |
| --- | --- | --- | --- |
| Rust 原子写 | `tempfile`、`atomicwrites`、`atomic-write-file` | `tempfile` 生态成熟、跨平台、可在目标同目录创建临时文件并控制 persist；另两者封装更窄，但与现有备份/错误分类流程结合空间较小 | `tempfile 3.27.0` |
| 文件哈希 | RustCrypto/hashes `sha2`（约 2,242 stars，MIT/Apache-2.0）、`ring`（约 4,098，Apache-2.0 + ISC）、BLAKE3（约 6,321，多许可证） | SHA-256 与现有 fingerprint/缓存语义最通用；`ring` 过重，BLAKE3 性能更好但会引入不同摘要语义 | `sha2 0.10.9` |
| 前端任务队列 | `p-queue`（约 4,237 stars，MIT）、Bottleneck（约 1,996，MIT）、BullMQ（约 9,095，MIT） | `p-queue` 是浏览器/ESM 友好的进程内 Promise 队列；Bottleneck 偏限流；BullMQ 需要 Redis/Node 服务，不适合本地桌面端 | `p-queue 9.3.1` |
| Windows 凭据 | keyring-rs（约 747 stars，MIT/Apache-2.0）、windows-rs（约 12,557，Apache-2.0）、Vanara（约 2,075，MIT） | keyring-rs 提供跨平台抽象且直接覆盖 Windows Credential Manager；windows-rs 需要自行处理底层 API；Vanara 是 C# 生态 | target-specific `keyring 4.1.4` |
| 应用内 PDF 预览 | Mozilla `pdf.js`（约 53,568 stars，Apache-2.0）、`react-pdf`（约 11,124，MIT）、`@react-pdf-viewer/core`（约 2,610，许可元数据不明确） | `react-pdf` 是 PDF.js 的活跃 React 薄封装，10.4.1 明确支持 React 19；直接使用 PDF.js 需要自行维护更多渲染生命周期，React PDF Viewer 最新 npm 版本停在 2023 | `react-pdf 10.4.1` / `pdfjs-dist 5.4.296` |
| Vite 静态资源复制 | `vite-plugin-static-copy` 4.1.1、`rollup-plugin-copy` 3.5.0、`vite-plugin-cp` 6.0.3（均 MIT） | `vite-plugin-static-copy` 直接支持 Vite 8、开发服务器和生产构建，2026-06 仍更新；rollup-plugin-copy 停在 2023，vite-plugin-cp 更偏通用插件集合 | `vite-plugin-static-copy 4.1.1` |

基于上游的本仓库改造点：

- `tempfile`：封装为同目录临时文件、flush/sync、原子 persist；JSON 在替换前维护完整 `.bak`。
- `sha2`：流式计算 SHA-256，并与 size、纳秒 mtime 一起组成 fingerprint；未仅依赖 mtime。
- `p-queue`：fingerprint 并发 4、文件分析并发 2；checkpoint 另用串行 write chain，避免并发写坏 JSON。
- `keyring`：仅在 Windows/macOS target 编译；固定 service 为 `com.maotouying.desktop`，限制 credential key 字符集/长度，迁移成功后删除 Tauri Store 明文。
- macOS `tauri dev`：debug 二进制每次重编译会改变 Keychain 访问身份，因此默认使用独立的 `development-credentials.json` 保存开发凭据；首次可显式把已有 Keychain token/API Key 导入一次，设置 `MAOTOUYING_DEV_KEYCHAIN=1` 可专门测试 Keychain。release 构建始终使用 Keychain。
- `react-pdf`：所有 PDF 预览统一动态加载 Canvas 查看器，完全绕开 WebKit PDFPlugin。主线程与 worker 均绑定 PDF.js legacy 构建并随应用发布，不依赖 CDN；主线程在加载模块前补齐 macOS 14.3 WebKit 缺少的 `Promise.withResolvers`、`URL.parse`、`AbortSignal.any`；提供分页、缩放、真实错误详情、重试和系统应用兜底。
- `vite-plugin-static-copy`：把 PDF.js legacy worker、CMap、standard fonts 和 wasm 共 193 项原样复制到构建产物；PDF 通过受已打开案件规范化根目录校验的 64 MB 上限原始二进制 IPC 传入，既避免 PDF.js fetch Tauri 自定义 asset protocol，也不会被 Unix 隐藏目录 glob 排除 `.zhenguo`，符号链接逃逸仍被拒绝。

## 6. 关键实现位置

| 领域 | 主要文件 |
| --- | --- |
| 文件安全、原子写、fingerprint、CAS、目录复制 | `app/src-tauri/src/commands/fs.rs`、`app/src/commands/fs.ts` |
| 资源预算与原生解析 | `app/src-tauri/src/commands/documents.rs`、`search.rs`、`fts.rs`、`app/src/lib/document-text.ts` |
| OCR/整理稿/时间线/合同 | `app/src/lib/ocr-cache.ts`、`document-extract-pipeline.ts`、`timeline-generator.ts`、`contract-review-task.ts` |
| 工具链与批处理 | `app/src/lib/ai-tool-runner.ts`、`app/src/lib/ai-tools/run-batch-analysis.ts`、`app/src/lib/use-chat-send.ts` |
| 持久化与 dirty/CAS | `app/src/lib/json-file-store.ts`、`persist.ts`、`editor-file-session.ts`、`app/src/stores/editor-session-store.ts` |
| 认证和凭据 | `app/src/stores/auth-store.ts`、`app/src/lib/account-store.ts`、`project-store.ts`、`secure-credential-store.ts`、`app/src-tauri/src/commands/system.rs` |
| 应用内 PDF 预览 | `app/src/components/editor/safe-pdf-preview.tsx`、`pdf-canvas-preview.tsx`、`app/src-tauri/src/commands/fs.rs` |
| 网络和外链边界 | `app/src/lib/open-external-url.ts`、`app/src-tauri/tauri.conf.json` |
| CI 与依赖治理 | `.github/workflows/ci.yml`、`.github/dependabot.yml`、`app/package.json` |

## 7. Windows 验证记录

| 验证 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | 通过：71 个测试文件、344 项测试 |
| `npm run build` | 通过：3,973 modules；最大 JS chunk 约 358.93 KB；无大 chunk 警告 |
| `npm audit --json` | 通过：0 vulnerabilities |
| `npm audit --omit=dev --json` | 通过：0 vulnerabilities |
| `npm run bridge:windows:cargo:check` | 通过 |
| Windows `cargo fmt --all -- --check` | 通过 |
| Windows `cargo check --all-targets` | 通过 |
| Windows `cargo test --all-targets` | 通过：14 passed |
| Windows `cargo clippy --all-targets -- -D warnings` | 通过 |
| `npm run release:preflight -- --skip-env --skip-tools` | 通过 |

专项回归覆盖包括：

- 损坏 `case.json` 不回退 legacy；JSON NotFound/Permission/Parse 分类；聊天 A/B 快照。
- OCR 同路径替换、同 size/mtime 但 SHA 变化、OCR 模型变化；整理稿同 basename 与 metadata mismatch。
- 时间线尾部内容、12,000/800 分块、超限和来源合并；合同审查全文分块与超限。
- 批处理 partial/resume/cancel、空文件、源变化重排队、显式扩展名过滤、缺失/损坏 checkpoint、越界路径、16 KB 结果预算。
- Windows secure credential 明文迁移；logout/refresh 竞态；案件/文件 generation 和自动保存队列。
- dirty registry、外部文件冲突、草稿版本物理删除/50 条裁剪、证据共享引用和匹配 checkpoint。
- Rust 原子写、`.bak`、SHA-256、CAS、NotFound、Unicode 案件名；FTS failed 重试和纳秒 key。

未执行：完整 `tauri build`、Windows 安装包安装/升级冒烟、真实 LLM/OCR/账号服务、破坏性断电/junction/压缩炸弹测试。Rust advisory 由新增 CI 的 rustsec action 执行，本机未额外安装全局 `cargo-audit`。

## 8. 已知残项与后续优先级

### 8.1 P2-08 完整 case-root command 迁移

当前 AI 写入、新建、补丁和批处理均已限制在案件范围，但通用 Tauri `read_file/write_file/delete_file` 仍可接收任意绝对路径。下一步应按调用方逐步迁移为：

- `read_case_file(casePath, relativePath)`
- `write_case_file(casePath, relativePath, ...)`
- `delete_case_file(casePath, relativePath)`
- 少数确实需要案件外访问的导入/导出命令使用一次性 dialog grant，而不是长期全盘能力

迁移前需要逐调用点梳理，不能直接删除旧命令，否则会破坏更新、导入、导出和用户选择文件流程。

### 8.2 原生解析的真正协作取消

当前同步 Rust crate 调用只能在进入和返回后检查取消。若需要 PDF/Office 解析过程中即时停止，应选择支持流式/协作取消的上游解析器，或把工作放入隔离 worker/process 并允许终止。该改造需要重新执行 AGENTS.md 的开源候选评估。

### 8.3 asset scope 生命周期

Tauri asset scope 初始为空，打开案件后按需授权；但本进程打开过的案件会累计授权至进程退出。后续应评估 Tauri scope 的安全撤销/重建方式，或改为由 Rust 命令读取并返回受控资源，不在未验证的情况下强行 revoke 导致当前案件预览失效。

### 8.4 macOS WebKit 内嵌 PDF 预览崩溃

**优先级：新增 P1 / macOS 核心工作流阻断；状态：代码已修复 / 实机待验收。**

在 macOS 14.3.1、应用 0.2.8 上，证据装册 PDF 和证据目录 PDF 的后端生成均成功，但页面随后通过 `convertFileSrc(...)` 和 `<object type="application/pdf">` 自动加载本地 PDF，触发 `com.apple.WebKit.WebContent` 内容进程崩溃。内容进程恢复后，应用重新打开最近案件，并由 `AuthenticatedApp.handleCaseOpened` 执行 `setActiveView("overview")`，用户侧表现为点击“装册”或生成目录后直接跳回首页，误以为文件没有生成。

实机证据：

- `.zhenguo/evidence-book-print.pdf` 于 2026-07-13 16:10:35 生成，16:10:37 出现对应 WebKit 崩溃。
- `.zhenguo/evidence-book-catalog.pdf` 于 2026-07-13 16:12:57 生成，16:12:58 再次出现对应 WebKit 崩溃。
- 崩溃报告的 `coalitionName` 为 `com.maotouying.desktop`，`responsibleProc` 为 `zhenguo`，异常为 `EXC_BAD_ACCESS`，主线程栈落在 `WebKit::PDFPlugin::ByteRangeRequest::completeWithBytes`；同时存在 `PDF document thread` 和 PDFKit 调用栈。
- 同一时段共出现多次同类 WebKit WebContent 崩溃。Windows 使用 Edge WebView2，当前未复现该问题；这说明触发点具有平台特异性，但应用仍需提供可控降级，不能把核心工作流可用性依赖于系统原生 PDF 插件。

受影响位置至少包括：

- `app/src/components/evidence/evidence-book-pages.tsx`
- `app/src/components/evidence/evidence-book-catalog.tsx`
- `app/src/components/editor/file-preview.tsx` 中的 `PdfNativePreview`

建议修复：

1. 普通材料、证据目录和装册 PDF 均不再挂载原生 `<object>`，统一走跨平台、可测试的 PDF.js Canvas 预览层。
2. PDF.js 不直接 fetch Tauri asset protocol；Rust 校验目标位于已打开案件的规范化根目录内，并检查 PDF 扩展名和 64 MB 上限后，通过原始二进制 IPC 返回文件内容。
3. 将“生成 PDF”和“预览 PDF”拆成独立状态。预览加载失败不得重置案件、活动视图、页码或已生成文件状态。
4. 对普通材料 PDF 预览、已有缓存装册 PDF 进入页面、生成后首次预览、目录 PDF 预览分别增加 macOS 实机回归。

实际落地：

- 普通材料、证据装册和目录 PDF 共用按需加载的 `react-pdf`/PDF.js Canvas 预览，支持分页、缩放和文本层，完全绕开 WebKit PDFPlugin；加载失败时才显示系统应用/Finder 操作。
- PDF.js legacy 主线程、worker、CMap、standard fonts 和 wasm 随安装包本地发布，不依赖外部 CDN；`UniGB-UCS2-H` 等中文 CMap 有专项解析验证。
- 新增受已打开案件规范化根目录限制的 `read_pdf_file_bytes` 原始二进制命令，拒绝未授权路径、符号链接逃逸、非 PDF 和超过 64 MB 的文件，不再依赖 PDF.js 对 asset protocol 的 fetch 支持。该独立授权同时解决了 Unix asset glob 默认不匹配 `.zhenguo` 隐藏目录的问题。
- 自动化覆盖旧 WebKit API 兼容层、IPC ArrayBuffer/数组返回和 PDF 二进制扩展名校验。

验收标准：

- macOS 连续进入“目录”“装册”并生成/重新生成 PDF 20 次，WebKit WebContent 不崩溃，活动页面不跳回案件总览。
- 即使预览器显式返回失败，装册/目录生成成功状态、输出路径和导出操作仍然可用。
- Windows WebView2 行为不回归；两端生成的 PDF 可由系统 PDF 阅读器正常打开。

### 8.5 装册子目录材料漏装及页码不一致

**优先级：新增 P1 / 跨平台证据完整性风险；状态：已修复。**

`EvidenceBookPages.loadPaginationSnapshot` 直接调用 `listDirectory(evidenceDir)`，只把 `evidence/` 第一层的文件转换为 `availablePaths`；`computePageNumbers` 则通过 `listEvidenceFiles -> listOcrCandidates -> flattenFileTree` 递归收集文件。两个阶段使用不同的候选集，导致子目录中的已绑定材料可能进入 `page-map.json`、证据表页码和证据目录，却不进入最终装册 PDF。

本次案件中，`evidence/ocr-images/08-催告函.docx.pdf` 已绑定且页码映射包含该文件，但最终 `.zhenguo/evidence-book-print.pdf` 只有 6 页而不是预期的 7 页。该问题与 macOS WebKit 崩溃无关，在 Windows 上同样可能发生，并且属于静默遗漏证据的高风险缺陷。

建议修复：

1. 页码计算、手工排序、装册合并和目录生成统一使用一个递归、案件相对路径规范化的证据文件收集器。
2. 候选集必须以证据表绑定路径为准，并验证文件真实存在；子目录层级不得通过 basename 扁平化。
3. 生成前比较“已绑定文件集合、页码映射集合、实际合并集合”，存在差异时阻断生成并列出遗漏/失效/不支持文件，禁止静默跳过。
4. 明确区分“不支持格式”和“文件不可读取”；只有用户确认后才允许生成不完整装册，并在结果中保存 skipped manifest。

实际落地：

- `EvidenceBookPages`、页码计算和目录预检统一调用递归 `listOcrCandidates`，候选集始终使用案件相对路径。
- `normalizeEvidencePathForOrdering` 和手工绑定不再按 basename 扁平化，完整保留 `evidence/ocr-images/...` 等多级目录；绝对路径、`..` 越界引用和案件外绑定会被拒绝并阻断生成。
- 新增已绑定、实际存在、可打印三集合分析；缺失、不支持或 PDF 解析失败会在 UI 列出文件和原因并阻断生成。
- Rust 合并器发现任一输入失败即整体返回错误，不再写出部分成功文件；成功结果通过现有同目录临时文件和原子替换落盘，失败时保留旧完整输出。
- 单元测试覆盖 `evidence/ocr-images/08-催告函.docx.pdf`、重复引用去重、迁移失败保留旧凭据和部分装册不得覆盖旧输出。

### 8.6 macOS Keychain 与退出保护

**状态：已修复。**

凭据方案比较：

| 候选 | 兼容性与维护状态 | 结论 |
| --- | --- | --- |
| `open-source-cooperative/keyring-rs` 4.1.4 | 跨 Windows/macOS/Linux，MIT/Apache-2.0，约 750 stars，2026-07-13 仍活跃；项目已在 Windows 使用 | 采用；最小改造启用 Apple native backend |
| `kornelski/rust-security-framework` 3.7.0 | macOS 原生 Security.framework 绑定，MIT/Apache-2.0，约 301 stars，2026-02 仍活跃 | 能力完整但层级过低，会重复封装凭据语义 |
| `lindongchen/tauri-plugin-keychain` 2.0.2 | Tauri 插件，MIT/Apache-2.0，约 12 stars，最后更新 2024-11 | 社区和维护活跃度不足，不替换现有链路 |

实际落地基于 `keyring-rs 4.1.4` 的 `v1` feature，macOS 依赖链为 `apple-native-keyring-store 1.0.1 -> security-framework 3.7.0`。签名 release 构建开放系统凭据后端，沿用现有 token/API Key 明文迁移、覆盖、读取和删除逻辑；自动化测试确认系统凭据写入被拒绝时不会删除旧 Store 数据。由于 `target/debug/zhenguo` 每次重编译都会改变 Keychain 识别的访问身份并对每个凭据连续弹窗，macOS debug 默认改用独立的 `development-credentials.json`，首次启动可在用户确认后把已有 Keychain 凭据导入一次；仅当显式设置 `MAOTOUYING_DEV_KEYCHAIN=1` 时才直接测试真实 Keychain。

macOS 关闭主窗口仍遵循平台习惯隐藏应用；通过菜单或 `Cmd+Q` 真正退出时，如存在 dirty document，会显示放弃修改确认并允许取消退出。

验收标准：

- 根目录和多级子目录中的 PDF/图片均能按绑定顺序各纳入一次，重复引用不会重复装册。
- `page-map.json`、`page-count.json`、证据表页码、证据目录页码和最终正文实际页数保持一致。
- 子目录文件缺失、损坏或格式不支持时，界面明确列出文件和原因，不生成看似成功但缺页的最终结果。
- 增加包含 `evidence/ocr-images/...pdf` 的前端单元测试和 Windows/macOS 端到端样例。

## 9. macOS 代理后续清单

2026-07-15 执行结果如下；未勾选项仍需人工或发布流程完成。

1. [x] 拉取 Windows 修复提交，不重复实现已落地的通用 TS/Rust 逻辑。
2. [x] 运行 `npm install`、`npm run typecheck`、`npm test`、`npm run build`。
3. [x] 运行 macOS 原生 `cargo fmt --all -- --check`、`cargo check --all-targets`、`cargo test --all-targets`、`cargo clippy --all-targets -- -D warnings`。
4. [x] 比较 3 个凭据候选并以最小改造接入 `keyring-rs` macOS Keychain backend；完成迁移成功与拒绝授权不删旧数据测试。
5. 重点验证 POSIX symlink、大小写敏感卷、Unicode 文件名、`/Volumes/...`、Finder alias、同目录 atomic rename 和父目录 fsync 语义。
6. [x] 补齐 macOS 应用退出时 dirty document 提示；关闭窗口继续隐藏，不丢失进程内状态。
7. [x] 静态验证 opener、CSP、OCR URL 和按案件 asset scope；真实支付/验证页面仍需手测。
8. [x] 按第 8.4 节从全部 PDF 入口移除 PDFPlugin，改为受控二进制 IPC + 应用内 PDF.js 预览；普通 PDF、装册 PDF、目录 PDF 和缓存 PDF 的 20 次实机循环仍待执行。
9. [x] 按第 8.5 节统一递归证据候选集并增加子目录自动化样例；Windows/macOS 安装包端到端仍待执行。
10. 按 `docs/macos-signing-notarization.md` 执行签名、公证、staple、DMG 挂载和 Gatekeeper 验证；按 `docs/release-runbook.md` 完成发布检查。
11. 将 macOS 专属修改与验证结果追加到本文；只有需要长期强制的规则才回写 `AGENTS.md`。

## 10. 实施记录

| 日期 | 内容 | 结果 |
| --- | --- | --- |
| 2026-07-13 | 建立评估修复计划 | 完成 |
| 2026-07-13 | 完成 P1/P2/P3 Windows/通用代码修复、批处理器、凭据迁移、CI 与依赖治理 | 完成 |
| 2026-07-13 | 完成前端、Windows Rust、审计、构建和静态发布预检 | 全部通过 |
| 2026-07-14 | 补充 macOS 实机诊断：证据装册/目录原生 PDF 预览触发 WebKit 崩溃；子目录已绑定 PDF 被装册流程静默遗漏 | 新增 P1，待修复 |
| 2026-07-15 | 全部 PDF 入口改为按需 PDF.js legacy Canvas，接入受已打开案件根目录限制的二进制 IPC 和本地 worker/CMap/字体/wasm；macOS debug 使用独立凭据存储并支持一次性 Keychain 导入；完成递归证据完整性校验、退出保护与原子装册输出 | 前端 364 项、macOS Rust 20 项、build/fmt/check/clippy 全部通过；演示案件目录/装册已实机预览 |
| 后续 | 20 次 PDF 工作流实机循环、安装包端到端、签名公证/staple/Gatekeeper | 发布负责人执行 |
