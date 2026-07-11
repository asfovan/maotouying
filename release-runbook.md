# 猫头鹰桌面端发布 runbook

> 状态：操作手册（v1.0 - 2026-07-11 切换新服务器与 `download.zhenguo.ai` CDN）
> 落地工具：发版人（人工驱动或 AI 代理；当前 Windows-only patch 已可由代理全程执行,Mac 仍需打包机人工跑）
> 前置：客户端 updater 链路已就绪（`app/src-tauri/tauri.conf.json` 含 `plugins.updater` 段、`app/src/lib/updater.ts` 等已在 main 上），`api.zhenguo.ai` 的 `/api/v1/desktop/update-manifest` 端点已部署
> 本文件是**可执行手册**，按步骤复制命令即可完成一次发版；非规则文档
> 配套护栏：`app/scripts/release-preflight.mjs`（`npm run release:preflight`）；规则层依据 `AGENTS.md`（特别是 L99-111 本地 DMG 打包规则）
>
> **当前实际生产状态（2026-07-11）**：阿里云 OSS 尚未配置；Windows 安装包、macOS updater 包与 macOS DMG 托管在新服务器 `162.0.222.41` 的 nginx 静态目录 `/var/www/zhenguo-updater/`，统一通过 Cloudflare 橙色云域名 `download.zhenguo.ai` 下载。后端 admin POST 接口因签名格式校验 bug 暂不可用，发版录入仍直接 `INSERT` 到 DB。下文 §3 已按当前生产链路更新；OSS 配齐后再按 §10 切换。
>
> **平台节奏**：Windows 与 macOS **完全解耦**——可以只发其中一台,也可以**先发一台事后补另一台**(DB 里 `desktop_releases` 表按 `(channel, version, target)` 三元组组织,每平台一行;缺失的平台客户端 manifest 返回 204)。0.1.2 即是这么走的:Windows 先发(版本号 bump 已合 main),后续 Mac 打包机就位后直接从 main 打包补 `darwin-aarch64` 行——**不需要新开 release 分支**,因为 bump commit 已在 main 上。

---

## 1. 适用范围与不适用范围

**适用**：

- 猫头鹰桌面端 `app/` 的 stable / beta 版本发布
- macOS aarch64（Apple Silicon）+ macOS x86_64（Intel，按需）+ Windows x86_64
- NSIS 安装包（Windows）+ DMG / .app.tar.gz（macOS）
- 通过 `api.zhenguo.ai` manifest + `download.zhenguo.ai` 安装包托管的在线升级链路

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

#### 2.2.A 当前生效（2026-07-11）：服务器 nginx + Cloudflare CDN

新服务器使用 **nginx**，配置文件为 `/etc/nginx/sites-enabled/zhenguo.conf`。`download.zhenguo.ai` 提供静态下载路由：

```nginx
location /static/updater/ {
    alias /var/www/zhenguo-updater/;
    autoindex off;
}
```

- 上传目录：`/var/www/zhenguo-updater/`（通过 `root` SSH 用户维护）
- 公网 URL 形式：`https://download.zhenguo.ai/static/updater/<filename>`
- 上传方式：`scp` 走 `zhenguoapi-162` 别名（凭证见 `/mnt/e/zhenguo/fengniao/docs/server-ssh-passwordless-login-162.md`）
- Cloudflare：`download.zhenguo.ai` 保持橙色云，`/static/updater/` Cache Rule 长期缓存版本化文件
- 改 nginx 后必须 `nginx -t` + `systemctl reload nginx`；任何 `.bak` 文件**必须移出 `sites-enabled/`**，否则 nginx 会把它当作另一个 vhost 加载并报 conflicting server name

> **代价**：服务器仍保存全部安装包并承担 Cloudflare 未命中时的回源流量；`/var/www/zhenguo-updater/` 不会自动清理旧版本，需要发版人按 §5.4 手动清理。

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
# 在打包机或任何能 ssh zhenguoapi-162 的机器上：
ADMIN_KEY="admin-$(openssl rand -hex 32)"
echo "Generated key (SAVE TO PASSWORD MANAGER NOW): $ADMIN_KEY"

ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
INSERT INTO settings(key, value, updated_at)
VALUES('admin_api_key', '$ADMIN_KEY', now())
ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()
RETURNING id\""

# 验证
curl -sS -o /dev/null -w "should be 200: %{http_code}\n" \
  -H "x-api-key: $ADMIN_KEY" \
  https://api.zhenguo.ai/api/v1/admin/desktop/releases
```

> DB 名是 **`sub2api`**（不是 `fengniao` 也不是 `zhenguoapi` —— sub2api 时代留下的库名，从未改）。后端通过 unix socket peer auth 直连，不写 DB 凭据。

### 2.4 Windows 桥接环境

按 AGENTS.md「WSL 到 Windows 的桥接命令」段确认：

- Windows 侧 Rust 工具链：`C:\Users\Administrator\.cargo\bin\cargo.exe` 存在
- WSL 里 `npm run bridge:windows:tauri:build` 可正常运行（之前 P1 / P2 / P3 自测时已验证过即可）

### 2.5 macOS 打包机

- 推荐 Apple Silicon（M 系列）—— 默认产出 aarch64；x86_64 需要额外 target（`rustup target add x86_64-apple-darwin`，可选）
- 已 `npm install`、Xcode CLT 已装
- **首次配置(macOS 实测踩坑)**:
  - `~/.tauri/zhenguo_updater.key` 私钥需要从可信渠道(密码管理器 / 团队 1Password / U 盘)同步过来,**不要放在 git 工作区**;同步后 `chmod 600` 并设到 §2.1 环境变量
  - SSH 到 `zhenguoapi-162` 需要为打包机生成独立 Ed25519 keypair，并通过 VPS 控制台或现有管理员把公钥加入新服务器 `/root/.ssh/authorized_keys`；服务器已关闭密码登录，不能直接使用 `ssh-copy-id`。配置格式参考 `server-ssh-passwordless-login-162.md`
  - `jq` / `ossutil` macOS 默认没装,本地打 DMG 用不到,跑 preflight 时加 `--skip-tools` 跳过(OSS 上线后再 `brew install ossutil`)
  - 首次 `tauri build` 会下载 + 编译全部 Rust 依赖(~3-5 分钟),之后增量编译只要分钟级
- Apple Developer ID 签名 + 公证接入参见 `macos-signing-notarization.md`(未接入前用户下载安装会报"文件已损坏";接入后每次打包前需 `source ~/.tauri/macos-signing.sh` 注入 `APPLE_*` env)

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

新建临时文件 `/tmp/zhenguo-release-notes-<version>.md`（不入库），格式：

```markdown
## <version> — <YYYY-MM-DD>

### 新增 / 修复 / 改进
- ...

### 升级说明
- 本次升级会自动重启，正在编辑的文档请提前保存
```

要求：单语 zh-CN，面向最终用户；不写 commit hash / 模块名；列具体能力变化或修复点，不写营销话术。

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

**发布产物校验**(必须 3 个发布文件都在,**重命名后的 ASCII 名**):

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

### 3.6 上传安装包到服务器

> **硬规则：已 published 版本不可原位覆盖**。DB 里 `published=true` 的 `(channel, version, target)` 行对应的 setup.exe / .sig 一旦被 scp 覆盖而 DB `signature` 未同步刷新，updater 会因签名失配全面拒绝升级。要替换已发布内容（刷 logo、补 hotfix）**只能 bump patch 版本号重发**。

产物文件名已经是 ASCII(由 `rename-bundles.mjs` 处理,Windows 桥接自动跑,macOS 手动跑;见 §3.4 / §3.5)。macOS 有两类产物,必须分开理解:

- `.app.tar.gz` + `.sig`:Tauri updater 使用,写入 `desktop_releases.url/signature`
- `.dmg`:官网 Mac 下载使用,给首次安装用户下载;**不能替代** updater 的 `.app.tar.gz`

macOS 的 `.app.tar.gz` 因为没有版本号,scp 时要把版本号补到目标文件名里:

```bash
cd /mnt/e/zhenguo/maotouying/app
VERSION=0.2.0

# Windows x86_64(首装包 + updater 升级包同一个 .exe;产物已是 ASCII 名,直接传)
scp src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe \
    zhenguoapi-162:/var/www/zhenguo-updater/
scp src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig \
    zhenguoapi-162:/var/www/zhenguo-updater/

# macOS aarch64(.app.tar.gz 没有版本号,scp 时补上)
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz \
    zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig \
    zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz.sig

# macOS aarch64 DMG(官网首次安装下载;不写入 updater signature)
scp src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg \
    zhenguoapi-162:/var/www/zhenguo-updater/

# macOS x86_64(如有)
# scp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/maotouying.app.tar.gz \
#     zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_x64.app.tar.gz
# scp src-tauri/target/x86_64-apple-darwin/release/bundle/macos/maotouying.app.tar.gz.sig \
#     zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_x64.app.tar.gz.sig
# scp src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/maotouying_${VERSION}_x64.dmg \
#     zhenguoapi-162:/var/www/zhenguo-updater/
```

校验公网可下载：

```bash
ssh zhenguoapi-162 'ls -lh /var/www/zhenguo-updater/'

curl -sI "https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_x64-setup.exe" | head -3
# 期望状态码：200
curl -fsS "https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_x64-setup.exe.sig" | head -c 80
# 期望开头：dW50cnVzdGVkIGNvbW1lbnQ6...（base64-encoded "untrusted comment:..."）

curl -sI "https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_aarch64.app.tar.gz" | head -3
# 期望状态码：200
curl -fsS "https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_aarch64.app.tar.gz.sig" | head -c 80
# 期望开头：dW50cnVzdGVkIGNvbW1lbnQ6...（base64-encoded "untrusted comment:..."）

curl -sI "https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_aarch64.dmg" | head -3
# 期望状态码：200
```

> **未来当一个版本太老时**，可以 `ssh zhenguoapi-162 'sudo rm /var/www/zhenguo-updater/maotouying_<old>*'` 清理。当前没有自动清理。

### 3.6.1 官网 Mac 下载与 updater 分流

**2026-05-23 问题记录**:官网 `zhenguo.ai` 的「Mac 下载」按钮请求:

```text
/api/v1/desktop/update-manifest?target=darwin&arch=aarch64&current=0.0.0
```

官网前端读取 `platforms.darwin-aarch64.download_url || installer_url || url`。历史版本的后端 manifest 只返回 `url/signature`;macOS 的 `url` 按 updater 规则指向 `maotouying_<version>_aarch64.app.tar.gz`,所以浏览器会下载 updater 包。当前后端已经根据 `.app.tar.gz` URL 自动返回同版本 `.dmg` 的 `download_url`。

处理原则:

- **不要**把 `desktop_releases.url` 改成 `.dmg`:Tauri updater 需要带签名的 `.app.tar.gz`,改成 DMG 会破坏客户端在线升级
- 每次 macOS 发版都上传 `.dmg`,并保持 `.app.tar.gz` + `.sig` 不变
- 后端 manifest 已为 macOS 平台提供 `download_url`,值指向 `https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_aarch64.dmg`
- 官网前端按 `download_url || installer_url || url` 优先级读取，并统一归一化到 `download.zhenguo.ai`
- 如果不想污染 updater manifest,也可以给官网单独做下载接口;但不要让官网继续直接消费 macOS updater 的 `url`

给后端 / 官网代理的快速入口:

```text
E:\zhenguo\fengniao\backend\internal\service\desktop_release_service.go
  DesktopUpdatePlatform 和 desktopInstallerDownloadURL 负责生成 download_url

E:\zhenguo\fengniao\backend\migrations\140_desktop_releases.sql
  desktop_releases 当前只有 url/signature;如需落库官网安装包 URL,需要新增列或新增安装包映射表

E:\zhenguo\frontend\app\assets\js\app.js
  官网按钮已优先读取 download_url || installer_url || url

E:\zhenguo\frontend\docs\maotouying-download-links.md
  官网下载链路说明
```

已发布版本补救:

- 如果打包机仍有同版本 DMG(例如 `src-tauri/target/release/bundle/dmg/maotouying_0.2.7_aarch64.dmg`),不需要重新发版;只上传 DMG,再补后端/官网下载字段
- 如果 DMG 已丢失,从该版本对应 tag/commit 重新打 `--bundles dmg,app`;只取 DMG 补上传,**不要覆盖**已 published 的 `.app.tar.gz` 和 `.sig`
- 如果无法回到同一份源码,或代码/配置已有变化会影响产物,必须 bump patch 版本完整重发
- 补救完成后验证:`curl -sI https://download.zhenguo.ai/static/updater/maotouying_<version>_aarch64.dmg` 返回 200,并用浏览器点官网 Mac 下载确认文件名是 `.dmg`、地址栏域名是 `download.zhenguo.ai`

### 3.7 录入后端

当前直接 INSERT 到 DB（admin POST 因 sig 校验 bug 暂不可用，修法见 §10.1）。manifest GET 已修过 target 归一化 bug，URL 形如 `target=windows&arch=x86_64` 即可正常匹配。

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
URL_PREFIX="https://download.zhenguo.ai/static/updater"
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
> ssh zhenguoapi-162 'cd /tmp && sudo -u postgres psql -d sub2api -tA' < /tmp/zhenguo-insert-${VERSION}.sql
> ```
>
> 期望输出 `<id>|<channel>|<version>|<target>|f`(published 还是 false,等最后一次 UPDATE 切 true)。
>
> 备注：新服务器 SSH 用户是 `root`。执行 `sudo -u postgres` 前统一 `cd /tmp`，避免 PostgreSQL 用户无法进入 `/root` 产生 cwd 权限警告。

```bash
# Windows x86_64
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
INSERT INTO desktop_releases(channel, version, target, url, signature, notes, pub_date, min_version, mandatory, published, created_at, updated_at)
VALUES('$CHANNEL', '$VERSION', 'windows-x86_64',
       '$URL_PREFIX/maotouying_${VERSION}_x64-setup.exe',
       '$SIG_WIN_X64',
       \$\$$NOTES\$\$,
       '$PUB_DATE_UTC'::timestamptz, '$MIN_VERSION', $MANDATORY, false, now(), now())
RETURNING id\""

# macOS aarch64（如有）：
# ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
# INSERT INTO desktop_releases(channel, version, target, url, signature, notes, pub_date, min_version, mandatory, published, created_at, updated_at)
# VALUES('$CHANNEL', '$VERSION', 'darwin-aarch64',
#        '$URL_PREFIX/maotouying_${VERSION}_aarch64.app.tar.gz',
#        '$SIG_MAC_AARCH64',
#        \$\$$NOTES\$\$,
#        '$PUB_DATE_UTC'::timestamptz, '$MIN_VERSION', $MANDATORY, false, now(), now())
# RETURNING id\""

# macOS x86_64（如有）：同上把 target 换成 darwin-x86_64

# 全部插完后一次性 publish：
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
UPDATE desktop_releases SET published=true, updated_at=now()
WHERE channel='$CHANNEL' AND version='$VERSION'
RETURNING id, target, published\""
```

> **补发场景(同 channel+version 已有其它 target 在线)**:UPDATE 的 WHERE 必须**收窄到本次新插的 target**,避免误改已 published 行的 `updated_at`(实际不会改 published,但会污染审计字段):
>
> ```bash
> ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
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
  - Windows：`https://download.zhenguo.ai/static/updater/maotouying_<version>_x64-setup.exe`
  - macOS Apple Silicon：`https://download.zhenguo.ai/static/updater/maotouying_<version>_aarch64.dmg`
  - macOS Intel（如有）：`https://download.zhenguo.ai/static/updater/maotouying_<version>_x64.dmg`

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

### 5.1 立即停止新用户升级

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -tAc \"
UPDATE desktop_releases SET published=false, updated_at=now()
WHERE channel='stable' AND version='<version>'
RETURNING id, target, published\""
```

效果：未升级客户端 `check()` 拿到 204 不再升级；**已升级客户端无法回滚**（§8）。

### 5.2 紧急修复

24 小时内出新版本 `0.2.1`，按 §3 完整流程发版；若问题非常严重，新版本可以带 `mandatory=true` 拉所有 0.2.0 用户升级。

### 5.3 服务器静态目录文件丢失 / 链路坏

- 若 `/var/www/zhenguo-updater/` 下文件被删但 DB 还在指向 → 客户端下载 404 → UI error 分支
- 解决：重新 `scp` 补文件；或 §5.1 停发该版本
- 如果整个 nginx 路由出问题：`ssh zhenguoapi-162 'nginx -t && systemctl reload nginx'` 排查；vhost 在 `/etc/nginx/sites-enabled/zhenguo.conf`

### 5.4 清理服务器旧版本（手动）

`/var/www/zhenguo-updater/` 不会自动清理。建议每发 3-5 个版本清理一次旧的：

```bash
ssh zhenguoapi-162 'ls -lh /var/www/zhenguo-updater/ | sort'
# 选定要删的版本号
ssh zhenguoapi-162 'sudo rm /var/www/zhenguo-updater/maotouying_0.1.0_*'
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
- [ ] `ssh zhenguoapi-162 echo ok` 通；服务器 `/var/www/zhenguo-updater/` 可写（OSS 上线后改：bucket 可写、ossutil 已 config）
- [ ] admin api key 在密码管理器里且能调通（`curl -H "x-api-key: ..." https://api.zhenguo.ai/api/v1/admin/desktop/releases` 应 200）

### Post-release（§3.9 之前）

- [ ] 三处 version 一致
- [ ] macOS aarch64 3 个产物齐全（dmg + app.tar.gz + .sig）
- [ ] Windows NSIS 2 个产物齐全（`-setup.exe` + `-setup.exe.sig`）
- [ ] 服务器 `/var/www/zhenguo-updater/` 已上传 Windows setup.exe / sig、macOS app.tar.gz / sig、macOS dmg（按本次发布平台取子集），HTTP 200 可下载
- [ ] DB 三个 target INSERT 成功（首次先 published=false）
- [ ] DB 三个 target UPDATE published=true 已切
- [ ] manifest curl 返回 200 + 完整 platforms（**用 `target=windows&arch=x86_64` 这种 OS-only URL，模拟 Tauri 实际请求**）
- [ ] 官网 Mac 下载拿到 `.dmg`，不是 `.app.tar.gz` 或自动解压后的 `.app`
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
| 静态目录公网 404 | scp 路径写错 / nginx 没 reload | `ssh zhenguoapi-162 'ls /var/www/zhenguo-updater/'` 看文件是否到位；`sudo nginx -t && sudo systemctl reload nginx`；确认 `/etc/nginx/sites-enabled/` 没残留 `.bak` 文件 |
| admin POST `desktop/releases` 返回 400 `field=signature` | **后端未修的 bug**：`strings.Contains(input.Signature, "untrusted comment:")` 拒 base64 sig | 当前只能直接 INSERT DB（§3.7）；fix 见 §10 |
| manifest 端点 204（其实有版本） | **多见**：URL 用了 `target=windows-x86_64`（runbook v0.2 的写法），但 Tauri 实际发 `target=windows`；DB 没匹配记录 | 用 `target=windows&arch=x86_64` 测；后端 v0.3 已 hotfix 归一化，若仍 204 检查后端版本是否 < v0.3 |
| 官网 Mac 下载后看到 `.app` 而不是 DMG | 官网消费了 updater manifest 的 `url`;macOS `url` 指向 `.app.tar.gz`,Safari / Finder 可能自动解压成 `.app` | 按 §3.6.1 分流:保留 updater 的 `.app.tar.gz`,上传 DMG,让后端给官网返回 `download_url` / `installer_url` 指向 `.dmg` |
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
- **macOS 公证未做**：首次 DMG 安装会被 Gatekeeper 拦：旧 macOS 显示"未识别开发者",可右键打开；Sonoma 14+ / Sequoia 15+ 直接报"文件已损坏",需 `sudo xattr -cr /Applications/maotouying.app` 解除 quarantine 或等公证上线。Apple Developer ID 公证接入流程见 `macos-signing-notarization.md`
- **Windows 不签名**：NSIS 安装包未做 EV 代码签名，SmartScreen 可能拦"未知发布者"；用户需点击"更多信息 → 仍要运行"
- **MSI → NSIS 切换的存量用户**：UPD-P6 处理；首版 NSIS 发布前必须先完成 P6 引导

---

## 9. 修订历史

- **v1.0 (2026-07-11)**：生产迁移到 `162.0.222.41`；上传和数据库维护统一使用 `zhenguoapi-162`；安装包 URL 统一为 `download.zhenguo.ai/static/updater/`，并补充 Cloudflare CDN 缓存与新服务器 SSH 约束。
- **v0.9 (2026-05-23)**:补充官网 macOS 下载拿到 `.app.tar.gz` / `.app` 而非 DMG 的问题记录。§3.6 改为上传 DMG,新增 §3.6.1 说明 updater `.app.tar.gz` 与官网 `.dmg` 分流、已发布版本补救方式,并同步检查清单 / 常见错误。
- **v0.8 (2026-05-21)**:Windows-only patch 0.2.2 → 0.2.3。多组件改动(`write_docx_file` AI 工具、右键打开所在位置、窗口标题统一)+ Rust 侧 tauri 2.10.3 → 2.11.2 拉齐 JS `@tauri-apps/api` 2.11。runbook 大幅瘦身(删一次性 §3.0 品牌迁移、压缩 §9 历史、删 §10.5 backend hotfix follow-up)。
- **v0.7 (2026-05-21)**:Windows-only patch 0.2.1 → 0.2.2(修 timeline 在 Mac 端假死)。**首次完全由 AI 代理端到端跑完发版链路**;头部"落地工具"放宽到"人工驱动或 AI 代理"。
- **v0.6 (2026-05-21)**:Windows-only patch 0.2.0 → 0.2.1(刷 logo + NSIS installerHooks 改 Apps 显示名)。§3.6 加硬规则"已 published 版本不可原位覆盖";发现 NSIS installerHooks 无法接管 GUI 完成页"创建桌面快捷方式"勾选触发的 `.lnk`。
- **v0.5 (2026-05-20)**:同日补发 macOS 0.1.2(Mac 打包机首跑)。§2.5 加 macOS 首次配置清单;§3.7 加补发场景 UPDATE 收窄 WHERE 提示;§3.9 校验必须用 GET 而非 HEAD。
- **v0.4 (2026-05-20)**:Windows 0.1.1 → 0.1.2 第二次实测。§3.2 加 WSL 下 cargo 走 Windows cargo;§3.7 改 SQL 文件 + stdin pipe 写法;首页明确 Windows/macOS 解耦发版。
- **v0.3 (2026-05-16)**:Windows 0.1.0 → 0.1.1 首次端到端实测后整体回写。标注当前生产真实状态(OSS 未配/nginx 顶;admin POST 不可用/直 INSERT DB);加 admin api key bootstrap;加 §10 follow-up。
- **v0.1 / v0.2**:基于 outline 的设计稿,部分命令未实测与实际不符。

---

## 10. 后续 follow-up（按优先级）

> 本节列出下次发版前应该做的整改项，让 runbook 能从"绷带状态"回到设计状态。

### 10.1 修后端 admin POST 的 sig 校验 bug（**P1**）

`/mnt/e/zhenguo/fengniao/backend/internal/service/desktop_release_service.go` 第 ~302 行：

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

### 10.5 release-preflight 收编 ossutil 检查（**P3**）

`app/scripts/release-preflight.mjs:227-231` 把 `ossutil` 列为 error 级缺失，但当前流程不走 OSS（§3.6 走 nginx 静态目录）。每次发版靠 `--skip-tools` 绕过，会把 jq / hdiutil / powershell 等真正有用的检查一并跳过。修法：把 ossutil 改为 warning 级，或加 `--no-oss` flag。
