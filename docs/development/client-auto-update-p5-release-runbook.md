# UPD-P5 — 首版发布 runbook + 端到端联调

> 状态：操作手册（v0.1）
> 上游：`docs/development/client-auto-update-outline.md` §4 UPD-P5
> 落地工具：发版人（人工执行；不通过 Codex）
> 前置：UPD-P1 / UPD-P2 / UPD-P3 已合并，UPD-P4 后端接口已部署到 `api.zhenguo.ai`
> 本文件是**可执行手册**，按步骤复制命令即可完成一次发版；非规则文档

---

## 1. 适用范围与不适用范围

**适用**：

- 榛果桌面端 `app/` 的 stable / beta 版本发布
- macOS aarch64（Apple Silicon）+ macOS x86_64（Intel，按需）+ Windows x86_64
- NSIS 安装包（Windows）+ DMG / .app.tar.gz（macOS）
- 通过 `api.zhenguo.ai` manifest + OSS 安装包托管的"在线升级"链路

**不适用**：

- Linux 客户端（未发布）
- 移动端
- 应急 hotfix 直接推送给特定单台机器（榛果客户端不支持降级 / 精确推送，重大问题靠停发新版 + 下个版本修复）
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

### 2.2 OSS 上传凭据

阿里云 OSS（或运维选定的 CDN）的 access key / bucket 信息：

| 项 | 值 |
| --- | --- |
| Endpoint | 由运维提供 |
| Bucket | `zhenguo-desktop`（建议专用 bucket，便于权限隔离） |
| Region | 由运维定 |
| Access Key / Secret | 团队密码管理器 → 条目 `oss-zhenguo-desktop` |
| ACL | bucket 级 `public-read`（manifest 之外的所有对象走 CDN） |

工具：用 `ossutil`（阿里云官方 CLI）即可。安装一次：

```bash
# macOS: brew install ossutil
# Windows: https://help.aliyun.com/zh/oss/developer-reference/install-ossutil
ossutil config -e <endpoint> -i <ak> -k <sk> -L CH
```

### 2.3 admin token

`api.zhenguo.ai` 的管理员 token（UPD-P4 admin 端点鉴权用）。

| 项 | 值 |
| --- | --- |
| 来源 | 后端管理员从管理后台生成 |
| 存放 | 团队密码管理器 → 条目 `zhenguoapi-admin-token` |
| 注入方式 | 见 §3.6 录入时的 curl Authorization header |

### 2.4 Windows 桥接环境

按 AGENTS.md「WSL 到 Windows 的桥接命令」段确认：

- Windows 侧 Rust 工具链：`C:\Users\Administrator\.cargo\bin\cargo.exe` 存在
- WSL 里 `npm run bridge:windows:tauri:build` 可正常运行（之前 P1 / P2 / P3 自测时已验证过即可）

### 2.5 macOS 打包机

- 推荐 Apple Silicon（M 系列）—— 默认产出 aarch64；x86_64 需要额外 target（`rustup target add x86_64-apple-darwin`，可选）
- 已 `npm install`、Xcode CLT 已装

### 2.6 发布前置检查脚本

本仓库提供一个只做检查、不上传、不写入后端的脚本：

```bash
cd /mnt/e/zhenguolawyer/app
npm run release:preflight -- --version 0.2.0
```

检查内容：

- 三处版本号一致：`package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml`
- Tauri bundle 配置仍是 `dmg` / `app` / `nsis`，且 `createUpdaterArtifacts=true`
- Windows NSIS 安装模式是 Tauri v2 schema 的 `currentUser`（即当前用户安装；不要写成 `perUser`）
- updater endpoint 包含 `{{target}}` / `{{arch}}` / `{{current_version}}`
- capabilities 包含 `updater:default` / `process:default`
- 签名环境变量、`jq`、`ossutil` 等发布工具可用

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

在 `E:\zhenguolawyer\app` 仓库新开分支 `release/0.2.0`：

```bash
cd /mnt/e/zhenguolawyer/app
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
cd /path/to/zhenguolawyer/app
git checkout release/0.2.0 && git pull
npm install   # 仅在 deps 变化时跑

# 注入签名变量（每个新 shell 都要做一次；§2.1）
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/zhenguo_updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='<密码>'

# 检查签名变量和本机工具
npm run release:preflight -- --version 0.2.0

# 删旧产物
rm -f src-tauri/target/release/bundle/dmg/榛果_*.dmg
rm -f src-tauri/target/release/bundle/macos/榛果.app.tar.gz*

# 打包（aarch64 优先）
npm run tauri -- build --bundles dmg,app --ci
```

**产物校验**（必须 4 个文件都在）：

```bash
ls -lh src-tauri/target/release/bundle/dmg/榛果_0.2.0_aarch64.dmg
ls -lh src-tauri/target/release/bundle/macos/榛果.app.tar.gz
ls -lh src-tauri/target/release/bundle/macos/榛果.app.tar.gz.sig
file src-tauri/target/release/bundle/macos/榛果.app.tar.gz.sig
# 期望：ASCII text；内容以 "untrusted comment: signature from minisign secret key" 开头
```

按 AGENTS.md L109 的规则**挂载 DMG 抽查**：

```bash
mkdir -p /tmp/dmg-check
hdiutil attach -nobrowse -readonly src-tauri/target/release/bundle/dmg/榛果_0.2.0_aarch64.dmg -mountpoint /tmp/dmg-check
plutil -p /tmp/dmg-check/榛果.app/Contents/Info.plist | grep -E 'CFBundleIdentifier|CFBundleShortVersionString'
# 期望：identifier=com.zhenguo.desktop, version=0.2.0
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
cd /mnt/e/zhenguolawyer/app
git checkout release/0.2.0 && git pull
# 签名变量已通过 §2.1 的 PowerShell 持久化到 Windows 用户级 env
npm run release:preflight -- --version 0.2.0

# 删旧产物
rm -rf src-tauri/target/release/bundle/nsis/

npm run bridge:windows:tauri:build
```

**产物校验**（必须 3 个文件都在）：

```bash
ls -lh src-tauri/target/release/bundle/nsis/榛果_0.2.0_x64-setup.exe
ls -lh src-tauri/target/release/bundle/nsis/榛果_0.2.0_x64-setup.nsis.zip
ls -lh src-tauri/target/release/bundle/nsis/榛果_0.2.0_x64-setup.nsis.zip.sig
# 确认没有 MSI 产物（应当不存在）：
test ! -d src-tauri/target/release/bundle/msi/ && echo "OK: no MSI" || echo "ERROR: MSI 产物存在，检查 tauri.conf.json bundle.targets"
```

可选：在 Windows 主机双击 `*-setup.exe` 安装，确认：

- 安装到 `%LOCALAPPDATA%\com.zhenguo.desktop\` 而非 `Program Files`（Tauri 配置值为 `currentUser`）
- **不弹 UAC**
- 启动后控制台无 updater 报错
- 关于与更新页显示版本号 `0.2.0`

### 3.6 上传 OSS

按 UPD-P4 §8 的命名约定：`desktop/<channel>/<version>/<filename>`。

```bash
# 设置变量
CHANNEL=beta             # 首发用 beta；灰度通过后切 stable 时是另一次发版
VERSION=0.2.0
BUCKET=oss://zhenguo-desktop
PREFIX=desktop/$CHANNEL/$VERSION

# macOS aarch64
ossutil cp src-tauri/target/release/bundle/macos/榛果.app.tar.gz       $BUCKET/$PREFIX/榛果_${VERSION}_aarch64.app.tar.gz       --force
ossutil cp src-tauri/target/release/bundle/macos/榛果.app.tar.gz.sig   $BUCKET/$PREFIX/榛果_${VERSION}_aarch64.app.tar.gz.sig   --force

# macOS x86_64（如有）
# ossutil cp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/榛果.app.tar.gz     $BUCKET/$PREFIX/榛果_${VERSION}_x64.app.tar.gz     --force
# ossutil cp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/榛果.app.tar.gz.sig $BUCKET/$PREFIX/榛果_${VERSION}_x64.app.tar.gz.sig --force

# Windows x86_64
ossutil cp src-tauri/target/release/bundle/nsis/榛果_${VERSION}_x64-setup.nsis.zip     $BUCKET/$PREFIX/榛果_${VERSION}_x64-setup.nsis.zip     --force
ossutil cp src-tauri/target/release/bundle/nsis/榛果_${VERSION}_x64-setup.nsis.zip.sig $BUCKET/$PREFIX/榛果_${VERSION}_x64-setup.nsis.zip.sig --force

# 同时上传给用户官网下载的 DMG / EXE（首次安装包，不进入 updater 流程）
ossutil cp src-tauri/target/release/bundle/dmg/榛果_${VERSION}_aarch64.dmg                  $BUCKET/$PREFIX/  --force
ossutil cp src-tauri/target/release/bundle/nsis/榛果_${VERSION}_x64-setup.exe              $BUCKET/$PREFIX/  --force
```

校验：

```bash
ossutil ls $BUCKET/$PREFIX/
# 期望至少 6 个文件：
# 榛果_0.2.0_aarch64.app.tar.gz
# 榛果_0.2.0_aarch64.app.tar.gz.sig
# 榛果_0.2.0_aarch64.dmg
# 榛果_0.2.0_x64-setup.nsis.zip
# 榛果_0.2.0_x64-setup.nsis.zip.sig
# 榛果_0.2.0_x64-setup.exe

# 抽测一个文件的 HTTP 可达性
curl -I https://zhenguo-desktop.oss-<region>.aliyuncs.com/desktop/beta/0.2.0/榛果_0.2.0_aarch64.app.tar.gz.sig
# 期望：200 OK；如果 403 检查 bucket ACL
```

### 3.7 录入后端（admin 端点）

逐个 target 录入；**先全部录完 `published=false`，最后才统一 publish=true**，避免客户端拿到只有部分 target 的"半挂"manifest。

变量：

```bash
ADMIN_TOKEN='<从 §2.3 取>'
API_BASE='https://api.zhenguo.ai/api/v1'
VERSION=0.2.0
CHANNEL=beta
PUB_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
NOTES=$(jq -Rs . < /tmp/zhenguo-release-notes-0.2.0.md)   # 把 markdown 文件转成 JSON 字符串
URL_PREFIX="https://zhenguo-desktop.oss-<region>.aliyuncs.com/desktop/$CHANNEL/$VERSION"

# 关于 mandatory 与 min_version：
# - 常规迭代：MANDATORY=false，MIN_VERSION 沿用上一次值（首次发版用 "0.0.0"）
# - 强升场景：MANDATORY=true，MIN_VERSION=本次 VERSION（拦住所有更老版本）
MANDATORY=false
MIN_VERSION='0.0.0'
```

读取签名内容（每个 target 都要）：

```bash
SIG_MAC_AARCH64=$(cat /path/to/榛果.app.tar.gz.sig | jq -Rs .)
SIG_MAC_X64=$(cat /path/to/榛果_0.2.0_x64.app.tar.gz.sig | jq -Rs .)
SIG_WIN_X64=$(cat /path/to/榛果_0.2.0_x64-setup.nsis.zip.sig | jq -Rs .)
```

录入三个 target（共 3 次 POST，published=false）：

```bash
# macOS aarch64
curl -fS -X POST "$API_BASE/admin/desktop/releases" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"channel\": \"$CHANNEL\",
    \"version\": \"$VERSION\",
    \"target\": \"darwin-aarch64\",
    \"url\": \"$URL_PREFIX/榛果_${VERSION}_aarch64.app.tar.gz\",
    \"signature\": $SIG_MAC_AARCH64,
    \"notes\": $NOTES,
    \"pub_date\": \"$PUB_DATE\",
    \"min_version\": \"$MIN_VERSION\",
    \"mandatory\": $MANDATORY
  }"
# 记下返回的 id：ID_MAC_AARCH64=...

# macOS x86_64（如有）
# curl -fS -X POST ... target=darwin-x86_64 ... → ID_MAC_X64

# Windows x86_64
curl -fS -X POST "$API_BASE/admin/desktop/releases" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{
    \"channel\": \"$CHANNEL\",
    \"version\": \"$VERSION\",
    \"target\": \"windows-x86_64\",
    \"url\": \"$URL_PREFIX/榛果_${VERSION}_x64-setup.nsis.zip\",
    \"signature\": $SIG_WIN_X64,
    \"notes\": $NOTES,
    \"pub_date\": \"$PUB_DATE\",
    \"min_version\": \"$MIN_VERSION\",
    \"mandatory\": $MANDATORY
  }"
# 记下返回的 id：ID_WIN_X64=...
```

**全部 POST 成功**（HTTP 201）后，再 publish：

```bash
for ID in $ID_MAC_AARCH64 $ID_MAC_X64 $ID_WIN_X64; do
  curl -fS -X PATCH "$API_BASE/admin/desktop/releases/$ID/publish" \
    -H "Authorization: Bearer $ADMIN_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"published": true}'
done
```

校验 manifest 已生效：

```bash
curl -s "$API_BASE/desktop/update-manifest?target=darwin-aarch64&current=0.1.0&channel=beta" | jq .
# 期望：version=0.2.0、platforms 三个 key 齐全、signature 完整
```

### 3.8 灰度（beta → stable）

**首发 beta**：

- 直接录入到 `channel=beta`（§3.7 已完成）
- 通知 5-10 个内部测试账号"自行将客户端打到 beta channel"

> 当前榛果客户端**未提供 channel 切换 UI**（outline §2.2 范围外）。本期 beta 灰度通过以下方式之一：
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

**对外公告**（短消息 + 官网）：

- 新版本号 + 主要变化
- 提醒"应用启动后会自动检查更新"
- 首次安装用户的下载链接：`https://zhenguo-desktop.oss-<region>.aliyuncs.com/desktop/stable/<version>/榛果_<version>_aarch64.dmg` 等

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

## 5. 应急停升 / 限制

发版后发现新版本严重问题（例如启动崩溃）：

### 5.1 立即停止新用户升级

```bash
# 把所有相关 target 的 published 切回 false
for ID in $ID_MAC_AARCH64 $ID_WIN_X64 ...; do
  curl -fS -X PATCH "$API_BASE/admin/desktop/releases/$ID/publish" \
    -H "Authorization: Bearer $ADMIN_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"published": false}'
done
```

效果：

- 未升级的客户端 `check()` 拿到 204（认为已是最新），不再升级
- **已升级的客户端无法回滚**（榛果不支持降级；这是 outline §7 已知边界）

### 5.2 紧急修复

24 小时内出新版本 `0.2.1`，按 §3 完整流程发版；若问题非常严重，新版本可以带 `mandatory=true` 拉所有 0.2.0 用户升级。

### 5.3 OSS 误传 / 链路坏

- 若 OSS 文件丢失但 manifest 还在指向，客户端下载 404 → UI error 分支
- 解决：要么重新 `ossutil cp` 补文件，要么 §5.1 停发新版本

---

## 6. Pre-release / Post-release 检查清单

打印此清单在发版前后逐项打勾。

### Pre-release（§3.2 之前）

- [ ] release 分支基于最新 main
- [ ] CI 全绿（typecheck + build + tests）
- [ ] release notes 草稿已 review
- [ ] 上一次版本号已确认（避免版本号倒退）
- [ ] mandatory 决定有明确依据（若为 true）
- [ ] OSS bucket 可写、ossutil 已 config
- [ ] admin token 可用（curl `GET /api/v1/admin/desktop/releases` 应返回 200）

### Post-release（§3.9 之前）

- [ ] 三处 version 一致
- [ ] macOS aarch64 4 个产物齐全（dmg + app.tar.gz + .sig）
- [ ] Windows NSIS 3 个产物齐全（exe + nsis.zip + .sig）
- [ ] OSS 至少 6 个文件已上传，HTTP 200 可下载
- [ ] 三个 target POST 成功（HTTP 201）
- [ ] 三个 target publish=true 已切
- [ ] manifest curl 返回 200 + 完整 platforms
- [ ] §3.9 五条用例全通过
- [ ] git tag 已打、PR 已合并
- [ ] 对外公告已发

---

## 7. 常见错误与排查

| 现象 | 可能原因 | 排查 |
| --- | --- | --- |
| `tauri build` 报 "no signing private key" | §2.1 环境变量未注入 | `echo $TAURI_SIGNING_PRIVATE_KEY \| head -c 20` 应非空 |
| `tauri build` 报 "wrong password" | 密码错或私钥内容错 | 用 `minisign -V` 单独验证私钥；或重新 `npx @tauri-apps/cli signer generate` 再发新公钥 |
| Windows 产物缺 `.nsis.zip.sig` | `createUpdaterArtifacts: true` 未生效 | 检查 `tauri.conf.json` bundle 段；P1 验收清单第 6 项 |
| OSS 文件 403 | bucket ACL 不是 public-read | 在控制台改 ACL；或对单文件改 ACL |
| manifest 端点 401 | admin token 过期 / 错误 | 从 §2.3 重新取；注意区分公开端点（无需 token）与 admin 端点 |
| manifest 端点 200 但 platforms 缺 target | 该 target 未 POST 或 publish=false | `GET /admin/desktop/releases` 查列表，补 POST 或 publish |
| 客户端升级后启动空白 | DMG 与已安装 app 不一致 / CSP 错 | 按 AGENTS.md L110 比对 `CFBundleIdentifier`、前端入口文件名、CSP 中 `ipc:` 是否在 |
| 客户端 minisign 校验失败 | pubkey ≠ 签名所用 privkey | `tauri.conf.json` pubkey 与本次打包用的私钥必须配对；如果换过密钥需要发新版本 |
| Tauri updater "Failed to verify signature" | `.sig` 文件污染（如换行符被改） | 重新从原始产物 `ossutil cp --force` 上传；确保中间没经过文本编辑器 |
| 启动 5s 后 Toast 不出现 | 客户端不是 production 包 | UPD-P3 启动检查有 `import.meta.env.PROD` 守卫；`tauri dev` 模式不会触发 |

---

## 8. 已知边界

- **无客户端 channel 切换 UI**：beta 灰度依赖测试账号配合（§3.8）
- **不支持降级 / 单机回滚**：出问题靠停发 + 下个版本修复
- **不支持增量更新**：每次升级下载完整包（macOS ~80MB / Windows ~120MB 量级）
- **不支持后台静默升级**：用户必须点「下载并重启」；relaunch 会重启窗口
- **macOS 公证未做**：首次 DMG 安装会被 Gatekeeper 拦"未识别开发者"；用户需右键打开。Apple Developer ID 公证是单独议题（outline §7）
- **Windows 不签名**：NSIS 安装包未做 EV 代码签名，SmartScreen 可能拦"未知发布者"；用户需点击"更多信息 → 仍要运行"
- **MSI → NSIS 切换的存量用户**：UPD-P6 处理；首版 NSIS 发布前必须先完成 P6 引导

---

## 9. 修订历史

- **v0.1（本版）**：初稿。基于 outline §4 UPD-P5；依赖 P1-P4 实际接口契约
