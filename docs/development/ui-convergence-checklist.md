# PHASE 1 UI 基础组件收口清单

> 本文由 `app/scripts/audit-ui.mjs --update-inventory` 生成；完整机器可读清单见 `ui-convergence-inventory.json`。

- 当前状态：壳层已实现，UI 基础组件收口进行中
- UI 组件：0/23 已真机验证
- Dialog/AlertDialog：0/30 已真机验证
- 用户明确验收：否

## Toast 开源方案

| 仓库 | 版本 | 许可证 | GitHub stars | 最近推送 | 结论 |
| --- | --- | --- | ---: | --- | --- |
| emilkowalski/sonner | 2.0.7 | MIT | 12674 | 2025-12-23 | 采用 |
| timolins/react-hot-toast | 2.6.0 | MIT | 10957 | 2025-08-16 | 未采用：需自行维护 shadcn 视觉适配 |
| fkhadra/react-toastify | 11.1.0 | MIT | 13437 | 2026-04-19 | 未采用：能力和样式层较重 |

## UI 组件

| 模块 | 上游 | 状态 | 消费者数 | 本地改造 |
| --- | --- | --- | ---: | --- |
| alert-dialog | shadcn@4.1.2 base-nova/alert-dialog | 已同步 | 8 | 同步 Base UI 结构，增加视口高度保护与 size 数据属性。 |
| badge | shadcn@4.1.2 base-nova/badge | 已同步 | 14 | 保留 success/warning/pending/neutral 等法律业务状态与 xs/sm/md 尺寸。 |
| button | shadcn@4.1.2 base-nova/button | 已同步 | 95 | 保留项目 action/ghost 等变体与尺寸；新增 tooltip/tooltipSide 和 unstyled 兼容入口，统一图标按钮提示并承接历史自定义布局。 |
| checkbox | shadcn@4.1.2 base-nova/checkbox | 已同步 | 1 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| collapsible | shadcn@4.1.2 base-nova/collapsible | 已同步 | 3 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| dialog | shadcn@4.1.2 base-nova/dialog | 已同步 | 21 | 新增 sm/md/lg/xl/workspace 尺寸和 DialogBody；限制视口高度并固定 Header/Footer。 |
| dropdown-menu | shadcn@4.1.2 base-nova/dropdown-menu | 已同步 | 1 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| file-type-icon | 本地扩展 | 已同步 | 5 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| input | shadcn@4.1.2 base-nova/input | 已同步 | 20 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| label | shadcn@4.1.2 base-nova/label | 已同步 | 21 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| loading-state | 本地扩展 | 已同步 | 10 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| progress | shadcn@4.1.2 base-nova/progress | 已同步 | 4 | 改用 Base UI Progress primitive，保留单一 value 与高度 className 的既有调用方式。 |
| radio-group | shadcn@4.1.2 base-nova/radio-group | 已同步 | 2 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| resizable | shadcn@4.1.2 base-nova/resizable | 已同步 | 3 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| scroll-area | shadcn@4.1.2 base-nova/scroll-area | 已同步 | 9 | 保留 hideScrollbar 兼容属性。 |
| select | shadcn@4.1.2 base-nova/select | 已同步 | 8 | 同步完整 Group/Label/Separator/滚动按钮接口，保留现有 Root/Trigger/Value API。 |
| separator | shadcn@4.1.2 base-nova/separator | 已同步 | 0 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| sonner | shadcn@4.1.2 base-nova/sonner | 已同步 | 1 | 不引入 next-themes；使用 system 主题、Lucide 图标和项目 toast class。 |
| switch | shadcn@4.1.2 base-nova/switch | 已同步 | 2 | 同步 Base UI 状态属性；默认关闭轨道使用 #e7e4db，开启轨道使用 #2d4739。 |
| tabs | shadcn@4.1.2 base-nova/tabs | 已同步 | 2 | 同步上游结构并接入项目主题 token；封装 Base UI Tabs Indicator，支持选中块平滑滑动。 |
| textarea | shadcn@4.1.2 base-nova/textarea | 已同步 | 10 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |
| tooltip | shadcn@4.1.2 base-nova/tooltip | 已同步 | 15 | 保留项目默认 delay 兼容参数；工作区可继续使用受控 open 保证单实例显示。 |
| truncated-text-tooltip | 本地扩展 | 已同步 | 8 | 同步上游结构并接入项目主题 token；保留既有业务 API。 |

## Dialog / AlertDialog

| 消费者 | 类型 | 状态 | 正常 | 禁用 | 加载 | 错误 | 长内容 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| src/App.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/purchase-subscription-dialog.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/purchase-subscription-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/recharge-dialog.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/recharge-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/dialogs/regenerate-key-dialog.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/account/tabs/wallet-tab.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/announcements/announcement-popup.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/auth/login-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/case/create-case-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/case/import-materials-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/chat/save-assistant-message-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/chat/tool-budget-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/editor/markdown-document-actions.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-book-setup.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-entry-edit-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-group-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-meta-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-ocr-mode-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/evidence/evidence-proof-item-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/layout/account-footer.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/layout/file-tree.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/layout/workspace-dialogs.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/memory/commit-to-memory-button.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/memory/memory-panel.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/ocr-cache/ocr-cache-panel.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/ocr-cache/ocr-cache-panel.tsx | AlertDialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/ocr-cache/ocr-cache-panel.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/timeline/timeline-event-edit-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |
| src/components/workflows/vip-required-dialog.tsx | Dialog | 已迁移 | 待处理 | 待处理 | 待处理 | 待处理 | 待处理 |

## 显式例外

- src/components/update/mandatory-update-dialog.tsx：强制升级不可关闭，需要专用 z-index、阻止 Esc，并在下载/安装期间持续锁定主应用。（已迁移）
- 原生交互控件：无例外。

## Windows 真机矩阵

- 默认窗口：待处理
- 640×520：待处理
- 125% 缩放：待处理

PHASE 1 只有在全部状态为“已真机验证”、矩阵完成且用户明确验收后才能结束；此前 `audit:ui:gate` 必须失败。
