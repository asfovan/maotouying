# PHASE 1 — 主窗口壳层与文件工作区

## 当前状态

**批次 1-4 已于 2026-07-20 完成 Windows 真机验收，可以进入 PHASE 2；其余功能批次按所属 PHASE 延后验证。**

- 机器可读清单：`docs/development/ui-convergence-inventory.json`
- 人工检查表：`docs/development/ui-convergence-checklist.md`
- Windows 真机验收指南：`docs/development/ui-convergence-windows-guide.md`
- 静态门禁：`npm run audit:ui`
- 阶段切换门禁：`npm run audit:ui:gate`；未验证项目只有在机器清单登记目标 PHASE 与原因后才允许延后
- 2026-07-19 的账户、设置和壳层真机记录仅视为部分验证，不再代表 PHASE 1 已完成

## 阶段目标

将案件主窗口收敛为严格三栏：左侧单一菜单、中间案件工作区、右侧常驻文件树。引入父子级 Tab、每案件会话恢复和可持久化分栏，同时保持现有文件管理、编辑器、搜索、技能、AI 助手及法律工作流可用。

AI 助手在本阶段进入中间工作区单例 Tab；该形态现已确定为长期方案，原 PHASE 2 原生窗口方案已于 2026-07-27 退役。

## 上游与选型记录

同步时间：2026-07-20。

| 上游 | 固定版本 | 用途 | 项目处理 |
| --- | --- | --- | --- |
| `shadcn` | `4.1.2`，`base-nova` | 本地 UI 源码生成 | 使用 `npx shadcn@4.1.2 add tabs resizable --overwrite -y` 同步 Tabs 与 Resizable；业务层只从 `@/components/ui/*` 导入 |
| `bvaughn/react-resizable-panels` | `4.12.2` | Panel、Separator、键盘调整与布局回调 | 仅由 `@/components/ui/resizable` 直接导入；依赖声明固定为 `4.12.2` |
| `shadcn` Dropdown Menu | `4.1.2`，`base-nova` | 子 Tab 溢出与管理菜单 | 同步到本地 `@/components/ui/dropdown-menu`，用 Lucide 的 `Check` / `ChevronRight` 替换上游站点专用图标占位组件 |
| Blueprint `OverflowList` | `6.17.2` | 末端折叠、活动项提升与尺寸观察算法参考 | 仅精简改造算法思路，不引入 `@blueprintjs/core` 运行时；上游 Apache-2.0 许可证 |
| `react-pdf` | `10.4.1` | PDF 单页渲染与受控页码 | 延续现有依赖；主工作区通过共享文件标题栏把分页、指定页跳转和缩放控制合并到文件名栏，不引入第二套 PDF 查看器；上游 MIT 许可证 |
| PDF.js 默认查看器 | `5.4.296` | 指定页输入交互参考 | 复用 `react-pdf` 已依赖的 `pdfjs-dist`；参考其数字页码输入、总页数提示和提交语义，不复制完整查看器；上游 Apache-2.0 许可证 |
| Milkdown Crepe | `7.21.3` | Draft 与 Markdown 富编辑器 | 延续现有 MIT 依赖；保留上游 32px 菜单点击热区，将顶部工具栏、块操作柄和 `/` 菜单图标覆盖为 16px，并把内容强调、轮廓与选中色映射到项目中性主题 Token |

分栏候选方案、维护活跃度、许可证与社区规模对比见 `ui-refactor-master-outline.md`。结论继续使用项目既有的 `react-resizable-panels`，不引入 FlexLayout 或 Allotment。

上游地址：

- <https://github.com/shadcn-ui/ui>
- <https://github.com/bvaughn/react-resizable-panels>
- <https://github.com/palantir/blueprint>
- <https://github.com/wojtekmaj/react-pdf>
- <https://github.com/mozilla/pdf.js>
- <https://github.com/Milkdown/milkdown>

### 子 Tab 溢出方案对比

| 候选 | 固定版本 | 许可证 | 维护与社区 | 兼容性与结论 |
| --- | --- | --- | --- | --- |
| `rc-overflow` | `1.5.0` | MIT | Ant Design / react-component 体系，维护活跃、使用面广 | 能处理响应式折叠，但引入额外运行时与其集合测量抽象；本阶段不采用 |
| `react-overflow-list` | `0.5.0` | MIT | 包体小，但更新频率与社区规模较低 | API 简洁，活动 Tab 提升和固定案件总览仍需较多业务补丁；本阶段不采用 |
| Blueprint `OverflowList` | `6.17.2` | Apache-2.0 | Blueprint 主仓库持续维护，组件与测试成熟 | 末端折叠、尺寸观察思路最匹配；仅参考并精简为项目内纯算法，避免引入完整 Blueprint |

本地改造点：使用 `ResizeObserver` 读取左侧 90% Tab 区及自然宽度；先将全部 Tab 等比例压缩至 96px，再执行末端折叠；溢出时固定保留案件总览，并仅在渲染层提升活动 Tab，不修改 `WorkspaceSessionV1.tabs` 的持久化顺序。

### PDF 工具栏方案对比

| 候选 | 固定版本 | 许可证 | 维护与社区 | 兼容性与结论 |
| --- | --- | --- | --- | --- |
| `react-pdf` | `10.4.1` | MIT | 现有依赖，React 19 兼容且维护活跃 | 继续使用受控 `pageNumber`；以共享标题栏复用同一工具栏状态，改造最小 |
| PDF.js 默认查看器 | `5.4.296` | Apache-2.0 | 上游活跃、浏览器 PDF 查看器基础设施成熟 | 采用页码数字输入与总页数并列的交互思路；完整查看器体积和样式体系不适合直接接入 |
| `@react-pdf-viewer/page-navigation` | `3.12.0` | 商业许可证 | 功能完整，但 GitHub 仓库已归档 | 会引入第二套 PDF 状态、插件和样式体系，且许可证不符合当前直接采用条件，不引入 |

本地改造点：`PdfCanvasPreview` 继续独占 `pageNumber`、`numPages` 与 `zoom` 状态。主工作区通过共享文件标题栏插槽直接渲染同一控制组件，并紧邻“提取正文”；不使用跨滚动容器的 React Portal，避免滚动条拖动后的指针事件经过预览树。内嵌证据册等消费者仍显示原内部工具栏。页码输入在回车或失焦时提交，空值或非法值恢复当前页，越界值收敛到首尾页。

### Milkdown Crepe 主题适配

- 富编辑顶部工具栏、块操作柄和 `/` 插入菜单沿用上游 32px 点击热区，仅把 SVG 图标由 24px 覆盖为 16px；标题下拉箭头维持上游 16px。
- `--crepe-color-primary`、`--crepe-color-outline`、`--crepe-color-selected` 分别映射到 `--emphasis`、`--muted-foreground`、`--control-pressed`，避免项目浅色操作面 Token 被误用为正文强调色。
- 列表编号、项目符号、任务列表标记与引用块竖线显式使用中性前景色；覆盖限定在 `.zhenguo-milkdown-editor`，不影响只读 Markdown 渲染。
- 版本历史选择标记使用项目内 Lucide `Check` 和中性方形样式，保留原有最多选择两个版本及对比逻辑，不新增 Checkbox 运行时依赖。

## 项目改造点

### Resizable 与主窗口

- 官方 Resizable 包装保留 Panel、Group、Separator 原生属性，并从本地包装导出业务所需的布局与 Panel ref 类型。
- 主窗口三栏分别为带 18px 圆角、1px 低对比描边和轻阴影的独立浮动卡片，栏间使用 10px 透明可拖动间隙，不再显示贯穿窗口的分隔线。
- Group 使用鼠标 6px、触屏 24px 的最小命中区，Separator 保留键盘操作和中性焦点环；法律工作流内部兼容分栏仍使用中性 1px 分隔线。
- 左栏默认/最小/最大/折叠宽度分别为 208/208/320/52px；右栏展开态为 288/288/420px，隐藏态为 0px并同时隐藏右侧 Separator；中栏最小 320px。展开态和折叠/隐藏态分别使用固定的 `minSize` / `maxSize` 约束，不启用 Panel 的拖动自动折叠；Separator 只能把展开面板拖到 208px / 288px，折叠或隐藏只能通过主 Tab 按钮触发。
- 小于 852px 时通过 Panel ref 临时折叠两侧，不修改用户保存状态；恢复宽窗口后按持久化折叠状态展开或保持折叠。
- 删除手写 `mousemove`、像素宽度计算、旧全局功能侧栏及旧右侧 AI 面板。

### 工作区 Tab

- `WorkspaceTab` 分为功能单例和文件两类；案件总览固定、不可关闭。
- 文件使用标准化绝对路径生成稳定 id；Windows 盘符路径按不区分大小写去重。
- 父级区高 30px，选中 Tab 高 28px 并使用 `#FAF9F5`；左栏折叠按钮移至父 Tab 左侧，按钮为 28px、左边距 8px、与父 Tab 相距 20px，使父 Tab 从 56px 起始；右侧文件栏展开/折叠按钮位于父级区最右侧；案件名称不再显示图标。左下/右下通过凹形连续曲线接入同色工作区和子 Tab 底板。
- 子 Tab 区与主内容区组合为同一个 14px 圆角裁切容器；子区左上圆角结束后使用 14px 曲线接入父 Tab。父级曲线限制在父级区域内，不覆盖子 Tab 背景框的左上圆角。子 Tab 行固定为 40px，高度内垂直居中且不使用原生横向滚动。
- 子级 Tab 使用 12px 字体和统一语义图标；文件 Tab 复用彩色 `FileTypeIcon`。鼠标悬停或键盘聚焦 Tab 时通过 Tooltip 显示完整文件名/菜单名。关闭按钮绝对定位，仅在鼠标悬停或键盘焦点进入 Tab 时显示；非选中透明，悬停为 `#EBEAE4`，选中为 `#EEEEEA`。
- 子 Tab 行按 90% / 10% 分为 Tab 区和管理区。Tab 自然宽度最大 224px，空间不足时等比例压缩至最小 96px；仍不足时把末端项收入紧邻可见 Tab 的数量 Badge，右侧 `Ellipsis` 菜单提供“关闭全部”。
- 左菜单选中项使用不占布局的 1px 中性内描边与轻阴影，避免相邻边缘叠加；全局悬停色调整为 `#EBEAE4`。
- 文件切换和关闭沿用编辑器脏文件确认；取消后不新增、不激活或关闭 Tab。
- 文件子 Tab 激活时同步右侧案件文件选中项，路径比较兼容 Windows 大小写和斜杠差异，并自动展开选中文件的祖先目录；文件树选中项复用菜单选中描边、阴影和字重样式。
- 主工作区可提取正文的 PDF、DOCX、JPG/JPEG、PNG 将提取入口合并到文件名栏右侧；案件根目录 `exports/` 及其子目录只保留预览、PDF 分页缩放与关闭操作，不显示提取入口，其他同名路径不受影响。文件名与案件总览子 Tab 图标对齐，运行或失败时在下一行显示进度或错误。PDF 的上一页、下一页、指定页跳转和缩放控制也合并到同一行并紧邻提取入口；主工作区不再显示 PDF 独立控制行。主工作区移除原提取工具栏，法律工作流及编辑器内嵌预览继续保留。
- “关闭全部”只关闭可关闭 Tab，汇总脏文件后仅确认一次；取消保持全部状态不变，确认后一次性回退并激活案件总览。
- 搜索结果、生成稿、聊天卡片、脱敏结果和文件树统一调用 `openFileTab`。

### 会话与布局持久化

- `WorkspaceSessionV1` 按标准化案件路径保存在 Tauri Store；恢复时去重、校验绝对路径与文件存在性，并在活动项失效时回退案件总览。
- `PanelLayoutState` 保存三个 Panel 的百分比和左右折叠状态。
- 拖动或键盘调整只在 `onLayoutChanged` 的 `meta.isUserInteraction` 为真时保存；显式折叠按钮单独保存状态。
- 工作区与布局写入共享串行队列；切换案件和恢复新案件前先等待队列清空，避免旧案件的延迟写入覆盖新状态。

### 兼容容器与 Dialog

- 搜索、技能、工作流、OCR、公告及尚未分阶段重构的法律工作流，将原侧栏移入中间工作区内部兼容双栏，不形成第四个全局栏。
- AI 助手临时作为中间工作区单例 Tab；“问 AI”和运行技能先激活该 Tab。
- 账户与设置改为主窗口大型 Dialog；左侧账户入口在未登录时仍直接打开登录弹窗。

## 自动化覆盖

- Tab/路径去重与单例恢复。
- 关闭 Tab 的右邻优先、左邻回退。
- 缺失或非法文件清理与活动 Tab 回退。
- 不同案件会话隔离恢复。
- 面板百分比规范化与非法布局回退。
- 工作区保存队列的串行顺序。
- PHASE 1 验收前完成 UI 基础组件清单与迁移收口；Toast、Select 等全局组件不得无归属地延后到 PHASE 11。

## 验收命令

```bash
cd app
npm run audit:ui
npm run audit:ui:gate
npm run typecheck
npm test
npm run build
npm run bridge:windows:tauri:dev
```

真机检查采用 `ui-convergence-windows-guide.md` 的分批流程。批次 1-4 与默认窗口已完成；AI、OCR、工作流、证据册、时间线、文档脱敏、公告/更新以及最终最小窗口和 125% 缩放回归按清单登记的目标 PHASE 完成。

## 2026-07-19 壳层部分验证

以下记录在 UI 基础组件收口启动后只保留为壳层与账户/设置的部分验证；不得据此把 PHASE 1 标记为完成。

- `npm run typecheck`：通过。
- `npm test`：79 个测试文件、405 项测试通过。
- `npm run build`：通过；仅保留既有的大 chunk 提示。
- `npm run bridge:windows:tauri:dev`：Windows 原生 Vite、Cargo 与 `target\debug\zhenguo.exe` 启动成功，观察期间无应用运行时错误。
- 默认 1200×800：8px 外边距、两段 10px 间隙，左/中/右约为 208/668/288px；文档与 Body 宽度等于窗口内部宽度，无水平溢出。
- 640×521：后续规则调整后，左栏折叠为 52px、右栏完全隐藏为 0px，中间区域获得右栏及右侧间隙释放的空间；窗口不得产生水平溢出。
- 从窄窗恢复 1200×800：重新应用未被响应式折叠污染的布局，恢复约 208/668/288px。
- Windows 125% 的原始复核使用过 44px 右栏折叠态；后续规则已改为右栏 0px 完全隐藏，需按新布局重新做图形界面复核。
- 键盘：聚焦左 Separator 后使用方向键可调整左栏，反向调整可恢复原布局。
- 鼠标：拖动左 Separator 40px 时左栏约 208→248px，反向拖动后恢复约 208px。
- 显式折叠/隐藏：左栏为 208→52→208px；右栏为 288→0→288px，并同步隐藏/恢复右侧 Separator。
- Tab：搜索与 AI 助手保持单例；同一文件重复点击只保留一个文件 Tab；目录点击不新增 Tab；“问 AI”激活助手 Tab。
- Dialog：设置与账户均在主窗口显示大型 Dialog；设置 Dialog 实测约 1080×753px。

## 2026-07-20 UI 收口自动验证

- `npm run audit:ui`：通过；登记 23 个 UI 组件、30 个 Dialog/AlertDialog，未发现未登记原生控件、非法直接导入或交互控件 `title`。
- `npm run typecheck`：通过。
- `npm test`：84 个测试文件、451 项测试通过。
- `npm run build`：通过，生产构建产物生成成功。
- `npm run bridge:windows:tauri:dev`：Windows 原生 Vite、Cargo 与 `target\debug\zhenguo.exe` 启动成功；随后人工终止开发进程。
- `npm run audit:ui:gate`：按设计失败；23 个组件、30 个弹窗、150 个弹窗状态项、强制升级例外、Windows 三档矩阵与用户明确验收仍待完成。
- 本次只完成代码迁移、静态门禁和原生壳启动检查；未把任何项目伪标为“已真机验证”，PHASE 1 仍未完成。

## 2026-07-20 分批真机验收结论

- 用户明确确认 `ui-convergence-windows-guide.md` 批次 1-4 验收通过，并决定其余批次随所属 PHASE 验收。
- 21/23 个 UI 组件、15/30 个 Dialog/AlertDialog 和默认窗口已登记为“已真机验证”。
- Checkbox、无消费者 Separator、批次 5-8 弹窗、强制升级例外、640×520 与 Windows 125% 缩放均在 `deferredVerification` 登记了目标 PHASE 与原因。
- `npm run audit:ui:gate` 按分批门禁通过，允许开始 PHASE 2；所有延后项目必须在目标阶段完成前清零。
