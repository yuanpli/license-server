#!/bin/sh
# No credentials or production writes. Use URLs without a trailing slash.
set -eu
admin=${1:-http://127.0.0.1:9081}
api=${2:-http://127.0.0.1:9080}
tmp=$(mktemp -d)
trap 'rm -f "$tmp/body"; rmdir "$tmp"' EXIT
check() {
  expected=$1
  pattern=$2
  shift 2
  code=$(curl -sS --max-time 20 -o "$tmp/body" -w '%{http_code}' "$@")
  if [ "$code" != "$expected" ] || { [ -n "$pattern" ] && ! grep -Fq "$pattern" "$tmp/body"; }; then
    echo "Check failed for $1 (HTTP $code, expected $expected and $pattern)" >&2
    exit 1
  fi
}
check 200 'id="login"' "$admin/"
check 200 '#shell' "$admin/app.css"
check 200 '/admin/backup' "$admin/app.js"
check 200 'Export backup' "$admin/i18n.js"
check 200 '"version":"0.2.1"' "$admin/healthz"
check 401 LOGIN_REQUIRED "$admin/admin" -H "Origin: $admin" -H 'Content-Type: application/json' -d '{"op":"list"}'
check 401 LOGIN_REQUIRED "$admin/admin/backup" -H "Origin: $admin" -H 'Content-Type: application/octet-stream' -d ''
check 400 'INVALID_' "$api/v1/apps/health-probe/verify" -H 'Content-Type: application/json' -d '{}'
check 404 '' "$api/admin" -X POST || exit 1
echo "Console, assets, version, verification and route isolation OK"
