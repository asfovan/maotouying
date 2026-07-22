# PHASE 6：工作流中心、合同审查与签名 VIP 租约

> 本文是 PHASE 6 的实施说明和发布检查表，不替代仓库根目录 `AGENTS.md`。

## 1. 实施范围

- 蜂鸟为猫头鹰桌面端签发最长 24 小时的 EdDSA 工作流授权租约。
- 猫头鹰 Rust 层完成签名、`kid`、签发方、受众、产品、用户和时间声明校验；前端只消费验签结果。
- `account.json` 仅保存脱敏用户展示字段，不保存 `subscription` 或任何可作为工作流授权依据的字段。
- 工作流目录按“内置四项 → Tauri Store 缓存 → 后台远端更新”加载；目录失败不清空页面。
- 工作流中心改为技能中心同类单页画布；合同审查收口配置、三阶段进度、取消、失败重试、历史删除确认、结果保存和 DOCX 导出。
- 不新增数据库迁移，不修改合同审查历史文件格式。

## 2. 开源方案对比与选型

### Go JWT

| 候选 | 许可证 | 社区/维护 | 结论 |
| --- | --- | --- | --- |
| `golang-jwt/jwt/v5` | MIT | 约 9.1k stars；蜂鸟已使用 | 采用；直接扩展现有依赖签发 EdDSA JWT |

### Rust JWT / EdDSA

| 候选 | 许可证 | 兼容性 | 结论 |
| --- | --- | --- | --- |
| `Keats/jsonwebtoken` `9.3.1` | MIT | 支持 EdDSA、`kid`、issuer/audience/time validation，与 serde/Tauri 兼容 | 采用；桌面仅增加严格校验和 Tauri command 薄封装 |
| `jedisct1/rust-jwt-simple` | MIT | Ed25519 API 简洁，但会在项目中形成第二套 JWT 模型 | 未采用 |
| `lawliet89/biscuit` | MIT | JWT/JWE 能力完整，但本需求不需要更重的抽象 | 未采用 |

改造原则：复用成熟 JWT 实现，不自行实现签名算法、JWT 编解码或密码学原语。

## 3. 租约声明

JWT Header：

```json
{
  "alg": "EdDSA",
  "typ": "JWT",
  "kid": "mty-workflow-2026-01"
}
```

Claims：

| 字段 | 含义 |
| --- | --- |
| `user_id` / `sub` | 当前用户 ID；`sub` 固定为 `user:<id>` |
| `product` | 固定为 `lawyer` |
| `is_vip` | 服务端聚合后的会员状态，仅用于展示 |
| `vip_expires_at` | 本产品会员最远到期时间 |
| `enabled_workflows` | 当前启用的工作流 |
| `allowed_workflows` | 租约有效期内允许新启动的工作流 |
| `free_workflows` | 租约过期后仍可离线启动的真正免费工作流 |
| `iss` / `aud` | `https://api.zhenguo.ai` / `maotouying-desktop` |
| `iat` / `nbf` / `exp` | 签发、生效和截止时间 |

授权只信任验签后的 `enabled_workflows`、`allowed_workflows` 和 `free_workflows`。本地 `user.subscription`、公开 `vip_enabled`、目录中的 `vip_only/is_free` 均不参与最终放行。

租约截止时间：

```text
VIP：min(iat + 24h, vip_expires_at)
非 VIP：iat + 24h
```

服务端统一应用以下顺序：停用工作流先剔除；`is_free || !vip_only` 认定为真正免费；`vip_enabled=false` 只在有效租约的 `allowed_workflows` 中临时放行全部启用项，不写入 `free_workflows`。

## 4. 桌面校验与存储边界

Rust command `verify_workflow_entitlement` 执行：

- token 格式和长度限制；
- `alg=EdDSA` 和已知 `kid`；
- Ed25519 签名；
- issuer、audience、product、`user_id/sub`；
- `nbf`、`iat`、`exp`，允许 60 秒时钟偏差；
- 最长 24 小时租约时长；
- 工作流 key 归一化。

验签成功后才写入系统钥匙串键 `auth.workflow_entitlement`。过期令牌会再次执行完整签名和声明校验，只返回 `status=expired`，供前端继续判断签名确认过的 `free_workflows`。

`account.json` 会在读取和写入时删除 `subscription`，只保留用户 ID、邮箱、用户名、展示名和律师标记。Access/Refresh Token 与租约使用系统钥匙串；不支持系统钥匙串的平台不以普通文件降级保存租约。

## 5. 刷新与多窗口模型

- 启动：先读钥匙串并验签，完成本地渲染；主窗口随后后台调用一次 `/auth/me` 校准。
- 有效租约：在到期前 15 分钟刷新；成功后按新租约重新调度。
- 失败重试：1、5、15、60 分钟退避，不修改原 `exp`。
- 聚焦：仅 `expiring`、`expired`、`missing` 或 `invalid` 状态触发刷新。
- 页面：打开工作流中心、点击卡片和有效租约下执行工作流不做授权请求。
- 过期：VIP 工作流禁止新启动并提示“会员状态需要联网验证”；真正免费工作流继续使用；已运行任务不被中断。
- 会话续期：Access Token 刷新响应同时提交新 token、最新用户和新租约；缺失或坏租约不会延长旧租约，也不会因一次坏响应删除仍有效的已验签租约。
- 多窗口：主窗口负责远端刷新并发送 `shared:auth-changed`；助手窗口只重读共享钥匙串，401 时通过 `shared:auth-refresh-request` 请求主窗口处理，避免 Refresh Token 轮转竞争。

登录、注册、购买会员、订阅兑换成功和会员页手动刷新均立即更新租约。

## 6. 工作流目录与界面

- 内置：合同审查、证据册、时间线、文档脱敏四项立即显示。
- 缓存：`workflow-catalog.json` 保存最后一次成功目录和更新时间。
- 远端：后台读取 `/workflows/config`；失败时保留当前目录并展示非阻塞提示。
- 授权状态：卡片显示免费、VIP、已授权、停用、待验证或需联网验证；状态来自租约，不来自可编辑缓存。
- 工作流中心：移除重复左侧导航，使用单页画布、紧凑工具栏和卡片网格。
- 合同审查：保留历史侧栏；新增 Checkbox 重点关注、三阶段进度、取消、删除确认、失败直接重试和统一结果操作条。

UI 清单中的新增消费者和 AlertDialog 只标记为“已迁移”，PHASE 6 Windows 真机验收前不得改为“已真机验证”。

## 7. 密钥与轮换

生产私钥必须独立生成，不得复用 JWT secret 或 Tauri updater minisign 密钥：

```text
/etc/zhenguoapi/workflow-entitlement-ed25519.pem
owner: root
group: zhenguoapi
mode: 0640
```

桌面 `workflow-entitlement-public-keys.json` 保存 `jsonwebtoken` 所需的 32 字节 Ed25519 原始公钥（Base64），同时预置当前和上一把公钥。

固定轮换顺序：

1. 在桌面新版本中预置新公钥并发布；
2. 等待足够客户端升级后，蜂鸟切换 `current_kid` 和签发私钥；
3. 后续桌面版本移除旧公钥。

当前仓库内置的是 PHASE 6 首次生产部署生成的当前及上一把公钥；当前私钥仅安装在蜂鸟生产服务器，未进入仓库。Rust 单测继续使用独立的公开测试向量和测试专用公钥表，不再与生产内置公钥共用信任链。

## 8. 发布顺序与验收

发布顺序：

1. 生成独立生产 Ed25519 密钥并按权限安装；
2. 部署向后兼容的蜂鸟后端；
3. 验证登录、注册、OAuth、`/auth/me`、`/auth/refresh` 的 `user` 和 `workflow_entitlement`；
4. 用目标用户验证 VIP/非 VIP、免费优先、总开关、停用和 VIP 到期封顶；
5. 替换桌面测试占位公钥后构建猫头鹰；
6. Windows 真机验证断网、慢网、租约临近到期、超过 24 小时未验证、购买/兑换刷新和主/助手窗口同步。

本阶段代码完成不代表生产部署、提交、推送或桌面发版授权；这些操作仍需用户单独明确指令。
