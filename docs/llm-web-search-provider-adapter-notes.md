# LLM 联网搜索适配核查笔记

日期：2026-05-22

本文件是实现笔记，方便后续继续适配 LLM 联网搜索。仓库级硬规则仍以根目录 `AGENTS.md` 为准。

## 结论

“只有 OpenAI 平台支持联网”这个说法不准确。平台能力上，OpenAI 和 Anthropic 都有 server-side web search；GLM 官方也有 Web Search Tool 相关能力。但就猫头鹰当前 APP 代码而言，当前能稳妥开放的只有 OpenAI。

当前建议：

- OpenAI：保留联网搜索开关，走 Responses API `web_search`。
- Anthropic：暂时灰化，不能作为已适配能力展示。
- GLM：暂时灰化。它不是普通 OpenAI Chat Completions function tool 的接法，需单独适配官方 Web Search Tool / 独立 API。
- MiniMax：暂时灰化。`plugin_web_search` 兼容性和启用条件不清晰，需独立验证。
- DeepSeek：暂时灰化。DeepSeek API 层未确认有等价内置 web search tool。

## Anthropic 的根本问题

Anthropic web search 是 server tool，不是普通 client function tool。

普通客户端工具流：

- assistant 产生 `tool_use`
- APP 解析成 `tool_call`
- APP 本地执行工具
- APP 回传 `tool_result`

Anthropic web search server tool 流：

- assistant stream 内产生 `server_tool_use`
- Anthropic / 网关直接执行搜索
- stream 内继续产生 `web_search_tool_result`
- APP 不应该把它当成需要本地执行的 `tool_call`

因此不能与本地 `read_file`、`search_in_directory` 等 function tool 共用同一套解析和历史结构。

## 当前 APP 代码缺口

相关文件：

- `app/src/lib/llm-providers.ts`
- `app/src/lib/llm-client.ts`
- `app/src/stores/chat-store.ts`
- `app/src/lib/ai-tool-runner.ts`
- `app/src/lib/use-chat-send.ts`

已核实的问题：

1. `buildNativeWebSearchTool()` 当前把 Anthropic 标为支持，并返回 `{ type: "web_search_20260209", name: "web_search" }`。
2. `parseAnthropicLine()` 只把 `content_block_start.content_block.type === "tool_use"` 识别为工具开始，但 `content_block_delta` 遇到 `input_json_delta` 时会统一 emit 为 `tool_call`。如果 server tool 也出现输入 delta，就可能被误认为本地工具。
3. `ChatMessage` 结构只能保存：
   - `content`
   - `tool_calls`
   - `tool_call_id`
   - `thinkingBlocks`
   它没有地方保存 `server_tool_use` 和 `web_search_tool_result`。
4. `chatMessagesToLLM()` 重建历史时只保留普通 function tool 的调用和结果，server-side block 会丢。
5. `buildAnthropicMessagesBody()` 重发历史时只会组装 text / thinking / `tool_use` / `tool_result`，不能把 `server_tool_use` / `web_search_tool_result` 原样塞回 content 数组。

这会导致 Anthropic 多轮对话历史不完整，轻则模型上下文缺失，重则 Anthropic 返回 400。

## Anthropic 完整适配范围

后续若要真正开放 Anthropic 联网搜索，至少需要：

1. 扩展类型
   - 给 `ChatMessage` 或 assistant message 增加 Anthropic 原始 content block 保存能力。
   - 至少覆盖 `server_tool_use`、`web_search_tool_result`。

2. 扩展流式解析
   - `parseAnthropicLine()` 区分 `tool_use` 和 `server_tool_use`。
   - `tool_use` 继续 emit 为本地 `tool_call`。
   - `server_tool_use` 不 emit 为本地 `tool_call`。
   - 解析并保存 `web_search_tool_result` block。

3. 扩展历史保存
   - assistant 消息落库 / store 时保留 server-side blocks。
   - UI 可以选择不展示搜索结果原始块，但历史必须保留。

4. 扩展 Anthropic 请求重组
   - `buildAnthropicMessagesBody()` 重发 Anthropic 历史时，把已保存的 `server_tool_use` 和 `web_search_tool_result` 原样放回 assistant content。
   - 不能跳过，也不能转换成 `tool_use` / `tool_result`。

5. 测试
   - 单测覆盖 Anthropic stream 中的 `server_tool_use`、`web_search_tool_result`。
   - 单测覆盖历史保存后再次 build body 的结构。
   - 真机测试 Anthropic 联网搜索流式、多轮追问、本地工具 + 联网工具共存。

## 蜂鸟网关观察

相关仓库：`E:\zhenguo\fengniao`

蜂鸟已有 web search emulation 逻辑，输出的也是 Anthropic server tool block：

- `backend/internal/service/gateway_websearch_emulation.go`
- `writeSSEServerToolUse()` 输出 `server_tool_use`
- `writeSSEToolResult()` 输出 `web_search_tool_result`

但它的拦截条件是请求体里 `tools` 恰好只有一个 web search tool。猫头鹰当前会同时传本地案件工具和联网工具，因此不会命中这条简化拦截路径。

这进一步说明：猫头鹰前端不能假设 Anthropic 联网和本地工具调用是同一类事件。

## 官方资料

- OpenAI Web Search：`https://developers.openai.com/api/docs/guides/tools-web-search`
- Anthropic Web Search Tool：`https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/web-search-tool`
- GLM 对话补全 / 工具能力：`https://docs.bigmodel.cn/api-reference/模型-api/对话补全`

## 临时执行策略

在完整适配完成前，推荐 `providerSupportsNativeWebSearch()` 只对 OpenAI 返回 true。

Anthropic 灰化理由：

- 平台支持不等于 APP 当前适配完成。
- 现状开放会让用户遇到 400 或错误工具执行，比灰化体验更差。
- 修复横跨 stream 解析、消息历史结构、Anthropic body 重组和真机测试，适合作为单独任务处理。
