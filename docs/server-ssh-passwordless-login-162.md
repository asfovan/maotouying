# 新生产服务器 SSH 免密登录与恢复

> 适用场景：Codex/WSL2 环境维护当前生产服务器 `162.0.222.41`，包括部署、日志检查、服务重启和故障恢复。
>
> 旧服务器 `155.229.50.50` 不在本指南范围内。迁移完成后，旧机应用已停止并屏蔽开机启动，仅保留 Nginx 回退转发。

## 当前服务器信息

- 公网 IP：`162.0.222.41`
- 系统：Ubuntu 24.04 LTS，x86_64
- 登录用户：`root`
- 本机 SSH 别名：`zhenguoapi-162`
- 本机私钥：`~/.ssh/zhenguoapi_162022241`
- 本机公钥：`~/.ssh/zhenguoapi_162022241.pub`
- 本机 SSH 配置：`~/.ssh/config`
- 服务器 Ed25519 指纹：`SHA256:IigrO6vazR6i34h+1LjMcR5lIPYtyjU3F0b3+GuM1V8`

当前服务器已关闭 SSH 密码登录，只允许公钥登录：

```text
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
```

## 常用命令

登录服务器：

```bash
ssh zhenguoapi-162
```

上传文件：

```bash
scp <local-file> zhenguoapi-162:/tmp/
```

检查应用和依赖服务：

```bash
ssh zhenguoapi-162 '
systemctl is-active zhenguoapi nginx postgresql redis-server
curl -fsS http://127.0.0.1:8777/health
'
```

查看应用日志：

```bash
ssh zhenguoapi-162 'journalctl -u zhenguoapi -n 100 --no-pager'
```

持续查看应用日志：

```bash
ssh -t zhenguoapi-162 'journalctl -u zhenguoapi -f'
```

验证 Nginx 配置并平滑重载：

```bash
ssh zhenguoapi-162 'nginx -t && systemctl reload nginx'
```

检查证书和自动续期：

```bash
ssh zhenguoapi-162 '
certbot certificates
systemctl is-active certbot.timer
grep "^authenticator =" /etc/letsencrypt/renewal/zhenguo.ai.conf
'
```

当前证书使用 `webroot` 自动续期，不依赖 Cloudflare API Token。

## 本机 SSH 配置

`~/.ssh/config` 中应包含：

```sshconfig
Host zhenguoapi-162
  HostName 162.0.222.41
  User root
  IdentityFile ~/.ssh/zhenguoapi_162022241
  IdentitiesOnly yes
  KexAlgorithms curve25519-sha256
  ServerAliveInterval 30
  ServerAliveCountMax 3
```

检查 SSH 实际解析的配置：

```bash
ssh -G zhenguoapi-162 \
  | grep -E '^(hostname|user|identityfile|proxycommand) '
```

私钥权限必须为 `600`：

```bash
chmod 700 ~/.ssh
chmod 600 ~/.ssh/zhenguoapi_162022241 ~/.ssh/config
chmod 644 ~/.ssh/zhenguoapi_162022241.pub
```

不要把私钥、服务器密码、Cloudflare Token 或数据库配置写入 Git。

## 从零建立免密登录

以下步骤用于本机密钥丢失、重装 WSL，或未来迁移到另一台服务器。

### 1. 生成服务器专用密钥

为每台服务器创建独立密钥，不要复用 GitHub 或其他 VPS 的密钥：

```bash
ssh-keygen \
  -t ed25519 \
  -a 64 \
  -f ~/.ssh/zhenguoapi_162022241 \
  -C 'codex-zhenguoapi-162022241-20260711'
```

确认公钥指纹：

```bash
ssh-keygen -lf ~/.ssh/zhenguoapi_162022241.pub
```

### 2. 核验服务器主机指纹

先读取主机公钥到临时文件：

```bash
tmp=$(mktemp)
ssh-keyscan -T 10 -t ed25519 162.0.222.41 > "$tmp"
ssh-keygen -lf "$tmp"
rm -f "$tmp"
```

输出必须与已记录的指纹一致：

```text
SHA256:IigrO6vazR6i34h+1LjMcR5lIPYtyjU3F0b3+GuM1V8
```

确认一致后再写入 `known_hosts`：

```bash
if ! ssh-keygen -F 162.0.222.41 >/dev/null 2>&1; then
  ssh-keyscan -H -T 10 -t ed25519 162.0.222.41 >> ~/.ssh/known_hosts
fi
chmod 600 ~/.ssh/known_hosts
```

不要清空或覆盖现有 `~/.ssh/known_hosts`，其中可能还有 GitHub 和其他服务器的可信记录。

### 3. 首次写入公钥

当前服务器已关闭密码登录，因此恢复时优先使用 VPS 网页控制台、VNC 或云平台的 SSH Key 注入功能。

在服务器控制台执行：

```bash
PUBLIC_KEY='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBP5HXfQWTxZSsoVhMtmZdKTCw/0lkDqa36kmGgMlnti codex-zhenguoapi-162022241-20260711'

install -d -m 700 -o root -g root /root/.ssh
touch /root/.ssh/authorized_keys
grep -qxF "$PUBLIC_KEY" /root/.ssh/authorized_keys \
  || printf '%s\n' "$PUBLIC_KEY" >> /root/.ssh/authorized_keys
chown root:root /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

如果是尚未关闭密码登录的新服务器，可在本地只使用一次密码写入公钥：

```bash
read -rsp 'Root password: ' SSHPASS
echo
export SSHPASS

sshpass -e ssh-copy-id \
  -i ~/.ssh/zhenguoapi_162022241.pub \
  -o StrictHostKeyChecking=yes \
  root@162.0.222.41

unset SSHPASS
```

不要把密码直接写进命令参数或 shell 历史。

### 4. 验证免密登录

```bash
ssh -o BatchMode=yes -o ConnectTimeout=12 zhenguoapi-162 '
printf "ssh_ok\n"
hostname
id
'
```

必须看到 `ssh_ok`，并确认远端用户为 `root`。

## 完成免密后的 SSH 加固

只有在新开一个终端并确认公钥登录成功后，才能关闭密码登录。

Ubuntu 的 `50-cloud-init.conf` 可能提前设置 `PasswordAuthentication yes`。OpenSSH 对部分配置采用第一个匹配值，因此硬化文件使用 `00-` 前缀：

```bash
cat >/etc/ssh/sshd_config.d/00-zhenguo-hardening.conf <<'EOF'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF

chmod 644 /etc/ssh/sshd_config.d/00-zhenguo-hardening.conf
sshd -t
systemctl reload ssh
```

检查最终生效值：

```bash
sshd -T \
  | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) '
```

期望输出：

```text
permitrootlogin without-password
passwordauthentication no
kbdinteractiveauthentication no
```

重新打开一个本地终端验证：

```bash
ssh -o BatchMode=yes zhenguoapi-162 'echo key_only_ssh_ok'
```

## WSL2 网络和代理排障

### 连接被重置

如果出现以下错误：

```text
kex_exchange_identification: Connection closed by remote host
Connection reset by 162.0.222.41 port 22
```

先检查端口：

```bash
timeout 8 bash -lc '</dev/tcp/162.0.222.41/22' \
  && echo reachable \
  || echo unreachable
```

如果端口可达但 SSH 在密钥交换阶段被重置，可能是本机公网出口被机房临时限流。可临时通过本机 `10808` SOCKS5 代理换出口：

```bash
ssh \
  -o ProxyCommand='nc -X 5 -x 127.0.0.1:10808 %h %p' \
  zhenguoapi-162
```

通过代理完成公钥写入后，应再次测试正常直连，不要默认把 VPS SSH 永久绑定到代理。

### 长命令因 SSH 断开而中止

安装软件、同步数据或执行迁移时，不要依赖一个长时间前台 SSH 会话。使用 `systemd-run` 把任务交给远端 systemd：

```bash
ssh zhenguoapi-162 \
  "systemd-run --unit=example-task --collect --property=Type=oneshot /path/to/script.sh"
```

查看状态和日志：

```bash
ssh zhenguoapi-162 'systemctl status example-task --no-pager || true'
ssh zhenguoapi-162 'journalctl -u example-task -n 100 --no-pager'
```

服务器之间的大文件迁移，优先让两台 VPS 直接 `rsync`，避免数据绕行本地 WSL。

## 故障恢复

### 本机私钥丢失

1. 生成一把新的服务器专用 Ed25519 密钥。
2. 通过 VPS 网页控制台登录。
3. 将新公钥加入 `/root/.ssh/authorized_keys`。
4. 在新终端用 `BatchMode=yes` 验证。
5. 验证成功后再删除旧公钥。

### 主机重装或指纹变化

主机指纹变化不能直接忽略。先在 VPS 控制台确认实例确实被重装或更换，再删除旧记录并重新核验：

```bash
ssh-keygen -R 162.0.222.41
ssh-keyscan -T 10 -t ed25519 162.0.222.41 \
  | ssh-keygen -lf -
```

确认新指纹可信后，再写回 `known_hosts`。

### 公钥登录也失败

在 VPS 控制台检查：

```bash
ls -ld /root /root/.ssh
ls -l /root/.ssh/authorized_keys
sshd -t
journalctl -u ssh -n 100 --no-pager
```

正确权限应为：

```text
/root/.ssh                  700 root:root
/root/.ssh/authorized_keys  600 root:root
```

## 安全边界

- `docs/vps-infos.md` 仅允许作为本机临时凭据文件，必须保持 Git ignored。
- 不要把服务器密码、私钥、数据库配置和 Cloudflare Token 写入本文档。
- 公钥可以记录，私钥绝不能复制到服务器、仓库或聊天记录中。
- 临时迁移密钥完成任务后，应同时从源服务器 `authorized_keys` 和目标服务器磁盘删除。
- Cloudflare Token 不应留在服务器；当前 Certbot 使用 `webroot`，续期不需要 Token。
- 修改 SSH 配置前必须保留一个已验证的公钥会话，并先执行 `sshd -t`。
