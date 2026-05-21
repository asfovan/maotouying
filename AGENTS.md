# AGENTS.md

## 项目定位

猫头鹰（MAOTOUYING）是 ZhenGuo.ai 旗下面向律师的本地优先 AI 工作台桌面应用。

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
| LLM | OpenAI / Anthropic 经 `api.zhenguo.ai` 中转；MiniMax / DeepSeek / GLM 走各自官方 API（流式调用 + tool use） |

## 仓库结构

```
zhenguo/
├── AGENTS.md              # 本文件：仓库级规则（唯一权威来源）
├── CLAUDE.md              # 历史入口文件；不承载权威规则
├── rules/                 # 跨目录复用的细则
├── skills/                # 便携工具包
├── docs/                  # 可选工作笔记/临时文档；可按需清理，不作为执行依据
├── app/                   # 猫头鹰产品源码（Phase 0 起落地，基于 llm_wiki-main 裁剪）
└── source/
    └── llm_wiki-main/     # 基座参考（保持不动，用于追溯上游）
```

## 相关仓库

本仓库（猫头鹰桌面端）依赖以下外部仓库，调试或扩展功能时按需查阅源码：

| 仓库路径（Windows） | 角色 | 说明 |
| --- | --- | --- |
| `E:\zhenguoapi` | 后端 API / LLM 中转站 | `api.zhenguo.ai` 的源码（Go + Gin）。负责账户、鉴权、计费、邮件、LLM 路由与中转。涉及登录/注册/找回密码/邮件模板/接口字段变更时，从这里查证。 |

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
2. 对候选仓库做分析对比（技术栈兼容性、维护活跃度、许可证、社区规模、与猫头鹰需求的匹配度），至少覆盖 2-3 个候选方案
3. 确定方案后，再基于仓库进行改造
4. 优先级：**改造 > 薄封装 > 重写**
5. 基于第三方仓库改造时，记录上游版本与改造点

### 文档规则

- 规则新增、变更或废弃一律修改 `AGENTS.md` 或 `rules/*.md`
- `docs/` 仅作为可选工作笔记、评估记录或阶段说明存放区
- `docs/` 可被清理、重建或重组；其中内容默认不作为代码实施的硬前置条件
- 若某份文档需要成为硬规则，必须把规则回写到 `AGENTS.md` 或 `rules/*.md`

### 本地 macOS DMG 打包规则

- macOS 本地打包在 `app/` 目录执行；重新生成 DMG 前，先删除旧的同名产物，避免用户误装旧包：

```bash
rm -f src-tauri/target/release/bundle/dmg/maotouying_0.1.2_aarch64.dmg
npm run tauri -- build --bundles dmg --ci
```

- 仅测试 `.app` 时使用 `npm run tauri -- build --bundles app --ci`；用户明确要求生成安装包时才使用 `--bundles dmg`。
- 运行可能生成或打开 DMG/Finder/安装界面的命令前，必须先告知用户将要执行什么、可能耗时多久、是否可能弹出系统窗口。
- 除非用户明确要求，Codex 不主动安装、覆盖 `/Applications/maotouying.app`、启动新安装的 app，或在弹出的安装界面中进行拖拽/点击操作。
- 打包完成后必须校验 DMG 内的 app，而不是只看路径是否存在。优先用 `hdiutil attach -nobrowse -readonly` 挂载到临时目录，检查 `Info.plist`、二进制内嵌前端资源名和 CSP 关键字，确认后用 `hdiutil detach` 卸载。
- 排查“安装后空白页”时，应比较 DMG 内 app 与 `/Applications/maotouying.app` 是否一致，至少检查 `CFBundleIdentifier`、前端入口文件名、CSP 中是否包含 Tauri IPC 所需的 `ipc:` / `http://ipc.localhost`。不要因为 DMG 路径相同就假定用户安装的是最新内容。
- 向用户交付 DMG 时，明确给出产物路径，并提醒退出旧 app 后从新 DMG 拖入 Applications 且选择替换。

### 图片读取规则

- 禁止以 base64 形式读取、转换、输出或粘贴任何图片文件内容，包括但不限于 `base64` 命令、`openssl base64`、脚本读取图片后编码、data URL、或把图片二进制转成大段文本。
- 需要检查图片时，只能使用文件路径、文件名、尺寸、格式、哈希、普通元数据工具，或支持图片输入的查看工具；不得把图片内容转成 base64 放入上下文。
- 生成或更新 Tauri 图标时使用文件路径传递图片，例如 `npm run tauri -- icon logo.png`，不要通过 base64 中转图片。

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
