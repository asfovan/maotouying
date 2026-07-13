# shadcn/ui 全量化改造大纲(v0.1)

> 状态:大纲草案,等用户 review 后再拆 PHASE 实施文档
> 落地工具:Codex(在 `E:\zhenguolawyer\app` 顺序推进)
> 本文件不是硬规则;规则仍以 `AGENTS.md` / `rules/` 为准(见 AGENTS.md「文档规则」)。

---

## 1. Context

榛果桌面端 (`app/`) 的 UI 已经部分采用 shadcn/ui:`components.json` 配 `style: base-nova` / `baseColor: neutral` / `cssVariables: true`,Tailwind v4 `@theme` 中 shadcn 全套语义 token(含 sidebar/chart)、`.dark` 类、`cn()`、Geist 字体均已就位。但实际 `src/components/ui/*.tsx` 是 **手写的 `@base-ui/react` 包装**(非 shadcn 官方 Radix 版),业务层还散落着 ~42 处原生 `<button>`、5 张手写 `<table>`、若干原生 `<input>/<select>/<form>`、自定义 Zustand toast、两处自定义右键菜单。这些点累积起来导致:

- shadcn CLI 装新组件无法直接复用(底座不一致)
- 视觉/交互细节(focus ring、键盘可达、动效、暗色模式)在 ui 层与业务层之间漂移
- 维护新组件要么从头写、要么硬塞,长期成本高

本期目标:**把 UI 全量切到 shadcn/ui 官方版本(Radix 底座),业务层散落的原生 HTML / 自定义实现统一收敛到 shadcn primitives**。设计 token / 业务结构 / Milkdown / dnd-kit / recharts / react-resizable-panels 不动。

---

## 2. 范围与不范围

### 2.1 In-scope(本期)

- **底座切换**:`src/components/ui/*.tsx` 10 个 `@base-ui/react` 包装(button、alert-dialog、dialog、collapsible、input、select、switch、scroll-area、separator、tooltip)替换为 shadcn 官方 Radix 版本;移除 `@base-ui/react` 依赖
- **补齐缺失 primitive**(用 `npx shadcn@latest add`):dropdown-menu、context-menu、popover、tabs、sheet、accordion、command、table、form、card、avatar、breadcrumb、hover-card、checkbox、radio-group、slider、toggle、sonner、navigation-menu(按需)
- **Toast 切到 sonner**:替换自定义 `ui/toast-region.tsx`(Zustand);保留 `showToast()` 薄 shim 一段过渡期,所有调用点逐步切到 `toast()`
- **业务原生 HTML 收敛到 shadcn**:
  - `<button>` ~42 处 → `<Button>`
  - `<input>` / `<input type=checkbox>` / `<input type=radio>` → `<Input>` / `<Checkbox>` / `<RadioGroup>`
  - `<select>` → `<Select>`(或下拉密集场景用 `<Command>`)
  - `<form>` + `FormEvent` → `<Form>` + react-hook-form + zod(auth 三视图、settings 表单优先)
  - `<table>` 5 张(usage / wallet / membership / keys / redeem)→ `<Table>`
- **自定义菜单 / Tabs / Card 收敛**:
  - `layout/file-tree.tsx` 自定义右键菜单 → `<ContextMenu>` / `<DropdownMenu>`
  - `evidence/evidence-file-list.tsx` 右键菜单 → `<ContextMenu>`
  - `account/account-nav.tsx`、`settings/settings-view.tsx` 的按钮组导航 → `<Tabs>`
  - 工作流卡片、会员卡片、Skill 卡片等 → `<Card>` 系列
- **Raw color 收口**:`diff-preview` / `search-result-item` / `badge` 中 `bg-emerald-*` / `bg-red-*` / `bg-amber-*` 抽语义 token 或新增 `--color-success/-warning/-info` 以保持暗色模式一致

### 2.2 Out-of-scope(本期明确不做)

- Milkdown 编辑器(`editor/*`)内部结构 — 仅外壳 toolbar 走 shadcn,编辑区不动
- `react-resizable-panels`(`ui/resizable.tsx` 已有薄封装,本期不替换)
- `@dnd-kit` 拖拽逻辑(`evidence-book-pages.tsx`)
- `recharts` 图表(`account/tabs/usage-tab.tsx`)
- 业务流程 / 数据结构 / 状态管理重写
- 设计稿层面的视觉重做(色板、字体、间距大改)— 仅在现有 token 上做风格统一
- i18n、国际化文案
- `print` 样式(`.draft-print-target`)— 已隔离,继续保留

---

## 3. 总体策略

### 3.1 底座决策(已与用户对齐)

- shadcn 组件统一用 **官方 Radix 版本**(`@radix-ui/react-*`),与 shadcn CLI / 文档零摩擦
- 现有 10 个 `@base-ui/react` 包装在 PHASE-1 一次性替换
- Toast 切到 **sonner**(shadcn 官方推荐)
- 顺序 PHASE,一次合一份 PR,Codex 落地

### 3.2 改造原则

1. **不造轮子**:能 `npx shadcn add` 装的,绝不手写;能复用 shadcn block 的,绝不自拼
2. **先底座再业务**:PHASE-1 把 `ui/*` 切干净后,业务层迁移就是机械替换
3. **保留 API 兼容**:替换 ui 组件时优先维持现有 export 名 / props,业务层最小改动
4. **Token 一致**:严禁新写 `bg-gray-*` / `text-zinc-*` / 直接 hex,统一走 `bg-background` / `text-muted-foreground` 等语义 token
5. **每个 PHASE 必须可独立合并**:typecheck / build / 真机冒烟全绿;Codex 完成后停,等用户决定合并

### 3.3 PHASE 拆分总览

| PHASE | 主题 | 主要改动 | 风险 |
|---|---|---|---|
| **UI-P1** | 切底座 | `ui/*` 10 个 base-ui 包装 → 官方 Radix 版;删除 `@base-ui/react` | 中(影响面广,需冒烟全模块) |
| **UI-P2** | 补齐 primitive + Toast | `npx shadcn add` 装齐 18+ 个新 primitive;sonner 替换 toast-region | 低 |
| **UI-P3** | 表单 / 原子 HTML | `<button>` `<input>` `<select>` `<form>` `<input type=checkbox>` → shadcn | 中(覆盖 ~50 个文件) |
| **UI-P4** | 表格 | 5 张手写 `<table>` → shadcn `<Table>` | 低 |
| **UI-P5** | 菜单 / Tabs / Card | 自定义右键菜单 → ContextMenu;按钮组导航 → Tabs;业务卡片 → Card | 中(file-tree 是核心交互) |
| **UI-P6** | Token 收口 + 清理 | raw color 抽 token;删未用依赖;全量回归冒烟 | 低 |

---

## 4. 各 PHASE 概要

> 本节只列每个 PHASE 的目标 + 范围 + 验收 + 依赖,**不包含具体代码改法**。详细实施文档(每 PHASE 一份,与现有 `vip-workflow-f-p*` 同体例)在用户 review 大纲后再拆。

### UI-P1 — 切 shadcn 底座

- **目标**:`src/components/ui/` 下 10 个 `@base-ui/react` 包装(button / alert-dialog / dialog / collapsible / input / select / switch / scroll-area / separator / tooltip)替换为 shadcn 官方 Radix 版本;移除 `@base-ui/react` 依赖
- **范围**:
  - `npx shadcn@latest add button alert-dialog dialog collapsible input select switch scroll-area separator tooltip` → 覆盖现有文件
  - 对照 diff,补齐被覆盖前自定义的 props(若有特殊变体如 Button 的额外 size、Badge 的 emerald variant,迁移到新文件保留)
  - 全局 grep `from "@base-ui/react"` 确认 0 命中
  - `package.json` 移除 `@base-ui/react`;`npm i` 重锁
- **验收**:
  - `npm run typecheck` 通过
  - `npm run build` 通过
  - Windows 真机跑 `npm run bridge:windows:tauri:dev`,主菜单 / 弹窗 / 表单 / Tooltip / Switch / Select 全部冒烟正常
  - 暗色模式切换正常
- **依赖**:无
- **回滚**:整个 PHASE 一个 commit,出问题直接 revert

### UI-P2 — 补齐缺失 primitive + Toast 切 sonner

- **目标**:把 shadcn 里业务后续会用到的 primitive 一次性装齐;Zustand toast-region 替换为 sonner
- **范围**:
  - `npx shadcn@latest add dropdown-menu context-menu popover tabs sheet accordion command table form card avatar breadcrumb hover-card checkbox radio-group slider toggle toggle-group navigation-menu sonner`
  - `App.tsx`(或 `main.tsx`)挂 `<Toaster />`(sonner)
  - `ui/toast-region.tsx` 改为薄 shim:把现有 `showToast()` 转发到 sonner 的 `toast()` / `toast.success()` / `toast.error()`,保留旧调用点不破
  - 把 `react-hook-form` + `zod` + `@hookform/resolvers` 加入 `package.json`(为 P3 form 准备)
- **验收**:
  - `npm run typecheck` 通过
  - 新装的 primitive 文件全部出现在 `src/components/ui/`,无报错
  - 触发任意现有 `showToast()` 调用,sonner toast 正常出现且样式与暗色模式一致
- **依赖**:UI-P1
- **回滚**:仅 toast-region 改动有运行时风险;primitive 文件纯新增

### UI-P3 — 业务原生 HTML 收敛(button / input / select / form / checkbox / radio)

- **目标**:把 `src/components/` 业务文件里散落的原生 HTML 表单元素全部替换为 shadcn 等价物
- **范围**(按目录优先级):
  1. **auth/**(`login-view.tsx` / `register-view.tsx` / `forgot-password-view.tsx` / `login-dialog.tsx`)— `<form>` 切 `<Form>` + react-hook-form + zod;`<button>` → `<Button>`
  2. **settings/**(`provider-key-row.tsx` / `settings-view.tsx` / `permissions/*`)— 表单 + 按钮组 + Switch
  3. **document-desensitization/**(`document-desensitization-config.tsx`)— `<input type=checkbox>` → `<Checkbox>`
  4. **evidence/**(`evidence-book-results.tsx`)— checkbox 多选
  5. **memory/**(`memory-kind-field.tsx`)— radio 切 `<RadioGroup>`
  6. **search/**(`search-top-bar.tsx`)— `<select>` → `<Select>`
  7. **skills/**(`skill-editor-panel.tsx`)— `<select>` → `<Select>`
  8. **chat/**(`chat-input.tsx` / `chat-model-toolbar.tsx`)— 工具栏按钮全部 `<Button variant="ghost">`
  9. **case/** / **layout/** / **error-boundary/** 等剩余 `<button>` 统一替换
- **验收**:
  - 全局 grep `^\s*<button` / `^\s*<input` / `^\s*<select` / `^\s*<form ` 在 `src/components/` 命中数 ≤ 5(剩下的应是合理的 native 用例,如内嵌 iframe / 第三方 lib)
  - 五张 auth 表单冒烟:登录 / 注册 / 找回密码 / 登录对话框三视图切换 / 错误态显示
  - settings 各项可改可保存
  - 文档脱敏配置 checkbox / 证据册多选 / memory 类型 radio 切换正常
- **依赖**:UI-P2(需要 form / checkbox / radio-group 已装)
- **回滚**:按子目录子 commit,风险隔离

### UI-P4 — 业务表格切 shadcn Table

- **目标**:5 张手写 `<table>` 切 shadcn `<Table>`
- **范围**:
  - `account/tabs/usage-tab.tsx`(818 行,内含 Recharts + 表格,只动表格)
  - `account/tabs/wallet-tab.tsx`
  - `account/tabs/membership-tab.tsx`
  - `account/tabs/keys-tab.tsx`
  - `account/tabs/redeem-tab.tsx`
- **验收**:
  - 五张表数据展示、分页、空态、加载态与改造前一致
  - 暗色模式条纹 / hover / 边框走 shadcn token
  - `npm run typecheck` 通过
- **依赖**:UI-P2(table primitive 已装)
- **回滚**:每张表独立 commit

### UI-P5 — 自定义菜单 / Tabs / Card 收敛

- **目标**:把自定义右键菜单、按钮组导航、业务卡片样式统一收敛
- **范围**:
  1. **`layout/file-tree.tsx`(790 行,核心交互)**— 行 506-511 自定义 position-fixed 菜单 → `<ContextMenu>`,保留 nested skill 子菜单
  2. **`evidence/evidence-file-list.tsx`** — 右键菜单 → `<ContextMenu>`
  3. **`account/account-nav.tsx`** — 按钮组导航 → `<Tabs>`(或 vertical 模式)
  4. **`settings/settings-view.tsx`** — 设置分类按钮组 → `<Tabs>`
  5. **业务卡片**(`workflows/workflow-card.tsx` / `account/tabs/membership-tab.tsx` 中 PlanGrid / 各种 Card 状结构)— 统一改用 `<Card>` `<CardHeader>` `<CardContent>` `<CardFooter>`
- **验收**:
  - file-tree 右键菜单(含子菜单)键盘可达;ESC 关闭;点击外部关闭
  - 证据册右键菜单同上
  - 账户 / 设置导航 Tab 切换正常,active 态、键盘可达
  - 工作流 / 会员 / wallet 卡片视觉一致
- **依赖**:UI-P2
- **回滚**:5 个改动点独立 commit

### UI-P6 — Raw color 收口 + 依赖清理 + 回归

- **目标**:`bg-emerald-*` / `bg-red-*` / `bg-amber-*` 等 raw color 抽语义 token;删未用依赖;最终全量回归冒烟
- **范围**:
  - `index.css` `@theme` 视情况新增 `--color-success` / `--color-warning` / `--color-info`(及对应 `-foreground`),light + dark 各一份
  - `chat/diff-preview.tsx`(emerald 加 / red 删)→ `bg-success/10` / `bg-destructive/10`
  - `search/search-result-item.tsx` 高亮 → 语义 token 或保留 raw amber 但加注释
  - `chat/cards/contract-review-result-card.tsx` 错误态 → `bg-destructive/10 text-destructive`
  - `ui/badge.tsx` 自定义 emerald / amber / orange / red variant 改为基于新 token
  - `package.json` 删除:`@base-ui/react`(P1 已不用),其它 audit 一遍
  - `npm dedupe` + `npm i` 重锁
  - 走一遍 §5 全量验收清单
- **验收**:
  - 全局 grep `bg-(emerald|red|amber|orange|slate|gray|zinc|neutral|stone)-` 命中 ≤ 5 处(剩余必须有注释解释)
  - `npm run typecheck && npm run build` 通过
  - Windows 真机跑完 §5 验收清单 12 步无报错
- **依赖**:UI-P1 ~ UI-P5 全部合并

---

## 5. 验证方式(每个 PHASE 共用 + 全量收尾)

每个 PHASE 合并前 Codex 跑:

1. `npm run typecheck`
2. `npm run build`
3. `npm run bridge:windows:tauri:dev` 起 Windows 真机
4. 冒烟该 PHASE 涉及的模块(详见各 PHASE 实施文档)

**UI-P6 收尾后全量验收清单(12 步)**:

1. 全新装机启动 → 主界面 / 暗色模式切换正常
2. 登录对话框三视图切换(login / register / forgot-password)+ 表单验证
3. 主菜单全部图标可点;tooltip 显示
4. 工作流卡片网格 → 4 张卡片样式一致;VIP 守卫弹窗
5. 案件总览 → 文件树右键菜单(含 skill 子菜单)+ 拖拽
6. 材料 / 证据 → 表格 + 右键菜单 + checkbox 多选
7. 聊天面板 → 模型选择器 + 工具栏按钮 + diff-preview 颜色
8. 文档脱敏配置 → checkbox 全选 / 单选
9. 账户页 → 5 个 tab 切换,表格(usage / wallet / membership / keys / redeem)正常,sonner toast 触发
10. 设置 → Provider 行 Switch + 帮助文案 + 表单
11. 搜索 → `<Select>` 过滤 + 结果高亮
12. 退出登录 → 匿名态;再触发任意需登录入口 → LoginDialog 弹出

12 步全通即本期闭环验收通过。

---

## 6. 关键文件路径索引

### 6.1 PHASE-1 改动

```
app/src/components/ui/
├── alert-dialog.tsx          [P1] base-ui → Radix
├── button.tsx                [P1]
├── collapsible.tsx           [P1]
├── dialog.tsx                [P1]
├── input.tsx                 [P1]
├── scroll-area.tsx           [P1]
├── select.tsx                [P1]
├── separator.tsx             [P1]
├── switch.tsx                [P1]
└── tooltip.tsx               [P1]
app/package.json              [P1] 删 @base-ui/react
```

### 6.2 PHASE-2 新增

```
app/src/components/ui/        [P2/新增] 18 个新 primitive
├── accordion.tsx
├── avatar.tsx
├── breadcrumb.tsx
├── card.tsx
├── checkbox.tsx
├── command.tsx
├── context-menu.tsx
├── dropdown-menu.tsx
├── form.tsx
├── hover-card.tsx
├── popover.tsx
├── radio-group.tsx
├── sheet.tsx
├── slider.tsx
├── sonner.tsx
├── table.tsx
├── tabs.tsx
├── toggle.tsx / toggle-group.tsx
└── (可选) navigation-menu.tsx
app/src/components/ui/toast-region.tsx   [P2] 改为 shim 转发到 sonner
app/src/main.tsx 或 App.tsx              [P2] 挂 <Toaster />
app/package.json                         [P2] +sonner +react-hook-form +zod +@hookform/resolvers
```

### 6.3 PHASE-3 改动(原生 HTML 收敛,~30+ 文件)

```
app/src/components/auth/                 [P3] 5 文件
app/src/components/settings/             [P3] 4 文件
app/src/components/document-desensitization/document-desensitization-config.tsx  [P3]
app/src/components/evidence/evidence-book-results.tsx                            [P3]
app/src/components/memory/memory-kind-field.tsx                                  [P3]
app/src/components/search/search-top-bar.tsx                                     [P3]
app/src/components/skills/skill-editor-panel.tsx                                 [P3]
app/src/components/chat/chat-input.tsx + chat-model-toolbar.tsx                  [P3]
app/src/components/case/ + layout/ + error-boundary.tsx 中剩余 <button>          [P3]
```

### 6.4 PHASE-4 改动(5 张表)

```
app/src/components/account/tabs/usage-tab.tsx       [P4]
app/src/components/account/tabs/wallet-tab.tsx      [P4]
app/src/components/account/tabs/membership-tab.tsx  [P4]
app/src/components/account/tabs/keys-tab.tsx        [P4]
app/src/components/account/tabs/redeem-tab.tsx      [P4]
```

### 6.5 PHASE-5 改动

```
app/src/components/layout/file-tree.tsx                  [P5] 自定义右键 → ContextMenu
app/src/components/evidence/evidence-file-list.tsx       [P5] 右键 → ContextMenu
app/src/components/account/account-nav.tsx               [P5] 按钮组 → Tabs
app/src/components/settings/settings-view.tsx            [P5] 按钮组 → Tabs
app/src/components/workflows/workflow-card.tsx           [P5] → Card
app/src/components/account/tabs/membership-tab.tsx       [P5] PlanGrid → Card
其它业务卡片样式统一                                      [P5]
```

### 6.6 PHASE-6 改动

```
app/src/index.css                                              [P6] @theme 加 --color-success/-warning/-info
app/src/components/chat/diff-preview.tsx                       [P6] raw color → token
app/src/components/search/search-result-item.tsx               [P6]
app/src/components/chat/cards/contract-review-result-card.tsx  [P6]
app/src/components/ui/badge.tsx                                [P6] variant 改基于 token
app/package.json                                               [P6] dedupe + 清未用
```

---

## 7. 风险与依赖

- **PHASE-1 影响面最广**:`ui/*` 是公共底座,一旦改坏会拖垮所有业务面板。必须真机冒烟全模块,且 PHASE-1 不夹带任何业务层改动
- **shadcn CLI 覆盖会丢失自定义代码**:执行 `npx shadcn add` 前必须 `git diff` 比对当前文件,把自定义的 variant / size / className 显式 port 到新文件。Codex 在 PHASE-1 的实施文档里要明确列出每个文件需要 port 的内容
- **toast-region shim 必须无破坏**:旧 `showToast()` 调用点遍布业务,P2 改为 shim 时签名必须完全兼容(包括 variant、duration、id);PHASE-3 起再渐进切到 sonner 原生 API
- **react-hook-form + zod 引入会增加 bundle**:做完 P3 后比对 build size,若超 10% 评估收益
- **file-tree 右键菜单交互复杂**:含 skill 子菜单 / hover open / outside click 关闭等 790 行细节,P5 必须有 dedicated 实施文档
- **Geist 字体 + radius 0.625rem 与 shadcn 默认不同**:CLI 装的新组件可能视觉略有差异,P1 完成后做一次设计 review,必要时调整 `--radius`
- **Tailwind v4 与某些 shadcn primitive 兼容性**:shadcn 大部分组件已支持 v4,但个别(如 sheet)可能需要手动调 `tw-animate-css` 配合;P2 实施时遇到逐项处理
- **Milkdown 与 shadcn 共存**:Milkdown 自带 CSS 与 shadcn token 可能冲突,P1 后冒烟编辑器
- **依赖删除前确认无引用**:`@base-ui/react` 删除前全局 grep 一次

---

## 8. PHASE 实施文档命名(预留)

每个 PHASE 落地前由 Codex(或 Claude)起草,与 `vip-workflow-f-p*` 同体例,放 `docs/development/`:

```
docs/development/shadcn-ui-migration-outline.md            ← 本文件
docs/development/shadcn-ui-p1-replace-base-ui-primitives.md
docs/development/shadcn-ui-p2-add-missing-primitives-and-sonner.md
docs/development/shadcn-ui-p3-native-html-to-shadcn.md
docs/development/shadcn-ui-p4-tables.md
docs/development/shadcn-ui-p5-menus-tabs-cards.md
docs/development/shadcn-ui-p6-token-cleanup-and-regression.md
```

---

## 9. 决策定稿(已与用户对齐)

| 编号 | 决策 | 结论 |
|---|---|---|
| D1 | shadcn 底座 primitive 选哪个 | **官方 Radix**,P1 一次性切干净,删 `@base-ui/react` |
| D2 | 改造范围 | **UI 原子层 + 表 / 表单 / 菜单**;Milkdown / dnd-kit / resizable-panels / recharts 不动 |
| D3 | Toast 实现 | **切 sonner**;`showToast()` 保留 shim 过渡 |
| D4 | 并行策略 | **顺序 PHASE,一次合一份 PR**;P1 → P6 |

---

## 10. 后续动作

1. 用户 review 本大纲,确认 PHASE 拆分与决策
2. 用户确认后,逐 PHASE 起草实施文档(本文件 §8 命名),交 Codex 落地
3. 每 PHASE 实施 → Codex 自测 → 用户决定合并 → 启动下一 PHASE
4. P6 收尾后回看本大纲补偏差,跑完 §5 12 步验收

---

## 修订历史

- **v0.1(本版)**:初稿。基于 §3 决策 D1-D4 拆 6 个 PHASE
