# v0.2.2 升级与运维

[English](operations.md) · [中文首页](../README.zh-CN.md)

## 升级顺序

1. 先导出加密备份。停旧服务后完整复制原数据目录，保留权限和旧程序。若已导入过备份，生效目录由 `CURRENT` 指定。不要只复制根目录的数据库。
2. 替换二进制，沿用原 `LICENSE_DATA`，单实例启动。无需再次初始化。程序增加发码记录表及独立的 `security.db`。使用默认账号 `admin` 和原 `admin.key` 登录。客户端验证协议仍为 v1。使用管理 API 的脚本必须先按下文升级。
3. 按[管理端 Nginx 示例](../deploy/nginx-admin.conf.example)核对管理域名、允许的 Origin、证书及备份路径。优先使用 SSH 隧道。若启用代理，请限制管理网络，保留管理和验证两个不同入口。运行 `nginx -t`，通过后热加载。执行 `sh deploy/check.sh https://管理域名 https://验证域名`，网址末尾不加斜线。省略参数可直接检查本机默认端口。检查不传密钥、不修改业务数据。
4. 核对管理端 `GET /healthz` 的版本和构建信息，再验证原客户端刷新。回退旧程序须恢复升级前的完整数据副本，并先核对升级后的新写入。旧程序不支持新备份格式、账号权限和发码去重。

## 账号与安全审计

登录后可在「账号安全」为当前账号启用或关闭双因素认证。只有已启用的账号在密钥验证通过后才会看到动态码输入框。

所有角色都可以管理自己的设置。选择「启用双因素认证」，重新输入当前账号密钥，用验证器扫描二维码或手动添加设置密钥，在 5 分钟内输入 6 位动态码确认。未确认前登录方式不变。二维码由服务本地生成，请勿分享。关闭时需同时验证密钥和未使用的动态码。变更后当前会话保留，其他会话失效。

已启用双因素认证且密钥正确时，不带动态码登录返回 HTTP 401 和 `MFA_REQUIRED`。连同原凭据和 `otp` 再次提交即可。已使用的动态码不能重复使用，请等待下一组。

### 用户管理

升级到 v0.2.2 后，内置 `admin` 是唯一 Owner，沿用原密钥和 MFA。其他旧账号保留原角色和全部应用范围，但不再拥有整库备份权限。旧版本无法识别新权限，回退前应恢复升级前的完整数据目录。

在「用户管理」创建账号，填写固定登录名、可选显示名称、角色和应用范围。选择全部应用会包含将来创建的应用。限定范围的 Admin 只能配置已分配应用。角色权限见[功能矩阵](../README.zh-CN.md#功能矩阵)。修改用户需要再次验证 Owner 密钥，保存后该用户的旧会话失效。「更多操作」支持禁用、启用、强制退出、重置密钥、重置 MFA 和删除。重置 MFA 前请确认本人身份。创建及重置时仅显示一次新密钥。删除账号保留业务数据和审计记录。

应用权限按应用 ID 匹配。恢复备份不会替换本机账号或权限。跨实例导入前应禁用普通账号，核对应用 ID 和权限后再启用。「用户管理记录」显示最近 100 条用户管理事件。

### 主机命令

使用服务账号和相同数据目录执行。账号名为 2–48 位小写字母、数字或连字符。命令行创建的账号默认只读，可访问所有应用。需要限定范围时请直接通过控制台创建。

```sh
export LICENSE_DATA=/var/lib/license-server
bin=/opt/license-server/license-server
"$bin" account add analyst viewer
"$bin" account add manager admin
"$bin" account role manager viewer
"$bin" account rotate manager
"$bin" account rotate admin
"$bin" account revoke manager
"$bin" account mfa manager
"$bin" account reset-mfa manager
"$bin" account remove analyst
"$bin" account audit
```

- 新账号密钥和普通账号轮换后的密钥仅打印一次。默认管理员轮换时原子替换 `admin.key`。轮换、权限变更、撤销及 MFA 变更使该用户旧会话失效，不更换应用签名密钥。不要将终端输出写入工单、链接或 CI 日志。
- `mfa` 显示需要手动添加到验证器的 Base32 密钥。使用 SHA1、6 位、30 秒。输入验证码确认后生效，该验证码不可再次登录使用。等待下一组验证码。校准服务器时间，丢失验证器时由主机管理员执行 `reset-mfa` 并重新绑定。默认账号也支持 MFA。
- `account audit` 输出最近 200 条本机安全事件，包括登录、权限、发码、备份、恢复及演练结果。CLI 操作标记为 local。安全库包含 MFA 种子，操作系统权限应严格限制。它不会随授权备份迁移或回滚。将整个主机目录另外加密备份。安全日志写入失败会打印错误，需监控服务日志。

## 管理接口变化

`POST /admin` 的登录请求接受 `username`（默认 admin）、`token` 和可选 `otp`。其他请求沿用 Bearer 会话。控制台自动生成可编辑的订单行编号。订单集成应使用稳定的外部编号，例如以下请求。

```json
{"op":"generate","app":"demo-nas","order_id":"shop-42-line-1","idempotency_key":"checkout-42-1","count":2,"days":30,"note":"beta"}
```

至少提供一个标识，缺失的另一个默认取相同值。两个字段各自在当前实例内唯一，最多 128 个 UTF-8 字节。重试必须保持标识、应用、数量、天数和备注一致。首次返回 `ids` 与一次性 `codes`，重试返回相同编号、空码数组和 `replayed: true`，冲突返回 `ORDER_CONFLICT`。issued 仅表明已发码，不代表用户收到。明文丢失后按编号核对并重发，旧码失效。恢复早期快照后须核对快照以后的订单再恢复自动交付。

`list` 返回应用、聚合指标、当前账号、角色、版本及最近 500 条业务记录，不再返回全部授权。改用 `{"op":"licenses","cursor":0}`，每次最多 12 条。若 `more` 为 true，将最后一条的 id 用作下一页 cursor。可传 app、query、status，按 id 可查单条。status 使用固定值「已转换、已停用、已到期、未绑定、试用中、已激活」。旧管理脚本应处理 HTTP 401、403、409、429、503 和非 JSON 响应。

## 恢复、回退与自动备份

导入支持旧版 .lsbak。控制台先预览版本、时间及应用、授权、设备数量变化，再勾选替换。请先暂停外部写入及验证流量。预览后如发生新写入，提交会返回 409，必须重新预览。切换前服务等待在途写入完成，再在维护期间拒绝新的业务请求（503）。客户端应稍后重试。自动加密快照失败时不会切换。

回退时将根目录中的 `before-restore-*.lsbak` 当作导入文件，使用同目录 `recovery.key` 内的密码和当前管理员密钥。保护并另行保存恢复密钥。旧数据目录也会保留，检查 CURRENT 和磁盘使用后再人工清理。备份上限为 64 MiB，接近上限时提前安排停机文件备份。新格式包含订单记录，不含账号、安全日志、会话或部署配置。

定时任务默认未启用。准备只有服务账号可读的 `/etc/license-server/backup.key`（0600，至少 12 个字符，建议随机生成且异地保管）。将 [backup.sh](../deploy/backup.sh) 安装到 `/opt/license-server/backup.sh`，权限 0755。复制 [service](../deploy/license-backup.service) 和 [timer](../deploy/license-backup.timer) 到 `/etc/systemd/system/`。可在服务用户环境先单独测试。

```sh
export LICENSE_BACKUP_PASSWORD_FILE=/etc/license-server/backup.key
"$bin" backup /var/lib/license-server/manual.lsbak
"$bin" drill /var/lib/license-server/manual.lsbak
```

可选异地备份需安装 rclone，并在 `/etc/license-server/backup.env` 设置 `LICENSE_BACKUP_REMOTE=remote:bucket/license` 和 `RCLONE_CONFIG=/etc/license-server/rclone.conf`。使用服务账号可访问的配置和最小权限。未设置远端时仅在本机保存。用主机管理权限执行：

```sh
systemctl daemon-reload
systemctl start license-backup.service
journalctl -u license-backup.service -n 30
systemctl enable --now license-backup.timer
```

每日 UTC 03:00 起随机延迟最多 10 分钟。任务先在隔离目录验证恢复，配置远端后再上传、回读、比对并再次演练。全部通过后才清理超过约 30 天的本地定时文件和恢复前快照。远端保留策略由存储端配置。监控任务失败并定期在另一台主机验证完整恢复和旧客户端刷新。
