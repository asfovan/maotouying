# ISSUE-004：当前 DOCX 导出质量不足，暂不纳入本次修复

## 1. 问题概述

当前榛果的“导出 DOCX”已可用，但导出结果的正式交付质量较差，尚不能稳定满足律师文书的版式要求。

用户反馈主要集中在：

- 字体、字号、段落间距、缩进不符合律师常用文书格式
- 表格、列表、标题层级的还原度不足
- 缺少页眉、页脚、页边距等正式文书版式控制

本 issue 当前仅作问题归档，不在本次“修复打印 PDF 空白”任务内一并处理。

---

## 2. 当前实现现状

当前导出链路位于：

- `app/src/components/editor/markdown-document-actions.tsx`
- `app/src/lib/draft-export-docx.ts`
- `app/src/lib/draft-markdown-bridge.ts`

当前实际流程是：

`Markdown -> HTML -> 前端 docx npm 包组装 -> write_file_bytes -> exports/*.docx`

这意味着当前实现本质上仍是“前端手工映射 Word 结构”，只覆盖了少量基础元素：

- 标题
- 段落
- 引用
- 基础表格
- 有序 / 无序列表
- 粗体 / 斜体 / 下划线 / 删除线

缺失的是律师交付场景真正关键的版式层：

- 页面尺寸与页边距策略
- 页眉 / 页脚
- 标题、正文、引用、表格的统一样式体系
- 中文法律文书常见编号规则
- 更可控的模板化输出

---

## 3. 调研结论

已查看 `source/docx/` 下的候选方案，结论如下。

### 3.1 优先候选：继续基于 `docx` npm 包增强

目录：

- `source/docx/docx-master2/`

结论：

- 当前项目已经在使用 `docx` npm 包
- 其上游能力明显强于当前项目里的“最薄封装”
- 上游已提供以下方向的示例：
  - 页边距 / 页面尺寸
  - 页眉 / 页脚
  - 多 section
  - 复杂编号
  - 模板 patch（`patchDocument`）

这说明问题不在于 `docx` 本身不可用，而在于当前项目没有把它按“模板 + 样式体系”的方式用起来。

### 3.2 备选：`python-docx`

目录：

- `source/docx/python-docx-master/`

结论：

- 具备 section、header/footer、style 等能力
- 但需要引入 Python sidecar / 运行时
- 工程复杂度高于直接增强现有 `docx` 路线

### 3.3 不适合作为当前导出主方案

#### `mammoth.js`

目录：

- `source/docx/mammoth.js-master/`

结论：

- 主要能力是 `DOCX -> HTML`
- 明确偏向“语义转换”，不保留精确视觉样式
- 不适合解决“导出 DOCX 质量差”问题

#### `DocX`

目录：

- `source/docx/DocX-master/`

结论：

- 为 .NET 方向库，不符合当前前端 / Tauri 主链路
- README 明确显示若干关键能力（尤其 PDF 转换、HTML 插入增强等）在付费版 Xceed 中
- 不适合作为当前主线改造目标

---

## 4. 当前判断

后续若要真正提升 DOCX 导出质量，优先方向应为：

1. 继续使用现有 `docx` npm 包
2. 放弃当前“HTML 节点逐个手工映射”的轻量实现
3. 改为“律师 Word 模板 + `patchDocument` / 样式化 section 配置”的导出路线

换句话说，当前最合理的不是“换库”，而是“把现有库用对”。

---

## 5. 暂缓原因

本次用户任务的优先级是：

1. 先修复“打印 PDF 空白”
2. 将 DOCX 导出质量问题登记为 issue

因此当前不在本次提交中直接改 DOCX 导出实现，避免在未设计律师模板与样式协议的情况下继续扩大变更范围。

---

## 6. 后续建议

当进入 DOCX 导出增强专项时，建议单独起补丁，至少包含：

1. 定义一套律师文书 Word 模板（标题、正文、编号、页眉、页脚、页边距）
2. 评估 `docx` 上游 `patchDocument` 是否足够覆盖模板填充需求
3. 将当前导出路径从“HTML 映射”切换为“模板 patch / 样式化组装”
4. 选取 2-3 份真实律师文书做导出对照验收
