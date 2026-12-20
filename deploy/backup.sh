#!/bin/sh
set -eu
umask 077
bin=${LICENSE_BIN:-/opt/license-server/license-server}
dest=${LICENSE_BACKUP_DIR:-/var/lib/license-backups}
: "${LICENSE_DATA:?Set LICENSE_DATA}"
: "${LICENSE_BACKUP_PASSWORD_FILE:?Set LICENSE_BACKUP_PASSWORD_FILE}"
mkdir -p "$dest"
name="license-$(date -u +%Y%m%dT%H%M%SZ).lsbak"
tmp=$(mktemp -d "$dest/.work-XXXXXXXX")
trap 'rm -f "$tmp/pending" "$tmp/download"; rmdir "$tmp"' EXIT
"$bin" backup "$tmp/pending"
"$bin" drill "$tmp/pending"
ln "$tmp/pending" "$dest/$name"
if [ -n "${LICENSE_BACKUP_REMOTE:-}" ]; then
  remote="${LICENSE_BACKUP_REMOTE%/}/$name"
  rclone copyto --immutable "$dest/$name" "$remote"
  rclone copyto "$remote" "$tmp/download"
  cmp "$dest/$name" "$tmp/download"
  "$bin" drill "$tmp/download"
fi
# Only retire our own dated archives after all configured checks succeed.
find "$dest" -maxdepth 1 -type f -name 'license-????????T??????Z.lsbak' -mtime +30 -delete
"$bin" prune 30
