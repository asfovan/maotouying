# AGENTS.md

> 本文件是仓库级规则的唯一权威来源,与用户当前对话指令共同构成执行依据。`docs/` 下内容仅作辅助笔记,不视为权威。`CLAUDE.md` 是历史入口指针,不承载规则。

## 项目定位

猫头鹰(MAOTOUYING)是 ZhenGuo.ai 旗下面向律师的本地优先 AI 工作台桌面应用。

- 目标用户:律师及法律从业者
- 核心场景:案件管理、材料处理、文书起草、AI 辅助办案

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳 | Tauri v2(Rust 后端) |
| 前端 | React 19 + TypeScript + Vite |
| UI | shadcn/ui + Tailwind CSS v4 |
| 状态管理 | Zustand |
| 持久化 | Tauri Store(配置);本地文件系统(案件数据) |
| 文档解析 | pdf-extract、docx-rs、calamine(Rust crate) |
| LLM | OpenAI / Anthropic 经 `api.zhenguo.ai` 中转;KIMI / MiniMax / DeepSeek / GLM 走各自官方 API(流式调用 + tool use) |

## 相关仓库

- `/home/asfos/repo/fengniao`(蜂鸟):后端 `api.zhenguo.ai` 源码(Go + Gin),作为 zhenguo.ai 榛果的子品牌存在。账户、鉴权、计费、邮件、LLM 路由与中转在这里。涉及登录/注册/找回密码/邮件模板/接口字段变更时,从这里查证。

## Git 与代理约定

- AI 代理(Codex / Claude)接到新任务时,先检查当前代码,在合理范围内直接落地修改
- 完成后做最小必要验证(类型检查 / 关键路径手测),再等待用户决定是否提交、合并、删分支
- 是否提交、合并、删除分支、推送、发版,**一律以用户当前指令为准**
- 遇到高风险歧义、需求冲突或明显超出当前任务边界,停下确认再继续

## 核心开发规则

### 不造轮子原则

贯穿整个开发过程的硬约束:

1. 需要新能力时,**先在 GitHub 上查找成熟的开源仓库**,不从零实现
2. 至少覆盖 2-3 个候选方案做对比(技术栈兼容性、维护活跃度、许可证、社区规模、需求匹配度)
3. 确定方案后基于仓库改造;优先级 **改造 > 薄封装 > 重写**
4. 基于第三方仓库改造时,记录上游版本与改造点

### LLM 登录、计费与工作流边界

- 所有工作流和 LLM 能力均要求猫头鹰账号已登录;登录用户可免费使用全部客户端功能,不设置 VIP、会员、订阅租约或付费功能门禁
- 所有模型调用必须统一进入 `@/lib/llm-client` 的 `streamChat`;业务代码禁止直接调用 `@/commands/llm` 或自行连接模型 Provider
- `streamChat` 必须在构造请求和启动传输前通过 `@/lib/llm-access` 重新断言当前登录状态;已经发出的单次模型流允许完成,每次新的调用都必须重新检查,不得为整段聊天或整个工作流缓存可跨调用复用的登录许可
- 榛果托管的 OpenAI/Anthropic 模型继续按账户余额计费,钱包、充值、用量记录和余额不足处理必须保留;GLM、MiniMax、DeepSeek 等用户自带 Key 的 Provider 不得误用榛果余额门禁
- 工作流统一通过 `@/lib/workflow-authorization` 检查登录、服务端目录已加载、对应工作流存在且 `enabled=true`,并为真实任务签发仅驻留内存的运行许可
- 工作流目录同时承担运营下线开关,取到远端目录后必须按 TTL 重新校准,不得整个会话只拉一次;目录拉取失败且无可用缓存时按"拿不到目录"提示联网,不得复用"正在加载"文案
- 登录与工作流授权被拒统一用 `LOGIN_REQUIRED` / `WORKFLOW_UNAVAILABLE`,语义是重试无用、必须中断当前任务;`PERMISSION_DENIED` 只表示操作系统文件权限、上游 403 等可恢复失败,必须作为工具错误回传给模型,禁止把两类合并成同一个判断
- 已签发的工作流运行许可必须绑定当前用户和工作流,任务结束、主动取消、退出登录、切换用户或应用重启时失效;目录配置变化由后续授权重新检查,不替代运行许可
- 时间线结构化源数据与证据册语义数据必须保留持久化层最终防御;任务内分批写入通过运行许可,入口外的人工写入按最新工作流授权重新检查
- `view`、`prepare`、`export` 仅用于查看本地既有数据、共享 OCR/派生缓存和确定性导出,不得借此修改证据绑定、匹配结果、人工页序或时间线事件等语义数据
- 聊天中的合同审查、时间线提取和文档脱敏只能由用户显式输入 `/contract`、`/timeline`、`/desensitize` 触发;普通聊天回合不得下发这三个工作流工具,禁止再用自然语言意图识别触发工作流
- 聊天斜杠命令是否开放由工作流目录的 `triggerable_in_chat` 决定,关闭后既不出现在命令菜单也不能手动输入触发;命令回合仍必须通过 `@/lib/workflow-authorization` 的执行授权,UI 层拦截不替代工具层检查

### 长文文件处理边界

- OCR、PDF 分页和统一文档解析继续复用现有 `document-text` / `commands/documents` 链路;业务功能禁止另建文件解析或 OCR 分页实现
- 任何要求完整读取单个文件并调用 LLM 的任务,必须通过 `@/lib/long-document` 执行分块、取消、重试、进度和完整性检查;业务模块只保留提示词、结果解析及领域合并逻辑
- `read_file` 只用于普通聊天的按需窗口读取,不得用于声称已完整覆盖超长文件;完整总结、全文抽取或全面分析使用 `run_batch_analysis(scope="file")` 或对应的专用全文工作流
- 新功能禁止自行新增固定字符切片循环;确需覆盖、并发或边界策略例外时,通过长文执行器参数声明并在测试中说明原因
- 全文任务失败、取消、文件指纹变化或任一必需分块不完整时不得保存或宣称完整结果;已有可恢复 checkpoint 可以保留部分进度,但状态必须保持为 partial

### 登录门禁与账号隔离边界

- 除登录、注册、找回密码和强制更新外,所有工作台页面与业务入口必须位于全屏认证门禁之后;业务组件禁止自行弹出登录窗口、等待登录后重放请求或重复实现登录判断
- 本机缓存会话允许离线进入;普通网络错误不得清除会话,只有刷新接口明确返回 401 才进入强制重新登录
- 认证状态变化必须统一停止聊天流、工具调用和后台任务并撤销工作流运行许可;主动退出登录前必须检查未保存文档
- 本地案件、最近案件和案件内文件仍归当前操作系统用户管理,不按猫头鹰账号隔离
- 模型配置、第三方 API Key、OCR 凭据、账户能力和工作流授权必须按猫头鹰用户 ID 隔离;LLM 配置持久化只能使用显式用户 ID 接口,不得恢复设备级固定凭据键
- 榛果API 的 OpenAI/Anthropic Key 来源为登录账户托管;GLM、MiniMax、DeepSeek 与百度 OCR 凭据来源为用户自带,业务层不得混淆两类凭据状态或静默切换默认模型

### 规则维护

- 规则新增、变更或废弃一律修改本文件
- 临时笔记可以放 `docs/`,但**不要把长期规则散落到临时文档**
- 若某份 `docs/` 中的内容需要成为硬规则,必须回写到本文件

### 图片读取规则

- 禁止以 base64 形式读取、转换、输出或粘贴任何图片文件内容(包括 `base64` 命令、`openssl base64`、脚本编码、data URL 等)
- 检查图片只能用文件路径、文件名、尺寸、格式、哈希、普通元数据工具,或支持图片输入的查看工具
- 生成或更新 Tauri 图标时使用文件路径传递图片,例如 `npm run tauri -- icon logo.png`,不通过 base64 中转

## 项目范围

本仓库长期维护的核心内容:

- `app/`:猫头鹰桌面端主源码(Tauri v2 + React 19),开发主战场
- `AGENTS.md`:仓库级规则
- `docs/release-runbook.md`:发版操作手册(每次发版按它走)
- `docs/macos-signing-notarization.md`:macOS Apple Developer ID 签名 + Apple Notary 公证接入手册(解决"文件已损坏";与 minisign updater 链路独立)
- `docs/`:纳入 Git 跟踪的文档区,不视为权威规则来源
- `source/`:基座工程与参考仓库,**非必要禁止读取**,以节省 token

## 开发命令

```bash
# 在 app/ 目录下执行
npm install
npm run tauri dev

# 重新生成 Tauri 图标(放好 logo.png 后)
npm run tauri -- icon logo.png

# WSL 到 Windows 的桥接
npm run bridge:windows:install
npm run bridge:windows:cargo:check
npm run bridge:windows:tauri:dev
npm run bridge:windows:tauri:build
```

## 当前仓库约定

- WSL 仅用于编辑、Codex、Claude 等代理协作
- Rust / Tauri 构建统一切到 Windows 侧执行
- Windows 原生环境优先使用标准命令:`npm run tauri dev` / `npm run tauri build`
- Rust 工具链显式绑定 Windows 路径:

```text
C:\Users\Administrator\.cargo\bin\cargo.exe
```
