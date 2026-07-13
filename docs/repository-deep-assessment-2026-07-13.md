# 猫头鹰仓库深度评估报告

> 评估日期：2026-07-13
> 评估对象：`main` 分支，提交 `c664803`，应用版本 `0.2.8`
> 评估范围：`app/`、发布手册与仓库规则；按仓库约定未读取 `source/`
> 评估性质：静态代码审查 + 自动化验证 + Windows 侧 Rust 检查；本报告未修改业务代码

## 1. 执行摘要

### 1.1 总体结论

本仓库已经具备较好的工程基础：TypeScript 严格模式开启，前后端能够通过构建，现有 284 个 TypeScript/Rust 测试全部通过，Tauri updater 具备签名配置，LLM 主要出口也有服务端白名单。

但按“律师处理真实案件材料”的风险标准衡量，当前版本仍存在一组需要优先处理的正确性与数据完整性问题。最值得警惕的不是普通 UI 瑕疵，而是以下五类：

1. **可能静默使用错误材料**：OCR 缓存不验证源文件版本，整理稿会因同名文件串档，时间线只读取每份文件前 1500 字符。
2. **可能损坏或丢失案件数据**：AI 文本补丁可以覆盖 PDF/DOCX，JSON 损坏会被当成空数据，持久化普遍不是原子写，未保存编辑在切换视图/案件/退出时可能丢失。
3. **案件隔离和文件系统边界不完整**：案件名可以包含路径片段，AI 新建文件可经符号链接/junction 写出案件目录，目录导入可递归复制自身。
4. **跨案件异步竞态较多**：旧案件加载结果可以覆盖新案件界面；聊天自动保存又在延迟执行时读取“当前案件”，组合后存在把旧案件聊天写入新案件的风险。
5. **大批材料的通用 AI 处理不能可靠闭环**：工具链以 5 轮为软上限，续轮依赖模型输出精确隐藏标记；普通文件工具又以单文件读取为主，导致目录总结、批量比较、分类和审阅经常在尚未覆盖全部材料时被强制收尾。

综合评级建议为：

| 维度 | 评级 | 说明 |
| --- | --- | --- |
| 构建与类型安全 | B+ | 类型检查、前端构建、Windows Rust 检查均通过 |
| 现有自动化测试 | B | 数量可观，但竞态、真实文件系统和故障恢复覆盖不足 |
| 法律材料正确性 | D+ | 存在缓存串档、静默截断和同名文件复用错误 |
| 数据完整性与恢复 | C- | 非原子写、错误降级为空数据、未保存状态未全局管理 |
| 文件系统与桌面安全边界 | C- | 正常路径有部分防护，但新建路径、Tauri 命令和 asset scope 过宽 |
| 发布与依赖治理 | C | 静态预检可用，但依赖审计失败且没有仓库 CI |
| **总体** | **C / 高风险** | **不建议在未处理 P1 项前，把当前实现视为可稳健承载重要原始案件材料** |

本轮未确认 P0 级别的“普通远程输入即可直接触发的 RCE 或全盘接管”。但确认了 13 项 P1 问题，其中多项能造成错误法律分析、文件损坏、案件数据串写、批量任务不完整或磁盘耗尽，建议作为下一版本发布阻断项。

### 1.2 风险分级

- **P0**：立即停用或紧急修复；可直接造成广泛远程入侵或不可逆的大范围损失。
- **P1**：发布阻断；可造成案件数据错误、丢失、越界写入、认证状态错误或严重可用性故障。
- **P2**：高优先级修复；需要特定条件触发，或影响范围相对可控，但不应长期保留。
- **P3**：一般改进；主要影响兼容性、性能、维护性或诊断能力。

## 2. 范围、方法与验证结果

### 2.1 审查范围

本轮重点覆盖：

- 案件创建、打开、切换、材料导入与文件树
- 文档读取、OCR、整理稿、全文索引和目录搜索
- 时间线、证据册、合同审查、文档脱敏
- 草稿编辑、版本历史、聊天与案件记忆持久化
- 账号登录、token 刷新、API Key 同步
- LLM 流式请求、tool use、AI 文件读写权限
- Tauri command、capability、CSP、asset protocol
- updater、发布预检脚本和依赖安全状态

规模盘点：

- `app/src` 与 `app/src-tauri/src` 共约 **352 个 TS/TSX/Rust 文件**
- 共约 **63,801 行** TS/TSX/Rust 代码（含测试）
- 最大的业务/基础文件已超过 1,000 行，包括 `fs.rs`、`evidence-book-store.ts`、`documents.rs`、`llm-providers.ts` 和 `use-chat-send.ts`

### 2.2 已执行验证

| 验证 | 结果 | 备注 |
| --- | --- | --- |
| `npm run typecheck` | 通过 | TypeScript app/node 配置均通过 |
| `npm test` | 通过 | 60 个测试文件，276 个测试通过 |
| 工具链专项测试 | 通过 | `ai-tool-runner` + `chat-store` 共 15 个测试通过；确认当前 5→10 标记协议、同名工具并发 4 和历史结果预算的既有行为 |
| `npm run build` | 通过 | Vite 生产构建成功；存在大 chunk 警告 |
| `npm run bridge:windows:cargo:check` | 通过 | 按仓库规则在 Windows 侧执行 |
| Windows `cargo test` | 通过 | 8 个 Rust 单元测试通过 |
| `npm run release:preflight -- --skip-env --skip-tools` | 通过 | 仅验证静态版本、Tauri 配置和 capability；未验证签名环境、发布工具和产物 |
| `npm audit` | 失败 | 12 项：1 low、8 moderate、3 high |
| `npm audit --omit=dev` | 失败 | 结果仍为 12 项，部分原因是构建/CLI 包被列在生产依赖 |
| Rust advisory audit | 未执行 | Windows 环境未安装 `cargo-audit`；没有擅自安装全局工具 |

### 2.3 评估限制

- 未执行完整 `tauri build`、安装包签名、公证、安装/升级回滚和真实 updater 端到端测试。
- 未在 macOS 上运行应用。
- 未连接真实账户、计费、支付或 LLM/OCR 服务；网络协议部分以客户端和 Rust 边界代码为依据。
- 未对恶意 PDF、压缩炸弹、超大文件、junction 和断电写入做破坏性动态测试。
- 未读取 `source/`，符合仓库规则。

## 3. 架构观察

当前数据流大致如下：

| 层 | 当前做法 | 主要风险点 |
| --- | --- | --- |
| React/Zustand | 多个全局 store + 组件局部状态 | 案件 epoch 缺失、局部 dirty 状态、异步结果晚到 |
| 案件持久化 | 案件目录 + `.zhenguo/*.json` | 直接覆盖写、错误降级为空、缺少恢复副本 |
| 文档正文 | 原生解析/OCR 后写 `.zhenguo/ocr/...txt` | OCR 缓存没有源文件指纹 |
| 搜索 | SQLite FTS + 目录即时搜索 | 文件探测整文件读取、mtime 精度和失败状态问题 |
| AI 文件工具 | 前端校验路径后调用通用 Tauri fs command | 新文件父目录未 canonicalize、文本/二进制未隔离 |
| AI 工具编排 | 5 轮软上限、15 轮控制上限；模型自行决定工具和文件批次 | 续轮协议脆弱、缺少通用批处理、单次链路上下文持续膨胀 |
| 桌面边界 | Tauri invoke + asset protocol | command 接受任意绝对路径，asset scope 为全盘 |
| 网络 | Rust reqwest 代理 LLM/账户/OCR | LLM 有 allowlist；OCR URL 边界缺少同等约束 |

## 4. 风险总览

### 4.1 P1：发布阻断问题

| ID | 问题 | 主要后果 |
| --- | --- | --- |
| P1-01 | OCR 缓存不验证源文件版本 | 使用已经被替换/修改前的旧法律材料 |
| P1-02 | 整理稿按 basename 命名且不校验源文件 | 同名文件串档，脱敏/预览处理错误正文 |
| P1-03 | 时间线只分析每份文件前 1500 字符 | 大量日期和事实被静默遗漏 |
| P1-04 | 搜索、解析、OCR 缺少统一文件大小/内存预算 | 大文件导致 OOM、长时间卡死或高额传输 |
| P1-05 | 新建案件缺少安全名称、边界和重名校验 | 路径逃逸、嵌套创建、覆盖已有案件元数据 |
| P1-06 | 案件/文件异步加载和聊天自动保存存在竞态 | 旧案件数据覆盖新案件 UI，甚至错写到新案件 |
| P1-07 | token refresh 可在 logout 后恢复旧会话 | 用户退出后旧账号重新登录 |
| P1-08 | AI 文本补丁可以覆盖二进制文件 | PDF/DOCX 被写成纯文本并损坏 |
| P1-09 | AI 新建文件可经 symlink/junction 写出案件目录 | 案件目录外任意新文件写入 |
| P1-10 | 目录导入可递归复制自身且复制跟随目录链接 | 磁盘耗尽、路径爆炸、应用卡死 |
| P1-11 | JSON 错误降级为空 + 非原子持久化 | 损坏文件被静默覆盖，案件记录批量丢失 |
| P1-12 | 编辑器 dirty 状态没有覆盖视图/案件/退出导航 | 未保存文书直接丢失 |
| P1-13 | 多文件 AI 任务依赖脆弱的工具续轮协议，且缺少通用批处理器 | 未读完材料即强制收尾，产生不完整甚至误导性的法律分析 |

### 4.2 P2/P3 概览

| ID | 等级 | 问题 |
| --- | --- | --- |
| P2-01 | P2 | OCR/时间线取消信号漏传，原生解析也不能中断 |
| P2-02 | P2 | 草稿版本删除和 50 条上限不删除物理文件，且同 stem 串历史 |
| P2-03 | P2 | 证据条目解绑会删除仍被其他条目引用的全局页码映射 |
| P2-04 | P2 | 证据匹配状态和表格结果不是同一事务，取消后状态/结果不一致 |
| P2-05 | P2 | FTS 同秒修改、failed 永久跳过、支持扩展名集合不一致 |
| P2-06 | P2 | pending patch 只在内存，重启后卡片仍显示可应用 |
| P2-07 | P2 | refresh token 和供应商 API Key 明文存入 Tauri Store |
| P2-08 | P2 | Tauri 文件命令、asset scope、CSP 和 OCR URL 信任边界过宽 |
| P2-09 | P2 | Markdown/更新说明外链未统一经 opener，可能导航主 WebView |
| P2-10 | P2 | 合同审查把全文发送三次，未按上下文预算裁剪或分块 |
| P2-11 | P2 | 合同审查/脱敏历史写失败被静默忽略 |
| P2-12 | P2 | 普通编辑保存没有外部修改检测 |
| P2-13 | P2 | npm 依赖审计存在 12 项漏洞，构建 CLI 被列为生产依赖 |
| P2-14 | P2 | 无仓库 CI、依赖机器人、lint/clippy/audit 发布门禁 |
| P2-15 | P2 | UNC 路径会被 TS 路径工具折叠，网络共享案件可能失效 |
| P3-01 | P3 | 目录列表 truncated 时 `total` 不是实际总数 |
| P3-02 | P3 | 生产构建存在 821 KB/919 KB 级 chunk |
| P3-03 | P3 | 聊天中的结构化分析详情只在内存，重启后只能降级显示摘要 |

## 5. P1 详细问题

### P1-01 OCR 缓存不验证源文件版本

**证据**

- `app/src/lib/ocr-cache.ts:241-259`：缓存文件只保存正文，没有源文件 size、mtime、hash、解析器版本或 OCR 模型元数据。
- `app/src/lib/ocr-cache.ts:309-318`：只要缓存文本存在就直接返回。
- `app/src/lib/document-text.ts:63-70`：所有统一文档读取入口优先无条件采用缓存。
- `app/src-tauri/src/commands/fts.rs:451-472`：FTS 也会把该缓存当作当前源文件正文。

**触发场景**

1. 律师把 `materials/合同.pdf` 替换为修订版，但保留原路径。
2. `.zhenguo/ocr/materials/合同.pdf.txt` 仍然存在。
3. AI 阅读、时间线、证据匹配、合同审查和 FTS 继续使用旧文本。
4. FTS 甚至可能以新源文件 mtime 重新记录这份旧 OCR 文本，使错误继续固化。

**影响**

这是法律场景下的核心正确性缺陷。用户看到的是“已处理当前文件”，实际分析的可能是旧版本合同、旧证据或旧笔录。

**建议**

- 缓存改为“正文 + 元数据”结构，至少记录：规范相对路径、size、mtime 纳秒、SHA-256、提取方式、解析器/OCR 模型和缓存 schema 版本。
- 命中时先快速比较 size/mtime；法律材料建议最终以 hash 确认。
- FTS 记录源指纹和正文缓存指纹，不只记录秒级 mtime。
- 增加旧缓存迁移策略：没有元数据的缓存视为待验证，而不是永久有效。

**必须补测**

- 同路径文件内容变化、大小不变、mtime 变化。
- 同路径文件内容变化且发生在同一秒。
- OCR 模型/解析器版本升级后重建。
- 文件删除、移动、恢复后的缓存行为。

### P1-02 整理稿按 basename 命名，且复用时不校验来源

**证据**

- `app/src/lib/ocr-draft.ts:14-26`：目标名只来自源文件 basename。
- `app/src/lib/document-extract-pipeline.ts:156-171`：`reuseExisting=true` 时直接读取该路径并当成当前文件正文。

**触发场景**

- `materials/A/合同.pdf` 和 `evidence/B/合同.pdf` 都映射为 `drafts/整理 - 合同.pdf.md`。
- 第二份文件处理时会直接复用第一份文件的整理稿。
- 即使只有一份文件，源 PDF 更新后，旧整理稿仍会被继续复用。

**影响**

脱敏、文档预览和后续 AI 工作流可能处理完全不同的文件内容，且界面提示为“已命中整理后文档”。

**建议**

- 整理稿路径应包含稳定来源标识，例如镜像相对目录，或 `basename + relative-path hash`。
- 整理稿头部/伴随元数据必须记录源相对路径和源指纹。
- 复用前验证指纹；不匹配时生成新稿或明确提示用户。
- 迁移旧命名时先识别来源，无法识别的旧稿不得自动绑定。

### P1-03 时间线只分析每份文件前 1500 字符

**证据**

- `app/src/lib/timeline-generator.ts:164-179`：构建消息时对正文 `slice(0, 1500)`。
- `app/src/lib/timeline-generator.ts:223-240`：提取函数再次只保留前 1500 字符。

**影响**

合同、判决书、庭审笔录和聊天记录中的日期通常分布在全文。当前实现会静默遗漏第 1500 字符之后的事件，却仍把文件记为已处理。1500 个中文字符往往只覆盖一两页。

**建议**

- 按 8k–16k 字符分块，保留合理重叠；对每块提取结构化事件后合并。
- 合并时保留来源文件、块位置/页码和原文摘录，不能只保留文件名。
- 去重逻辑应合并 refs，而不是仅按 `date::event` 丢弃后续来源。
- 时间线索引记录源指纹和提取算法版本，支持重新运行。

**必须补测**

- 唯一日期位于 1500 字符之后。
- 同一事件由多份证据支持。
- 跨块事件、模糊日期和超长文档。

### P1-04 文档处理缺少统一资源预算

**证据**

- `app/src-tauri/src/commands/fts.rs:762-767`：为了判断“像不像文本”，先 `fs::read` 整个文件，再只检查前 1024 字节。
- `app/src-tauri/src/commands/search.rs:473-478`：目录搜索存在同样问题。
- `app/src-tauri/src/commands/documents.rs:510-526`：OCR 将整个文件读入内存，再转为 base64/data URI，没有大小上限。
- `app/src-tauri/src/commands/fs.rs:394-396`、`472-474`：PDF/DOCX 原生解析也整体读入内存。

**触发场景**

- 案件目录中包含数 GB 的视频、PST、DAT 或未知扩展名镜像文件。
- 即时搜索或 FTS 为探测类型把文件一次性读入内存。
- 大型扫描 PDF 在 OCR 时同时产生原始 bytes、base64 字符串和 JSON 请求体，峰值内存远高于文件本身。
- 恶意/异常 Office 压缩包可能产生超大解压内容。

**影响**

WebView/Rust 进程卡死、OOM、系统换页、OCR 请求超时或意外产生大额调用成本。

**建议**

- 文本探测只打开文件并读取固定前缀，禁止 `fs::read`。
- 所有文档入口先检查 metadata，建立统一的“文件大小、解压大小、页数、条目数、耗时”预算。
- OCR 超过阈值时拒绝并提示拆分；长期改为流式上传或服务端对象上传，不构造超大 data URI。
- ZIP/Office 解析限制 entry 数量和总解压字节，防止 archive bomb。
- 把取消信号传入解析和网络层。

### P1-05 案件创建允许路径片段并覆盖已有目录元数据

**证据**

- `app/src/components/case/create-case-dialog.tsx:50-70`：只验证非空。
- `app/src/commands/fs.ts:239-263`：直接拼接 `parentDir/name`，调用递归建目录并写 `.zhenguo/case.json`。

**触发场景**

- 案件名为 `..`、`.`、`A/B`、`A\B` 或带 Windows 保留名。
- 同名目录已存在时，`createDirectory` 仍成功，随后创建子目录并覆盖原有 `case.json`。

**影响**

可以逃离用户所选父目录、把普通目录改造成案件、覆盖现有案件元数据，或创建用户未预期的多层路径。

**建议**

- 案件名必须是单个安全文件名 segment，拒绝 `.`、`..`、路径分隔符、控制字符、结尾点/空格和 Windows 保留名。
- canonicalize 父目录，并在 Rust 边界验证目标的最近存在父目录仍在该父目录下。
- 使用“目标必须不存在”的创建语义；已有目录应明确提供“导入现有案件”流程，不能静默初始化。
- 案件目录和元数据应通过一个专用 Rust command 原子创建。

### P1-06 跨案件/跨文件异步竞态可导致显示和持久化串案

**证据**

- `app/src/App.tsx:172-259`：启动自动打开和手动打开都调用无 generation token 的 `handleCaseOpened`；文件树和聊天加载完成后直接写全局 store。
- `app/src/stores/timeline-events-store.ts:26-48`：旧案件读取完成后不检查当前 `casePath`。
- `app/src/components/memory/memory-panel.tsx:89-98`：读取完成后直接 `setItems`，无取消标记。
- `app/src/stores/evidence-book-store.ts:448-472`：`loadBook` 首次写入也没有请求 token。
- `app/src/components/layout/preview-panel.tsx:17-37`：快速切换两个文本文件时，旧文件的慢读取可覆盖新文件正文。
- `app/src/lib/auto-save.ts:7-17`：定时器执行时读取“当前案件”，但保存的是订阅回调捕获的聊天 state。
- `app/src/App.tsx:88-90`：自动保存订阅没有清理；重新登录会再次订阅。

**典型串案链路**

1. 案件 A 的聊天加载较慢。
2. 用户打开案件 B，B 先加载完成。
3. A 随后完成并覆盖全局聊天 store。
4. 自动保存延迟触发时读取当前案件 B，却把捕获的 A 聊天写入 B。

**影响**

错误材料显示在错误文件名下、旧案件事件/记忆覆盖当前界面、聊天记录跨案件写入。对律师产品而言，这属于严重案件隔离缺陷。

**建议**

- 增加全局 `caseLoadGeneration` 或 request token；所有异步完成回写前同时校验 token 和 casePath。
- 文件预览使用局部 request id/cleanup guard，正文状态最好与文件路径绑定，而不是一个全局字符串。
- `setupAutoSave` 返回 unsubscribe，并在 effect cleanup 中调用。
- 自动保存调度时同时捕获 casePath 和快照；每个案件使用串行写队列，禁止跨案件共享一个 timer。
- 所有 case-scoped store 采用统一初始化模板，避免每个组件自行实现。

**必须补测**

- 用可控延迟模拟 A→B 快速切换，验证任何 A 结果都不能写入 B。
- 自动打开与手动打开并发。
- logout/login 后订阅数量。
- 快速点击两个不同文本文件。

### P1-07 logout 后在途 refresh 可以“复活”旧会话

**证据**

- `app/src/lib/api-client.ts:360-394`：refresh 捕获旧 state，响应后无条件调用当前 store 的 `setSession`。
- `app/src/stores/auth-store.ts:299-325`：logout 清理本地状态，但没有使在途 refresh 失效。

**触发场景**

1. 请求收到 401，开始刷新 token。
2. 用户在 refresh 返回前退出或切换账号。
3. 旧 refresh 成功返回。
4. `setSession` 把旧账号 token 再次写回 store 和磁盘。

**影响**

用户明确退出后重新处于旧账号登录状态；切换账号时也可能发生会话交叉。

**建议**

- 维护 auth generation；login/logout/clearSession 每次递增。
- refresh 捕获 generation 和 refresh token，响应后只有两者仍一致才允许提交。
- logout 时取消 refresh 请求，或至少让其结果失效。
- `setSession` 应支持 compare-and-set，而不是任何调用者都可无条件恢复状态。

### P1-08 AI 文本补丁可以把 PDF/DOCX 写成纯文本

**证据**

- `app/src/lib/ai-tools/propose-text-patch.ts:104-158`：只校验目标在案件内，不限制文本扩展名。
- `app/src-tauri/src/commands/fs.rs:51-99`：`read_file` 对 PDF/DOCX 返回提取后的文本。
- `app/src/stores/pending-patch-store.ts:220-247`：应用时把补丁结果通过 `writeFile` 写回原路径。

**触发场景**

AI 对 `materials/合同.pdf` 提议文本补丁。读取阶段得到 PDF 提取文本，用户确认后，应用阶段把纯文本覆盖到 `合同.pdf`。

**影响**

原始证据/合同文件被直接破坏。现有“覆盖材料”权限确认不能弥补文件类型错误，因为用户预期的是修改内容，不是销毁容器格式。

**建议**

- `propose_text_patch` 只允许明确的纯文本扩展名。
- 使用专用 raw text command，拒绝 NUL 字节和非文本内容；不能复用“文档提取型” `read_file`。
- PDF/DOCX 修改必须走格式专用工具并输出新文件，不应覆盖原件。
- 提案和应用两个阶段都重复验证文件类型，避免状态漂移。

### P1-09 AI 新建文件存在 symlink/junction 越界

**证据**

- `app/src/lib/ai-tools/shared/case-paths.ts:197-227`：对不存在目标只做字符串级 `startsWith(caseRoot)`。
- `app/src/lib/ai-tools/write-text-file.ts:71-91`、`app/src/lib/ai-tools/write-docx-file.ts:56-80`：新文件直接使用该结果。

**触发场景**

- 案件内存在 `drafts/link`，它是指向案件外目录的 symlink 或 Windows junction。
- AI 新建 `drafts/link/new.md`。
- 字符串路径仍以案件根开头，但操作系统实际写入案件外。

**影响**

具备 `write_new_draft` 权限的 AI 工具可写出案件边界。

**建议**

- 对不存在目标 canonicalize “最近存在的父目录”，确认其真实路径在 canonical case root 内。
- 使用 `symlink_metadata` 检查路径链，默认拒绝任何 symlink/junction 父目录。
- 文件创建和最终 open 应尽量放在 Rust 同一个受约束 command 内，降低前端校验后的 TOCTOU 窗口。

### P1-10 目录导入可递归复制自身

**证据**

- `app/src/components/case/import-materials-dialog.tsx:137-147`：UI 只检查目标路径当前是否存在。
- `app/src-tauri/src/commands/fs.rs:1237-1283`：先创建 destination，再递归遍历 source；没有判断 destination 是否位于 source 内，也跟随 `path.is_dir()` 识别到的目录链接。
- `app/src-tauri/src/commands/fs.rs:1155-1208`：普通文件树递归也会跟随目录 symlink/junction，虽有 30 层上限但可能重复展开。

**触发场景**

选择 `case/materials` 作为导入源，目标会成为 `case/materials/materials`。创建目标后，遍历源目录又看到新目标，继续复制成更深层级。

**影响**

磁盘快速耗尽、路径过长、应用卡死；junction 环也会产生类似问题。

**建议**

- Rust 层 canonicalize source 和 destination 的最近存在父目录。
- 拒绝 source==destination、destination 位于 source 内，以及 source 位于 destination 内的危险组合。
- 默认不跟随目录 symlink/junction；若未来支持，必须维护 visited file identity。
- 失败时清理本次创建的部分目标目录，避免残留半成品。

### P1-11 持久化会把损坏数据当成空数据，且写入非原子

**证据**

- `app/src/lib/json-file-store.ts:4-16`：文件不存在、权限错误、JSON 损坏全部返回同一个 fallback。
- `app/src/lib/timeline-events-persistence.ts:24-37`：时间线同样把任何读取/解析错误当成空数组。
- `app/src/commands/fs.ts:278-305`：`case.json` 损坏会被当成“无元数据案件”继续打开。
- `app/src-tauri/src/commands/fs.rs:936-944`：`write_file` 直接 `fs::write` 原路径。
- `app/src/lib/persist.ts:78-108`：聊天列表和各会话文件分多次直接覆盖，没有事务。

**触发场景**

- 进程崩溃、断电、磁盘满或杀毒软件短暂占用导致 JSON 半写。
- 下次读取返回空数据。
- 用户新增一条记忆/事件或系统自动保存，空数据覆盖原损坏文件，旧内容难以恢复。

**影响**

案件记忆、时间线、证据册、聊天、合同审查历史和脱敏历史都可能出现静默数据丢失。

**建议**

- 区分 NotFound、ParseError、PermissionDenied 和 IO Error；只有 NotFound 才能返回空初始值。
- 建立统一原子写 helper：同目录 temp 写入、flush/fsync、可选备份、rename 替换。
- JSON 写入前做 schema 验证；读取损坏时保留原文件、提示用户并提供恢复。
- 多文件聊天持久化使用 manifest/revision，或至少串行写队列和“最后完整快照”。
- 对关键 `.zhenguo` 文件保留滚动备份。

### P1-12 未保存文书可在视图/案件/退出时丢失

**证据**

- `app/src/components/editor/markdown-editor.tsx:36-107`：dirty 只存在组件局部状态；只有 `filePath` prop 变化时询问。
- `app/src/components/layout/content-area.tsx:221-260`：切换 activeView 会直接卸载编辑器。
- `app/src/components/layout/icon-sidebar.tsx:47-49`、`143-149`：切视图和切案件没有 dirty guard。
- `app/src-tauri/src/lib.rs:55-80`：Windows 退出只询问“是否退出”，不知道文书是否未保存。

**影响**

用户切到 AI、设置、账户、时间线，切换案件或退出应用时，尚未保存的编辑内容会随组件卸载而丢失。

**建议**

- 将 dirty 文档注册到全局 editor session store，以 `casePath + filePath` 为键。
- 所有导航、切案和窗口关闭统一经过 navigation guard。
- 退出确认应明确列出未保存文档；可选提供恢复日志/自动草稿，而不是只依赖手动保存。
- 保存前记录加载时 hash，顺便解决外部修改覆盖问题。

### P1-13 多文件 AI 任务会被脆弱的工具轮次协议截断

**结论先行**

用户看到的“工具调用超过上限，已强制结束工具链路”并不等于“已经调用了 5 个工具”。当前限制针对的是 **LLM → 工具 → LLM 的往返轮次**：5 轮是软上限，代码还允许申请两次追加，控制循环最多到 15 轮。问题在于续轮依赖模型按精确格式输出隐藏标记，普通文件工具又缺少确定性的批量抽象，所以真实的大批材料任务经常在第 6 轮就被误判为应当终止。

**当前轮次语义**

| 阶段 | 实际行为 |
| --- | --- |
| 第 1–5 轮 | 正常允许模型返回一个或多个工具调用 |
| 第 6 轮 | 注入软上限提示；只有回答开头精确出现 `[REQUEST_MORE_ROUNDS]` 才把软上限增至 10，否则本轮新工具调用被拒绝并强制生成无工具最终答复 |
| 第 11 轮 | 采用同一隐藏标记协议，成功时把软上限增至 15 |
| 第 15 轮 | 请求被强制设置为 `toolChoice: "none"`；因此“15”包含控制/最终答复轮，并不等于稳定可执行 15 轮工具 |

同一轮可以有多个工具调用。`ai-tool-runner.ts` 用 `Promise.all` 执行一轮内的调用，并把同名工具并发限制为 4；现有测试甚至在一轮内构造了 12 个 `read_file` 调用。因此理论上 5 轮可以处理超过 5 个文件，真正的瓶颈是模型是否主动批量发起调用、单轮结果是否超出上下文，以及应用有没有可靠记录“哪些文件已处理”。

**证据**

- `app/src/lib/ai-tool-runner.ts:11-15`：重复调用阈值为 3，同名工具并发为 4，软上限为 5，控制循环硬上限为 15。
- `app/src/lib/ai-tool-runner.ts:85-110`：追加轮次要求回答开头精确出现 `[REQUEST_MORE_ROUNDS]`。
- `app/src/lib/ai-tool-runner.ts:132-212`：第 6/11 轮根据上述文本标记决定是否继续；未带标记却继续调用工具时会进入 limit exceeded 分支。
- `app/src/lib/ai-tool-runner.ts:264-319`：同轮工具通过 `Promise.all` 执行，每个同名工具使用并发度 4 的 semaphore。
- `app/src/lib/use-chat-send.ts:928-945`：无论当前软上限已经是 10 还是 15，UI 都固定显示“已用 round / 5 轮工具调用”；任何 limit exceeded 都显示“工具调用超过上限”，没有区分“第 6 轮未声明续期”和“真正达到最终预算”。
- `app/src/lib/use-chat-send.ts:563-577`：系统提示只要求模型“规划好每一轮”，没有明确要求先清点文件、同轮批量读取、维护已处理清单或按批次归并。
- `app/src/lib/ai-tools/read-file.ts:17-18`、`app/src/lib/ai-tools/definitions.ts:19-32`：普通读取一次只接收一个 path，默认 8 KB、最高 64 KB。
- `app/src/lib/ai-tools/list-directory.ts:16-17`：目录列表最多返回 500 项；`app/src-tauri/src/commands/search.rs:15`、`:208-212`：目录搜索最多扫描 200 个文件；两者都可能在大目录未覆盖完时返回截断结果。
- `app/src/lib/tool-result-budget.ts:4-6`、`app/src/stores/chat-store.ts:489-565`：历史工具结果有单项 12 KB、合计 32 KB 的预算，但只在下一次用户发送消息、重建历史时压缩。
- `app/src/lib/ai-tool-runner.ts:313-318`：同一次正在运行的工具链会把每个完整结果直接追加到 `conversationMessages`，没有使用上述预算，也没有按 `maxContextSize` 裁剪。若一轮读取 12 个 64 KB 片段，理论上下一轮会额外携带约 768 KB 工具正文，可能在到达轮次上限前先触发模型上下文错误。
- `app/src/lib/tool-result-refs.ts:26-27`、`:50-74`：工具结果 ref 只存在进程内 `Map`；聊天虽然会持久化 refId，但应用重启后无法恢复映射，不能作为可恢复的批量任务 checkpoint。
- `app/src/lib/__tests__/ai-tool-runner.test.ts:123-198`：测试覆盖了 5→10 的精确标记成功路径和第 6 轮未申请时的强制收尾，但没有覆盖 10→15、最终控制轮、各 provider 对标记的兼容性、UI 预算显示或大批结果的单链路上下文预算。

**为什么用户会频繁遇到**

1. 常见模型在需要继续时会直接返回下一批 tool calls，而不会先输出隐藏文本标记；此时即使任务合理、预算尚可扩展，也会在第 6 轮被拒绝。
2. 不同 provider 对“文本 + tool call 同时返回”的习惯和流式事件格式不同，使用正文魔法字符串作为控制协议天然不稳定。
3. “总览整个目录”通常先列目录，再逐文件读取。若模型每轮只读取一个文件，5 轮很快耗尽；当前提示没有强制同轮批量调用。
4. 即便模型一次并行读取很多文件，完整结果会在当前链路中累积，缺少 map 阶段的小型结构化结果和总上下文预算。
5. 列表/搜索出现 `truncated: true` 后，应用没有自动分页或生成剩余文件批次；是否继续完全依赖模型临场判断。
6. 普通聊天没有持久化的文件清单、成功/失败状态、断点和恢复入口，中断后用户只能重新发问，容易重复读取并再次撞上限制。

**影响**

- 用户要求“总结全部材料、比较全部合同、逐份分类、找出所有矛盾”时，模型可能只读到前几份文件便被强制收尾。
- 强制最终答复依赖模型主动说明覆盖范围；产品层没有基于已处理文件清单验证“全部”是否真的完成，存在把部分结果误当完整结论的风险。
- UI 把软决策失败统一描述成“超过上限”，用户无法判断是任务过大、模型未遵循续轮协议、目录被截断，还是确实达到最终预算。
- 简单提高轮次会同步放大 token 成本、上下文溢出、重复调用和长时间占用，不能从根本上解决批量处理。

**当前版本下用户可行的处理方式**

- 关键词检索类问题优先对文件夹提问，让模型调用目录搜索；但要留意最多扫描 200 个文件和 `truncated` 标志。
- 时间线任务使用已有的 `run_timeline_extraction(scope=directory/case)`；它在一次高层工具调用内部枚举文件、以 3 个 worker 处理并报告 `processedFiles/totalFiles`，不需要聊天模型逐文件消耗工具轮次。
- OCR 缓存、证据册等已有独立批处理界面的能力，应从对应工作流进入，而不是让普通聊天逐文件驱动。
- 对“任意目录的批量摘要/比较/分类/审阅”，当前没有可靠的一次性通用入口；在架构改造前只能按子目录或明确文件批次拆分，并要求每批列出已处理文件和未处理文件。产品不应向用户承诺普通聊天能够稳定一次覆盖任意数量文件。

**Codex 处理大量文件的方式为什么不同**

Codex 不受本应用 `ai-tool-runner.ts` 中 5 轮软上限的约束，但也不是把整个仓库无上限地塞进模型上下文。它主要把批量循环交给确定性工具：

- 一条 `rg`、文件清单、类型检查、测试或静态分析命令可以在进程内扫描成百上千个文件，这在模型侧只算一次工具执行，而不是逐文件一轮。
- 先批量搜索和过滤，再读取命中位置附近的片段；模型消费的是压缩后的证据，而不是每个文件全文。
- 对重复规则使用脚本/编译器/测试框架做 map，保留文件路径和行号，再由模型归并风险和解释原因。
- 长任务按子系统分块，并把中间结论落到计划或文档中；失败后从明确的剩余清单继续，而不是依赖模型记住游标。
- 仍然受上下文、执行时间、成本和平台工具限制；优势不是“无限”，而是批量命令、确定性循环、过滤和 checkpoint。此次仓库评估也采用了这种方式，并按仓库规则没有启用子代理。

**建议方案**

不建议只把 `SOFT_TOOL_ROUND_LIMIT` 从 5 改成 20。正确方向是把“文件循环”从模型的自由工具链移到应用层的确定性任务执行器：

1. 新增通用目录任务，例如批量摘要、分类、比较、信息抽取；输入是 scope、筛选条件、任务模板和输出格式，而不是让模型反复猜下一个 path。
2. 应用层先生成稳定文件 manifest，并记录总数、已处理、失败、跳过和源文件 fingerprint；模型只负责每批分析，不负责维护循环游标。
3. 按文件数、文本字节、估算 token 和成本联合分批。map 阶段只返回固定 schema 的小结果并立即持久化，reduce 阶段只消费这些压缩结果生成总报告。
4. 复用时间线现有的 worker queue、进度回调和后台任务 UI，但补齐通用任务类型、失败重试、取消后的 checkpoint、应用重启后的恢复以及结果可追溯到源文件。
5. 普通对话的续轮应改成应用层状态机：在未超过文件/token/费用/耗时/重复调用预算时自动批准合理续轮，不依赖模型输出隐藏字符串；达到预算时返回结构化终止原因。
6. 在每次把工具结果重新送入 LLM 前应用单轮和全链路上下文预算。批量读取工具应返回 ref/摘要/元数据，正文按需分块拉取，不能把几十个完整文件直接塞回下一轮。
7. UI 显示“已处理 37/120 个文件、当前第 4 批、失败 2 个、预计预算”，并提供取消/继续；不要再固定显示“round / 5”。错误文案至少区分软续轮未批准、硬预算耗尽、上下文过大、目录扫描截断和重复调用保护。
8. 最终产物写入前验证 manifest：只有所有必需文件进入成功或用户确认的跳过状态，才允许标记“已完成全部材料”；否则必须显式标记为部分结果。

## 6. P2 详细问题

### P2-01 取消语义不完整

- `app/src/stores/evidence-book-store.ts:670-686`、`app/src/lib/ocr-cache.ts:607-616`、`app/src/lib/timeline-generator.ts:285-292` 调用共享 OCR/文档读取时漏传已有的 AbortSignal。
- `app/src/lib/document-text.ts:78-89` 的原生解析调用 `preprocessFile`，即使上层传入 signal，解析过程中也无法中断。

结果是用户点击取消后，最长约 180 秒的 OCR 请求或大型原生解析仍可能继续，随后写缓存、重建索引或产生费用。

建议统一要求所有长任务显式接收 signal；缺少 signal 的调用在类型层禁止。Rust 原生解析应提供 request id/cancel state，或拆成可检查取消的任务。

### P2-02 草稿版本删除不删除文件，且同 stem 串历史

- `app/src/lib/draft-versions.ts:14-22`：版本目录只按去扩展名的 stem 生成，`合同.md` 和 `合同.txt` 共用目录/元数据。
- `app/src/lib/draft-versions.ts:50-65`：超过 50 条只裁剪 `versions.json`；删除也只改元数据。

这会留下不可见的敏感文书孤儿文件，且不同扩展名可能复用相同版本 ID。应使用完整文件名或路径 hash 隔离版本，裁剪/删除时同步删除物理文件，并对失败提供明确状态。

### P2-03 证据文件仍被引用时，页码映射可能被删除

`app/src/stores/evidence-book-store.ts:523-553` 在某一条目解绑文件时直接删除全局 `pageMap[filePath]` 和 `pageCountMap[filePath]`，没有检查其他证据条目是否仍引用该文件。

建议从整本证据册重新计算当前引用集合，仅清理全局已无引用的路径，并增加“同一文件被两个条目引用，解绑其中一个”的回归测试。

### P2-04 证据匹配的持久化不是一致性事务

`app/src/stores/evidence-book-store.ts:950-1020` 每批先把 proof item status 写入磁盘，所有组完成后才统一写 table entries。中途取消/失败时，状态可能显示 matched，但新增匹配结果尚未落盘。

建议每批将 status 和 entries 作为一个 checkpoint 原子提交，或取消时回滚本轮状态；同时记录 run id，便于恢复和审计。

### P2-05 FTS 新鲜度、失败重试和类型集合不完整

- `app/src-tauri/src/commands/fts.rs:795-804` 只保存秒级 mtime，同一秒内修改可能被跳过。
- `app/src-tauri/src/commands/fts.rs:446-449` 把 `failed` 当作“源文件未变即可永久跳过”的终态。
- `app/src-tauri/src/commands/fts.rs:27-33` 的 `PREPROCESS_EXTS` 只有 docx/xlsx，而底层解析器实际支持 xls/ods 等格式。

建议保存 size + 纳秒 mtime + 可选 hash + parser schema version；显式“重建索引”应重试 failed；统一从一份文档策略表生成支持集合。

### P2-06 pending patch 重启后显示状态与真实能力不一致

- `app/src/stores/pending-patch-store.ts:55-105`：完整 patch 只保存在内存。
- `app/src/components/chat/patch-proposal-card.tsx:60-77`：聊天记录恢复后仍根据持久化 part 显示“待审阅”。
- `app/src/components/chat/patch-proposal-card.tsx:113-133`：点击应用得到 `cancelled` 时没有用户提示。

应选择其一：

1. 安全持久化 pending patch 和 base hash；或
2. 重启后将卡片明确标为“已失效，需要重新生成”，禁用应用按钮。

### P2-07 token 和 API Key 明文持久化

- `app/src/lib/account-store.ts:101-125`：access/refresh token 写入 `account.json`。
- `app/src/lib/project-store.ts:93-106`：供应商 API Keys 写入 `app-state.json`。

Tauri Store 是普通 JSON 配置，不等于系统凭据保险库。本地同用户恶意程序、备份同步或误传日志都可能读取。

建议优先把 refresh token 和第三方供应商 Key 迁移到 Windows Credential Manager/macOS Keychain；实现前按仓库“不造轮子”规则评估成熟方案。access token 可尽量只驻留内存。

### P2-08 Tauri 权限和网络边界的爆炸半径过大

**证据**

- `app/src-tauri/src/lib.rs:19-48` 暴露的文件 command 接受任意绝对路径，没有案件根上下文。
- `app/src-tauri/tauri.conf.json:22-27`：`assetProtocol.scope=["**"]`，可读取全盘 asset。
- 同一 CSP 的 `connect-src` 允许任意 `https:` 和 `http:`。
- `app/src-tauri/src/commands/documents.rs:362-397`、`427-439`：OCR 接受前端提供的任意 `api_url` 并携带 Bearer API Key。

当前没有确认一个可直接利用的 WebView XSS，因此这是“纵深防御/爆炸半径”问题，而不是已确认远程利用链。但一旦发生前端注入、恶意导航或依赖漏洞，攻击面会从 UI 扩展为任意本机文件读写删除和 API Key 外传。

建议：

- 文件 command 改为 `case_root + relative_path`，在 Rust 边界做 canonical containment。
- 新建文件使用最近存在父目录 canonicalize 和 symlink 检查。
- asset protocol 改为动态授权已打开案件/已选择文件，或通过受控读取返回 blob。
- OCR URL 用 URL parser 校验 scheme 和精确 host，与 LLM allowlist 对齐。
- 收窄 CSP 的网络域名和远程 frame 域名。

### P2-09 外链没有统一通过系统 opener

- `app/src/components/markdown/markdown-content-renderer.tsx:61-64`：普通 Markdown 链接为原生 anchor。
- `app/src/components/update/mandatory-update-dialog.tsx:188-196`：强制更新说明也使用默认 anchor。
- `app/src/components/settings/settings-about.tsx:299-302` 虽使用 `target="_blank"`，仍未统一由 opener 控制。

在桌面 WebView 中，链接应统一拦截，校验 `https`，再调用系统浏览器 opener；禁止 `file:`、`javascript:`、自定义高风险 scheme 和主 WebView 导航。

### P2-10 合同审查全文重复发送，且没有输入预算

- `app/src/lib/contract-review-task.ts:511-540`：要素、风险、摘要三个阶段都使用完整合同文本。
- `app/src/lib/contract-review-prompts.ts:116-220`：三组消息均嵌入全文。
- `app/src/lib/llm-client.ts:510-518`：通用 `streamChat` 不会依据 `maxContextSize` 自动裁剪输入。

长合同会造成 token 成本放大、上下文超限或尾部内容被上游截断。建议先分块抽取条款/要素和可追溯摘录，再让摘要阶段消费结构化结果；发送前做明确 token/字符预算和覆盖率检查。

### P2-11 业务完成但历史写失败被静默吞掉

- `app/src/lib/contract-review-task.ts:546-558`
- `app/src/lib/document-desensitization-task.ts:598-616`

两条链路都在历史落盘失败时继续报告任务完成。用户会看到结果，但下次打开历史消失。

建议把“主产物完成、历史记录失败”作为可见的 partial success；后台重试，并允许从产物重建索引。

### P2-12 普通编辑会覆盖外部程序修改

`app/src/components/editor/markdown-editor.tsx:203-220` 保存时直接覆盖文件，没有比较加载时 hash/mtime。律师可能同时用 Word/WPS、同步盘或其他编辑器修改文件，猫头鹰会把外部新版本覆盖掉。

建议加载时保存 raw hash，保存前重新读取并 compare-and-set；冲突时提供 diff/另存为，而不是最后写入者获胜。

### P2-13 依赖审计失败

当前 `npm audit` 报告 **12 项漏洞：1 low、8 moderate、3 high**。

关键链路：

- `vite@8.0.3`：多项开发服务器任意文件读取/路径绕过高危公告。
- `dompurify@3.4.0`：由 Milkdown 运行时链路引入，多项 moderate 公告。
- `hono@4.12.10`、`fast-uri@3.1.0` 等：主要由 `shadcn` CLI → MCP SDK 传递引入。
- `app/package.json:28` 的 `@tailwindcss/vite` 和 `:50` 的 `shadcn` 属于构建/脚手架工具，却列在 `dependencies`，使 `--omit=dev` 仍保留较大工具链攻击面。

风险需要按可达性区分：Vite/Hono 多数不是打包后的 WebView 运行时代码，但会影响开发机、安装和 CI；DOMPurify 位于编辑器运行时链路，升级优先级更高。

建议在独立修复分支更新 lockfile、把构建 CLI 移到 `devDependencies`，再执行完整编辑器、构建和 Tauri 回归。不要在未验证的情况下直接自动升级并发布。

### P2-14 缺少持续质量门禁

仓库没有发现 CI workflow、Dependabot/Renovate 配置、lint script、Rust clippy/rustfmt 门禁或自动 cargo advisory 扫描。当前 `release-preflight` 主要检查版本、Tauri updater 配置、环境变量、工具和产物存在性，没有执行类型、测试、构建和依赖审计。

建议建立 Windows 为主的发布 CI：

1. typecheck、Vitest、Vite build。
2. Windows cargo check/test、rustfmt、clippy。
3. npm audit 和 Rust advisory audit。
4. 版本一致性、签名环境、产物签名、updater manifest 与安装升级冒烟。
5. 失败即阻断发布，并保留构建日志和产物哈希。

### P2-15 UNC 网络共享路径会被错误折叠

- `app/src/lib/path-utils.ts:9-49` 的 `resolvePath` 只保留一个前导斜杠。
- `app/src/lib/path-utils.ts:55-60` 的 `joinPath` 把连续斜杠全部压成一个。
- Rust canonicalize 对 UNC 会返回 `//server/share/...`，进入 TS 后可能变成 `/server/share/...`。

律师事务所常用 NAS/Windows 文件服务器保存案件。应把 UNC 作为一等路径形式，增加 `\\server\share`、`//server/share`、盘符和大小写组合测试。

## 7. P3 与维护性问题

### P3-01 目录列表 total 语义不准确

`app/src-tauri/src/commands/fs.rs:1017-1099` 达到 `max_entries` 后立即停止扫描，因此 `truncated=true` 时 `total` 只是“扫描到上限附近的数量”，不是实际总数。字段应改名为 `scanned/returned`，或继续轻量计数。

### P3-02 前端 chunk 较大

生产构建成功，但生成：

- 主 index chunk 约 821 KB
- Milkdown editor chunk 约 919 KB
- 构建工具提示多个 chunk 超过 500 KB

桌面环境影响低于 Web 首屏，但仍会增加启动、更新包和低配设备内存压力。可继续拆分编辑器语言包、图表/账户模块和仅工作流使用的依赖。

### P3-03 结构化分析详情仅在内存

`app/src/stores/analysis-result-store.ts:68-108` 只保存最多 100 条内存记录。聊天 message part 会持久化 `resultId`，但重启后 `app/src/components/chat/parts/analysis-result-part.tsx:27-37` 只能降级显示摘要。

当前已有降级 UI，因此不属于数据损坏；但如果产品承诺聊天记录可复核，应把结构化结果与聊天一起持久化，或稳定关联到合同审查/时间线历史。

## 8. 测试覆盖评估

### 8.1 当前测试做得较好的部分

- LLM provider 请求体和流式解析
- tool 参数、权限和部分路径校验
- OCR 共享缓存的基本命中/去重流程
- 证据册 store 和分页基础逻辑
- FTS 状态判断、搜索 regex fallback
- PDF 页码和证据目录 PDF 基础生成

### 8.2 当前最缺的测试类型

| 类别 | 建议测试 |
| --- | --- |
| 缓存一致性 | 同路径替换源文件、同秒修改、模型/解析器升级 |
| 跨案件竞态 | A 慢 B 快、自动打开与手动打开并发、旧请求晚到 |
| 文件系统安全 | `..` 案件名、symlink/junction 父目录、导入 source/destination 包含关系 |
| 数据恢复 | JSON 截断、磁盘满、写一半退出、备份恢复 |
| 文件类型 | 对 PDF/DOCX 调用文本 patch 必须拒绝 |
| 长文档正确性 | 日期位于尾部、跨块事件、多来源合并 |
| 取消 | OCR 网络中、base64 编码中、原生 PDF 解析中取消 |
| 编辑器 | 切视图/案件/退出 dirty guard，外部修改冲突 |
| Windows 特性 | UNC、junction、保留名、路径结尾点/空格 |
| 资源预算 | 超大文件、稀疏文件、压缩炸弹、超页数 PDF |
| 认证 | refresh 中 logout、refresh 中切账号、多 401 合并刷新 |
| 工具编排 | 5→10→15 状态机、不同 provider 续轮、同轮多工具、单链路上下文预算、真实硬上限与 UI 状态一致性 |
| 批量文件任务 | 100/500/1000 文件 manifest、列表/搜索截断分页、部分失败、取消/重启恢复、最终结果完整性校验 |

现有测试全部通过并不能反驳本报告中的问题，因为大部分缺陷位于“两个异步流程交错”“真实文件系统语义”或“故障恢复”条件，当前单元测试没有覆盖这些维度。

## 9. 修复路线图

### 9.1 立即措施：0–3 天

建议先做低改动、高止损的保护：

1. 限制案件名为单一安全 segment，并拒绝已存在目标目录。
2. `propose_text_patch` 仅允许纯文本扩展名。
3. 目录复制前拒绝 destination 位于 source 内；默认拒绝目录链接。
4. 给 case open、PreviewPanel、timeline/memory/evidence 初始化增加 request token。
5. 修复聊天自动保存：捕获 casePath、返回 unsubscribe、串行保存。
6. auth refresh 加 generation/token compare-and-set。
7. 把已有 AbortSignal 传入证据册 OCR、OCR 面板和时间线读取。
8. 对 OCR、搜索和文档解析增加保守文件大小上限。
9. 在修复整理稿来源校验前，禁用“仅凭同名文件自动复用”。
10. 修正工具链 UI：显示当前真实软/硬预算，并把“未声明续轮”和“硬预算耗尽”分开提示。
11. 在 bounded budget 内由应用自动批准合理续轮，移除对 `[REQUEST_MORE_ROUNDS]` 正文魔法字符串的硬依赖。

### 9.2 核心正确性：1–2 周

1. 为 OCR 缓存和整理稿引入 source fingerprint/schema version，并完成旧数据迁移。
2. 时间线改为分块抽取、来源合并和可追溯摘录。
3. 建立全局 dirty document registry 和统一导航守卫。
4. 建立原子 JSON 写、备份、损坏恢复和 per-case 写队列。
5. 修复版本历史物理清理、证据页码共享引用和匹配 checkpoint。
6. 编辑器增加外部修改冲突检测。
7. 建立通用批量文件任务执行器：manifest、map/reduce、上下文预算、进度、失败重试和可恢复 checkpoint。
8. 对当前运行中的工具结果也执行单轮/全链路预算，而不只压缩下一次发送时的历史。

### 9.3 安全与平台治理：2–4 周

1. 把文件访问收口到 Rust 的 case-scoped file service。
2. 对新建路径做父目录 canonicalize 和 symlink/junction 防护。
3. 迁移 refresh token/API Key 到系统凭据存储。
4. 收窄 asset scope、CSP、外链和 OCR host。
5. 升级有漏洞依赖并清理生产/开发依赖分类。
6. 建立 Windows CI、依赖审计和完整发布门禁。
7. 重构超过 800–1,000 行的高复杂度模块，优先拆分 `evidence-book-store.ts`、`fs.rs`、`documents.rs` 和 `use-chat-send.ts`，降低后续修复回归风险。

## 10. 建议的发布阻断标准

下一次面向真实用户的版本至少应满足：

- P1-01 至 P1-13 已修复，或高风险功能被明确禁用。
- 新增缓存版本、跨案件竞态、symlink/junction、二进制 patch、断电/损坏恢复测试。
- 新增跨 provider 工具续轮、批量文件完整性、上下文预算和取消/恢复测试；普通聊天不得再把软续轮失败误报为硬上限。
- `npm audit` 高危项清零；中危项有可达性说明和接受记录。
- typecheck、TS tests、Windows cargo check/test、生产 build 在 CI 自动通过。
- 完成一次 Windows 安装包从旧版本升级到新版本的真实冒烟测试。
- 关键案件 JSON 具备原子写与至少一份可恢复备份。

## 11. 正向观察

本轮同时确认了以下值得保留的设计：

- `tsconfig.app.json` 开启 `strict`、`noUnusedLocals`、`noUnusedParameters` 和 switch fallthrough 检查。
- AI 读取**已存在文件**时会 canonicalize，能够阻止普通 `..` 和既存 symlink 越权。
- 草稿覆盖使用 SHA-256 stale-base 校验，并在覆盖前保存版本。
- LLM Rust 代理有域名白名单；账户 API 固定到官方域名。
- updater 配置了 minisign 公钥和更新产物生成。
- FTS/目录搜索使用 `follow_links(false)`，并设置结果/扫描数量上限。
- PDF parser panic 有隔离处理，降低异常文件直接带崩进程的概率。
- OCR 有共享请求去重和批处理冲突控制，基础方向正确。
- 工具执行器已经支持同轮多调用和同名工具并发限制；时间线也已有 worker queue 与文件级进度，可作为通用批处理底座的起点。
- Windows 构建桥接和 Rust 工具链路径约定清晰，本轮检查可稳定执行。

## 12. 最终判断

猫头鹰当前不是“代码质量差”，而是已经进入一个典型阶段：功能增长速度超过了案件级一致性、文件系统边界和故障恢复机制的建设速度。

对普通办公应用，这些问题可能表现为偶发卡顿或数据刷新异常；对律师工作台，缓存串档、静默截断、批量任务提前收尾、跨案件写入和原始材料损坏会直接影响专业结论与证据可信度。因此，下一阶段最有价值的工作不是继续增加工作流数量，而是先建立四条统一底座：

1. **带源指纹和版本的文档正文层**
2. **带案件 epoch、写队列和原子持久化的数据层**
3. **在 Rust 边界强制案件范围和资源预算的文件服务层**
4. **带 manifest、map/reduce、上下文预算和 checkpoint 的批量任务执行层**

完成这四条底座后，时间线、证据册、合同审查、脱敏和通用 AI 工具会同时受益，后续功能扩展的回归风险也会显著下降。
