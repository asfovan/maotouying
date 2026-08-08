# 猫头鹰桌面端发布 Runbook

> 当前生产发布入口，最后核对日期：2026-08-08。
>
> 仓库规则以 `../AGENTS.md` 为准；本文件只描述发布流程。

配套手册：

- Windows 构建与验证：`release-windows.md`
- macOS 构建、公证与验证：`release-macos.md`
- 上传、数据库与 manifest：`release-publishing.md`
- 服务器 SSH：`server-ssh-passwordless-login-162.md`
- macOS Developer ID：`macos-signing-notarization.md`

当前生产发布拓扑：

- `zhenguo.ai` 首页由 fengniao 仓库内置页面提供，并通过同源
  `/api/v1/desktop/update-manifest` 动态读取桌面端发布信息；
- `api.zhenguo.ai` 提供桌面端 manifest API；
- `download.zhenguo.ai/static/updater` 从服务器
  `/var/www/zhenguo-updater/` 提供安装包和 updater 产物；
- 旧的独立 `E:\zhenguo\frontend` 已废弃，不是桌面端发版依赖。常规桌面端发版
  不需要重新构建或部署 fengniao 首页，但必须验证首页下载按钮已读取到本次发布。

`/var/www/zhenguo-updater/` 是独立的生产安装包目录，不属于旧 frontend，清理旧站点时不得删除或迁移该目录。

## 0. 六条发布红线

1. **全平台共用一条递增版本线**。平台可以跳过版本或事后补发，但不能各自维护版本号。
2. **已发布产物不可覆盖**。替换安装包必须提升 patch 版本并重新签名发布。
3. **数据库先插入 `published=false`，校验后再按 target 精确发布**。
4. **macOS updater 与 `zhenguo.ai` 首页首装包不同**：在线升级用 `.app.tar.gz + .sig`，首次安装用 `.dmg`；首页当前由 fengniao 内置页面提供。
5. 任一步失败立即停止，不得继续上传、写数据库、打标签或公告。
6. **自动发版不得升级或覆盖本机已安装应用**。Windows 与 macOS 发布机上的上一正式版本必须完整保留到生产发布成功，由用户通过真实 updater 手动完成升级回归；代理不得运行候选安装包、触发 updater、复制候选 `.app`，也不得覆盖、替换、卸载或删除现有安装。

当前生产目标：

| 平台 | target |
| --- | --- |
| Windows x64 | `windows-x86_64` |
| Apple Silicon | `darwin-aarch64` |
| Intel Mac | `darwin-x86_64`，按需 |

---

## 1. 决定版本与发布范围

### 1.1 全局版本策略

以下版本必须一致：

- `app/package.json`
- `app/package-lock.json` 根包版本
- `app/src-tauri/tauri.conf.json`
- `app/src-tauri/Cargo.toml`
- `app/src-tauri/Cargo.lock` 中的 `zhenguo` 版本

数据库按 `(channel, version, target)` 存储，所以允许：

- Windows 与 macOS 先后发布同一版本；
- 某个平台跳过版本，之后直接追上当前全局版本；
- 同一版本的不同 target 使用各自 release notes。

平台补发同一版本时：

- 应用源码必须与 `v<version>` 标签一致；
- 不提升版本，不重新创建标签；
- release notes 累计覆盖该平台上次发布以来的变化；
- 数据库只发布新增 target。

如果应用代码已经变化，不得复用旧版本号，必须提升 patch。

### 1.2 记录参数

```text
VERSION=<x.y.z>
CHANNEL=stable
TARGETS=<windows-x86_64 / darwin-aarch64 / darwin-x86_64>
MANDATORY=false
MIN_VERSION=0.0.0
是否为已有版本的平台补发：是 / 否
```

常规发布固定使用：

```text
MANDATORY=false
MIN_VERSION=0.0.0
```

仅严重安全漏洞、法律合规要求或协议完全不兼容时允许强升：

```text
MANDATORY=true
MIN_VERSION=$VERSION
```

强升必须先完成内部验证，并评估 CDN 带宽和客服影响。

---

## 2. 公共发布前检查

### 2.1 仓库

```bash
cd /mnt/e/zhenguo/maotouying
git status --short --branch
git fetch --tags origin
git pull --ff-only origin main
```

要求：当前为干净的 `main`，并与 `origin/main` 同步。

平台补发还必须验证应用源码与标签一致：

```bash
git diff --exit-code "v${VERSION}^{}" HEAD -- app
```

### 2.2 生产已有版本

```bash
ssh zhenguoapi-162 "cd /tmp && sudo -u postgres psql -d sub2api -P pager=off -F '|' -Atc \"
SELECT target, version, published, url
FROM desktop_releases
WHERE channel='stable'
ORDER BY target, string_to_array(version, '.')::int[] DESC;
\""
```

确认本次 `(channel, version, target)` 不存在。若已存在且 `published=true`，禁止覆盖安装包或签名。

### 2.3 服务器与签名

```bash
ssh -o BatchMode=yes -o ConnectTimeout=12 zhenguoapi-162 '
test -w /var/www/zhenguo-updater
echo server_ok
'
```

Tauri updater 私钥：

- 路径：`~/.tauri/zhenguo_updater.key`；永不入库；
- Windows 与 macOS 使用同一把 updater 私钥；
- Apple Developer ID 与 updater 私钥是两套独立签名链路。

---

## 3. 准备版本

### 3.1 新的全局版本

```bash
git checkout main
git checkout -b "release/${VERSION}"
```

更新五处版本后同步锁文件：

```bash
cd /mnt/e/zhenguo/maotouying/app
npm run bridge:windows:install
cd src-tauri
/mnt/c/Users/Administrator/.cargo/bin/cargo.exe update -p zhenguo --offline
cd ..
npm run release:preflight -- --version "$VERSION" --skip-env --skip-tools
```

提交版本：

```bash
git add package.json package-lock.json \
  src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "chore(release): bump version to ${VERSION}"
```

### 3.2 已有版本的平台补发

不修改版本，不创建 release 分支或标签：

```bash
git checkout main
git fetch --tags origin
git diff --exit-code "v${VERSION}^{}" HEAD -- app
```

如果 `app/` 有差异，停止补发并提升 patch 版本。

### 3.3 Release notes

每个 target 单独准备临时文件：

```text
/tmp/zhenguo-release-notes-<target>-<version>.md
```

模板：

```markdown
## <version> — <YYYY-MM-DD>

### 新增 / 修复与改进
- 面向最终用户描述变化，不写 commit hash、内部模块名或营销话术

### 升级说明
- 本次升级会自动重启，正在编辑的文档请提前保存
```

平台跳版本时，说明必须累计覆盖该平台上一次已发布版本以来的变化。

---

## 4. 构建平台产物

按本次 targets 执行：

| target | 操作手册 | 必须产物 |
| --- | --- | --- |
| `windows-x86_64` | `release-windows.md` | NSIS `.exe + .sig` |
| `darwin-aarch64` | `release-macos.md` | `.app.tar.gz + .sig + .dmg` |
| `darwin-x86_64` | `release-macos.md` | Intel 对应三件套 |

所有平台都必须完成：

- 类型检查、生产构建和测试；
- 平台原生编译；
- updater 签名产物检查；
- 从构建产物路径直接启动真实 release 应用；
- 最终安装包格式、签名与平台安全校验；
- 登录状态、API 配置和案件数据检查。

`tauri dev` 成功不能代替 release 产物验证。
自动验证只能直接启动构建目录中的候选应用。Windows 不得运行 NSIS/MSI 安装包或触发 updater；macOS 不得把候选 `.app` 复制到 `/Applications`。发布机上保留的上一正式版本只由用户在生产发布后手动升级。

---

## 5. 上传与发布

完成平台构建后，严格按 `release-publishing.md` 执行：

1. 确认服务器目标文件名未占用；
2. 上传本次 target 产物；
3. 比对本地、服务器和 CDN SHA-256；
4. 插入 `published=false` 数据库记录；
5. 核对 URL、签名、notes、mandatory、min_version；
6. 只发布本次 target；
7. 验证上一版本返回新版本；
8. 验证当前版本返回 204；
9. 平台补发时确认其他 target 未被修改。
10. 验证 `zhenguo.ai` 同源 manifest 能返回本次发布；
11. 在浏览器中验证 `zhenguo.ai` 的 Win/Mac 下载按钮指向本次发布的 CDN 产物。

当前生产数据库仍通过 SSH + `psql` 直接写入；admin POST 的 updater 签名校验尚未修复。
桌面端发版数据由 manifest 动态驱动，不需要因版本变化重新部署 fengniao 首页。

---

## 6. 客户端端到端验证

生产发布成功后，由用户使用发布机上保留的上一正式版本手动执行本节。自动发版代理必须保留该安装和本地 Store、钥匙串、案件数据现场，不得运行安装包、触发 updater 或提前覆盖安装候选版本。

至少完成：

1. 上一版本能发现新版本；
2. 下载进度正常；
3. 签名验证通过；
4. 应用自动重启；
5. 关于页显示新版本；
6. 登录状态、API 配置、案件和编辑数据仍在；
7. 新版本再次检查显示已是最新版本。

Windows 与 macOS 分别验证；平台补发只验证本次平台。
若手动升级回归失败，立即按 target 停发，并提升 patch 修复；禁止覆盖已发布产物。

---

## 7. Git 收尾

### 7.1 新的全局版本

无外审需求时：

```bash
git checkout main
git merge --ff-only "release/${VERSION}"
git tag -a "v${VERSION}" -m "Release ${VERSION}"
git push --atomic origin main "v${VERSION}"
git branch -d "release/${VERSION}"
```

需要外审时先走 PR，合并后再打标签。

### 7.2 已有版本的平台补发

- 不重新打标签；
- 不修改版本文件；
- 不创建空提交；
- 上传与数据库 target 发布完成即为版本补发收尾。

---

## 8. 紧急停发

发现阻断问题立即按 target 停发：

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

停发不能回滚已升级客户端。修复时：

- 提升 patch；
- 不覆盖问题版本产物；
- 按完整流程重新发布；
- 问题版本无法启动时提供新安装包手动覆盖安装。

---

## 9. 最终检查清单

### 发布前

- [ ] 已记录 version、targets、mandatory、min_version
- [ ] 新版本基于最新 main；补发版本与 tag 的应用源码一致
- [ ] 工作区干净，依赖已同步
- [ ] SSH、上传目录和签名环境可用
- [ ] release notes 按目标平台累计编写
- [ ] 生产数据库不存在重复 target 记录

### 发布后

- [ ] 类型检查、测试、原生构建全部通过
- [ ] 已直接验证构建目录中的真实 release 应用，并完成最终安装包静态校验；未安装候选版本
- [ ] 本地、服务器和 CDN SHA-256 一致
- [ ] 数据库先 unpublished 插入，再精确发布 target
- [ ] manifest 字段正确，当前版本请求返回 204
- [ ] `zhenguo.ai` 同源 manifest 正常，首页对应平台下载按钮指向本次发布的 `download.zhenguo.ai` 产物
- [ ] 同版本其他平台记录未被修改
- [ ] 新版本已合并、打标签并推送；平台补发未重复打标签
- [ ] 发布机上一正式版本未被安装、升级或覆盖，已保留给用户手动 updater 升级回归

---

## 10. 当前已知边界

- 客户端没有稳定的 beta channel 切换 UI，常规生产发布使用 `stable`。
- 不支持降级、单机回滚或增量更新。
- 更新需要用户确认“下载并重启”，不做后台静默升级。
- Windows 尚无 EV 代码签名，SmartScreen 可能提示“未知发布者”。
- macOS 首次安装依赖 Developer ID 签名、公证和 DMG。
- 安装包服务器不会自动清理旧版本；清理前必须确认数据库已停发且客户端不再引用。
