# 安装包上传与 updater 发布

> 从 `release-runbook.md` 进入。本文负责服务器文件、CDN、数据库和 manifest，不负责本机构建。

## 1. 当前生产链路

| 项目 | 当前值 |
| --- | --- |
| 通道 | `stable` |
| SSH 别名 | `zhenguoapi-162` |
| 服务器目录 | `/var/www/zhenguo-updater/` |
| CDN 前缀 | `https://download.zhenguo.ai/static/updater` |
| 数据库 | `sub2api.desktop_releases` |
| 数据库写入 | SSH + `psql`；admin POST 签名校验尚未修复 |
| 官网首页 | `https://zhenguo.ai`，由 fengniao 内置页面提供 |
| Manifest | 客户端使用 `api.zhenguo.ai`；首页使用 `zhenguo.ai` 同源路径；均由 fengniao 提供 |

旧的独立 `E:\zhenguo\frontend` 已废弃，不参与本流程。桌面端版本信息由 manifest 动态驱动，常规发版不需要重新部署官网页面。

```bash
CHANNEL=stable
URL_PREFIX='https://download.zhenguo.ai/static/updater'
MANDATORY=false
MIN_VERSION='0.0.0'
```

## 2. 文件与 target 对照

| target | updater 文件 | 额外首装文件 |
| --- | --- | --- |
| `windows-x86_64` | `maotouying_${VERSION}_x64-setup.exe + .sig` | 同一个 EXE |
| `darwin-aarch64` | `maotouying_${VERSION}_aarch64.app.tar.gz + .sig` | `maotouying_${VERSION}_aarch64.dmg` |
| `darwin-x86_64` | `maotouying_${VERSION}_x64.app.tar.gz + .sig` | `maotouying_${VERSION}_x64.dmg` |

macOS 数据库 URL 必须指向 `.app.tar.gz`，不能指向 DMG。`zhenguo.ai` 首页（由 fengniao 内置页面提供）通过 manifest 的 `download_url` 获取 DMG。

## 3. 防止覆盖已发布产物

上传前检查本次所有目标路径不存在。Windows 示例：

```bash
ssh zhenguoapi-162 "
test ! -e /var/www/zhenguo-updater/maotouying_${VERSION}_x64-setup.exe
test ! -e /var/www/zhenguo-updater/maotouying_${VERSION}_x64-setup.exe.sig
"
```

任一文件已存在时停止并查询数据库；不得直接覆盖。

## 4. 上传

### 4.1 Windows

```bash
scp "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe" \
  zhenguoapi-162:/var/www/zhenguo-updater/
scp "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe.sig" \
  zhenguoapi-162:/var/www/zhenguo-updater/
```

### 4.2 Apple Silicon

```bash
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz \
  "zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz"
scp src-tauri/target/release/bundle/macos/maotouying.app.tar.gz.sig \
  "zhenguoapi-162:/var/www/zhenguo-updater/maotouying_${VERSION}_aarch64.app.tar.gz.sig"
scp "src-tauri/target/release/bundle/dmg/maotouying_${VERSION}_aarch64.dmg" \
  zhenguoapi-162:/var/www/zhenguo-updater/
```

Intel Mac 使用 `x86_64-apple-darwin` target 目录和 `_x64` 文件名。

## 5. CDN 完整性验证

至少比对本地、服务器和 CDN 下载三份 SHA-256。Windows 示例：

```bash
sha256sum "src-tauri/target/release/bundle/nsis/maotouying_${VERSION}_x64-setup.exe"*

ssh zhenguoapi-162 \
  "sha256sum /var/www/zhenguo-updater/maotouying_${VERSION}_x64-setup.exe*"

curl -fsSL -o "/tmp/maotouying_${VERSION}_x64-setup.exe" \
  "${URL_PREFIX}/maotouying_${VERSION}_x64-setup.exe"
curl -fsSL -o "/tmp/maotouying_${VERSION}_x64-setup.exe.sig" \
  "${URL_PREFIX}/maotouying_${VERSION}_x64-setup.exe.sig"

sha256sum "/tmp/maotouying_${VERSION}_x64-setup.exe"*
```

三方哈希不一致时禁止写数据库。

## 6. 插入 unpublished 数据库记录

### 6.1 确认 target 不存在

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -Atc \"
SELECT id, target, version, published, url
FROM desktop_releases
WHERE channel='${CHANNEL}' AND version='${VERSION}' AND target='${TARGET}';
\""
```

### 6.2 生成 SQL

以下以 Windows 为例。release notes 文件命名遵循主 runbook：

```bash
TARGET='windows-x86_64'
ARTIFACT="maotouying_${VERSION}_x64-setup.exe"
SIG=$(cat "src-tauri/target/release/bundle/nsis/${ARTIFACT}.sig")
NOTES=$(cat "/tmp/zhenguo-release-notes-${TARGET}-${VERSION}.md")
PUB_DATE_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ)

cat > "/tmp/zhenguo-insert-${TARGET}-${VERSION}.sql" <<EOF
INSERT INTO desktop_releases(
  channel, version, target, url, signature, notes, pub_date,
  min_version, mandatory, published, created_at, updated_at
)
VALUES(
  '${CHANNEL}', '${VERSION}', '${TARGET}',
  '${URL_PREFIX}/${ARTIFACT}',
  '${SIG}',
  \$zg_notes\$${NOTES}\$zg_notes\$,
  '${PUB_DATE_UTC}'::timestamptz,
  '${MIN_VERSION}', ${MANDATORY}, false, now(), now()
)
RETURNING id, channel, version, target, published;
EOF

ssh zhenguoapi-162 \
  'cd /tmp && sudo -u postgres psql -d sub2api -v ON_ERROR_STOP=1 -P pager=off -F "|" -At' \
  < "/tmp/zhenguo-insert-${TARGET}-${VERSION}.sql"
```

期望返回 `published=f`。

macOS 调整：

- `TARGET=darwin-aarch64` 或 `darwin-x86_64`；
- `ARTIFACT` 使用带版本号的 `.app.tar.gz`；
- `SIG` 从本地 `maotouying.app.tar.gz.sig` 读取；
- DMG 不写入 `desktop_releases`。

## 7. 校验并发布指定 target

先查询：

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -P pager=off -F '|' -Atc \"
SELECT id, target, version, published, length(signature), mandatory, min_version, url
FROM desktop_releases
WHERE channel='${CHANNEL}' AND version='${VERSION}'
ORDER BY target;
\""
```

确认 URL、签名长度、notes、mandatory 和 min_version 正确后，只发布本次 target：

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -v ON_ERROR_STOP=1 -P pager=off -F '|' -Atc \"
UPDATE desktop_releases
SET published=true, updated_at=now()
WHERE channel='${CHANNEL}'
  AND version='${VERSION}'
  AND target='${TARGET}'
  AND published=false
RETURNING id, target, published;
\""
```

平台补发时严禁省略 `target`，避免修改同版本其他平台的审计时间。

## 8. Manifest 验证

Windows：

```bash
curl -fsS \
  "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=windows&arch=x86_64&current=${PREVIOUS_WINDOWS_VERSION}" \
  | python3 -m json.tool
```

Apple Silicon：

```bash
curl -fsS \
  "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=darwin&arch=aarch64&current=${PREVIOUS_MAC_VERSION}" \
  | python3 -m json.tool
```

检查：

- `version=$VERSION`；
- `platforms` 必须包含请求平台对应的 target；
- 允许同时包含该版本的其他已发布 target，禁止据此误判为串平台发布；
- URL、签名和 notes 正确；
- `mandatory` 与 `min_version` 正确；
- macOS 包含指向 DMG 的 `download_url`。

请求中的 target 用于选择该平台的最新版本；manifest 随后会收集该版本所有已发布 target。因此，平台补发时应检查请求平台 target 的内容及数据库记录，不应要求响应只包含一个 `platforms` 成员。

当前版本必须返回 204：

```bash
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' \
  "https://api.zhenguo.ai/api/v1/desktop/update-manifest?target=windows&arch=x86_64&current=${VERSION}"
```

手动验证使用 GET，不使用 HEAD。

### 8.1 `zhenguo.ai` 首页链路验证

首页使用同源 manifest，至少按本次 target 验证一次。例如 Windows：

```bash
curl -fsS \
  "https://zhenguo.ai/api/v1/desktop/update-manifest?target=windows&arch=x86_64&current=0.0.0" \
  | python3 -m json.tool
```

然后在浏览器打开 `https://zhenguo.ai`：

1. 点击本次发布平台对应的 Win/Mac 下载按钮；
2. 确认按钮可用，且读取到的 manifest 版本为本次版本；
3. 确认最终地址为本次发布的
   `https://download.zhenguo.ai/static/updater/maotouying_${VERSION}_...` 产物；
4. macOS 首页下载必须指向 DMG，不能指向 `.app.tar.gz`。

该检查只验证动态 manifest 与下载链路，不需要重新部署 fengniao 首页。

## 9. 停发

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -v ON_ERROR_STOP=1 -P pager=off -F '|' -Atc \"
UPDATE desktop_releases
SET published=false, updated_at=now()
WHERE channel='stable'
  AND version='${VERSION}'
  AND target='${TARGET}'
  AND published=true
RETURNING id, target, published;
\""
```

停发不能自动回滚已升级客户端。需要替换产物时提升 patch 重新发布，禁止覆盖原文件。

## 10. 下载链路排错

```bash
ssh zhenguoapi-162 'ls -lh /var/www/zhenguo-updater/'
ssh zhenguoapi-162 'nginx -t && systemctl reload nginx'
```

Nginx vhost 位于 `/etc/nginx/sites-enabled/zhenguo.conf`。`sites-enabled` 中不得残留会被加载的 `.bak` 配置。
`/var/www/zhenguo-updater/` 与已废弃的旧 frontend 相互独立，排错或清理旧站点时不得删除该目录。
