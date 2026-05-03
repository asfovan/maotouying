# LLM AI SDK 引入评估

日期：2026-05-03
结论建议：暂不在 Phase 3 引入；建议作为 Phase 4 单独 PoC 评估局部引入。

## 1. 现状成本

当前主链路由两层手写实现组成：

- `app/src/lib/llm-providers.ts`：818 行，负责 OpenAI Responses 与 Anthropic Messages 的 body 构造、SSE 解析、非流式 JSON 解析、thinking/reasoning 映射、tool call 映射。
- `app/src/lib/llm-client.ts`：387 行，负责 Tauri 转发、SSE 行缓冲、单体 JSON fallback、tool call delta 聚合、thinking block 聚合和取消。

近 6 个月 git log：

- `llm-providers.ts`：4 次相关提交：`feat: unify LLM integration`、`fix: support DeepSeek thinking content`、`fix: show GPT thinking state in chat panel` 等。
- `llm-client.ts`：5 次相关提交：除统一集成外，还包含 chat panel 进度/预算、脱敏 pipeline、thinking content 等修复。

高维护点主要集中在：

- Anthropic body 构造：system/tool_result/tool_use/thinking/redacted_thinking 的顺序要求。
- Anthropic stream 解析：`content_block_start`、`content_block_delta`、`message_delta`、`redacted_thinking` 分支。
- OpenAI Responses body 构造：`input`、`function_call_output`、`tools`、`reasoning` 字段。
- OpenAI Responses stream 解析：`response.output_item.added`、`response.function_call_arguments.delta`、`response.reasoning_*`、`response.completed` 等。
- `llm-client.ts` 的 SSE 与单体 JSON 双形态 fallback，目前必须同时维护 provider parser 与聚合状态机。

## 2. AI SDK 收益

官方 AI SDK Core 的 `streamText()` 提供统一 text stream、reasoning part、tool-call、tool-call-delta、tool-result、response metadata 等事件结构。官方 Tool Calling 文档也提供 `tool()`、JSON schema/Zod input schema、multi-step `stopWhen` 等能力。

可预期收益：

- 统一 provider 事件契约后，`llm-providers.ts` 里约 300-450 行 stream parser 与部分 tool-call 聚合代码有机会删除。
- tool input lifecycle hooks 覆盖 `onInputStart` / `onInputDelta` / `onInputAvailable`，能替代当前部分 `onToolCallDelta` 手写逻辑。
- reasoning 作为 stream part 暴露，和 Phase 2 的 thinking block UI 可以建立更稳定映射。
- AI SDK UI 文档里的 message `parts` 与 Phase 2 message parts 概念相近，未来若接 `@ai-sdk/react`，迁移阻力低于 Phase 1 之前。

但这些收益主要来自“替换主链路”。仅安装 SDK 而继续手写 Tauri 转发和内部事件契约，收益有限。

## 3. 风险

包体积：

- npm 页面显示 `ai` 包 unpacked size 约 2.89 MB。
- `@ai-sdk/openai` 约 1.5 MB。
- `@ai-sdk/anthropic` 约 938 KB 到 2.7 MB（npm 与第三方索引口径不同）。
- 若再接 OpenAI-compatible provider，第三方索引显示 `@ai-sdk/openai-compatible` 约 0.6 MB。

Tauri/Windows 兼容：

- AI SDK README 标注 Node.js 18+，但榛果前端运行在 Tauri WebView，不是 Node runtime。
- 前端直接 `fetch` 会绕开当前 Rust 转发层的 URL 白名单、取消隔离和统一 headers 处理。
- 若保留 Rust 转发层，需要把 SDK 的 provider transport 改造成调用 Tauri command；这不是零成本替换。

统一中转兼容：

- 官方 Anthropic provider 支持 `createAnthropic({ baseURL })`。
- OpenAI provider也有自定义 provider instance/baseURL 路径。
- 但每个 provider 都必须显式设为 `https://api.zhenguo.ai`，否则会破坏 Phase 2 D1-A 的安全与产品承诺。

thinking/refId 协作：

- Phase 2 修复了 Anthropic 历史 `thinking/redacted_thinking` 保留；SDK 是否完整保留 provider-specific redacted reasoning，需要 PoC 验证。
- Phase 3 refId/read_by_ref 是榛果内部工具结果预算机制，SDK 不会感知。即使引入 SDK，也必须保留 `chat-store.ts` 的预算与 refId 逻辑。

版本稳定性：

- npm 版本历史显示 AI SDK 近期发布非常频繁，`ai` 包已到 5.x 且存在 v6 beta 文档；provider 包也有 beta/canary/alpha。
- 高频发布是活跃信号，但对桌面应用主链路来说也意味着升级窗口需要锁版本和回归测试。

## 4. 三种方案对比

方案 A：不引入

- 保持现有手写 provider。
- Phase 3 已修复长会话 refId、thinking 历史、tool registry、permission、patch record，短期主链路风险可控。
- 重新评估触发条件：新增第 3 个真实 provider、OpenAI/Anthropic stream 协议再次发生大改、或 provider parser 相关 bug 在 2 个版本内连续出现。

方案 B：仅前端引入

- 用 `streamText()` 替换 `llm-providers.ts` / `llm-client.ts` 的一部分。
- Rust 转发层保留，需验证 SDK 是否能自定义 transport 到 Tauri command；如果不能，收益会被适配层抵消。
- 适合作为 Phase 4 PoC：仅接一个 provider、一个工具、一个 thinking 用例和一个 cancellation 用例。

方案 C：前端 + Rust 同步重构

- 前端直接调用 provider/baseURL，取消 Tauri LLM 转发。
- 代码最少，但失去 Rust 侧 URL 白名单、统一中转兜底和取消隔离。
- 不推荐。

## 5. 决策建议

建议选择方案 A 作为 Phase 3 结论：本期不引入 AI SDK。

理由：

- Phase 3 的目标是稳定性收尾，不适合同时替换 LLM 主链路。
- 当前最大收益必须通过替换 parser 获得，而替换 parser 又会碰到 Tauri transport、安全白名单、thinking 历史保留、tool loop 控制等多个高风险点。
- AI SDK 是成熟方案，但更适合 Phase 4 以 PoC 形式单独验证。

建议 Phase 4 PoC 验收条件：

- 仍经 `api.zhenguo.ai` 中转。
- 不绕开 Rust 侧白名单，或明确用等价安全边界替换。
- `read_file` 工具调用、reasoning/thinking 展示、手动取消、refId 占位恢复全部通过。
- PoC 删除代码行数至少超过新增适配层代码行数 2 倍，否则不合并。

参考来源：

- AI SDK `streamText()`：https://ai-sdk.dev/docs/reference/ai-sdk-core/stream-text
- AI SDK Tool Calling：https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling
- Anthropic provider baseURL：https://ai-sdk.dev/docs/guides/providers/anthropic
- npm `ai` 包：https://www.npmjs.com/package/ai
- npm `@ai-sdk/openai`：https://www.npmjs.com/package/%40ai-sdk/openai
- npm `@ai-sdk/anthropic`：https://www.npmjs.com/package/%40ai-sdk/anthropic
