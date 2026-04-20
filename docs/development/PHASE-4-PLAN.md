# Phase 4：证据、时间线、模板、记忆层 — 当前状态同步

> 同步日期：2026-04-20  
> 当前基线：`main@d136196`  
> Git 结论：Phase 4 主体实现已并入 `main`；后续跟进 `feat: refine skills center and timeline workflow` 也已落到主线

---

## 1. 文档目的

本文不再保留“开工前计划稿”的写法，而是作为 **Phase 4 当前实施状态的同步文档**，用于回答三个问题：

1. Phase 4 最终哪些能力已经进入 `main`
2. 原 Phase 4 范围中哪些项完成、哪些项调整、哪些项移除
3. 当前仍有哪些已知差异、验证边界与后续待跟进项

截至 2026 年 4 月 20 日：

- Phase 4 主体代码已通过 `5ff2c59` 合并进入 `main`
- 后续补丁跟进已通过 `d136196` 继续落到 `main`
- 之前用于实施 Phase 4 的本地功能分支已完成合并并删除
- 当前榛果主应用中的 Phase 4 结论，应以本文和 `main@d136196` 为准

---

## 2. 阶段目标与当前结论

### 2.1 原始阶段目标

Phase 4 的原始目标，是把 Phase 3 的“一次性 Markdown 输出”升级为律师可长期维护的案件资产层，核心包括：

- 用户级 / 案件级外部技能加载
- `Evidence`
- `TimelineEvent`
- 用户级 / 案件级 `Template`
- `WorkspaceMemory`
- `KnowledgeItem`

### 2.2 当前结论

截至 `main@d136196`，榛果主应用中的 Phase 4 结论如下：

| 模块 | 当前状态 | 说明 |
| --- | --- | --- |
| 外部技能加载器 | ✅ 已完成 | `built-in < user < case` 三层合并已接入启动与切案流程 |
| 自定义技能创建 / 编辑 / 删除 | ✅ 已完成 | 技能中心已支持用户级自定义技能 CRUD |
| Evidence | ✅ 已完成 | `.zhenguo/evidence.json` 持久化、面板维护、从技能结果导入 |
| Timeline | ✅ 已完成 | 已从 JSON 方案切换为 `timeline.md` + 富编辑 / 源码双模式 |
| Template | ⚠️ 代码能力已完成，但入口暂时屏蔽 | 见 `docs/development/issues/ISSUE-003-TEMPLATE-CENTER-DOCX.md`；Markdown 模板与律师 DOCX 交付流不兼容，模板中心导航暂不开放 |
| WorkspaceMemory | ✅ 已完成 | `.zhenguo/memory.json` 持久化、概览内嵌、对话前注入 |
| KnowledgeItem | ❌ 已移除 | 不再属于榛果主应用范围，另行规划 |

结论上，**榛果当前已落地的 Phase 4 主范围是：技能加载器（含自定义技能）+ 证据 + 时间线 + 模板 + 记忆**。

---

## 3. Git 同步摘要

### 3.1 当前主线状态

```text
main@d136196
└── 已包含 5ff2c59（merge: phase 4 implementation）
    └── 已包含 d136196（feat: refine skills center and timeline workflow）
```

当前 Git 事实：

- `main` 已包含 Phase 4 主体实现
- `codex/phase4-followup-skills-timeline-ui` 已合并并删除
- `codex/phase4-patch03-skills-timeline` 已确认被 `main` 包含后删除
- 当前项目主线应直接以 `main` 为准，不再以未合并功能分支作为验收基线

### 3.2 关键提交序列

| 提交 | 主题 | 影响 |
| --- | --- | --- |
| `7150446` | `feat: phase 4 implementation snapshot + zhenguoai dual-native channel fixes` | Phase 4 首轮落地，含榛果 AI 双通道修正 |
| `ca6e1e0` | `feat: add OCR-based document markdown extraction` | 文档 OCR 提取进入主线 |
| `34f85a5` | `feat: refine document OCR extraction and markdown sidecars` | OCR + sidecar 链路增强 |
| `20eb24c` | `feat: add background document tasks and overflow-safe labels` | 后台文档任务与状态指示器 |
| `ff76a03` | `Fix long-running document polish stream failures` | 修复长时文档整理流问题 |
| `cd45878` | `Refine folder guidance and memory panel layout` | 文件夹引导与记忆面板调整 |
| `35a8a7a` | `Polish skills panel and fix markdown scrolling` | 技能面板与 Markdown 体验打磨 |
| `ccc1140` | `fix: block oversized folder skills and clarify stop state` | 文件夹技能大目录预警、停止态说明优化 |
| `167a8a0` | `feat: integrate milkdown markdown editing` | 通用 Markdown 富编辑进入主线 |
| `330331b` | `feat: refine evidence and panel layouts` | 证据库与面板布局继续打磨 |
| `11d6c00` | `merge: adaptive width panel refinements` | UI 宽度适配分支合并 |
| `0c98185` | `docs: sync phase 4 plan with current implementation` | 上一轮 Phase 4 文档同步 |
| `5ff2c59` | `merge: phase 4 implementation` | Phase 4 主体合并到 `main` |
| `d136196` | `feat: refine skills center and timeline workflow` | 自定义技能编辑器、`timeline.md` 工作流、时间线 UI/交互收口 |

### 3.3 Git 结论

当前 Phase 4 不是“等待合并”的状态，而是：

- **主体已完成并进入 `main`**
- **Patch 03 相关的技能创建器 + 时间线 Markdown 重构也已落到 `main`**
- 当前 `PHASE-4-PLAN.md` 应改写为“主线现状说明”，而不是继续以旧功能分支做差异对比

---

## 4. 当前已落地范围

### 4.1 外部技能加载器与自定义技能

已落地产物：

- `app/src/lib/external-skills-loader.ts`
- `app/src/lib/skills-registry.ts`
- `app/src/components/skills/skills-panel.tsx`
- `app/src/components/skills/skill-card.tsx`
- `app/src/components/skills/skill-editor-panel.tsx`
- `app/src/lib/user-skill-writer.ts`

当前行为：

- 应用启动后扫描 `{userHome}/.zhenguo/skills/`
- 打开案件后扫描 `{casePath}/.zhenguo/skills/`
- 合并优先级固定为：`built-in < user < case`
- 技能中心顶部已改为 icon-only 的“创建自定义技能 / 重新加载”
- 点击“创建技能”不再弹窗，而是在中间栏整栏进入编辑态
- 用户级技能支持创建 / 编辑 / 删除
- 技能保存路径为：

```text
{userHome}/.zhenguo/skills/
└── {id}/
    ├── SKILL.md
    └── scripts/
```

- 新建技能会自动创建空的 `scripts/` 目录
- 技能分组文案已从“用户技能”统一为“自定义技能”
- 解析层仍会兼容旧 frontmatter 中的 `group: 用户技能`，并在 UI 中归一为“自定义技能”
- 当前 `SKILL.md` 仍要求显式提供 `context_type`；自定义技能编辑器会始终写出该字段

### 4.2 证据库

已落地产物：

- `app/src/types/evidence.ts`
- `app/src/lib/evidence-store.ts`
- `app/src/lib/evidence-from-markdown.ts`
- `app/src/components/evidence/`
- `app/src/components/chat/chat-message.tsx`

当前行为：

- `.zhenguo/evidence.json` 持久化存储
- 面板支持新增 / 编辑 / 删除 / 重新加载 / 导出 Markdown
- assistant 消息在 `build_evidence_index` 技能结果下会出现“保存到证据库”
- 可从技能 Markdown 结果解析并批量写入证据库
- 证据条目点击路径可跳转回材料区
- 面板会检查 `path` 是否仍存在，不存在时以危险样式提示

### 4.3 时间线

已落地产物：

- `app/src/lib/timeline-store.ts`
- `app/src/lib/timeline-parser.ts`
- `app/src/components/timeline/timeline-panel.tsx`
- `app/src/lib/use-chat-send.ts`
- `app/src/skills/built-in/extract-timeline/SKILL.md`

当前行为：

- 时间线已从旧的 `.zhenguo/timeline.json` 方案切换为 `.zhenguo/timeline.md`
- 存储接口已收敛为：
  - `readTimeline()`
  - `writeTimeline()`
  - `appendToTimeline()`
- 时间线 Markdown 约定为：

```markdown
# 2026年
## 1月
### 1月4日
- 事件 1
- 事件 2

# 日期不明
- 某次待核实事实
```

- 解析层按 `# / ## / ### / -` 构建年/月/日树
- 解析时兼容 `-`、`*`、`+` 三种无序列表标记
- 保存时和富编辑切回源码时，会统一规范化为 `-`
- 时间线面板支持：
  - 进入视图时自动载入 `timeline.md`
  - `富编辑 / Markdown 源码` 双模式切换
  - 预览态按“年份主轴 + 月份分块 + 日期行”渲染
  - 快速定位年份
  - `日期不明` 独立区域
- `extract_timeline` 技能现在要求输出可直接覆盖写入 `timeline.md` 的完整 Markdown 树
- assistant 在执行 `extract_timeline` 后，会自动把结果写入 `timeline.md`
- 原先的 `save-to-timeline-dialog.tsx`、`timeline-edit-dialog.tsx`、`timeline-from-markdown.ts` 已移除

### 4.4 模板能力（按 ISSUE-003 暂时屏蔽模板中心入口）

已落地产物：

- `app/src/lib/template-store.ts`
- `app/src/components/templates/templates-panel.tsx`
- `app/src/components/templates/template-pick-dialog.tsx`
- `app/src/skills/built-in/draft-from-template/`
- `app/src/hooks/use-run-skill.ts`

当前行为：

- 扫描用户级模板：`{userHome}/.zhenguo/templates/*.md`
- 扫描案件级模板：`{casePath}/templates/*.md`
- 模板中心组件支持：
  - 列表预览
  - 占位符展示
  - 用户级模板复制到当前案件
  - 任意模板复制到 `drafts/`
- `draft_from_template` 技能已接入模板选择器，并可把选中模板内容注入技能执行上下文

当前状态说明：

- `TemplatesPanel` 组件仍然存在
- `ContentArea` 仍可渲染 `templates` 视图
- 但左侧 `IconSidebar` 当前**没有**“模板中心”入口
- 这不是遗漏，而是按 `docs/development/issues/ISSUE-003-TEMPLATE-CENTER-DOCX.md` 的当前处置故意隐藏
- 隐藏原因不是代码未完成，而是产品层判断：Markdown 模板与律师以 DOCX 为核心交付格式的工作流存在根本性不兼容
- 因此当前 `templates/` 目录仍保留、扫描逻辑仍保留、`draft_from_template` 技能代码仍保留，但模板中心不作为常驻律师可见导航入口开放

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
- 发起新一轮 AI 请求前，会把案件记忆注入 system prompt

### 4.6 Phase 4 之外但已进入主线的能力

这些能力不属于最初 Phase 4 的狭义范围，但已经是当前主线代码的一部分：

| 能力 | 当前状态 |
| --- | --- |
| 榛果 AI 双原生通道 | ✅ 已落地 |
| OCR 文档提取 | ✅ 已落地 |
| Markdown sidecar / 文档整理 | ✅ 已落地 |
| 后台文档任务指示器 | ✅ 已落地 |
| 通用 Markdown Milkdown 富编辑 | ✅ 已落地 |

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
- 当前 UI 没有知识库入口
- 该残留仅代表类型兼容未清理干净，不代表知识库仍属于 Phase 4 当前范围

### 5.2 Patch 03 的最终落地结果

`docs/development/PHASE-4-PATCH-03-skills-creator-and-timeline-md.md` 中的两项核心目标，当前已按最终实现落地：

- Part A：自定义技能创建器
- Part B：时间线 Markdown 重构

但与早期补丁草案相比，最终实现存在以下收口差异：

- 技能编辑器最终采用 **整栏编辑面板**，而不是 dialog
- 分组文案最终统一为 **“自定义技能”**
- 时间线技能结果最终采用 **自动写入 `timeline.md`**，而不是保留单独“写入时间线”确认步骤
- 时间线预览最终采用 **年份主轴 + 压缩明细流**，不再沿用补丁草案中的层层树状缩进卡片

---

## 6. 当前目录与数据形态

### 6.1 用户级目录

```text
{userHome}/.zhenguo/
├── skills/              # 已扫描，支持自定义技能 CRUD
└── templates/           # 模板保留目录；按 ISSUE-003 继续扫描，但不作为当前主导航工作流对外开放
```

说明：

- 当前没有统一的用户级模板 / 技能目录初始化流程
- 代码采用“存在则扫描，不存在则忽略”的懒处理策略

### 6.2 案件级目录

```text
{casePath}/
├── materials/
├── drafts/
├── notes/
├── exports/
├── templates/           # 模板保留目录，供模板扫描 / 复制逻辑使用；当前按需创建
└── .zhenguo/
    ├── case.json
    ├── conversations.json
    ├── chats/
    ├── skills/
    ├── evidence.json
    ├── timeline.md
    └── memory.json
```

说明：

- `evidence.json` / `memory.json` 不存在时视为空
- `timeline.md` 不存在时视为空时间线
- `createCase()` 当前仍不会自动创建 `{casePath}/templates/`
- `copyUserTemplateToCase()` 会在复制模板时按需创建该目录

---

## 7. 里程碑状态同步

| 里程碑 | 当前状态 | 备注 |
| --- | --- | --- |
| M1 外部技能加载器 | ✅ 完成 | 已接入启动、切案、手动重载 |
| M1.5 自定义技能 CRUD | ✅ 完成 | 用户级技能可创建 / 编辑 / 删除 |
| M2 Evidence 数据层 + 面板 | ✅ 完成 | 已含导出与路径有效性检查 |
| M3 证据从技能导入 | ✅ 完成 | 解析、保存按钮、批量写入已落地 |
| M4 Timeline 数据层 + 导入 | ✅ 完成 | 已重构为 `timeline.md` + 自动写入 |
| M5 Template + `draft_from_template` | ⚠️ 代码能力完成，但入口暂时屏蔽 | 见 ISSUE-003；模板目录与技能链路保留，但模板中心导航不开放 |
| M6 WorkspaceMemory | ✅ 完成 | 面板、沉淀按钮、system prompt 注入已落地 |
| M7 KnowledgeItem | ❌ 移除 | 已不再属于榛果主应用路线 |
| M8 联调与收尾 | ⚠️ 部分完成 | 构建、测试、Windows cargo check 已通过；完整桌面端人工冒烟未完成 |

---

## 8. 已知差异与待跟进

以下内容是当前代码真实存在的差异：

1. 模板能力已在代码中存在，但模板中心入口当前是**故意屏蔽**的。  
   原因见 `docs/development/issues/ISSUE-003-TEMPLATE-CENTER-DOCX.md`：Markdown 模板与律师 DOCX 交付流不兼容，因此暂不作为主导航能力开放。

2. `templates/` 目录当前应理解为“保留扫描目录”，不是当前主流程中的常驻用户入口目录。  
   用户级 `.zhenguo/templates/` 与案件级 `{casePath}/templates/` 都仍会被扫描，但主要服务于保留能力和后续重新评估。

3. `{casePath}/templates/` 仍未在新建案件时自动创建。  
   当前依赖“复制模板到案件”时按需创建。

4. 用户级 `.zhenguo/templates/` 也没有统一初始化入口。  
   代码采用“存在则扫描，不存在则忽略”的懒策略。

5. `ActiveView` 中仍保留 `"knowledge"` 类型字面量。  
   这是残余兼容字段，不代表知识库仍在本阶段范围内。

6. 自定义技能 frontmatter 当前仍要求显式 `context_type`。  
   代码没有实现“缺省即 `none`”的解析逻辑；当前依赖编辑器统一回填。

7. 完整桌面端人工冒烟仍未完成。  
   尤其是模板入口暴露策略、真实案件下的时间线长列表体验、OCR 较大材料链路，仍需要继续人工验证。

8. 前端构建仍存在大 chunk warning。  
   当前不阻塞 Phase 4 收口，但不应误认为包体问题已经解决。

---

## 9. 验收口径（按当前实现重写）

### 9.1 视为已完成

- 用户级 / 案件级外部技能扫描已接入
- 用户级自定义技能 CRUD 已接入
- Evidence / Timeline / Template / Memory 四层业务能力已落地
- `build_evidence_index` 与 `extract_timeline` 的结果可转为结构化案件资产
- 模板可用于“按模板起草”
- 案件记忆可持久化并参与后续对话

### 9.2 不再作为榛果 Phase 4 验收项

- KnowledgeItem
- 知识库搜索
- 知识条目引用到对话

### 9.3 当前阶段不要求

- DOCX / PDF 最终导出
- 跨案件检索
- 模板编辑器权限模型
- 文件监听式技能热加载
- 记忆自动摘要
- 向量知识库 / 知识图谱

### 9.4 本次已执行验证（2026-04-20）

| 命令 | 结果 |
| --- | --- |
| `npm test -- src/lib/__tests__/skill-parser.test.ts src/lib/__tests__/skill-runner.test.ts src/lib/__tests__/skills-registry.test.ts src/lib/__tests__/timeline-parser.test.ts src/lib/__tests__/timeline-store.test.ts src/lib/__tests__/user-skill-writer.test.ts` | ✅ 通过（6 个测试文件，28 个测试） |
| `npm run build` | ✅ 通过 |
| `npm run bridge:windows:cargo:check` | ✅ 通过 |

补充说明：

- `npm run build` 仍会输出 chunk size warning，但构建本身成功
- 本次没有额外执行完整桌面端人工冒烟

---

## 10. 本次同步后应保持的事实

后续任何人查看本文件，都应以以下事实为准：

1. Phase 4 主体已经进入 `main`，当前不再是“待合并分支”状态。
2. 榛果当前已落地的 Phase 4 范围是：**技能加载器（含自定义技能）+ 证据 + 时间线 + 模板 + 记忆**。
3. `KnowledgeItem` 已从榛果主应用移除。
4. 时间线当前以 **`timeline.md`** 为唯一持久化格式，不再使用旧的 `timeline.json` 表单方案。
5. `templates/` 当前是保留扫描目录，不代表模板中心已作为律师主导航能力开放；模板中心入口按 ISSUE-003 暂时屏蔽。
6. 自定义技能当前仍要求 frontmatter 显式提供 `context_type`。
7. 本文档是基于 `main@d136196`、当前代码状态和本次实际验证结果回写的同步文档，不再回退为最初设计稿。
