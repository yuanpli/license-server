# License Server 0.2.1

English · [简体中文](README.zh-CN.md) · [Roadmap](ROADMAP.md) · [Storage decision](docs/storage.md) · [v0.2 operations](docs/operations.md)

License Server manages licenses for multiple apps on Linux and macOS. A single Rust binary embeds the English and Simplified Chinese web console. SQLite stores licenses and audit records. A single operator can run one instance with multiple admin and viewer accounts and optional two-factor authentication. It does not process payments.

**Upgrade notice** — Client verification stays on v1. Admin integrations need an order ID or idempotency key for generation, the licenses operation for pagination and a preview before import. Read the [upgrade and rollback guide](docs/operations.md) before switching. Scheduled and remote backups are opt-in.

Open Account security after sign-in to manage two-factor authentication. Only enrolled accounts see a code prompt after key verification.

## Features

- Configure signing keys, trial periods and offline leases per app.
- Issue codes in batches, activate, extend or disable licenses, and transfer licenses between devices.
- Filter devices by platform and version, and choose which diagnostics to store for each app.

**Before deployment** generate fresh keys for each instance. Keep data directories, license codes, backups and screenshots with real device information private.

## Run locally

Run these commands from the repository root. Run `init` only on first setup. It will not overwrite existing keys.

```sh
cargo build --locked --release
./target/release/license-server init
./target/release/license-server
```

Open http://127.0.0.1:9081 and sign in with the random key from `data/admin.key`. The console defaults to Simplified Chinese for Chinese browser locales and English otherwise. Select **English** or **简体中文** on the sign-in screen or in the console to switch. The browser remembers your choice. Switching languages keeps you signed in on the current page with your filters and search text intact.

Keep the key out of chats, screenshots and URLs. The browser stores the session token in the current tab for up to eight hours. Signing out or restarting the service invalidates it. Run `license-server account rotate admin` as the service user to rotate the default key. Leave app signing keys in place.

| Variable | Default | Purpose |
| --- | --- | --- |
| LICENSE_DATA | data | Data directory with mode 0700 |
| ADMIN_ADDR | 127.0.0.1:9081 | Private console and admin API. Keep off the public internet. |
| API_ADDR | 127.0.0.1:9080 | Verification only. Use an HTTPS reverse proxy in production. |

## Use the console

1. In **Apps**, create an app. For example, use `demo-nas`, a seven-day trial, seven offline days and a 24-hour refresh interval. The app ID is permanent. Copy the Ed25519 verification key from **Settings** and embed it in the client through a trusted build process. Use separate instances and keys for testing and production.
2. In **Licenses**, generate 1–100 codes. Set validity to 0 for perpetual licenses. Copy or download the codes before closing the dialog and protect the file. If you lose a code, reissue it to invalidate the old one immediately. Reissuing alone keeps the device binding.
3. Search by ID, code ending, note or device suffix. Open **Details** to disable, enable, extend or annotate a license. For transfers, verify the user before choosing **Unbind and reissue**. The first activation and expiration dates stay unchanged. The old device may continue offline until its lease ends.
4. Each device gets one trial per app. First activation adds any remaining trial time for the same device key. Converted trials cannot be claimed again. Disabling new trials or activations leaves existing bindings valid. Extensions start from now for expired licenses and add days to the term for unused codes.
5. **Activity** shows the last 500 successful changes. Refresh to get the latest state. **Devices** uses server-side pagination and supports filters by app, platform, last result and keyword. Open **Details** for device information and the linked license. The license list uses server-side cursor pagination.

## Integrate a client

Send JSON to `POST /v1/apps/{app_id}/verify` with `Content-Type: application/json`. See the [runnable signing example](tests/smoke.cjs). Use Unix seconds for timestamps, unpadded Base64URL for binary values and a fresh random 16-byte nonce for each request.

1. Build the JSON below. Generate an Ed25519 key pair on the device and keep the private key there. Use an app-specific 32-byte digest for `device` and the raw 32-byte public key for `public_key`.
2. Encode the UTF-8 JSON bytes as `payload`. Sign the exact string `v1/{app_id}/request/{payload}`. Send a JSON object containing `payload` and the encoded `signature`.
3. Verify the response signature over `v1/{app_id}/response/{payload}` with the embedded app public key. Use the received payload without reserializing. Check `version=1`, `app`, `op`, `nonce`, `device`, `public_key`, `time`, `id` and `rev`. Reject stale responses and state rollbacks. Requests allow 300 seconds of clock skew. Nonces cannot be reused within an app.
4. Save a new credential only when `status` is `OK`. Read `kind`, `id`, `rev`, `expires`, `lease_until` and `refresh_hours`. A null `expires` means a perpetual license. The offline lease still applies. Refresh with the returned ID so the client can discard the full code.

```json
{
  "op": "trial",
  "device": "<device digest>",
  "public_key": "<device public key>",
  "time": 1797472800,
  "nonce": "<nonce>",
  "first_open": 1797472700
}
```

| op | Additional fields | Purpose |
| --- | --- | --- |
| trial | Optional first_open | Start or retrieve a trial without resetting its clock |
| activate | code | Bind a code or reactivate on the same device |
| refresh | Integer id | Verify a trial or license |

Use the signed response for licensing decisions. Check the current binding before acting on `EXPIRED`, `REVOKED`, `UNBOUND` or `DEVICE_MISMATCH`. A failed request with `DEVICE_LIMIT`, `ALREADY_ACTIVE`, `INVALID_LICENSE`, `TRIAL_DISABLED` or `ACTIVATION_DISABLED` must leave an existing valid license intact. Network failures, invalid signatures and HTTP errors such as 400, 429 or 500 do not prove revocation.

Each app implements its own initial offline experience, device digest and feature limits. A self-registered key proves possession of the private key only. It cannot establish hardware identity.

## Deploy on Linux

Run `cargo build --locked --release` on a Linux system matching the target. Install the binary at `/opt/license-server/license-server`. Review the [systemd unit](deploy/license-server.service) and [Nginx configuration](deploy/nginx.conf.example). Adapt this example for a fresh host.

```sh
sudo useradd --system --home-dir /var/lib/license-server --shell /usr/sbin/nologin license-server
sudo install -d -m 0700 -o license-server -g license-server /var/lib/license-server
sudo install -D -m 0755 target/release/license-server /opt/license-server/license-server
sudo -u license-server env LICENSE_DATA=/var/lib/license-server /opt/license-server/license-server init
sudo install -m 0644 deploy/license-server.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now license-server
```

Use an SSH tunnel such as `ssh -N -L 19081:127.0.0.1:9081 user@host` and open http://127.0.0.1:19081. Proxy only the verification route on port 9080. Block public access to ports 9080 and 9081 and disable request body logging. The server limits verification to 600 requests per minute per direct peer. Clients behind one proxy share that limit, so apply per-client limits at the proxy too. Test trial abuse controls, disk alerts, certificate renewal and capacity before opening access.

## Full backups and migration

1. Connect locally or through an SSH tunnel. Open **Backups → Export backup**, re-enter the local admin key and confirm a separate strong password of at least 12 characters. Download the `.lsbak` file. Store the password separately. Lost passwords cannot be recovered. Online exports use a consistent SQLite snapshot.
2. For migration, pause writes and verification traffic before the final export. Run the same backup-capable build on the destination. Run `init` for a new instance or export the current data on an existing one. Import replaces everything in the active database. Later changes are lost and an older snapshot can reinstate revoked licenses.
3. Choose **Import backup**, select a trusted file, enter the **destination admin key** and **original backup password**, select **Preview restore**, review the counts, check the confirmation box and select **Replace all data**. The server checks the staged database, references and signing keys before switching. Failed validation leaves the current data active. Success invalidates all admin sessions. Sign in again, compare public keys, device bindings and expiration dates, and refresh a license from an existing client before routing traffic to the destination.

The encrypted file includes all apps and private signing keys, licenses, full audit and replay records, devices, policies, version history and error summaries. It excludes `admin.key`, sessions and deployment configuration. Backups use PBKDF2-HMAC-SHA256 and AES-256-GCM. The encrypted file limit is 64 MiB. Allow enough memory and disk space. Keep the admin-only endpoint private and never log request bodies.

Each import creates a new `restore-*` directory under `LICENSE_DATA`. The `CURRENT` file points to the active directory. Previous copies stay on disk, including the original database in the root. To roll back, import the file you exported before replacing the data. For manual backups, stop the service and preserve the entire directory including `CURRENT`, databases, WAL files and keys. Encrypt the copy and preserve permissions. Earlier binaries ignore `CURRENT`. Retire inactive copies after verification. Keep the active directory and root `admin.key` intact. Never test against production data.

## Tests

```sh
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
python3 tests/operations.py
node tests/smoke.cjs
UI=1 node tests/smoke.cjs
```

The basic smoke test uses Node.js 22+ built-ins. UI tests also require Google Chrome and a locally resolvable `playwright` module. Tests use temporary data and random loopback ports, remove test keys on exit and save a console screenshot to `target/console.png`.

## Device data and compatibility in v0.1.1

Back up the database and keys, stop the old instance and launch the new binary with the same data directory. Startup adds tables for devices, collection policies, version history and error summaries. It backfills devices and registration dates per app from existing bindings. Previous verification times remain unknown. Unused codes create no devices. Sign in again using the same admin key.

The protocol remains v1. After upgrading the server, clients may add `metadata` **inside the signed payload** before encoding and signing. Older clients can omit it without overwriting stored snapshots. This example uses simulated data.

```json
{
  "metadata": {
    "metadata_version": 1,
    "consent": true,
    "platform": "nas",
    "app_version": "0.23.0",
    "build_number": "0008",
    "release_channel": "beta",
    "install_channel": "official",
    "sdk_version": "1.0",
    "device_info": {
      "manufacturer": "Synology",
      "model": "DS923+",
      "os_name": "DSM",
      "os_version": "7.2.2",
      "os_build": "72806",
      "architecture": "x86_64",
      "memory_bucket": "8-16GB"
    },
    "environment": {"timezone":"Asia/Shanghai","locale":"zh-CN","app_language":"zh-CN"},
    "platform_info": {"deployment":"SPK","cpu_cores":2,"proxy_enabled":true}
  }
}
```

| platform | Common platform_info fields |
| --- | --- |
| nas | deployment, cpu_model, cpu_cores, virtualized, proxy_enabled |
| desktop | runtime, runtime_version, cpu_model, cpu_cores |
| mobile | distribution |
| mini_program | host (host app name), host_version, base_library |
| extension, web | browser, browser_version, manifest_version |
| other | General device information alone is sufficient |

- Ask users which fields they allow before sending data. Device details are self-reported and do not determine license validity. Version and basic environment collection default to on. Hardware, language and network collection default to off. Configure them in **Apps → Settings → Device data collection**. Saving a disabled category deletes its stored data, including applicable version or error history. Clients must independently control what they send.
- A successful check with v1 metadata and `consent: true` replaces the optional snapshot. Strings may contain up to 96 UTF-8 bytes. Send versions and builds as strings, `cpu_cores` as an integer from 1 to 4096, and `virtualized` and `proxy_enabled` as booleans. Invalid fields are ignored. Never send raw device IDs, IPs, accounts, addresses or keys in metadata. A bound client can send `{"metadata":{"consent":false}}` inside a signed request to delete its optional snapshot and version history.
- Apps track identical digests independently. The console shows the last eight characters and links licenses by internal ID. It retains the latest 30 version and build changes. Unbound requests, bad signatures, replays and mismatched keys do not count toward another device. Unbinding removes the link but preserves the original device history. It does not transfer data to the replacement device.
- The server records request times, successful checks and counts. Diagnostics group failures by UTC day and error code for 30 days. Subsequent valid device requests clear older summaries. Disabling diagnostics clears failure details and status. Network and signature failures do not appear in device history. Checks do not measure active usage. The server provides no IP geolocation or usage analytics.
- For `POST /admin`, the `devices` operation accepts `app`, `platform`, `query`, `status` (`ok`, `error`, `unknown`) and zero-based `page` with 12 rows per page. The `device` operation requires `app` and the internal device `id`. See [integration tests](tests/smoke.cjs).

## License

[MIT License](LICENSE) © 2026 yuanpli. This license covers the server and console in this repository. Independent apps using the service retain their own licenses.
