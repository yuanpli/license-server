"""Local HTTP read baseline, using only synthetic data in a fresh directory."""
import json
import os
import sqlite3
import statistics
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

binary = os.environ.get("BIN", "target/release/license-server")
with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ, LICENSE_DATA=tmp, ADMIN_ADDR="127.0.0.1:0", API_ADDR="127.0.0.1:0")
    subprocess.run([binary, "init"], env=env, check=True, stdout=subprocess.DEVNULL)
    with subprocess.Popen([binary], env=env, stdout=subprocess.PIPE, text=True) as proc:
        try:
            url = proc.stdout.readline().split()[1] + "/admin"
            session = ""

            def call(op, **fields):
                req = urllib.request.Request(url, json.dumps(dict(op=op, **fields)).encode(),
                                             {"Content-Type": "application/json",
                                              "Authorization": "Bearer "+session})
                with urllib.request.urlopen(req, timeout=10) as resp:
                    return json.load(resp)

            session = call("login", token=Path(tmp, "admin.key").read_text())["session"]
            call("create", app="demo", name="Demo", days=7, offline=7, refresh=24, issue=True, trial=True)
            db = sqlite3.connect(Path(tmp, "license.db"))
            old = 0
            for size in (10000, 100000):
                db.executemany("""INSERT INTO licenses(app,kind,digest,suffix,days,note,created)
                                VALUES('demo','code',?,'ABCDE',30,'',1)""",
                               ((str(i),) for i in range(old, size)))
                db.commit()
                old = size
                for label, op, params in [("overview", "list", {}), ("first", "licenses", {}),
                                          ("middle", "licenses", {"cursor": size//2})]:
                    result = call(op, **params)
                    assert len(result.get("items", [])) == (0 if op == "list" else 12)
                    samples = []
                    for _ in range(15):
                        start = time.perf_counter()
                        call(op, **params)
                        samples.append((time.perf_counter()-start)*1000)
                    print(size, label, round(statistics.median(samples), 3), "ms")
            db.close()
        finally:
            proc.terminate()
