# LLM 模型路由与映射说明

> 更新时间：2026-07-14
>
> 适用范围：猫头鹰桌面端与蜂鸟 `api.zhenguo.ai` 网关。本文用于说明模型名称从客户端到上游的路由、限制和改写过程。

## 核心结论

蜂鸟中有三套名称相近、职责不同的模型配置：

| 配置 | 蜂鸟 UI 位置 | 作用 |
| --- | --- | --- |
| Payload 路由规则 | 系统设置 → 网关服务 → 网关调度设置 | 根据请求模型选择目标分组 |
| 渠道模型映射 | 渠道管理 → 编辑渠道 → 模型映射 | 在发送上游前改写模型名 |
| 账号 `credentials.model_mapping` | 账号管理 → 编辑 → 模型限制 | 限制具体账号可参与哪些模型的调度；部分账号类型也可改写模型名 |

这三项不能互相替代。请求的主要处理顺序是：

```text
猫头鹰发送模型名
        ↓
Payload 路由规则选择目标分组
        ↓
在分组内筛选可用账号
        ↓
渠道模型映射改写模型名（如有）
        ↓
账号类型相关的模型规范化或映射
        ↓
发送给上游 API
```

## 1. Payload 路由规则：模型选择分组

UI 位置：

```text
系统设置 → 网关服务 → 网关调度设置 → Payload 路由规则
```

示例：

```text
claude-* → Anthropic 分组
gpt-*    → OpenAI 分组
```

该配置只决定请求进入哪个分组，不限制具体账号支持的模型，也不负责把模型名改成上游模型名。

## 2. 渠道模型映射：真正改写上游模型名

UI 位置：

```text
渠道管理 → 编辑渠道 → 模型映射
```

示例：

```text
claude-fable-5 → claude-opus-4-8
```

这表示客户端请求 `claude-fable-5`，蜂鸟在转发前将请求体中的模型改为 `claude-opus-4-8`。

目标模型必须是对应上游实际接受的模型 ID。渠道模型映射是 Anthropic OAuth 场景下可靠的模型别名转换位置。

## 3. 账号 `credentials.model_mapping`

账号级 `model_mapping` 存在于账号凭据中，既可表达白名单，也可表达模型映射。

### 白名单模式

```json
{
  "claude-opus-4-8": "claude-opus-4-8"
}
```

含义：该账号允许参与 `claude-opus-4-8` 请求的调度，模型名保持不变。未列出的模型不会调度到该账号。

### 映射模式

```json
{
  "claude-fable-5": "claude-opus-4-8"
}
```

含义取决于账号类型：

- Anthropic API Key 账号会使用目标值改写上游模型。
- Anthropic OAuth / Setup Token 账号目前主要使用映射键筛选账号，转发阶段不会使用自定义目标值改写模型；只执行蜂鸟内置的少量 Anthropic 短名称规范化。
- OpenAI OAuth 有独立的账号模型限制 UI 和对应保存、转发逻辑。

如果账号完全没有配置 `model_mapping`，普通账号默认允许所有模型参与调度，并原样使用请求模型名。

## 4. 当前 UI 差异

### OpenAI OAuth

UI 位置：

```text
账号管理 → 编辑 OpenAI OAuth 账号 → 模型限制
```

可选择“模型白名单”或“模型映射”。

### Anthropic OAuth / Setup Token

当前账号编辑页没有模型白名单或模型映射 UI。这是蜂鸟前端现状，不代表后端完全没有账号级模型检查逻辑。

更重要的是，当前 Anthropic OAuth 转发链路不会使用自定义账号映射的目标值改写请求模型。因此，如果需要给 Anthropic OAuth 设置对外模型别名，应使用渠道模型映射。

### Anthropic API Key

账号编辑页应显示通用的“模型限制”区域，可配置白名单或映射。Anthropic API Key 转发链路会应用账号级模型映射。

## 5. `claude-fable-5` 的实际行为

猫头鹰选择 Fable 5 时会发送：

```json
{
  "model": "claude-fable-5"
}
```

在以下条件下：

1. Payload 路由规则将 `claude-*` 路由到 Anthropic 分组；
2. 渠道没有配置 `claude-fable-5` 的模型映射；
3. 最终选择 Anthropic OAuth 账号；

蜂鸟会把 `claude-fable-5` 原样发送给 Anthropic 上游：

```text
猫头鹰：claude-fable-5
        ↓
蜂鸟：不自动改写该名称
        ↓
Anthropic 上游：claude-fable-5
```

蜂鸟内置的 Anthropic 模型规范化表不包含 `claude-fable-5`，因此它不会自动变成 Opus 或其他模型。如果上游不支持这个精确 ID，请求会返回上游模型不存在或不支持的错误。

如果 `claude-fable-5` 是猫头鹰对外展示的别名，应在对应 Anthropic 渠道中配置：

```text
claude-fable-5 → 上游真实模型 ID
```

## 6. 排查清单

当模型请求没有按预期转发时，按以下顺序检查：

1. 猫头鹰实际发送的 `model` 值。
2. 系统设置中的 Payload 路由规则是否将该模型分配到正确分组。
3. 目标分组关联的渠道是否配置了模型映射。
4. 候选账号是否存在 `credentials.model_mapping` 限制。
5. 当前账号类型是 API Key、OAuth、Setup Token、Bedrock 还是 Antigravity。
6. 最终发送给上游的模型 ID 是否为上游真实支持的名称。
7. 计费价格和渠道支持模型配置是否包含最终上游模型。

## 7. 代码定位

猫头鹰模型清单：

```text
app/src/lib/zhenguo-models.ts
```

蜂鸟相关实现：

```text
frontend/src/views/admin/SettingsView.vue
frontend/src/views/admin/ChannelsView.vue
frontend/src/components/account/EditAccountModal.vue
frontend/src/composables/useModelWhitelist.ts
backend/internal/service/account.go
backend/internal/service/channel_service.go
backend/internal/service/gateway_service.go
backend/internal/handler/gateway_handler.go
backend/internal/pkg/claude/constants.go
```
