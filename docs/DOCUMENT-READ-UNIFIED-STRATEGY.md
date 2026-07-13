# 文档读取统一策略（当前实现）

## 1. 目的

本文档记录 **当前代码已经落地** 的文档读取统一策略，用于后续维护时快速回答两个问题：

1. 某个入口读取文档正文时，应该先走哪条路径
2. 新增入口时，应该复用哪个 helper，而不是重新拼一套缓存 / OCR / 原生解析逻辑

本策略对应当前分支中已实现的代码，不是待实施补丁。

---

## 2. 核心原则

当前统一策略有 4 条硬规则：

1. **案件级全局正文缓存始终优先**
2. **缓存未命中后，按文件类型分层降级**
3. **结构化文档优先原生解析，不强制 OCR**
4. **图片仍然必须 OCR，没有原生降级**

全局缓存路径统一为：

```text
.zhenguo/ocr/{relative_path}.txt
```

例如：

```text
materials/contract.pdf
→ .zhenguo/ocr/materials/contract.pdf.txt
```

---

## 3. 文件类型分组

当前代码中的分组定义在：

- `app/src/lib/document-read-strategy.ts`

### 3.1 统一正文读取分组

```typescript
UNIFIED_DOCUMENT_READ_EXTENSIONS
= pdf / docx / doc / xls / xlsx / jpg / jpeg / png
```

这些扩展名进入统一 helper：

```typescript
readCaseDocumentText(...)
```

### 3.2 OCR 路径分组

```typescript
OCR_PATH_EXTENSIONS
= pdf / jpg / jpeg / png
```

说明：

- `pdf`：缓存未命中后走 Rust 智能路由，`preferOcr = false`
- `jpg/jpeg/png`：缓存未命中后必须 OCR，`preferOcr = true`

### 3.3 原生解析分组

```typescript
NATIVE_PARSE_EXTENSIONS
= docx / xlsx / xls / doc
```

说明：

- 这些格式缓存未命中后走 `preprocessFile()`
- 解析结果会写回全局缓存
- 后续入口和 FTS 可直接复用缓存

### 3.4 OCR 批处理候选分组

```typescript
OCR_SUPPORTED_EXTENSIONS
= pdf / docx / jpg / jpeg / png
```

说明：

- 这里只用于“OCR 文档预处理”和“证据册 OCR”批量入口的候选文件筛选
- `xlsx/xls` 已移出 OCR 候选列表
- `docx` 仍保留在候选列表中，但实际处理时会转到原生解析，不再强制 OCR

---

## 4. 统一读取流程

统一正文读取入口：

- `app/src/lib/document-text.ts`
- 主函数：`readCaseDocumentText(options)`

返回值：

```typescript
type source = "cache" | "native" | "ocr"
```

### 4.1 纯文本类

如 `txt / md / json / csv`：

- 不走统一文档读取 helper
- 直接 `readFile()`

### 4.2 结构化文档

适用：

- `docx / xlsx / xls / doc`

流程：

```text
读全局缓存
  ↓
命中：直接返回
  ↓
未命中：preprocessFile()
  ↓
归一化正文
  ↓
写入全局缓存
  ↓
返回 source = "native"
```

特点：

- 不依赖 OCR 配置
- 不消耗 OCR 配额
- 失败时抛出原生解析错误

### 4.3 PDF

流程：

```text
读全局缓存
  ↓
命中：直接返回
  ↓
未命中：ensureSharedOcrText(preferOcr = false)
  ↓
Rust read_document_as_markdown()
  ↓
文字层足够：直接返回
文字层不足：若有 OCR 配置则 OCR
文字层不足且无 OCR 配置：返回“扫描件，需要 OCR 才能提取文字”
```

特点：

- 有文字层的 PDF 不会被前端强制送去 OCR
- 扫描件 PDF 在有 OCR 配置时才真正发起 OCR
- 无 OCR 配置时，不再因为扫描件直接报错

Rust 侧关键实现：

- `app/src-tauri/src/commands/documents.rs`
- `read_pdf_as_markdown(...)`

### 4.4 图片

适用：

- `jpg / jpeg / png`

流程：

```text
读全局缓存
  ↓
命中：直接返回
  ↓
未命中：ensureSharedOcrText(preferOcr = true)
```

特点：

- 必须 OCR
- 没有 OCR 配置时直接报错
- 没有原生降级路径

---

## 5. 共享缓存与共享执行

共享执行逻辑位于：

- `app/src/lib/ocr-cache.ts`

关键点：

1. `ensureSharedOcrText()` 会先查全局缓存
2. 同一案件、同一文件的并发读取会被去重
3. 结果写入全局缓存后会触发 FTS 重建
4. 需要时可 `bumpDataVersion`

当前 `ensureSharedOcrText()` 的实际语义不是“只做 OCR”，而是：

- 对 `docx/xlsx/xls/doc`：原生解析 + 写缓存
- 对 `pdf`：智能 PDF 路由
- 对图片：强 OCR

因此后续不要再把它理解成“纯 OCR 包装器”。

---

## 6. 当前各入口的使用方式

### 6.1 已接入统一 helper 的入口

以下入口已经统一接到 `readCaseDocumentText(...)`：

- `app/src/lib/ai-tools.ts`
  - AI 工具 `read_file`
- `app/src/components/contract-review/contract-review-panel.tsx`
  - 合同审查正文读取
- `app/src/lib/timeline-generator.ts`
  - 时间线提取 `pdf/docx/xlsx`
- `app/src/components/layout/file-tree.tsx`
  - 文件打印正文读取
- `app/src/components/editor/file-preview.tsx`
  - “提取正文”按钮 / 导出草稿

这些入口现在遵循同一套缓存优先策略。

### 6.2 仍然只读缓存、不主动触发 OCR 的入口

以下入口是**有意设计**，不要误改：

- `app/src/stores/evidence-book-store.ts`
  - 证据册加载正文时，只读全局缓存
  - 无缓存时视为“未预处理”
- `app/src-tauri/src/commands/fts.rs`
  - FTS 索引只读缓存
  - 无缓存时标记 `needs_ocr`
  - 不主动触发 OCR

### 6.3 批量入口

以下入口不直接用 `readCaseDocumentText()`，但底层仍依赖 `ensureSharedOcrText()`：

- `OCR 文档预处理`
- `证据册 OCR`

当前行为：

- `pdf/jpg/jpeg/png`：按 OCR 路径处理
- `docx`：进入候选列表，但实际改走原生解析
- `xlsx/xls`：不再进入 OCR 候选列表

---

## 7. 新增入口时的接入规则

以后如果新增“读取正文”的前端入口，默认遵守以下规则：

1. 如果是统一正文读取场景，直接调用：

```typescript
readCaseDocumentText(...)
```

2. 不要在入口层自己写：

- `readGlobalOcrCache() + ensureSharedOcrText() + preprocessFile()`
- 针对 `pdf/docx` 的手写 `preferOcr` 分支
- `xlsx` 的单独兜底逻辑

3. 只有在以下场景才允许不接入 `readCaseDocumentText()`：

- 入口本身只允许“只读缓存，不主动生产正文”
- 入口是批量任务，不是即时读取
- 入口需要完全不同的错误语义或交互模型

---

## 8. 维护注意事项

### 8.1 新增扩展名时

如果未来支持新的文档类型，需要同时检查：

- `document-read-strategy.ts` 中的扩展名分组
- `document-text.ts` 是否需要接入统一 helper
- `ocr-cache.ts` 的批量候选分组是否也要调整
- Rust `read_document_as_markdown` / `preprocess_file` 是否具备底层能力

### 8.2 删除文件时

删除文件后的全局缓存清理依赖 Rust：

- `app/src-tauri/src/commands/fs.rs`

当前已覆盖：

- `pdf / docx / doc / xlsx / xls / jpg / jpeg / png`

如果以后把新的格式也写入全局缓存，记得同步扩展清理白名单。

### 8.3 兼容 helper

`readCaseDocumentTextFromCacheOrSharedOcr(...)` 目前仍保留为兼容别名，但内部已经转发到：

```typescript
readCaseDocumentText(...)
```

后续新增代码不要继续依赖旧名字。

---

## 9. 当前代码锚点

建议下次排查时从这几处开始：

- `app/src/lib/document-read-strategy.ts`
- `app/src/lib/document-text.ts`
- `app/src/lib/ocr-cache.ts`
- `app/src-tauri/src/commands/documents.rs`
- `app/src-tauri/src/commands/fs.rs`

如果要确认某个页面是不是已经接入统一策略，再看：

- `app/src/lib/ai-tools.ts`
- `app/src/components/contract-review/contract-review-panel.tsx`
- `app/src/lib/timeline-generator.ts`
- `app/src/components/layout/file-tree.tsx`
- `app/src/components/editor/file-preview.tsx`
