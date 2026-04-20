# Phase 4：证据、时间线、模板、记忆层 — 当前状态同步

> 同步日期：2026-04-20  
> 同步基线：`main@76761cc` → `codex/phase-4-implementation@11d6c00`

---

## 1. 文档目的

本文不再保留“开工前理想计划”的写法，而是作为 **Phase 4 当前实施状态的同步文档**，用于回答三个问题：

1. `codex/phase-4-implementation` 相对 `main` 实际落了什么
2. 原 Phase 4 计划中哪些项已经完成、哪些项被移除、哪些项被延期
3. 当前分支在合并前还有哪些已知差异和验证边界

截至 2026-04-20：

- `codex/phase-4-implementation` 相对 `main` **领先 12 个提交**
- 当前工作区为**干净状态**
- Phase 4 的主目标已基本落地：**外部技能加载器、证据库、时间线、模板中心、案件记忆**
- 原计划中的 **KnowledgeItem / 知识库** 已从榛果主应用路线移除
- 分支内还包含一批计划外提前落地的增强项：**榛果AI 双通道、OCR 文档提取、Markdown sidecar、后台任务、Milkdown 富编辑**

---

## 2. 阶段目标与当前结论

### 2.1 原始阶段目标

Phase 4 原本要把 Phase 3 的“一次性 Markdown 输出”升级成律师可长期维护的案件资产层，核心包括：

- 用户级 / 案件级外部技能加载
- 结构化 `Evidence`
- 结构化 `TimelineEvent`
- 用户级 / 案件级 `Template`
- `WorkspaceMemory`
- `KnowledgeItem`

### 2.2 当前结论

截至 `11d6c00`，榛果主应用中的 Phase 4 结论如下：

| 模块 | 当前状态 | 说明 |
| --- | --- | --- |
| 外部技能加载器 | ✅ 已完成 | `built-in < user < case` 三层合并已接入启动与切案流程 |
| Evidence | ✅ 已完成 | JSON 持久化、面板维护、从技能结果导入、导出 Markdown |
| TimelineEvent | ✅ 已完成 | JSON 持久化、按 exact/approx/unknown 展示、从技能结果导入 |
| Template | ✅ 已完成 | 用户级 + 案件级扫描、模板中心、按模板起草、复制到 `drafts/` |
| WorkspaceMemory | ✅ 已完成 | `.zhenguo/memory.json` 持久化、概览内嵌、对话前注入 |
| KnowledgeItem | ❌ 已移除 | 不再属于榛果主应用范围，将以独立产品方向另行规划 |

结论上，**Phase 4 的榛果主应用范围已经从“五层”收敛为“四层”**：

> 技能加载器 + 证据 + 时间线 + 模板 + 记忆

---

## 3. Git 同步摘要

### 3.1 分支差异

```text
main@76761cc
└── codex/phase-4-implementation@11d6c00
    ahead by 12 commits
```

### 3.2 当前分支提交序列

| 提交 | 主题 | 影响 |
| --- | --- | --- |
| `7150446` | `feat: phase 4 implementation snapshot + zhenguoai dual-native channel fixes` | Phase 4 首轮落地；同时引入榛果AI 双通道配置 |
| `ca6e1e0` | `feat: add OCR-based document markdown extraction` | 新增 OCR 文档转 Markdown |
| `34f85a5` | `feat: refine document OCR extraction and markdown sidecars` | 文档提取与 sidecar 能力增强 |
| `20eb24c` | `feat: add background document tasks and overflow-safe labels` | 后台文档任务队列与任务指示器 |
| `ff76a03` | `Fix long-running document polish stream failures` | 修复长时文档润色流问题 |
| `cd45878` | `Refine folder guidance and memory panel layout` | 重构目录说明与记忆面板布局 |
| `35a8a7a` | `Polish skills panel and fix markdown scrolling` | 技能面板和 Markdown 展示打磨 |
| `ccc1140` | `fix: block oversized folder skills and clarify stop state` | 目录技能规模限制与停止状态优化 |
| `167a8a0` | `feat: integrate milkdown markdown editing` | `drafts/` / `notes/` Markdown 富编辑 |
| `330331b` | `feat: refine evidence and panel layouts` | 证据/面板布局进一步调整 |
| `11d6c00` | `merge: adaptive width panel refinements` | 分支内合并 UI 宽度适配调整 |

### 3.3 差异性质

当前分支不是“只做原始 Phase 4”的纯净分支，而是 **Phase 4 主能力 + 若干 Phase 5/6 前置增强** 的组合分支。  
因此，本文档必须同时同步：

- Phase 4 主目标的完成状态
- 计划外已实装但已进入代码基线的能力

---

## 4. 当前已落地范围

### 4.1 外部技能加载器

已落地产物：

- `app/src-tauri/src/commands/system.rs`
- `app/src/commands/system.ts`
- `app/src/lib/external-skills-loader.ts`
- `app/src/lib/skills-registry.ts`
- `app/src/App.tsx`

当前行为：

- 应用启动后扫描 `{userHome}/.zhenguo/skills/`
- 打开案件后扫描 `{casePath}/.zhenguo/skills/`
- 合并优先级固定为：`built-in < user < case`
- 同 `id` 覆盖时只记 `console.info`，不弹刷屏 toast
- 技能面板支持手动“重新加载技能”
- 技能卡片显示来源徽章：`内置 / 用户 / 案件`

### 4.2 证据库

已落地产物：

- `app/src/types/evidence.ts`
- `app/src/lib/evidence-store.ts`
- `app/src/lib/markdown-table-parser.ts`
- `app/src/lib/evidence-from-markdown.ts`
- `app/src/components/evidence/`
- `app/src/components/chat/chat-message.tsx`

当前行为：

- `.zhenguo/evidence.json` 持久化存储
- 面板支持新增 / 编辑 / 删除 / 重新加载 / 导出 Markdown
- 可从 `build_evidence_index` 的技能输出一键导入
- 导入时按 `path` 做冲突识别
- 面板会检查 `path` 是否仍存在，不存在则以 `destructive` 文案显示

### 4.3 时间线

已落地产物：

- `app/src/types/timeline.ts`
- `app/src/lib/timeline-store.ts`
- `app/src/lib/timeline-from-markdown.ts`
- `app/src/components/timeline/`
- `app/src/components/chat/chat-message.tsx`

当前行为：

- `.zhenguo/timeline.json` 持久化存储
- 面板支持新增 / 编辑 / 删除 / 导出 Markdown
- 可从 `extract_timeline` 的技能输出一键导入
- 日期按 `exact / approx / unknown` 三档展示

### 4.4 模板中心

已落地产物：

- `app/src/types/template.ts`
- `app/src/lib/template-store.ts`
- `app/src/components/templates/`
- `app/src/skills/built-in/draft-from-template/`
- `app/src/hooks/use-run-skill.ts`

当前行为：

- 扫描用户级模板：`{userHome}/.zhenguo/templates/*.md`
- 扫描案件级模板：`{casePath}/templates/*.md`
- 模板中心支持预览正文与占位符
- 用户级模板可复制到当前案件
- 任意模板可复制到案件 `drafts/`
- `draft_from_template` 技能会先弹模板选择器，再将模板正文注入本轮技能执行上下文

### 4.5 案件记忆

已落地产物：

- `app/src/types/memory.ts`
- `app/src/lib/memory-store.ts`
- `app/src/components/memory/`
- `app/src/lib/use-chat-send.ts`
- `app/src/components/case/case-overview.tsx`

当前行为：

- `.zhenguo/memory.json` 持久化存储
- 概览页内嵌 `MemoryPanel`
- assistant 消息支持“沉淀为记忆”
- 在发起新一轮 AI 请求前，将记忆注入 system prompt

### 4.6 Phase 4 之外但已进入当前分支的能力

这些能力不属于原始 Phase 4 必做项，但**已经是当前代码状态的一部分**：

| 能力 | 关键文件 | 当前状态 |
| --- | --- | --- |
| 榛果AI 双原生通道 | `llm-client.ts` `llm-providers.ts` `commands/llm.rs` | ✅ 已落地 |
| OCR 文档提取 | `commands/documents.rs` `commands/documents.ts` `use-llm-config-for-ocr.ts` | ✅ 已落地 |
| Markdown sidecar / 文档润色链路 | `document-sidecar.ts` `file-preview.tsx` | ✅ 已落地 |
| 后台任务指示器 | `background-task-store.ts` `background-tasks-indicator.tsx` | ✅ 已落地 |
| Milkdown 富编辑 | `markdown-editor.tsx` `milkdown-editor.tsx` | ✅ 已落地 |
| 面板 / 技能 / 文件树 UI 打磨 | 多处组件 | ✅ 已落地 |

---

## 5. 与原计划相比的范围调整

### 5.1 已确认移除

| 项目 | 当前处理 |
| --- | --- |
| `KnowledgeItem` 数据模型 | 不再落地到榛果 |
| 用户级知识目录 `~/.zhenguo/knowledge/` | 不扫描、不展示 |
| 知识库面板 `knowledge-panel.tsx` | 未实现 |
| “引用到对话”知识条目链路 | 未实现 |

补充说明：

- `app/src/stores/app-store.ts` 仍保留 `ActiveView` 字面量 `"knowledge"`
- `app/src/components/layout/icon-sidebar.tsx` 与 `content-area.tsx` **没有**接入知识库入口
- 保留该字面量仅为避免扩大类型改动范围，不代表知识库仍在当前产品范围内

### 5.2 计划外提前落地

原本更偏向 Phase 5/6 的以下能力已经进入当前分支：

- 榛果AI Claude / OpenAI 双通道
- OCR 文档提取与图片识别
- 文档 Markdown sidecar 与 AI 润色
- 后台文档任务队列
- Milkdown 富编辑

这意味着当前 `codex/phase-4-implementation` 的合并结果，实际会把后续阶段的部分基础设施一并带入 `main`。

---

## 6. 当前目录与数据形态

### 6.1 用户级目录

```text
{userHome}/.zhenguo/
├── skills/              # 已扫描
└── templates/           # 已扫描
```

说明：

- `knowledge/` 当前未纳入榛果
- 用户级目录在代码中按“存在则扫描，不存在则忽略”处理
- 当前没有统一的启动期目录补建逻辑

### 6.2 案件级目录

```text
{casePath}/
├── materials/
├── drafts/
├── notes/
├── exports/
├── templates/           # 作为模板扫描目录使用
└── .zhenguo/
    ├── case.json
    ├── conversations.json
    ├── chats/
    ├── skills/
    ├── evidence.json
    ├── timeline.json
    └── memory.json
```

说明：

- `evidence.json` / `timeline.json` / `memory.json` 均按“不存在则视为空”处理
- `templates/` 已被模板中心和 `draft_from_template` 实际使用
- **当前 `createCase()` 尚未自动创建 `{casePath}/templates/`**
- `copyUserTemplateToCase()` 会在复制模板时按需创建该目录

---

## 7. 里程碑状态同步

| 里程碑 | 当前状态 | 备注 |
| --- | --- | --- |
| M1 外部技能加载器 | ✅ 完成 | 已接入启动、切案、手动重载 |
| M2 Evidence 数据层 + 面板 | ✅ 完成 | 已含导出与路径有效性检查 |
| M3 证据从技能导入 | ✅ 完成 | 解析、勾选确认、批量写入已落地 |
| M4 Timeline 数据层 + 导入 | ✅ 完成 | exact/approx/unknown 已落地 |
| M5 Template + `draft_from_template` | ✅ 完成 | 模板中心与模板起草链路已用 |
| M6 WorkspaceMemory | ✅ 完成 | 面板、沉淀按钮、system prompt 注入已落地 |
| M7 KnowledgeItem | ❌ 移除 | 已不再属于榛果主应用路线 |
| M8 联调与收尾 | ⚠️ 部分完成 | README 已同步；`2026-04-20` 已通过 `npm run build`、`npm run test`、`npm run bridge:windows:cargo:check`，但桌面端人工冒烟仍未完成 |

---

## 8. 已知差异与待跟进

以下内容是当前代码真实存在的差异，不再按“理想计划”表述：

1. `{casePath}/templates/` 未在新建案件时自动创建。  
   当前模板扫描提示会引导用户把模板放进该目录，但目录本身尚未在 `createCase()` / `openCase()` 中补建。

2. 用户级 `.zhenguo/templates/` 也没有统一初始化入口。  
   代码采用“存在则扫描，不存在则忽略”的懒处理策略。

3. `ActiveView` 中仍保留 `"knowledge"` 类型字面量。  
   这是残余兼容字段，不代表知识库仍有 UI 入口或仍在本阶段范围内。

4. 当前分支混入了多项后续阶段能力。  
   这不会阻塞合并，但意味着 `main` 合并后将不仅包含“纯粹的原始 Phase 4”。

5. 仍缺人工 UI 冒烟。  
   例如真实案件下的模板目录初始化、OCR 链路、后台任务取消等，需通过桌面端实际操作继续确认。

---

## 9. 验收口径（按当前实现重写）

### 9.1 视为已完成

- 用户级 / 案件级外部技能扫描已接入
- Evidence / Timeline / Template / Memory 四层已落地
- `build_evidence_index` 与 `extract_timeline` 的结果可转为结构化资产
- 模板可用于“按模板起草”
- 案件记忆可持久化并参与后续对话

### 9.2 不再作为榛果 Phase 4 验收项

- KnowledgeItem
- 知识库搜索
- 知识条目引用到对话

### 9.3 当前阶段不要求

- DOCX / PDF 导出
- 跨案件检索
- 模板编辑器
- 文件监听式技能热加载
- 记忆自动摘要
- 向量知识库 / 知识图谱

### 9.4 本次已执行验证（2026-04-20）

| 命令 | 结果 |
| --- | --- |
| `npm run build` | ✅ 通过 |
| `npm run test` | ✅ 通过（19 个测试文件，70 个测试） |
| `npm run bridge:windows:cargo:check` | ✅ 通过 |

---

## 10. 本次同步后应保持的事实

后续任何人查看本文件，都应以以下事实为准：

1. `codex/phase-4-implementation` 的核心业务目标已经完成，但并非“只包含原始 Phase 4”
2. 榛果当前已落地的 Phase 4 范围是：**技能加载器 + 证据 + 时间线 + 模板 + 记忆**
3. `KnowledgeItem` 已从榛果主应用移除
4. 模板目录存在一个已知初始化缺口：**扫描逻辑已用，但新建案件时未自动创建 `templates/`**
5. 本文档是对当前 Git 状态和当前代码状态的同步，不再回退为最初设计稿
