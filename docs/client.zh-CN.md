# 客户端接入

[English](client.md) · [使用说明](../README.zh-CN.md)

只调用 POST /v1/apps/{app_id}/verify，Content-Type 为 application/json。完整可运行的签名示例见 [联调测试](../tests/smoke.cjs)。所有时间为 Unix 秒。所有二进制字段采用无填充 Base64URL。每个请求生成独立的 16 字节随机 nonce。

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

## 可选设备信息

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
