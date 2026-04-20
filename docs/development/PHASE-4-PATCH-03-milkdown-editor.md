# Phase 4 Patch 03：Milkdown Markdown 编辑器接入方案

> **性质**：当前基线增量补丁，升级 `drafts/` / `notes/` 下 Markdown 文件的编辑体验，不改变榛果的本地文件模型。
> **更新日期**：2026-04-20
> **上游参考**：`source/milkdown-main`（本地源码快照，`version: 7.20.0`，commit `ccc1140`）
> **硬约束**：`source/milkdown-main` 仅用于阅读源码与确认 API，**不得**作为运行时 import / file 依赖接入 `app/`

---

## 1. 背景

当前榛果在点击“开启编辑”后，`drafts/` / `notes/` 下的 `.md` / `.txt` 文件进入的是**纯 `textarea` 编辑模式**。

这条链路已经可用，但对律师实际写作有 4 个明显短板：

- Markdown 语法需要手敲，标题、列表、表格的编辑成本偏高
- 预览与编辑是割裂的，律师经常要来回切换确认格式
- 法律文书常见的编号列表、引用块、任务清单在 `textarea` 中可读性较差
- 现有“开启编辑”入口已经存在，用户预期会更接近 Typora 类 Markdown 编辑体验

同时，榛果当前编辑链路也有明确边界，不能被破坏：

- 文件仍以**本地 Markdown 文本**落盘，不能改成 HTML / JSON 主存储
- 当前可编辑范围仍仅限 `drafts/` / `notes/`
- `materials/` 与 `exports/` 继续只读
- 现有“开启编辑 / 关闭编辑 / 保存 / Ctrl+S / 未保存确认”行为必须保留

---

## 2. 与现有阶段文档的关系

Phase 2 当时明确选择“`textarea + 保存按钮`”，并写明“**不要**引入 Milkdown / Tiptap 等第三方编辑器”。这个决策在当时是合理的，原因是：

- 先把案件工作区主链路跑通，避免在编辑器选型上提前扩范围
- 以零新依赖完成最小可用闭环

当前补丁的含义不是“推翻 Phase 2 验收”，而是：

- **在既有可用基线上追加编辑体验升级**
- 不改变案件目录结构
- 不改变 Rust command 边界
- 不把 Phase 4 扩展成“模板编辑器”或“重型文档系统”

换句话说，这是一份**后续补丁**，不是对 Phase 2 历史决策的否定。

---

## 3. 选型结论

### 3.1 候选方案对比

| 方案 | 适配度 | 优点 | 缺点 |
| --- | --- | --- | --- |
| **Milkdown** | **高** | Markdown-first；所见即所得；React 可接入；保留 Markdown 文本作为单一存储；插件化能力强 | 接入比 `textarea` 复杂；样式和生命周期需要收口 |
| Tiptap | 中 | 社区成熟； React 生态好；扩展多 | 默认更偏 HTML / JSON 文档模型；Markdown round-trip 需要额外层；与榛果当前“文件即 Markdown”心智不完全一致 |
| BlockNote | 中低 | 上手快；块编辑体验强 | 更偏 block editor；与律师文书里的 Markdown 文本直存、可外部编辑、可 Git 追踪不完全一致 |

### 3.2 选择 Milkdown 的原因

本补丁选择 **Milkdown**，原因是它最符合榛果现在的 3 个硬约束：

1. **Markdown 仍是源文件**  
   榛果本地案件目录里的草稿、笔记、本地 AI 写回结果本来就是 `.md` 文件。Milkdown 对这种模式天然更顺。

2. **能接在现有“开启编辑”按钮之后**  
   榛果已经有 `MarkdownEditor` 容器与 `isEditing` 开关，不需要重做交互入口。

3. **后续还能继续加能力**  
   表格、任务列表、引用块、Slash、上传、差异审阅这类扩展未来都还有空间，但本次补丁不需要一次性做完。

### 3.3 本次不选 Tiptap / BlockNote 的原因

- **不选 Tiptap**：它更适合“富文档模型先行”的产品；榛果当前更适合“Markdown 文件先行”。
- **不选 BlockNote**：交互更像 block 文档，而不是律师现在已经在用的 Markdown 草稿。

---

## 4. 接入原则

### 4.1 运行时依赖原则

Milkdown 接入必须满足以下约束：

- 依赖统一声明在 `app/package.json`
- 安装来源为 npm 发布包
- **禁止**在 `app/` 内出现下列 import：
  - `source/milkdown-main/...`
  - `../../source/milkdown-main/...`
  - 任何指向 `source/` 的相对路径依赖

`source/milkdown-main` 在本项目中的唯一作用：

- 阅读源码
- 核对 React 接入方式
- 核对 API 与 feature 分层
- 记录上游参考版本

### 4.2 编辑范围原则

本补丁只升级以下场景：

- `drafts/**/*.md`
- `notes/**/*.md`

以下场景**不升级为 Milkdown**：

- `drafts/**/*.txt`
- `notes/**/*.txt`
- `materials/**/*.md`
- `exports/**/*.md`
- 模板中心里的模板编辑

### 4.3 文件类型分流原则

这是本补丁最重要的边界：

- `.md`：点击“开启编辑”后进入 **Milkdown 编辑模式**
- `.txt`：点击“开启编辑”后继续进入 **textarea 纯文本模式**

原因很直接：

- Milkdown 是 Markdown 编辑器，不适合接管纯文本文件
- `.txt` 一旦进入 Markdown 富编辑器，容易被自动补成段落、列表等结构，破坏原始文本语义

---

## 5. 技术路线

### 5.1 推荐接法

本补丁采用：

- `@milkdown/react`
- `@milkdown/crepe`

不直接上 `@milkdown/kit` 的“纯手搓装配模式”，原因是当前目标不是搭一套全自定义编辑器框架，而是：

- 尽快把现有 `textarea` 升级为可用的 Markdown 富编辑器
- 保住现有文件读写与工具链
- 把变更面控制在 `editor/` 目录

### 5.2 为什么优先用 `Crepe`

`Crepe` 是 Milkdown 的现成封装，适合这次补丁：

- 接入快
- 自带 Markdown-first 编辑体验
- 可以通过 listener 直接拿到最新 Markdown 字符串
- 可关闭不需要的 feature，避免一次引入太多产品能力

### 5.3 本次启用的能力

首版只启用最小编辑闭环：

- 标题
- 粗体 / 斜体
- 列表 / 任务列表
- 引用块
- 表格
- 链接
- 撤销 / 重做（编辑器默认能力）

首版明确**不做**：

- 协同编辑
- AI inside editor
- 图片上传
- 内嵌附件上传
- 差异审阅
- 自定义 Slash 命令
- 模板变量可视化编辑

### 5.4 主题策略

Milkdown 主题不直接沿用其默认强视觉风格。

本补丁建议：

- 使用 `@milkdown/crepe/theme/frame.css` 作为基础主题
- 新增榛果侧局部覆盖样式文件，把边框、背景、字号、间距对齐当前 shadcn/Tailwind 视觉系统

目标是：

- 编辑器看起来属于榛果，而不是“嵌了一个外站编辑器”

---

## 6. 代码结构变更

### 6.1 新增文件

| 文件 | 说明 |
| --- | --- |
| `app/src/components/editor/milkdown-editor.tsx` | Milkdown React 封装，负责 mount / unmount / markdown change 监听 |
| `app/src/components/editor/plain-text-editor.tsx` | 从当前 `MarkdownEditor` 中抽出纯文本编辑区，专门服务 `.txt` |
| `app/src/components/editor/milkdown-editor.css` | Milkdown 局部样式覆盖，限制作用域到榛果编辑器容器 |

### 6.2 改造文件

| 文件 | 变更 |
| --- | --- |
| `app/package.json` | 新增 Milkdown 依赖 |
| `app/package-lock.json` | 锁定依赖版本 |
| `app/src/components/editor/markdown-editor.tsx` | 从“单体 textarea 编辑器”重构为“编辑容器 + 模式分流器” |
| `app/src/components/layout/content-area.tsx` | 可保持现状；如需要仅补注释，说明 `.md` / `.txt` 在 `MarkdownEditor` 内部分流 |
| `app/README.md` | 更新能力说明：`drafts/notes` 下 `.md` 支持 Milkdown 富编辑，`.txt` 保持纯文本编辑 |

### 6.3 不改动文件

以下链路本补丁**不碰**：

- `app/src/components/editor/file-preview.tsx`
- `app/src/components/layout/preview-panel.tsx`
- `app/src/commands/fs.ts`
- `app/src-tauri/` 下所有 Rust 文件
- 案件目录结构与 `.zhenguo/*.json`

---

## 7. 依赖方案

建议新增以下依赖，版本先与本地已下载源码快照保持一致：

```json
{
  "@milkdown/react": "7.20.0",
  "@milkdown/crepe": "7.20.0"
}
```

说明：

- 本补丁先**固定版本**，避免 `^` 带来的上游变更漂移
- 等接入稳定后，再评估是否升级
- 这里不通过 `file:` 或本地路径依赖 `source/milkdown-main`

---

## 8. 详细实施方案

### M0：依赖接入与样式准备

1. 修改 `app/package.json`
2. 新增：
   - `@milkdown/react@7.20.0`
   - `@milkdown/crepe@7.20.0`
3. 执行安装并更新 `package-lock.json`
4. 新建 `app/src/components/editor/milkdown-editor.css`
5. 在该样式文件中只做**容器级覆盖**，不要改全局 Markdown 样式

**验收**：

- 依赖安装成功
- `npm run build` 不因 ESM / CSS 导入报错

### M1：抽出纯文本编辑器

把当前 `markdown-editor.tsx` 里的 `textarea` 编辑区抽成独立组件：

- 新建 `plain-text-editor.tsx`
- props：
  - `value`
  - `onChange`
  - `onSave`
  - `saving`
- 保留现有行为：
  - `Ctrl/Cmd+S`
  - `font-mono`
  - `spellCheck={false}`

这样做的目的不是“为了拆文件”，而是为了把 `.txt` 路径明确固化下来，避免被 Milkdown 混进去。

**验收**：

- `.txt` 仍能正常编辑保存
- 纯文本模式行为与当前版本一致

### M2：新增 Milkdown 封装组件

新建 `app/src/components/editor/milkdown-editor.tsx`。

建议接口：

```typescript
interface MilkdownEditorProps {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}
```

实现要求：

1. 使用 `MilkdownProvider + Milkdown + useEditor`
2. 内部通过 `new Crepe({ root, defaultValue: value })` 挂载
3. 关闭与当前需求无关的 feature：
   - TopBar
   - AI
   - 其它明显越界能力
4. 通过 listener 监听 `markdownUpdated`
5. 将最新 Markdown 文本回传给外层 `onChange`
6. 组件销毁时确保 editor 正常卸载，不残留双实例

**关键点**：

- `Milkdown` 内部不是传统受控 `<textarea />`
- 切换文件时应通过 `key` 或重建 editor 的方式，确保加载的是新文件内容
- 首次 mount 的默认内容不应被误判为“用户已修改”

**验收**：

- `.md` 点击“开启编辑”后能成功渲染 Milkdown
- 修改内容时外层 state 可拿到最新 Markdown 字符串

### M3：重构 `MarkdownEditor` 为模式容器

`app/src/components/editor/markdown-editor.tsx` 改为承担 3 个职责：

1. 文件加载 / 保存
2. 未保存状态管理
3. 编辑模式分流

分流规则：

```typescript
const isMarkdownFile = /\.md$/i.test(activeFilePath)
```

渲染规则：

- `!isEditing`：继续走 `<FilePreview filePath={activeFilePath} textContent={content} />`
- `isEditing && isMarkdownFile`：渲染 `<MilkdownEditor />`
- `isEditing && !isMarkdownFile`：渲染 `<PlainTextEditor />`

现有这些逻辑必须保留：

- 切换文件时 dirty confirm
- 保存按钮
- `Ctrl/Cmd+S`
- 顶部状态文案：`保存中... / 已保存 / 未保存 / 就绪`

**额外要求**：

- 从编辑模式切回预览模式时，`FilePreview` 应继续使用内存中的 `content`
- 也就是说，即使还没保存，律师也能先看见“未保存版本”的预览效果

**验收**：

- `.md`：开启编辑进入 Milkdown
- `.txt`：开启编辑进入 textarea
- 关闭编辑后均能看到当前内存内容的预览

### M4：失败兜底与延迟加载

Milkdown 体积明显大于当前 `textarea`，本补丁建议增加两个保护：

1. **延迟加载**
   - 仅在 `isEditing && .md` 时动态加载 `milkdown-editor.tsx`
   - 避免把编辑器大包塞进材料浏览主路径

2. **失败兜底**
   - Milkdown mount 失败时，显示错误提示
   - 自动回退为 `PlainTextEditor`

这样即使 Milkdown 某次 mount 异常，也不会把律师的编辑链路直接打断。

**验收**：

- 非编辑模式不加载 Milkdown 代码
- 强制制造 mount 失败时仍可回退到纯文本编辑

### M5：文档与验证

1. 更新 `app/README.md`
2. 本地验证：
   - `npm test`
   - `npm run build`
   - `npm run bridge:windows:cargo:check`
3. 手工验证路径：
   - 打开 `drafts/foo.md`
   - 点击“开启编辑”
   - 编辑标题 / 列表 / 表格
   - `Ctrl+S`
   - 切回预览
   - 关闭并重新打开文件确认内容持久化
   - 打开 `notes/bar.txt`
   - 点击“开启编辑”
   - 确认仍为 `textarea`

---

## 9. 参考实现骨架

以下不是最终代码，只是接入骨架，避免后续实现时偏离方向。

```tsx
// app/src/components/editor/milkdown-editor.tsx
import { Crepe } from "@milkdown/crepe"
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react"
import "@milkdown/crepe/theme/frame.css"
import "./milkdown-editor.css"

function MilkdownInner(props: { value: string; onChange: (next: string) => void }) {
  useEditor(
    (root) => {
      const crepe = new Crepe({
        root,
        defaultValue: props.value,
        features: {
          [Crepe.Feature.TopBar]: false,
          [Crepe.Feature.AI]: false,
        },
      })

      crepe.on((listener) => {
        listener.markdownUpdated((_, markdown) => {
          props.onChange(markdown)
        })
      })

      return crepe
    },
    [props.value],
  )

  return <Milkdown />
}

export function MilkdownEditor(props: { value: string; onChange: (next: string) => void }) {
  return (
    <div className="zhenguo-milkdown-editor">
      <MilkdownProvider>
        <MilkdownInner {...props} />
      </MilkdownProvider>
    </div>
  )
}
```

实现时需要特别注意两点：

- 不要因为 `props.value` 每次变化就无脑重建 editor，避免输入抖动
- 初次加载与文件切换要区分“外部同步”与“用户编辑”

---

## 10. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| Milkdown CSS 污染现有页面 | 编辑区外观异常 | 所有覆盖样式限定到 `.zhenguo-milkdown-editor` 作用域 |
| 初次 mount 就触发 `markdownUpdated` | 文件被误标 dirty | 增加 `isHydratingRef` 或 `didMountRef`，忽略首轮同步 |
| 文件切换时 editor 没有彻底重建 | A 文件内容串到 B 文件 | 以 `activeFilePath` 为重建 key，确保实例切换干净 |
| `.txt` 被错误接入 Milkdown | 纯文本语义受损 | 明确按扩展名分流，`.txt` 永远走 `PlainTextEditor` |
| Milkdown 包体积偏大 | 首屏或材料浏览负担上升 | 仅在 `.md` 编辑模式下动态 import |
| 编辑器初始化失败 | 律师无法编辑 | 回退到纯文本编辑器，不阻断保存链路 |

---

## 11. 验收标准

### 11.1 必须通过

- [ ] `drafts/` / `notes/` 下的 `.md` 文件，点击“开启编辑”后进入 Milkdown 编辑器
- [ ] `drafts/` / `notes/` 下的 `.txt` 文件，点击“开启编辑”后仍为 `textarea`
- [ ] 保存按钮与 `Ctrl/Cmd+S` 仍可用
- [ ] 切换文件时，未保存确认逻辑仍生效
- [ ] 从编辑切回预览时，能看到当前内存里的未保存内容
- [ ] `materials/` 与 `exports/` 下的文件仍然只读
- [ ] `app/` 内不存在任何直接 import `source/milkdown-main` 的代码
- [ ] `npm test` 通过
- [ ] `npm run build` 通过
- [ ] `npm run bridge:windows:cargo:check` 通过

### 11.2 本补丁不要求

- 不要求模板中心内置编辑器
- 不要求协同编辑
- 不要求图片上传
- 不要求 AI 原位改写
- 不要求替换 `FilePreview`

---

## 12. 给 Codex 的执行提示

1. **不要**把 `source/milkdown-main` 当成本地依赖引用进 `app/`
2. 先保住现有 `MarkdownEditor` 的外层行为，再替换内部编辑内核
3. `.md` 和 `.txt` 的分流必须写死，不要做“尝试用 Milkdown 打开所有文本文件”
4. `FilePreview` 继续做预览真值来源，Milkdown 只负责编辑
5. 若 Milkdown 首版样式过于突兀，优先加局部 CSS 覆盖，不要反向污染全局 Markdown 样式
6. 若动态加载实现复杂，允许先直接静态引入验证功能，再在下一提交补 `lazy()`，但最终 PR 版本建议保留延迟加载
7. Rust 层本补丁**零改动**

