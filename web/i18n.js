"use strict";
let locale =
  localStorage.getItem("language") ||
  (/^zh/i.test(navigator.language) ? "zh-CN" : "en");
const english = {
  用户管理: "Users",
  所有者: "Owner",
  运营人员: "Operator",
  只读用户: "Viewer",
  创建用户: "Create user",
  编辑用户: "Edit user",
  启用账号: "Enable account",
  禁用账号: "Disable account",
  重置登录密钥: "Reset sign-in key",
  重置双因素认证: "Reset MFA",
  强制退出: "Sign out everywhere",
  删除用户: "Delete user",
  "账号|角色|状态|MFA|最近登录|应用范围|操作":
    "Account|Role|Status|MFA|Last sign-in|App access|Actions",
  已禁用: "Disabled",
  正常: "Active",
  更多操作: "More actions",
  用户管理记录: "User management history",
  "时间|操作人|操作|账号与结果": "Time|Actor|Action|Account and result",
  当前所有者密钥: "Current owner key",
  显示名称: "Display name",
  角色: "Role",
  所有当前及未来的应用: "All current and future apps",
  "保存后，该用户需要重新登录。": "Saving signs this user out.",
  请至少选择一个有效应用: "Select at least one valid app",
  "仅查看授权范围内的数据。": "Read data for assigned apps.",
  "可发码、延期、解绑和停用授权。":
    "Issue, extend, unbind and disable licenses.",
  "可管理授权和应用配置。只有全部应用权限允许创建应用。":
    "Manage licenses and app settings. Creating apps requires access to all apps.",
  "删除后无法恢复该账号，应用和授权记录将保留。":
    "Account deletion is permanent. Apps and licenses are retained.",
  "旧密钥立即失效。新密钥只显示一次。":
    "The old key stops working immediately. The new key appears only once.",
  "该用户下次登录将只需账号和密钥。":
    "The next sign-in will require only the account and key.",
  "恢复该账号的登录权限。": "Allow this account to sign in again.",
  "该用户将退出所有会话，且无法登录。":
    "End all sessions and block new sign-ins.",
  "该用户需要在所有设备上重新登录。":
    "Require this user to sign in again on all devices.",
  "账号或角色无效，请使用 2–48 位小写字母、数字或连字符":
    "Invalid account or role. Use 2–48 lowercase letters, digits or hyphens.",
  "账号已存在或已被删除，请刷新后再试":
    "Account exists or was deleted. Refresh and try again.",
  暂无可访问的应用: "No apps available",
  "登录密钥只显示一次，请安全交给用户":
    "Share this key securely. It appears only once.",
  "加载中…": "Loading…",

  "使用账号和登录密钥登录。": "Enter your account and sign-in key.",
  登录密钥: "Sign-in key",
  输入登录密钥: "Enter your sign-in key",
  登录密钥不正确: "Incorrect sign-in key",
  账号: "Account",
  动态验证码: "Authenticator code",
  账号安全: "Account security",
  双因素认证: "Two-factor authentication",
  已启用: "Enabled",
  未启用: "Disabled",
  启用双因素认证: "Enable two-factor authentication",
  关闭双因素认证: "Disable two-factor authentication",
  确认启用: "Confirm and enable",
  确认关闭: "Confirm and disable",
  下一步: "Continue",
  "变更后，其他设备上的会话将退出。":
    "This change will sign out your other sessions.",
  "登录时需要密钥和验证器中的动态码。":
    "Sign in with your key and an authenticator code.",
  "启用后，登录时还需要验证器生成的 6 位动态码。":
    "Once enabled, sign-in also requires a six-digit code from your authenticator.",
  "用验证器扫码或手动输入密钥，在 5 分钟内验证。请勿分享二维码或密钥。":
    "Scan with your authenticator or enter the setup key manually. Confirm within five minutes. Keep both private.",
  账号或密钥不正确: "Incorrect account or key",
  "安全设置已变化，请刷新后再试":
    "Security settings changed. Refresh and try again.",
  "验证码无效或已使用，请等待下一组验证码":
    "Invalid or used code. Wait for the next code.",
  "二维码已过期，请关闭后重新绑定": "Setup expired. Close and start again.",
  订单行编号: "Order line ID",
  "已发码，请按编号查看或重发":
    "Already issued. Look up these IDs to view or reissue",
  订单编号或请求标识已用于其他参数:
    "Order or request ID conflicts with a previous request",
  请填写订单行编号: "Enter an order line ID",
  没有操作权限: "Permission denied",
  "正在恢复备份，请稍后再试": "Restoring a backup. Try again shortly.",
  "未找到接口，请检查代理路由": "Endpoint missing. Check the proxy routes.",
  "请求体过大，请检查文件及代理限制":
    "Payload too large. Check the file and proxy limits.",
  "网关异常，请检查服务状态": "Gateway error. Check the service.",
  "服务响应异常，请检查反向代理":
    "Unexpected response. Check the reverse proxy.",
  预览恢复: "Preview restore",
  "当前 → 恢复后": "Current → After restore",
  "应用 / 授权 / 设备": "Apps / Licenses / Devices",
  "数据已变化，请重新预览": "Data changed. Preview again.",
  "替换前会自动创建加密快照。":
    "An encrypted snapshot will be created before replacement.",
  只读: "Read only",

  备份迁移: "Backups",
  备份与迁移: "Backup and migration",
  "备份包含全部应用、授权、设备、操作记录和应用签名私钥，不包含管理员密钥和登录会话。":
    "Backups include all apps, licenses, devices, activity and private signing keys. The admin key and sessions stay on this server.",
  "请单独保管备份密码，遗失后无法恢复。仅导入可信来源的 .lsbak 文件，大小上限为 64 MiB。":
    "Store the password separately. Lost passwords cannot be recovered. Only import trusted .lsbak files up to 64 MiB.",
  导出备份: "Export backup",
  导入备份: "Import backup",
  确认替换: "Replace all data",
  下载备份: "Download backup",
  "导入将替换所有应用、授权和签名私钥，并使所有会话失效。请先导出当前数据。导入后使用本机管理员密钥重新登录。":
    "Import replaces all apps, licenses and signing keys and signs everyone out. Export the current data first. Sign back in with this server’s admin key.",
  备份文件: "Backup file",
  "备份密码（至少 12 个字符）": "Backup password (at least 12 characters)",
  我确认替换当前全部数据: "I agree to replace all current data",
  再次输入备份密码: "Repeat backup password",
  两次输入的密码不一致: "Passwords do not match",
  "备份超过 64 MiB 上限": "Backup exceeds the 64 MiB limit",
  "处理中…": "Working…",
  "导入失败，请检查备份文件、密码和磁盘空间。":
    "Import failed. Check the file, password and available disk space.",
  其他备份操作正在进行: "Another backup operation is in progress",
  "已恢复备份，请重新登录": "Backup restored. Sign in again.",

  概览: "Overview",
  应用管理: "Apps",
  授权码管理: "Licenses",
  操作记录: "Activity",
  设备管理: "Devices",
  创建应用: "Create app",
  编辑应用: "Edit app",
  生成授权码: "Generate codes",
  激活授权: "Activate license",
  开始试用: "Start trial",
  恢复授权: "Enable license",
  停用授权: "Disable license",
  延期: "Extend",
  修改备注: "Edit note",
  解绑并重发: "Unbind and reissue",
  重发授权码: "Reissue code",
  已转换: "Converted",
  已停用: "Disabled",
  已到期: "Expired",
  未绑定: "Unbound",
  试用中: "Trial",
  已激活: "Active",
  管理员密钥不正确: "Incorrect admin key",
  "登录已失效，请重新登录": "Session expired. Sign in again.",
  "操作过于频繁，请稍后重试": "Too many requests. Try again later.",
  操作失败: "Operation failed",
  已刷新: "Refreshed",
  接入应用: "Apps",
  "7 天内到期": "Expiring in 7 days",
  接入第一个应用: "Add your first app",
  "配置试用与离线策略后，即可生成授权码。":
    "Set trial and offline limits to start issuing license codes.",
  应用概况: "App overview",
  最近操作: "Recent activity",
  "搜索名称或应用 ID": "Search by name or app ID",
  "搜索编号、尾号、设备后缀或备注":
    "Search by ID, code ending, device suffix or note",
  "搜索最近 500 条操作": "Search the last 500 actions",
  应用: "App",
  全部应用: "All apps",
  状态: "Status",
  全部状态: "All statuses",
  "共 {n} 条": "Total: {n}",
  上一页: "Previous",
  下一页: "Next",
  "查看全部 ›": "View all ›",
  暂无匹配记录: "No matching records",
  "应用|试用期|离线期限|刷新间隔|新激活|操作":
    "App|Trial|Offline limit|Refresh interval|New activations|Actions",
  " 天": " d",
  关闭: "Off",
  " 小时": " h",
  允许: "Allowed",
  授权码: "Codes",
  配置: "Settings",
  "编号及尾号|应用|状态|设备后缀|有效期|备注|操作":
    "ID and code ending|App|Status|Device suffix|Validity|Note|Actions",
  自动试用: "Automatic trial",
  长期: "Perpetual",
  详情: "Details",
  "操作|应用|授权编号|说明|时间": "Action|App|License ID|Details|Time",
  确认: "Confirm",
  设备详情: "Device details",
  配置应用: "App settings",
  应用名称: "App name",
  "示例应用 Demo": "Demo app",
  "应用 ID · 创建后不可修改": "App ID · Cannot be changed later",
  试用天数: "Trial days",
  离线天数: "Offline days",
  "刷新间隔（小时）": "Refresh interval (hours)",
  允许新设备试用: "Allow trials on new devices",
  允许生成授权码与新激活: "Allow new codes and activations",
  设备信息收集策略: "Device data collection",
  "设备摘要和验证时间用于授权。环境信息需客户端同意。关闭并保存会清除对应的历史信息。":
    "Licensing uses the device digest and verification times. Environment data requires consent. Turning off a category and saving deletes its history.",
  "Ed25519 验签公钥": "Ed25519 verification key",
  "关闭新增不影响已绑定设备的验证。":
    "Existing devices can still verify their licenses if you turn off new trials or activations.",
  保存: "Save",
  请先在应用配置中允许新激活: "Enable new activations in app settings first.",
  生成数量: "Number of codes",
  "有效天数 · 0 表示长期": "Validity in days · 0 for perpetual",
  "备注（可选）": "Note (optional)",
  "每个码仅绑定一台设备。首次激活后计时，已有试用剩余时间将保留。":
    "Each code binds to one device. The term starts at first activation and includes any remaining trial time as extra days.",
  生成: "Generate",
  "授权详情 #": "License #",
  "创建时间　": "Created ",
  "首次绑定　": "First bound ",
  "到期时间　": "Expires ",
  尚未激活: "Pending activation",
  "备注　": "Note ",
  "查看关联设备 · …": "View linked device · …",
  "下次成功验证时限制使用。离线设备可用至凭证到期。":
    "Access ends at the next successful check. Offline devices can continue until their lease expires.",
  "恢复验证，原到期时间不变。":
    "Resume verification with the original expiration date.",
  "旧码立即失效，已绑定设备保持不变。":
    "The old code stops working immediately. The device stays bound.",
  "旧码失效并释放设备，生成新码。原截止时间不变。":
    "Invalidate the old code, release the device and issue a new code. The expiration date stays the same.",
  备注: "Note",
  增加天数: "Days to add",
  授权码已生成: "License codes generated",
  "完整授权码仅显示一次，请在关闭前保存。":
    "Save the full codes before closing. You will only see them once.",
  "共 {n} 个": "Codes: {n}",
  复制全部: "Copy all",
  下载文本: "Download text file",
  已保存: "Saved",
  已复制: "Copied",
  请手动复制: "Copy manually",
  应用版本与变更历史: "App version and version history",
  "平台、设备型号与系统": "Platform, device model and OS",
  硬件规格: "Hardware",
  "语言、时区与代理开关": "Language, time zone and proxy settings",
  验证状态和错误摘要: "Verification status and error summaries",
  桌面应用: "Desktop",
  移动应用: "Mobile",
  小程序: "Mini program",
  浏览器插件: "Browser extension",
  网页: "Web",
  其他: "Other",
  平台: "Platform",
  设备类型: "Device type",
  厂商: "Manufacturer",
  型号: "Model",
  操作系统: "Operating system",
  系统版本: "OS version",
  系统构建: "OS build",
  架构: "Architecture",
  部署方式: "Deployment",
  运行框架: "Runtime",
  框架版本: "Runtime version",
  浏览器: "Browser",
  浏览器版本: "Browser version",
  宿主平台: "Host platform",
  宿主版本: "Host version",
  基础库: "Base library",
  分发环境: "Distribution",
  处理器: "CPU",
  核心数: "CPU cores",
  内存范围: "Memory range",
  虚拟化: "Virtualized",
  时区: "Time zone",
  系统语言: "System language",
  应用语言: "App language",
  配置代理: "Proxy enabled",
  应用版本: "App version",
  构建号: "Build number",
  发布渠道: "Release channel",
  安装来源: "Install source",
  "SDK 版本": "SDK version",
  全部平台: "All platforms",
  全部验证结果: "All results",
  搜索设备: "Search devices",
  "设备后缀、型号、系统或版本": "Device suffix, model, OS or version",
  验证结果: "Verification result",
  成功: "Success",
  异常: "Failed",
  暂无记录: "No records",
  "每个应用独立识别设备。最近验证反映授权连接情况，不能代表实际使用时长。":
    "Each app identifies devices separately. Verification times show when the device contacted the server, not how long the app was used.",
  "设备|应用|平台与系统|应用版本|最近请求|验证结果|操作":
    "Device|App|Platform and OS|App version|Last request|Result|Actions",
  未上报型号: "Unknown model",
  "第 {n} 页": "Page {n}",
  运行环境: "Runtime environment",
  应用信息: "App information",
  语言与网络: "Language and network",
  是: "Yes",
  否: "No",
  "关联授权 #": "Linked license #",
  暂无关联授权: "No linked license",
  "尚无可选设备信息。旧客户端或关闭收集时仅展示授权记录。":
    "No optional device data. Older clients and apps with collection disabled show only licensing records.",
  验证记录: "Verification history",
  首次登记: "First registered",
  最近请求: "Last request",
  最近成功: "Last success",
  验证次数: "Checks",
  最近结果: "Latest result",
  "失败 / 连续失败": "Failures / consecutive",
  "版本变更 · 最近 30 条": "Last 30 version changes",
  "验证失败 · 近 30 天": "Failed checks in the last 30 days",
  " 次 · ": " · ",
  登录授权控制台: "Sign in to License Server",
  "使用服务器初始化时生成的管理员密钥。":
    "Use the admin key generated during server setup.",
  管理员密钥: "Admin key",
  输入管理员密钥: "Enter admin key",
  登录控制台: "Sign in",
  控制台: "Console",
  管理员: "Admin",
  退出: "Sign out",
  授权控制台: "License console",
  刷新: "Refresh",
  取消: "Cancel",
  参数超出范围: "Value out of range",
  "应用 ID 需为 2–48 位小写字母、数字或短横线":
    "Use 2–48 lowercase letters, digits or hyphens for the app ID.",
  "应用不存在或 ID 已被占用": "App not found or ID already in use.",
  "备注最多 80 字": "Notes can contain up to 80 characters.",
  请填写应用名称: "Enter an app name (1–40 characters).",
  缺少激活策略: "Missing activation policy.",
  缺少试用策略: "Missing trial policy.",
  该应用已关闭发码: "Code generation is disabled for this app.",
  未找到此应用的授权: "License not found for this app.",
  "记录已变更，请刷新": "Record changed. Refresh and try again.",
  长期授权无需延期: "Perpetual licenses do not need extensions.",
  仅正式码支持此操作: "This action requires a license code.",
  无效操作: "Invalid operation.",
  无效的设备策略: "Invalid device policy.",
  请指定应用和设备: "Specify an app and device.",
  未找到设备: "Device not found.",
};
function t(key) {
  return locale === "en" && Object.hasOwn(english, key) ? english[key] : key;
}

// Existing audit rows contain formatted Chinese text. Keep names and stored rows intact.
function auditDetail(action, detail) {
  if (locale !== "en") return detail;
  switch (action) {
    case "create":
    case "edit":
      return detail.replace(
        / · 试用 (\d+) 天 · 离线 (\d+) 天 · 刷新 (\d+) 小时 · 试用 (true|false) \/ 激活 (true|false)$/,
        " · Trial $1 d · Offline $2 d · Refresh $3 h · Trials $4 / Activations $5",
      );
    case "generate":
      return detail.replace(
        /^共 (\d+) 个 · (长期|\d+ 天)$/,
        (_, count, duration) =>
          "Codes: " + count + " · " + t(duration).replace(/ 天$/, " d"),
      );
    case "extend":
      return detail.replace(/^增加 (\d+) 天$/, "Extended by $1 d");
    default:
      return detail;
  }
}
