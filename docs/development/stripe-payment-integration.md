# Stripe Payment Element 接入记录

> 本文是实现记录，不是仓库规则；长期约束仍以根目录 `AGENTS.md` 为准。

## 上游选型

核对日期：2026-07-28。

| 方案 | 仓库 / 版本 | 许可证 | GitHub 活跃度 | 结论 |
| --- | --- | --- | --- | --- |
| React Stripe.js Payment Element | `stripe/react-stripe-js@6.8.0` + `stripe/stripe-js@9.12.1` | MIT | 官方仓库，约 2k / 750 stars，当日仍有提交 | 采用；与 React 19 兼容，使用官方 `Elements`、`PaymentElement`、`confirmPayment` |
| 直接调用 Stripe.js | `stripe/stripe-js@9.12.1` | MIT | 官方仓库，当日仍有提交 | 未单独采用；需要手工维护 Element 挂载、卸载和 React 生命周期，保留为 React 封装的底层依赖 |
| Stripe 官方 accept-a-payment 样例 | `stripe-samples/accept-a-payment` | MIT | 官方样例仓库，约 800 stars，2026-05 仍更新 | 仅参考；包含独立服务端/多语言样例，不替换蜂鸟现有 PaymentIntent、Webhook 和订单系统 |

## 相对蜂鸟 Vue 支付实现的改造

- 复用蜂鸟 Stripe provider、PaymentIntent `client_secret`、Webhook、订单只读查询和取消接口，不新增 APP 侧支付后端。
- 蜂鸟 Web 端把 `client_secret` 放在路由 query；猫头鹰改为固定 `stripe-payment` Tauri 子窗口，通过定向内存事件传递，URL、日志和持久化存储均不携带支付密钥。
- 蜂鸟 Vue 页面既有 Payment Element，也包含支付宝/微信的直接确认分支；猫头鹰统一使用官方 React Payment Element，由 PaymentIntent 的 `payment_method_types` 决定实际显示的银行卡、Link、支付宝和微信支付。
- 微信支付不读取 `wechat_pay_display_qr_code.image_data_url`，二维码或托管交互完全交给 Stripe 组件。
- 创建订单时固定携带蜂鸟同源结果页 `https://api.zhenguo.ai/payment/result`；确认支付时附加订单号、交易号和蜂鸟签发的 `resume_token`。
- 子窗口的 submitted/错误事件仅用于展示；会员权益和钱包到账始终以蜂鸟订单状态为准。
- Payment Element 打开期间只轮询只读的 `GET /payment/orders/:id`。当前蜂鸟 `/payment/orders/verify` 会在上游查询结果仍为未支付时取消 PaymentIntent，因此禁止在等待付款阶段调用该主动核验接口。
- APP 同时读取 `/payment/config` 和 `/payment/checkout-info`：全局上下限取前者，Stripe 实例可用性和单通道上下限取后者，`0` 表示该侧不限。缺字段、公钥不一致或范围冲突时禁止创建订单。
- Tauri 支付窗口的创建和销毁命令保持异步，避开 Windows WebView2 在同步命令中创建窗口的已知死锁（`tauri-apps/wry#583`）；子窗口只额外开放自身 `close` 权限，使支付会话尚未握手或已失效时仍可安全关闭。
- 支付页根据 `pk_test_` / `pk_live_` 明示 Stripe 运行模式；确认失败时仅提取 Stripe 的 `type`、`code`、`decline_code` 和安全消息，转换为可操作的中文提示并保留诊断代码，不读取或记录 PaymentIntent 中的支付密钥。
- 确认按钮使用同步内存锁阻止同一窗口并发调用 `confirmPayment`；若 Stripe 返回 `payment_intent_unexpected_state` 且 PaymentIntent 已是 `processing`、`requires_capture` 或 `succeeded`，子窗口只上报“已提交”，最终结果仍由主窗口通过蜂鸟订单只读状态确认。
- 关闭 Stripe 子窗口只影响当前订单，可在仍打开的充值流程中重新打开；关闭整个充值流程会先要求明确取消旧订单，取消完成后再次点击充值始终调用蜂鸟创建新订单，不复用旧订单 ID、PaymentIntent 或 `client_secret`。

## 依赖版本

- `@stripe/react-stripe-js`: `6.8.0`（精确锁定）
- `@stripe/stripe-js`: `9.12.1`（精确锁定）
- 已移除：`qrcode.react@4.2.0`
