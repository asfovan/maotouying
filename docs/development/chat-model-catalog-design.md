# ChatPanel 动态模型目录设计

> 状态：已评审并完成首版实现，待代码 Review 与发布。
>
> 本文是实现方案说明，不是仓库级规则；如与 `AGENTS.md` 冲突，以 `AGENTS.md` 为准。
>
> 涉及两个仓库：猫头鹰 `/mnt/e/zhenguo/maotouying`、蜂鸟 `/home/asfos/repo/fengniao`。文中行号基于 2026-08-17 的 `main`。

## 1. 背景与目标

猫头鹰当前在 `app/src/lib/zhenguo-models.ts` 中静态定义 Provider 和模型。OpenAI、Anthropic 每次增加、删除、改名或调整默认模型，都需要修改猫头鹰并重新发版。

本次目标：

- 蜂鸟后台控制猫头鹰 ChatPanel 可见的 OpenAI、Anthropic Provider 及其模型；
- 管理员在现有 `/admin/channels/model-catalog` 页面完成配置；
- 猫头鹰启动后从蜂鸟读取配置，ChatPanel 的视觉、键盘操作、推理档位和联网开关保持不变；
- 后续增删模型、调整顺序、调整默认模型、调整单模型上下文上限，均不再要求发布猫头鹰新版本；
- 网络不可用时，继续使用最近一次成功缓存或客户端内置目录。

明确不在本期范围：

- 不支持通过后台新增猫头鹰尚未实现传输协议的 Provider。OpenAI 仍用 Responses API，Anthropic 仍用 Messages API；
- 不动 GLM、KIMI、MiniMax、DeepSeek 等用户自带 Key 的 Provider；
- 不改变通用 `/v1/models`、上游路由和计费行为。

## 2. 为什么 OpenAI 需要白名单、Anthropic 不需要

这一节修正了早期草案「两者都有白名单，只是历史实现不对称」的结论。该结论不成立。

### 2.1 `claude.DefaultModels` 不是白名单

`backend/internal/pkg/claude/constants.go:118` 的 `DefaultModels` 只是两处的数据源：`/v1/models` 的兜底展示列表（`internal/handler/gateway_handler.go:1181`）和后台账号测试模型下拉（`internal/handler/admin/account_handler.go:1942/1950/1959`）。它不参与任何请求校验。

最直接的证据：猫头鹰今天在用的 `claude-opus-4-8` 和 `claude-fable-5`，在整个蜂鸟 Go 代码库中**一次都没有出现**，但请求正常跑通。

Anthropic 路径唯一的模型改写是 `claude.NormalizeModelID`（`pkg/claude/constants.go:184`），只有 3 条短名到带日期名的映射，miss 即原样返回。

### 2.2 真正的 OpenAI 白名单也不在 `pkg/openai/constants.go`

`pkg/openai/constants.go` 的 `DefaultModels` 同样只是展示兜底。真正的映射表是：

- `codexModelMap`（`internal/service/openai_codex_transform.go:9-44`），36 条，把各种 `gpt-5.2/5.3/5.4/5.5/5.6` 变体和 effort 后缀收敛到约 8 个规范 Codex slug；
- `model_catalog_config_v1` 的 `models[].upstream_model` / `models[].aliases` / `routing_rules`。

两者由 `getNormalizedCodexModel`（`openai_codex_transform.go:753`）和 `normalizeCodexModel`（`:392-456`）串联消费。

### 2.3 成因是结构性的，不是历史遗留

| | Anthropic | OpenAI |
| --- | --- | --- |
| 上游契约 | 真实 Anthropic Messages 端点，接受任意 model ID，未知 ID 由上游报错 | OAuth 账号转发到 ChatGPT Codex 内部端点 `https://chatgpt.com/backend-api/codex/responses`（`internal/service/openai_gateway_service.go:39` 的 `chatgptCodexURL`），只接受封闭的 Codex slug 集合，其余直接 400 |
| 模型串语义 | 纯 model ID，唯一歧义是短名 / 带日期名 | 客户端把推理档位和厂商前缀编进串里（`gpt-5.6-terra-max`、`openai/gpt-5.5`），本质是「模型 × effort × 前缀」元组，必须靠 `splitOpenAICompatReasoningModel`（`internal/service/openai_compat_model.go:52`）+ aliases 拆解 |
| 计费安全 | 名字自带价格档，`billing_service.go:291` 注释：「Claude 未知型号统一回退到 Sonnet，避免计费中断」 | 名字不自带（`gpt-5.4` 与 `gpt-5.4-mini` 差约 10 倍），`billing_service.go:297` 注释：「OpenAI 仅匹配已知 GPT-5/Codex 族，避免未知 OpenAI 型号误计价」 |

分界点在 `normalizeOpenAIModelForUpstream`（`openai_codex_transform.go:723-728`）：OAuth 账号走 `normalizeCodexModel` 强制收敛，API-key / passthrough 账号原样透传。所以「白名单」约束的是 OAuth 账号这条链路，不是 OpenAI 协议本身。

### 2.4 关键后果：两条路径都不拒绝未知模型，但失败方式不同

- **OpenAI**：未知 ID 被**静默改写**成平台默认模型 `gpt-5.6-terra`（`openai_codex_transform.go:414` 和 `:456`）。用户选了 A，实际跑 B，按 B 计费，全程无报错。
- **Anthropic**：未知 ID 透传给上游，由上游返回错误，用户能看见。

这条后果直接决定了第 3 章的存储方案。

### 2.5 新模型的计费前置条件

计费解析链是 **动态价格表 → 静态兜底**：`BillingService.GetModelPricing`（`billing_service.go:324`）先查 `PricingService`，命中即返回；只有查不到才走 `getFallbackPricing`（`:258`）的子串匹配。

动态价格表来自 `pricing.remote_url`，当前指向
`https://raw.githubusercontent.com/Wei-Shaw/model-price-repo/main/model_prices_and_context_window.json`。
截至 2026-08-17 已核对，`gpt-5.6-luna` / `gpt-5.6-terra` / `gpt-5.6-sol` / `claude-opus-4-8` / `claude-fable-5` / `claude-opus-5` / `claude-sonnet-5` 在该表中**全部存在**，因此都按真实价格计费，不触发兜底。

所以往目录里加模型时，真正的前置条件是一条：**先确认该模型 ID 在动态价格表里存在**。不存在时才会落到兜底子串匹配，那条路径对 Claude 是「未知型号统一回退 Sonnet」（`:291`），对 OpenAI 是「不在已知 GPT-5/Codex 族就不计价」（`:297`），两者都不是正确价格。

同类风险还有静态兜底的 `fallback_pricing_model`：内置目录里 `gpt-5.6-terra` 和 `gpt-5.6-luna` 都指向 `gpt-5.6-sol`，而三者真实价差很大（luna $0.2/$1.2、terra $2/$12、sol $5/$30，单位美元每 1M token）。动态价格表可用时不会走到，一旦拉取失败，luna 会按 sol 超收约 25 倍。生产目录已于 2026-08-17 改为每个模型各自填 PAYG 价，不再互相引用；内置默认目录仍是旧写法，后续排期校正。

### 2.6 长上下文倍率不受渠道定价覆盖

`ModelFallbackPricing` 里有三个容易被忽略的字段：`long_context_input_threshold`、`long_context_input_multiplier`、`long_context_output_multiplier`。

语义是：单次请求的「输入 token + 缓存读取 token」超过阈值时，**整次请求**的输入价乘输入倍率、输出价乘输出倍率（`shouldApplySessionLongContextPricing`，`billing_service.go:640-649`）。注意不是超出部分加价，是全部重算。它对应 GPT-5.4 / 5.5 那一代「上下文超过 272K 进更贵档位」的真实定价，代码里的常量就叫 `openAIGPT54LongContextInputThreshold`。

**关键陷阱：PAYG 渠道价只覆盖单价，不覆盖倍率。** `ModelPricingResolver.applyTokenOverrides`（`model_pricing_resolver.go`）只改输入、输出、缓存写入、缓存读取、图片输出五个单价，`LongContext*` 三个字段原样保留自 basePricing，也就是动态价格表。

后果：如果上游价格表将来给某个模型补上了长上下文字段，你在渠道里配的 PAYG 价会被自动乘上那个倍数，**而渠道页面上完全看不到这个乘数**。一次超长请求可能突然按 2 倍计费，排查时很难定位来源。

截至 2026-08-17 已核对，动态价格表中 `gpt-5.6-*` 与 `claude-*` 全部没有这三个字段，所以当前不生效。另外注意自动补默认值的 `applyModelSpecificPricingPolicy`（`billing_service.go:617`）只在 `normalizeCodexModel(model)` 等于 `gpt-5.4` 或 `gpt-5.5` 时才塞入 272000 / 2× / 1.5×，`gpt-5.6-*` 不命中，因此目录里把这三个字段填 0 是安全的，等同关闭。

调整 PAYG 价时如果发现实际扣费与单价对不上，先查这三个字段，再查渠道区间定价。

## 3. 核心设计决策

### 3.1 复用 `model_catalog_config_v1`，不建独立清单

**决策**：不新增 `maotouying_model_catalog_v1` 设置键。在现有 `model_catalog_config_v1` 的每个 `ManagedModel` 上增加「猫头鹰可见」开关，并把 Anthropic 平台补进这份配置。

**理由**：见 §2.4。若建独立清单，运营在猫头鹰清单里加了新 OpenAI 模型却忘了同步 `model_catalog_config_v1`，用户选中后会静默跑 `gpt-5.6-terra` 并按其计费，且没有任何报错。单一清单让「桌面端能选」与「上游认得、算得出钱」在结构上不可能脱节。

**被否方案**：
- 独立设置键 + 保存时交叉校验。校验能挡住 OpenAI，但运营要在两处填数据，长期必然漂移；
- 新建 `desktop_model_catalog` ent 表（仿 `workflow_configs`）。行级编辑更干净，但需要新表、迁移、整套 admin CRUD，且 OpenAI 一致性校验仍要单独写。

**安全性核查**：catalog 的所有现有消费点都硬编码 `"openai"`：

```
billing_service.go:259          ResolveCatalogFallbackPricing("openai", model)
billing_service.go:754          CatalogModels("openai", false)
gateway_handler.go:257          service.CatalogModels("openai", true)
gateway_handler.go:1186         service.CatalogModels("openai", publicOnly)
admin/account_handler.go:1981   service.CatalogModels("openai", publicOnly)
pricing_service.go:769/776      ResolveCatalogPricingLookupModel / FallbackPricing("openai", ...)
pricing_service.go:860          CatalogPlatformTestModel("openai", ...)
account_usage_service.go:601    CatalogPlatformTestModel("openai", ...)
openai_codex_transform.go:395/414/456  CatalogPlatformDefaultUpstreamModel("openai", ...)
```

因此往配置里加 `anthropic` 平台对 `/v1/models`、上游路由和计费**零影响**——在新的桌面端接口读它之前，它是纯惰性数据。

`normalizeAndValidateModelCatalog`（`model_catalog_service.go:300-324`）没有 platform 白名单，`anthropic` 可直接存入。`UpstreamModel` 为空时默认等于 `ModelID`（`:242`），正是 Anthropic 需要的透传语义。

### 3.2 客户端接口公开，不要求登录

**决策**：`GET /api/v1/desktop/model-catalog` 公开，不带鉴权，只加 IP 限流。

**理由**：
- 直接先例是工作流目录 `GET /api/v1/workflows/config`（`routes/auth.go:187-190`），公开无鉴权，客户端 `app/src/lib/api/workflows.ts:29` 显式 `skipAuth: true`；
- 目录是运营配置，对所有用户完全相同，不含任何账号、密钥、余额或用量数据；
- 公开后客户端缓存不必按用户分键，也不必等登录和托管 Key 同步完成才能拉取，从根上消除了 §10.1 的加载顺序问题；
- `AGENTS.md` 第 75 行要求按用户 ID 隔离的是「模型配置」（用户自己的选择与凭据），不是「模型目录」（运营下发的清单）。用户选择仍按 `llmConfig.user.<id>.v1` 隔离，不受影响；
- 模型能不能用，仍由登录门禁和 `@/lib/llm-access` 的 `assertLlmAccess()` 把关，目录公开不放宽任何能力。

挂载位置：`backend/internal/server/routes/desktop_update.go` 的 `/desktop` 组，该组已有 `IPRateLimit(30, time.Minute)` 限流器，与 `/desktop/update-manifest` 同级。

### 3.3 远端可控与不可控的边界

蜂鸟本期控制：

- OpenAI、Anthropic 是否在 ChatPanel 出现；
- Provider 显示名称和排序；
- 每个 Provider 的模型 ID、显示名称、启停、排序；
- 每个 Provider 的默认模型；
- 单个模型的上下文上限与输出上限（可选，留空继承客户端内置）。

以下继续由猫头鹰内置，**不允许**通过远端目录改变：

| Provider | 传输协议 | baseUrl | 推理控件 | 联网方式 |
| --- | --- | --- | --- | --- |
| OpenAI | `openai-responses` | `https://api.zhenguo.ai` | effort | native |
| Anthropic | `anthropic-messages` | `https://api.zhenguo.ai` | effort | unsupported |

原因：

- **`baseUrl` / `transport` 是安全边界**。Rust 侧 `ALLOWED_LLM_URL_PREFIXES`（`app/src-tauri/src/commands/llm.rs:233-239`）在传输层强制校验，`app/src/lib/__tests__/contract-snapshots.test.ts:55` 断言 `PROVIDERS[].baseUrl` 必须落在 `contract-snapshots.json` 的 `llmAllowedPrefixes` 内。远端可改 baseUrl 等于让服务端配置绕过客户端的出站白名单，不可接受。
- **effort 档位不进 schema**。`EffortControl` 的标签栅格硬编码 3 列（`app/src/components/llm/llm-model-selector.tsx:424-437`），远端下发 2 档或 4 档会直接破版。
- **`reasoningControl` / `webSearch` 不进 schema**。它们决定 UI 出哪个控件和是否下发 server tool，属于客户端已实现的能力，不是运营数据。

### 3.4 上下文上限进 v1 schema

**决策**：`max_input_tokens` / `max_output_tokens` 作为**可选**字段进入 v1，缺省或 0 表示继承客户端内置的 Provider 值。

**理由**：猫头鹰用 `getEffectiveInputTokenBudget`（`app/src/lib/llm-context-budget.ts:60`）决定一次发多少内容，取 `min(用户上限, 模型上限) * 0.9`。目前 OpenAI / Anthropic 全部按 1,000,000 写死。若将来上线一个 200K 上下文的模型而客户端仍按 1M 发包，会被上游直接打回，且**只能靠发版修复**——这正是本次要消除的东西。可选字段现在几乎零成本，事后补要动缓存版本号和校验。

## 4. 蜂鸟数据结构变更

全部在 `backend/internal/service/model_catalog_service.go`。

### 4.1 `ManagedModel` 新增字段（`:36`）

```go
type ManagedModel struct {
	// ... 现有字段不变 ...

	// DesktopVisible 猫头鹰 ChatPanel 是否展示该模型。
	// 与 PublicVisible 相互独立：PublicVisible 控制通用 /v1/models，
	// DesktopVisible 只控制猫头鹰客户端。
	DesktopVisible bool `json:"desktop_visible"`

	// DesktopLabel 猫头鹰 ChatPanel 上的显示名。留空时回退 DisplayName。
	DesktopLabel string `json:"desktop_label"`

	// DesktopSortOrder 模型在猫头鹰 ChatPanel 内的顺序，数字小靠前。
	// 与现有 SortOrder 分离，避免改变通用 /v1/models 和后台目录顺序。
	DesktopSortOrder int `json:"desktop_sort_order"`

	// MaxInputTokens 单模型上下文上限。0 表示继承客户端内置的 Provider 值。
	MaxInputTokens int `json:"max_input_tokens"`

	// MaxOutputTokens 单模型输出上限。0 表示继承客户端内置的 Provider 值。
	MaxOutputTokens int `json:"max_output_tokens"`
}
```

模型在 ChatPanel 内使用独立的 `DesktopSortOrder`。现有 `SortOrder` 继续服务通用模型目录，不能因桌面端展示需求被改写。

### 4.2 `ModelPlatformConfig` 新增字段（`:30`）

```go
type ModelPlatformConfig struct {
	// ... 现有字段不变 ...

	// DesktopEnabled 该 Provider 是否在猫头鹰 ChatPanel 出现。
	DesktopEnabled bool `json:"desktop_enabled"`

	// DesktopLabel ChatPanel 上的 Provider 显示名。留空时回退 Platform。
	DesktopLabel string `json:"desktop_label"`

	// DesktopDefaultModel ChatPanel 切换到该 Provider 时选中的模型。
	DesktopDefaultModel string `json:"desktop_default_model"`

	// DesktopSortOrder Provider 在 ChatPanel 下拉里的顺序，数字小靠前。
	DesktopSortOrder int `json:"desktop_sort_order"`
}
```

`DesktopDefaultModel` 与现有 `DefaultModel` 分开：后者是上游路由兜底（`CatalogPlatformDefaultUpstreamModel`），语义是「认不出来就跑这个」；前者是客户端 UI 默认选中项。两者可以不同，混用会让路由兜底被 UI 偏好绑架。

### 4.3 `ModelCatalogConfig` 新增字段（`:21`）

```go
type ModelCatalogConfig struct {
	Version              int `json:"version"`
	DesktopSchemaVersion int `json:"desktop_schema_version"`
	// ... 现有字段不变 ...
}
```

`DesktopSchemaVersion` 与 `Version` 分开演进，专门用于第 5 章的存量自愈判定。

### 4.4 内置默认目录

`DefaultModelCatalogConfig()`（`:168`）需要：

1. 给现有三个 OpenAI 模型补上 desktop 字段，与猫头鹰当前内置清单一致：

   | model_id | desktop_visible | desktop_label | desktop_sort_order |
   | --- | --- | --- | --- |
   | `gpt-5.6-luna` | true | `gpt-5.6-luna` | 10 |
   | `gpt-5.6-terra` | true | `gpt-5.6-terra` | 20 |
   | `gpt-5.6-sol` | true | `gpt-5.6-sol` | 30 |

   现有 `sort_order`（sol 10 / terra 20 / luna 30）保持不变，避免改变通用 `/v1/models` 和后台目录的既有顺序。

2. 给 `openai` 平台条目补上 `desktop_enabled: true`、`desktop_label: "OpenAI"`、`desktop_default_model: "gpt-5.6-luna"`、`desktop_sort_order: 10`。注意 `default_model` 保持 `gpt-5.6-terra` 不变。

3. 新增 `anthropic` 平台条目与两个模型：

   ```go
   {Platform: "anthropic", DesktopEnabled: true, DesktopLabel: "Anthropic",
    DesktopDefaultModel: "claude-opus-4-8", DesktopSortOrder: 20},
   ```

   | model_id | display_name | desktop_label | enabled | public_visible | desktop_visible | desktop_sort_order |
   | --- | --- | --- | --- | --- | --- | --- |
   | `claude-opus-4-8` | Claude Opus 4.8 | Opus 4.8 | true | false | true | 10 |
   | `claude-fable-5` | Claude Fable 5 | Fable 5 | true | false | true | 20 |

   `upstream_model` 留空（normalize 会填成 `model_id`，即透传）；`public_visible` 设 false，避免改变 `/v1/models`；不设 `aliases`、`routing_rules`、`fallback_pricing`。

   anthropic 平台的 `default_model` 和 `test_model` **留空**。校验允许为空（`:313-316`），留空可确保这个平台条目对现有链路完全惰性。

4. `DesktopSchemaVersion: 1`。

`publishModelCatalog`（`:405`）在内置默认目录非法时 panic，`model_catalog_service_test.go:88` 的 `TestDefaultModelCatalogConfigIsValid` 会先兜住。

## 5. 存量数据自愈

线上数据库里已有一条 `model_catalog_config_v1` 覆盖记录，它不含任何 desktop 字段。反序列化后所有 `desktop_visible` 都是 false、没有 anthropic 平台，桌面端接口会返回空目录，ChatPanel 只能回退内置清单。

不采用 SQL 迁移，改用 normalize 内的一次性 seeder，好处是 dev / staging / prod 各环境自动收敛，且不需要停机。

### 5.1 实现

在 `normalizeAndValidateModelCatalog`（`:208`）里，**紧跟现有 `Version` 处理之后、所有校验之前**插入：

```go
if cfg.DesktopSchemaVersion == 0 {
	seedDesktopCatalogDefaults(&cfg)
	cfg.DesktopSchemaVersion = desktopCatalogSchemaVersion // = 1
}
if cfg.DesktopSchemaVersion != desktopCatalogSchemaVersion {
	return ModelCatalogConfig{}, fmt.Errorf("unsupported desktop catalog version: %d", cfg.DesktopSchemaVersion)
}
```

`seedDesktopCatalogDefaults(cfg *ModelCatalogConfig)` 以 `DefaultModelCatalogConfig()` 的 desktop 部分为模板：

1. 遍历模板里每个 desktop 可见模型。若 `cfg.Models` 中已有同 `platform`/`model_id` 条目，只写入 `DesktopVisible`、`DesktopLabel`、`DesktopSortOrder`，**不动** `SortOrder`、`UpstreamModel`、`Aliases`、`PublicVisible`、`Enabled` 和任何定价字段；若不存在则整条追加。
2. 遍历模板里每个 desktop 平台。若 `cfg.Platforms` 中已有同名平台，只写入 `DesktopEnabled`、`DesktopLabel`、`DesktopDefaultModel`、`DesktopSortOrder`，**不动** `DefaultModel`、`TestModel`；若不存在则追加（`DefaultModel` / `TestModel` 留空）。

### 5.2 三条硬约束

- **只在 `DesktopSchemaVersion == 0` 时运行**。否则运营在后台取消某个模型的 desktop 勾选、保存后，下次 reload 又会被 seeder 填回来。
- **必须在新增校验之前运行**。否则存量配置在 seeder 补齐之前就会撞上「`desktop_enabled` 平台至少要有一个可见模型」这类规则。
- **绝不覆盖非 desktop 字段**。seeder 只负责补齐这次新加的字段，任何对定价、别名、上游映射的写入都是越权。

### 5.3 失败模式

`reload`（`:147`）在 normalize 报错时返回 error，`NewModelCatalogService`（`:105`）打 warning 后 `publishModelCatalog(DefaultModelCatalogConfig())`。也就是说，**存量配置一旦被新校验判为非法，启动时会静默退回内置默认目录，连带改变生产环境的 OpenAI 路由和定价**。这是本次改动最大的风险点。

规避方式：seeder 产出的数据必然满足新校验（模板本身合法），而 seeder 之后保存的数据在保存时已校验过，所以正常路径不会触发。仍必须补一条测试：把一份**不含任何 desktop 字段的历史 JSON** 喂给 normalize，断言成功且 desktop 段被正确补齐（见 §12.1）。

## 6. 校验规则

在 `normalizeAndValidateModelCatalog` 现有规则之外新增，全部放在平台循环（`:300-324`）之后：

- desktop 平台白名单：`DesktopEnabled` 为 true 的平台，`Platform` 只能是 `openai` 或 `anthropic`。原因是猫头鹰的 `ProviderId` 是联合类型、传输协议内置，别的平台客户端只会丢弃，不如在保存时就拒绝。
- `DesktopVisible` 为 true 的模型，其 `Platform` 同样限于 `openai` / `anthropic`。
- 每个 `DesktopEnabled` 平台至少有一个 `Enabled && DesktopVisible` 的模型，否则报 `platform %s has no desktop-visible model`。
- `DesktopDefaultModel` 非空时，必须指向本平台一个 `Enabled && DesktopVisible` 的模型；`DesktopEnabled` 为 true 时不允许为空。
- `DesktopSortOrder`、`MaxInputTokens`、`MaxOutputTokens` 不得为负；token 上限为 0 表示继承。
- `DesktopLabel` 为空时，模型回退 `DisplayName`，平台回退 `Platform`（在 normalize 里直接填好，接口层不再判空）。
- 至少有一个 `DesktopEnabled` 平台，否则报错。否则一次误操作就能让所有猫头鹰客户端的 ChatPanel 变空。

排序：`CatalogModels` 现有排序按 `platform, sort_order, model_id`，保持不变。桌面端投影按平台 `DesktopSortOrder`、模型 `DesktopSortOrder` 排列，同值时分别按 `Platform`、`ModelID` 字典序兜底。

## 7. API

### 7.1 管理接口

不新增路由，沿用现有四个（`routes/admin.go:100-108`）：

```
GET  /api/v1/admin/model-catalog
PUT  /api/v1/admin/model-catalog
POST /api/v1/admin/model-catalog/reset
POST /api/v1/admin/model-catalog/preview
```

`ModelCatalogConfig` 多了 desktop 字段，`Get` / `Update` / `Reset` 自动带上，handler（`internal/handler/admin/model_catalog_handler.go`）无需改动。

### 7.2 客户端接口

```http
GET /api/v1/desktop/model-catalog
```

**路由**：加到 `backend/internal/server/routes/desktop_update.go` 的 `RegisterDesktopUpdateRoutes`：

```go
desktop := v1.Group("/desktop")
desktop.GET("/update-manifest", publicLimiter, h.DesktopUpdate.GetManifest)
desktop.GET("/model-catalog", publicLimiter, h.DesktopModelCatalog.Get)  // 新增
```

无鉴权，复用已有的 `IPRateLimit(30, time.Minute)`。

**Handler**：新建 `backend/internal/handler/desktop_model_catalog_handler.go`，参照 `internal/handler/available_channel_handler.go` 的「用户态数据白名单投影」写法，并在其 doc comment 中写明不得回传管理字段。需要同步改 `internal/handler/handler.go`、`internal/handler/wire.go` 和 `cmd/server/wire_gen.go`。

**Service**：在 `model_catalog_service.go` 增加包级函数（与 `CatalogModels` 等同风格）：

```go
func DesktopModelCatalogSnapshot() DesktopModelCatalog
```

从 `currentModelCatalog()` 读编译后快照，无 DB 访问。

**响应**：`/api/v1/**` 必须用 `response.Success` 信封（前端 `apiClient` 和猫头鹰 `apiGet` 都按 `{code,message,data}` 解包）。`data` 形如：

```json
{
  "version": 1,
  "providers": [
    {
      "id": "openai",
      "label": "OpenAI",
      "default_model": "gpt-5.6-luna",
      "models": [
        { "id": "gpt-5.6-luna",  "label": "gpt-5.6-luna",  "max_input_tokens": 0, "max_output_tokens": 0 },
        { "id": "gpt-5.6-terra", "label": "gpt-5.6-terra", "max_input_tokens": 0, "max_output_tokens": 0 },
        { "id": "gpt-5.6-sol",   "label": "gpt-5.6-sol",   "max_input_tokens": 0, "max_output_tokens": 0 }
      ]
    },
    {
      "id": "anthropic",
      "label": "Anthropic",
      "default_model": "claude-opus-4-8",
      "models": [
        { "id": "claude-opus-4-8", "label": "Opus 4.8", "max_input_tokens": 0, "max_output_tokens": 0 },
        { "id": "claude-fable-5",  "label": "Fable 5",  "max_input_tokens": 0, "max_output_tokens": 0 }
      ]
    }
  ]
}
```

约束：

- 只包含 `DesktopEnabled` 平台和 `Enabled && DesktopVisible` 模型；
- 不回传 `upstream_model`、`aliases`、`routing_rules`、任何定价字段、`public_visible`、`enabled`；
- 服务端已完成过滤，客户端收到的即为最终清单。这与工作流目录「返回 `enabled=false` 条目让客户端可靠隐藏」的做法不同，因为工作流的 key 集合固定在客户端 `workflow-meta.ts`，而模型集合本来就要能超出客户端已知范围——「远端没提到 = 不展示」在这里是正确且唯一可行的语义；
- `version` 恒为 1，供客户端做 schema 兼容判断。

## 8. 后台页面

改 `frontend/src/views/admin/ModelCatalogView.vue` 和 `frontend/src/api/admin/modelCatalog.ts`（TS 接口镜像新字段）。不新增路由和页面。

**平台块**（现有 `v-for="platform in config.platforms"`，约 `:79-102`）增加：

- `desktop_enabled` 用 `<Toggle v-model>`，与现有兼容开关同样式；
- `desktop_label` 文本输入；
- `desktop_default_model` 用 `<select class="input">`，选项来自本平台 `enabled && desktop_visible` 的模型（新增一个 `desktopModels(platform)` 辅助函数，与现有 `enabledModels`（`:448`）并列）；
- `desktop_sort_order` 数字输入。

**模型卡片**增加：

- `desktop_visible` 用 `<Toggle>`；
- `desktop_label` 文本输入，placeholder 提示留空则用显示名；
- `desktop_sort_order` 数字输入；
- `max_input_tokens` / `max_output_tokens` 数字输入，placeholder「留空继承客户端内置」。

**`addModel()`（`:456`）** 目前硬编码 `platform: 'openai'`，需要让模型卡片的 platform 可选 `anthropic`；新建条目默认 `desktop_visible: false`，避免误发布。

**`addRule()`（`:505`）** 保持只针对 openai，Anthropic 不需要路由规则。

**页面提示**：在 desktop 相关控件旁写明「这里只影响猫头鹰 ChatPanel，不改变通用 `/v1/models`、上游路由和计费」。

保存后现有 `loadManagedModelCatalog(true)` 调用不受影响。

## 9. 猫头鹰加载与运行机制

### 9.1 新增文件

**`app/src/lib/api/model-catalog.ts`**，仿 `app/src/lib/api/workflows.ts`：

```ts
export type DesktopCatalogModel = {
  id: string
  label: string
  max_input_tokens: number
  max_output_tokens: number
}
export type DesktopCatalogProvider = {
  id: string
  label: string
  default_model: string
  models: DesktopCatalogModel[]
}
export type DesktopModelCatalog = { version: number; providers: DesktopCatalogProvider[] }

export async function getDesktopModelCatalog(): Promise<DesktopModelCatalog> {
  return apiGet<DesktopModelCatalog>("/desktop/model-catalog", undefined, { skipAuth: true })
}
```

**`app/src/hooks/use-model-catalog.ts`**，结构照抄 `app/src/hooks/use-workflow-configs.ts`：

- `STORE_NAME = "model-catalog.json"`、`CACHE_KEY = "catalog.v1"`、`CACHE_VERSION = 1`；**不按用户 ID 分键**（接口公开、内容对所有用户相同）；
- 模块级 `runtimeState`（`data` / `isLoading` / `isRefreshing` / `error` / `source: "builtin"|"cache"|"remote"` / `updatedAt`）+ `runtimeListeners: Set`；
- `isDesktopModelCatalog(value)` 严格校验反序列化结果，脏数据直接 `store.delete`；
- `refreshRemoteSnapshot()` 单飞（`inflight`）；
- `hydrateModelCatalogFromCache(): Promise<void>` —— 只读缓存并 `applyRemoteModelCatalog`，不发网络请求。**这是 §10.1 的关键**；
- `warmModelCatalog(force = false): Promise<void>` —— 单飞 + TTL 短路，先缓存后远端，失败只写 `error` 不清 `data`；
- `MODEL_CATALOG_REVALIDATE_MS = 30 * 60 * 1000`；
- `useModelCatalog()` 订阅 runtimeState，并注册 `window "online"`（强制刷新）、`document "visibilitychange"`（TTL 判定）和 30 分钟定时器；
- `getModelCatalogSnapshot()` 供非 React 调用方同步读取。

每次快照落地（缓存或远端）都调用 `applyRemoteModelCatalog(snapshot)` 写入 `zhenguo-models` 的活动快照，再通知订阅者。

### 9.2 `zhenguo-models.ts` 改造

`PROVIDERS`（`:66`）目前是模块级 `const`，被 8 个以上文件同步读取（`project-store`、`llm-providers`、`llm-context-budget`、`llm-model-capabilities`、`llm-thinking-config`、`persist`、`llm-model-selector`、`settings-view`、`development-credential-migration`）。这些调用方大多不能改成 async，所以必须保留**同步可读的内存快照**。

改法：

```ts
// 内置回退清单，即今天的 PROVIDERS 字面量，一字不改
const BUILTIN_PROVIDERS: readonly ProviderDef[] = [ /* ... */ ]

// 静态 Provider ID 全集，与 ProviderId 联合类型一一对应
export const ALL_PROVIDER_IDS: readonly ProviderId[] =
  ["openai", "anthropic", "glm", "kimi", "minimax", "deepseek"]

let activeProviders: readonly ProviderDef[] = BUILTIN_PROVIDERS

export function getProviders(): readonly ProviderDef[] { return activeProviders }

export function applyRemoteModelCatalog(remote: DesktopModelCatalog | null): void
export function resetModelCatalogToBuiltin(): void   // 测试用
```

`applyRemoteModelCatalog` 的合并规则：

- 只处理 `openai` / `anthropic`，未知 provider id 忽略（服务端已拒，客户端再防一层）；
- 每个 Provider 取内置 `ProviderDef` 作底，只覆盖 `label`、`models`、`defaultModel`；`credentialSource` / `transport` / `baseUrl` / `chatPath` 一律保留内置值；
- 每个远端模型的 `reasoningControl` / `effortLevels` / `defaultEffortLevel` / `webSearch` 取该 Provider 内置模型的统一值（OpenAI 与 Anthropic 各自的模型在这些维度上目前完全一致）；
- `maxInputTokens` / `maxOutputTokens`：远端值 > 0 时用远端，否则继承内置 Provider 的对应值；
- 远端 `default_model` 不在其模型列表里时，退到列表首项；
- 远端**未出现**的 account-managed provider（openai / anthropic）视为已下线，从 `activeProviders` 移除；
- user-provided provider（glm / kimi / minimax / deepseek）永远从 `BUILTIN_PROVIDERS` 原样保留；
- `remote === null` 时恢复 `BUILTIN_PROVIDERS`；
- 结果按「account-managed 按远端顺序在前，user-provided 按内置顺序在后」拼装，保持 ChatPanel 现有观感。

`PROVIDERS` 这个导出名整体替换为 `getProviders()`，涉及约 8 个 import 点，是机械改名。不要保留一个被就地修改的数组——React 需要新引用才会重渲染。

### 9.3 加载时机

- **应用启动**：`App.tsx` 的 `init()`（`:180`）里，在 `Promise.all` **之前** `await hydrateModelCatalogFromCache()`；随后在 `Promise.all` 之外 `void warmModelCatalog()`。因为接口公开，不需要等登录；
- **登录完成**：在 `app/src/components/auth/auth-gate.tsx:154-158` 现有 `warmWorkflowConfigs()` 旁加 `void warmModelCatalog()`，保持与工作流目录一致的节奏；
- **恢复联网**：`window "online"` 强制刷新；
- **回到前台**：`visibilitychange` + 30 分钟 TTL；
- 同一时刻只允许一个目录请求；
- 刷新失败保留当前快照，不清空模型列表，不影响登录会话。

## 10. 客户端必改耦合点

以下五处不是可选优化，不改会直接出错。

### 10.1 冷启动会覆写用户选择的远端新模型

`App.tsx:193` 的 `Promise.all` 先跑 `loadLlmConfigWithRetry(authUserId)` → `normalizeLlmConfig`（`project-store.ts:295`）→ `normalizeModel`（`:300`）。远端目录此时还没到，用户选的远端新模型不在内置清单里，会被**吸附回内置默认值**，随后 `saveLlmConfig` 写盘持久化。用户每次冷启动都会被重置回 `gpt-5.6-luna`。

修法：§9.3 的 `await hydrateModelCatalogFromCache()` 必须在 `loadLlmConfig` 之前完成。缓存不存在时（首次安装）退回内置清单，此时用户也不可能选中远端模型，安全。

### 10.2 下线 Provider 会破坏持久化的 Key map

`createEmptyProviderApiKeys`（`:289`）、`normalizeProviderApiKeys`（`:336`）、`isProviderId`（`:235`）都遍历 `PROVIDERS`。一旦远端能下线 openai / anthropic，`ProviderApiKeys`（类型是 `Record<ProviderId, string>`）会丢槽位，`account-key-sync.ts:69-73` 写托管 Key 时行为不可预期。

修法：这三个函数改为遍历静态 `ALL_PROVIDER_IDS`，与动态快照解耦。`getConfiguredProviders`（`:293`）继续用 `getProviders()`，它服务于 UI，就该跟随动态清单。

### 10.3 兜底会串到别的 Provider

`getProvider`（`:239`）兜底 `PROVIDERS[0]`，`getModel`（`:248`）兜底 `provider.models[0]`。若 openai 被远端下线，`getProvider("openai")` 会返回 anthropic 的定义，请求就发错了协议。

修法：

```ts
const BUILTIN_BY_ID = new Map(BUILTIN_PROVIDERS.map((p) => [p.id, p]))

export function getProvider(id: ProviderId): ProviderDef {
  return activeProviders.find((p) => p.id === id)
    ?? BUILTIN_BY_ID.get(id)
    ?? BUILTIN_PROVIDERS[0]
}
```

`getModel` 在 provider 模型为空时，回退到 `BUILTIN_BY_ID.get(providerId)?.models[0]`。

### 10.4 联网开关会被远端默认模型翻转

`providerSupportsNativeWebSearch`（`llm-providers.ts:170`）和 `providerUsesApplicationWebSearch`（`:177`）读的是 `getModel(providerId, provider.defaultModel).webSearch`，即 **Provider 的默认模型**，不是当前选中模型。`default_model` 变成远端可配后，运营改一次默认模型就会翻转整个 Provider 的联网能力。

修法：在 `zhenguo-models.ts` 增加 `getBuiltinProviderWebSearchMode(id: ProviderId): WebSearchMode`，从 `BUILTIN_BY_ID` 读第一个模型的 `webSearch`；上述两个函数改用它。`webSearch` 本来就是本设计中的 Provider 级客户端能力（§3.3），这样也更贴合语义。

### 10.5 effort 档位与 baseUrl 不得远端化

见 §3.3。`llm-model-selector.tsx:424-437` 的 3 列栅格（`grid-cols-3` 配 `index === 1/2` 的对齐判断）和 `src-tauri/src/commands/llm.rs:233-239` 的出站白名单，分别是 UI 与安全的硬约束。实现时确认 `applyRemoteModelCatalog` 没有任何路径能写到这两处。

### 10.6 低风险但需确认

`getModelThinkingKey`（`llm-thinking-config.ts:16`）生成 `"${provider}:${model}"` 作为 `thinkingLevelsByModel` 的持久化键，`normalizeThinkingLevelsByModel`（`project-store.ts:357`）会丢弃非 toggle 控件的条目。OpenAI / Anthropic 都是 effort 控件，所以远端改模型不会影响这张表。确认即可，无需改动。

## 11. 目录变化处理

远端快照落地后触发一次归一化，规则：

- **当前 Provider 仍在、但选中模型被删除或下线**：切换到该 Provider 的远端 `default_model`；
- **当前 Provider 被下线**：切换到当前可选 Provider 中排序最靠前的一项（含已配置 Key 的第三方 Provider）；
- **没有任何可选 Provider**：沿用现有「请在设置中配置至少一个 Provider 的 API Key」空状态（`llm-model-selector.tsx:210-212`）；
- 归一化后若配置发生变化，必须 `setLlmConfig(next)` 并 `saveLlmConfig(userId, next)` 持久化，避免下次启动再算一遍；
- `effortLevel` 用 `normalizeModelEffortLevel` 重新夹取；
- **已经发出的模型流允许完成**，目录变化只影响后续模型选择和下一次 `streamChat`；
- 未知 Provider ID 由服务端拒绝（§6），客户端仍防御性忽略。

归一化只在 `authUserId !== null` 时持久化；未登录状态只更新内存。

## 12. 测试与验收

### 12.1 蜂鸟

- `TestDefaultModelCatalogConfigIsValid` 覆盖新增的 desktop 字段与 anthropic 平台；
- **存量自愈**：喂一份不含任何 desktop 字段的历史 JSON 给 `normalizeAndValidateModelCatalog`，断言不报错、desktop 段被补齐、`DesktopSchemaVersion` 变为 1，且 `UpstreamModel` / `Aliases` / `FallbackPricing` / `PublicVisible` / `Enabled` 一字未改；
- **seeder 不回滚运营操作**：`DesktopSchemaVersion == 1` 且某模型 `desktop_visible: false` 时，normalize 后仍为 false；
- 校验用例：desktop 平台非 openai/anthropic 被拒；`desktop_enabled` 平台无可见模型被拒；`desktop_default_model` 指向不可见模型被拒；负数 token 上限被拒；所有平台 desktop_enabled 均为 false 被拒；
- 客户端接口：无鉴权可访问；只返回可见条目；不含 `upstream_model` / `aliases` / 定价 / `public_visible`；平台和模型分别按自己的 `desktop_sort_order` 排序；
- 管理接口：`PUT` 后无需重启，`GET /api/v1/desktop/model-catalog` 立即反映新值；
- **回归**：`/v1/models` 输出与改动前逐字节一致；`normalizeCodexModel` 对全部现有输入的输出不变；`getFallbackPricing` 对全部现有输入的输出不变；
- 命令：`go test ./internal/service/... ./internal/handler/...`。

### 12.2 猫头鹰

- 远端目录成功时，ChatPanel 按配置显示 Provider 和模型；
- 调整模型顺序、默认模型、启停后，客户端刷新即可生效；
- 远端失败且有缓存 → 用缓存；远端失败且无缓存 → 用内置目录；两种情况都不清空模型列表；
- **冷启动不覆写**：缓存目录含一个内置清单里没有的模型、`llmConfig` 选中它，重启后仍选中该模型，且 `app-state.json` 未被改写；
- **下线 Provider 不丢 Key 槽**：远端目录移除 anthropic 后，`normalizeProviderApiKeys` 仍返回含 `anthropic` 键的完整 map；
- **兜底不串协议**：远端下线 openai 后，`getProvider("openai")` 返回的仍是 `transport === "openai-responses"` 的内置定义；
- **联网开关不随默认模型翻转**：远端把 openai 的 `default_model` 改成任意值，`providerSupportsWebSearch("openai")` 恒为 true；
- 当前模型被删除后正确切换到远端默认模型并持久化；
- ChatPanel 的视觉、键盘操作、推理档位滑块和联网开关保持不变；
- OpenAI 请求仍发往 `/v1/responses`，Anthropic 仍发往 `/v1/messages`；
- 第三方自带 Key Provider 的模型列表和配置不受影响；
- `contract-snapshots.test.ts` 仍通过（`baseUrl` 从不来自远端）；
- 命令：`npx tsc --noEmit && npm run test`，再 `npm run tauri dev` 手测远端 / 缓存 / 内置三条路径。仓库没有 `lint` script，不要写进流程。

## 13. 发布顺序

1. 蜂鸟实现数据结构、seeder、校验、管理页面和客户端接口，内置默认目录与当前猫头鹰完全一致；
2. 部署蜂鸟（按 `fengniao/AGENTS.md` 的蓝绿流程），验证 `/api/v1/desktop/model-catalog` 返回值与猫头鹰当前内置清单逐项一致，且 `/v1/models`、OpenAI 路由、计费无变化。**此时暂不修改生产目录**；
3. 发布一次支持动态目录的猫头鹰；
4. 验证远端 / 缓存 / 内置三条回退路径；
5. 之后 OpenAI / Anthropic 模型的增删、排序、默认项和上下文上限调整，仅通过蜂鸟后台完成。

第 2 步与第 3 步之间，旧版猫头鹰不认识新接口，行为完全不变；新接口对旧版客户端也无副作用。

## 14. 后续建议（不在本期）

### 14.1 Anthropic 静态兜底价接入目录

`getFallbackPricing`（`billing_service.go:258`）只查 `ResolveCatalogFallbackPricing("openai", model)`，anthropic 目录条目的 `fallback_pricing` 永远不会被读到。

当前动态价格表覆盖了在用的全部 Claude 模型（见 §2.5），所以这条路径平时走不到，不紧急。但一旦动态价格表拉取失败，Claude 会统一回退 Sonnet 价。加一行 `"anthropic"` 查询 + 在后台给 anthropic 模型填 `fallback_pricing`，就能把这个降级路径也做准。

这会改变降级场景下的计费结果，单独评估、单独上线。

### 14.3 链路预览面板的平台语义

`ModelCatalogView.vue` 的链路预览原本写死 `preview('openai', ...)`，目录里加入 anthropic 后，查 Claude 模型会得到「落到 openai 平台默认模型」的误导结果。已补平台选择器并加了说明：目录路由与静态兜底只作用于 OpenAI，Anthropic 是透传，预览仅用于核对目录内配置。

如果将来有别的诊断入口也假设「catalog 只有 openai」，需要一并检查。

### 14.2 `activeModelCatalog` 跨实例失效

`model_catalog_service.go:95` 的 `activeModelCatalog` 是进程级 `atomic.Value`，无 TTL，只在本进程 `Update` / `Reset` 时刷新。蓝绿部署期间两个实例同时在跑，在绿实例上保存的配置不会让蓝实例失效。

对桌面端目录的影响有限（客户端 30 分钟自动重拉），但如果将来要求秒级生效，需要引入 Redis pub/sub 或短 TTL 轮询。
