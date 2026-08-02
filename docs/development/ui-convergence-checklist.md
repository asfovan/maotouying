# PHASE 1 UI 基础组件收口清单

> 本文由 `app/scripts/audit-ui.mjs --update-inventory` 生成；完整机器可读清单见 `ui-convergence-inventory.json`。
> Windows 真机入口与操作步骤见 `ui-convergence-windows-guide.md`。

- 当前状态：批次 1-5 已真机验收；PHASE 5、PHASE 6、PHASE 7、PHASE 8 与 PHASE 9 代码已迁移，等待 Windows 真机验收
- UI 组件：19/36 已真机验证
- Dialog/AlertDialog：9/40 已真机验证
- 已验收批次：1、2、3、4、5
- 当前门禁范围用户明确验收：是

## Toast 开源方案

| 仓库 | 版本 | 许可证 | GitHub stars | 最近推送 | 结论 |
| --- | --- | --- | ---: | --- | --- |
| emilkowalski/sonner | 2.0.7 | MIT | 12674 | 2025-12-23 | 采用 |
| timolins/react-hot-toast | 2.6.0 | MIT | 10957 | 2025-08-16 | 未采用：需自行维护 shadcn 视觉适配 |
| fkhadra/react-toastify | 11.1.0 | MIT | 13437 | 2026-04-19 | 未采用：能力和样式层较重 |

## UI 组件

| 模块 | 上游 | 状态 | 延后验证 | 消费者数 | 本地改造 |
| --- | --- | --- | --- | ---: | --- |
| alert-dialog | shadcn@4.1.2 base-nova/alert-dialog | 已真机验证 | — | 14 | 同步 Base UI 结构，增加视口高度保护与 size 数据属性；遮罩复用全局 ui-modal-overlay 视觉；嵌套确认框强制渲染 Backdrop 并提升至 z-90，确保覆盖父级 Dialog。 |
| avatar | shadcn@4.1.2 base-nova/avatar | 已同步 | PHASE 10：主左侧栏底部账户头像、真实图片加载、fallback 首字、折叠态提示与统一设置入口随 PHASE 10 Windows 真机验收。 | 2 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| badge | shadcn@4.1.2 base-nova/badge | 已真机验证 | — | 32 | 保留 success/warning/pending/neutral 等法律业务状态与 xs/sm/md 尺寸。 |
| button | shadcn@4.1.2 base-nova/button | 已真机验证 | — | 108 | 保留项目 action/ghost 等变体与尺寸；新增 tooltip/tooltipSide 和 unstyled 兼容入口，统一图标按钮提示并承接历史自定义布局。 |
| calendar | shadcn@4.1.2 base-nova/calendar | 已同步 | — | 1 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| carousel | shadcn@4.14.0 base-nova/carousel + embla-carousel-react@8.6.0 | 已同步 | PHASE 7：共享 PDF 预览的按钮、拖拽/触控翻页、页码跳转、边界禁用及放大后滚动等待 PHASE 7 Windows 真机验收。 | 1 | 通过 shadcn CLI 同步上游结构，使用项目 Button、路径别名与 Lucide 图标，并将无障碍标签本地化为中文；PDF 消费者采用上一页/当前页/下一页三页窗口，避免整本 PDF 同时渲染。 |
| checkbox | shadcn@4.1.2 base-nova/checkbox | 已同步 | PHASE 6：合同审查重点关注项 Checkbox 随 PHASE 6 Windows 真机验收。 | 1 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| collapsible | shadcn@4.1.2 base-nova/collapsible | 已真机验证 | — | 8 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| combobox | @base-ui/react@1.6.0 combobox | 已同步 | — | 2 | 新增本地 Base UI Combobox 薄封装，用于聊天输入框 MCP 斜杠命令建议；业务组件不直接导入 Base UI，保留键盘、鼠标与受控高亮交互。 |
| date-picker | shadcn@4.1.2 base-nova/date-picker | 已同步 | — | 1 | 基于 shadcn Date Picker 组合项目 Button、Popover 与 Calendar；接入中文日期格式、受控值和无动画弹层，避免选择日期时页面抖动。 |
| dialog | shadcn@4.1.2 base-nova/dialog | 已同步 | PHASE 10：钱包快捷充值与会员续费属于设置窗口内的嵌套 Dialog；强制 Backdrop、遮罩层级、关闭行为与支付阶段切换随 PHASE 10 Windows 真机复验。 | 24 | 新增 sm/md/lg/xl/workspace 尺寸和 DialogBody；限制视口高度并固定 Header/Footer；遮罩复用全局 ui-modal-overlay 视觉，并强制渲染嵌套 Dialog Backdrop。 |
| drawer | shadcn@4.1.2 base-nova/drawer | 已同步 | PHASE 8：全文搜索、证据文件与时间线来源 Drawer 的右侧弹出、Esc/遮罩/侧滑关闭、宽度回退、多格式预览及在标签页打开等待 PHASE 8 Windows 真机验收。 | 3 | 同步 shadcn@4.1.2 base-nova Drawer 结构，底层复用 @base-ui/react@1.6.0；搜索、证据与时间线来源文件预览统一使用右向侧滑、全局 ui-modal-overlay 遮罩、65%/960px 宽度和窄窗口全宽回退。 |
| dropdown-menu | shadcn@4.1.2 base-nova/dropdown-menu | 已真机验证 | — | 9 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| file-type-icon | 本地扩展 | 已真机验证 | — | 7 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| input | shadcn@4.1.2 base-nova/input | 已真机验证 | — | 23 | 保留既有业务 API；默认激活态使用与输入框边框同色的 1px 内描边，避免 Dialog 滚动容器裁切。 |
| input-group | shadcn@4.1.2 base-nova/input-group | 已同步 | — | 2 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| label | shadcn@4.1.2 base-nova/label | 已真机验证 | — | 20 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| loading-state | 本地扩展 | 已真机验证 | — | 7 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| marker | shadcn@4.13.0 base-nova/marker | 已同步 | PHASE 10：Chat Panel 的模型标识、流式状态、系统提示、工具状态与思考折叠标题随 PHASE 10 Windows 真机验收。 | 4 | 按 shadcn Base Nova 官方源码同步 Marker、MarkerIcon 与 MarkerContent，接入项目路径别名并用于聊天模型及运行状态。 |
| popover | shadcn@4.13.0 base-nova/popover | 已同步 | PHASE 10：顶部历史会话 Popover 的固定宽高、长列表滚动、会话选择/删除、碰撞回退、Esc/点击外部关闭和键盘焦点，以及聊天模型设置 Popover 的定位与联网禁用状态随 PHASE 10 Windows 真机验收。 | 3 | 由本地 shadcn@4.13.0 Base Nova CLI 生成；业务层仅通过本地封装使用，未直接导入 Base UI。 |
| progress | shadcn@4.1.2 base-nova/progress | 已真机验证 | — | 9 | 改用 Base UI Progress primitive，保留单一 value 与高度 className 的既有调用方式。 |
| radio-group | shadcn@4.1.2 base-nova/radio-group | 已真机验证 | — | 2 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| resizable | shadcn@4.1.2 base-nova/resizable | 已同步 | PHASE 11：工作区二分屏的拖动边界、50/50 默认比例、按案件恢复、空栏合并，以及窄栏搜索纵向调整纳入最终壳层与最小窗口 Windows Tauri 真机回归。 | 4 | 同步上游结构并接入项目主题 token；保留既有业务 API。工作区二分屏与窄栏搜索均只通过本地 Resizable 封装使用 orientation、onLayoutChanged 和 Panel ref API。 |
| scroll-area | shadcn@4.1.2 base-nova/scroll-area | 已真机验证 | — | 36 | 保留 hideScrollbar 兼容属性；增加 fadeEdges、viewportClassName 与 viewportRef 接口，基于 Base UI overflow 边界状态为主要纵向滚动区提供动态上下淡出；滚动条统一为 6px 主题色滑块且不显示箭头。 |
| select | shadcn@4.1.2 base-nova/select | 已真机验证 | — | 8 | 同步完整 Group/Label/Separator/滚动按钮接口，保留现有 Root/Trigger/Value API；Select List 增加 p-1 四边留白，与 Dropdown Menu 的选项面板边距保持一致。 |
| separator | shadcn@4.1.2 base-nova/separator | 已同步 | PHASE 11：当前无业务消费者，PHASE 11 收口时删除孤立组件或增加实际消费者后验收。 | 0 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| sheet | shadcn@4.1.2 base-nova/sheet | 已同步 | PHASE 9：文档脱敏字段编辑使用底部 Sheet；打开、关闭、遮罩、Esc、长规则滚动与最小窗口布局随 PHASE 9 Windows 真机验收。 | 1 | 同步上游结构并接入项目主题 token；保留既有业务 API；遮罩复用全局 ui-modal-overlay 视觉。 |
| slider | shadcn@4.13.0 base-nova/slider | 已同步 | PHASE 10：GPT/Claude high/xhigh/max Slider 的连续自由拖动、释放后最近节点吸附、点击切档、方向键操作、high 左边界、焦点环和窄窗口标签布局随 PHASE 10 Windows 真机验收。 | 1 | 由本地 shadcn@4.13.0 Base Nova CLI 生成；用于 high/xhigh/max 三段式 effort 控制，扩大横向点击热区以支持按位置切档，选中态统一为 #2d4739，并增加 hover/拖动手势与 Thumb 缩放/ring 反馈。 |
| sonner | shadcn@4.1.2 base-nova/sonner | 已真机验证 | — | 1 | 不引入 next-themes；使用 system 主题、Lucide 图标和项目 toast class。 |
| switch | shadcn@4.1.2 base-nova/switch | 已真机验证 | — | 2 | 同步 Base UI 状态属性；默认关闭轨道使用 #e7e4db，开启轨道使用 #2d4739。 |
| table | shadcn@4.1.2 base-nova/table | 已同步 | PHASE 10：钱包订单列表的表头、横向滚动、空状态、订单操作与分页布局随 PHASE 10 Windows 真机验收。 | 4 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| tabs | shadcn@4.1.2 base-nova/tabs | 已真机验证 | — | 17 | 同步上游结构并接入项目主题 token；封装 Base UI Tabs Indicator，支持选中块平滑滑动。 |
| textarea | shadcn@4.1.2 base-nova/textarea | 已真机验证 | — | 14 | 保留既有业务 API；默认激活态使用与文本域边框同色的 1px 内描边，避免 Dialog 滚动容器裁切。 |
| toggle | shadcn@4.1.2 base-nova/toggle | 已同步 | PHASE 11：模型能力入口已迁移到 Switch/Slider，当前无业务消费者；PHASE 11 收口时删除孤立组件或增加实际消费者后验收。 | 0 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| tooltip | shadcn@4.1.2 base-nova/tooltip | 已真机验证 | — | 21 | 保留项目默认 delay 兼容参数；工作区可继续使用受控 open 保证单实例显示；提示浮层禁用 pointer events，避免碰撞位移后遮挡触发按钮。 |
| truncated-text-tooltip | 本地扩展 | 已真机验证 | — | 15 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |

## Dialog / AlertDialog

| 消费者 | 类型 | 状态 | 延后验证 | 正常 | 禁用 | 加载 | 错误 | 长内容 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| src/App.tsx | AlertDialog | 已迁移 | PHASE 11：缺失或无权限案件错误属于最终异常回归。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/purchase-subscription-dialog.tsx | AlertDialog | 已迁移 | PHASE 10：Stripe 会员订单取消确认的支付中禁用、已支付竞态和嵌套遮罩随 PHASE 10 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/purchase-subscription-dialog.tsx | Dialog | 已迁移 | PHASE 10：会员一次性购买、Stripe 子窗口关闭重开、自动轮询、成功和超时阶段随 PHASE 10 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/recharge-dialog.tsx | AlertDialog | 已迁移 | PHASE 10：Stripe 充值订单取消确认的支付中禁用、已支付竞态和嵌套遮罩随 PHASE 10 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/recharge-dialog.tsx | Dialog | 已迁移 | PHASE 10：实时金额范围、Stripe 子窗口关闭重开、自动轮询、成功和超时阶段随 PHASE 10 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/regenerate-key-dialog.tsx | AlertDialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/announcements/announcement-popup.tsx | Dialog | 已迁移 | PHASE 10：公告入口随账户、设置与公告阶段验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/case/create-case-dialog.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/case/import-materials-dialog.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/chat/save-assistant-message-dialog.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/chat/tool-budget-dialog.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/contract-review/contract-review-history-sidebar.tsx | AlertDialog | 已迁移 | PHASE 6：合同审查历史删除确认随 PHASE 6 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/document-desensitization/document-desensitization-history-sidebar.tsx | AlertDialog | 已迁移 | PHASE 9：文档脱敏历史删除确认的正常、任务中禁用、删除中和长文件名状态随 PHASE 9 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/document-desensitization/document-desensitization-results.tsx | AlertDialog | 已迁移 | PHASE 9：文档脱敏重新执行确认的正常、禁用、失败保留旧结果、长文件名与最小窗口状态随 PHASE 9 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/editor/markdown-document-actions.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/editor/pkulaw-markdown-actions.tsx | Dialog | 已迁移 | — | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-book-panel.tsx | AlertDialog | 已迁移 | PHASE 7：证据组与证明条目删除确认随 PHASE 7 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-book-results.tsx | Dialog | 已迁移 | PHASE 7：未引用证据文件列表 Dialog 随 PHASE 7 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-book-setup.tsx | Dialog | 已迁移 | PHASE 7：证据册说明随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-entry-edit-dialog.tsx | Dialog | 已迁移 | PHASE 7：证据条目内容与装册页码修正随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-group-dialog.tsx | Dialog | 已迁移 | PHASE 7：证据分组编辑随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-meta-dialog.tsx | Dialog | 已迁移 | PHASE 7：证据册元信息随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-ocr-mode-dialog.tsx | Dialog | 已迁移 | PHASE 7：证据 OCR 方式随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-proof-item-dialog.tsx | Dialog | 已迁移 | PHASE 7：证明条目编辑随 PHASE 7 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/layout/file-tree.tsx | AlertDialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/layout/file-tree.tsx | AlertDialog | 已迁移 | PHASE 3：文件树运行大文件夹技能的风险确认随 PHASE 3 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/layout/workspace-dialogs.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/memory/commit-to-memory-button.tsx | Dialog | 已真机验证 | — | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 | 已真机验证 |
| src/components/ocr-cache/ocr-cache-panel.tsx | AlertDialog | 已迁移 | PHASE 4：OCR 缓存清理随 PHASE 4 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/ocr-cache/ocr-cache-panel.tsx | AlertDialog | 已迁移 | PHASE 4：无效 OCR 缓存清理随 PHASE 4 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/ocr-cache/ocr-cache-panel.tsx | Dialog | 已迁移 | PHASE 4：OCR 目录选择随 PHASE 4 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/search/search-panel.tsx | Dialog | 已迁移 | PHASE 5：全文搜索的案件相对目录树选择弹窗等待 PHASE 5 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/skills/skill-card.tsx | AlertDialog | 已迁移 | PHASE 3：用户全局技能删除确认随 PHASE 3 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/skills/skill-editor-panel.tsx | AlertDialog | 已迁移 | PHASE 3：技能编辑脏草稿丢弃确认随 PHASE 3 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/skills/skill-editor-panel.tsx | Dialog | 已迁移 | PHASE 3：技能编辑页的上下文类型、会话标题和系统约束帮助弹窗随 PHASE 3 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/skills/skill-material-dialog.tsx | Dialog | 已迁移 | PHASE 3：文件/文件夹技能的材料单选与大文件夹风险状态随 PHASE 3 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/timeline/timeline-event-edit-dialog.tsx | Dialog | 已迁移 | PHASE 8：时间线事件编辑随 PHASE 8 验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/timeline/timeline-file-list.tsx | AlertDialog | 已迁移 | PHASE 8：时间线文件副本删除确认、删除中禁用与来源引用清理提示随 PHASE 8 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/timeline/timeline-panel.tsx | AlertDialog | 已迁移 | PHASE 8：时间线事件删除确认随 PHASE 8 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/timeline/timeline-panel.tsx | AlertDialog | 已迁移 | PHASE 8：时间线清空的连续两次确认、清空中禁用与取消行为随 PHASE 8 Windows 真机验收。 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |

## 显式例外

- src/components/update/mandatory-update-dialog.tsx：强制升级不可关闭，需要专用 z-index、阻止 Esc，并在下载/安装期间持续锁定主应用。（已迁移；延后验证：PHASE 10：强制升级例外随账户、设置与更新阶段验收。）
- 原生交互控件：无例外。

## Windows 真机矩阵

- 默认窗口：已真机验证；延后验证：—
- 640×520：待处理；延后验证：PHASE 11：最小窗口全功能回归延后到最终收口。
- 125% 缩放：待处理；延后验证：PHASE 11：Windows 125% 缩放全功能回归延后到最终收口。

当前门禁范围必须全部真机验证；延后项目必须登记目标 PHASE 与原因，并在对应阶段完成前清零。
