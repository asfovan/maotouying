# PHASE 2 — AI 助手原生窗口

> 实施状态（2026-07-21）：代码已在提交 `2aaf4a7` 完成，作为 PHASE 3 基线。原生助手单例、案件上下文同步、材料引用和聊天持久化已落地；技能运行事件的完整请求/结果闭环在 PHASE 3 补齐。

## 当前状态

**实施中：原生助手窗口基础与批次 5 UI 已完成并通过真机验收，继续收口跨窗口业务契约。**

PHASE 1 分批门禁已通过，提交基线为 `840aad5`。保存助手消息和工具预算 Dialog 已于 2026-07-21 随批次 5 完成真机验证，并从 `deferredVerification` 清零。

## 阶段目标

- AI 助手从主工作区兼容 Tab 迁移为 Tauri 原生独立窗口。
- 窗口保持单例；重复打开只显示、恢复并聚焦既有窗口。
- 点击关闭只隐藏窗口，不销毁 Webview；隐藏期间流式请求继续执行。
- 主窗口向助手同步当前案件和待引用材料；助手按案件加载独立会话历史。
- 文件树“问 AI”、技能运行和案件总览入口统一打开原生助手窗口。
- 助手输出仍可保存到当前案件的 drafts/、notes/，并通知主窗口刷新文件树。
- 切换案件时如果助手仍在生成，先确认停止，再切换上下文。

## 上游方案对比

调研时间：2026-07-20。

| 方案 | 仓库/版本 | 许可证 | 维护与社区 | 结论 |
| --- | --- | --- | --- | --- |
| Tauri `WebviewWindow` | `tauri-apps/tauri`，Rust 2.11.2 / JS 2.10.1 | Apache-2.0 | 109k stars，2026-07-20 仍活跃 | 采用；项目已有依赖，可直接提供创建、查找、显示、隐藏、聚焦与窗口事件，不增加运行时 |
| Window State 插件 | `tauri-apps/tauri-plugin-window-state` | Apache-2.0 | 官方插件镜像，持续维护 | 暂不采用；适合自动持久化窗口几何，但不解决单例、跨窗口案件同步或隐藏不断流；首轮用 Tauri 核心 API 薄封装 |
| Positioner 插件 | `tauri-apps/tauri-plugin-positioner` | Apache-2.0 | 官方插件镜像，持续维护 | 不采用；主要解决托盘/锚点定位，与本阶段居中可调整助手窗口需求不匹配 |

上游地址：

- <https://github.com/tauri-apps/tauri>
- <https://github.com/tauri-apps/tauri-plugin-window-state>
- <https://github.com/tauri-apps/tauri-plugin-positioner>

## 实施顺序

### 1. 原生窗口生命周期与案件同步

- 新增单例窗口服务，固定 label 为 `assistant`。
- 使用 `index.html?window=assistant` 复用现有 Vite 入口，根据查询参数渲染独立根组件。
- 主窗口监听助手 ready 事件并回传最新案件；案件或待引用材料变化时主动同步。
- 助手窗口关闭请求改为 hide；再次打开时执行 unminimize、show、setFocus。
- 助手按案件加载文件树、LLM 配置和聊天历史，并在自身 Webview 内承担聊天自动保存。

### 2. 主窗口入口迁移

- 左侧“AI 助手”、案件总览和文件树“问 AI”打开原生窗口。
- 旧助手 Workspace Tab 只保留迁移兼容提示；会话恢复时逐步清理旧 Tab。

### 3. 材料关联与技能调用

- 待引用文件通过跨窗口事件发送到助手窗口。
- 技能运行请求在助手窗口执行，避免主/助手两份 ChatStore 并发写入同一案件快照。
- 文件数量警告、工具权限与工具预算 Dialog 统一由助手窗口承载。

### 4. 输出回流与案件切换保护

- 保存草稿/笔记后向主窗口发出文件树刷新事件。
- 助手持续向主窗口同步 streaming 状态；切换案件时提供停止确认。
- 隐藏窗口不停止流式任务，真正退出应用时再统一销毁。

## 跨窗口事件

| 事件 | 方向 | 用途 |
| --- | --- | --- |
| `assistant-window:ready` | 助手 → 主窗口 | 请求最新案件上下文 |
| `assistant-window:context` | 主窗口 → 助手 | 同步案件和待引用材料 |
| `assistant-window:streaming-state` | 助手 → 主窗口 | 同步生成状态，保护案件切换 |
| `assistant-window:refresh-files` | 助手 → 主窗口 | 输出保存后刷新案件文件树 |
| `assistant-window:run-skill` | 主窗口 → 助手 | 在唯一 ChatStore 所在窗口运行技能 |

所有带案件的数据必须包含标准化 `casePath`，接收方必须校验当前案件，避免迟到事件污染新案件。

## 验收

自动检查：

```bash
cd app
npm run audit:ui
npm run typecheck
npm test
npm run build
npm run bridge:windows:cargo:check
```

Windows 真机检查：

- 重复点击所有助手入口始终只有一个窗口。
- 关闭助手窗口后再次打开，原会话与草稿输入仍在。
- 流式生成期间隐藏助手窗口，任务继续并可重新显示查看结果。
- 主窗口切换案件后助手加载对应案件会话；生成中切换必须先确认停止。
- 文件树“问 AI”携带正确文件；技能运行进入同一窗口；输出保存后主窗口文件树刷新。
- 保存助手消息和工具预算 Dialog 完成批次 5 真机验收。

阶段完成后停止，等待用户明确验收，不进入 PHASE 3。
