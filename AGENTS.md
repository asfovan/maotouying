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
| LLM | 统一经 `api.zhenguo.ai` 中转（流式调用 + tool use），含 OpenAI / Anthropic / MiniMax / DeepSeek 等 |

## 仓库结构

```
zhenguo/
├── AGENTS.md              # 本文件：仓库级规则（唯一权威来源）
├── CLAUDE.md              # 历史入口文件；不承载权威规则
├── rules/                 # 跨目录复用的细则
├── skills/                # 便携工具包
├── docs/                  # 可选工作笔记/临时文档；可按需清理，不作为执行依据
├── app/                   # 榛果产品源码（Phase 0 起落地，基于 llm_wiki-main 裁剪）
└── source/
    └── llm_wiki-main/     # 基座参考（保持不动，用于追溯上游）
```

## 规则体系

- `AGENTS.md` 与 `rules/`：Schema 层。负责定义目录边界、落库规则、回写规则和巡检规则
- `CLAUDE.md`：历史入口指针，不单独承载规则内容

### 规则落点约定

- 仓库级、长期有效、默认必须遵守的规则：写在本文件（根 `AGENTS.md`）
- 跨目录但不属于根级默认规则的细则：写在 `rules/`
- 仅对某个目录、工具包或局部流程生效的说明：写回对应目录内说明文件

## Git 原则

- **Codex**
  - 接到新的开发任务时，自动创建分支，然后基于当前代码与用户指令直接开发
  - 完成开发后，先做最小必要验证，再等待用户决定是否提交、合并、删分支
- **分支合并**
  - 不再依赖 Claude 审核或阶段计划文档
  - 是否提交、合并、删除分支，以用户当前指令为准

## 核心开发规则

### 执行依据

- `AGENTS.md`、`rules/` 与用户当前对话指令，共同构成唯一执行依据
- `docs/` 下内容如果存在，只作为辅助笔记或归档，不作为默认权威来源
- Codex 在开始实现前应先检查当前代码，再在合理范围内直接落地修改
- 遇到高风险歧义、需求冲突或明显超出当前任务边界的情况，再停下向用户确认

### 单代理开发约定

- 当前默认由 Codex 单独承担调研、实现、验证与提交前整理
- 如需补充文档，可按需在 `docs/` 中新建，但这些文档默认不是强制前置条件
- 规则变更优先修改 `AGENTS.md` 或 `rules/`，不要把长期规则散落到临时文档

### 不造轮子原则

这是贯穿整个开发过程的硬约束：

1. 遇到需要新能力时，**先在 GitHub 上查找成熟的开源仓库**，不从零实现
2. 对候选仓库做分析对比（技术栈兼容性、维护活跃度、许可证、社区规模、与榛果需求的匹配度），至少覆盖 2-3 个候选方案
3. 确定方案后，再基于仓库进行改造
4. 优先级：**改造 > 薄封装 > 重写**
5. 基于第三方仓库改造时，记录上游版本与改造点

### 文档规则

- 规则新增、变更或废弃一律修改 `AGENTS.md` 或 `rules/*.md`
- `docs/` 仅作为可选工作笔记、评估记录或阶段说明存放区
- `docs/` 可被清理、重建或重组；其中内容默认不作为代码实施的硬前置条件
- 若某份文档需要成为硬规则，必须把规则回写到 `AGENTS.md` 或 `rules/*.md`

## 项目范围

本仓库长期维护的核心内容：

- `AGENTS.md`：仓库级规则
- `rules/`：跨目录复用的维护规则
- `skills/`：便携工具包，按需引入、按需移除，不视为仓库级长期固定资产
- `docs/`：可选文档区，不视为仓库级权威规则来源
- `source/`：基座工程与参考仓库，非必要禁止读取这个文件夹，以节省 token

## 开发命令：

```bash
npm install
npm run tauri dev
```

生成 logo
在 E:\zhenguo\app 下运行

```bash
npm run tauri -- icon logo.png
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
