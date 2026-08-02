# 北大法宝 MCP 集成说明

## 范围

当前实现覆盖独立设置页、按猫头鹰账号隔离的 Authorization 持久化、8 个北大法宝 MCP 服务的链路检测，以及固定 8 个工具的 `tools/call` 执行。检测优先按照官方 CLI 的实现直接发送无会话 `tools/list`；若服务要求标准 MCP 会话，则回退执行 `initialize` 与 `tools/list`。工具调用同样优先使用官方无会话 JSON-RPC，并在服务要求标准 MCP 会话时回退到 `rmcp` Streamable HTTP 客户端。

北大法宝官方入口：

- 文档：<https://mcp.pkulaw.com/docs?doc=3836b0ee-676a-43bb-b2a0-89826017910a>
- 控制台：<https://mcp.pkulaw.com/console>
- 官方 CLI：`@pkulaw/mcp-cli@0.2.3`（MIT），服务清单取自 `dist/config/servers.json`

## 开源候选对比

调研时间：2026-08-01。社区数据为调研时 GitHub 快照。

| 候选 | 固定版本 | 许可证 | 维护与社区 | 兼容性与结论 |
| --- | --- | --- | --- | --- |
| `modelcontextprotocol/rust-sdk` / `rmcp` | `2.2.0` | Apache-2.0（上游处于 MIT → Apache-2.0 迁移） | 官方 SDK，约 3.7k stars，近期持续维护 | 采用。可在 Tauri Rust 侧直接使用 Streamable HTTP，避开 WebView CORS，并复用 Rust 生命周期与取消机制。 |
| `modelcontextprotocol/typescript-sdk` | `@modelcontextprotocol/sdk@1.30.0` | MIT（上游处于 MIT → Apache-2.0 迁移） | 官方 SDK，约 13k stars，近期持续维护 | 未采用。浏览器/WebView 传输受 CORS 与浏览器网络安全模型约束，需要额外代理层。 |
| `GopherSecurity/gopher-mcp` | 2026-08-01 主线 | Apache-2.0 | 约 134 stars，近期持续维护 | 未采用。核心为 C++，Rust 绑定会引入 FFI、原生构建链和额外 Windows 打包复杂度。 |

## 上游版本与本地改造

- 锁定 `rmcp = 2.2.0`，只启用 `client` 与 `transport-streamable-http-client-reqwest`。
- 使用官方 Streamable HTTP 客户端；显式禁用 SSE 自动重连与过期会话自动重建。
- 优先使用 `@pkulaw/mcp-cli@0.2.3` 同款的无会话 `tools/list`；只有响应表明服务要求标准会话时，才回退执行 `initialize` 与 `tools/list`。
- SDK 默认禁用 HTTP 重定向，避免 Authorization 被转发到重定向目标。
- 每个服务总超时 20 秒，并发度为 3，不自动重试。
- 单次工具调用总超时 60 秒，支持前端取消，并限制参数与响应体大小。
- 前端不能传入 URL；Rust 端只使用编译期固定的 8 项服务白名单。
- 优先调用官方 CLI 清单中的 `/mcp` 端点；在 404/405、协议不兼容、网关错误或未知不可用时，再尝试一次去掉 `/mcp` 的基础路径，以兼容官方接入指南中不带后缀的平台配置。
- Rust 端只返回归类后的错误状态与安全提示，不返回或记录 Token、Authorization、原始上游响应正文。

## 产品入口

- 主工作区左侧提供“法律检索”：法律法规默认调用 `get_law_list`，司法案例调用 `get_case_list`，法条精确查询调用 `get_law_item_content`。
- 聊天输入框支持 `/anhao`、`/fatiao`、`/anli`、`/fagui`；当前配置模型先将自然语言和显式 `@文件` 整理为目标 MCP 参数，再调用北大法宝并以结果卡片展示。
- Markdown 文件右键菜单和编辑器“北大法宝”菜单支持“法条校验”和“生成法条链接”。预览页可先选中局部文字，通过选区浮动按钮或菜单只处理选区；未选中时处理全文。法条校验由内置 LLM 提取引用，再逐条调用 `get_law_item_content` 获取权威原文；两项操作均通过文件指纹校验后直接更新原 Markdown，不新建文件，也不写入版本历史。
- 法条校验和生成法条链接统一注册为后台任务，页面切换不会中断，仍可从左侧后台任务入口查看进度或取消。聊天命令和法条校验涉及的模型调用全部通过 `streamChat`，继续受统一登录、会员和模型配置边界约束；直接法律检索与生成法条链接不额外调用模型。

## 凭据与认证生命周期

凭据键：

```text
user.{userId}.mcp.pkulaw.access_token
```

- 正式版使用系统凭据管理器，开发版使用隔离的开发凭据 Store。
- 统一保存完整 Authorization 值 `Bearer <Token>`；裸 Token 会补齐前缀，已有 `Bearer` 前缀会规范为单个空格且不会被删除；清空输入即删除凭据。
- 切换账号、退出登录、关闭设置页或修改 Token 时取消正在执行的检测，并丢弃页面内存中的检测结果。
- 开发凭据迁移标记升级到 `migration.keychain.v3`，将当前账号的北大法宝 Token 纳入显式迁移。

## 固定服务清单

服务 ID、展示名称、路径和文档 URL 以 `@pkulaw/mcp-cli@0.2.3` 的 `dist/config/servers.json` 为上游基准；本地只把路径拼接到 `https://apim-gateway.pkulaw.com`，不接受运行时自定义主机。
