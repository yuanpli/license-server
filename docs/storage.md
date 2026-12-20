# Storage decision for Community and Cloud

English · [简体中文](storage.zh-CN.md) · [Roadmap](../ROADMAP.md)

**Decision** — Keep SQLite WAL and `rusqlite` for Community through v0.2–v0.4. Maintain one production driver. If Cloud passes validation, benchmark one Turso Cloud database per developer organization against shared PostgreSQL. Neither candidate has been tested under equivalent workloads yet.

## v0.2.0 measurements

Admin reads use independent WAL read transactions, cursor pagination and separate aggregates. Build release and run `python3 tests/baseline.py`. Local loopback HTTP medians over 15 requests after one warm-up, one app with unbound licenses, were 0.667 / 0.448 / 0.413 ms for overview / first / middle page at 10k rows and 2.559 / 0.459 / 0.446 ms at 100k. These timings include HTTP and are not directly comparable with the older SQL measurements below.

## Constraints at baseline 0111886

- [Request handlers](../src/main.rs) hold the same mutex during admin and verification operations. A concurrent writer engine alone cannot parallelize these transactions. [SQLite WAL](https://sqlite.org/wal.html) allows concurrent readers and a writer, with only one writer at a time. Separate read paths and narrow lock scope first.
- [The license list](../src/admin.rs) fetches all licenses before the [console](../web/app.js) paginates in groups of 12. Add server-side cursors, detail lookups and separate aggregates. Fetch a device’s linked license by ID so links continue to work across pages.
- [Verification](../src/verify.rs) writes replay records. [Device reporting](../src/devices.rs) also updates counters, versions and diagnostics. Even a refresh can issue multiple writes. Measure round trips, rows written and retries for remote transactions.
- [Recovery](../src/backup.rs) coordinates database rows and filesystem signing keys using a local directory and `CURRENT`. Database point-in-time recovery alone does not restore those keys. Preserve encrypted exports and check that existing clients still trust the restored public keys.

### Local query baseline

Using the schema at `0111886`, Python sqlite3 (SQLite 3.54.1), a temporary file, one app, unbound codes and no device rows, compare the license SELECT from the admin list with the same query plus `LIMIT 12`. Warm up once and take the median of seven executions including `fetchall()`.

| Licenses | All rows | First 12 rows |
| ---: | ---: | ---: |
| 10,000 | 7.073 ms | 0.009 ms |
| 100,000 | 70.566 ms | 0.009 ms |

This measures the effect of fetching fewer rows. It excludes Rust serialization, filters, matching devices, concurrency, networking and production hardware. It cannot establish production throughput or compare engines.

## Three Turso options

| Option | When to consider it | Assessment |
| --- | --- | --- |
| [Local Turso Database](https://docs.turso.tech/connect/rust) | Local write contention dominates | [Concurrent writes](https://docs.turso.tech/tursodb/concurrent-writes) require MVCC and conflict retries. Establish that database writer contention is limiting performance before changing drivers. |
| [Managed Turso Cloud](https://docs.turso.tech/introduction) | Independent tenant migration and restore matter more than cross-tenant queries | Pilot one database per organization, keeping bundled apps together. Test tenant routing, fleet migrations, aggregation, credential isolation and outages. |
| [Turso Sync](https://docs.turso.tech/sync/conflict-resolution) | Offline writes can safely merge later | Keep it out of licensing decisions. Last-push-wins conflict resolution cannot enforce exclusive slot allocation. Keep activation, revocation, refunds and order deduplication under one transactional authority. Retain signed, time-limited offline leases. |

Prefer evaluating shared PostgreSQL first for consolidated billing, reconciliation and relational reporting. Shared tables require enforced organization scope, isolation tests and per-tenant recovery. Dedicated databases still require authorization independent of database names.

## Revisit criteria and acceptance tests

Consider a local engine change only after pagination and lock separation if verification misses its latency target under expected load because of database write contention. Start a Cloud comparison when paying customers request independent recovery, hosting or portability. Row count alone is not a migration trigger.

1. Run the same synthetic or anonymized datasets at 10,000, 100,000 and 1 million licenses with representative device history. Mix refreshes, competing activations, revocations, issuance retries and admin queries at projected peak and twice peak. Define latency and recovery targets first. Record p50/p95/p99, errors, lock waits, conflicts and resource use.
2. Verify [compatibility](https://docs.turso.tech/sql-reference/compatibility) on the chosen driver and engine version. Cover partial unique indexes, foreign keys, JSON functions, UPSERT, RETURNING, rollback and integrity checks. Concurrent activation must bind only one device per single-device license. Repeated orders must grant no extra rights.
3. Test latency and outages from the intended deployment region. Verify cross-tenant denial, isolated restore, existing client trust and export back to Community. Simulate a timeout after commit and reconcile the retry.
4. Use [current pricing](https://turso.tech/pricing) and actual usage counters for row reads, writes, storage, sync and [recovery windows](https://docs.turso.tech/features/point-in-time-recovery). Include key management, off-site backups and operational costs. A request can incur several billable writes.
5. Require all correctness checks and a measurable latency, recovery or unit-cost benefit. Start with one first-party organization. Pause writes and reconcile rows and public keys before cutover. Preserve the original database and rehearse rollback including writes made after cutover before expanding.
