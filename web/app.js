"use strict";
const $ = (id) => document.getElementById(id),
  dialog = document.querySelector("dialog"),
  view = $("view");
const labels = Array.from(document.querySelectorAll("[data-i18n]"), (el) => [
  el,
  el.textContent,
]);
function translateShell() {
  document.documentElement.lang = locale;
  document.title = "License Server · " + t("授权控制台");
  for (const [el, key] of labels) el.textContent = t(key);
  $("login").elements.token.placeholder = t("输入登录密钥");
  $("reload").title = t("刷新");
  $("reload").setAttribute("aria-label", t("刷新"));
  $("close").setAttribute("aria-label", locale === "en" ? "Close" : "关闭");
  for (const button of document.querySelectorAll(".language"))
    button.textContent = locale === "en" ? "简体中文" : "English";
}
translateShell();
for (const button of document.querySelectorAll(".language")) {
  button.onclick = () => {
    locale = locale === "en" ? "zh-CN" : "en";
    localStorage.setItem("language", locale);
    translateShell();
    $("error").textContent = "";
    $("toast").hidden = true;
    if (data) {
      const top = window.scrollY;
      const left = view.querySelector(".scroll")?.scrollLeft;
      render({ languageOnly: true });
      if (left) view.querySelector(".scroll")?.scrollTo(left, 0);
      window.scrollTo(0, top);
    }
  };
}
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
paths.push("M12 3v12m-4-4 4 4 4-4M4 14v6h16v-6");
paths.push("M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6zM8 12l3 3 5-6");
paths.push(
  "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 3a4 4 0 0 1 0 8M17 14a5 5 0 0 1 5 5v2",
);
const names = [
  "概览",
  "应用管理",
  "授权码管理",
  "操作记录",
  "设备管理",
  "备份迁移",
  "账号安全",
  "用户管理",
];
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
    ? new Date(t * 1000).toLocaleString(locale, {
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
  directory = null;
  userRequest++;
  data = null;
  page = index = 0;
  app = status = query = platform = "";
  cursors = [0];
  licenseTicket++;
  serial++;
  view.replaceChildren();
  dialog.close();
  $("shell").hidden = true;
  $("login").hidden = false;
}
function httpError(r) {
  const message = {
    403: "没有操作权限",
    404: "未找到接口，请检查代理路由",
    413: "请求体过大，请检查文件及代理限制",
    429: "操作过于频繁，请稍后重试",
    502: "网关异常，请检查服务状态",
    503: "网关异常，请检查服务状态",
    504: "网关异常，请检查服务状态",
  };
  return Error(
    t(message[r.status] || "服务响应异常，请检查反向代理") +
      " (HTTP " +
      r.status +
      ")",
  );
}
async function responseJSON(r) {
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw httpError(r);
  const v = await r.json().catch(() => null);
  if (!v || typeof v !== "object") throw httpError(r);
  if (!r.ok) {
    const messages = {
      INVALID_SCOPE: "请至少选择一个有效应用",
      INVALID_USER: "账号或角色无效，请使用 2–48 位小写字母、数字或连字符",
      USER_CONFLICT: "账号已存在或已被删除，请刷新后再试",
      MFA_CHANGED: "安全设置已变化，请刷新后再试",
      INVALID_OTP: "验证码无效或已使用，请等待下一组验证码",
      MFA_EXPIRED: "二维码已过期，请关闭后重新绑定",
      ORDER_REQUIRED: "请填写订单行编号",
      ORDER_CONFLICT: "订单编号或请求标识已用于其他参数",
      FORBIDDEN: "没有操作权限",
      MAINTENANCE: "正在恢复备份，请稍后再试",
      STALE_PREVIEW: "数据已变化，请重新预览",
      LOGIN_FAILED: "登录密钥不正确",
      INVALID_BACKUP: "导入失败，请检查备份文件、密码和磁盘空间。",
      BACKUP_TOO_LARGE: "备份超过 64 MiB 上限",
      BACKUP_BUSY: "其他备份操作正在进行",
      RATE_LIMIT: "操作过于频繁，请稍后重试",
      SERVER_ERROR: "操作失败",
    };
    if (!messages[v.error] && !/[一-龥]/.test(v.error)) throw httpError(r);
    throw Error(t(messages[v.error] || v.error));
  }
  return v;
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
    if (op === "login") {
      const result = await r.json().catch(() => null);
      if (result?.error === "MFA_REQUIRED") return { challenge: true };
      if (!$("loginOtp").hidden) {
        showOtp(true);
        throw Error(t("验证码无效或已使用，请等待下一组验证码"));
      }
      throw Error(t("账号或密钥不正确"));
    }
    signOut();
    throw Error(t("登录已失效，请重新登录"));
  }
  if (r.status === 429) throw Error(t("操作过于频繁，请稍后重试"));
  return responseJSON(r);
}
async function load() {
  data = { ...(await api("list")), items: [] };
  $("login").hidden = true;
  $("shell").hidden = false;
  render();
}
function showOtp(visible) {
  const otp = $("login").elements.otp;
  $("loginOtp").hidden = otp.disabled = !visible;
  otp.required = visible;
  otp.value = "";
  if (visible) otp.focus();
}
for (const input of [$("login").elements.username, $("login").elements.token]) {
  input.oninput = () => {
    showOtp(false);
    $("error").textContent = "";
  };
}
$("login").onsubmit = async (e) => {
  e.preventDefault();
  const button = e.target.querySelector(".primary");
  if (button.disabled) return;
  button.disabled = true;
  $("error").textContent = "";
  try {
    const form = e.target,
      fields = Object.fromEntries(new FormData(form));
    const result = await api("login", fields);
    if (
      fields.username !== form.elements.username.value ||
      fields.token !== form.elements.token.value
    )
      return;
    if (result.challenge) return showOtp(true);
    session = result.session;
    showOtp(false);
    sessionStorage.setItem("session", session);
    e.target.reset();
    await load();
  } catch (e) {
    $("error").textContent = e.message;
  } finally {
    button.disabled = false;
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
    .then(() => notify(t("已刷新")))
    .catch((e) => notify(e.message));
function switchPage(p, id = "") {
  page = p;
  licenseTicket++;
  cursors = [0];
  platform = "";
  app = id;
  query = status = "";
  index = 0;
  render();
}
function render({ languageOnly = false } = {}) {
  const viewer = data.role === "viewer",
    owner = data.role === "owner",
    canCreate = data.all_apps && (owner || data.role === "admin");
  $("account").textContent =
    data.username + " · " + data.version + (viewer ? " · " + t("只读") : "");
  if (!owner && (page === 5 || page === 7)) page = 0;
  document.querySelector("nav").innerHTML = [0, 1, 2, 4, 3, 5, 7, 6]
    .filter((i) => owner || (i !== 5 && i !== 7))
    .map((i) =>
      button(
        "page",
        icon([0, 1, 2, 3, 8, 9, 10, 11][i]) + t(names[i]),
        i,
        i === page ? "active" : "",
      ),
    )
    .join("");
  $("crumb").textContent = document.querySelector("main h1").textContent = t(
    names[page],
  );
  $("create").hidden = viewer || page >= 5;
  if (page === 7) return usersPage(languageOnly);
  if (page === 6) return securityPage();
  if (page === 5) return backupPage();
  const create = page === 1 || !data.apps.length;
  if (create && !canCreate) $("create").hidden = true;
  $("create").innerHTML = icon(4) + (create ? t("创建应用") : t("生成授权码"));
  $("create").onclick = () => (create ? edit() : generate());
  const metrics = [
    [t("接入应用"), data.apps.length, 1],
    [t("已激活"), data.metrics.active, 6],
    [t("试用中"), data.metrics.trials, 3],
    [t("7 天内到期"), data.metrics.soon, 7],
  ];
  if (!data.apps.length) {
    if (!canCreate) {
      view.innerHTML =
        '<div class="panel empty">' + t("暂无可访问的应用") + "</div>";
      return;
    }
    view.innerHTML =
      '<div class="panel empty">' +
      icon(1) +
      "<h2>" +
      t("接入第一个应用") +
      "</h2>" +
      t("配置试用与离线策略后，即可生成授权码。") +
      "<br>" +
      (viewer ? "" : button("new", t("创建应用"), "", "primary")) +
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
      panel(t("应用概况"), 1, apps(data.apps.slice(0, 5))) +
      panel(t("最近操作"), 3, events(data.events.slice(0, 6)));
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
  if (page === 4) return devicePage(options, languageOnly);
  view.innerHTML =
    '<div class="panel"><div class="filters"><input id="query" placeholder="' +
    [
      "",
      t("搜索名称或应用 ID"),
      t("搜索编号、尾号、设备后缀或备注"),
      t("搜索最近 500 条操作"),
    ][page] +
    '" value="' +
    esc(query) +
    '">' +
    (page > 1
      ? '<select aria-label="' +
        t("应用") +
        '" id="filter">' +
        '<option value="">' +
        t("全部应用") +
        "</option>" +
        options +
        "</select>"
      : "") +
    (page === 2
      ? '<select aria-label="' +
        t("状态") +
        '" id="status">' +
        '<option value="">' +
        t("全部状态") +
        "</option>" +
        Object.keys(colors)
          .map(
            (v) =>
              '<option value="' +
              v +
              '" ' +
              (v === status ? "selected" : "") +
              ">" +
              t(v) +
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
        cursors = [0];
        results();
      };
  if (page === 2 && languageOnly) renderLicenses();
  else results();
}
let cursors = [0],
  licenseTicket = 0;
async function licenseResults() {
  const ticket = ++licenseTicket;
  try {
    const result = await api("licenses", {
      app,
      query,
      status,
      cursor: cursors[index],
    });
    if (ticket !== licenseTicket || !session || page !== 2) return;
    data.items = result.items;
    data.now = result.now;
    data.more = result.more;
    renderLicenses();
  } catch (e) {
    if (ticket === licenseTicket && $("results"))
      $("results").textContent = e.message;
  }
}
function renderLicenses() {
  $("results").innerHTML =
    licenses(data.items) +
    '<div class="pager">' +
    (index ? button("prev", t("上一页")) : "") +
    t("第 {n} 页").replace("{n}", index + 1) +
    (data.more ? button("next", t("下一页")) : "") +
    "</div>";
}
function results() {
  if (page === 2) return licenseResults();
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
        auditDetail(a.action, a.detail),
        t(verbs[a.action]),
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
    '<div class="pager">' +
    "<small>" +
    t("共 {n} 条").replace("{n}", items.length) +
    "</small>" +
    (index ? button("prev", t("上一页")) : "") +
    (index + 1) +
    " / " +
    (max + 1) +
    (index < max ? button("next", t("下一页")) : "") +
    "</div>";
}
const panel = (name, p, content) =>
  '<div class="panel"><header><h2>' +
  name +
  "</h2>" +
  button("page", t("查看全部 ›"), p) +
  "</header>" +
  content +
  "</div>";
function table(head, rows) {
  return rows.length
    ? '<div class="scroll"><table><thead><tr>' +
        head
          .split("|")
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
    : '<div class="empty">' + t("暂无匹配记录") + "</div>";
}
function apps(rows) {
  return table(
    t("应用|试用期|离线期限|刷新间隔|新激活|操作"),
    rows.map((a) => [
      '<div class="person"><span class="avatar">' +
        esc(Array.from(a.name)[0]) +
        "</span><div><strong>" +
        esc(a.name) +
        "</strong><small>" +
        a.app +
        "</small></div></div>",
      a.trial ? a.days + t(" 天") : t("关闭"),
      a.offline + t(" 天"),
      a.refresh + t(" 小时"),
      a.issue ? badge(t("允许"), "ok") : badge(t("关闭"), "muted"),
      button("codes", t("授权码"), a.app) +
        (!["owner", "admin"].includes(data.role)
          ? ""
          : button("edit", t("配置"), a.app)),
    ]),
  );
}
function licenses(rows) {
  return table(
    t("编号及尾号|应用|状态|设备后缀|有效期|备注|操作"),
    rows.map((i) => [
      "#" +
        i.id +
        "<small>" +
        (i.kind === "trial" ? t("自动试用") : "•••• " + esc(i.suffix)) +
        "</small>",
      appName(i.app),
      badge(t(state(i)), colors[state(i)]),
      esc(i.device || "—"),
      i.expires ? date(i.expires) : i.days ? i.days + t(" 天") : t("长期"),
      esc(i.note || "—"),
      button("detail", t("详情"), i.id),
    ]),
  );
}
function events(rows) {
  return table(
    t("操作|应用|授权编号|说明|时间"),
    rows.map((i) => [
      esc(t(verbs[i.action])),
      appName(i.app),
      i.id ? "#" + i.id : "—",
      esc(auditDetail(i.action, i.detail) || "—"),
      date(i.at),
    ]),
  );
}
function modal(title, html, handler, action = t("确认")) {
  dialog.classList.toggle("drawer", title === t("设备详情"));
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
const roles = {
  owner: "所有者",
  admin: "管理员",
  operator: "运营人员",
  viewer: "只读用户",
};
const userActions = {
  user_add: "创建用户",
  user_edit: "编辑用户",
  user_enable: "启用账号",
  user_disable: "禁用账号",
  user_rotate: "重置登录密钥",
  user_reset_mfa: "重置双因素认证",
  user_revoke: "强制退出",
  user_delete: "删除用户",
};
let directory,
  userRequest = 0;
async function usersPage(languageOnly) {
  $("create").hidden = false;
  $("create").innerHTML = icon(4) + t("创建用户");
  $("create").onclick = () => userDialog();
  if (!languageOnly || !directory) {
    const request = ++userRequest;
    view.innerHTML = '<div class="panel empty">' + t("加载中…") + "</div>";
    try {
      const result = await api("users");
      if (request !== userRequest || page !== 7 || data?.role !== "owner")
        return;
      directory = result;
    } catch (e) {
      if (request === userRequest && page === 7) view.textContent = e.message;
      return;
    }
  }
  view.innerHTML =
    '<div class="panel">' +
    table(
      t("账号|角色|状态|MFA|最近登录|应用范围|操作"),
      directory.users.map((u) => [
        "<strong>" +
          esc(u.label || u.name) +
          "</strong>" +
          (u.label ? "<small>" + esc(u.name) + "</small>" : ""),
        t(roles[u.role]),
        badge(t(u.disabled ? "已禁用" : "正常"), u.disabled ? "bad" : "ok"),
        t(u.mfa ? "已启用" : "未启用"),
        u.last_login ? date(u.last_login) : "—",
        u.apps === null ? t("全部应用") : u.apps.map(appName).join(" · "),
        u.role === "owner"
          ? button("page", t("账号安全"), 6)
          : button("user_edit", t("编辑用户"), u.name) +
            button("user_manage", t("更多操作"), u.name),
      ]),
    ) +
    '</div><details class="panel userLog"><summary>' +
    t("用户管理记录") +
    "</summary>" +
    table(
      t("时间|操作人|操作|账号与结果"),
      directory.events.map((e) => [
        date(e.at),
        esc(e.actor),
        esc(userActions[e.action] ? t(userActions[e.action]) : e.action),
        esc(e.result),
      ]),
    ) +
    "</details>";
}
function ownerKey() {
  return field(
    t("当前所有者密钥"),
    "token",
    "",
    "password",
    'required autocomplete="current-password"',
  );
}
function userDialog(u) {
  const op = u ? "user_edit" : "user_add";
  const all = u?.apps === null;
  modal(
    t(userActions[op]),
    field(
      t("账号"),
      "name",
      u?.name,
      "text",
      u
        ? "readonly"
        : 'required pattern="[-a-z0-9]{2,48}" maxlength="48" autocomplete="off" placeholder="team-01"',
    ) +
      field(t("显示名称"), "label", u?.label, "text", 'maxlength="64"') +
      "<label>" +
      t("角色") +
      '<select name="role">' +
      ["viewer", "operator", "admin"]
        .map(
          (r) =>
            '<option value="' +
            r +
            '" ' +
            ((u?.role || "viewer") === r ? "selected" : "") +
            ">" +
            t(roles[r]) +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      '<p id="roleInfo"></p>' +
      toggle(t("所有当前及未来的应用"), "all", all) +
      '<div id="appChoices">' +
      data.apps
        .map(
          (a) =>
            '<label><input type="checkbox" name="scope" value="' +
            esc(a.app) +
            '" ' +
            (u?.apps?.includes(a.app) ? "checked" : "") +
            ">" +
            esc(a.name) +
            " · " +
            esc(a.app) +
            "</label>",
        )
        .join("") +
      "</div>" +
      ownerKey() +
      (u ? "<p>" + t("保存后，该用户需要重新登录。") + "</p>" : ""),
    ({ name, label, role, token, all }) => {
      const apps = all ? null : new FormData($("editor")).getAll("scope");
      if (apps && !apps.length) throw Error(t("请至少选择一个有效应用"));
      return api(op, { name, label, role, token, apps });
    },
    t("保存"),
  );
  const form = $("editor").elements;
  function explain() {
    $("appChoices").hidden = form.namedItem("all").checked;
    $("roleInfo").textContent = t(
      {
        viewer: "仅查看授权范围内的数据。",
        operator: "可发码、延期、解绑和停用授权。",
        admin: "可管理授权和应用配置。只有全部应用权限允许创建应用。",
      }[form.namedItem("role").value],
    );
  }
  form.namedItem("all").onchange = form.namedItem("role").onchange = explain;
  explain();
}
function manageUser(u) {
  const actions = [
    u.disabled ? "user_enable" : "user_disable",
    "user_revoke",
    "user_rotate",
    ...(u.mfa ? ["user_reset_mfa"] : []),
    "user_delete",
  ];
  modal(
    t("更多操作") + " · " + u.name,
    '<div class="userActions">' +
      actions.map((op) => button(op, t(userActions[op]), u.name, "")).join("") +
      "</div>",
    null,
  );
}
function confirmUser(op, u) {
  const info = {
    user_delete: "删除后无法恢复该账号，应用和授权记录将保留。",
    user_rotate: "旧密钥立即失效。新密钥只显示一次。",
    user_reset_mfa: "该用户下次登录将只需账号和密钥。",
    user_enable: "恢复该账号的登录权限。",
    user_disable: "该用户将退出所有会话，且无法登录。",
    user_revoke: "该用户需要在所有设备上重新登录。",
  };
  modal(
    t(userActions[op]) + " · " + u.name,
    "<p>" + t(info[op]) + "</p>" + ownerKey(),
    ({ token }) => api(op, { name: u.name, token }),
    t(userActions[op]),
  );
}

function securityPage() {
  const on = data.mfa;
  view.innerHTML =
    '<div class="panel backup"><h2>' +
    t("双因素认证") +
    " " +
    badge(t(on ? "已启用" : "未启用"), on ? "ok" : "muted") +
    "</h2><p>" +
    esc(data.username) +
    " · " +
    t(
      on
        ? "登录时需要密钥和验证器中的动态码。"
        : "启用后，登录时还需要验证器生成的 6 位动态码。",
    ) +
    "</p>" +
    button(
      "mfa",
      t(on ? "关闭双因素认证" : "启用双因素认证"),
      "",
      on ? "" : "primary",
    ) +
    "</div>";
}
function mfaDialog() {
  const on = data.mfa;
  const title = t(on ? "关闭双因素认证" : "启用双因素认证");
  const otp = field(
    t("动态验证码"),
    "otp",
    "",
    "text",
    'required autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"',
  );
  const key = field(
    t("登录密钥"),
    "token",
    "",
    "password",
    'required autocomplete="current-password"',
  );
  modal(
    title,
    key +
      (on ? otp : "") +
      "<p>" +
      t("变更后，其他设备上的会话将退出。") +
      "</p>",
    async (p) => {
      if (on) return api("mfa_disable", p);
      const { qr, secret } = await api("mfa_begin", p);
      modal(
        title,
        "<p>" +
          t(
            "用验证器扫码或手动输入密钥，在 5 分钟内验证。请勿分享二维码或密钥。",
          ) +
          '</p><canvas id="qr"></canvas><code id="seed">' +
          esc(secret) +
          "</code>" +
          otp,
        (p) => api("mfa_confirm", p),
        t("确认启用"),
      );
      const canvas = $("qr"),
        size = qr.length + 8;
      canvas.width = canvas.height = size * 6;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#000";
      qr.forEach((row, y) =>
        [...row].forEach((v, x) => {
          if (v === "1") ctx.fillRect((x + 4) * 6, (y + 4) * 6, 6, 6);
        }),
      );
      $("editor").elements.otp.focus();
      return { keepOpen: true };
    },
    on ? t("确认关闭") : t("下一步"),
  );
}
function backupPage() {
  view.innerHTML =
    '<div class="panel backup"><h2>' +
    t("备份与迁移") +
    "</h2><p>" +
    t(
      "备份包含全部应用、授权、设备、操作记录和应用签名私钥，不包含管理员密钥和登录会话。",
    ) +
    "</p><p>" +
    t(
      "请单独保管备份密码，遗失后无法恢复。仅导入可信来源的 .lsbak 文件，大小上限为 64 MiB。",
    ) +
    '</p><div class="actions">' +
    button("export", t("导出备份"), "", "primary") +
    button("import", t("导入备份"), "", "") +
    "</div></div>";
}
function backupDialog(op) {
  const importing = op === "import";
  let preview = null;
  let action = importing ? t("预览恢复") : t("下载备份");
  modal(
    importing ? t("导入备份") : t("导出备份"),
    (importing
      ? '<p class="danger">' +
        t(
          "导入将替换所有应用、授权和签名私钥，并使所有会话失效。请先导出当前数据。导入后使用本机管理员密钥重新登录。",
        ) +
        "</p><label>" +
        t("备份文件") +
        '<input type="file" name="file" required accept=".lsbak"></label>'
      : "") +
      field(
        t("管理员密钥"),
        "token",
        "",
        "password",
        'required autocomplete="off"',
      ) +
      field(
        t("备份密码（至少 12 个字符）"),
        "password",
        "",
        "password",
        'required minlength="12" maxlength="256" autocomplete="new-password"',
      ) +
      (importing
        ? '<div id="preview" hidden><p></p><label><input type="checkbox" name="replace" disabled required>' +
          t("我确认替换当前全部数据") +
          "</label></div>"
        : field(
            t("再次输入备份密码"),
            "repeat",
            "",
            "password",
            'required autocomplete="new-password"',
          )),
    async ({ token, password, repeat, replace }) => {
      const file = $("editor").elements.file?.files[0];
      if (Array.from(password).length < 12)
        throw Error(t("备份密码（至少 12 个字符）"));
      if (!importing && password !== repeat)
        throw Error(t("两次输入的密码不一致"));
      if (file?.size > 64 * 1024 * 1024) throw Error(t("备份超过 64 MiB 上限"));
      $("save").textContent = t("处理中…");
      try {
        const header =
          JSON.stringify({
            op: importing && !preview ? "preview" : op,
            token,
            password,
            preview,
            replace: !!replace,
          }) + "\n";
        const r = await fetch("/admin/backup", {
          method: "POST",
          headers: { Authorization: "Bearer " + session },
          body: new Blob(file ? [header, file] : [header], {
            type: "application/octet-stream",
          }),
        });
        if (r.status === 401) {
          signOut();
          throw Error(t("登录已失效，请重新登录"));
        }
        if (!r.ok) {
          if (r.status === 409 && preview) {
            preview = null;
            action = t("预览恢复");
            $("preview").hidden = true;
            $("editor").elements.replace.disabled = true;
            $("editor").elements.replace.checked = false;
            $("editor").elements.file.disabled = false;
          }
          await responseJSON(r);
        }
        if (importing && !preview) {
          const v = await responseJSON(r);
          if (!v.preview) throw httpError(r);
          preview = v.preview;
          const summary = (c) => [c.apps, c.licenses, c.devices].join(" / ");
          $("preview").querySelector("p").textContent =
            v.version +
            " · " +
            date(v.created) +
            " · " +
            t("应用 / 授权 / 设备") +
            " · " +
            t("当前 → 恢复后") +
            " " +
            summary(v.current) +
            " → " +
            summary(v.incoming) +
            ". " +
            t("替换前会自动创建加密快照。");
          $("preview").hidden = false;
          $("editor").elements.replace.disabled = false;
          $("editor").elements.file.disabled = true;
          action = t("确认替换");
          return { backup: true };
        }
        if (importing) {
          if (!(await responseJSON(r)).restored) throw httpError(r);
          signOut();
          notify(t("已恢复备份，请重新登录"));
        } else {
          if (
            !r.headers.get("content-type")?.includes("application/octet-stream")
          )
            throw httpError(r);
          download(await r.blob(), "licenses-" + Date.now() + ".lsbak");
          dialog.close();
        }
        return { backup: true };
      } finally {
        $("save").textContent = action;
      }
    },
    action,
  );
}
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function edit(a) {
  modal(
    a ? t("配置应用") : t("创建应用"),
    field(
      t("应用名称"),
      "name",
      a?.name,
      "text",
      'required maxlength="40" ' + 'placeholder="' + t("示例应用 Demo") + '"',
    ) +
      field(
        t("应用 ID · 创建后不可修改"),
        "app",
        a?.app,
        "text",
        a
          ? "readonly"
          : 'required placeholder="demo-nas" pattern="[-a-z0-9]{2,48}"',
      ) +
      '<div class="split">' +
      num(t("试用天数"), "days", a?.days ?? 7) +
      num(t("离线天数"), "offline", a?.offline ?? 7, 1, 90) +
      "</div>" +
      num(t("刷新间隔（小时）"), "refresh", a?.refresh ?? 24, 1, 2160) +
      toggle(t("允许新设备试用"), "trial", a?.trial ?? true) +
      toggle(t("允许生成授权码与新激活"), "issue", a?.issue ?? true) +
      '<details class="policy">' +
      "<summary>" +
      t("设备信息收集策略") +
      "</summary>" +
      "<p>" +
      t(
        "设备摘要和验证时间用于授权。环境信息需客户端同意。关闭并保存会清除对应的历史信息。",
      ) +
      "</p>" +
      Object.entries(groups)
        .map(([k, n]) =>
          toggle(
            t(n),
            k,
            a?.policy?.[k] ?? !["hardware", "environment"].includes(k),
          ),
        )
        .join("") +
      "</details>" +
      (a
        ? "<label>" +
          t("Ed25519 验签公钥") +
          '<textarea readonly rows="2">' +
          esc(a.publicKey) +
          "</textarea>" +
          "</label>" +
          "<p>" +
          t("关闭新增不影响已绑定设备的验证。") +
          "</p>"
        : ""),
    (p) =>
      api(a ? "edit" : "create", {
        ...p,
        policy: Object.fromEntries(Object.keys(groups).map((k) => [k, !!p[k]])),
        trial: !!p.trial,
        issue: !!p.issue,
      }),
    t("保存"),
  );
}
function generate() {
  const available = data.apps.filter((a) => a.issue);
  if (!available.length) return notify(t("请先在应用配置中允许新激活"));
  modal(
    t("生成授权码"),
    "<label>" +
      t("应用") +
      '<select name="app">' +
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
      field(
        t("订单行编号"),
        "order_id",
        crypto.randomUUID(),
        "text",
        'required maxlength="128"',
      ) +
      num(t("生成数量"), "count", 1, 1, 100) +
      num(t("有效天数 · 0 表示长期"), "days", 30, 0, 36500) +
      field(t("备注（可选）"), "note", "", "text", 'maxlength="80"') +
      "<p>" +
      t("每个码仅绑定一台设备。首次激活后计时，已有试用剩余时间将保留。") +
      "</p>",
    (p) => api("generate", p),
    t("生成"),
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
    t("授权详情 #") + i.id,
    "<p>" +
      appName(i.app) +
      "　" +
      badge(t(state(i)), colors[state(i)]) +
      "</p>" +
      "<p>" +
      t("创建时间　") +
      date(i.created) +
      "</p>" +
      "<p>" +
      t("首次绑定　") +
      date(i.bound) +
      "</p>" +
      "<p>" +
      t("到期时间　") +
      (date(i.expires) === "—"
        ? i.days
          ? t("尚未激活")
          : t("长期")
        : date(i.expires)) +
      "</p>" +
      "<p>" +
      t("备注　") +
      esc(i.note || "—") +
      "</p>" +
      (i.deviceId
        ? button(
            "device",
            t("查看关联设备 · …") + esc(i.device),
            i.app + ":" + i.deviceId,
          )
        : "") +
      (i.converted || data.role === "viewer"
        ? ""
        : '<div class="actions">' +
          ops
            .map((o) =>
              button(
                o,
                t(verbs[o]),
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
    disable: t("下次成功验证时限制使用。离线设备可用至凭证到期。"),
    enable: t("恢复验证，原到期时间不变。"),
    replace: t("旧码立即失效，已绑定设备保持不变。"),
    unbind: t("旧码失效并释放设备，生成新码。原截止时间不变。"),
  };
  modal(
    t(verbs[op]) + " #" + i.id,
    op === "note"
      ? field(t("备注"), "note", i.note, "text", 'maxlength="80"')
      : op === "extend"
        ? num(t("增加天数"), "days", 30, 1, 3650)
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
    if (r.backup || r.keepOpen) return;
    if (r.key) {
      modal(
        t("登录密钥只显示一次，请安全交给用户"),
        '<textarea id="codes" rows="2" readonly>' +
          esc(r.key) +
          "</textarea>" +
          button("copy", t("复制全部"), "", "primary"),
        null,
      );
    } else if (r.replayed) {
      modal(
        t("已发码，请按编号查看或重发"),
        "<p>" + esc(r.ids.map((id) => "#" + id).join(", ")) + "</p>",
        null,
      );
    } else if (r.codes?.length) {
      modal(
        t("授权码已生成"),
        "<p>" +
          t("完整授权码仅显示一次，请在关闭前保存。") +
          "</p>" +
          "<label>" +
          t("共 {n} 个").replace("{n}", r.codes.length) +
          '<textarea rows="6" readonly id="codes">' +
          esc(r.codes.join("\n")) +
          '</textarea></label><div class="actions">' +
          button("copy", t("复制全部"), "", "primary") +
          button("download", t("下载文本"), "", "") +
          "</div>",
        null,
      );
    } else {
      dialog.close();
      notify(t("已保存"));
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
  if (act.startsWith("user_")) {
    const u = directory?.users.find((x) => x.name === id);
    if (!u) return;
    if (act === "user_edit") return userDialog(u);
    if (act === "user_manage") return manageUser(u);
    return confirmUser(act, u);
  }
  switch (act) {
    case "mfa":
      return mfaDialog();
    case "export":
    case "import":
      return backupDialog(act);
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
      if (page === 2) cursors[index + 1] = data.items.at(-1).id;
      index++;
      return results();
    case "detail":
      return details(i);
    case "copy":
      try {
        await navigator.clipboard.writeText($("codes").value);
        b.textContent = t("已复制");
      } catch {
        $("codes").select();
        b.textContent = t("请手动复制");
      }
      return;
    case "download":
      return download(
        new Blob([$("codes").value]),
        "licenses-" + Date.now() + ".txt",
      );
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
    '"><option value="">' +
    (id === "platform" ? t("全部平台") : t("全部验证结果")) +
    "</option>" +
    Object.entries(values)
      .map(
        ([k, v]) =>
          '<option value="' +
          k +
          '" ' +
          (k === chosen ? "selected" : "") +
          ">" +
          t(v) +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
function devicePage(options, languageOnly) {
  view.innerHTML =
    '<div class="panel">' +
    '<div class="filters">' +
    "<input " +
    'aria-label="' +
    t("搜索设备") +
    '" id="query" placeholder="' +
    t("设备后缀、型号、系统或版本") +
    '" value="' +
    esc(query) +
    '">' +
    '<select aria-label="' +
    t("应用") +
    '" id="filter">' +
    '<option value="">' +
    t("全部应用") +
    "</option>" +
    options +
    "</select>" +
    select(t("平台"), "platform", platforms, platform) +
    select(
      t("验证结果"),
      "status",
      { ok: "成功", error: "异常", unknown: "暂无记录" },
      status,
    ) +
    "</div>" +
    '<div id="results">' +
    "</div>" +
    "</div>" +
    '<p class="hint">' +
    t(
      "每个应用独立识别设备。最近验证反映授权连接情况，不能代表实际使用时长。",
    ) +
    "</p>";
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
  if (!languageOnly) deviceResults();
  else if (data.deviceResults) renderDevices(data.deviceResults);
}
const joinInfo = (...v) => esc(v.filter((x) => x).join(" ") || "—");
const verifyBadge = (d) =>
  !d.status
    ? badge(t("暂无记录"), "muted")
    : d.status === "OK"
      ? badge(t("成功"), "ok")
      : badge(t("异常"), "bad");
async function deviceResults() {
  if (page !== 4 || !session) return;
  const ticket = ++serial;
  data.deviceResults = null;
  try {
    const res = await api("devices", {
      page: index,
      app,
      status,
      query,
      platform,
    });
    if (ticket !== serial || page !== 4 || !session) return;
    data.deviceResults = res;
    renderDevices(res);
  } catch (e) {
    if (ticket === serial && page === 4 && $("results"))
      $("results").textContent = e.message;
  }
}
function renderDevices(res) {
  $("results").innerHTML =
    table(
      t("设备|应用|平台与系统|应用版本|最近请求|验证结果|操作"),
      res.devices.map((d) => {
        const b = d.info.basic || {},
          v = d.info.version || {};
        return [
          "<strong>" +
            esc(b.model || b.browser || b.host || t("未上报型号")) +
            "</strong><small>…" +
            esc(d.suffix) +
            "</small>",
          appName(d.app),
          esc(t(platforms[b.platform]) || "—") +
            "<small>" +
            joinInfo(b.os_name, b.os_version) +
            "</small>",
          joinInfo(v.app_version, v.build_number),
          date(d.seen),
          verifyBadge(d),
          button("device", t("详情"), d.app + ":" + d.id),
        ];
      }),
    ) +
    '<div class="pager">' +
    "<small>" +
    t("第 {n} 页").replace("{n}", index + 1) +
    "</small>" +
    (index ? button("devicePrev", t("上一页")) : "") +
    (res.more ? button("deviceNext", t("下一页")) : "") +
    "</div>";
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
  const link = d.license
    ? (await api("licenses", { app, id: d.license })).items[0]
    : null;
  if (!session) return;
  if (link) data.items = [link];
  const info = Object.entries({
    basic: t("运行环境"),
    version: t("应用信息"),
    hardware: t("硬件规格"),
    environment: t("语言与网络"),
  })
    .map(([g, title]) =>
      pairs(
        title,
        Object.entries(d.info[g] || {}).map(([k, v]) => [
          t(fieldNames[k]),
          k === "platform"
            ? t(platforms[v])
            : typeof v === "boolean"
              ? v
                ? t("是")
                : t("否")
              : v,
        ]),
      ),
    )
    .join("");
  modal(
    t("设备详情"),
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
            t("关联授权 #") + d.license + " · " + t(state(link)) + " ›",
            d.license,
          )
        : "<p>" + t("暂无关联授权") + "</p>") +
      (info ||
        "<p>" +
          t("尚无可选设备信息。旧客户端或关闭收集时仅展示授权记录。") +
          "</p>") +
      pairs(t("验证记录"), [
        [t("首次登记"), date(d.first)],
        [t("最近请求"), date(d.seen)],
        [t("最近成功"), date(d.verified)],
        [t("验证次数"), d.checks],
        ...(d.status
          ? [
              [t("最近结果"), d.status],
              [t("失败 / 连续失败"), d.failures + " / " + d.consecutive],
            ]
          : []),
      ]) +
      pairs(
        t("版本变更 · 最近 30 条"),
        d.versions.map((v) => [
          date(v.at),
          [v.version, v.build].filter(Boolean).join(" · "),
        ]),
      ) +
      pairs(
        t("验证失败 · 近 30 天"),
        d.errors.map((e) => [e.code, e.count + t(" 次 · ") + date(e.at)]),
      ),
    null,
  );
}
