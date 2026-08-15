# 提取入口与缓存清理修复指南（交 Codex 执行）

> 本文是 `docs/` 下的辅助实施笔记，**不是仓库权威规则**。开发与验收以 `AGENTS.md` 和用户当前指令为准。
>
> - 基线：分支 `llm-kernel-hardening` @ `7f290fb`
> - 执行者：Codex；验收者：Claude（**开工前先读第 5 章**）
> - 标注：`[已核实]` = 验收者已读过对应代码

## 1. 背景：两个问题同源

用户点"清除缓存"后重新"提取正文"，发现**什么都没重跑**。排查确认这不是删除失败，而是三层缓存里只清了中间一层：

| 层级 | 位置 | 当前"清除缓存"是否清理 | 命中后的效果 |
|---|---|---|---|
| 第 0 层 | `drafts/整理稿/整理 - X.md` | ❌ 不清 | **直接返回旧稿，整条链路都不进入** |
| 中间层 | `.zhenguo/ocr/<相对路径>.txt` + `.meta.json` | ✅ 清了 | 跳过 OCR/解析 |
| 底层 | `.zhenguo/pdf-processing/<相对路径>.pdf.json`（逐页 OCR 断点） | ❌ 不清 | 跳过真实 OCR 请求，从断点重建正文 |

而 `canReuseOrganizedDraft`（`document-extract-pipeline.ts:148`）**只校验整理稿自身元数据与源文件指纹，完全不检查下层缓存是否存在** [已核实]。所以清掉中间层后，第 0 层照样命中——用户视角就是"清除缓存是个假动作"。

两个修复项因此是配套的：**FIX-A** 让用户能显式发起"重新提取"（绕过第 0 层），**FIX-B** 让"清除缓存"真正清到底层。任一单独做都不能解决用户的问题。

## 2. 硬约束与禁止

1. **整理稿是用户产出物**：`drafts/整理稿/*.md` 可能已被用户手工编辑。清除缓存**不得删除或覆盖**它；只有用户显式点"重新提取"才允许重写
2. **删除底层 checkpoint 会产生真实费用**：清掉 `.zhenguo/pdf-processing` 后重新提取会重新调用 GLM/百度 OCR。UI 必须在确认前明确告知，不得静默删除
3. 删除范围严格限定在当前案件目录内，复用既有的案件边界校验；不得因为清理逻辑绕过 `path_guard`
4. 不得删除非本功能产生的文件（`.zhenguo` 下还有 evidence-book、timeline、search.db 等，均不在清理范围）
5. Rust 改动走 Windows 桥；提交等用户指令
6. 测试失败、部分完成——不得标记完成

**禁止**：为"让清除看起来有效"而删除整理稿；把 checkpoint 删除做成默认勾选项；用通配符批量删除 `.zhenguo` 下的目录。

## 3. 修复项

### FIX-A [ ] 已有整理稿时改为"重新提取"，并提供预览入口 [已核实]

- **涉及**：`app/src/components/editor/file-preview.tsx`（`workspaceAction` 按钮区 `:272-290`、`getExtractButtonLabel()`、`handleExtract()`、已有的 `openGeneratedDraft()` `:147`）
- **现状**：无论有没有整理稿，按钮一律显示"提取正文"；点击后走 `reuseExisting: true`（`:202`），有整理稿就直接打开旧稿——用户无法从这里发起重跑
- **目标行为**：
  1. **检测**当前文件是否已有整理稿：路径用现成的 `buildDocumentDraftPath(casePath, filePath)`（`@/lib/ocr-draft`），存在性用 `fileExists`。结果需随文件切换与提取完成而刷新
  2. **有整理稿时**：按钮文案/`aria-label`/`tooltip` 改为"重新提取"，点击走 `reuseExisting: false`，强制跳过第 0 层缓存重跑整条链路
  3. **有整理稿时**在其旁边**增加一个预览按钮**（建议 `Eye` 图标，lucide-react 已在用），`aria-label`/`tooltip` 为"查看整理稿"，点击直接打开已存在的 MD——复用现成的 `openGeneratedDraft(path, content)`（读文件内容后调用即可，它已处理 `openFileTab` + `setFileContent`）
  4. **无整理稿时**：保持现状（单个"提取正文"按钮，`reuseExisting: true`），不显示预览按钮
- **实现要点**：
  - 存在性检测是异步的，要避免闪烁：检测未完成前按钮保持现状而不是先渲染错的文案
  - 检测失败（IO 异常）时按"无整理稿"降级处理，不要阻断按钮可用性
  - 提取任务运行中（`activeTask?.status === "running"`）时两个按钮的禁用逻辑与现状一致
  - 文案在窄工具栏里要能放下；`workspaceHeader` 与非 header 两种布局都要覆盖
- **禁止**：把"重新提取"做成二次确认弹窗（用户明确要一键重跑）；预览按钮改写文件
- **测试**：① 有整理稿 → 渲染"重新提取" + 预览按钮，点击提取时传入 `reuseExisting: false` ② 无整理稿 → 只有"提取正文"，传入 `reuseExisting: true` ③ 点击预览调用 `openFileTab` 且不触发任何写入
- **验收**：对一个已有整理稿的 PDF，按钮显示"重新提取"，点预览能打开 MD，点重新提取会真正重跑

### FIX-B [ ] "清除缓存"同时清理中间层与底层 [已核实]

- **涉及**：`app/src/lib/ocr-cache.ts`（`clearGlobalOcrCacheForDirectory` `:614`、`listGlobalOcrCacheEntriesForDirectory` `:592`、`countGlobalOcrCacheEntriesForDirectory` `:605`）、`app/src/stores/ocr-cache-store.ts`（`clearCacheForDir` `:287`）、`app/src/components/ocr-cache/ocr-cache-panel.tsx`（确认对话框与 toast）
- **现状**：只删 `.zhenguo/ocr` 下的 `.txt` + `.meta.json`；`.zhenguo/pdf-processing/*.json` 完全不动，导致重新提取时 OCR 阶段整批命中断点、不发一次真实请求
- **目标行为**：
  1. 清理范围扩展为**两层**：`.zhenguo/ocr/<相对路径>.txt` + `.meta.json`（现有）**与** `.zhenguo/pdf-processing/<相对路径>.pdf.json`（新增）
  2. 与现有逻辑一致地按**目录范围**过滤（复用 `isPathWithinDirectory` 的口径），只清当前选中目录范围内的条目
  3. 计数与文案同口径：确认对话框显示的数量必须等于实际删除量，并**分别列出**两类（例：`将清除该目录范围内的正文缓存 N 项、OCR 断点 M 项`）
  4. **确认对话框必须明确警告费用**：清除 OCR 断点后重新提取需重新调用 OCR 服务并产生费用。这是本项最重要的 UI 要求
  5. 整理稿（`drafts/整理稿`）**仍然不在清理范围**——它由 FIX-A 的"重新提取"覆盖
- **实现要点**：
  - 底层 checkpoint 的路径规则见 `pdf_processing.rs:388 checkpoint_path`：`<case>/.zhenguo/pdf-processing/<相对路径>.pdf.json`（相对路径与源文件一致，扩展名后追加 `.json`）[已核实]
  - 枚举方式与现有 `.zhenguo/ocr` 的做法保持一致（`listDirectory` 递归 + 相对路径还原），不要新写一套路径解析
  - 孤儿文件（源文件已删除）也应被清理，与现有 `clearInvalidGlobalOcrCacheForDirectory` 的语义不冲突即可
  - `.meta.json.bak` 这类备份残留目前不在清理范围，会长期堆积——顺带纳入或在进度表说明取舍
- **禁止**：删除 `.zhenguo` 下与本功能无关的任何文件；跳过案件边界校验
- **测试**：目录内造 ① 正文缓存 ② 对应 checkpoint ③ 目录范围外的同类文件 ④ 孤儿 checkpoint → 清除后前两类与孤儿被删、范围外未动、返回计数正确且与对话框展示一致
- **验收**：清除后重新提取，OCR 阶段确实重新发起请求（可通过进度提示中出现"正在识别 PDF 第 X-Y 页"判断）

### FIX-C [ ] 面板文案与清理口径对齐 [建议]

`ocr-cache-panel.tsx` 底部当前写"统计只读取文件元数据；实际使用缓存时仍会校验完整 SHA-256"。清理范围扩大后，补一句说明三层缓存的关系与整理稿不在清理范围内，避免用户再次困惑。

## 4. 测试矩阵

| 场景 | 断言 |
|---|---|
| 有整理稿 | 按钮为"重新提取"、存在预览按钮、提取传 `reuseExisting: false` |
| 无整理稿 | 按钮为"提取正文"、无预览按钮、传 `reuseExisting: true` |
| 点击预览 | 打开对应 MD，无任何文件写入 |
| 清除缓存 | 正文缓存与 checkpoint 均被删；目录范围外未受影响 |
| 清除计数 | 对话框数字 == 实际删除量，且两类分别列出 |
| 清除后重新提取 | OCR 阶段重新发起请求，而非命中断点 |
| 整理稿 | 清除缓存后仍然存在，未被删除或覆盖 |

## 5. 验收方式（Claude 执行）

1. **全量命令**：`npm run typecheck`、`npm test`、`npm run bridge:windows:cargo:check`；Rust 侧由验收方以 Windows cargo 跑 `cargo test`
2. **改坏验证**：FIX-A/FIX-B 的新测试须逐条回退实现确认变红
3. **逐项读 diff**：核对 §2 硬约束，重点确认整理稿未被删除、清理未越出案件边界、费用警告确实出现在确认对话框而非仅写在文档里
4. **口径一致性**：确认对话框计数、toast 计数、实际删除量三者一致（这是上一轮遗留过的同类问题）
5. **现场验收**（用户执行）：① 对已有整理稿的文件确认按钮文案与预览可用 ② 清除缓存后重新提取，确认 OCR 真的重跑 ③ 确认整理稿未被误删

## 6. 进度表（Codex 填写）

| 项 | 状态 | 完成说明（含测试结果、卡点） |
| --- | --- | --- |
| FIX-A | 未开始 | |
| FIX-B | 未开始 | |
| FIX-C | 未开始 | |
