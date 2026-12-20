# License Server 0.2.2

English · [简体中文](README.zh-CN.md)

## Introduction

License Server is a self-hosted service for software teams. Manage trials, issue licenses and track device activations across multiple apps from one English or Chinese console.

## Highlights

- Run one Rust binary with an embedded console and SQLite. No separate database service is required.
- Set trial periods, offline validity and refresh intervals per app. Clients can verify signed licenses offline.
- Retry an order without issuing duplicate licenses. Preview an encrypted backup before restoring it.
- Give each teammate a separate login, optional MFA and access to selected apps.

## Feature matrix

| Capability | Owner | Admin | Operator | Viewer |
| --- | :---: | :---: | :---: | :---: |
| View apps, licenses, devices and activity | ✓ | ✓ | ✓ | ✓ |
| Manage personal MFA | ✓ | ✓ | ✓ | ✓ |
| Issue, extend, disable, reissue and unbind licenses | ✓ | ✓ | ✓ | — |
| Configure apps and device data collection | ✓ | ✓ | — | — |
| Create apps | ✓ | All-app access only | — | — |
| Manage users and review account changes | ✓ | — | — | — |
| Export and restore full backups | ✓ | — | — | — |

The built-in `admin` account is the sole Owner. All other roles work within their assigned apps.

## Installation and usage

From the repository root on Linux or macOS with Rust and a C compiler installed, run the following commands. Run `init` only for a new instance.

```sh
cargo build --release --locked
./target/release/license-server init
./target/release/license-server
```

1. Open [the console](http://127.0.0.1:9081) and sign in as `admin` with the key in `data/admin.key`. Keep it out of URLs and logs. Enable MFA under **Account security**.
2. In **Apps**, create an app and copy its public key into your client. Follow the [client guide](docs/client.md) to call `POST /v1/apps/{app_id}/verify` on port 9080.
3. In **Licenses**, generate codes with a unique order line ID. Save the codes immediately. They appear only once.
4. In **Users**, create accounts, select roles and assign apps. Share each sign-in key privately.

Both ports default to loopback. Set `LICENSE_DATA`, `ADMIN_ADDR` and `API_ADDR` to override the data directory and listeners. See [deployment, upgrades and backups](docs/operations.md) before going live.
