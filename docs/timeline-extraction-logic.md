# 时间线提取逻辑与代码原理

日期：2026-05-04

本文独立说明榛果“时间线提取”的代码链路和集成方式，便于以后排查“为什么聊天里没有生成时间线卡片”“事件为什么写入/没有写入时间线面板”等问题，也可作为后续业务功能接入通用聊天工具链的参照。

## 1. 一句话结论

时间线能力分成两类：

- **查询已有时间线**：例如“这个案子的时间线是什么？”模型应直接回答或读取已有材料，不应新生成事件。
- **提取/生成时间线**：例如“帮我梳理这个案件的时间线”“从这份笔录里提取时间事件 @笔录.docx”，模型应调用 `run_timeline_extraction`，把事件增量合并到 `.zhenguo/timeline-events.json`，并在聊天里显示时间线卡片。

这是有意设计。因为时间线提取会写入案件元数据，如果把查询型问题也当成生成任务，会造成重复提取、污染案件时间线。

## 2. 关键文件

核心生成逻辑：

- `app/src/lib/timeline-generator.ts`

业务任务包装层：

- `app/src/lib/timeline-task.ts`

聊天工具：

- `app/src/lib/ai-tools/run-timeline-extraction.ts`
- `app/src/lib/ai-tools/definitions.ts`
- `app/src/lib/ai-tools/index.ts`

聊天路由与渲染：

- `app/src/lib/use-chat-send.ts`
- `app/src/lib/message-parts.ts`
- `app/src/stores/analysis-result-store.ts`
- `app/src/components/chat/parts/analysis-result-part.tsx`
- `app/src/components/chat/cards/timeline-events-card.tsx`

旧时间线面板入口：

- `app/src/stores/timeline-generation-store.ts`
- `app/src/components/timeline/timeline-panel.tsx`

持久化：

- `app/src/lib/timeline-events-persistence.ts`
- `app/src/lib/timeline-index.ts`
- `.zhenguo/timeline-events.json`
- `.zhenguo/timeline-index.json`

## 3. 两条入口

### 3.1 聊天入口

用户在通用聊天里明确要求生成时间线时：

1. `use-chat-send.ts` 的系统提示引导模型优先调用 `run_timeline_extraction`。
2. `run_timeline_extraction` 在 `ai-tools/index.ts` 注册到 `general_chat` toolset。
3. 工具执行 `runTimelineExtractionTask`。
4. task 内部调用既有 `generateTimeline`。
5. `generateTimeline` 提取事件并写入 `.zhenguo/timeline-events.json`。
6. 工具把完整结果写入 `analysis-result-store`，同时给 LLM 返回精简 JSON。
7. `use-chat-send.ts` 识别工具结果里的 `resultId`，追加 `analysis_result` part。
8. `analysis-result-part.tsx` 路由到 `TimelineEventsCard` 显示卡片。

### 3.2 旧时间线面板入口

用户在文件树右键“生成时间线”或进入时间线面板触发生成时：

1. `timeline-panel.tsx` 调用 `timeline-generation-store.ts`。
2. `timeline-generation-store.ts` 不再直接调 `generateTimeline`，而是调用 `runTimelineExtractionTask`。
3. task 内部仍然调用同一个 `generateTimeline`。
4. 事件仍写入同一份 `.zhenguo/timeline-events.json`。

因此，聊天入口和旧面板入口现在共用同一层 task 包装，减少两条路径行为不一致。

## 4. scope 参数

`run_timeline_extraction` 只有两个参数：

- `scope`: `"case" | "directory" | "file"`
- `path`: `scope=file` 或 `scope=directory` 时必填；`scope=case` 时忽略

含义：

- `scope="case"`：扫描当前案件目录。
- `scope="directory"`：扫描指定目录。
- `scope="file"`：只处理指定文件。

工具不允许模型传入别的案件路径。`timeline-task.ts` 会用 `assertWithinCase` 校验路径必须位于当前案件目录内。

## 5. 支持的文件类型

`timeline-generator.ts` 里的 `TIMELINE_SUPPORTED_EXTENSIONS` 当前支持：

- `.pdf`
- `.docx`
- `.xlsx`
- `.txt`
- `.md`

如果聊天工具传入 `.png`、`.jpg` 等不支持格式，`runTimelineExtractionTask` 会返回 `UNSUPPORTED_SCOPE_PATH_COMBINATION`。

## 6. 核心生成流程

核心函数是 `generateTimeline(params)`。

输入：

- `casePath`
- `targetDirectory`
- `targetFile?`
- `config`
- `signal`
- `onProgress`

流程：

1. 扫描目标文件
   - 如果传了 `targetFile`，只处理该文件。
   - 否则递归 `listDirectory(targetDirectory)`，过滤支持的文件类型。
   - 自动跳过 `.zhenguo/` 内部文件。

2. 提取正文
   - `.txt` / `.md` 直接 `readFile`。
   - `.pdf` / `.docx` / `.xlsx` 走 `readCaseDocumentText`。
   - OCR owner 是 `"timeline"`。

3. 调 LLM 提取事件
   - `TIMELINE_EXTRACT_SYSTEM` 要求模型只提取文档中明确出现的日期和事件。
   - 使用内部工具 `submit_timeline_events`，要求模型必须通过 tool call 返回事件数组。
   - 当前每个文档只截取正文前 1500 字符参与提取。

4. 标准化事件
   - 日期统一成 `YYYY-MM-DD` / `YYYY-MM` / `YYYY` / `unknown`。
   - `source` 强制归一为当前文件相对路径，避免模型乱填来源。

5. 并发处理
   - 最多 3 个 worker 并发处理文件。
   - 写入用 `writeChain` 串行化，避免并发写坏时间线文件。

6. 写入持久化
   - `mergeGeneratedTimelineEvents(casePath, events)` 合并事件。
   - `upsertTimelineRecord(casePath, record)` 记录该文件处理状态。

## 7. 事件如何合并

事件持久化在 `timeline-events-persistence.ts`。

合并逻辑：

- 读取已有 `.zhenguo/timeline-events.json`。
- 用 `${date}::${event}` 作为去重 key。
- 如果 key 已存在，不新增。
- 如果 key 不存在，创建新的 `TimelineEvent`。
- 最后按 `date` 升序排序后写回。

新事件字段：

- `id`: `crypto.randomUUID()`
- `date`
- `dateConfidence`
- `event`
- `parties`: 当前为空数组
- `refs`: 来源文件相对路径
- `createdAt`
- `updatedAt`
- `skillOrigin: "timeline-generator"`

`dateConfidence` 规则：

- `unknown` → `"unknown"`
- 完整 `YYYY-MM-DD` → `"exact"`
- 只有年月或年份 → `"approx"`

注意：当前去重只看日期和事件正文，不看来源文件。因此同一事件如果在不同材料里措辞不同，仍可能生成多条。这是后续优化点。

## 8. task 包装层做了什么

`timeline-task.ts` 是业务任务包装层。它不改 `generateTimeline` 的 prompt 和提取逻辑，只负责把时间线功能接入通用工具体系，并让聊天入口、旧面板入口共用同一套任务接口。

主要职责：

- 把 `scope` 转成 `generateTimeline` 需要的 `targetDirectory` / `targetFile`。
- 校验路径在当前案件目录内。
- 校验文件扩展名。
- 读取生成前后的事件数量，计算 `extractedCount`。
- 读取合并后的总事件数，计算 `mergedCount`。
- 计算全部事件的 `timeRange`。
- 取前 10 条事件作为 `sampleEvents`。
- 收集本次扫描的 `sourceFiles`。
- 透传进度给旧面板和聊天进度条。
- 注册后台任务，便于全局任务状态展示。
- 统一错误码。

当前错误码：

- `PATH_NOT_FOUND`
- `PATH_OUT_OF_CASE`
- `UNSUPPORTED_SCOPE_PATH_COMBINATION`
- `LLM_FAILURE`
- `OCR_CONFLICT`
- `ABORTED`

## 9. 聊天工具返回什么

`run-timeline-extraction.ts` 使用“双轨返回”：

完整结果：

- 写入 `analysis-result-store`
- UI 卡片从 store 里取完整 snapshot

精简结果：

- 返回给 LLM
- 控制 token 占用

返回给 LLM 的 JSON 包括：

- `taskId`
- `resultId`
- `summary`
- `extractedCount`
- `mergedCount`
- `timeRange`
- `sampleEvents` 前 10 条，且事件正文截断到 60 字
- `sourceFiles` 前 10 个

完整事件列表不塞回聊天上下文。完整数据以 `.zhenguo/timeline-events.json` 为准。

## 10. 聊天卡片显示什么

`timeline-events-card.tsx` 负责渲染聊天里的时间线结果卡片。

卡片显示：

- 本次新增事件数
- 案件累计事件数
- 时间跨度
- 来源文件数量
- 前 10 条事件预览
- 日期可信度
- 参与方 chips
- 来源文件入口
- “查看完整时间线”
- “导出为 .md”

“查看完整时间线”会切到 `timeline` view，并尽量根据样例事件来源设置 preview file。

“导出为 .md”会读取当前案件完整 `timeline-events.json`，写到 `drafts/timeline-YYYYMMDD.md`。

## 11. 为什么“这个案子的时间线是什么”不会触发工具

这是系统提示里的意图边界：

- “这个案子的时间线是什么？”是查询已有结果。
- “帮我梳理这个案件的时间线”是生成/提取新结果。

只有后者应该调用 `run_timeline_extraction`。

原因：

- `run_timeline_extraction` 会写入 `.zhenguo/timeline-events.json`。
- 查询型问题如果触发写入，可能重复扫描材料、浪费 LLM 调用、产生重复或污染事件。

推荐测试 prompt：

- 查询型：`这个案子的时间线是什么？`
- 生成型：`帮我梳理这个案件的时间线，并提取材料里的时间事件。`
- 单文件生成型：`从这份笔录里提取时间事件 @笔录.docx`
- 目录生成型：`把 materials 目录下的材料生成案件时间线`

## 12. 进度如何显示

`generateTimeline` 通过 `onProgress` 返回：

- `totalFiles`
- `processedFiles`
- `currentFile`
- `extractedEvents`
- `status`

旧面板：

- `timeline-generation-store.ts` 把进度写入自己的 `progress` 状态。

聊天：

- `run-timeline-extraction.ts` 把 `TimelineGenerationProgress` 转成 `ToolProgressUpdate`。
- `use-chat-send.ts` 更新 `task_progress` part。
- 工具完成后，`task_progress` 变成 done，并追加 `analysis_result` part。

## 13. 现有限制

现有逻辑有几个明确限制：

- 每个文档只取前 1500 字符提取事件，长文档后半部分事件可能漏掉。
- 提取字段只有 `date` / `event` / `source`，暂未让模型结构化抽取 parties。
- 合并去重只按 `${date}::${event}`，不同措辞的同一事件可能重复。
- `extractedCount` 是生成前后总事件数差值，不等于 LLM 本轮抽出的原始事件数量。
- 聊天卡片的 `sampleEvents` 是合并后按日期排序的前 10 条，不一定全是本次新增事件。
- 暂未提供“读取已有时间线 store”的聊天工具，所以查询已有完整时间线时，模型主要依赖已有上下文、文件读取或自然回答。

这些限制不影响当前链路的核心目标：把“生成/提取时间线”接入通用聊天工具链，并复用旧时间线面板的持久化能力。

## 14. 可复用集成模式

时间线提取可以作为后续业务功能接入通用聊天的参考模板。通用模式如下：

1. 保留已有核心业务函数
   - 时间线保留 `generateTimeline`。
   - 后续功能也应尽量保留原有稳定业务逻辑，不把 UI、聊天工具、LLM prompt 全部混到一起。

2. 抽一层 task 包装
   - 时间线是 `runTimelineExtractionTask`。
   - task 层负责参数归一、路径校验、进度转发、错误码、结果摘要和状态刷新。
   - task 层应能同时服务旧面板和聊天工具。

3. 注册聊天工具
   - 时间线是 `run_timeline_extraction`。
   - 工具层负责解析模型参数、调用 task、返回精简 JSON，并把完整结果写入前端 store。

4. 用 message part 渲染结构化结果
   - 时间线使用 `analysis_result` part。
   - 结构化业务结果不应全部塞进 assistant text，而应由专门 card 渲染。

5. 系统提示必须区分“查询”和“生成”
   - 时间线里“这个案子的时间线是什么”是查询。
   - “帮我梳理/生成/提取时间线”才是生成。
   - 对任何会写入持久数据的业务工具，都要给反例，避免误调用。

6. 持久化只保留一份权威数据
   - 时间线事件以 `.zhenguo/timeline-events.json` 为准。
   - 聊天卡片只保存本次结果快照，不复制完整业务数据。

7. 工具返回给 LLM 的内容要精简
   - 时间线只返回统计、时间跨度、前 10 条样例事件、前 10 个来源文件。
   - 完整结果给 UI/store，不给 LLM 上下文，避免 token 爆炸。

这个模式适合“已有专用面板 + 需要接入通用聊天 + 结果适合结构化展示”的功能，例如合同审查、时间线、证据匹配、批量材料整理等。

## 15. 排查清单

如果聊天里没有出现时间线卡片：

1. 确认用户 prompt 是否是“生成/提取/梳理”型，而不是查询型。
2. 确认 `run_timeline_extraction` 是否在工具列表中注册。
3. 看 `use-chat-send.ts` 是否把工具结果追加为 `analysis_result` part。
4. 看 `analysis-result-store` 里是否有对应 `resultId`。
5. 看 `analysis-result-part.tsx` 是否路由到 `TimelineEventsCard`。

如果时间线面板没显示事件：

1. 检查 `.zhenguo/timeline-events.json` 是否写入。
2. 检查 `mergeGeneratedTimelineEvents` 是否收到事件。
3. 检查事件是否因为 `${date}::${event}` 去重被忽略。
4. 检查 `useAppStore.bumpDataVersion()` 是否触发面板刷新。
5. 检查 `useTimelineEventsStore.reloadEvents()` 是否执行。

如果工具返回失败：

1. `PATH_NOT_FOUND`：路径不存在或模型传错路径。
2. `PATH_OUT_OF_CASE`：路径越过当前案件目录。
3. `UNSUPPORTED_SCOPE_PATH_COMBINATION`：scope 与 path 不匹配，或文件格式不支持。
4. `OCR_CONFLICT`：同一文件正在被其他 OCR 流程占用。
5. `LLM_FAILURE`：模型调用失败或返回异常。
6. `ABORTED`：用户中止。
