# 榛果

榛果是一个面向法律从业者的本地优先 AI 工作台桌面应用。

当前 `app/` 目录是 Phase 0 的落地产物，目标是从 `source/llm_wiki-main` 裁剪出一个干净、可运行、可继续建设的 Tauri v2 + React 19 骨架。

当前保留能力：

- 工作区打开与最近记录
- 本地文件树浏览
- PDF / DOCX / XLSX 等文档解析后的预览
- 多 Provider LLM 设置
- 基础聊天面板与对话持久化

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
- Phase 0 只做骨架裁剪，不进入法律业务功能开发
- `README.md` 是 `app/` 的唯一说明入口
