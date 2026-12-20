"""Run against a disposable instance, never the active LICENSE_DATA."""
import base64
import hmac
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request

binary = os.environ.get("BIN", "target/debug/license-server")
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    env = dict(os.environ, LICENSE_DATA=temp, ADMIN_ADDR="127.0.0.1:0",
               API_ADDR="127.0.0.1:0", LICENSE_BIN=binary,
               LICENSE_BACKUP_DIR=temp+"/archives", LICENSE_BACKUP_REMOTE="",
               LICENSE_BACKUP_PASSWORD_FILE=temp+"/password.key")

    def cli(*args):
        return subprocess.check_output([binary, *args], env=env, text=True).strip()

    def rpc(op, status=200, auth="", **fields):
        req = urllib.request.Request(admin+"/admin", json.dumps(dict(op=op, **fields)).encode(),
                                     {"Content-Type": "application/json", "Authorization": "Bearer "+auth})
        try:
            result = urllib.request.urlopen(req, timeout=10)
        except urllib.error.HTTPError as e:
            result = e
        assert result.status == status, (op, status, result.status)
        return json.load(result)

    cli("init")
    key = (root/"admin.key").read_text()
    viewer = cli("account", "add", "observer")
    with subprocess.Popen([binary], env=env, stdout=subprocess.PIPE, text=True) as server:
        try:
            _, admin, _, api = server.stdout.readline().split()
            subprocess.run(["sh", "deploy/check.sh", admin, api], check=True)
            session = rpc("login", token=key)["session"]
            read = rpc("login", username="observer", token=viewer)["session"]
            assert rpc("list", auth=read)["role"] == "viewer"
            assert rpc("list", auth=read)["mfa"] is False
            assert rpc("mfa_begin", 400, read, token="invalid")["error"] == "LOGIN_FAILED"
            setup = rpc("mfa_begin", auth=read, token=viewer, username="admin")
            assert setup["qr"] and len(setup["secret"]) == 32
            assert rpc("mfa_confirm", 400, session, otp="invalid")["error"] == "MFA_EXPIRED"
            assert rpc("mfa_confirm", 400, read, otp="invalid")["error"] == "INVALID_OTP"
            assert rpc("list", auth=read)["mfa"] is False
            rpc("generate", 403, read)
            cli("account", "role", "observer", "admin")
            rpc("list", 401, read)
            cli("account", "rotate", "admin")
            rpc("list", 401, session)
            rpc("login", 401, token=key)
            new = (root/"admin.key").read_text()
            session = rpc("login", token=new)["session"]
            cli("account", "revoke", "admin")
            rpc("list", 401, session)
            with subprocess.Popen([binary, "account", "mfa", "observer"], env=env,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as enroll:
                seed = base64.b32decode(enroll.stdout.readline().split()[-1])
                if time.time() % 30 > 28:
                    time.sleep(2)
                tick = int(time.time()) // 30
                def otp(step):
                    digest = hmac.digest(seed, step.to_bytes(8, "big"), "sha1")
                    pos = digest[-1] & 15
                    return f"{(int.from_bytes(digest[pos:pos+4], 'big') & 0x7fffffff) % 1000000:06d}"
                enroll.communicate(otp(tick-1)+"\n", timeout=10)
                assert enroll.returncode == 0
            creds = dict(username="observer", token=viewer)
            assert rpc("login", 401, **creds)["error"] == "MFA_REQUIRED"
            user = rpc("login", otp=otp(tick), **creds)["session"]
            rpc("login", 401, otp=otp(tick), **creds)
            assert rpc("list", auth=user)["role"] == "admin"
            cli("account", "remove", "observer")
            rpc("list", 401, user)
            log = cli("account", "audit")
            assert all(action in log for action in ("account.role", "login", "account.mfa", "denied"))
            assert all(value not in log for value in (viewer, key, new, session, user, setup["secret"]))
            print("PASS roles, session revocation, key rotation, MFA, audit")
            (root/"password.key").write_text(secrets.token_urlsafe(32))
            (root/"password.key").chmod(0o600)
            if shutil.which("rclone"):
                env["LICENSE_BACKUP_REMOTE"] = temp+"/remote"
                env["RCLONE_CONFIG"] = os.devnull
            subprocess.run(["sh", "deploy/backup.sh"], env=env, check=True)
            if env["LICENSE_BACKUP_REMOTE"]:
                assert len(list((root/"remote").glob("*.lsbak"))) == 1
            assert len(list((root/"archives").glob("*.lsbak"))) == 1
            print("PASS scheduled backup and restore drill")
        finally:
            server.terminate()
