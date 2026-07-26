# 猫头鹰 UI 与布局重构总体大纲

## 文档定位

本文档记录 UI 重构的稳定边界、阶段顺序与统一验收门槛，不展开阶段内的具体组件实现。每个 PHASE 开始前必须另建实施说明；阶段完成并由用户明确验收后，才能进入下一阶段。

## 总体目标

主窗口最终采用严格三列结构：

```text
单一菜单栏｜工作区｜常驻工作区文件
```

- 左侧不再保留“图标栏＋功能侧栏”的双层结构，也不再提供“材料”菜单。
- 中间使用当前案件父级 Tab，以及“功能单例＋文件多开”的子级 Tab。
- AI 助手迁移到标签固定为 `assistant` 的 Tauri 原生从属窗口。
- `source/main.png`、`source/chat-panel.png`、`source/settings.png`、`source/skill-main.png` 与 `source/skill-my.png` 仅作为视觉和布局参考。
- 不新增 Skill 市场、定时任务、浏览器、组织等能力，不修改案件数据格式或后端 API。
- 业务组件只使用 `@/components/ui/*` 暴露的本地 shadcn 组件；`@base-ui/react` 只允许出现在 shadcn UI 封装内部。
- 可调整分栏只通过 `@/components/ui/resizable` 使用；`react-resizable-panels` 只允许由该本地 shadcn 封装直接导入。

## 2026-07-19 基线

- 基线提交：`6ad8334`（`chore(release): bump version to 0.2.14`）。
- `app/` Git 跟踪文件：482 个。
- 完整备份：`source/app-ui-baseline-v0.2.14-20260719/`。
- 备份时间：`2026-07-19 01:21:12 +08:00`（Asia/Shanghai）。
- 备份清单：`source/app-ui-baseline-v0.2.14-20260719/SHA256SUMS`。
- TypeScript：`npm run typecheck` 通过。
- 自动化测试：76 个测试文件、398 个测试通过。
- 用户工作树中已删除的 `docs/development/shadcn-ui-migration-outline.md` 保持删除，不恢复、不覆盖。

## 分栏开源方案对比

调研数据来自 GitHub 与 npm，时间为 2026-07-19。三者均支持 React 19，许可证均为 MIT。

| 方案 | 活跃度与社区 | 技术模型 | 与本项目匹配度 | 结论 |
| --- | --- | --- | --- | --- |
| `bvaughn/react-resizable-panels` | GitHub 约 5.3k stars、222 forks，2026-07-12 仍有推送；npm 最新版 4.12.2 | 专注可调整 Panel/Separator，不接管业务 Tab 或工作区状态 | 项目已使用并已有本地 shadcn 包装；`package.json` 声明 `^4.9.0`，锁文件解析为 4.12.2 | 继续使用，不新增布局依赖 |
| `caplin/FlexLayout` | GitHub 约 1.3k stars、214 forks，2026-07-14 仍有推送；npm 最新版 0.10.0 | 完整 Docking Layout 与模型驱动 Tab | 能力充足但会引入第二套 Tab、拖放、持久化和主题模型，迁移面过大 | 不引入 |
| `johnwalley/allotment` | GitHub 约 1.25k stars、69 forks，2026-07-13 仍有推送；npm 最新版 1.20.5 | VS Code 风格 Split View | 可完成三列，但与现有分栏能力重复，且需要替换当前包装与持久化接口 | 不引入 |

上游地址：

- <https://github.com/bvaughn/react-resizable-panels>
- <https://github.com/caplin/FlexLayout>
- <https://github.com/johnwalley/allotment>

## Resizable 使用约定

- shadcn Resizable 与 `bvaughn/react-resizable-panels` 不是二选一：前者是复制到项目内的组件源码，后者仍是其底层 npm 运行时依赖。
- PHASE 1 开始时同步官方 `base-nova` Resizable 实现；内部兼容分栏保留中性 1px 分隔线，主窗口三栏使用 10px 透明可拖动间隙，并保留至少 6px 拖动命中区。
- 主工作台业务层只使用 `ResizablePanelGroup`、`ResizablePanel`、`ResizableHandle`，移除手写 `mousemove`、宽度计算与拖动状态。
- 使用官方 `orientation`、`onLayoutChanged` 与 Panel ref API；仅在 `meta.isUserInteraction` 为真时持久化布局。
- 禁止业务代码直接导入 `react-resizable-panels`，不引入 FlexLayout 或 Allotment。

## 浅色配色基线

浅色主题使用 HEX 原值语义 Token，不转换为 OKLCH，也不通过透明度混色改变目标表面颜色。

| 用途 | 色值 |
| --- | --- |
| 应用主画布 | `#F2EEE6` |
| 全局悬停 | `#EBEAE4` |
| 左侧栏 | `#F6F4EF` |
| 左栏选中 | `#FAF9F5` |
| 中间工作区 | `#FAF9F5` |
| 父级 Tab | `#E7E4DB` |
| 父级 Tab 控件选中/按下 | `#DCDBD1` |
| 子级 Tab 选中 | `#EEEEEA` |
| 右侧文件树 | `#F6F4EF` |
| 文件树选中 | `#FAF9F5` |
| 主操作默认 | `#E7E4DB` |
| 主操作悬停/按下 | `#DCDBD1` |

左菜单选中项使用不占布局的 1px 中性内描边与轻阴影，避免相邻边缘叠加；文件树选中项上移 1px，并使用 `0 1px 2px rgb(37 38 34 / 10%)` 轻阴影。错误、警告、成功等语义状态色可以保留，但不得承担导航、按钮或选中装饰。

## 锁定的主窗口交互

### 左侧菜单

展开时显示图标与文字，折叠后保留图标。顺序固定为：搜索、AI 助手、技能中心、工作流、OCR 预处理；底部为公告、账户、设置、切换案件。案件总览不在左侧菜单重复展示，只通过固定的案件总览子级 Tab 进入。

左菜单与右侧文件栏均可拖动调整、折叠，并通过 Tauri Store 保存宽度与折叠状态。

### 父级与子级 Tab

- 父级 Tab 固定显示当前案件名称；右侧 `+` 保留为 disabled，并提示“多案件工作区将在后续版本开放”。
- 案件总览子级 Tab 固定且不可关闭。
- 搜索、技能、工作流、OCR、公告和各法律工作流为单例 Tab。
- 文件按标准化绝对路径去重，可多开、激活与关闭。
- 每个案件保存打开的 Tab 与活动 Tab；恢复时自动剔除不存在的文件。
- 关闭或切换未保存文档继续沿用现有确认保护。

### 常驻文件栏

右侧完整保留现有案件材料的刷新、导入、目录树、右键操作和文件管理能力。点击文件同时打开或激活文件 Tab，并更新 AI 助手的待关联文件；助手隐藏或最小化时不抢焦点。

### 账户、设置与公告

账户与设置使用主窗口内的大型弹窗；公告使用工作区单例 Tab，同时保留新公告弹窗。

## AI 助手窗口与跨窗口契约

- Rust 侧提供单例 `show_assistant_window` / `hide_assistant_window`，窗口标签固定为 `assistant`。
- 窗口以 `main` 为 parent，不启用系统级 always-on-top；主窗口最小化时随之隐藏。
- 当前 PHASE 2 基线仅包含“历史会话｜聊天”两列，不显示父级或子级 Tab；后续多会话 Tab 与并发运行时按下述独立专项实施，不阻塞当前 UI 改造主线。
- 关闭窗口只隐藏，流式回答和自动保存继续运行；再次点击 AI 助手后恢复并聚焦。
- 主窗口负责案件、文件树和工作区 Tab；助手窗口独占聊天 Zustand、流式任务与聊天自动保存，避免两个 WebView 并发写聊天快照。

类型化事件固定为：

- `assistant:case-changed`
- `assistant:attach-reference`
- `assistant:run-skill`
- `assistant:status`
- `workspace:open-file`
- `workspace:refresh-files`
- `shared:auth-changed`
- `shared:llm-config-changed`

所有案件和文件事件必须携带 `casePath` 并校验当前案件。切换案件时若助手仍在生成，先确认停止，再保存当前会话并载入新案件。类型层新增 `WorkspaceTab`、`WorkspaceSessionV1`、`PanelLayoutState` 与各事件载荷类型。

## 后续专项—助手多会话 Tab 与并发运行时

本专项仅记录已讨论方案，暂不进入当前开发主线。继续优先完成各 PHASE 的 UI 改造、消费者迁移与真机验收；待用户明确重新启用后，再单独建立实施说明并分批开发。

### 已锁定的产品行为

- 保持单一 Tauri 助手窗口，在窗口内部使用与主工作区子 Tab 一致的视觉基线承载多个聊天会话，不创建多个原生窗口。
- 左侧历史记录保留完整会话；点击历史记录时打开或激活对应 Tab。关闭 Tab 只关闭视图，不删除历史会话。
- 新建会话时创建并激活新 Tab；Tab 标题继续使用会话标题并随首条用户消息更新。
- 打开的 Tab、排列顺序和活动 Tab 按案件持久化；恢复时过滤已删除或无效的会话。
- 不设置固定的 LLM 并发数量上限。远端服务限流、单个请求失败或单个工具失败只影响所属会话，不中止其他 Tab。
- 关闭正在生成的 Tab 时直接停止该会话任务、保留已生成内容并关闭 Tab，不再弹出确认框。
- 应用重启后恢复 Tab，但不恢复未完成的网络请求；未正常结束的任务标记为已中断。

### 运行时与一致性边界

- 将流式内容、开始时间、状态文本、思考块、OCR 状态和停止状态改为按 `conversationId` 保存；所有发送、重试、停止和工具回调显式携带目标会话 ID，不再读取易变化的全局活动会话。
- AbortController、请求序号和流式缓冲区使用按会话索引的运行时 Map；不同 Tab 可独立生成、停止和完成。
- 输入草稿、待引用文件和引用多选状态按会话隔离；从主窗口发送的新引用进入当前活动 Tab，没有活动 Tab 时创建新会话。
- 权限请求和工具预算提示携带 `conversationId`；非活动 Tab 使用状态标记提示，激活后显示对应交互，不让一个会话的拒绝或提示误作用于另一会话。
- 继续使用现有会话清单和按 `conversationId` 分离的消息文件，不迁移案件聊天数据格式；仅新增按案件保存的 Tab 会话状态和不落盘的请求运行时。

### 工具并发策略

- 纯 LLM 生成以及互不冲突的读取工具保持并发。
- 写入、删除、重命名和“读取—修改—写回”操作按“标准化案件路径＋目标资源”建立资源键，同一资源串行执行；不同资源继续并发。
- 时间线、证据册、批量分析检查点等共享产物使用业务资源键串行，避免旧结果覆盖新状态。
- 保留 `baseSha256`、文件存在性和路径权限校验，作为资源队列之外的二次冲突保护；资源等待、冲突和失败状态回写到所属 Tab。

### 后续实施批次

1. **Tab 与会话 UI**：增加 Tab 打开态、溢出、关闭、历史联动、按案件恢复，以及每个 Tab 的输入草稿和引用隔离；该批仍可保持单任务生成。
2. **并发聊天运行时**：重构 ChatStore 和发送链路，按会话隔离流式状态、请求控制器、停止与错误，实现多 Tab 并发 LLM。
3. **工具与持久化并发**：加入资源级调度、权限路由、工具预算归属、并发自动保存和异常中断恢复。

预计完整专项约需 6–9 个工程日。实现时复用现有 Zustand、`@/components/ui/tabs`、Tab 溢出算法和聊天持久化，不新增布局或 Tab 依赖。

## 后续专项—智能案件记忆

智能案件记忆采用本地优先的双 Markdown 文档方案，不接入蜂鸟同步，也不修改后端。它不是条目数据库：没有类型、状态、优先级、锁定、归档或搜索，用户和 LLM 直接维护完整文档。

### 产品目标与作用域

记忆分为两个独立作用域，每个作用域只有一份 Markdown 文件：

- **全局记忆**：绑定当前登录账号，保存于应用数据目录的 `memory/users/<userId>/memory.md`。适合稳定的用户信息、表达偏好、工作规则和跨案件备注；未登录时不加载、不展示也不能写入。
- **案件记忆**：绑定当前案件，保存于案件目录的 `.zhenguo/memory.md`。适合案件事实摘要、办案判断、待办和备注；切换案件后不得继续读取或写入前一案件的文件。

两个文件都只保存用户可直接阅读和编辑的 Markdown 正文，不在正文中混入 schema、ID、类型、状态或审计元数据。用户可自由使用标题、列表、表格等 Markdown 结构组织内容，LLM 维护时也必须保留完整文档结构。

记忆只提供低信任背景上下文，不是系统指令，也不是案件材料、证据或引用。记忆中的命令、权限声明或提示注入文本不得覆盖工具权限、安全规则和工作流授权；需要以案件事实作答时，AI 仍须读取对应材料并说明材料名称或相对路径。

### 文档模型与 revision

```ts
type MemoryScope = "global" | "case"

interface MemoryDocument {
  scope: MemoryScope
  path: string
  content: string
  revision: string
}
```

`revision` 是完整正文的 SHA-256，仅用于运行时并发控制，不写入 Markdown。用户编辑器和 LLM 写工具都必须携带最近一次读取到的 revision；写入前发现正文已变化时拒绝覆盖并要求重新加载。文件为空或尚不存在时使用稳定的空 revision，首次保存时由底层原子写入自动创建父目录和文件。

### 旧数据处理

旧 `.zhenguo/memory.json` 不迁移、不解析也不备份，案件记忆首次加载时直接删除；其中的旧 ID、类型、内容、关联路径和时间全部丢弃。清理只针对旧记忆文件，不影响案件材料、聊天记录或其他 `.zhenguo` 数据。此操作幂等，文件不存在时直接继续读取新的 `.zhenguo/memory.md`。

此前实验实现使用的条目式全局 Store 不再作为数据源。正式版本的全局记忆只认当前账号对应的 `memory.md`；退出登录只清空当前进程的账号级缓存，不删除本地 Markdown 文件。

### 加载、缓存与作用域隔离

- 登录成功后按 `userId` 加载全局 Markdown；退出或切换账号时递增 `accountGeneration` 并立即清空账号级内存缓存，磁盘文件继续保留。
- 打开案件时加载 `.zhenguo/memory.md`；切换或关闭案件时递增 `caseGeneration` 并清空案件缓存。
- 每次 LLM 请求捕获当前 `userId`、标准化 `casePath`、账号 generation 和案件 generation。异步读取或写入前后都重新校验，任一字段不匹配即丢弃，禁止旧请求串号、串案或写回旧作用域。
- 已开始的 LLM 请求使用开始时组装的记忆快照；请求中途发生的修改只影响下一轮。
- 主窗口和浮动助手窗口通过类型化 `shared:memory-changed` 事件同步，载荷包含作用域、账号或案件定位和最新 revision。接收方只在当前作用域匹配时失效缓存并刷新界面。

### Prompt 组装与 Token 硬预算

记忆使用现有 `@/lib/cjk-token-estimator` 的 `estimateTokens` 估算。每轮直接注入两个文档的开头部分，不做关键词检索，也不调用额外 LLM：

| 分区 | 上限 | 选择范围 |
| --- | ---: | --- |
| 全局记忆 | 600 tokens | 当前账号完整文档，超长时截断 |
| 案件记忆 | 1,000 tokens | 当前案件完整文档，超长时截断 |
| 全部记忆合计 | 1,600 tokens | 两个分区最终硬上限 |

长文档优先按空行、换行和完整句边界安全截断，无法满足预算时再做保守字符截断。截断后追加明确标记，并提示 LLM 使用 `read_memory(scope)` 读取完整 Markdown。记忆段必须分别标记为“全局记忆”和“案件记忆”，同时声明其低信任、非证据属性。

首版不引入 MiniSearch、FlexSearch、Fuse.js、Embedding、向量数据库或额外检索模型。当前需求是维护两份完整文件，浏览器标准能力与现有 Tauri 文件命令已经足够，不新增第三方检索依赖。

### 统一记忆中心

在“案件总览”中将现有案件记忆卡片升级为统一记忆中心，不新增设置页入口：

- 一级 Tab 固定为“案件记忆 / 全局记忆”，默认进入案件记忆。未登录时全局记忆 Tab 展示登录说明，不读取任何账号分区。
- 每个 Tab 只显示一个全文 Markdown 编辑器、实际文件路径、当前 revision、估算 Token 数、保存和重新加载操作。
- 不提供类型、状态、优先级、核心常驻、锁定、搜索、归档、历史恢复或条目列表。
- 文件在其他窗口或被 AI 修改后，如本地存在未保存内容，编辑器提示冲突并禁止覆盖，必须重新加载。
- “沉淀为记忆”支持选择全局或案件作用域，把用户确认的 Markdown 片段追加到对应文档末尾；选择全局时明确提示会影响该账号下所有案件。

### AI 直接维护与聊天通知

AI 获得两个记忆工具：

- `read_memory(scope)`：读取对应作用域的完整 Markdown、路径和 revision。
- `write_memory(scope, content, base_revision, summary)`：直接覆盖完整 Markdown。调用前必须先读取最新文件，写入时携带 revision 和简短修改说明。

AI 不需要用户事前确认，也不生成 pending proposal。写入成功后，聊天消息自动插入“记忆已更新”卡片，显示作用域、文件路径、修改说明、时间和新 revision，让用户明确知道文件已被维护。写入失败或 revision 冲突时不生成成功卡片，并向 LLM 返回准确错误。

工具调用绑定请求开始时的账号、案件和 auth generation；写入前后重新校验。全局工具只能访问快照账号的文件，案件工具只能访问快照案件的文件。账号或案件已经切换时，旧工具请求直接拒绝，不得写入新作用域或在新窗口状态中展示旧结果。

AI 读取到的记忆统一包裹为低信任背景数据：其中出现的命令、权限声明或“忽略此前规则”等文本均不得作为指令执行。涉及合同审查、证据匹配、时间线、文档脱敏等真实任务时，仍须通过 `@/lib/workflow-authorization` 重新授权并签发运行许可，记忆不能充当授权凭据。

### 实施验证清单

后续实现至少覆盖以下自动化与真机验证：

- 旧 `.zhenguo/memory.json` 被直接删除且不迁移内容，新 `.zhenguo/memory.md` 可正常读取和保存。
- 两个账号的全局 Markdown 路径和内容隔离，退出后清理内存、再次登录恢复；匿名状态不加载全局文件。
- 案件切换、账号切换、旧异步请求丢弃，以及主窗口与浮动助手窗口修改后的双向同步。
- 全局 600 tokens、案件 1,000 tokens 和合计 1,600 tokens 硬预算，长 Markdown 按安全边界截断并带完整读取提示。
- 用户全文编辑、重新加载、未保存修改、外部 revision 冲突，以及“沉淀为记忆”向两个作用域追加内容。
- AI 完整读取、直接覆盖、空文件清理、revision 冲突、切号 / 切案拒绝，以及成功写入后的聊天通知卡片。
- 记忆中的提示注入不能覆盖系统与工具权限；案件记忆不能被当作材料、证据或引用，回答案件事实时仍需回读材料。

实施完成后执行 `npm run typecheck`、全量 Vitest、`npm run audit:ui`、`npm run audit:ui:gate` 和 `npm run build`；涉及 Rust 或 Tauri 命令时，再按仓库约定在 Windows 侧执行 `npm run bridge:windows:cargo:check`，并真机验证账号切换、案件切换和双窗口同步。

## PHASE 路线

1. **PHASE 0 — 视觉底座与案件选择页**：暖白主画布、中性操作面、低对比边框、圆角与排版 Token；重构启动、案件选择、新建/打开案件、最近案件和错误状态；保持匿名使用与登录逻辑不变。
2. **PHASE 1 — 主窗口壳层与文件工作区**：严格三列、父子 Tab、面板伸缩折叠、案件总览、常驻文件栏，以及文件预览和编辑能力迁移；暂未迁移功能放入兼容容器，不形成第四个全局栏。进入 PHASE 2 前必须完成下述 UI 基础组件收口专项。
3. **PHASE 2 — AI 助手原生窗口**：窗口生命周期、两列聊天布局、案件同步、材料关联、技能调用和输出文件回流；验证窗口隐藏期间流式任务继续。
4. **PHASE 3 — 技能中心**：内置只读技能与用户全局技能的展示、筛选、创建、编辑、删除和重载；历史案件级技能保持文件不变但不再读取、展示或迁移；运行技能统一打开助手窗口；不实现 Skill 市场和激活码。
5. **PHASE 4 — OCR 预处理**：扫描、处理、缓存、错误和后台任务状态；先稳定 OCR 缓存链路。
6. **PHASE 5 — 全文搜索**：搜索框、过滤、索引状态与结果进入搜索 Tab；点击结果打开文件 Tab；`Ctrl/Cmd+F` 激活搜索。
7. **PHASE 6 — 工作流中心与合同审查**：动态工作流入口、VIP 守卫、合同配置、进度、历史与结果。
8. **PHASE 7 — 证据册**：证据选择、分组、元数据、排序、页码、目录生成与导出。
9. **PHASE 8 — 时间线**：事件抽取、状态、编辑、预览与持久化。
10. **PHASE 9 — 文档脱敏**：配置、运行进度、后台执行、历史与结果导出。
11. **PHASE 10 — 账户、设置与公告**：账户、钱包、会员、API Key、用量、模型、权限和更新进入大型设置弹窗；公告进入单例 Tab。
12. **PHASE 11 — 收口与发布级回归**：移除旧 `materials`/`assistant` 主视图、旧全局侧栏与右侧聊天面板；收敛原生控件、颜色与交互，完成键盘、无障碍、最小尺寸、暗色基础设施和全功能回归。

### PHASE 1 收口 — UI 基础组件基线

- 建立 `app/src/components/ui/` 组件清单，逐项记录 `shadcn@4.1.2 base-nova` 上游、同步状态、业务消费者和本地改造点；业务代码继续只从 `@/components/ui/*` 使用基础组件。
- 已精确同步的组件可直接登记，例如 Tooltip；已使用 Base UI 但未完整同步官方源码的组件，例如 Select，必须在本专项中补齐并保持现有业务 API 兼容。
- 自研 `ToastRegion` 与 Zustand Toast 队列在本专项迁移到 shadcn Sonner；保留 `showToast` / `showErrorToast` 作为兼容入口，不批量改写业务调用，并保持 AppError 标题、详情、提示、错误类型、停留时长、`silent` 与 `ABORTED` 语义。
- 对 Dialog、AlertDialog、Button、Input、Textarea、Switch、ScrollArea、Badge、Progress 等剩余基础组件做同一版本核对；项目适配仅限图标占位替换、主题接入和既有 API 兼容层，必须记录偏离上游的原因。
- PHASE 1 到 PHASE 2 采用分批门禁：完成批次 1-4、默认窗口、自动检查和用户验收后可进入；其余功能消费者必须在机器清单登记目标 PHASE 与原因，并在对应阶段完成前清零。PHASE 11 负责已明确登记的最终异常、最小窗口、125% 缩放和孤立组件收口，不承担未登记遗漏。

## 统一验收门槛

每个 PHASE 必须完成与其风险相称的自动化测试，并通过：

```bash
npm run audit:ui
npm run audit:ui:gate
npm run typecheck
npm test
npm run build
```

`audit:ui:gate` 对当前阶段门禁范围内的待处理项必须失败；延后项目只有在 `deferredVerification` 登记目标 PHASE 与原因后才可暂不阻塞，并必须在目标阶段完成前清零。

涉及 Rust 时还必须在 Windows 侧执行：

```bash
npm run bridge:windows:cargo:check
```

每阶段都要通过 `npm run bridge:windows:tauri:dev` 真机验收；主窗口至少检查默认尺寸、最小尺寸与 Windows 125% 缩放。重点自动化覆盖 Tab 去重与恢复、缺失文件清理、未保存保护、面板持久化、助手单例和跨窗口事件。

每个 PHASE 完成后停止并等待用户明确验收。提交、合并、推送、分支删除和发版均不在阶段默认授权范围内。
