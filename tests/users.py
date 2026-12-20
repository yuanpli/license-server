"""Exercise v0.2.1 migration and scoped roles against an isolated server."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import urllib.error
import urllib.request

binary = os.environ.get("BIN", "target/debug/license-server")
with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ, LICENSE_DATA=tmp, API_ADDR="127.0.0.1:0", ADMIN_ADDR="127.0.0.1:0")
    subprocess.run([binary, "init"], env=env, check=True, stdout=subprocess.DEVNULL)
    key = Path(tmp, "admin.key").read_text()
    with sqlite3.connect(Path(tmp, "security.db")) as old:
        old.executescript("""
          CREATE TABLE accounts(name TEXT PRIMARY KEY,secret TEXT,role TEXT NOT NULL,
            otp BLOB,last_step INTEGER DEFAULT -1,epoch TEXT NOT NULL);
          INSERT INTO accounts(name,role,epoch) VALUES ('admin','admin','initial'),('legacy','admin','old');
        """)
    with subprocess.Popen([binary], env=env, stdout=subprocess.PIPE, text=True) as proc:
        try:
            url = proc.stdout.readline().split()[1] + "/admin"

            def call(op, session="", status=200, **values):
                req = urllib.request.Request(url + ("/backup" if op == "backup" else ""),
                    json.dumps(dict(op=op, **values)).encode(),
                    {"Authorization": "Bearer "+session, "Content-Type": "application/json"})
                try:
                    res = urllib.request.urlopen(req, timeout=8)
                except urllib.error.HTTPError as e:
                    res = e
                assert res.status == status, (op, status, res.status)
                return json.load(res)

            owner = call("login", token=key)["session"]
            assert [u["role"] for u in call("users", owner)["users"]] == ["owner", "admin"]
            props = dict(name="App", days=7, offline=7, refresh=24, trial=True, issue=True)
            for app in ("alpha", "beta"):
                call("create", owner, app=app, **props)
                call("generate", owner, app=app, count=1, days=30, order_id=app)
            with sqlite3.connect(Path(tmp, "license.db")) as db:
                db.execute("UPDATE licenses SET device='device',bound=1 WHERE app='beta'")
                db.execute("INSERT INTO devices(app,device,first_seen) VALUES('beta','device',1)")
            assert call("list", owner)["metrics"]["active"] == 1

            def manage(action, status=200, **fields):
                return call("user_"+action, owner, status, name="team", token=key, **fields)

            call("user_delete", owner, 400, name="admin", token=key)
            call("user_add", owner, 403, name="team", token="wrong", role="admin", apps=None)
            manage("add", 400, role="owner", apps=None)
            manage("add", 400, role="admin", apps=["invalid"])
            manage("add", 400, role="viewer")
            credential = manage("add", role="operator", apps=["alpha"], label="Team")["key"]

            def login(status=200):
                return call("login", username="team", token=credential, status=status).get("session")

            user = login()
            data = call("list", user)
            assert data["metrics"]["active"] == 0
            assert [a["app"] for a in data["apps"]] == ["alpha"]
            assert {e["app"] for e in data["events"]} == {"alpha"}
            assert not call("devices", user)["devices"]
            assert not call("licenses", user, id=2)["items"]
            assert [x["app"] for x in call("licenses", user)["items"]] == ["alpha"]
            for op in ["devices", "device", "licenses", "generate", "edit", "disable"]:
                call(op, user, 403, app="beta", id=1)
            for op in ["users", "user_add", "backup", "edit", "create"]:
                call(op, user, 403, app="alpha")
            call("generate", user, app="alpha", count=1, days=30, order_id="authorized")
            manage("edit", role="admin", apps=["beta"])
            call("list", user, 401)
            admin = login()
            call("edit", admin, app="beta", **props)
            call("create", admin, 403, app="third", **props)
            call("users", admin, 403)
            call("backup", admin, 403)
            manage("edit", role="viewer", apps=None)
            viewer = login()
            call("generate", viewer, 403, app="alpha")
            assert len(call("list", viewer)["apps"]) == 2
            manage("revoke")
            call("list", viewer, 401)
            manage("disable")
            login(401)
            manage("enable")
            new_key = manage("rotate")["key"]
            login(401)
            credential = new_key
            active = login()
            manage("reset_mfa")
            call("list", active, 401)
            listing = call("users", owner)
            assert listing["users"][-1]["last_login"]
            assert new_key not in json.dumps(listing) and key not in json.dumps(listing)
            manage("delete")
            login(401)
            assert call("users", owner)["events"][0]["action"] == "user_delete"
            print("PASS legacy roles, user lifecycle, scoped data and owner-only actions")
        finally:
            proc.terminate()
