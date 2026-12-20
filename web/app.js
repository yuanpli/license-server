"use strict";
const $ = (id) => document.getElementById(id),
  dialog = document.querySelector("dialog"),
  view = $("view");
const paths = [
  "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
  "M14 10a6 6 0 1 0 0 4h3v3h4v-7zM7 12h.2",
  "M4 5v5h5M4 10a9 9 0 1 1 1 7M12 7v5l4 2",
  "M12 5v14M5 12h14",
  "M20 4v6h-6M4 20v-6h6M4 10a8 8 0 0 1 15-2M20 14a8 8 0 0 1-15 2",
  "M4 12l5 5L20 6",
  "M12 3a9 9 0 1 1-.01 0M12 7v6M12 16v.1",
];
const icon = (i) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[i] +
  '"/></svg>';
paths.push("M2 4h14v12H2zM9 16v4m-4 0h8M16 9h6v11h-6z");
const names = ["概览", "应用管理", "授权码管理", "操作记录", "设备管理"];
const verbs = {
  create: "创建应用",
  edit: "编辑应用",
  generate: "生成授权码",
  activate: "激活授权",
  trial: "开始试用",
  enable: "恢复授权",
  disable: "停用授权",
  extend: "延期",
  note: "修改备注",
  unbind: "解绑并重发",
  replace: "重发授权码",
};
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
let session = sessionStorage.getItem("session"),
  data,
  page = 0,
  index = 0,
  app = "",
  status = "",
  query = "",
  timer,
  submit,
  locked = false;
const date = (t) =>
  t
    ? new Date(t * 1000).toLocaleString("zh-CN", {
        hour12: false,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
const button = (act, text, id = "", cls = "link") =>
  '<button class="' +
  cls +
  '" data-act="' +
  act +
  '" data-id="' +
  id +
  '">' +
  text +
  "</button>";
const appName = (id) => esc(data.apps.find((a) => a.app === id)?.name || id);
const badge = (text, style) =>
  '<span class="badge ' + style + '">' + text + "</span>";
function state(i) {
  if (i.converted) return "已转换";
  if (i.disabled) return "已停用";
  if (i.expires && i.expires <= data.now) return "已到期";
  if (!i.device) return "未绑定";
  return i.kind === "trial" ? "试用中" : "已激活";
}
const colors = {
  已转换: "muted",
  已停用: "bad",
  已到期: "warn",
  未绑定: "muted",
  试用中: "trial",
  已激活: "ok",
};
function notify(msg) {
  clearTimeout(timer);
  $("toast").textContent = msg;
  $("toast").hidden = false;
  timer = setTimeout(() => ($("toast").hidden = true), 3000);
}
function signOut() {
  sessionStorage.removeItem("session");
  session = null;
  data = null;
  view.replaceChildren();
  dialog.close();
  $("shell").hidden = true;
  $("login").hidden = false;
}
async function api(op, p = {}) {
  const r = await fetch("/admin", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (session || ""),
    },
    body: JSON.stringify({ ...p, op }),
  });
  if (r.status === 401) {
    signOut();
    throw Error(op === "login" ? "管理员密钥不正确" : "登录已失效，请重新登录");
  }
  if (r.status === 429) throw Error("操作过于频繁，请稍后重试");
  const v = await r.json();
  if (!r.ok) throw Error(v.error || "操作失败");
  return v;
}
async function load() {
  data = await api("list");
  $("login").hidden = true;
  $("shell").hidden = false;
  render();
}
$("login").onsubmit = async (e) => {
  e.preventDefault();
  $("error").textContent = "";
  try {
    session = (await api("login", { token: e.target.token.value })).session;
    sessionStorage.setItem("session", session);
    e.target.reset();
    await load();
  } catch (e) {
    $("error").textContent = e.message;
  }
};
$("logout").onclick = async () => {
  try {
    await api("logout");
  } finally {
    signOut();
  }
};
$("reload").innerHTML = icon(5);
$("reload").onclick = () =>
  load()
    .then(() => notify("已刷新"))
    .catch((e) => notify(e.message));
function switchPage(p, id = "") {
  page = p;
  platform = "";
  app = id;
  query = status = "";
  index = 0;
  render();
}
function render() {
  document.querySelector("nav").innerHTML = [0, 1, 2, 4, 3]
    .map((i) =>
      button(
        "page",
        icon(i === 4 ? 8 : i) + names[i],
        i,
        i === page ? "active" : "",
      ),
    )
    .join("");
  $("crumb").textContent = document.querySelector("main h1").textContent =
    names[page];
  const create = page === 1 || !data.apps.length;
  $("create").innerHTML = icon(4) + (create ? "创建应用" : "生成授权码");
  $("create").onclick = () => (create ? edit() : generate());
  const rows = data.items;
  const metrics = [
    ["接入应用", data.apps.length, 1],
    ["已激活", rows.filter((i) => state(i) === "已激活").length, 6],
    ["试用中", rows.filter((i) => state(i) === "试用中").length, 3],
    [
      "7 天内到期",
      rows.filter(
        (i) =>
          ["已激活", "试用中"].includes(state(i)) &&
          i.expires &&
          i.expires <= data.now + 604800,
      ).length,
      7,
    ],
  ];
  if (!data.apps.length) {
    view.innerHTML =
      '<div class="panel empty">' +
      icon(1) +
      "<h2>接入第一个应用</h2>配置试用与离线策略后，即可生成授权码。<br>" +
      button("new", "创建应用", "", "primary") +
      "</div>";
    return;
  }
  if (page === 0) {
    view.innerHTML =
      '<div class="grid">' +
      metrics
        .map(
          ([n, v, i]) =>
            '<article><div class="row"><p>' +
            n +
            "</p><i>" +
            icon(i) +
            "</i></div><b>" +
            v +
            "</b></article>",
        )
        .join("") +
      "</div>" +
      panel("应用概况", 1, apps(data.apps.slice(0, 5))) +
      panel("最近操作", 3, events(data.events.slice(0, 6)));
    return;
  }
  const options = data.apps
    .map(
      (a) =>
        '<option value="' +
        a.app +
        '" ' +
        (app === a.app ? "selected" : "") +
        ">" +
        esc(a.name) +
        "</option>",
    )
    .join("");
  if (page === 4) return devicePage(options);
  view.innerHTML =
    '<div class="panel"><div class="filters"><input id="query" placeholder="' +
    [
      "",
      "搜索名称或应用 ID",
      "搜索编号、尾号、设备后缀或备注",
      "搜索最近 500 条操作",
    ][page] +
    '" value="' +
    esc(query) +
    '">' +
    (page > 1
      ? '<select aria-label="应用" id="filter"><option value="">全部应用</option>' +
        options +
        "</select>"
      : "") +
    (page === 2
      ? '<select aria-label="状态" id="status"><option value="">全部状态</option>' +
        Object.keys(colors)
          .map(
            (v) =>
              "<option " +
              (v === status ? "selected" : "") +
              ">" +
              v +
              "</option>",
          )
          .join("") +
        "</select>"
      : "") +
    '</div><div id="results"></div></div>';
  for (const id of ["query", "filter", "status"])
    if ($(id))
      $(id).oninput = () => {
        query = $("query").value;
        app = $("filter")?.value || "";
        status = $("status")?.value || "";
        index = 0;
        results();
      };
  results();
}
function results() {
  const items = [null, data.apps, data.items, data.events][page].filter(
    (a) =>
      (!app || a.app === app) &&
      (!status || state(a) === status) &&
      [
        a.app,
        a.name,
        a.suffix,
        a.note,
        a.device,
        a.detail,
        verbs[a.action],
        "#" + a.id,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const max = Math.max(0, Math.ceil(items.length / 12) - 1);
  index = Math.min(max, index);
  $("results").innerHTML =
    [null, apps, licenses, events][page](
      items.slice(index * 12, index * 12 + 12),
    ) +
    '<div class="pager"><small>共 ' +
    items.length +
    " 条</small>" +
    (index ? button("prev", "上一页") : "") +
    (index + 1) +
    " / " +
    (max + 1) +
    (index < max ? button("next", "下一页") : "") +
    "</div>";
}
const panel = (name, p, content) =>
  '<div class="panel"><header><h2>' +
  name +
  "</h2>" +
  button("page", "查看全部 ›", p) +
  "</header>" +
  content +
  "</div>";
function table(head, rows) {
  return rows.length
    ? '<div class="scroll"><table><thead><tr>' +
        head
          .split(" ")
          .map((n) => "<th>" + n + "</th>")
          .join("") +
        "</tr></thead><tbody>" +
        rows
          .map(
            (row) =>
              "<tr>" +
              row
                .map(
                  (v, i) =>
                    '<td class="' +
                    (i === row.length - 2 ? "wrap" : "") +
                    '">' +
                    v +
                    "</td>",
                )
                .join("") +
              "</tr>",
          )
          .join("") +
        "</tbody></table></div>"
    : '<div class="empty">暂无匹配记录</div>';
}
function apps(rows) {
  return table(
    "应用 试用期 离线期限 刷新间隔 新激活 操作",
    rows.map((a) => [
      '<div class="person"><span class="avatar">' +
        esc(Array.from(a.name)[0]) +
        "</span><div><strong>" +
        esc(a.name) +
        "</strong><small>" +
        a.app +
        "</small></div></div>",
      a.trial ? a.days + " 天" : "关闭",
      a.offline + " 天",
      a.refresh + " 小时",
      a.issue ? badge("允许", "ok") : badge("关闭", "muted"),
      button("codes", "授权码", a.app) + button("edit", "配置", a.app),
    ]),
  );
}
function licenses(rows) {
  return table(
    "编号及尾号 应用 状态 设备后缀 有效期 备注 操作",
    rows.map((i) => [
      "#" +
        i.id +
        "<small>" +
        (i.kind === "trial" ? "自动试用" : "•••• " + esc(i.suffix)) +
        "</small>",
      appName(i.app),
      badge(state(i), colors[state(i)]),
      esc(i.device || "—"),
      i.expires ? date(i.expires) : i.days ? i.days + " 天" : "长期",
      esc(i.note || "—"),
      button("detail", "详情", i.id),
    ]),
  );
}
function events(rows) {
  return table(
    "操作 应用 授权编号 说明 时间",
    rows.map((i) => [
      esc(verbs[i.action]),
      appName(i.app),
      i.id ? "#" + i.id : "—",
      esc(i.detail || "—"),
      date(i.at),
    ]),
  );
}
function modal(title, html, handler, action = "确认") {
  dialog.classList.toggle("drawer", title === "设备详情");
  dialog.scrollTop = 0;
  submit = handler;
  $("problem").textContent = "";
  $("fields").innerHTML = html;
  dialog.querySelector("h2").textContent = title;
  $("cancel").hidden = $("save").hidden = !handler;
  $("save").textContent = action;
  dialog.showModal();
}
function field(label, name, value = "", type = "text", attr = "") {
  return (
    "<label>" +
    label +
    '<input name="' +
    name +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" ' +
    attr +
    "></label>"
  );
}
const num = (name, k, v, min = 1, max = 365) =>
  field(name, k, v, "number", 'required min="' + min + '" max="' + max + '"');
const toggle = (label, k, v) =>
  '<label><input type="checkbox" name="' +
  k +
  '" ' +
  (v ? "checked" : "") +
  ">" +
  label +
  "</label>";
function edit(a) {
  modal(
    a ? "配置应用" : "创建应用",
    field(
      "应用名称",
      "name",
      a?.name,
      "text",
      'required maxlength="40" placeholder="示例应用 Demo"',
    ) +
      field(
        "应用 ID · 创建后不可修改",
        "app",
        a?.app,
        "text",
        a
          ? "readonly"
          : 'required placeholder="demo-nas" pattern="[a-z0-9-]{2,48}"',
      ) +
      '<div class="split">' +
      num("试用天数", "days", a?.days ?? 7) +
      num("离线天数", "offline", a?.offline ?? 7, 1, 90) +
      "</div>" +
      num("刷新间隔（小时）", "refresh", a?.refresh ?? 24, 1, 2160) +
      toggle("允许新设备试用", "trial", a?.trial ?? true) +
      toggle("允许生成授权码与新激活", "issue", a?.issue ?? true) +
      '<details class="policy"><summary>设备信息收集策略</summary><p>设备摘要和验证时间用于授权。环境信息需客户端同意。关闭并保存会清除对应的历史信息。</p>' +
      Object.entries(groups)
        .map(([k, n]) =>
          toggle(
            n,
            k,
            a?.policy?.[k] ?? !["hardware", "environment"].includes(k),
          ),
        )
        .join("") +
      "</details>" +
      (a
        ? '<label>Ed25519 验签公钥<textarea readonly rows="2">' +
          esc(a.publicKey) +
          "</textarea></label><p>关闭新增不影响已绑定设备的验证。</p>"
        : ""),
    (p) =>
      api(a ? "edit" : "create", {
        ...p,
        policy: Object.fromEntries(Object.keys(groups).map((k) => [k, !!p[k]])),
        trial: !!p.trial,
        issue: !!p.issue,
      }),
    "保存",
  );
}
function generate() {
  const available = data.apps.filter((a) => a.issue);
  if (!available.length) return notify("请先在应用配置中允许新激活");
  modal(
    "生成授权码",
    '<label>应用<select name="app">' +
      available
        .map(
          (a) =>
            '<option value="' +
            a.app +
            '" ' +
            (a.app === app ? "selected" : "") +
            ">" +
            esc(a.name) +
            " · " +
            a.app +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      num("生成数量", "count", 1, 1, 100) +
      num("有效天数 · 0 表示长期", "days", 30, 0, 36500) +
      field("备注（可选）", "note", "", "text", 'maxlength="80"') +
      "<p>每个码仅绑定一台设备。首次激活后计时，已有试用剩余时间将保留。</p>",
    (p) => api("generate", p),
    "生成",
  );
}
function details(i) {
  const ops = [i.disabled ? "enable" : "disable", "note"];
  if (i.days) ops.push("extend");
  if (i.kind === "code") {
    ops.push("replace");
    if (i.device) ops.push("unbind");
  }
  modal(
    "授权详情 #" + i.id,
    "<p>" +
      appName(i.app) +
      "　" +
      badge(state(i), colors[state(i)]) +
      "</p><p>创建时间　" +
      date(i.created) +
      "</p><p>首次绑定　" +
      date(i.bound) +
      "</p><p>到期时间　" +
      (date(i.expires) === "—"
        ? i.days
          ? "尚未激活"
          : "长期"
        : date(i.expires)) +
      "</p><p>备注　" +
      esc(i.note || "—") +
      "</p>" +
      (i.deviceId
        ? button(
            "device",
            "查看关联设备 · …" + esc(i.device),
            i.app + ":" + i.deviceId,
          )
        : "") +
      (i.converted
        ? ""
        : '<div class="actions">' +
          ops
            .map((o) =>
              button(
                o,
                verbs[o],
                i.id,
                ["disable", "unbind"].includes(o) ? "danger" : "",
              ),
            )
            .join("") +
          "</div>"),
    null,
  );
}
function operation(op, i) {
  const info = {
    disable: "下次成功验证时限制使用。离线设备可用至凭证到期。",
    enable: "恢复验证，原到期时间不变。",
    replace: "旧码立即失效，已绑定设备保持不变。",
    unbind: "旧码失效并释放设备，生成新码。原截止时间不变。",
  };
  modal(
    verbs[op] + " #" + i.id,
    op === "note"
      ? field("备注", "note", i.note, "text", 'maxlength="80"')
      : op === "extend"
        ? num("增加天数", "days", 30, 1, 3650)
        : "<p>" + info[op] + "</p>",
    (p) => api(op, { ...p, id: i.id, app: i.app, rev: i.rev }),
  );
}
$("editor").onsubmit = async (e) => {
  e.preventDefault();
  if (locked || !submit) return;
  const p = Object.fromEntries(new FormData(e.target));
  for (const el of e.target.querySelectorAll("input[type=number]"))
    p[el.name] = el.valueAsNumber;
  locked = true;
  $("save").disabled = true;
  try {
    const r = await submit(p);
    if (r.codes?.length) {
      modal(
        "授权码已生成",
        "<p>完整授权码仅显示一次，请在关闭前保存。</p><label>共 " +
          r.codes.length +
          ' 个<textarea rows="6" readonly id="codes">' +
          esc(r.codes.join("\n")) +
          '</textarea></label><div class="actions">' +
          button("copy", "复制全部", "", "primary") +
          button("download", "下载文本", "", "") +
          "</div>",
        null,
      );
    } else {
      dialog.close();
      notify("已保存");
    }
    await load();
  } catch (e) {
    if (dialog.open) $("problem").textContent = e.message;
    else notify(e.message);
  } finally {
    locked = false;
    $("save").disabled = false;
  }
};
dialog.oncancel = (e) => {
  if (locked) e.preventDefault();
};
dialog.onclose = () => {
  $("fields").replaceChildren();
  submit = null;
};
$("close").onclick = $("cancel").onclick = () => {
  if (!locked) dialog.close();
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || locked) return;
  e.preventDefault();
  const { act, id } = b.dataset;
  const a = data.apps.find((x) => x.app === id),
    i = data.items.find((x) => x.id === Number(id));
  switch (act) {
    case "device":
      return deviceDetails(id).catch((e) => notify(e.message));
    case "deviceNext":
      index++;
      return deviceResults();
    case "devicePrev":
      index--;
      return deviceResults();
    case "page":
      return switchPage(+id);
    case "new":
      return edit();
    case "edit":
      return edit(a);
    case "codes":
      return switchPage(2, id);
    case "prev":
      index--;
      return results();
    case "next":
      index++;
      return results();
    case "detail":
      return details(i);
    case "copy":
      try {
        await navigator.clipboard.writeText($("codes").value);
        b.textContent = "已复制";
      } catch {
        $("codes").select();
        b.textContent = "请手动复制";
      }
      return;
    case "download": {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([$("codes").value]));
      a.download = "licenses-" + Date.now() + ".txt";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return;
    }
    default:
      operation(act, i);
  }
});
if (session) load().catch((e) => ($("error").textContent = e.message));

const groups = {
  versions: "应用版本与变更历史",
  basic: "平台、设备型号与系统",
  hardware: "硬件规格",
  environment: "语言、时区与代理开关",
  diagnostics: "验证状态和错误摘要",
};
const platforms = {
  nas: "NAS",
  desktop: "桌面应用",
  mobile: "移动应用",
  mini_program: "小程序",
  extension: "浏览器插件",
  web: "网页",
  other: "其他",
};
const fieldNames = {
  platform: "平台",
  device_type: "设备类型",
  manufacturer: "厂商",
  model: "型号",
  os_name: "操作系统",
  os_version: "系统版本",
  os_build: "系统构建",
  architecture: "架构",
  deployment: "部署方式",
  runtime: "运行框架",
  runtime_version: "框架版本",
  browser: "浏览器",
  browser_version: "浏览器版本",
  manifest_version: "Manifest",
  host: "宿主平台",
  host_version: "宿主版本",
  base_library: "基础库",
  distribution: "分发环境",
  cpu_model: "处理器",
  cpu_cores: "核心数",
  memory_bucket: "内存范围",
  virtualized: "虚拟化",
  timezone: "时区",
  locale: "系统语言",
  app_language: "应用语言",
  proxy_enabled: "配置代理",
  app_version: "应用版本",
  build_number: "构建号",
  release_channel: "发布渠道",
  install_channel: "安装来源",
  sdk_version: "SDK 版本",
};
let platform = "",
  serial = 0,
  delay;
function select(label, id, values, chosen) {
  return (
    '<select aria-label="' +
    label +
    '" id="' +
    id +
    '"><option value="">全部' +
    label +
    "</option>" +
    Object.entries(values)
      .map(
        ([k, v]) =>
          '<option value="' +
          k +
          '" ' +
          (k === chosen ? "selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
function devicePage(options) {
  view.innerHTML =
    '<div class="panel"><div class="filters"><input aria-label="搜索设备" id="query" placeholder="设备后缀、型号、系统或版本" value="' +
    esc(query) +
    '"><select aria-label="应用" id="filter"><option value="">全部应用</option>' +
    options +
    "</select>" +
    select("平台", "platform", platforms, platform) +
    select(
      "验证结果",
      "status",
      { ok: "成功", error: "异常", unknown: "暂无记录" },
      status,
    ) +
    '</div><div id="results"></div></div><p class="hint">每个应用独立识别设备。最近验证反映授权连接情况，不能代表实际使用时长。</p>';
  for (const id of ["query", "filter", "platform", "status"])
    $(id).oninput = () => {
      query = $("query").value;
      app = $("filter").value;
      platform = $("platform").value;
      status = $("status").value;
      index = 0;
      serial++;
      clearTimeout(delay);
      delay = setTimeout(deviceResults, 150);
    };
  deviceResults();
}
const joinInfo = (...v) => esc(v.filter((x) => x).join(" ") || "—");
const verifyBadge = (d) =>
  !d.status
    ? badge("暂无记录", "muted")
    : d.status === "OK"
      ? badge("成功", "ok")
      : badge("异常", "bad");
async function deviceResults() {
  if (page !== 4 || !session) return;
  const ticket = ++serial;
  try {
    const res = await api("devices", {
      page: index,
      app,
      status,
      query,
      platform,
    });
    if (ticket !== serial || page !== 4 || !session) return;
    $("results").innerHTML =
      table(
        "设备 应用 平台与系统 应用版本 最近请求 验证结果 操作",
        res.devices.map((d) => {
          const b = d.info.basic || {},
            v = d.info.version || {};
          return [
            "<strong>" +
              esc(b.model || b.browser || b.host || "未上报型号") +
              "</strong><small>…" +
              esc(d.suffix) +
              "</small>",
            appName(d.app),
            esc(platforms[b.platform] || "—") +
              "<small>" +
              joinInfo(b.os_name, b.os_version) +
              "</small>",
            joinInfo(v.app_version, v.build_number),
            date(d.seen),
            verifyBadge(d),
            button("device", "详情", d.app + ":" + d.id),
          ];
        }),
      ) +
      '<div class="pager"><small>第 ' +
      (index + 1) +
      " 页</small>" +
      (index ? button("devicePrev", "上一页") : "") +
      (res.more ? button("deviceNext", "下一页") : "") +
      "</div>";
  } catch (e) {
    if (ticket === serial && page === 4 && $("results"))
      $("results").textContent = e.message;
  }
}
function pairs(title, entries) {
  return entries.length
    ? "<h3>" +
        title +
        "</h3><dl>" +
        entries
          .map(([k, v]) => "<dt>" + esc(k) + "</dt><dd>" + esc(v) + "</dd>")
          .join("") +
        "</dl>"
    : "";
}
async function deviceDetails(key) {
  const [app, id] = key.split(":");
  const d = await api("device", { app, id: Number(id) });
  if (!session) return;
  const link = data.items.find((i) => i.id === d.license && i.app === app);
  const info = Object.entries({
    basic: "运行环境",
    version: "应用信息",
    hardware: "硬件规格",
    environment: "语言与网络",
  })
    .map(([g, title]) =>
      pairs(
        title,
        Object.entries(d.info[g] || {}).map(([k, v]) => [
          fieldNames[k],
          k === "platform"
            ? platforms[v]
            : typeof v === "boolean"
              ? v
                ? "是"
                : "否"
              : v,
        ]),
      ),
    )
    .join("");
  modal(
    "设备详情",
    '<div class="row"><strong>' +
      appName(app) +
      " · …" +
      esc(d.suffix) +
      "</strong>" +
      verifyBadge(d) +
      "</div>" +
      (link
        ? button(
            "detail",
            "关联授权 #" + d.license + " · " + state(link) + " ›",
            d.license,
          )
        : "<p>暂无关联授权</p>") +
      (info ||
        "<p>尚无可选设备信息。旧客户端或关闭收集时仅展示授权记录。</p>") +
      pairs("验证记录", [
        ["首次登记", date(d.first)],
        ["最近请求", date(d.seen)],
        ["最近成功", date(d.verified)],
        ["验证次数", d.checks],
        ...(d.status
          ? [
              ["最近结果", d.status],
              ["失败 / 连续失败", d.failures + " / " + d.consecutive],
            ]
          : []),
      ]) +
      pairs(
        "版本变更 · 最近 30 条",
        d.versions.map((v) => [
          date(v.at),
          [v.version, v.build].filter(Boolean).join(" · "),
        ]),
      ) +
      pairs(
        "验证失败 · 近 30 天",
        d.errors.map((e) => [e.code, e.count + " 次 · " + date(e.at)]),
      ),
    null,
  );
}
