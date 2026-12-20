# v0.2.2 upgrade and operations

[简体中文](operations.zh-CN.md) · [README](../README.md)

## Upgrade

1. Export a backup. Stop the old service and securely copy its entire data directory and binary, preserving permissions. After a restore, `CURRENT` points to the active directory.
2. Run one new instance with the original `LICENSE_DATA`. Do not run init again. Startup adds an issuance table and an independent `security.db`. Sign in as `admin` using the existing admin.key. Verification stays on v1. Update admin integrations before switching.
3. Prefer an SSH tunnel. For a private management proxy, adapt the [Nginx template](../deploy/nginx-admin.conf.example) including the exact origin, hostname, certificates and backup route. Restrict management network access. Test with `nginx -t` before reloading. Run `sh deploy/check.sh https://admin.example.com https://license.example.com` without trailing slashes. Omit both arguments for default loopback listeners. Checks use no credentials or business writes.
4. Check the admin-only `GET /healthz` build and version and refresh an existing client. A downgrade requires the complete pre-upgrade copy and reconciliation of later writes. Older binaries lack the new permissions, deduplication and backup format.

## Identity and audit

Open Account security after sign-in to manage two-factor authentication. Only enrolled accounts see a code prompt after key verification.

All users can manage their own settings. Select Enable two-factor authentication and re-enter your account key. Scan the locally generated QR code or enter the setup key into an authenticator. Keep both private. Confirm with a six-digit code within five minutes. Sign-in stays unchanged until confirmation. Disabling requires the key and an unused code. Changes keep this session and revoke the others.

For enrolled accounts, a valid key without a code returns HTTP 401 with `MFA_REQUIRED`. Submit the original credentials again with `otp`. Wait for a fresh code after using one.

### User management

On upgrade to v0.2.2, the built-in `admin` becomes the sole Owner with its existing key and MFA settings. Other accounts keep their roles and access to all apps. Only the Owner can manage full backups. Older versions cannot enforce these permissions. Restore the full pre-upgrade data directory before downgrading.

Open **Users** and enter a permanent username, optional display name, role and app scope. All apps includes future apps. Scoped Admins can configure only assigned apps. See the [feature matrix](../README.md#feature-matrix). Changes require the Owner key and sign out the affected user. **More actions** lets you disable or enable accounts, revoke sessions, reset keys or MFA and delete accounts. Verify identity before resetting MFA. Keys appear once on creation or rotation. Deleting an account preserves business data and audit history.

Access follows app IDs. Restores preserve local accounts and permissions. Before importing another instance, disable other accounts and review app IDs and permissions before re-enabling them. User management history shows the latest 100 account management events.

### Host commands

Run these as the service user with the same data directory. Names use 2–48 lowercase letters, digits or hyphens. Accounts created by CLI default to Viewer and have access to all apps. Use the console for scoped accounts.

```sh
export LICENSE_DATA=/var/lib/license-server
bin=/opt/license-server/license-server
"$bin" account add analyst viewer
"$bin" account add manager admin
"$bin" account role manager viewer
"$bin" account rotate manager
"$bin" account rotate admin
"$bin" account revoke manager
"$bin" account mfa manager
"$bin" account reset-mfa manager
"$bin" account remove analyst
"$bin" account audit
```

Named accounts receive a random key once on creation or rotation. Rotating admin atomically replaces admin.key. Rotation, role changes, revocation and MFA changes invalidate the affected sessions and preserve app keys. Keep terminal output out of logs and tickets.

Enter the Base32 secret shown by the MFA command into an authenticator (SHA1, six digits, 30 seconds). Confirm with a current code. Wait for the next code before login because codes are single-use. Keep clocks synchronized. The host administrator can reset and re-enroll a lost authenticator. The default admin also supports MFA.

The audit command prints the latest 200 local security events including sign-ins, permission changes, issuance, exports, restores and drills. CLI actions use actor local. Protect security.db as it contains MFA seeds. It stays on the host across imports. Back up the full host directory separately with encryption. Monitor stderr for audit write failures.

## Admin API changes

Login accepts username (defaults to admin), token and optional otp. Other calls use a bearer session. The console proposes an editable order line ID. Integrations should provide stable identifiers.

```json
{"op":"generate","app":"demo-nas","order_id":"shop-42-line-1","idempotency_key":"checkout-42-1","count":2,"days":30,"note":"beta"}
```

Supply at least one identifier. An omitted identifier defaults to the other. Each field is unique per instance and accepts up to 128 UTF-8 bytes. Retry with identical identifiers, app, count, term and note. The first response contains ids and one-time codes. A replay returns the same ids, an empty codes array and `replayed: true`. Conflicts return ORDER_CONFLICT. Issued means codes were created. It does not confirm delivery. If plaintext was lost, verify the IDs before reissuing and invalidating old codes. Reconcile orders after the snapshot date before resuming fulfillment.

The list operation returns apps, metrics, username, role, version and the latest 500 events. Fetch licenses separately using `{"op":"licenses","cursor":0}`. Pages contain up to 12 items. When more is true, use the last id as the next cursor. Filter by app, query or status, or request one id. Stable status keys are 已转换, 已停用, 已到期, 未绑定, 试用中 and 已激活 in order of converted, disabled, expired, unbound, trial and active. Handle HTTP 401, 403, 409, 429, 503 and non-JSON gateway responses.

## Recovery and scheduling

Pause external writes and verification traffic. Preview the file version, time and changes to app, license and device counts. Prior .lsbak files remain readable. A write after preview invalidates confirmation with HTTP 409. Preview again. The service drains pending writes and returns 503 during the final snapshot and switch. Clients should retry. A failed pre-restore snapshot prevents replacement.

To roll back, import the appropriate `before-restore-*.lsbak` from the data root with the password in `recovery.key` and the current admin key. Secure a separate copy of the recovery key. Retired database directories remain until manually removed. Check CURRENT first. Plan a stopped-service file backup before reaching the 64 MiB limit. New archives include order records and exclude host accounts, security logs, sessions and deployment settings.

Scheduling is opt-in. Create a random password of at least 12 characters in `/etc/license-server/backup.key`, mode 0600 and owned by the service user. Store another copy off-site. Install [backup.sh](../deploy/backup.sh) at `/opt/license-server/backup.sh` with mode 0755 and the [service](../deploy/license-backup.service) and [timer](../deploy/license-backup.timer) in `/etc/systemd/system/`. Test as the service user.

```sh
export LICENSE_BACKUP_PASSWORD_FILE=/etc/license-server/backup.key
"$bin" backup /var/lib/license-server/manual.lsbak
"$bin" drill /var/lib/license-server/manual.lsbak
```

For remote storage, install rclone. Set `LICENSE_BACKUP_REMOTE=remote:bucket/license` and `RCLONE_CONFIG=/etc/license-server/rclone.conf` in `/etc/license-server/backup.env`. Grant the service user only the necessary permissions. Without a remote, archives stay local. Run as host administrator:

```sh
systemctl daemon-reload
systemctl start license-backup.service
journalctl -u license-backup.service -n 30
systemctl enable --now license-backup.timer
```

The daily job starts within ten minutes of 03:00 UTC. It restores into a temporary directory, optionally uploads, downloads, compares and drills again. Only after success does it retire local scheduled files and safety snapshots older than roughly 30 days. Configure remote retention separately. Monitor failures and periodically rehearse full recovery and client refresh on another host.
