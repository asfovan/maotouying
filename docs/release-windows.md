# Windows 发布构建与验证

> 从 `release-runbook.md` 进入。本文只负责 `windows-x86_64` 构建与本机验证；上传和数据库发布见 `release-publishing.md`。

## 1. 前置

- 在 WSL 仓库的 `app/` 目录执行桥接命令；
- Windows Cargo 固定为 `C:\Users\Administrator\.cargo\bin\cargo.exe`；
- updater 签名变量已存入 Windows User 环境变量；
- 源码版本与本次 `$VERSION` 一致。

```bash
cd /mnt/e/zhenguo/maotouying/app
npm run bridge:windows:install
npm run release:preflight -- --version "$VERSION" --skip-env --skip-tools
```

## 2. 测试

```bash
cmd.exe /d /s /c "cd /d E:\zhenguo\maotouying\app && npm run build"
cmd.exe /d /s /c "cd /d E:\zhenguo\maotouying\app && npm test"
npm run bridge:windows:cargo:check
```

全部通过后，在 Windows PowerShell 完成签名环境预检：

```powershell
$Version = "<x.y.z>"
$env:TAURI_SIGNING_PRIVATE_KEY = [Environment]::GetEnvironmentVariable(
  "TAURI_SIGNING_PRIVATE_KEY", "User"
)
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Environment]::GetEnvironmentVariable(
  "TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "User"
)
npm run release:preflight -- --version $Version --skip-tools
```

## 3. 构建

```bash
rm -rf src-tauri/target/release/bundle/nsis/
npm run bridge:windows:tauri:build
```

产物：

```text
src-tauri/target/release/bundle/nsis/maotouying_<version>_x64-setup.exe
src-tauri/target/release/bundle/nsis/maotouying_<version>_x64-setup.exe.sig
```

Tauri updater 直接使用 `-setup.exe`，不使用 `.nsis.zip`。不得生成或发布 MSI。

## 4. 静态校验

```bash
npm run release:preflight -- \
  --version "$VERSION" --artifacts --target windows-x64 --skip-env --skip-tools

ls -lh \
  "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe" \
  "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig"

file "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe"*
sha256sum "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe"*
test ! -d src-tauri/target/release/bundle/msi/
```

期望：

- setup 是 Windows NSIS 可执行文件；
- `.sig` 是短 ASCII 文本；
- 没有 MSI 目录；
- 工作区仍然干净。

## 5. 真实 release 启动

必须直接运行：

```text
app/src-tauri/target/release/zhenguo.exe
```

检查：

- 不停留在“正在启动猫头鹰...”占位页；
- WebView 控制台没有未捕获异常；
- 登录状态和 API 配置仍在；
- 最近案件、案件材料和编辑数据正常；
- 关于页显示 `$VERSION`。

`tauri dev` 成功不能替代该步骤。

## 6. 最终 NSIS 覆盖安装

至少在发布机覆盖安装一次。自动验证可使用：

```powershell
$Version = "<x.y.z>"
$Installer = "E:\zhenguo\maotouying\app\src-tauri\target\release\bundle\nsis\maotouying_${Version}_x64-setup.exe"
$Process = Start-Process $Installer -ArgumentList "/S" -Wait -PassThru
if ($Process.ExitCode -ne 0) { exit $Process.ExitCode }
```

安装后检查：

- 安装目录沿用用户原选择；默认应为当前用户目录，不是 `Program Files`；
- 不弹 UAC；
- 注册表和安装目录版本为 `$VERSION`；
- 从实际安装目录启动正常；
- 再次刷新或重启仍能进入应用；
- 登录凭据、API 配置与案件数据未丢失。

验证完成后进入 `release-publishing.md`。
