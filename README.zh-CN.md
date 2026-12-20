# License Server 0.2.1

简体中文 · [English](README.md) · [产品路线图](ROADMAP.zh-CN.md) · [数据库选型](docs/storage.zh-CN.md) · [v0.2 升级与运维](docs/operations.zh-CN.md)

独立的多应用授权服务，内置简体中文和英文 Web 控制台。一个 Rust 可执行文件包含全部静态资源，SQLite 存储授权及审计记录。支持 Linux 和 macOS。适合同一运营方管理的单实例服务，支持独立管理员、只读账号和可选双因素认证，不包含支付业务。

**升级注意**　客户端验证协议保持 v1。管理端发码需要订单行编号或幂等键，授权列表改用 `licenses`，导入必须先预览。请在升级前阅读[管理接口与回退说明](docs/operations.zh-CN.md)。定时和异地备份需另行启用。

登录后可在「账号安全」为当前账号启用或关闭双因素认证。只有已启用的账号在密钥验证通过后才会看到动态码输入框。

## 功能概览

- 为每个应用单独管理签名密钥、试用期与离线验证期限。
- 批量发码，支持激活、延期、停用和换机解绑。
- 按平台和版本查看设备，按应用控制诊断信息的收集范围。

**部署提醒**　每个实例都应自行初始化密钥。请勿提交或公开数据目录、授权码、备份或带有真实设备信息的截图。

## 本机运行

在项目根目录执行以下命令。首次运行才需要 init，它不会覆盖已有密钥。

```sh
cargo build --locked --release
./target/release/license-server init
./target/release/license-server
```

浏览器打开 http://127.0.0.1:9081 ，使用本机 data/admin.key 文件中的随机管理员密钥登录。不要把密钥贴到聊天、截图或 URL。登录后令牌仅在当前浏览器标签会话中保存，8 小时后过期，退出或服务重启后失效。轮换默认管理员密钥时，以服务用户执行 `license-server account rotate admin`。不要移走应用签名私钥。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| LICENSE_DATA | data | 数据目录，权限 0700 |
| ADMIN_ADDR | 127.0.0.1:9081 | 内部管理页及管理接口，不向公网开放 |
| API_ADDR | 127.0.0.1:9080 | 仅验证接口，生产环境由 HTTPS 代理转发 |

## 控制台操作

首次打开时，中文浏览器默认显示简体中文，其他语言默认显示英文。可在登录页或控制台点击「English」或「简体中文」切换，浏览器会保存选择。切换语言时保持登录，并保留当前页面、筛选条件和搜索内容。

1. 在「应用管理」创建应用。例如，设置应用 ID 为 demo-nas、7 天试用、离线 7 天、每 24 小时刷新。应用 ID 固定。打开配置复制 Ed25519 验签公钥，通过可信构建流程内置到客户端。测试与生产应使用独立实例和密钥。
2. 在「授权码管理」生成 1 至 100 个授权码，0 天表示长期。完整码只能在当次窗口复制或下载，文本文件须保密。失去明文后可重发，旧码立即失效。仅重发不会解除原设备绑定。
3. 通过编号、尾号、备注或设备后缀查找记录。授权详情可停用、恢复、延期和编辑备注。换机先核对用户，再选「解绑并重发」，保留首次激活时间和到期日。旧设备离线凭证可能继续使用到原凭证截止。
4. 试用按应用及设备去重。正式码首次使用保留同一设备密钥对应的剩余试用时间。转换后的试用不能重新领取。管理员关闭新增试用或激活不会中断已绑定设备的验证。过期码延期从当前时间起算，未绑定的新码延期增加可用天数。
5. 「操作记录」显示最近 500 条成功变更。控制台点击刷新获取最新状态。「设备管理」使用服务端分页，支持应用、平台、最近验证结果和关键字筛选，点「详情」可查看设备及关联授权。授权列表使用服务端游标分页。

## 客户端接入

只调用 POST /v1/apps/{app_id}/verify，Content-Type 为 application/json。完整可运行的签名示例见 [联调测试](tests/smoke.cjs)。所有时间为 Unix 秒。所有二进制字段采用无填充 Base64URL。每个请求生成独立的 16 字节随机 nonce。

1. 构造 JSON，字段如下。设备端保存独立生成的 Ed25519 私钥，不发送私钥。device 是各应用专用的 32 字节设备摘要，public_key 是 32 字节原始公钥。
2. 将 JSON 的 UTF-8 字节编码为 payload。签名原文为 `v1/{app_id}/request/{payload}`。提交 JSON 对象，包含 payload 和编码后的 signature。
3. 回包同样包含 payload 与 signature，必须用预置应用公钥验证原文 `v1/{app_id}/response/{payload}`，不得重新序列化。核对 version=1、app、op、nonce、device、public_key、time、id 及 rev，拒绝过期或旧状态响应。请求允许 300 秒时差，同一应用禁止重复 nonce。
4. 仅 status 为 OK 时保存新凭证。读取 kind、id、rev、expires、lease_until 和 refresh_hours。expires 为空代表长期授权，仍受 lease_until 限制。refresh 使用服务器返回的编号，客户端不需要保存完整授权码。

```json
{
  "op": "trial",
  "device": "<设备摘要>",
  "public_key": "<设备公钥>",
  "time": 1797472800,
  "nonce": "<随机数>",
  "first_open": 1797472700
}
```

| op | 额外字段 | 用途 |
| --- | --- | --- |
| trial | first_open 可选 | 自动试用或取回原试用，不重复计时 |
| activate | code | 首次绑定或同设备重复激活 |
| refresh | id 整数 | 核验当前试用或正式码 |

业务结果在签名响应中。EXPIRED、REVOKED、UNBOUND、DEVICE_MISMATCH 需核对当前绑定后处理；DEVICE_LIMIT、ALREADY_ACTIVE、INVALID_LICENSE、TRIAL_DISABLED、ACTIVATION_DISABLED 表示此次申请失败，不得覆盖原有效授权。网络故障、验签失败、HTTP 400/429/500 等不能用作撤销证据。首次离线临时体验、设备标识计算与功能限制由各应用实现。自注册设备公钥只证明设备持有密钥，不能保证硬件身份真实。

## Linux 部署准备

在与目标服务器匹配的 Linux 环境执行 cargo build --locked --release。将可执行文件安装到 /opt/license-server/license-server。参考 [systemd 单元](deploy/license-server.service) 和 [Nginx 配置](deploy/nginx.conf.example)。以下是新服务器示例，需按实际环境调整。

```sh
sudo useradd --system --home-dir /var/lib/license-server --shell /usr/sbin/nologin license-server
sudo install -d -m 0700 -o license-server -g license-server /var/lib/license-server
sudo install -D -m 0755 target/release/license-server /opt/license-server/license-server
sudo -u license-server env LICENSE_DATA=/var/lib/license-server /opt/license-server/license-server init
sudo install -m 0644 deploy/license-server.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now license-server
```

通过 SSH 隧道管理，示例为 `ssh -N -L 19081:127.0.0.1:9081 user@host`，随后访问 http://127.0.0.1:19081 。公网只代理 9080 的验证路径，安全组不开放 9080/9081。禁止代理记录请求正文。内置验证限流按直连地址计数，反向代理后同一地址共享每分钟 600 次上限，另需在代理入口按真实客户端限流。验证开放前还需测试匿名试用滥用、磁盘告警、证书续期和容量上限。

## 整库备份与迁移

1. 通过本机或 SSH 隧道登录，打开「备份迁移 → 导出备份」。再次输入本机管理员密钥，设置至少 12 个字符的独立强密码并确认，下载 `.lsbak`。单独保管密码，遗失后无法找回。导出使用 SQLite 一致性快照，可在线执行。
2. 迁移时先暂停源端写入和验证流量，再做最后一次导出。目标端使用支持该功能的同版本程序。全新实例先执行 `init`，已有实例先导出当前数据。导入是整库替换，备份之后的变更不会合并，旧备份可能恢复已撤销的授权。
3. 在目标端选择「导入备份」，选择可信文件，输入**目标端管理员密钥**和**导出时设置的密码**，点击「预览恢复」并核对差异，勾选确认后点击「确认替换」。系统在独立目录检查数据、外键和签名密钥，校验失败不会切换。成功后所有管理会话失效。重新登录，核对应用公钥、设备绑定和到期日，并用原客户端刷新验证后再切换流量。

文件包含所有应用及签名私钥、授权、完整审计记录、请求防重放记录、设备、收集策略、版本历史及错误摘要，不包含 `admin.key`、登录会话和部署配置。采用 PBKDF2-HMAC-SHA256 和 AES-256-GCM 加密。当前上限为 64 MiB，按加密文件大小计算。请预留内存和磁盘空间。备份接口只在管理端口提供，切勿公开或记录请求正文。

每次导入会在 `LICENSE_DATA` 下创建独立的 `restore-*` 目录，`CURRENT` 指向生效目录。原数据仍留在本机，首次导入前的数据在根目录。回退时优先重新导入操作前导出的文件。手工备份须先停服务，完整保存整个数据目录（含 `CURRENT`、数据库及 WAL、各密钥），加密并保留权限。旧版程序不识别 `CURRENT`。确认迁移成功后按需清理已停用的副本，避免误删生效目录和根目录的 `admin.key`。禁止在生产数据目录运行测试。

## 验证

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
python3 tests/operations.py
node tests/smoke.cjs
UI=1 node tests/smoke.cjs
```

基础测试使用 Node.js 22+ 内置模块。UI 测试还需要可通过 require 加载的 playwright 和本机 Google Chrome。测试使用临时数据、随机回环端口，结束后销毁测试密钥，界面截图保存在 target/console.png。

## v0.1.1 设备信息与兼容性

更新前备份数据库及密钥。停止旧实例，在相同数据目录启动新程序即可。启动自动增加设备、采集策略、版本历史和错误摘要表，从原有绑定回填每个应用内的设备及首次登记日期。旧数据无法推断最近验证时间。没有设备绑定的未用授权码不会创建虚假设备。管理员密钥不变，升级后重新登录。

验证协议仍为 v1。在**原签名载荷内部**增加可选的 metadata 对象，再按原协议编码和签名。仅在新版服务部署后发送此字段。旧客户端可继续省略，已保存的资料不会被省略字段的请求覆盖。下例为模拟数据。

```json
{
  "metadata": {
    "metadata_version": 1,
    "consent": true,
    "platform": "nas",
    "app_version": "0.23.0",
    "build_number": "0008",
    "release_channel": "beta",
    "install_channel": "official",
    "sdk_version": "1.0",
    "device_info": {
      "manufacturer": "Synology",
      "model": "DS923+",
      "os_name": "DSM",
      "os_version": "7.2.2",
      "os_build": "72806",
      "architecture": "x86_64",
      "memory_bucket": "8-16GB"
    },
    "environment": {"timezone":"Asia/Shanghai","locale":"zh-CN","app_language":"zh-CN"},
    "platform_info": {"deployment":"SPK","cpu_cores":2,"proxy_enabled":true}
  }
}
```

| platform | platform_info 常用字段 |
| --- | --- |
| nas | deployment、cpu_model、cpu_cores、virtualized、proxy_enabled |
| desktop | runtime、runtime_version、cpu_model、cpu_cores |
| mobile | distribution |
| mini_program | host（宿主应用名称）、host_version、base_library |
| extension、web | browser、browser_version、manifest_version |
| other | 可仅提供通用设备信息 |

- 客户端先取得用户选择，仅发送允许的字段。设备详情由客户端自报，不作为授权依据。版本和基础环境默认允许接收，硬件和语言网络默认关闭，在「应用管理 → 配置 → 设备信息收集策略」启用。关闭某组并保存会删除该应用对应资料，包括版本或错误历史。策略仅控制服务端存储，客户端仍须自行控制发送范围。
- 仅验证成功且 consent 为 true 的 v1 元数据按完整快照更新。字符串限 96 个 UTF-8 字节，版本号、构建号均用字符串。cpu_cores 为 1–4096 整数，virtualized、proxy_enabled 为布尔值。忽略非法字段。不得上传原始设备编号、IP、账号、地址或密钥。已绑定客户端可在签名请求中发送 {"metadata":{"consent":false}} 清除该设备的可选快照和版本历史。
- 同一摘要在不同应用中独立统计。控制台仅显示摘要后 8 位，通过内部编号关联授权。按版本与构建号去重，保留最近 30 次变更。未绑定、无效签名、重放和设备公钥不符的请求不会计入他人设备。解绑后保留原设备历史，失去关联，不把旧资料迁移给新设备。
- 最近请求、成功时间和请求计数来自服务端。开启授权诊断时，按 UTC 日和业务错误码聚合近 30 天的失败次数，在后续有效设备请求时清理旧摘要。关闭诊断会清除失败明细和状态。网络不通或签名未通过的错误不会出现在该设备的历史中。验证次数不能代表用户主动使用次数。本版不解析 IP 地区，不提供运营分析。
- 管理员使用 POST /admin，操作 devices 支持 app、platform、query、status（ok、error、unknown）、page（从 0 开始），每页 12 条。操作 device 需要 app 和设备内部 id。联调示例见 tests/smoke.cjs。

## 许可证

[MIT License](LICENSE) © 2026 yuanpli。本许可适用于本仓库中的授权服务和管理控制台。接入服务的独立应用遵循各自的许可协议。
