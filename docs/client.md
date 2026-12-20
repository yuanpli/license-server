# Client integration

[简体中文](client.zh-CN.md) · [Usage](../README.md)

Send JSON to `POST /v1/apps/{app_id}/verify` with `Content-Type: application/json`. See the [runnable signing example](../tests/smoke.cjs). Use Unix seconds for timestamps, unpadded Base64URL for binary values and a fresh random 16-byte nonce for each request.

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

## Optional device metadata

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
- For `POST /admin`, the `devices` operation accepts `app`, `platform`, `query`, `status` (`ok`, `error`, `unknown`) and zero-based `page` with 12 rows per page. The `device` operation requires `app` and the internal device `id`. See [integration tests](../tests/smoke.cjs).
