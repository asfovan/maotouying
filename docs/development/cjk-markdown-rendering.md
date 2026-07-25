# CJK Markdown 强调语法选型记录

## 问题

CommonMark 在结束强调标记内侧是中文标点、外侧紧接中文正文时，不会把 `**法院：**成都市` 识别为粗体。聊天内容来自 LLM，不能依赖模型始终在结束标记后补空格。

## 候选方案

上游仓库均来自 [tats-u/markdown-cjk-friendly](https://github.com/tats-u/markdown-cjk-friendly)，MIT 许可证；评估时仓库约 153 stars，2026-07 仍在维护。

| 方案 | 上游版本 | 适配情况 | 结论 |
| --- | --- | --- | --- |
| `remark-cjk-friendly` | `2.3.1` | 可作为现有 `react-markdown` 的 remark 插件直接接入，保留组件映射和 GFM | 采用 |
| `micromark-extension-cjk-friendly` | `2.0.1` | 能在更底层修复解析，但需要自行接入 remark parser data，维护面更大 | 不采用 |
| `markdown-it-cjk-friendly` | `2.0.2` | 能解决同类问题，但需要把现有 React Markdown 渲染链迁移到 markdown-it | 不采用 |

## 接入方式

锁定 `remark-cjk-friendly@2.3.1`，仅使用 `remark-cjk-friendly/parseOnly`，并在现有 `remark-gfm` 后加载。改造只影响 Markdown 到 AST 的解析，不修改或持久化 LLM 原始回复，也不引入不需要的 Markdown 反向序列化代码。
