# 猫头鹰桌面端发布 runbook

> 状态：操作手册（v0.7 — 2026-05-21 首次由 AI 代理端到端跑完 Windows-only patch 0.2.1→0.2.2）
> 落地工具：发版人（人工驱动或 AI 代理；当前 Windows-only patch 已可由代理全程执行,Mac 仍需打包机人工跑）
> 前置：客户端 updater 链路已就绪（`app/src-tauri/tauri.conf.json` 含 `plugins.updater` 段、`app/src/lib/updater.ts` 等已在 main 上），`api.zhenguo.ai` 的 `/api/v1/desktop/update-manifest` 端点已部署
> 本文件是**可执行手册**，按步骤复制命令即可完成一次发版；非规则文档
> 配套护栏：`app/scripts/release-preflight.mjs`（`npm run release:preflight`）；规则层依据 `AGENTS.md`（特别是 L99-111 本地 DMG 打包规则）
>
> **当前实际生产状态（2026-05-20）**：阿里云 OSS 尚未配置；Windows + macOS 升级包临时托管在 `api.zhenguo.ai` 服务器自身的 nginx 静态目录 `/var/www/zhenguo-updater/`；后端 admin POST 接口因签名格式校验 bug 暂不可用，发版录入只能直接 `INSERT` 到 DB。下文 §3 各步骤已根据当前现实改写；OSS 配齐后再按 §10 切换。
>
> **平台节奏**：Windows 与 macOS **完全解耦**——可以只发其中一台,也可以**先发一台事后补另一台**(DB 里 `desktop_releases` 表按 `(channel, version, target)` 三元组组织,每平台一行;缺失的平台客户端 manifest 返回 204)。0.1.2 即是这么走的:Windows 先发(版本号 bump 已合 main),后续 Mac 打包机就位后直接从 main 打包补 `darwin-aarch64` 行——**不需要新开 release 分支**,因为 bump commit 已在 main 上。

---

## 1. 适用范围与不适用范围

**适用**：

- 猫头鹰桌面端 `app/` 的 stable / beta 版本发布
- macOS aarch64（Apple Silicon）+ macOS x86_64（Intel，按需）+ Windows x86_64
- NSIS 安装包（Windows）+ DMG / .app.tar.gz（macOS）
- 通过 `api.zhenguo.ai` manifest + OSS 安装包托管的"在线升级"链路

**不适用**：

- Linux 客户端（未发布）
- 移动端
- 应急 hotfix 直接推送给特定单台机器（猫头鹰客户端不支持降级 / 精确推送，重大问题靠停发新版 + 下个版本修复）
- 完全脱机分发（如客户内网部署）

---

## 2. 一次性准备（首次发版前完成；以后无需重复）

下列 5 项由项目负责人一次性配置好，结果存入团队密码管理器。

### 2.1 minisign 签名密钥

UPD-P1 §2.1 已生成。打包机本地：

- 私钥：`~/.tauri/zhenguo_updater.key`（**永不入库**；macOS / Linux 打包机 + Windows 打包机各保留同一份）
- 私钥密码：团队密码管理器 → 条目 `tauri-updater-private-key-password`
- 公钥已写入 `app/src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`（已入库）

打包前需要在 shell 注入：

**macOS / Linux**：

```bash
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/zhenguo_updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='<密码>'
```

**Windows PowerShell**（持久化为用户级环境变量后，新开窗口自动生效）：

```powershell
[Environment]::SetEnvironmentVariable("TAURI_SIGNING_PRIVATE_KEY", (Get-Content $HOME\.tauri\zhenguo_updater.key -Raw), "User")
[Environment]::SetEnvironmentVariable("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "<密码>", "User")
```

### 2.2 安装包托管（**当前：服务器 nginx 静态目录；目标：阿里云 OSS**）

#### 2.2.A 当前生效（2026-05-16）：服务器 nginx 静态目录

`api.zhenguo.ai` 反代是 **nginx**（仓库里 `deploy/Caddyfile` 是没用上的示例）。已在 `/etc/nginx/sites-enabled/api.zhenguo.ai` 加了静态路由：

```nginx
location /static/updater/ {
    alias /var/www/zhenguo-updater/;
    autoindex off;
}
```

- 上传目录：`/var/www/zhenguo-updater/`（owner: ubuntu）
- 公网 URL 形式：`https://api.zhenguo.ai/static/updater/<filename>`
- 上传方式：`scp` 走 `zhenguoapi-155` 别名（凭证见 `/mnt/e/zhenguoapi/docs/server-ssh-passwordless-login.md`）
- 改 nginx 后必须 `sudo nginx -t` + `sudo systemctl reload nginx`；任何 `.bak` 文件**必须移出 `sites-enabled/`**，否则 nginx 会把它当作另一个 vhost 加载并报 conflicting server name

> **代价**：服务器扛全量下载流量，磁盘也吃这块；`/var/www/zhenguo-updater/` 不会自动清理旧版本，需要发版人按 §5.4 手动清理。

#### 2.2.B 长期目标：阿里云 OSS

迁移到 OSS 后下面这段才生效；当前 OSS bucket / ossutil 都未配。

| 项 | 值 |
| --- | --- |
| Endpoint | 由运维提供 |
| Bucket | `zhenguo-desktop`（建议专用 bucket，便于权限隔离） |
| Region | 由运维定 |
| Access Key / Secret | 团队密码管理器 → 条目 `oss-zhenguo-desktop` |
| ACL | bucket 级 `public-read`（manifest 之外的所有对象走 CDN） |

```bash
# macOS: brew install ossutil
# Windows: https://help.aliyun.com/zh/oss/developer-reference/install-ossutil
ossutil config -e <endpoint> -i <ak> -k <sk> -L CH
```

迁移步骤记在 §10。

### 2.3 admin api key（**首次需 bootstrap**）

`api.zhenguo.ai` 的管理员 api key。后端中间件支持两种凭证（任一即可）：

- `x-api-key: admin-<64hex>`（**推荐用这个**，长期稳定，可轮换）
- `Authorization: Bearer <jwt-token>`（适合一次性测试）

| 项 | 值 |
| --- | --- |
| 来源 | 首次必须由 bootstrap 流程生成（见下） |
| 存放 | 团队密码管理器 → 条目 `zhenguoapi-admin-token` |
| 注入方式 | 见 §3.7 录入时的 `x-api-key` header |
| 轮换 | 任何时候都可以走 `POST /api/v1/admin/settings/admin-api-key/regenerate`（已有旧 key 时） |

#### bootstrap（**仅首次**：DB 里 `settings` 表没有 `admin_api_key` row 时）

后端的 admin api key 生成端点本身就要 admin 鉴权，鸡生蛋。首次只能直接 upsert DB：

```bash
# 在打包机或任何能 ssh zhenguoapi-155 的机器上：
ADMIN_KEY="admin-$(openssl rand -hex 32)"
echo "Generated key (SAVE TO PASSWORD MANAGER NOW): $ADMIN_KEY"

ssh zhenguoapi-155 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
INSERT INTO settings(key, value, updated_at)
VALUES('admin_api_key', '$ADMIN_KEY', now())
ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()
RETURNING id\""

# 验证
curl -sS -o /dev/null -w "should be 200: %{http_code}\n" \
  -H "x-api-key: $ADMIN_KEY" \
  https://api.zhenguo.ai/api/v1/admin/desktop/releases
```

> DB 名是 **`sub2api`**（不是 `zhenguoapi` —— sub2api 时代留下的库名，从未改）。后端通过 unix socket peer auth 直连，不写 DB 凭据。

### 2.4 Windows 桥接环境

按 AGENTS.md「WSL 到 Windows 的桥接命令」段确认：

- Windows 侧 Rust 工具链：`C:\Users\Administrator\.cargo\bin\cargo.exe` 存在
- WSL 里 `npm run bridge:windows:tauri:build` 可正常运行（之前 P1 / P2 / P3 自测时已验证过即可）

### 2.5 macOS 打包机

- 推荐 Apple Silicon（M 系列）—— 默认产出 aarch64；x86_64 需要额外 target（`rustup target add x86_64-apple-darwin`，可选）
- 已 `npm install`、Xcode CLT 已装
- **首次配置(macOS 实测踩坑)**:
  - `~/.tauri/zhenguo_updater.key` 私钥需要从可信渠道(密码管理器 / 团队 1Password / U 盘)同步过来,**不要放在 git 工作区**;同步后 `chmod 600` 并设到 §2.1 环境变量
  - SSH 到 `zhenguoapi-155` 需要本机 `ssh-keygen -t ed25519 -f ~/.ssh/zhenguoapi_ed25519` 生成新 keypair → `ssh-copy-id -i ~/.ssh/zhenguoapi_ed25519.pub ubuntu@155.229.50.50` 上服务器 → `~/.ssh/config` 加 `Host zhenguoapi-155` 段(WSL 上的 `server-ssh-passwordless-login.md` 不适用于 macOS)
  - `jq` / `ossutil` macOS 默认没装,本地打 DMG 用不到,跑 preflight 时加 `--skip-tools` 跳过(OSS 上线后再 `brew install ossutil`)
  - 首次 `tauri build` 会下载 + 编译全部 Rust 依赖(~3-5 分钟),之后增量编译只要分钟级

### 2.6 发布前置检查脚本

本仓库提供一个只做检查、不上传、不写入后端的脚本：

```bash
cd /mnt/e/zhenguo/maotouying/app
npm run release:preflight -- --version 0.2.0
```

检查内容：

- 三处版本号一致：`package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml`
- Tauri bundle 配置仍是 `dmg` / `app` / `nsis`，且 `createUpdaterArtifacts=true`
- Windows NSIS 安装模式是 Tauri v2 schema 的 `currentUser`（即当前用户安装；不要写成 `perUser`）
- updater endpoint 包含 `{{target}}` / `{{arch}}` / `{{current_version}}`
- capabilities 包含 `updater:default` / `process:default`
- 签名环境变量、`jq` 等发布工具可用（OSS 未启用前 `ossutil` 不强求）

仅做代码配置巡检、不检查本机发布环境时可加：

```bash
npm run release:preflight -- --version 0.2.0 --skip-env --skip-tools
```

打包完成后检查产物路径：

```bash
npm run release:preflight -- --version 0.2.0 --artifacts --target mac-aarch64 --target windows-x64
```

---

## 3. 每次发版的标准流程

> **执行人**：项目负责人 或 经过授权的发版人
> **总耗时**：首次 ~60 分钟；熟练后 ~25 分钟
> **失败回滚**：任何一步失败，**不要继续往下**；按 §6 处理

发版过程会在 macOS 打包机 + Windows 打包机两侧分别执行；可以并行进行。

### 3.0 「榛果」→「猫头鹰」品牌迁移清单（一次性，跨平台逐个走）

> **进度**：
> - ✅ Windows 已完成（0.2.0 stable，2026-05-21）
> - ⏳ macOS 待做：在首个 maotouying macOS 版本发版前，让所有装有「榛果」.app 的 Mac 测试机按本节"步骤 2：macOS 卸载与清理"清理后再装新版。
>
> **完成所有平台迁移后**：删掉整个 §3.0，恢复 runbook 常态。
>
> 适用对象：所有装有「榛果」桌面端（任意 0.1.x 版本）的本地测试机
> 谁来做：每台测试机的使用者（按本节自助执行）
> 为什么不能用自动升级：bundle identifier 跨产品换了（`com.zhenguo.desktop` → `com.maotouying.desktop`）；Tauri updater 不识别这种切换，强行升级会留下错乱的 `/Applications/榛果.app`（macOS）或新旧并存（Windows）。

#### 升级前后会发生什么

**保留**：
- 案件文件夹（案件目录里的 `.zhenguo/case.json` 元数据格式未变，新版本直接打开老案件）
- 后端账号：登录邮箱、密码、API Key、VIP 会员状态、余额、订阅订单——这些都在 `api.zhenguo.ai` 上，与本地 app 无关

**会被重置**（**升级前先把第 1 步做完**）：
- 登录状态——需要在新 app 重新登录
- 各家 LLM 提供商的 API Key（GLM / MiniMax / DeepSeek）——新 app 读不到老的，需要重粘。OpenAI / Anthropic 走榛果网关 Key，登录后自动同步，不用手抄。
- 最近案件列表——重新「打开案件」选一遍
- 本地偏好（默认模型、上下文预算）

**界面变化**：应用名「榛果」→「猫头鹰」；窗口标题「猫头鹰 - ZhenGuo.ai」；macOS Dock / Windows 任务栏与开始菜单条目变为 maotouying。

#### 步骤 1：先抄 Provider Key（**关键，先做**）

打开老的「榛果」app → 设置 → API Keys，把你**自己申请的** Provider Key 复制到一个临时文件里：GLM、MiniMax、DeepSeek。OpenAI / Anthropic 那条不用抄。

#### 步骤 2：macOS 卸载与清理

```bash
osascript -e 'quit app "榛果"'    # 或 Cmd+Q；驻留则到「活动监视器」杀进程
rm -rf "/Applications/榛果.app"
rm -rf "$HOME/Library/Application Support/com.zhenguo.desktop"
rm -rf "$HOME/Library/Caches/com.zhenguo.desktop"
rm -rf "$HOME/Library/Preferences/com.zhenguo.desktop.plist"
rm -rf "$HOME/Library/WebKit/com.zhenguo.desktop"
rm -rf "$HOME/Library/HTTPStorages/com.zhenguo.desktop"
rm -rf "$HOME/Library/Logs/com.zhenguo.desktop"
rm -rf "$HOME/Library/Saved Application State/com.zhenguo.desktop.savedState"
```

**不要碰**：你案件目录下的 `.zhenguo/` 子目录（案件元数据，新 app 仍兼容）。例：`~/Documents/猫头鹰案件/张某继承案/.zhenguo/case.json` 保持原样。

#### 步骤 2（备选）：Windows 卸载与清理

```powershell
# 1. 关 app：系统托盘右键 → 退出；或任务管理器结束 zhenguo.exe
# 2. 设置 → 应用 → 已安装的应用 → 「榛果」→ 卸载（或控制面板 → 程序和功能）
# 3. 删残留
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\com.zhenguo.desktop" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:APPDATA\com.zhenguo.desktop"      -ErrorAction SilentlyContinue
```

#### 步骤 3：装新版

- macOS：双击 `maotouying_<version>_aarch64.dmg` → 把 `maotouying.app` 拖到 `/Applications`；首次启动若 Gatekeeper 拦"未识别开发者"，右键 → 打开 → 确认。
- Windows：运行 `maotouying_<version>_x64-setup.exe`；SmartScreen 拦"未知发布者"时点「更多信息 → 仍要运行」。默认装到 `%LOCALAPPDATA%\com.maotouying.desktop\`。

#### 步骤 4：装完后

1. 启动「猫头鹰」并用原邮箱密码登录——榛果网关 Key 自动同步
2. 设置 → API Keys → 把第 1 步抄出来的 GLM / MiniMax / DeepSeek 重新贴入
3. 设置 → 默认模型 → 重选一次
4. 欢迎页「打开案件」→ 选老案件文件夹 → 应能正常加载

若第 4 步报「所选目录不是猫头鹰案件目录」，说明该案件 `.zhenguo/case.json` 缺失，回报发版人定位。

#### 反馈回报

把以下信息回到测试群：平台 + OS 版本、老版本号、新版本安装是否一次成功、登录是否成功、老案件是否能打开、任何意外（崩溃 / 白屏 / 数据错位）。

#### 故障应急

- **新 app 白屏 / 显示榛果旧 UI**：老 WebView 缓存没清干净。把步骤 2 的清理命令再跑一遍（重点是 WebKit / EBWebView 目录），然后重启 app。
- **老案件打不开（明明 `.zhenguo/case.json` 在）**：把案件路径 + 报错截图发到测试群。
- **想回退到老 app**：卸载 + 删数据是不可逆的。回退需要发版人提供 v0.1.2 的 dmg / exe 装回去，**且本地数据不会自动恢复**——所以步骤 1 的 Provider Key 一定要先抄完。

### 3.1 决定本次版本号与发布通道

约定：

- 版本号格式 `MAJOR.MINOR.PATCH`，例如 `0.2.0`
- 通道：常规迭代发 `beta` → 验证后发 `stable`；紧急合规修复可直接 `stable`（**不推荐**，且必须经过 §3.8 灰度）

记录决定：

```
本次版本：     0.2.0
通道：         beta（首发）→ 灰度后切 stable
是否 mandatory：否（仅在严重安全/合规问题时开启；开启需走 §3.7 决策清单）
min_version：  保持上一次发布的下限值（如无强升需求，沿用旧值）
```

### 3.2 修改 3 处版本号（必须保持一致）

在 `E:\zhenguo\maotouying\app` 仓库新开分支 `release/0.2.0`：

```bash
cd /mnt/e/zhenguo/maotouying/app
git checkout main && git pull --ff-only
git checkout -b release/0.2.0
```

修改三处版本号（**三处必须严格一致**）：

| 文件 | 字段 |
| --- | --- |
| `src-tauri/tauri.conf.json` | `"version": "0.2.0"` |
| `src-tauri/Cargo.toml` | `[package] version = "0.2.0"` |
| `package.json` | `"version": "0.2.0"` |

执行：

```bash
# 同步 Cargo.lock 中 zhenguo 包的版本
cd src-tauri && cargo update -p zhenguo --offline 2>/dev/null || true
cd ..
git add src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock package.json
git commit -m "chore(release): bump version to 0.2.0"
```

> **WSL 环境注意**：WSL 里没有 cargo,需要显式调用 Windows 侧 cargo:
>
> ```bash
> /mnt/c/Users/Administrator/.cargo/bin/cargo.exe update -p zhenguo --offline
> ```
>
> 路径取自 AGENTS.md 「Rust 工具链显式绑定」段。AGENTS.md 已明确"Rust / Tauri 构建统一切到 Windows 侧执行",WSL 侧不需要再装 Linux cargo。

校验：

```bash
grep -E '"version"' src-tauri/tauri.conf.json
grep -E '^version' src-tauri/Cargo.toml
grep -E '"version"' package.json
# 三行都应是 "0.2.0"
npm run release:preflight -- --version 0.2.0 --skip-env --skip-tools
```

### 3.3 撰写 release notes

新建临时文件 `/tmp/zhenguo-release-notes-0.2.0.md`（不入库）：

```markdown
## 0.2.0 — 2026-05-16

### 新增
- xxx
- yyy

### 修复
- aaa
- bbb

### 升级说明
- 本次升级会自动重启，正在编辑的文档请提前保存
```

要求：

- 单语 zh-CN；面向最终用户
- 不提内部模块名、不写 commit hash
- 避免营销话术，列具体能力变化与修复点

### 3.4 macOS 打包

在 macOS 打包机上执行（按 AGENTS.md L99-111 的本地 DMG 打包规则）：

```bash
cd /path/to/maotouying/app
git checkout release/0.2.0 && git pull
npm install   # 仅在 deps 变化时跑

# 注入签名变量（每个新 shell 都要做一次；§2.1）
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/zhenguo_updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='<密码>'

# 检查签名变量和本机工具
npm run release:preflight -- --version 0.2.0

# 删旧产物
rm -f src-tauri/target/release/bundle/dmg/{榛果,zhenguo,maotouying}_*.dmg
rm -f src-tauri/target/release/bundle/macos/{榛果,zhenguo,maotouying}.app.tar.gz*

# 打包（aarch64 优先）
npm run tauri -- build --bundles dmg,app --ci
```

macOS build 后跑 `npm run release:rename-bundles`(Windows 桥接已经自动跑;macOS 没有桥接所以手动跑一次)。当前 productName 已为 ASCII(`maotouying`),Tauri 直接输出 `maotouying_*.dmg`,该步骤通常为 no-op;仍保留是为了兼容历史分支中 productName 仍为 `榛果` 的情况。

```bash
npm run release:rename-bundles
```

**产物校验**(必须 4 个文件都在,**重命名后的 ASCII 名**):

```bash
ls -lh src-tauri/target/release/bundle/dmg/maotouying_0.2.0_aarch64.dmg
ls -lh src-tauri/target/release/bundle/macos/maotouying.app.tar.gz
ls -lh src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig
file src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig
# 期望:ASCII text;内容是 base64,首字符是 `dW50cnVzdGVk...`(base64 of "untrusted...")
```

按 AGENTS.md 的规则**挂载 DMG 抽查**:

```bash
mkdir -p /tmp/dmg-check
hdiutil attach -nobrowse -readonly src-tauri/target/release/bundle/dmg/maotouying_0.2.0_aarch64.dmg -mountpoint /tmp/dmg-check
plutil -p /tmp/dmg-check/maotouying.app/Contents/Info.plist | grep -E 'CFBundleIdentifier|CFBundleShortVersionString'
# 期望:identifier=com.maotouying.desktop, version=0.2.0
hdiutil detach /tmp/dmg-check
```

**x86_64**（如本次需要 Intel 支持）：

```bash
rustup target add x86_64-apple-darwin   # 一次性
npm run tauri -- build --bundles dmg,app --ci -- --target x86_64-apple-darwin
# 产物在 src-tauri/target/x86_64-apple-darwin/release/bundle/...
```

如果本次不发 x86_64，跳过；后端录入时也跳过该 target。

### 3.5 Windows 打包

在 WSL 桥接到 Windows 侧：

```bash
cd /mnt/e/zhenguo/maotouying/app
git checkout release/0.2.0 && git pull
# 签名变量已通过 §2.1 的 PowerShell 持久化到 Windows 用户级 env
npm run release:preflight -- --version 0.2.0

# 删旧产物
rm -rf src-tauri/target/release/bundle/nsis/

npm run bridge:windows:tauri:build
```

> Windows 桥接 `bridge:windows:tauri:build` 已经在 build 之后自动调用 `rename-bundles.mjs`,所以产物名会直接是 ASCII。

**产物校验**(必须 2 个文件都在,**ASCII 名**):

```bash
ls -lh src-tauri/target/release/bundle/nsis/maotouying_0.2.0_x64-setup.exe
ls -lh src-tauri/target/release/bundle/nsis/maotouying_0.2.0_x64-setup.exe.sig
# 确认没有 MSI 产物(应当不存在):
test ! -d src-tauri/target/release/bundle/msi/ && echo "OK: no MSI" || echo "ERROR: MSI 产物存在,检查 tauri.conf.json bundle.targets"
```

> **关于 Windows updater 产物格式**：`@tauri-apps/plugin-updater` v2.10+ 的 NSIS updater 直接用 `*-setup.exe` 本体作为升级包，**不再产出** `*.nsis.zip` 中间层；签名文件命名为 `*-setup.exe.sig`。manifest 的 `platforms["windows-x86_64"].url` 应直接指向 `-setup.exe`。

可选：在 Windows 主机双击 `*-setup.exe` 安装，确认：

- 安装到 `%LOCALAPPDATA%\com.maotouying.desktop\` 而非 `Program Files`（Tauri 配置值为 `currentUser`）
- **不弹 UAC**
- 启动后控制台无 updater 报错
- 关于与更新页显示版本号 `0.2.0`

### 3.6 上传安装包到服务器（**当前生效：scp 到 nginx 静态目录**）

> **本节是当前真实流程**。OSS 上线后改用 §10 的命令；URL 前缀也会换。

> **硬规则：已 published 版本不可原位覆盖**。如果 DB 中已 `published=true` 的 `(channel, version, target)` 行对应的 setup.exe / .sig 被服务器侧 scp 覆盖，但 DB 中 `signature` 字段未同步刷新，updater 会因签名失配全面拒绝升级。当前流水线没有自动一致性校验。需要替换已发布版本的安装包内容时（如刷 logo、补 hotfix）**只能 bump 一个 patch 版本号**（如 0.2.0 → 0.2.1）走完整流程，而不是原位修改服务器文件。0.2.1 即是因为 0.2.0 已 published 后想换 logo，被迫 bump 到 0.2.1 重发。

产物文件名已经是 ASCII(由 `rename-bundles.mjs` 处理,Windows 桥接自动跑,macOS 手动跑;见 §3.4 / §3.5)。但 macOS 的 `.app.tar.gz` 因为没有版本号,scp 时要把版本号补到目标文件名里:

```bash
cd /mnt/e/zhenguo/maotouying/app
VERSION=0.2.0

# Windows x86_64(首装包 + updater 升级包同一个 .exe;产物已是 ASCII 名,直接传)
scp src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe \
    zhenguoapi-155:/var/www/zhenguo-updater/
scp src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig \
    zhenguoapi-155:/var/www/zhenguo-updater/

# macOS aarch64(.app.tar.gz 没有版本号,scp 时补上)
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz \
    zhenguoapi-155:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig \
    zhenguoapi-155:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz.sig

# macOS x86_64(如有)
# scp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/maotouying.app.tar.gz \
#     zhenguoapi-155:/var/www/zhenguo-updater/maotouying_${VERSION}_x64.app.tar.gz
# scp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/maotouying.app.tar.gz.sig \
#     zhenguoapi-155:/var/www/zhenguo-updater/maotouying_${VERSION}_x64.app.tar.gz.sig

# macOS DMG 暂不挂在静态目录(updater 不用;用户直装走官网下载链接,OSS 上线后再说)
```

校验公网可下载：

```bash
ssh zhenguoapi-155 'ls -lh /var/www/zhenguo-updater/'

curl -sI "https://api.zhenguo.ai/static/updater/maotouying_${VERSION}_x64-setup.exe" | head -3
# 期望第一行：HTTP/1.1 200 OK
curl -fsS "https://api.zhenguo.ai/static/updater/maotouying_${VERSION}_x64-setup.exe.sig" | head -c 80
# 期望开头：dW50cnVzdGVkIGNvbW1lbnQ6...（base64-encoded "untrusted comment:..."）
```

> **未来当一个版本太老时**，可以 `ssh zhenguoapi-155 'sudo rm /var/www/zhenguo-updater/maotouying_<old>*'` 清理。当前没有自动清理。

### 3.7 录入后端（**当前生效：直接 INSERT 到 DB**；admin POST 接口因 sig 校验 bug 暂不可用）

> **已知 backend bug**：`internal/service/desktop_release_service.go` 的 `normalizeCreateDesktopReleaseInput` 用 `strings.Contains(input.Signature, "untrusted comment:")` 校验签名，但 Tauri 输出的 `.sig` 是 **base64 编码的**（不含明文 "untrusted comment:"），所以 admin POST 一定 400。修法记在 §10。修好之前 **只能直接写 DB**。
>
> manifest GET 端点已经修过 target 归一化 bug（v0.3 部署时一并 hotfix），URL 用 `target=windows&arch=x86_64` 这种 OS-only 形式可正常匹配。

**target 字段约定**（写 DB 时用这个，对应客户端 `platforms` map 的 key）：

| OS / arch | DB target 值 |
| --- | --- |
| macOS Apple Silicon | `darwin-aarch64` |
| macOS Intel | `darwin-x86_64` |
| Windows x64 | `windows-x86_64` |

读签名 + 准备变量：

```bash
cd /mnt/e/zhenguo/maotouying/app
VERSION=0.2.0
CHANNEL=stable           # 首发若灰度，用 'beta'，但猫头鹰当前没 channel 切换 UI（§3.8），暂时统一发 stable
PUB_DATE_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)
URL_PREFIX="https://api.zhenguo.ai/static/updater"
NOTES=$(cat /tmp/zhenguo-release-notes-${VERSION}.md)

# mandatory / min_version：
# - 常规迭代：MANDATORY=false，MIN_VERSION='0.0.0'
# - 强升场景：MANDATORY=true，MIN_VERSION=$VERSION（拦住所有更老版本）—— 走 §4 决策清单
MANDATORY=false
MIN_VERSION='0.0.0'

SIG_WIN_X64=$(cat "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig")
# macOS(如本次发了):
# SIG_MAC_AARCH64=$(cat src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig)
# SIG_MAC_X64=$(cat src-tauri/target/x86_64-apple-darwin/release/bundle/macos/maotouying.app.tar.gz.sig)
```

INSERT 一到三条记录（每个发布的 target 一行;**首次只插,不 publish;全部插完一次性 UPDATE published=true**,避免客户端拿到半挂 manifest）:

> **关于多行 release notes 的 SQL 写法**:runbook 下面的内联 `psql -tAc "...$NOTES..."` 在 NOTES 含多行/单引号时容易踩 shell 转义雷。0.1.2 实测改用 SQL 文件 + ssh stdin pipe,更稳:
>
> ```bash
> NOTES=$(cat /tmp/zhenguo-release-notes-${VERSION}.md)
> SIG_WIN_X64=$(cat src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig)
> PUB_DATE_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)
> cat > /tmp/zhenguo-insert-${VERSION}.sql <<EOF
> INSERT INTO desktop_releases(channel, version, target, url, signature, notes, pub_date, min_version, mandatory, published, created_at, updated_at)
> VALUES('$CHANNEL', '$VERSION', 'windows-x86_64',
>        '$URL_PREFIX/maotouying_${VERSION}_x64-setup.exe',
>        '${SIG_WIN_X64}',
>        \$zg_notes\$${NOTES}\$zg_notes\$,
>        '${PUB_DATE_UTC}'::timestamptz, '$MIN_VERSION', $MANDATORY, false, now(), now())
> RETURNING id, channel, version, target, published;
> EOF
> ssh zhenguoapi-155 'sudo -u postgres psql -d sub2api -tA' < /tmp/zhenguo-insert-${VERSION}.sql
> ```
>
> 期望输出 `<id>|<channel>|<version>|<target>|f`(published 还是 false,等最后一次 UPDATE 切 true)。
>
> 备注:`could not change directory to "/home/ubuntu"` 是 `sudo -u postgres` 切用户后的良性警告,忽略即可(后端用 unix socket peer auth,不依赖 cwd)。

```bash
# Windows x86_64
ssh zhenguoapi-155 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
INSERT INTO desktop_releases(channel, version, target, url, signature, notes, pub_date, min_version, mandatory, published, created_at, updated_at)
VALUES('$CHANNEL', '$VERSION', 'windows-x86_64',
       '$URL_PREFIX/maotouying_${VERSION}_x64-setup.exe',
       '$SIG_WIN_X64',
       \$\$$NOTES\$\$,
       '$PUB_DATE_UTC'::timestamptz, '$MIN_VERSION', $MANDATORY, false, now(), now())
RETURNING id\""

# macOS aarch64（如有）：
# ssh zhenguoapi-155 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
# INSERT INTO desktop_releases(channel, version, target, url, signature, notes, pub_date, min_version, mandatory, published, created_at, updated_at)
# VALUES('$CHANNEL', '$VERSION', 'darwin-aarch64',
#        '$URL_PREFIX/maotouying_${VERSION}_aarch64.app.tar.gz',
#        '$SIG_MAC_AARCH64',
#        \$\$$NOTES\$\$,
#        '$PUB_DATE_UTC'::timestamptz, '$MIN_VERSION', $MANDATORY, false, now(), now())
# RETURNING id\""

# macOS x86_64（如有）：同上把 target 换成 darwin-x86_64

# 全部插完后一次性 publish：
ssh zhenguoapi-155 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
UPDATE desktop_releases SET published=true, updated_at=now()
WHERE channel='$CHANNEL' AND version='$VERSION'
RETURNING id, target, published\""
```

> **补发场景(同 channel+version 已有其它 target 在线)**:UPDATE 的 WHERE 必须**收窄到本次新插的 target**,避免误改已 published 行的 `updated_at`(实际不会改 published,但会污染审计字段):
>
> ```bash
> ssh zhenguoapi-155 "sudo -u postgres psql -d sub2api -tAc \"
> UPDATE desktop_releases SET published=true, updated_at=now()
> WHERE channel='$CHANNEL' AND version='$VERSION' AND target='darwin-aarch64'
> RETURNING id, target, published\""
> ```
>
> macOS 0.1.2 补发就是这么走的(Windows 0.1.2 已 published,只 publish 新插的 darwin-aarch64)。

校验 manifest 已生效（**模拟 Tauri 客户端实际发的 URL**）：

```bash
# Windows
curl -s "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=windows&arch=x86_64&current=0.0.0" | python3 -m json.tool
# 期望：version=0.2.0、platforms.windows-x86_64 完整

# macOS aarch64（如有）
curl -s "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=darwin&arch=aarch64&current=0.0.0" | python3 -m json.tool
# 期望：version=0.2.0、platforms.darwin-aarch64 完整
```

> **重点**：客户端 `{{target}}` 替换成的是 OS-only（`windows`/`darwin`/`linux`），不是 `windows-x86_64` —— v0.2 runbook 在这里写错了。后端 v0.3 hotfix 后会拿 OS-only target + `arch` query 拼回 `windows-x86_64` 查 DB。

### 3.8 灰度（beta → stable）

**首发 beta**：

- 直接录入到 `channel=beta`（§3.7 已完成）
- 通知 5-10 个内部测试账号"自行将客户端打到 beta channel"

> 当前猫头鹰客户端**未提供 channel 切换 UI**（outline §2.2 范围外）。本期 beta 灰度通过以下方式之一：
> - **方式 A（推荐）**：临时让测试账号修改本地 `tauri.conf.json` 的 endpoint，加上 `&channel=beta`（开发版可做；prod 不能改）
> - **方式 B**：后端在 `update-manifest` 端点支持基于用户 ID 的 channel 路由（需要 P4 增量改造；本期不做）
> - **方式 C**：另外打一个 `channel=beta` 嵌入的预发包，发给内部账号

方式 A / C 都需要测试账号配合，简单粗暴；适合首期 N 次发版。后续若 beta 频繁可考虑方式 B。

**观察 24-48 小时**：

- 无客户端崩溃报告
- 测试账号反馈正常使用
- 服务端日志无 `update-manifest` 异常

**切 stable**：

复制 §3.7 全部步骤，把 `CHANNEL` 改为 `stable` 重做一次（重新 POST 三条记录到 stable channel，再 publish）。

> 不要在数据库里直接把 beta 记录改成 stable —— 失去 channel 隔离，且未来回查发布历史会混乱。

### 3.9 端到端联调验证（每次必跑）

不依赖真实用户反馈，发版后立即跑下面 5 条用例。

**用例 1：常规升级链路**

1. 准备一台装有 v0.1.0（或更老）的客户端（macOS / Windows 各一台）
2. 启动 → 5 秒内角落 Toast 出现：「发现新版本 0.2.0，可在「设置 → 关于与更新」中安装」
3. 进入设置 → 关于与更新 → 看到版本号、release notes、下载按钮
4. 点「下载并重启」→ 进度条增长 → 应用自动重启 → 关于页版本号变为 `0.2.0`

**用例 2：签名失败保护**

1. 在 OSS 把某个 `.sig` 文件**改一个字节**
2. 客户端再次点下载 → 应触发 minisign 校验失败，UI 走 error 分支
3. 验证完**立刻把 sig 还原**（重新 ossutil cp 覆盖）

**用例 3：强制升级拦截**

1. （需另起一次发版，例如 0.2.1，且 `mandatory=true, min_version=0.2.1`）
2. 装回 v0.2.0 → 启动 5 秒后**全屏拦截 Dialog** 出现
3. 按 ESC、点拦截外暗色区域 → 都无效
4. 点「下载并重启」→ 自动升级；不允许跳过

**用例 4：已是最新版本**

1. 在 v0.2.0 客户端再启动 → 后端返回 204
2. 启动 Toast **不出现**
3. 进设置 → 关于与更新 → 点检查更新 → 显示「已是最新版本」+ Toast 成功提示

> **校验时务必用 GET 不要用 HEAD**:后端用 `net/http` 返回 204 No Content,但 `curl -sI`(HEAD)会看到 **404** —— Go HTTP 框架默认 HEAD 行为与 GET 不一致,但客户端 Tauri reqwest 永远走 GET,所以是良性的。手动验证时用 `curl -s -o /dev/null -w "%{http_code}\n" "<url>"`:
>
> ```bash
> curl -s -o /dev/null -w "HTTP %{http_code}\n" \
>   "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=darwin&arch=aarch64&current=0.1.2"
> # 期望:HTTP 204
> ```

**用例 5：断网容错**

1. 拔网 / 防火墙阻断 `api.zhenguo.ai` → 启动 5 秒后**无任何打扰**（控制台 warn 可见）
2. 进设置 → 检查更新 → error 分支显示「检查失败：...」+ 重试按钮
3. mandatory 拦截态下断网（用例 3 复用）→ Dialog 仍挡，按重试显示重试 UI（合理）

5 条全过 = 本次发版闭环验证通过。

### 3.10 收尾

```bash
# 在本仓库的 release 分支
git push origin release/0.2.0
gh pr create --title "release: 0.2.0" --body "..."

# 用户合并后打 tag
git checkout main && git pull
git tag -a v0.2.0 -m "Release 0.2.0" && git push origin v0.2.0
```

> **WSL 环境注意**:WSL 里 `git push` 默认会因为 HTTPS remote + 没有 Linux 侧凭证报 `could not read Username for 'https://github.com'`。改用 Windows git 复用 Windows Credential Manager 凭证:
>
> ```bash
> git.exe -C "$(wslpath -w /mnt/e/zhenguo/maotouying)" push origin main
> git.exe -C "$(wslpath -w /mnt/e/zhenguo/maotouying)" push origin v0.2.0
> ```
>
> 其他 git 操作(commit/diff/status 等)仍走 WSL 侧 `git`,只有需要远端凭证的 push/fetch-authenticated remote 需要切到 `git.exe`。
>
> **简化路径(实操常用)**:若没有外审需求,可以直接 fast-forward main + 直接 push,跳过 PR 一步:
>
> ```bash
> git checkout main && git merge --ff-only release/0.2.0
> git tag -a v0.2.0 -m "Release 0.2.0"
> git.exe -C "$(wslpath -w /mnt/e/zhenguo/maotouying)" push origin main
> git.exe -C "$(wslpath -w /mnt/e/zhenguo/maotouying)" push origin v0.2.0
> ```
>
> 0.1.1 / 0.1.2 都是这么走的。

**对外公告**（短消息 + 官网）：

- 新版本号 + 主要变化
- 提醒"应用启动后会自动检查更新"
- 首次安装用户的下载链接（当前阶段）：
  - Windows：`https://api.zhenguo.ai/static/updater/maotouying_<version>_x64-setup.exe`
  - macOS：DMG 暂不挂在公网静态目录，按团队当下约定走（OSS 上线后改用 OSS 链接）

---

## 4. 强制升级（mandatory）的决策清单

`mandatory=true` 是高危开关，只在以下场景启用，且**必须经过 beta 灰度**：

- ✅ 严重安全漏洞（数据泄露、远程代码执行）
- ✅ 法律 / 合规要求（如 PII 处理变更）
- ✅ 前后端协议彻底不兼容，老客户端会发起破坏性请求
- ❌ 一般功能升级
- ❌ "我们想推大家都升级"
- ❌ 商业活动 / 营销

启用前确认：

- [ ] 已通过 §3.8 beta 灰度 24-48h，零崩溃 / 用户投诉
- [ ] `min_version` 设置正确（应当 = 本次 `version`，挡住所有更老版本）
- [ ] 已准备客服话术应对"必须更新"的用户疑问
- [ ] 已通知运维：可能引发短时间内大批客户端同时下载，确认 OSS / CDN 带宽

---

## 5. 应急停升 / 限制 / 清理

发版后发现新版本严重问题（例如启动崩溃）：

### 5.1 立即停止新用户升级（**当前生效：直接 UPDATE DB**）

```bash
ssh zhenguoapi-155 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
UPDATE desktop_releases SET published=false, updated_at=now()
WHERE channel='stable' AND version='0.2.0'
RETURNING id, target, published\""
```

效果：

- 未升级的客户端 `check()` 拿到 204（认为已是最新），不再升级
- **已升级的客户端无法回滚**（猫头鹰不支持降级；§8 已知边界）

> admin POST sig 校验 bug 修好后，可改回 `curl -X PATCH /api/v1/admin/desktop/releases/$ID/publish -d '{"published": false}'`。

### 5.2 紧急修复

24 小时内出新版本 `0.2.1`，按 §3 完整流程发版；若问题非常严重，新版本可以带 `mandatory=true` 拉所有 0.2.0 用户升级。

### 5.3 服务器静态目录文件丢失 / 链路坏

- 若 `/var/www/zhenguo-updater/` 下文件被删但 DB 还在指向 → 客户端下载 404 → UI error 分支
- 解决：重新 `scp` 补文件；或 §5.1 停发该版本
- 如果整个 nginx 路由出问题：`ssh zhenguoapi-155 'sudo nginx -t && sudo systemctl reload nginx'` 排查；vhost 在 `/etc/nginx/sites-enabled/api.zhenguo.ai`，备份在 `/home/ubuntu/api.zhenguo.ai.bak.<date>`

### 5.4 清理服务器旧版本（手动）

`/var/www/zhenguo-updater/` 不会自动清理。建议每发 3-5 个版本清理一次旧的：

```bash
ssh zhenguoapi-155 'ls -lh /var/www/zhenguo-updater/ | sort'
# 选定要删的版本号
ssh zhenguoapi-155 'sudo rm /var/www/zhenguo-updater/maotouying_0.1.0_*'
```

> 删除前确认 DB 里对应版本已经 `published=false` 且没有客户端会去拿（旧版本一般是被新版本覆盖过的，没有客户端会回头）。

---

## 6. Pre-release / Post-release 检查清单

打印此清单在发版前后逐项打勾。

### Pre-release（§3.2 之前）

- [ ] release 分支基于最新 main
- [ ] CI 全绿（typecheck + build + tests）
- [ ] release notes 草稿已 review
- [ ] 上一次版本号已确认（避免版本号倒退）
- [ ] mandatory 决定有明确依据（若为 true）
- [ ] `ssh zhenguoapi-155 echo ok` 通；服务器 `/var/www/zhenguo-updater/` 可写（OSS 上线后改：bucket 可写、ossutil 已 config）
- [ ] admin api key 在密码管理器里且能调通（`curl -H "x-api-key: ..." https://api.zhenguo.ai/api/v1/admin/desktop/releases` 应 200）

### Post-release（§3.9 之前）

- [ ] 三处 version 一致
- [ ] macOS aarch64 4 个产物齐全（dmg + app.tar.gz + .sig）
- [ ] Windows NSIS 2 个产物齐全（`-setup.exe` + `-setup.exe.sig`）
- [ ] 服务器 `/var/www/zhenguo-updater/` 至少 2 个文件已传（Windows: setup.exe + sig），HTTP 200 可下载
- [ ] DB 三个 target INSERT 成功（首次先 published=false）
- [ ] DB 三个 target UPDATE published=true 已切
- [ ] manifest curl 返回 200 + 完整 platforms（**用 `target=windows&arch=x86_64` 这种 OS-only URL，模拟 Tauri 实际请求**）
- [ ] §3.9 五条用例全通过（用例 1 / 4 必跑；2 / 3 / 5 推荐）
- [ ] git tag 已打、PR 已合并
- [ ] 对外公告已发

---

## 7. 常见错误与排查

| 现象 | 可能原因 | 排查 |
| --- | --- | --- |
| `tauri build` 报 "no signing private key" | §2.1 环境变量未注入 | `echo $TAURI_SIGNING_PRIVATE_KEY \| head -c 20` 应非空 |
| `tauri build` 报 "wrong password" | 密码错或私钥内容错 | 用 `minisign -V` 单独验证私钥；或重新 `npx @tauri-apps/cli signer generate` 再发新公钥 |
| Windows 产物缺 `-setup.exe.sig` | `createUpdaterArtifacts: true` 未生效 / 私钥环境变量未注入 | 检查 `tauri.conf.json` bundle 段；从 WSL 桥接打包时确认 `windows-build.ps1` 的 `Hydrate-TauriSigningEnv` 把 `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]` 从 User scope 注入了进程 |
| 静态目录公网 404 | scp 路径写错 / nginx 没 reload | `ssh zhenguoapi-155 'ls /var/www/zhenguo-updater/'` 看文件是否到位；`sudo nginx -t && sudo systemctl reload nginx`；确认 `/etc/nginx/sites-enabled/` 没残留 `.bak` 文件 |
| admin POST `desktop/releases` 返回 400 `field=signature` | **后端未修的 bug**：`strings.Contains(input.Signature, "untrusted comment:")` 拒 base64 sig | 当前只能直接 INSERT DB（§3.7）；fix 见 §10 |
| manifest 端点 204（其实有版本） | **多见**：URL 用了 `target=windows-x86_64`（runbook v0.2 的写法），但 Tauri 实际发 `target=windows`；DB 没匹配记录 | 用 `target=windows&arch=x86_64` 测；后端 v0.3 已 hotfix 归一化，若仍 204 检查后端版本是否 < v0.3 |
| 客户端 admin 401 | 旧 admin token / 没拿对 header | 用 `x-api-key: admin-...`（§2.3）而非 `Authorization: Bearer`；旧的 JWT 会过期 |
| 客户端升级后启动空白 | DMG 与已安装 app 不一致 / CSP 错 | 按 AGENTS.md L110 比对 `CFBundleIdentifier`、前端入口文件名、CSP 中 `ipc:` 是否在 |
| 客户端 "Failed to verify signature" | 1) pubkey ≠ 签名所用 privkey；2) `.sig` 文件污染 | `tauri.conf.json` pubkey 与本次打包用的私钥必须配对；旧客户端 baked 的 pubkey 也得对得上；scp / 编辑器是否动过文件 |
| 启动 5s 后 Toast 不出现，"上次检查"也没更新 | 客户端不是 production 包 | UPD-P3 启动检查有 `import.meta.env.PROD` 守卫；`tauri dev` 模式不会触发 |
| Toast 不出现，但"上次检查"显示了刚才的时间，且"已是最新" | 客户端实际接收 204；可能 1) 当前装的本来就是最新版本；2) 后端 manifest 真返回 204；3) 客户端进程内存缓存 | 在测试机用 `curl.exe` 模拟同样 URL 看后端实际响应；任务管理器 kill 所有 zhenguo / 榛果 / maotouying 进程后再启动 |
| 测试机走代理（V2RayN TUN 等） | 一般不影响（curl 通则 Tauri reqwest 也通） | 如怀疑可临时关代理重测；TUN 模式对所有应用一视同仁 |

---

## 8. 已知边界

- **无客户端 channel 切换 UI**：beta 灰度依赖测试账号配合（§3.8）
- **不支持降级 / 单机回滚**：出问题靠停发 + 下个版本修复
- **不支持增量更新**：每次升级下载完整包（macOS ~80MB / Windows ~120MB 量级）
- **不支持后台静默升级**：用户必须点「下载并重启」；relaunch 会重启窗口
- **macOS 公证未做**：首次 DMG 安装会被 Gatekeeper 拦"未识别开发者"；用户需右键打开。Apple Developer ID 公证是单独议题
- **Windows 不签名**：NSIS 安装包未做 EV 代码签名，SmartScreen 可能拦"未知发布者"；用户需点击"更多信息 → 仍要运行"
- **MSI → NSIS 切换的存量用户**：UPD-P6 处理；首版 NSIS 发布前必须先完成 P6 引导

---

## 9. 修订历史

- **v0.7(2026-05-21)**:Windows-only patch 0.2.1 → 0.2.2(修 chat 工作流"查看完整时间线"在 Mac 端假死、Windows 端延迟)。**首次完全由 AI 代理端到端跑完发版链路**:fix → commit → bump → tag → push → `bridge:windows:tauri:build` → scp → INSERT/UPDATE DB → manifest 校验。结论:
  - 只要 Windows 用户级 env 已注入 `TAURI_SIGNING_PRIVATE_KEY`(+密码)、本机 SSH 已能免密到 `zhenguoapi-155`,Windows-only patch 的全部 §3.x 步骤都能由代理驱动,无人工介入点。**§3.9 客户端实测仍必须人工**,这是流程缺陷不是代理能力缺陷。
  - 头部"落地工具"行同步从"人工执行;不通过 Codex"放宽到"人工驱动或 AI 代理"。
  - **遗留 follow-up**:`release-preflight.mjs` 仍把 `ossutil` 列为 error 级缺失,而当前流程根本不用 OSS(v0.3 起就是 nginx 静态目录)。每次都靠 `--skip-tools` 绕过,既不优雅也容易遮蔽真问题。建议 preflight 把 ossutil 改成 warning 或加 `--no-oss` flag —— 已记到 §10.6。
  - **复盘 bug 本身的可推广教训**:`FilePreview` 在仓库里有 5 个调用点(preview-panel / evidence-book-panel / draft-editor / markdown-editor / timeline-panel),前 4 个都有 binary 类型守卫,只有 timeline-panel 漏了 → 直接调 `readFile(pdf)` 触发 Rust 端 `pdf-extract` 全文提取 + 大字符串过 IPC → Mac WKWebView 主线程冻结、Windows WebView2 转圈。下次新增 FilePreview 调用方必须核对 binary 短路。
- **v0.6（2026-05-21）**：Windows-only patch 0.2.0 → 0.2.1（刷新 logo + 用 NSIS installerHooks 把 Start Menu / Apps & features 显示名改为「猫头鹰助手」，安装包文件名与安装目录仍保留 ASCII `maotouying`）。新增内容：
  - §3.6 加硬规则"已 published 版本不可原位覆盖"。本次首次发现这条边界：服务器上 0.2.0 的 setup.exe 想换内容，但 DB 已 published 该行；如果只覆盖文件不改 DB signature，updater 会全面验签失败 → 唯一安全做法是 bump patch 重发。
  - 资源嵌入时间戳对账：`icons/icon.ico.mtime` 必须早于 `setup.exe.mtime`，否则说明本次构建用的是旧 icons。本次首构建命中 icons (14:30) 晚于 setup.exe (14:27) 3 分钟，差点放过去。
  - NSIS installerHooks (`bundle.windows.nsis.installerHooks`) 的覆盖能力：能改 Start Menu 快捷方式、Apps & features DisplayName、静默/被动安装的桌面快捷方式；**不能改** GUI 完成页"创建桌面快捷方式"勾选触发的桌面 `.lnk`（执行时机在 hook 之后），要彻底接管需要换成自定义 NSIS template。
- **v0.5(2026-05-20)**:同日补发 macOS 0.1.2 (Mac 打包机首跑 + Windows 0.1.2 在 stable channel 的同行补 `darwin-aarch64`)。流程也是零返工,但发现 macOS 侧环境与 WSL 侧差异比 v0.4 写的多:
  - §2.5 macOS 打包机加首次配置清单:私钥同步路径 / 用 ssh-copy-id 把本机 ed25519 公钥推到服务器 / `jq`+`ossutil` 默认没装(preflight 加 `--skip-tools`)
  - 首页"平台节奏"明确"先发一台 → 事后补另一台"的补发模式:版本号 bump commit 在 main 上后,补发方**不需要再开 release 分支**,直接从 main 打包就行
  - §3.7 加补发场景的 UPDATE 收窄 WHERE 提示(避免污染已 published 行的 `updated_at`)
  - §3.9 用例 4 标注校验**必须用 GET**(`curl -s -o /dev/null -w ...`),HEAD(`curl -sI`)会看到 404 —— 是 Go net/http 默认 HEAD 行为,与客户端实际请求路径无关
- **v0.4(2026-05-20)**:第二次实测,Windows 0.1.1 → 0.1.2(macOS 未跟进,留待 Mac 打包机到位)。整体流程零返工,但补了几个 WSL 环境的踩坑细节:
  - §3.2 加 WSL 下 `cargo update` 必须走 Windows cargo(`/mnt/c/Users/Administrator/.cargo/bin/cargo.exe`)的说明
  - §3.7 改推荐 SQL 文件 + `ssh ... psql < file` 的 stdin pipe 写法,避免 ssh + 内联 `psql -tAc "...$NOTES..."` 在多行 notes 下踩 shell 转义雷;并标注 `could not change directory to /home/ubuntu` 是良性警告
  - §3.10 加 WSL 下 `git push` 必须走 Windows git(`git.exe -C "$(wslpath -w ...)" push`)的说明,并记录"fast-forward + 直推 main + 直推 tag"是实测常用路径
  - 首页"平台节奏"小节明确 Windows / macOS 可以解耦发版(0.1.2 即是 Windows-only)
- **v0.3（2026-05-16）**：首次端到端实测（Windows 0.1.0 → 0.1.1）跑通后整体回写。
  - 标注当前生产真实状态：OSS 未配 / 用 nginx 静态目录顶；admin POST 不可用 / 用直 INSERT DB
  - 修正 §3.7 中 `target` 字段含义：客户端 URL `{{target}}` 是 OS-only，不是 platforms map 的 key
  - 加 admin api key bootstrap 流程（首次必须直 upsert DB 生成）
  - 把所有 OSS 路径改为 nginx 静态路径；上传文件名要求 ASCII（避免中文 percent-encode 兼容性）
  - 反代实际是 nginx 不是 Caddy（仓库 `deploy/Caddyfile` 是没用的示例）
  - DB 名是 `sub2api` 不是 `zhenguoapi`
  - 加 §10 后续 follow-up（修两个 backend bug + 切 OSS）
- **v0.2**：根据 outline §4 UPD-P5 的设计写的初稿，部分 §3.7 / §3.6 命令凭设计写但未实测，与实际不符
- **v0.1**：更早初稿

---

## 10. 后续 follow-up（按优先级）

> 本节列出下次发版前应该做的整改项，让 runbook 能从"绷带状态"回到设计状态。

### 10.1 修后端 admin POST 的 sig 校验 bug（**P1**）

`/mnt/e/zhenguoapi/backend/internal/service/desktop_release_service.go` 第 ~302 行：

```go
if !strings.Contains(input.Signature, "untrusted comment:") {
    return input, ErrDesktopReleaseInvalidInput.WithMetadata(map[string]string{"field": "signature"})
}
```

改成：

```go
// Tauri's .sig is base64-encoded; decode before checking the magic prefix.
if decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(input.Signature)); err != nil ||
    !strings.Contains(string(decoded), "untrusted comment:") {
    return input, ErrDesktopReleaseInvalidInput.WithMetadata(map[string]string{"field": "signature"})
}
```

修完 § 3.7 可以从直 INSERT DB 改回正经 admin curl POST + PATCH publish 流程。

### 10.2 切阿里云 OSS（**P2**，本节文件量明显增长后再做）

- 申请 / 创建 bucket（§2.2.B 已留好坑位）
- 同时保留 nginx 静态目录作为应急路由（不删除）
- 把 §3.6 改回 ossutil 上传；URL 前缀改成 `https://zhenguo-desktop.oss-<region>.aliyuncs.com/desktop/<channel>/<version>/...`
- 服务器静态目录可以渐进清理 §5.4

### 10.3 客户端 channel 切换 UI（**P3**）

当前所有客户端默认 stable，beta 灰度只能靠改本地 `tauri.conf.json` 或另打 channel 嵌入的预发包。如果未来 beta 要常态化运营，需要做 §3.8 方式 B（后端按用户 ID 路由）或在客户端开"加入 beta 通道"开关。

### 10.4 增加 backend handler 的回归测试

`internal/handler/desktop_update_handler_test.go` 当前的测试只覆盖 OS-arch 完整 target；v0.3 hotfix 加的 OS-only target 归一化没有 test case。补一个：

```go
// target=windows + arch=x86_64 应该 hit windows-x86_64 记录
```

### 10.5 把 v0.3 hotfix 推回 zhenguoapi 主分支

WSL 上做的 backend hotfix 已经直接 cross-compile 替换了生产 binary,但**源码改动没 commit**。下次 backend 任何更新都会把它带回去 —— 必须先在 zhenguoapi 仓库提 PR 合并 §10.1 / §10.4 的内容,再走正常发布流程。

文件改了:
- `/mnt/e/zhenguoapi/backend/internal/handler/desktop_update_handler.go`(target 归一化)

服务器旧 binary 备份在 `/opt/zhenguoapi/zhenguoapi.bak.20260516`,可回滚。

### 10.6 release-preflight 收编 ossutil 检查(**P3**)

`app/scripts/release-preflight.mjs:227-231` 把 `ossutil` 列为 error 级缺失,但当前流程根本不用 OSS(§3.6 用 nginx 静态目录;OSS 切换在 §10.2)。每次发版都得加 `--skip-tools` 绕过,既不优雅也会让其它**真正有用**的工具检查(jq、hdiutil、powershell.exe)被一并跳过。

两种修法二选一:

1. 把 ossutil 从 `errors` 降级到 `warnings`,jq/hdiutil/powershell 继续 error 级;或者
2. 加 `--no-oss` flag,默认开,§10.2 切 OSS 时再去掉。

修完以后 §3.x 的 `npm run release:preflight -- --version $V` 应该能不带任何 skip flag 通过。
