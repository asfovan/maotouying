# macOS 发布构建与验证

> 从 `release-runbook.md` 进入。本文默认 Apple Silicon；Intel Mac 按需。上传和数据库发布见 `release-publishing.md`。

## 1. 前置

- Mac 使用自己的服务器 SSH 密钥，不复制其他机器的 SSH 私钥；
- updater 私钥位于 `~/.tauri/zhenguo_updater.key`，权限 `600`；
- Developer ID、Apple Notary 和中间证书已按 `macos-signing-notarization.md` 配置；
- 源码版本与本次 `$VERSION` 一致。

```bash
cd /path/to/maotouying/app
npm install
source ~/.tauri/macos-signing.sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/zhenguo_updater.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD='<密码管理器中的密码>'
npm run release:preflight -- --version "$VERSION" --skip-tools
```

## 2. 测试

```bash
npm run build
npm test
cargo check --manifest-path src-tauri/Cargo.toml
```

全部通过后再构建。

## 3. Apple Silicon 构建

```bash
rm -f src-tauri/target/release/bundle/dmg/maotouying_*.dmg
rm -f src-tauri/target/release/bundle/macos/maotouying.app.tar.gz*

npm run tauri -- build --bundles dmg,app --ci
npm run release:rename-bundles
```

产物：

```text
src-tauri/target/release/bundle/dmg/maotouying_<version>_aarch64.dmg
src-tauri/target/release/bundle/macos/maotouying.app.tar.gz
src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig
```

## 4. 产物与签名验证

```bash
npm run release:preflight -- \
  --version "$VERSION" --artifacts --target mac-aarch64 --skip-env --skip-tools

ls -lh \
  "src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg" \
  src-tauri/target/release/bundle/macos/maotouying.app.tar.gz \
  src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig

file src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig
```

Developer ID 与公证验证：

```bash
codesign --verify --deep --strict --verbose=2 \
  src-tauri/target/release/bundle/macos/maotouying.app
spctl --assess --type execute --verbose=4 \
  src-tauri/target/release/bundle/macos/maotouying.app
```

具体证书链、notarytool、stapler 与 Gatekeeper 排错见 `macos-signing-notarization.md`。

## 5. DMG 挂载检查

```bash
mkdir -p /tmp/dmg-check
hdiutil attach -nobrowse -readonly \
  "src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg" \
  -mountpoint /tmp/dmg-check

plutil -p /tmp/dmg-check/maotouying.app/Contents/Info.plist \
  | grep -E 'CFBundleIdentifier|CFBundleShortVersionString'

hdiutil detach /tmp/dmg-check
```

期望 identifier 为 `com.maotouying.desktop`，版本为 `$VERSION`。

## 6. 真实启动与升级检查

### 6.1 验证矩阵

至少覆盖以下三种环境：

1. 发布机：检查实际签名和公证后的 release 产物；
2. 干净 Mac：验证首次安装和 Gatekeeper；
3. 历史升级样本 Mac：由上一个已发布的正式签名版本真实创建登录、API、OCR 和钥匙串状态；生产发布成功后，由用户通过真实 updater 手动升级。

钥匙串 ACL 和条目所有权受应用签名及历史版本影响。不得只测干净 Mac，也不得用 `security add-generic-password` 等命令手工制造条目代替旧正式版本样本。

自动发版流程不得覆盖、替换或删除发布机 `/Applications` 中的上一正式版本。候选 release 只能从构建产物路径直接启动验证，上一版本必须保留给发布后的手动 updater 回归。

### 6.2 通用验收

在发布机和干净 Mac 上分别检查：

- DMG 能正常挂载并拖入 Applications；
- 首次打开不提示“文件已损坏”；
- 不停留在启动占位页；
- 启动全程钥匙串密码或授权框为 **零次**；
- 不出现“加载 API 配置失败”、“读取系统凭据失败”或“删除系统凭据失败”；
- 登录状态、API 配置、OCR 凭据和案件数据正常；
- 关于页显示 `$VERSION`。

### 6.3 历史钥匙串升级回归

在历史升级样本 Mac 上：

1. 使用上一正式版本完成一次登录，保存一组用户自带 API/OCR 配置并正常退出；
2. 保留其本地 Store、钥匙串条目和上一正式版安装；生产发布成功后，由用户通过实际 updater 手动升级，禁止自动覆盖安装候选版；
3. 启动前后观察是否出现 `SecurityAgent`，并检查猫头鹰与 `SecurityAgent` 相关的系统日志；
4. 确认启动过程无授权框、无 error/fault、无 API 配置加载错误；
5. 确认账户级配置存在，且凭据未串号或跨账号混用；再次启动仍无弹窗和错误。

已知的账户隔离迁移还应确认：

- `migration.llmConfig.accountIsolation.v1` 已完成；
- 当前用户的 `llmConfig.user.<userId>.v1` 可正常读取；
- 遇到不同 ACL 或 `errSecInvalidOwnerEdit (-25244)` 的旧条目时，应跳过而不得在启动期间修改或删除。

### 6.4 强制触发条件

本次修改涉及以下任一项时，自动发版代理必须在上传前完成候选 release 的签名、公证、直接启动和零 `SecurityAgent`/凭据错误检查；生产发布成功后，用户必须立即执行 § 6.3：

- macOS 凭据 service 或 key 命名；
- 登录、API、OCR 或旧工作流租约凭据的读写或删除逻辑；
- 启动时 Store/钥匙串迁移；
- Bundle ID、Developer ID 签名身份或 entitlements；
- `keyring`/`security-framework` 依赖及 macOS 凭据存储实现。

单元测试和构建目录直接启动只能防止部分逻辑回归，不能代替正式签名 release 产物通过真实 updater 对历史钥匙串 ACL 的升级验证。§ 6.3 失败时应立即停发该 target，并提升 patch 修复，禁止覆盖已发布产物。

## 7. Intel Mac（按需）

```bash
rustup target add x86_64-apple-darwin
npm run tauri -- build --bundles dmg,app --ci -- --target x86_64-apple-darwin
```

产物位于：

```text
src-tauri/target/x86_64-apple-darwin/release/bundle/
```

数据库 target 使用 `darwin-x86_64`。验证完成后进入 `release-publishing.md`。
