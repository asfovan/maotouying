# 长文执行器开源选型记录

## 结论

统一长文执行层复用项目现有的 Marked `18.0.6`。通过 `marked.lexer()` 获取 Markdown 标题、段落、列表、表格和代码块的原始 `raw` 边界，再由猫头鹰薄封装负责来源范围、重叠、并发、取消、重试和业务合并。

没有复制或修改 Marked 上游源码；猫头鹰的改造点仅是基于 lexer 结果规划文本范围，并在超大单块时按换行、句子和字符边界继续拆分。

## 候选比较

| 方案 | 上游/版本 | 许可证与维护 | 结论 |
| --- | --- | --- | --- |
| Marked | `markedjs/marked`，项目锁定 `18.0.6` | MIT；活跃维护；项目已有直接依赖，零新增运行时依赖 | 采用。能够提供 Markdown 原始块边界，最符合现有技术栈和保真要求 |
| LangChain Text Splitters | `@langchain/textsplitters 1.0.1` | MIT；活跃维护；需要 `@langchain/core` peer dependency 和 `js-tiktoken` | 不采用。Markdown splitter 主要依赖字符串分隔符，不能完整保护表格和代码块，并会扩大依赖面 |
| LlamaIndex TS | `@llamaindex/core 0.6.23` | 上游 MIT；主仓库已归档；核心包约 966 KB unpacked | 不采用。依赖和能力范围明显超过本项目需求，且归档状态不适合作为新的基础设施依赖 |

## 接入原则

- 所有模型请求仍经 `@/lib/llm-client` 的 `streamChat`。
- OCR/PDF 读取继续使用现有缓存与分页实现，长文执行器只统一“正文进入 LLM 之后”的调度。
- 业务合并保留在各领域模块：保序转换、结构化去重和 Map-Reduce 不互相替代。
