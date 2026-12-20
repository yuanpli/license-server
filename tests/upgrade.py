"""Check real upgrades using an isolated v0.1 binary supplied via OLD_BIN."""
import json
import os
import secrets
import subprocess
import tempfile
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def start(binary):
    with subprocess.Popen([binary], env=env, stdout=subprocess.PIPE, text=True) as proc:
        try:
            url = proc.stdout.readline().split()[1] + "/admin"

            def post(data, path=""):
                req = urllib.request.Request(url + path, data, {
                    "Authorization": "Bearer " + auth, "Content-Type": "application/json"})
                return urllib.request.urlopen(req, timeout=20).read()

            def call(op, **values):
                return json.loads(post(json.dumps(dict(op=op, **values)).encode()))

            def backup(op, **opts):
                header = json.dumps(dict(op=op, token=key, password=password, **opts))
                return post(header.encode()+b"\n"+(b"" if op == "export" else file), "/backup")

            auth = ""
            auth = call("login", token=key)["session"]
            yield call, backup
        finally:
            proc.terminate()


with tempfile.TemporaryDirectory() as tmp:
    old = os.environ["OLD_BIN"]
    current = os.environ.get("BIN", "target/debug/license-server")
    env = dict(os.environ, LICENSE_DATA=tmp, ADMIN_ADDR="127.0.0.1:0", API_ADDR="127.0.0.1:0")
    subprocess.run([old, "init"], env=env, check=True, stdout=subprocess.DEVNULL)
    key = Path(tmp, "admin.key").read_text()
    password = secrets.token_urlsafe(32)
    with start(old) as (rpc, backup):
        rpc("create", app="legacy", name="Legacy", days=7, offline=7, refresh=24, trial=True, issue=True)
        rpc("generate", app="legacy", count=1, days=30)
        before = rpc("list")
        file = backup("export")
    with start(current) as (rpc, backup):
        assert rpc("list")["apps"] == before["apps"]
        assert rpc("licenses")["items"] == before["items"]
        preview = json.loads(backup("preview"))
        assert preview["version"] == "0.1.x"
        recovery = Path(tmp, "recovery.key")
        recovery.write_text("invalid")
        try:
            backup("import", preview=preview["preview"], replace=True)
            raise AssertionError("restore succeeded without a valid recovery key")
        except urllib.error.HTTPError as error:
            assert error.code == 400
        assert not Path(tmp, "CURRENT").exists()
        assert rpc("licenses")["items"] == before["items"]
        recovery.unlink()
        print("PASS failed safety snapshot leaves original database online")
        assert json.loads(backup("import", preview=preview["preview"], replace=True))["restored"]
    with start(current) as (rpc, backup):
        assert rpc("list")["apps"] == before["apps"]
        assert rpc("licenses")["items"] == before["items"]
        print("PASS v0.1 in-place upgrade, old backup import and restart")
