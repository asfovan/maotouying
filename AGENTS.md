# AGENTS.md

## 项目定位

榛果（ZHEN GUO）是一个面向律师的本地优先 AI 工作台桌面应用。

- 基座工程：`source/llm_wiki-main`（Tauri v2 + React 19 + Vite）
- 目标用户：律师及法律从业者
- 核心场景：案件管理、材料处理、文书起草、AI 辅助办案

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳 | Tauri v2（Rust 后端） |
| 前端 | React 19 + TypeScript + Vite |
| UI | shadcn/ui + Tailwind CSS v4 |
| 状态管理 | Zustand |
| 持久化 | Tauri Store（配置）；本地文件系统（案件数据） |
| 文档解析 | pdf-extract、docx-rs、calamine（Rust crate） |
| LLM | 自定义 OpenAI 兼容端点（流式调用 + tool use），MiniMax 等模型通过端点接入 |

## 仓库结构

```
zhenguo/
├── AGENTS.md              # 本文件：仓库级规则（唯一权威来源）
├── CLAUDE.md              # Claude Code 入口指针，指向本文件
├── rules/                 # 跨目录复用的细则
├── skills/                # 便携工具包
├── docs/
│   ├── development/
│   │   ├── OUTLINE.md         # 开发大纲（阶段路线总纲）
│   │   └── PHASE-{N}-PLAN.md  # 各阶段详细开发计划
│   ├── feasibility-report/    # 历史仓库评估报告
│   └── ...
├── app/                   # 榛果产品源码（Phase 0 起落地，基于 llm_wiki-main 裁剪）
└── source/
    └── llm_wiki-main/     # 基座参考（保持不动，用于追溯上游）
```

## 规则体系

- `AGENTS.md` 与 `rules/`：Schema 层。负责定义目录边界、落库规则、回写规则和巡检规则
- `CLAUDE.md`：入口指针，不单独承载规则内容

### 规则落点约定

- 仓库级、长期有效、默认必须遵守的规则：写在本文件（根 `AGENTS.md`）
- 跨目录但不属于根级默认规则的细则：写在 `rules/`
- 仅对某个目录、工具包或局部流程生效的说明：写回对应目录内说明文件

## Git 原则

- **角色分工**
  - 请参考 `### AI 工具角色分工`
- **Codex** 
  - 接到新的开发任务时，自动创建分支，然后再按计划进行开发
- **Claude Code** 
  - 当审核完 `PHASE-{N}-PLAN.md` 后，自动合并分支，然后提交修改

## 核心开发规则

### 开发路线

- 开发大纲见 `docs/development/OUTLINE.md`，它是阶段路线的唯一权威来源
- 当前阶段路线为 Phase 0 → Phase 1 → ... → Phase 7，严格顺序推进
- 同一时间只允许一个主开发阶段处于实施中
- 进入任何阶段前，先产出该阶段详细开发计划文档

### AI 工具角色分工

本项目由 **Claude Code** 和 **Codex** 两个 AI 工具协作开发，角色分工明确：

| 工具 | 角色 | 主要职责 |
| --- | --- | --- |
| **Claude Code** | 架构师 / 规划者 | 方案设计、开发文档编写、技术选型调研、阶段计划产出、代码评审、关键决策 |
| **Codex** | 执行者 / 实施者 | 按开发计划执行代码改造、批量重构、文件操作、编译验证、测试 |

核心原则：

- **Claude 负责"想清楚"，Codex 负责"做到位"**
- Claude 产出的 `PHASE-{N}-PLAN.md` 是 Codex 的执行蓝图，Codex 严格按计划推进，不自行扩展范围
- Codex 执行过程中遇到计划未覆盖的情况（歧义、阻塞、方案冲突），应停下来反馈给用户，由 Claude 更新计划后再继续
- Claude 在产出计划前应充分调研基座代码、明确决策点、给出可执行的步骤；不应把设计判断甩给 Codex
- 两者共用本仓库的规则体系（`AGENTS.md` + `rules/`），`CLAUDE.md` 仅作为 Claude Code 的入口指针

协作流程：

```
用户提出阶段目标
    ↓
Claude 调研 → 与用户确认关键决策 → 产出 PHASE-{N}-PLAN.md
    ↓
Codex 按 PLAN 里程碑顺序执行 → 每里程碑做编译验证
    ↓
遇到计划外情况 → 停下 → 反馈用户 → Claude 更新 PLAN → 继续
    ↓
阶段验收 → 进入下一阶段
```

### 不造轮子原则

这是贯穿整个开发过程的硬约束：

1. 遇到需要新能力时，**先在 GitHub 上查找成熟的开源仓库**，不从零实现
2. 对候选仓库做分析对比（技术栈兼容性、维护活跃度、许可证、社区规模、与榛果需求的匹配度），至少覆盖 2-3 个候选方案
3. 确定方案后，再基于仓库进行改造
4. 优先级：**改造 > 薄封装 > 重写**
5. 基于第三方仓库改造时，记录上游版本与改造点

### 参考仓库角色

| 仓库 | 角色 |
| --- | --- |
| `source/llm_wiki-main` | **主基座**：桌面壳、技术栈、文档处理、UI 体系、布局骨架 |
| `source/opencode-main` | 命令机制、agent/tool 设计、本地文件写回模式参考 |
| `source/CodePilot-main` | 产品面板设计、多模型管理、MCP/Skills 扩展参考 |
| `source/hermes-agent-main` | 自学习 skills、会话检索、长期运行 agent 参考 |
| `source/oh-my-codex-main` | 多代理工作流方法论、skills/prompts 组织方式参考 |

注：并非所有参考仓库都在本地 `source/` 目录中存在；部分仓库只作为设计参考，不要求本地保留。

### 文档规则

- 规则新增、变更或废弃一律修改 `AGENTS.md` 或 `rules/*.md`
- 开发大纲变更修改 `docs/development/OUTLINE.md`
- 评估报告归档于 `docs/feasibility-report/`
- 阶段详细计划文档创建于 `docs/development/` 下，以 `PHASE-{N}-PLAN.md` 命名

## 项目范围

本仓库长期维护的核心内容：

- `AGENTS.md`：仓库级规则
- `rules/`：跨目录复用的维护规则
- `skills/`：便携工具包，按需引入、按需移除，不视为仓库级长期固定资产
- `docs/development/`：开发大纲与阶段计划
- `source/`：基座工程与参考仓库，非必要禁止读取这个文件夹，以节省 token

## 开发命令：

```bash
npm install
npm run tauri dev
```

WSL 到 Windows 的桥接命令：

```bash
npm run bridge:windows:install
npm run bridge:windows:cargo:check
npm run bridge:windows:tauri:dev
npm run bridge:windows:tauri:build
```

## 当前仓库约定：

- WSL 仅用于编辑、Codex、Claude 等代理协作
- Rust / Tauri 构建统一切到 Windows 侧执行
- Windows 原生环境仍优先使用标准命令：`npm run tauri dev` / `npm run tauri build`
- Rust 工具链显式绑定：

```text
C:\Users\Administrator\.cargo\bin\cargo.exe
```
