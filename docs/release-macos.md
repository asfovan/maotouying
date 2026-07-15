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

## 6. 真实启动检查

在发布机和一台干净 Mac 上分别检查：

- DMG 能正常挂载并拖入 Applications；
- 首次打开不提示“文件已损坏”；
- 不停留在启动占位页；
- 不反复弹钥匙串授权框；
- 登录状态、API 配置和案件数据正常；
- 关于页显示 `$VERSION`。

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
