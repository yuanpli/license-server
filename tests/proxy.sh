#!/bin/sh
# Run in an isolated Linux container with nginx, curl, openssl and a test binary.
set -eu
umask 077
tmp=$(mktemp -d)
export LICENSE_DATA="$tmp/data"
export ADMIN_ADDR=127.0.0.1:9081 API_ADDR=127.0.0.1:9080
"$BIN" init
"$BIN" &
server=$!
trap 'kill "$server"; if test -f "$tmp/nginx.pid"; then kill "$(cat "$tmp/nginx.pid")"; fi' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost -keyout "$tmp/privkey.pem" -out "$tmp/fullchain.pem" 2>/dev/null
{
 echo "pid $tmp/nginx.pid; events {} http {"
 sed -e 's/admin.example.com/localhost:19443/g' -e 's/server_name localhost:19443/server_name localhost/' \
   -e 's/listen 443/listen 127.0.0.1:19443/' -e "s|/etc/letsencrypt/live/localhost:19443|$tmp|g" deploy/nginx-admin.conf.example
 sed -e 's/license.example.com/localhost/g' -e 's/listen 443/listen 127.0.0.1:19444/' \
   -e "s|/etc/nginx/certs|$tmp|g" deploy/nginx.conf.example
 echo '}'
} > "$tmp/nginx.conf"
nginx -t -c "$tmp/nginx.conf"
nginx -c "$tmp/nginx.conf"
sleep 1
export CURL_CA_BUNDLE="$tmp/fullchain.pem"
sh deploy/check.sh https://localhost:19443 https://localhost:19444
admin=https://localhost:19443
key=$(cat "$LICENSE_DATA/admin.key")
session=$(printf '{"op":"login","token":"%s"}' "$key" |
  curl -fsS "$admin/admin" -H "Origin: $admin" -H 'Content-Type: application/json' --data-binary @- |
  sed -n 's/.*"session":"\([^"]*\)".*/\1/p')
test -n "$session"
printf 'Authorization: Bearer %s\n' "$session" > "$tmp/auth"
request() {
  printf '{"op":"%s","token":"%s","password":"test-proxy-backup"}\n' "$1" "$key"
  if [ "$1" = preview ]; then cat "$tmp/file"; fi
}
upload() {
  curl -fsS "$admin/admin/backup" -H "Origin: $admin" -H "@$tmp/auth" \
    -H 'Content-Type: application/octet-stream' --data-binary @-
}
request export | upload > "$tmp/file"
request preview | upload > "$tmp/preview"
grep -q '"preview"' "$tmp/preview"
echo "PASS HTTPS login, encrypted export and preview"
