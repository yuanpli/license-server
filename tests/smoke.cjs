const { spawn, execFileSync } = require("node:child_process"),
  fs = require("node:fs"),
  crypto = require("node:crypto"),
  assert = require("node:assert/strict");
const bin = process.env.BIN || "target/debug/license-server",
  dir = fs.mkdtempSync(require("os").tmpdir() + "/license-test-");
const env = {
  ...process.env,
  LICENSE_DATA: dir,
  API_ADDR: "127.0.0.1:0",
  ADMIN_ADDR: "127.0.0.1:0",
};
execFileSync(bin, ["init"], { env });
const token = fs.readFileSync(dir + "/admin.key", "utf8"),
  proc = spawn(bin, [], { env, stdio: ["ignore", "pipe", "inherit"] });
const rand = (n) => crypto.randomBytes(n).toString("base64url"),
  enc = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const pub = (k) =>
  k.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url");
function device() {
  let k = crypto.generateKeyPairSync("ed25519");
  return { id: rand(32), key: pub(k.publicKey), secret: k.privateKey };
}
let browser;
(async () => {
  const [, admin, api] = (
    await new Promise((resolve, reject) => {
      proc.stdout.once("data", (b) => resolve(String(b)));
      proc.once("exit", () => reject(Error("listen failed")));
    })
  ).match(/Console (\S+)\s+API (\S+)/);
  const send = (url, p, auth) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + auth,
      },
      body: JSON.stringify(p),
    });
  assert.equal((await send(api + "/admin", {})).status, 404);
  assert.equal((await send(admin + "/admin", { op: "list" })).status, 401);
  let session = (
    await (await send(admin + "/admin", { op: "login", token })).json()
  ).session;
  async function rpc(op, p = {}) {
    let r = await send(admin + "/admin", { op, ...p }, session);
    const v = await r.json();
    assert.equal(r.status, 200, JSON.stringify(v));
    return v;
  }
  const app = "demo-nas";
  if (process.env.UI) {
    const { chromium } = require("playwright");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1280, height: 780 },
    });
    page.setDefaultTimeout(4500);
    page.on("pageerror", (e) => {
      console.error(e);
      process.exitCode = 1;
    });
    const click = async (n) =>
      page.getByRole("button", { name: n, exact: true }).first().click();
    await page.goto(admin);
    await page
      .getByRole("heading", { name: "Sign in to License Server" })
      .waitFor();
    await page.locator("[name=token]").fill("wrong");
    await click("Sign in");
    await page.getByText("Incorrect account or key").waitFor();
    await click("简体中文");
    await page.getByText("登录控制台").waitFor();
    assert.equal(await page.inputValue("[name=token]"), "wrong");
    await page.locator("[name=token]").fill(token);
    await click("登录控制台");
    await page.locator(".empty").waitFor();
    await click("创建应用");
    await page.locator("[name=name]").fill("示例应用 Demo");
    await page.locator("[name=app]").fill(app);
    await click("保存");
    await page.getByText("示例应用 Demo", { exact: true }).first().waitFor();
    await click("生成授权码");
    await page.locator("[name=count]").fill("3");
    await click("生成");
    await page.locator("#codes").waitFor();
    assert.equal((await page.inputValue("#codes")).split("\n").length, 3);
    await click("关闭");
    await click("授权码管理");
    await click("详情");
    await click("停用授权");
    await click("确认");
    await page.getByText("已停用", { exact: true }).last().waitFor();
    await click("概览");
    console.log("PASS console login, app, batch, disable");
    await click("用户管理");
    await click("创建用户");
    await page.locator("#editor [name=name]").fill("staff");
    await page.locator("#editor [name=scope]").first().check();
    await page.locator("#editor [name=token]").fill(token);
    await click("保存");
    await page.locator("#codes").waitFor();
    const staffKey = await page.inputValue("#codes");
    assert(staffKey.length > 40);
    await click("关闭");
    const staff = await browser.newPage({
      locale: "en-US",
      viewport: { width: 390, height: 800 },
    });
    staff.setDefaultTimeout(4500);
    await staff.goto(admin);
    await staff.locator("[name=username]").fill("staff");
    await staff.locator("[name=token]").fill(staffKey);
    await staff.getByRole("button", { name: "Sign in", exact: true }).click();
    await staff.locator("#shell").waitFor();
    assert.equal(
      await staff.locator('nav [data-id="7"], nav [data-id="5"]').count(),
      0,
    );
    assert(await staff.locator("#create").isHidden());
    await click("编辑用户");
    await page.locator("#editor [name=label]").fill("Support");
    await page.locator("#editor [name=role]").selectOption("operator");
    await page.locator("#editor [name=token]").fill(token);
    await click("保存");
    await page.getByText("Support", { exact: true }).waitFor();
    await staff.locator("#reload").click();
    await staff.locator("#login").waitFor();
    await staff.close();
    await click("更多操作");
    await click("禁用账号");
    await page.locator("#editor [name=token]").fill(token);
    await click("禁用账号");
    await page.getByText("已禁用", { exact: true }).waitFor();
    await click("更多操作");
    await click("删除用户");
    await page.locator("#editor [name=token]").fill(token);
    await click("删除用户");
    await page
      .getByText("Support", { exact: true })
      .waitFor({ state: "detached" });
    await click("概览");
    console.log(
      "PASS console account creation, one-time key, edit, disable and delete",
    );
  } else
    await rpc("create", {
      app,
      name: "Demo",
      days: 7,
      offline: 7,
      refresh: 24,
      issue: true,
      trial: true,
    });
  await rpc("create", {
    app: "other",
    name: "Other",
    days: 10,
    offline: 4,
    refresh: 24,
    issue: true,
    trial: true,
  });
  const keys = (await rpc("list")).apps;
  const decode = (s) => Buffer.from(s, "base64url");
  async function verify(d, op, extra = {}, a = app, nonce = rand(16)) {
    const payload = enc({
      device: d.id,
      public_key: d.key,
      time: Math.floor(Date.now() / 1000),
      nonce,
      op,
      ...extra,
    });
    const signature = crypto
      .sign(null, Buffer.from("v1/" + a + "/request/" + payload), d.secret)
      .toString("base64url");
    const r = await send(api + "/v1/apps/" + a + "/verify", {
      payload,
      signature,
    });
    const v = await r.json();
    if (v.error) return { status: v.error };
    const key = crypto.createPublicKey({
      key: Buffer.concat([
        Buffer.from("302a300506032b6570032100", "hex"),
        decode(keys.find((x) => x.app === a).publicKey),
      ]),
      format: "der",
      type: "spki",
    });
    assert(
      crypto.verify(
        null,
        Buffer.from("v1/" + a + "/response/" + v.payload),
        key,
        decode(v.signature),
      ),
    );
    const ret = JSON.parse(decode(v.payload));
    assert.equal(ret.nonce, nonce);
    return ret;
  }
  const a = device(),
    b = device(),
    nonce = rand(16);
  const trial = await verify(a, "trial", {}, app, nonce);
  assert.equal(trial.status, "OK");
  assert.equal(trial.expires - trial.time, 604800);
  assert.equal((await verify(a, "trial", {}, app, nonce)).status, "REPLAY");
  assert.equal((await verify(a, "trial")).expires, trial.expires);
  assert.equal(
    (await verify({ ...a, secret: b.secret }, "trial")).status,
    "INVALID_PROOF",
  );
  assert.equal((await verify(a, "trial", {}, "other")).status, "OK");
  const {
    codes: [code],
  } = await rpc("generate", { app, count: 1, days: 30, order_id: "order-1" });
  assert.equal(
    (await verify(a, "activate", { code }, "other")).status,
    "INVALID_LICENSE",
  );
  const pair = await Promise.all(
    [a, b].map((d) => verify(d, "activate", { code })),
  );
  assert.deepEqual(pair.map((x) => x.status).sort(), ["DEVICE_LIMIT", "OK"]);
  const i = pair.findIndex((x) => x.status === "OK"),
    d = [a, b][i],
    { id, expires } = pair[i];
  if (d === a) assert.equal(expires, trial.expires + 30 * 86400);
  assert.equal((await verify(d, "activate", { code })).expires, expires);
  assert.equal((await verify(d, "refresh", { id })).status, "OK");
  assert.equal((await verify(d, "trial")).status, "REVOKED");
  async function act(op) {
    const list = await rpc("licenses", { id });
    assert(!JSON.stringify(list).includes(code));
    return rpc(op, {
      app,
      id,
      rev: list.items.find((x) => x.id === id).rev,
      days: 3,
    });
  }
  await act("disable");
  assert.equal((await verify(d, "refresh", { id })).status, "REVOKED");
  await act("enable");
  await act("extend");
  assert.equal((await verify(d, "refresh", { id })).expires, expires + 259200);
  const fresh = (await act("unbind")).codes[0];
  assert.equal((await verify(d, "refresh", { id })).status, "UNBOUND");
  assert.equal(
    (await verify(d, "activate", { code })).status,
    "INVALID_LICENSE",
  );
  assert.equal(
    (await verify(b, "activate", { code: fresh })).expires,
    expires + 259200,
  );
  const expired = await verify(device(), "trial", { first_open: 1 });
  assert.equal(expired.status, "EXPIRED");
  await rpc("edit", {
    app,
    name: "示例应用 Demo",
    days: 7,
    offline: 7,
    refresh: 24,
    issue: false,
    trial: false,
  });
  assert.equal((await verify(device(), "trial")).status, "TRIAL_DISABLED");
  assert.equal((await verify(b, "refresh", { id })).status, "OK");
  await rpc("edit", {
    app,
    name: "示例应用 Demo",
    days: 7,
    offline: 7,
    refresh: 24,
    issue: true,
    trial: true,
  });
  console.log(
    "PASS signatures, isolation, concurrent activation, expiry, suspension, extension and transfer",
  );
  const sample = device(),
    metadata = {
      consent: true,
      metadata_version: 1,
      app_version: "0.23.0",
      build_number: "0008",
      platform: "nas",
      device_info: {
        model: "DS923+",
        manufacturer: "Synology",
        os_name: "DSM",
        os_version: "7.2.2",
        architecture: "x86_64",
        serial: "secret",
      },
      environment: { timezone: "Asia/Shanghai" },
      platform_info: { deployment: "SPK", cpu_cores: 4 },
    };
  const demo = await verify(sample, "trial", { metadata });
  const devices = async (f = {}) =>
    (await rpc("devices", { app, ...f })).devices;
  const owner = (await devices({ platform: "nas", query: "DS923" }))[0];
  const detail = () => rpc("device", { app, id: owner.id });
  assert.equal(owner.license, demo.id);
  assert.equal(owner.info.environment, undefined);
  assert.equal(owner.info.hardware, undefined);
  assert(!JSON.stringify(owner).includes("secret"));
  assert.equal(
    (
      await send(
        admin + "/admin",
        { op: "device", app: "other", id: owner.id },
        session,
      )
    ).status,
    400,
  );
  await verify(sample, "trial", { metadata });
  await verify(sample, "refresh", {
    id: demo.id,
    metadata: { ...metadata, build_number: "0009" },
  });
  await verify(sample, "refresh", { id: demo.id });
  assert.equal((await detail()).versions.length, 2);
  assert.equal((await detail()).checks, 4);
  await verify({ ...device(), id: sample.id }, "refresh", {
    id: demo.id,
    metadata,
  });
  assert.equal((await detail()).checks, 4);
  for (let j = 0; j < 2; j++)
    await verify(sample, "activate", { code: "invalid" });
  assert.equal((await detail()).errors[0].count, 2);
  assert.equal((await detail()).consecutive, 2);
  assert((await devices({ status: "error" })).some((x) => x.id === owner.id));
  await verify(sample, "trial");
  assert.equal((await detail()).consecutive, 0);
  const templates = [
    ["mobile", "iPhone 15", "iOS", "18.6"],
    ["desktop", "MacBook Pro", "macOS", "15.5"],
    ["extension", "Chrome", "Windows", "11"],
    ["mini_program", "WeChat", "Android", "15"],
  ];
  for (const [platform, model, os_name, os_version] of templates) {
    await verify(
      device(),
      "trial",
      {
        metadata: {
          consent: true,
          metadata_version: 1,
          platform,
          device_info: { model, os_name, os_version },
          app_version: "1.2.0",
        },
      },
      "other",
    );
    assert.equal((await devices({ app: "other", platform })).length, 1);
  }
  console.log(
    "PASS device ownership, metadata, platform filters, history, failure grouping",
  );
  if (browser) {
    const p = browser.contexts()[0].pages()[0];
    await p.locator("#reload").click();
    await p.getByText("Other", { exact: true }).first().waitFor();
    await p.locator("#toast").waitFor({ state: "hidden" });
    await p.screenshot({ path: "target/console.png" });
    await p.getByRole("button", { name: "设备管理", exact: true }).click();
    await p.getByText("DS923+", { exact: true }).waitFor();
    await p.screenshot({ path: "target/devices.png" });
    await p.locator("#platform").selectOption("nas");
    await p
      .locator("tr")
      .filter({ hasText: "DS923+" })
      .getByText("详情")
      .click();
    await p.getByText("验证记录").waitFor();
    await p.screenshot({ path: "target/device-detail.png" });
    await p.getByText(/关联授权 #/).click();
    await p.getByText(/查看关联设备/).click();
    await p.getByText("验证记录").waitFor();
    await p.getByRole("button", { name: "关闭", exact: true }).click();
    async function switchLanguage(name, heading) {
      const requests = [];
      const watch = (r) => requests.push(r.url());
      p.on("request", watch);
      await p.getByRole("button", { name, exact: true }).click();
      await p.getByRole("heading", { name: heading, exact: true }).waitFor();
      assert.equal(await p.locator("#login").isVisible(), false);
      assert.deepEqual(requests, []);
      p.off("request", watch);
    }
    await p.context().setOffline(true);
    await switchLanguage("English", "Devices");
    assert.equal(await p.inputValue("#platform"), "nas");
    await p.getByText("DS923+", { exact: true }).waitFor();
    await switchLanguage("简体中文", "设备管理");
    await p.context().setOffline(false);
    async function checkNavigation() {
      for (const [width, height] of [
        [1280, 720],
        [1024, 460],
        [768, 640],
        [390, 800],
        [320, 568],
      ]) {
        await p.setViewportSize({ width, height });
        const menus = p.locator("nav button");
        for (let i = 0; i < (await menus.count()); i++) {
          await menus.nth(i).click();
          if (
            (await p
              .locator('[data-act="page"].active')
              .getAttribute("data-id")) === "4"
          )
            await p.locator("#results table").waitFor();
          for (const bottom of [false, true]) {
            const visible = await p.evaluate((bottom) => {
              window.scrollTo(0, bottom ? document.body.scrollHeight : 0);
              return ["footer .language", "#account", "#logout"].every(
                (selector) => {
                  const el = document.querySelector(selector);
                  const r = el.getBoundingClientRect();
                  return (
                    r.width > 0 &&
                    r.height > 0 &&
                    r.top >= 0 &&
                    r.bottom <= innerHeight &&
                    r.left >= 0 &&
                    r.right <= innerWidth &&
                    el.contains(
                      document.elementFromPoint(
                        r.x + r.width / 2,
                        r.y + r.height / 2,
                      ),
                    )
                  );
                },
              );
            }, bottom);
            assert(
              visible,
              "Account controls out of view at " +
                width +
                "x" +
                height +
                " menu " +
                i +
                " bottom=" +
                bottom,
            );
          }
          await p.evaluate(() => window.scrollTo(0, 0));
        }
      }
      await p.setViewportSize({ width: 390, height: 800 });
    }
    await checkNavigation();
    await p.getByRole("button", { name: "授权码管理", exact: true }).click();
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.locator("#filter").selectOption(app);
    await p.locator("#status").selectOption({ label: "已停用" });
    const filtered = p.waitForResponse(
      (r) => r.request().postDataJSON()?.query === "demo",
    );
    await p.locator("#query").fill("demo");
    await filtered;
    await p
      .locator("#results .badge")
      .filter({ hasText: "已停用" })
      .first()
      .waitFor();
    await switchLanguage("English", "Licenses");
    assert.equal(await p.inputValue("#filter"), app);
    assert.equal(await p.inputValue("#query"), "demo");
    assert.equal(
      await p.locator("#status option:checked").textContent(),
      "Disabled",
    );
    await p
      .locator("#results .badge")
      .filter({ hasText: "Disabled" })
      .first()
      .waitFor();
    console.log(
      "PASS in-place language switching without navigation or API requests",
    );
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await checkNavigation();
    await p.getByRole("button", { name: "Devices", exact: true }).click();
    await p
      .locator("tr")
      .filter({ hasText: "DS923+" })
      .getByText("Details")
      .click();
    await p.getByText("Verification history").waitFor();
    await p.getByRole("button", { name: "Close", exact: true }).click();
    const press = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    await press("Backups");
    await press("Export backup");
    const pass = rand(24);
    await p.locator("#editor [name=token]").fill(token);
    await p.locator("[name=password]").fill(pass);
    await p.locator("[name=repeat]").fill(pass);
    const pending = p.waitForEvent("download");
    await press("Download backup");
    const download = await pending;
    assert(download.suggestedFilename().endsWith(".lsbak"));
    await press("Import backup");
    await p.locator("[name=file]").setInputFiles(await download.path());
    await p.locator("#editor [name=token]").fill(token);
    await p.locator("[name=password]").fill(pass);
    await press("Preview restore");
    await p.locator("[name=replace]").check();
    await press("Replace all data");
    await p.locator("#login").waitFor();
    await p.locator("#login [name=token]").fill(token);
    await press("Sign in");
    session = (
      await (await send(admin + "/admin", { op: "login", token })).json()
    ).session;
    console.log("PASS mobile backup download and restore");
    for (const status of [404, 413, 502]) {
      await p.route("**/admin/backup", (route) =>
        route.fulfill({
          status,
          contentType: "text/html",
          body: "<html>gateway</html>",
        }),
      );
      await press("Backups");
      await press("Export backup");
      await p.locator("#editor [name=token]").fill(token);
      await p.locator("[name=password]").fill(pass);
      await p.locator("[name=repeat]").fill(pass);
      await press("Download backup");
      await p
        .locator("#problem")
        .filter({ hasText: "HTTP " + status })
        .waitFor();
      await press("Cancel");
      await p.unroute("**/admin/backup");
    }
    await p.getByText("Sign out", { exact: true }).click();
    await p.locator("#login").waitFor();
    console.log("PASS mobile and logout");
  }
  const edit = (policy) =>
    rpc("edit", {
      app,
      name: "Demo",
      days: 7,
      offline: 7,
      refresh: 24,
      trial: true,
      issue: true,
      policy,
    });
  await edit({ hardware: true, environment: true });
  await verify(sample, "trial", { metadata });
  assert.equal((await detail()).info.hardware.cpu_cores, 4);
  assert.equal((await detail()).info.environment.timezone, "Asia/Shanghai");
  await edit({
    versions: false,
    basic: false,
    hardware: false,
    environment: false,
    diagnostics: false,
  });
  assert.deepEqual((await detail()).versions, []);
  assert.deepEqual((await detail()).errors, []);
  assert.deepEqual((await detail()).info, {});
  await verify(sample, "trial", { metadata });
  assert.deepEqual((await detail()).info, {});
  await edit({});
  await verify(sample, "trial", { metadata });
  await verify(sample, "trial", { metadata: { consent: false } });
  assert.deepEqual((await detail()).info, {});
  assert.deepEqual((await detail()).versions, []);
  console.log("PASS collection policy, opt-out and removal");
  const { once } = require("node:events");
  const order = {
    app,
    count: 2,
    days: 10,
    order_id: "retry-1",
    idempotency_key: "request-1",
  };
  const both = await Promise.all([
    rpc("generate", order),
    rpc("generate", order),
  ]);
  assert.deepEqual(both[0].ids, both[1].ids);
  assert.equal(both[0].codes.length + both[1].codes.length, 2);
  assert.equal(
    (
      await send(
        admin + "/admin",
        { op: "generate", ...order, days: 11 },
        session,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await send(
        admin + "/admin",
        { op: "generate", ...order, order_id: "other" },
        session,
      )
    ).status,
    400,
  );
  console.log("PASS concurrent idempotent issuance and conflicts");
  const password = rand(24);
  const backup = (url, auth, options, file = Buffer.alloc(0)) =>
    fetch(url + "/admin/backup", {
      method: "POST",
      headers: { Authorization: "Bearer " + auth },
      body: Buffer.concat([
        Buffer.from(JSON.stringify({ password, ...options }) + "\n"),
        file,
      ]),
    });
  assert.equal(
    (await backup(api, session, { op: "export", token })).status,
    404,
  );
  assert.equal((await backup(admin, "", { op: "export", token })).status, 401);
  assert.equal(
    (await backup(admin, session, { op: "export", token: "wrong" })).status,
    403,
  );
  await verify(sample, "trial", { metadata });
  await verify(sample, "activate", { code: "invalid" });
  const deviceBefore = await detail();
  assert(deviceBefore.versions.length && deviceBefore.errors.length);
  await rpc("generate", {
    order_id: "batch-2",
    app,
    count: 100,
    days: 30,
    note: "迁移测试".repeat(10),
  });
  const firstPage = await rpc("licenses");
  assert.equal(firstPage.items.length, 12);
  const nextPage = await rpc("licenses", { cursor: firstPage.items.at(-1).id });
  assert(nextPage.items.every((x) => x.id < firstPage.items.at(-1).id));
  const before = await rpc("list");
  const snapshot = await backup(admin, session, { op: "export", token });
  assert.equal(snapshot.status, 200);
  const file = Buffer.from(await snapshot.arrayBuffer());
  assert(file.length > 16384);
  assert.equal(file.subarray(0, 9).toString(), "LSBACKUP1");
  assert(!file.includes(token) && !file.includes("demo-nas"));
  const targetEnv = { ...env, LICENSE_DATA: dir + "/destination" };
  execFileSync(bin, ["init"], { env: targetEnv });
  const targetKey = fs.readFileSync(
    targetEnv.LICENSE_DATA + "/admin.key",
    "utf8",
  );
  const target = spawn(bin, [], {
    env: targetEnv,
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [line] = await once(target.stdout, "data");
    const dest = String(line).match(/Console (\S+)/)[1];
    const login = async () =>
      (
        await (
          await send(dest + "/admin", { op: "login", token: targetKey })
        ).json()
      ).session;
    const auth = await login();
    const opts = { op: "import", token: targetKey, replace: true };
    const bad = Buffer.from(file);
    bad[bad.length - 1] ^= 1;
    for (const [options, bytes] of [
      [{ ...opts, replace: false }, file],
      [{ ...opts, op: "preview", password: rand(24) }, file],
      [{ ...opts, op: "preview" }, bad],
      [{ ...opts, op: "preview" }, file.subarray(0, 12)],
    ]) {
      assert.equal((await backup(dest, auth, options, bytes)).status, 400);
      assert(!fs.existsSync(targetEnv.LICENSE_DATA + "/CURRENT"));
    }
    const preview = await (
      await backup(dest, auth, { ...opts, op: "preview" }, file)
    ).json();
    assert.equal(preview.current.apps, 0);
    assert.equal(preview.incoming.apps, 2);
    assert.equal(
      (await backup(dest, auth, { ...opts, preview: preview.preview }, file))
        .status,
      200,
    );
    assert.equal(
      (await send(dest + "/admin", { op: "list" }, auth)).status,
      401,
    );
    assert.equal(
      (await send(dest + "/admin", { op: "login", token })).status,
      401,
    );
    const restored = await (
      await send(dest + "/admin", { op: "list" }, await login())
    ).json();
    for (const name of ["apps", "metrics", "events"])
      assert.deepEqual(restored[name], before[name]);
    const replay = await (
      await send(dest + "/admin", { op: "generate", ...order }, await login())
    ).json();
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.ids, both[0].ids);
    const deviceAfter = await (
      await send(
        dest + "/admin",
        { op: "device", app, id: owner.id },
        await login(),
      )
    ).json();
    assert.deepEqual(deviceAfter, deviceBefore);
    console.log(
      "PASS encrypted migration, invalid files, authentication and session reset",
    );
  } finally {
    target.kill();
    await once(target, "exit");
  }
  const previewBackup = async () =>
    (
      await (
        await backup(admin, session, { op: "preview", token }, file)
      ).json()
    ).preview;
  const stale = await previewBackup();
  await act("disable");
  assert.equal(
    (
      await backup(
        admin,
        session,
        { op: "import", token, replace: true, preview: stale },
        file,
      )
    ).status,
    409,
  );
  assert.equal((await rpc("licenses", { id })).items[0].disabled, true);
  const preview = await previewBackup();
  assert.equal(
    (
      await backup(
        admin,
        session,
        { op: "import", token, replace: true, preview },
        file,
      )
    ).status,
    200,
  );
  assert.equal(
    (await send(admin + "/admin", { op: "list" }, session)).status,
    401,
  );
  assert.equal((await verify(b, "refresh", { id })).status, "OK");
  assert.equal((await verify(a, "trial", {}, app, nonce)).status, "REPLAY");
  console.log(
    "PASS restore over live data, signing continuity and nonce history",
  );
  const safety = fs
    .readdirSync(dir)
    .find((f) => f.startsWith("before-restore-"));
  assert(safety);
  const drillEnv = {
    ...env,
    LICENSE_BACKUP_PASSWORD_FILE: dir + "/recovery.key",
  };
  assert(
    JSON.parse(
      execFileSync(bin, ["drill", dir + "/" + safety], { env: drillEnv }),
    ).apps === 2,
  );
  execFileSync(bin, ["backup", dir + "/scheduled.lsbak"], { env: drillEnv });
  assert(
    JSON.parse(
      execFileSync(bin, ["drill", dir + "/scheduled.lsbak"], { env: drillEnv }),
    ).licenses > 100,
  );
  const ended = once(proc, "exit");
  proc.kill();
  await ended;
  const restart = spawn(bin, [], { env, stdio: ["ignore", "pipe", "inherit"] });
  try {
    const [line] = await once(restart.stdout, "data");
    const url = String(line).match(/Console (\S+)/)[1] + "/admin";
    assert.equal((await send(url, { op: "list" }, session)).status, 401);
    const auth = await (await send(url, { op: "login", token })).json();
    const state = await (await send(url, { op: "list" }, auth.session)).json();
    assert.equal(
      state.apps.find((x) => x.app === app).publicKey,
      keys.find((x) => x.app === app).publicKey,
    );
    const licenses = await (
      await send(url, { op: "licenses", id }, auth.session)
    ).json();
    assert.equal(
      licenses.items.find((x) => x.id === id).expires,
      expires + 259200,
    );
    console.log("PASS restart persistence");
    if (browser) {
      const m = await browser.newPage({
        locale: "en-US",
        viewport: { width: 390, height: 800 },
      });
      m.setDefaultTimeout(5000);
      const click = (name) =>
        m.getByRole("button", { name, exact: true }).click();
      await m.goto(url.slice(0, -6));
      const keyInput = m.locator("#login [name=token]"),
        codeInput = m.locator("#login [name=otp]");
      assert(await codeInput.isHidden());
      await keyInput.fill(token);
      await click("Sign in");
      await click("Account security");
      await click("Enable two-factor authentication");
      await m.locator("#editor [name=token]").fill(token);
      await click("Continue");
      await m.locator("#qr").waitFor();
      const base32 = await m.locator("#seed").textContent();
      const bits = [...base32]
        .map((c) =>
          "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
            .indexOf(c)
            .toString(2)
            .padStart(5, "0"),
        )
        .join("");
      const secret = Buffer.from(
        bits.match(/.{8}/g).map((b) => parseInt(b, 2)),
      );
      const code = (n) => {
        const msg = Buffer.alloc(8);
        msg.writeBigUInt64BE(BigInt(n));
        const mac = crypto.createHmac("sha1", secret).update(msg).digest();
        return String(
          (mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1000000,
        ).padStart(6, "0");
      };
      const tick = () => Math.floor(Date.now() / 30000);
      if (Date.now() % 30000 > 27500)
        await new Promise((resolve) => setTimeout(resolve, 2600));
      const first = code(tick() - 1);
      const editorOtp = m.locator("#editor [name=otp]");
      await editorOtp.fill(first);
      await click("Confirm and enable");
      await m.getByText("Enabled", { exact: true }).waitFor();
      assert.equal((await send(url, { op: "list" }, auth.session)).status, 401);
      await click("Sign out");
      assert(await codeInput.isHidden());
      await keyInput.fill("wrong");
      await click("Sign in");
      await m.locator("#error").filter({ hasText: "Incorrect" }).waitFor();
      assert(await codeInput.isHidden());
      await keyInput.fill(token);
      await click("Sign in");
      await codeInput.waitFor();
      await codeInput.fill(first);
      await click("Sign in");
      await m.locator("#error").filter({ hasText: "Invalid" }).waitFor();
      await codeInput.fill(code(tick()));
      await click("Sign in");
      await click("Account security");
      await click("Disable two-factor authentication");
      await m.locator("#editor [name=token]").fill(token);
      await editorOtp.fill(code(tick() + 1));
      await click("Confirm and disable");
      await m.getByText("Disabled", { exact: true }).waitFor();
      await click("Sign out");
      await keyInput.fill(token);
      await click("Sign in");
      await m.locator("#shell").waitFor();
      assert(await codeInput.isHidden());
      console.log(
        "PASS MFA enrollment, conditional challenge, replay rejection, revocation and disable",
      );
    }
  } finally {
    restart.kill();
    await once(restart, "exit");
  }
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    proc.kill();
    fs.rmSync(dir, { recursive: true });
  });
