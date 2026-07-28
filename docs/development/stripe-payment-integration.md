# Stripe Payment Element 接入记录

> 本文是实现记录，不是仓库规则；长期约束仍以根目录 `AGENTS.md` 为准。

## 货币与支付边界

- 蜂鸟订单、套餐价格、钱包充值、手续费、到账核验及猫头鹰业务 UI 均使用 CNY。
- 猫头鹰使用蜂鸟原有 Stripe PaymentIntent，不启用 Embedded Checkout 或 Adaptive Pricing。
- Stripe Payment Element 根据 PaymentIntent 的 `payment_method_types` 展示当前实例已开放的银行卡、Link、支付宝和微信支付。
- 主窗口只通过蜂鸟订单查询确认最终结果，不信任支付子窗口单方面成功事件。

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
- 蜂鸟 Vue 页面既有 Payment Element，也包含支付宝/微信的直接确认分支；猫头鹰统一使用官方 React Payment Element。
- 微信支付不读取 `wechat_pay_display_qr_code.image_data_url`，二维码或托管交互完全交给 Stripe 组件。
- 创建订单时固定携带蜂鸟同源结果页 `https://api.zhenguo.ai/payment/result`；确认支付时附加订单号、交易号和蜂鸟签发的 `resume_token`。
- 当前登录用户邮箱仅通过本机内存支付会话传入 Payment Element 的 `billingDetails.email`，不写入 URL 或持久化存储。
- 子窗口的 submitted/错误事件仅用于展示；会员权益和钱包到账始终以蜂鸟订单状态为准。
- Payment Element 打开期间只轮询只读的 `GET /payment/orders/:id`。当前蜂鸟 `/payment/orders/verify` 会在上游查询结果仍为未支付时取消 PaymentIntent，因此禁止在等待付款阶段调用该主动核验接口。
- APP 同时读取 `/payment/config` 和 `/payment/checkout-info`：全局上下限取前者，Stripe 实例可用性和单通道上下限取后者，`0` 表示该侧不限。缺字段、公钥不一致或范围冲突时禁止创建订单。
- Tauri 支付窗口的创建和销毁命令保持异步，避开 Windows WebView2 在同步命令中创建窗口的已知死锁（`tauri-apps/wry#583`）；子窗口仅开放事件通信以及居中、显示、聚焦、拖动和关闭所需的最小窗口权限。
- Windows 支付窗口始终保持无原生装饰，由支付页 Header 提供拖动和关闭；窗口背景先设为应用底色，并在合法会话或错误界面完成两个浏览器绘制帧后再居中显示，避免 WebView2 内容合成前短暂露出原生标题栏。不要使用显示器范围外坐标隐藏窗口，也不要在显示前动态切换 `decorations`。
- 支付页根据 `pk_test_` / `pk_live_` 明示 Stripe 运行模式；确认失败时仅提取 Stripe 的安全错误字段并转换为可操作的中文提示。
- 确认按钮使用同步内存锁阻止同一窗口并发调用 `confirmPayment`；若 PaymentIntent 已是 `processing`、`requires_capture` 或 `succeeded`，子窗口只上报“已提交”。
- 关闭 Stripe 子窗口只影响当前订单，可在仍打开的充值流程中重新打开；主动取消后再次充值始终创建新订单和新 PaymentIntent。
- 充值成功后不使用 Toast，在钱包余额页保留浅绿色到账文字提示；会员支付成功提示保持 8 秒 Toast。

## 依赖版本

- `@stripe/react-stripe-js`: `6.8.0`（精确锁定）
- `@stripe/stripe-js`: `9.12.1`（精确锁定）
- 已移除：`qrcode.react@4.2.0`
