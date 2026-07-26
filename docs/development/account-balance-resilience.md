# 账户余额刷新第三方选型记录

记录日期：2026-07-25。

本次需求需要在现有 Zustand 账户状态与 Tauri Store 缓存之上增加瞬时错误重试、退避和并发合并。对比数据取自对应 GitHub 仓库在记录日期的公开信息。

| 候选 | GitHub 规模 | 许可证/活跃度 | 与现有架构的匹配 |
| --- | ---: | --- | --- |
| [p-retry](https://github.com/sindresorhus/p-retry) `8.0.0` | 约 1.0k stars | MIT；2026-03 仍有提交 | 只提供 Promise 重试与指数退避，可保留 Zustand 与 Tauri Store 的既有状态同步，改动面最小 |
| [TanStack Query](https://github.com/TanStack/query) | 约 50.0k stars | MIT；2026-07 持续维护 | 缓存、失效和请求状态完整，但会与现有 Zustand 账户状态及 Tauri Store 持久化形成两套数据源 |
| [SWR](https://github.com/vercel/swr) | 约 32.4k stars | MIT；2026-07 持续维护 | stale-while-revalidate 语义匹配，但核心形态是 React Hook，不适合直接覆盖非组件任务入口和桌面命令 |
| [Redux Toolkit / RTK Query](https://github.com/reduxjs/redux-toolkit) | 约 11.2k stars | MIT；2026-07 持续维护 | 请求生命周期能力完整，但需要额外引入 Redux，与仓库既有 Zustand 约定重复 |

最终采用 `p-retry@8.0.0` 薄封装，账户缓存、刷新状态、generation 防串号和并发合并仍由本地代码负责。

本地封装位于 `app/src/lib/account-profile-refresh.ts`，相对上游仅配置以下策略，没有复制或修改上游源码：

- 总计三次请求（`retries: 2`）。
- 750ms 起始、2 倍指数退避、最大 3 秒，并开启随机抖动。
- 只重试网络/超时、HTTP 429 和 5xx；401 与其他非瞬时 4xx 立即失败。
