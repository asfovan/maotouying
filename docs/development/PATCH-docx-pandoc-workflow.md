# PATCH：DOCX 导出切换至 Pandoc + reference.docx，DOCX 改为“导入并编辑”

> **状态**：历史方案，已取消。
> **说明**：截至 2026-04-21，本文件记录的 `Pandoc + reference.docx` 与“导入并编辑”路线不代表当前主线实现，仅保留作历史归档与后续参考。
> **当前主线**：DOCX 仍以只读预览为主，导出仍走前端 `docx` 生成路径。
>
> **性质**：开发补丁文档，服务文书交付链路增强。
> **更新日期**：2026-04-21
> **说明**：本文件用于回写当前关于 DOCX 导出与编辑链路的决策、实现落点和运行约束。

---

## 1. 背景

当前榛果已经具备：

- `drafts/` 下草稿编辑器
- `DOCX` 原格式预览
- Markdown 草稿导出到 `exports/`

但在真实律师工作流里，现状存在两个核心问题：

1. 之前的前端手写 `HTML -> docx` 导出结果排版质量过低，难以作为正式交付件
2. 产品对 `DOCX` 的处理仍停留在“只读预览”，无法进入榛果的可编辑草稿闭环

因此，DOCX 链路需要从“浏览器端轻量导出 + 原文件预览”升级为“可交付导出 + 导入后编辑”。

---

## 2. 当前决策

### 2.1 DOCX 导出路线

导出统一切换为：

- `pandoc`
- `reference.docx`

不再继续使用前端 `docx` npm 包做浏览器内手写映射。

原因：

- `reference.docx` 能承载字体、字号、页边距、段落样式、标题样式等 Word 原生版式
- `pandoc` 对 Markdown -> DOCX 的稳定性和可维护性优于前端逐节点拼装
- 后续律师样式调优只需迭代 `reference.docx`，不需要反复改前端导出逻辑

### 2.2 DOCX 编辑产品表述

产品上不承诺“原生直接编辑 DOCX 文件本体”，统一表述为：

- **导入并编辑**

具体语义：

1. 读取源 `DOCX`
2. 转换为 Markdown 草稿
3. 写入案件 `drafts/`
4. 进入现有草稿编辑器继续编辑
5. 需要交付时再导出为 DOCX

这条路线本质上是：

`DOCX -> Markdown draft -> 编辑 -> DOCX`

而不是 Word 文件的无损 round-trip 编辑。

---

## 3. 运行环境约束

结合 `app/README.md` 中“当前仓库约定”，本链路必须遵守以下规则：

- WSL 仅用于编辑、代理协作
- Rust / Tauri 构建统一切到 Windows 侧执行
- 榛果运行时视角应以 Windows 原生环境为准

这意味着：

- `pandoc` 是否可用，应以 **Windows 侧 `pandoc.exe`** 为准
- WSL 中存在 `/usr/bin/pandoc` 并不能说明桌面应用可用
- 文档导出 / 导入的运行时依赖检查，不应依赖 Linux `PATH`

本次已确认：

- Windows 侧 `pandoc` 安装路径：`C:\Users\Administrator\AppData\Local\Pandoc\pandoc.exe`
- WSL 侧 `pandoc` 已移除，避免后续误判

---

## 4. 当前实现落点

### 4.1 Rust / Tauri：新增 Pandoc 命令

文件：

- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/lib.rs`
- `app/src/commands/documents.ts`

已新增两条命令：

- `export_markdown_to_docx`
- `import_docx_as_draft`

职责分别为：

- 接收 Markdown，调用 `pandoc + reference.docx` 输出 DOCX
- 接收源 `DOCX`，调用 `pandoc` 转为 Markdown 并落到案件 `drafts/`

### 4.2 Pandoc 可执行文件查找策略

Rust 侧当前查找顺序为：

1. `ZHENGUO_PANDOC_PATH`
2. `PANDOC_PATH`
3. `LOCALAPPDATA\Pandoc\pandoc.exe`
4. `Program Files\Pandoc\pandoc.exe`
5. `PATH`

这样做的原因是：

- Windows 新安装的软件在当前会话里不一定立即刷新 `PATH`
- Tauri 运行时不应依赖 WSL 环境变量
- 桌面应用需要更稳定的本机可执行文件定位策略

### 4.3 reference.docx 资源接入

文件：

- `app/src-tauri/resources/reference.docx`
- `app/src-tauri/tauri.conf.json`

当前状态：

- 已将 `reference.docx` 作为 Tauri bundle 资源纳入
- 当前版本为 Pandoc 默认基线模板

说明：

- 当前模板已足以显著改善“导出难看”的问题
- 但它还不是律师交付版样式，后续应由 Word 打磨成法律文书模板

### 4.4 前端导出链路已切换

文件：

- `app/src/lib/draft-export-docx.ts`
- `app/src/components/draft/draft-toolbar.tsx`

当前行为：

- 草稿编辑器仍在前端编辑 HTML
- 导出时先转为 Markdown
- 再通过 Tauri 命令交给 Rust / Pandoc 处理
- 输出仍落到案件 `exports/`

同时：

- 旧的前端 `docx` npm 导出路径已移除
- 之前为浏览器导出增加的 `write_file_bytes` 已回退删除

### 4.5 DOCX 预览页新增“导入并编辑”

文件：

- `app/src/components/editor/file-preview.tsx`
- `app/src/components/editor/docx-preview.tsx`

当前行为：

- `.docx` 仍支持只读预览
- 预览页顶部增加“导入并编辑”按钮
- 点击后会：
  1. 调用 `import_docx_as_draft`
  2. 将转换结果写入案件 `drafts/`
  3. 刷新文件树
  4. 自动切换到新生成的 `.md` 草稿

产品提示上明确说明：

- 原始 `DOCX` 不会被直接修改
- 后续编辑发生在 `drafts/*.md`
- 导出时再重新生成 `DOCX`

---

## 5. 当前用户可见工作流

### 5.1 从草稿导出 DOCX

1. 在 `drafts/` 中编辑 Markdown 草稿
2. 点击“导出 DOCX”
3. 前端将当前内容转为 Markdown
4. Rust 调用 `pandoc + reference.docx`
5. 输出写入 `exports/<文件名>.docx`

### 5.2 从 DOCX 进入榛果编辑

1. 在案件文件树选择 `.docx`
2. 先查看原格式预览
3. 点击“导入并编辑”
4. 系统生成 `drafts/<同名>.md`
5. 自动切换到草稿编辑器继续编辑
6. 完成后可重新导出到 `exports/`

---

## 6. 当前边界

### 6.1 不是原生 Word round-trip

当前路线不能承诺完整保留以下内容：

- 批注
- 修订记录
- 域
- 复杂页眉页脚
- 节分隔
- 高复杂度编号体系
- 复杂表格合并关系

当前承诺的是：

- **可导入正文进行编辑**
- **可导出较规整的 DOCX 交付件**

### 6.2 reference.docx 仍需法律样式化

当前 `reference.docx` 只是工程基线，不是最终法律模板。

后续应补的真实样式包括但不限于：

- 正文中文字体与字号
- 标题层级映射
- 首行缩进
- 行距与段前段后
- 页边距
- 页眉页脚
- 表格样式

### 6.3 运行时仍依赖 Windows 原生 pandoc

当前未做的事情：

- 未将 `pandoc.exe` 直接随榛果打包
- 未做首次启动自动检测 / 引导安装 UI

因此当前版本仍假设：

- Windows 机器已安装 `pandoc`

---

## 7. 已完成验证

本次链路调整后已通过：

- `npm run build`
- `npm run bridge:windows:cargo:check`

并已确认：

- Windows 侧 `pandoc 3.9.0.2` 可调用
- WSL 侧 `pandoc` 已移除

---

## 8. 后续建议

### 8.1 P0 后续

- 用 Word 直接打磨 `reference.docx` 为律师正式样式模板
- 至少完成：
  - 正文
  - 一级标题 / 二级标题 / 三级标题
  - 表格
  - 页边距

### 8.2 P1 后续

- 在设置页增加 `pandoc` 可用性检测
- 在导出失败时给出更明确的安装引导
- 可考虑增加 `ZHENGUO_PANDOC_PATH` 的 UI 配置入口

### 8.3 P2 后续

- 评估是否将 `pandoc` 与模板资源随安装包一起分发
- 评估是否需要“导入前预检查”页面，提示复杂格式可能丢失
- 评估是否为特定法律文书增加专用 DOCX 模板集

---

## 9. 关键文件清单

### 9.1 Rust / Tauri

- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/lib.rs`
- `app/src-tauri/tauri.conf.json`

### 9.2 前端命令与导出入口

- `app/src/commands/documents.ts`
- `app/src/lib/draft-export-docx.ts`
- `app/src/components/draft/draft-toolbar.tsx`

### 9.3 预览与导入编辑入口

- `app/src/components/editor/file-preview.tsx`
- `app/src/components/editor/docx-preview.tsx`

### 9.4 模板资源

- `app/src-tauri/resources/reference.docx`
