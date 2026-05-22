# 猫头鹰桌面端 macOS 签名 + 公证接入笔记

> 状态：一次性接入手册（v1 — 2026-05-23 起草）
> 适用：解决"下载 DMG 装好后，启动提示文件已损坏"
> 角色：macOS 打包人 / 项目负责人
> 配套：`release-runbook.md`（每次发版主流程）、`AGENTS.md`（L99-111 本地 DMG 规则）
>
> **关系定位**：本手册只覆盖 Apple Developer ID 签名 + Apple Notary 公证。与现有 Tauri updater 的 `minisign` 私钥链路（`~/.tauri/zhenguo_updater.key`）**互相独立、互不替代**：
> - minisign 签名 → Tauri 客户端验自动更新包合法
> - Apple codesign + notary → macOS Gatekeeper 放行首次打开

---

## 1. 为什么必须做

未签名 / 未公证的 `.app` 装到现代 macOS（Sonoma 14+ / Sequoia 15+）上：

- DMG 下载经浏览器/Finder 会被打上 `com.apple.quarantine` 扩展属性
- 启动时 Gatekeeper 检查到无 Apple Developer ID 签名 + 有 quarantine 标记 → 直接报 **"文件已损坏，无法打开"**
- 旧 macOS（Big Sur 之前）会显示"未识别开发者"，可右键打开绕过；新 macOS **不再提供绕过 UI**

终端用户唯一无门槛安装方式：完整走 codesign + notarize + staple 链路。

---

## 2. 当前状态与已完成项

- [x] Apple Developer Program 注册（$99/年；2026-05-23 已完成）
- [ ] Developer ID Application 证书
- [ ] App-Specific Password
- [ ] Tauri 签名/公证环境变量
- [ ] 首次签证后产物三件套验证

---

## 3. 一次性配置（首次）

> **执行机**：必须 macOS（这台 `darwin` 打包机）
> **耗时**：~15 分钟
> **结果存放**：证书在系统钥匙串；App-Specific Password 与 Team ID 进团队密码管理器

### 3.1 生成 CSR（钥匙串）

`Keychain Access` → 顶部菜单 `Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority`：

| 字段 | 值 |
| --- | --- |
| User Email Address | 你的 Apple ID 邮箱 |
| Common Name | `maotouying-codesign`（任意） |
| CA Email Address | 留空 |
| Request is | `Saved to disk` |

保存为 `CertificateSigningRequest.certSigningRequest`。

### 3.2 在 developer.apple.com 签发证书

浏览器登 developer.apple.com → `Certificates, Identifiers & Profiles` → `Certificates` → `+`：

- 选 **Developer ID Application**（不是 Developer ID Installer、不是 Mac App Distribution、也不是 Apple Development）
- 上传 3.1 的 CSR
- 下载 `.cer`
- 双击导入钥匙串（默认进 `login`）

### 3.3 验证证书

```bash
security find-identity -v -p codesigning
```

期望看到形如：

```
1) ABC123...... "Developer ID Application: Your Name (TEAMIDXXXX)"
```

记下两个值：

- **完整身份字符串**（引号里的全部）：用于 `APPLE_SIGNING_IDENTITY`
- **Team ID**（括号内 10 位）：用于 `APPLE_TEAM_ID`

> 建议这两个值都存进密码管理器条目 `maotouying-codesign-identity`。

### 3.4 备份证书私钥（强烈推荐）

证书丢了等于钱白花。从钥匙串导出 `.p12` 备份：

`Keychain Access` → 选中 `Developer ID Application: ...` → 右键 `Export` → 保存为 `maotouying-developer-id.p12` → 设个强密码 → 存进密码管理器（连同密码）。

> 换机 / 重装系统时双击 `.p12` + 输密码即可恢复。

### 3.5 创建 App-Specific Password（公证用）

`notarytool` 不接受 Apple ID 主密码，只认 App-Specific Password。

1. 浏览器开 https://appleid.apple.com → Sign-In and Security → App-Specific Passwords
2. Generate → Label 写 `maotouying-notarize`
3. 复制（**只显示一次**），存进密码管理器条目 `maotouying-notarize-app-password`

可选：同时存进钥匙串供 `notarytool` 直接使用：

```bash
xcrun notarytool store-credentials "maotouying-notary" \
  --apple-id "<Apple ID 邮箱>" \
  --team-id "<TEAMIDXXXX>" \
  --password "<App-Specific Password>"
```

> Tauri v2 走 env 变量，**不读** keychain profile。这一步只是给你日后手动 `notarytool submit` 调试用，可以不做。

---

## 4. 每次打包前注入环境变量

每个新 shell 都要做一次。推荐做法：把下面写进 `~/.tauri/macos-signing.sh`（**永不入库**，`chmod 600`），打包前 `source` 一下：

```bash
# ~/.tauri/macos-signing.sh
# Apple Developer ID signing
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMIDXXXX)"

# Apple Notary credentials
export APPLE_ID="<Apple ID 邮箱>"
export APPLE_PASSWORD="<App-Specific Password>"
export APPLE_TEAM_ID="TEAMIDXXXX"

# Tauri updater (minisign) — 已有,保留
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/zhenguo_updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='<minisign 私钥密码>'
```

使用：

```bash
chmod 600 ~/.tauri/macos-signing.sh
source ~/.tauri/macos-signing.sh
```

> 也可以写进 `~/.zshrc`,但 secrets 入 shell rc 不推荐;遗忘后容易跟着 dotfiles 同步出去。

4 个 `APPLE_*` 变量齐了之后,Tauri v2 在 `tauri build` 阶段会自动完成：codesign `.app` → 打 DMG → submit notary → 等 Apple 返回 → stapler staple。**不需要再手动跑任何 codesign / notarytool / stapler**。

---

## 5. 打包 + 验证

主流程仍走 `release-runbook.md §3.4`,差异只在打包前 env 与产物校验。

### 5.1 打包

```bash
cd /Users/asfos/Documents/maotouying/app

# 注入签名 env
source ~/.tauri/macos-signing.sh

# 清旧产物
rm -f src-tauri/target/release/bundle/dmg/maotouying_*.dmg
rm -f src-tauri/target/release/bundle/macos/maotouying.app.tar.gz*

# 打包(首次会比未签名多 1-5 分钟,主要是 Apple notary 排队)
npm run tauri -- build --bundles dmg,app --ci
```

构建日志期望看到：

```
Notarizing /path/to/maotouying_0.2.x_aarch64.dmg
Submitted notarization request <uuid>, waiting for response...
Notarization done.
Stapling /path/to/maotouying_0.2.x_aarch64.dmg
```

公证常态 1-5 分钟。超过 15 分钟仍未返回多半是 Apple 端排队 / 网络抖,继续等;长期失败看 §7。

### 5.2 验证三件套

```bash
VERSION=0.2.7   # 替换为当前版本
DMG=src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg

# 1. DMG 已 staple
xcrun stapler validate "$DMG"
# 期望:The validate action worked!

# 2. 挂载后看 .app 签名
mkdir -p /tmp/dmg-verify
hdiutil attach -nobrowse -readonly "$DMG" -mountpoint /tmp/dmg-verify

codesign -dv /tmp/dmg-verify/maotouying.app 2>&1 | grep -E 'TeamIdentifier|Authority'
# 期望:
#   Authority=Developer ID Application: Your Name (TEAMIDXXXX)
#   Authority=Developer ID Certification Authority
#   Authority=Apple Root CA
#   TeamIdentifier=TEAMIDXXXX     <-- 关键:不能是 "not set"

# 3. Gatekeeper 放行
spctl -a -vvv /tmp/dmg-verify/maotouying.app
# 期望:.../maotouying.app: accepted
#       source=Notarized Developer ID

hdiutil detach /tmp/dmg-verify
```

3 条都过 = 整链路通。

### 5.3 端到端验证

最后一步,装到一台**之前没装过本 app、没接触过本仓库 cert** 的 Mac 上(同事的机器 / VM 都行),走完整下载 → 打开流程,确认不再出现"文件已损坏"。

---

## 6. 端用户应急绕过(签证书前的临时方案)

未签证书前已经下载安装的用户,可以让他们跑一条命令解除 quarantine:

```bash
sudo xattr -cr /Applications/maotouying.app
```

或在 DMG 阶段:

```bash
xattr -cr ~/Downloads/maotouying_0.2.7_aarch64.dmg
```

> 这是绷带,不是修复。签证书 + 公证上线后,新版本不再需要这一步;但已经装在用户机器上的旧版本仍需要这条命令。

---

## 7. 常见问题排查

| 现象 | 排查 |
| --- | --- |
| `tauri build` 报 `unable to find: Developer ID Application` | `security find-identity -v -p codesigning` 看证书是否在 login keychain;`APPLE_SIGNING_IDENTITY` 字符串是否与输出**完全一致**(含引号内的全部、Team ID 括号) |
| `Notarization failed`,Apple 返回 `Invalid` | `xcrun notarytool log <submission-id> --apple-id ...` 拿详细原因;常见:hardened runtime 未启用、某个依赖二进制未签 |
| 公证卡住 >15min | 先 `xcrun notarytool history --apple-id ...` 看队列;Apple 服务页 https://developer.apple.com/system-status/ 看 Notary Service 状态 |
| 打完包验证 spctl 显示 `rejected` | 1) `xcrun stapler validate` 看 staple 是否成功;2) 重新打包,Tauri v2 staple 失败不会让 build 整体失败,但产物不可用 |
| Gatekeeper 仍报"已损坏" | 验证 DMG 来源(scp 是否截断、HTTP 下载 Content-Length 与本地是否一致);若网传 DMG 损坏,本地 staple 验证仍会过,但用户下载到的是坏文件 |
| `TeamIdentifier=not set` | `.app` 用的是 ad-hoc 签名(Tauri 默认行为,当 `APPLE_SIGNING_IDENTITY` 未读到时退回 ad-hoc);env 没注入到 `tauri build` 进程,重新 `source` 后再打 |

---

## 8. 维护与轮换

### 8.1 证书有效期

Developer ID Application 证书 **5 年有效**。到期前在 Apple Developer 后台重新签发,导入钥匙串,新证书覆盖旧的;`APPLE_SIGNING_IDENTITY` 字符串通常**不变**(指纹换了 Tauri 不关心),验证 `security find-identity -v -p codesigning` 输出即可。

### 8.2 App-Specific Password 轮换

无强制过期。建议每年与 Apple ID 主密码一起轮换一次,或人员变动时立即换。

撤旧:appleid.apple.com → Sign-In and Security → App-Specific Passwords → 找到旧的 → `Remove`
生新:按 §3.5 重做,更新 `~/.tauri/macos-signing.sh` 与密码管理器。

### 8.3 Apple Developer Program 续费

每年 $99,Apple 一般会提前邮件提醒。**到期未续 → 证书自动失效 → 已发版本继续可用(已 staple),但新打包不能再签**。提前续费,别等过期。

### 8.4 团队多人打包

每台打包机需要分别导入 `.p12`(§3.4 的备份),env 变量配置同样写一份。所有打包机用**同一个 Team ID** 即可,Apple 不区分哪台机器签的。

---

## 9. 与 Windows 端的关系

**完全独立**。Windows 侧 SmartScreen 类问题(NSIS 安装包未签名导致"未知发布者")是另一回事:

- 需要 **EV 代码签名证书**(年费 $200-500,且需要硬件 token / HSM)
- 与 Apple Developer ID 没有任何互通
- 当前未做,见 `release-runbook.md` §8 已知边界

本手册**不覆盖** Windows 签名,Windows 那台机器照常打 NSIS 包即可,不需要任何 Apple 凭证。

---

## 10. 修订历史

- **v1 (2026-05-23)**:首次整理。0.2.7 用户反馈"文件已损坏"后落地此手册。证书 / 公证流程为设计稿(未实测),待首次签出 0.2.x 公证版后回写实测细节、修订 §7 排查表。
