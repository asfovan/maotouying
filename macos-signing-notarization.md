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

- [x] Apple Developer Program 注册（$99/年；2026-05-23 完成）
- [x] Developer ID Application 证书（2026-05-28 签发，身份 `Developer ID Application: Chen Huang (RB7SZNVW2P)`，Team ID `RB7SZNVW2P`）
- [x] App-Specific Password（2026-05-28 生成）
- [x] Tauri 签名/公证环境变量（`~/.tauri/macos-signing.sh`，0600）
- [x] 首次签证后产物三件套验证（2026-05-29 首签 `maotouying_0.2.7_aarch64.dmg` 通过）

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
- 双击导入钥匙串，弹窗里**选 `login`**

> ⚠️ **2026-05-28 实测踩坑**：在某些 macOS（Sonoma 14.x）上双击 `.cer` 不弹"选择 keychain"窗口、直接默默进了 `System` 钥匙串。症状是 Keychain Access GUI 里 `login → My Certificates` 仍是空的，但 `security find-identity` 又能找到证书。修法：
>
> ```bash
> # 把证书重新导一份到 login（私钥已在 login，配对后可用）
> security import /path/to/developerID_application.cer \
>     -k ~/Library/Keychains/login.keychain-db
>
> # 删掉 System 那份多余副本（要 sudo）
> sudo security delete-certificate \
>     -c "Developer ID Application: Your Name (TEAMIDXXXX)" \
>     /Library/Keychains/System.keychain
> ```

### 3.3 验证证书

```bash
security find-identity -v -p codesigning
```

期望看到形如：

```
1) ABC123...... "Developer ID Application: Your Name (TEAMIDXXXX)"
   1 valid identities found
```

记下两个值：

- **完整身份字符串**（引号里的全部）：用于 `APPLE_SIGNING_IDENTITY`
- **Team ID**（括号内 10 位）：用于 `APPLE_TEAM_ID`

> 建议这两个值都存进密码管理器条目 `maotouying-codesign-identity`。

#### 3.3.1 如果输出 0 valid identities found + 证书被标 `CSSMERR_TP_NOT_TRUSTED`

**2026-05-28 实测踩坑**：新签发的 Developer ID Application 证书是 **G2 Sub-CA** 签的，部分 macOS（包括 Sonoma 14.x 全新安装）**不会自动 fetch** Apple 的中间证书，证书链不完整 → 标 `CSSMERR_TP_NOT_TRUSTED`。

诊断（不带 `-v` 看所有 identity，含失效原因）：

```bash
security find-identity
# 期望:Matching identities + Valid identities
# 如果 Matching 有 1 条但 Valid 是 0,且条目后括号里写 (CSSMERR_TP_NOT_TRUSTED) → 缺中间证书
```

修法（下载 Apple 官方两张中间证书装上）：

```bash
mkdir -p /Users/asfos/Documents/maotouying/cert && cd $_
curl -fsSL -o DeveloperIDG2CA.cer https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
curl -fsSL -o AppleWWDRCAG3.cer  https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
# Finder 进 cert/ 目录,依次双击两个 .cer,弹窗里都选 login keychain → Add

# 装完再跑一次 find-identity,Valid 应当变成 1
security find-identity -v -p codesigning
```

`/cert/` 已在 `.gitignore`,放公开的 `.cer` 中间证书安全;不要把 `.p12` 放这里。

### 3.4 备份证书私钥（强烈推荐）

证书丢了等于 $99 白花,5 年内换机 / 重装系统 / 误删私钥都会触发。从钥匙串导出 `.p12` 备份:

1. `Keychain Access` → 左侧 `login` → Category 选 **`My Certificates`**(注意区别于 `Certificates`,前者只显示有私钥的)
2. 选中 `Developer ID Application: ...`,展开三角确认下面挂着私钥
3. 右键 → `Export` → 文件名 `maotouying-developer-id.p12`
4. **保存位置:`~/.tauri/maotouying-developer-id.p12`**(跟 `~/.tauri/zhenguo_updater.key` 放一起,统一收紧权限),**绝对不要**放进 `cert/` 或 `~/Documents/`(后者可能开了 iCloud 同步)
5. 设强密码,与文件一起存进密码管理器 `maotouying-developer-id-p12`
6. 落盘后立刻 `chmod 600 ~/.tauri/maotouying-developer-id.p12`

异地备份(避免硬盘损坏丢失):把 `.p12` 文件本身**作为附件上传到密码管理器**(1Password / Bitwarden 都支持),同条目内附 `.p12` 解密密码。不要发邮件、不要传明文云盘。

> 换机 / 重装系统时双击 `.p12` + 输密码即可恢复;证书 + 私钥配对一并进新机器钥匙串。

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

# 打包
npm run tauri -- build --bundles dmg,app --ci
```

构建日志期望看到：

```
Notarizing /path/to/maotouying.app
Notarizing Finished with status Accepted for id <uuid> (Processing complete)
Stapling app...
Bundling maotouying_0.2.x_aarch64.dmg ...
Signing /path/to/maotouying_0.2.x_aarch64.dmg
```

> ⚠️ **2026-05-29 实测踩坑(首次提交)**:**用一个全新的 Developer ID 第一次提交公证,Apple 会做"in-depth analysis",实测耗时 76 分钟**(成功 Accepted)。这是 Apple 已知行为,Apple Developer Technical Support 原文:
>
> > As you notarise your apps, the system will learn how to recognize them, and you should see fewer delays.
>
> 同一身份的第二次及之后的提交是秒级(实测 30 秒内 Accepted)。
>
> 期间不要 kill build 进程,本地公证轮询逻辑还在等。如果你必须出门,**插上电源 + 不要合盖**,加一道 `caffeinate -i -s -w <build-pid> &` 防系统休眠:
>
> ```bash
> BUILD_PID=$(pgrep -f "npm.*tauri.*build" | head -1)
> nohup caffeinate -i -s -w $BUILD_PID > /tmp/caffeinate.log 2>&1 &
> ```
>
> 合盖 = 强制睡眠(除非外接显示器 + 键盘 + 电源走 clamshell 模式),`caffeinate` 管不到合盖。
>
> 查公证进度(只读,不影响 build):
>
> ```bash
> source ~/.tauri/macos-signing.sh
> xcrun notarytool history --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD"
> ```

> ⚠️ **2026-06-30 实测踩坑:公证 HTTP 403 "required agreement missing or has expired"**
>
> 打 0.2.8 时连吃两次 403:
>
> ```
> failed to notarize app: Error: HTTP status code: 403.
> A required agreement is missing or has expired.
> ```
>
> 这是 Apple 推了新版法律协议(常见 Program License Agreement / Paid Apps Agreement),团队还没接受 / 协议过期。**签名本身没事**(`codesign` 正常),只在 Notary submit 那步被 Apple 拒。
>
> 处理:
>
> 1. **必须用 Account Holder 角色登录**接受协议;Admin / App Manager 签了无效。https://developer.apple.com/account 顶部有红色横幅提示 "Review and accept the updated agreements"
> 2. 同时去 https://appstoreconnect.apple.com/agreements_tax_banking 检查;**两套协议库独立**,常被漏(实测 0.2.8 第一次只接受了 developer.apple.com 的,二次重试仍 403,补签 App Store Connect 那套后才通过)
> 3. 接受后 **Apple Notary 服务端有缓存**,需要等大约 10-30 分钟才生效。期间重试仍会 403;不是协议没签上,是缓存还在
> 4. 缓存过期后 build 即可正常公证,**已编译产物保留,只重跑 `npm run tauri build` 续打公证步骤**(前面 Rust 3 分钟编译不会重做)
>
> Apple 不会主动邮件通知协议更新,只在登录后台时弹横幅。建议每次发版前先打开一次 developer.apple.com 顶部看一眼,免得 build 跑到一半被 403 卡。

### 5.2 给 DMG 补 staple(Tauri v2 不自动做)

> ⚠️ **2026-05-29 实测踩坑**:Tauri v2(2.x)默认只公证 + staple `.app`,**不**对 DMG 本身做公证 + staple。表现:`xcrun stapler validate "$DMG"` 报 `does not have a ticket stapled to it`,但 `.app` 内部 staple 正常。
>
> 仅签 `.app` 也能让 Gatekeeper 放行(用户拖 `.app` 到 `/Applications`,首启时 Gatekeeper 验 `.app` 的 staple ticket → accepted);但严格按 release-runbook 验证清单,DMG 也应当 staple。手动补一步:

```bash
source ~/.tauri/macos-signing.sh
VERSION=0.2.7
DMG=/Users/asfos/Documents/maotouying/app/src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg

# 第二次提交,Apple 已认 cert,通常秒级
xcrun notarytool submit "$DMG" --wait \
  --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD"
# 期望最后一行:status: Accepted

xcrun stapler staple "$DMG"
# 期望:The staple and validate action worked!
```

### 5.3 验证三件套

```bash
VERSION=0.2.7
DMG=src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg

# 1. DMG 已 staple(必须在 §5.2 补完之后才会过)
xcrun stapler validate "$DMG"
# 期望:The validate action worked!

# 2. 挂载后看 .app 签名 + Gatekeeper
mkdir -p /tmp/dmg-verify
hdiutil attach -nobrowse -readonly "$DMG" -mountpoint /tmp/dmg-verify

# 2a. .app 自身 staple
xcrun stapler validate /tmp/dmg-verify/maotouying.app
# 期望:The validate action worked!

# 2b. .app codesign 身份
codesign -dv /tmp/dmg-verify/maotouying.app 2>&1 | grep -E 'TeamIdentifier|Authority|Identifier='
# 期望:
#   Identifier=com.maotouying.desktop
#   TeamIdentifier=TEAMIDXXXX        <-- 关键:不能是 "not set"

# 2c. Gatekeeper 放行
spctl -a -vvv /tmp/dmg-verify/maotouying.app
# 期望:.../maotouying.app: accepted
#       source=Notarized Developer ID
#       origin=Developer ID Application: Your Name (TEAMIDXXXX)

hdiutil detach /tmp/dmg-verify
```

3 条都过 = 整链路通。

### 5.4 端到端验证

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
| `security find-identity -v` 输出 0 valid identities + 不带 `-v` 时显示 `CSSMERR_TP_NOT_TRUSTED` | 缺 Apple 中间证书。装 `DeveloperIDG2CA.cer` + `AppleWWDRCAG3.cer`,见 §3.3.1 |
| Keychain Access GUI `login → My Certificates` 是空的,但 `security find-identity` 能找到证书 | 证书被默默导进了 `System` 而非 `login` keychain。`security import` 重导一份到 login,可选 `sudo security delete-certificate` 清掉 System 那份,见 §3.2 |
| `xcrun stapler validate "$DMG"` 报 `does not have a ticket stapled to it`,但 `.app` 内部 staple 正常 | Tauri v2 默认不 staple DMG。`xcrun notarytool submit "$DMG" --wait` + `xcrun stapler staple "$DMG"` 手动补,见 §5.2 |
| `tauri build` 卡 `Notarizing ...` 超过 30 分钟仍无 Accepted | 首次提交一个全新 Developer ID,Apple 会做深度分析,实测可到 76 分钟,继续等;`xcrun notarytool history` 看队列状态。同身份后续提交秒级 |
| 公证报 `HTTP status code: 403. A required agreement is missing or has expired` | Apple 推了新版法律协议未签 / 已过期。**Account Holder** 登 https://developer.apple.com/account 接受顶部横幅协议;同时检查 https://appstoreconnect.apple.com/agreements_tax_banking(两套独立)。接受后 Notary 端有 ~10-30 分钟缓存,期间重试仍 403,详见 §5.1 末尾踩坑段 |
| `failed to decode secret key: incorrect updater private key password: Wrong password for that key` | minisign updater 私钥密码错。这与 Apple 签名链路独立,但 `.app.tar.gz` 不会被签 → 自动更新链路坏。改 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 后用 `npm run tauri -- signer sign --private-key "$TAURI_SIGNING_PRIVATE_KEY" --password "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" /tmp/x` 测密码,通过后再打全包 |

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

- **v1.2 (2026-06-30)**:0.2.8 发版连吃两次公证 HTTP 403 实测回写。Apple 推了新版法律协议未签,签名通过、Notary submit 被拒。§5.1 末尾新增踩坑段(必须 Account Holder 接受 + developer.apple.com 与 App Store Connect 两套独立协议都要查 + 接受后 Apple Notary 端 ~10-30min 缓存);§7 排查表新增一行 403 协议过期对应处理。
- **v1.1 (2026-05-29)**:首次端到端跑通 0.2.7 签名 + 公证 + DMG 替换上传,回写实测细节:
  - §2 状态全部勾上,记录签发出来的 Team ID (`RB7SZNVW2P`) 与身份
  - §3.2 加 keychain 落位陷阱(证书可能被默默导入 System 而非 login,以及 `security import` / `security delete-certificate` 修法)
  - §3.3 新增子节 §3.3.1,讲 `CSSMERR_TP_NOT_TRUSTED` + 手动装 G2 / WWDR 中间证书(`DeveloperIDG2CA.cer` + `AppleWWDRCAG3.cer`)
  - §3.4 调 `.p12` 备份位置到 `~/.tauri/`(与 `zhenguo_updater.key` 一致),强调异地备份要走密码管理器附件
  - §5.1 修正首次公证耗时预期(全新 Developer ID 首签可达 76 分钟,Apple 会做 in-depth analysis;同身份后续秒级),加 `caffeinate -i -s -w $BUILD_PID` 防睡眠用法
  - §5.2 新增"给 DMG 补 staple"小节:Tauri v2 默认只 staple `.app`,不 staple DMG,要手动 `notarytool submit --wait` + `stapler staple`;§5.3 验证清单同步更新(原 §5.3 端到端验证顺延为 §5.4)
  - §7 排查表新增 5 行(0 valid identities / Keychain 错位 / DMG 未 staple / 首次公证超时 / minisign 密码错)
- **v1 (2026-05-23)**:首次整理。0.2.7 用户反馈"文件已损坏"后落地此手册。证书 / 公证流程为设计稿(未实测),待首次签出 0.2.x 公证版后回写实测细节、修订 §7 排查表。
