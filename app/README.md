# 榛果

榛果是一个面向法律从业者的本地优先 AI 工作台桌面应用。

当前 `app/` 目录是 Phase 0 起的产品源码落点，从 `source/llm_wiki-main` 裁剪为 Tauri v2 + React 19 骨架后，按阶段逐步叠加案件工作台能力。

当前保留能力：

- 案件工作区打开与最近记录（`.zhenguo/case.json` 元信息 + 目录骨架）
- 本地文件树浏览（案件材料视图 + 预置目录说明）
- 材料导入到 `materials/contracts|evidence|correspondence|other`
- PDF / DOCX / XLSX 等文档解析后的预览
- `drafts/` 与 `notes/` 下 `.md` 文件支持 Milkdown 富编辑，`.txt` 文件保持纯文本编辑并可保存
- LLM 设置（MiniMax 与自定义 OpenAI 兼容端点）
- AI 办案助手面板（右侧可折叠 + 助手主视图）
- AI 工具调用：可按需 `read_file` / `list_directory` / `search_in_directory`（ripgrep 式全文检索，自动处理 PDF/DOCX）
- 律师技能（Skills）：总结当前文件 / 总结当前文件夹 / 生成事实时间线 / 生成证据目录 / 按模板起草
- 技能注册表支持三层合并：`built-in < user < case`，可手动“重新加载技能”
- 文件树右键「问 AI」同时支持文件与文件夹，目录级提问自动附带浅层清单
- 对话历史持久化（含工具调用轨迹）
- AI 回复可一键写回到 `drafts/` 或 `notes/`
- 结构化证据库：`.zhenguo/evidence.json` 持久化、独立面板维护、可从“生成证据目录”结果一键导入
- 结构化时间线：`.zhenguo/timeline.json` 持久化、exact/approx/unknown 三档展示、可从“生成事实时间线”结果一键导入
- 模板中心：扫描用户级与案件级 Markdown 模板，可复制到案件 `drafts/`，也可用于“按模板起草”技能
- 案件记忆：`.zhenguo/memory.json` 持久化、独立面板维护，并在每次 AI 对话前注入 system prompt

开发命令：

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

当前仓库约定：

- WSL 仅用于编辑、Codex、Claude 等代理协作
- Rust / Tauri 构建统一切到 Windows 侧执行
- Windows 原生环境仍优先使用标准命令：`npm run tauri dev` / `npm run tauri build`
- Rust 工具链显式绑定：

```text
C:\Users\Administrator\.cargo\bin\cargo.exe
```

说明：

- `source/llm_wiki-main/` 保持不动，作为基座参考
- 开发路线见 `docs/development/OUTLINE.md` 与 `docs/development/PHASE-{N}-PLAN.md`
- `README.md` 是 `app/` 的唯一说明入口
- `KnowledgeItem` 仍按计划延后，本次 Phase 4 实装先覆盖证据 / 时间线 / 模板 / 记忆四层
