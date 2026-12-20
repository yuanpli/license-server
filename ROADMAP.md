# License Server roadmap

English · [简体中文](ROADMAP.zh-CN.md) · [User guide](README.md) · [Storage decision](docs/storage.md)

Review baseline `0111886` supports multiple apps, single-device licenses, offline leases, device history, a bilingual console and encrypted migrations. The milestones below are proposals. Estimates assume one full-time developer and are not delivery commitments.

**Validate bundles with our own apps before investing in hosted licensing.** Community remains a standalone MIT-licensed server. A bundle grants a buyer access to multiple apps. Cloud charges a developer for hosting. Model these two purchases separately.

## P0 · v0.2 Reliability and delivery (initial estimate 1–2 weeks)

Start with issuance, restore safety and deployment checks. Split identity and disaster recovery into follow-up releases if needed, keeping the same acceptance criteria.

See the [v0.2.0 operations guide](docs/operations.md). Checked items indicate implemented functionality. Verify deployment and configure remote storage separately in each target environment.

- [x] **Retry-safe issuance.** Enforce a unique order line per operator. Record the idempotency key, request fingerprint, license references and delivery state. Return the same business outcome on retries and reject conflicting input. Use controlled reissue if a one-time code is lost. Avoid long-term plaintext storage.
- [x] **Reversible restores.** Preview snapshot time, version and changes to app and license counts. Block new writes, drain pending requests and snapshot current data before switching. Audit results, support rollback and retire stale copies. Schedule encrypted off-site backups and rehearse recovery including signing keys.
- [x] **Accountability.** Support credential rotation, session revocation and audit logs for sensitive actions. Phase in individual admin accounts and MFA. Exclude secrets, full codes, backup bodies and session tokens from logs.
- [x] **Bounded queries.** Filter and paginate licenses on the server using cursors. Aggregate dashboard counts separately. Measure verification latency, lock waits and database time before separating blocking operations and shared locks. Keep SQLite per the [storage decision](docs/storage.md).
- [ ] **Verifiable releases.** Add an admin proxy template, useful handling of non-JSON errors, health checks, build identifiers and CI. Publish multi-architecture Linux builds. Test sign-in, assets, verification and backup routes through a real proxy.

**Acceptance** — Concurrent retries create one entitlement. Restores lose no acknowledged writes made during the operation. Existing clients refresh after isolated recovery and rollback works. Proxy errors 404, 413 and 502 produce actionable feedback. Record baselines at 10,000 and 100,000 licenses.

## P1 · v0.3 Bundle sales (initial estimate 2–3 weeks)

- [ ] Separate apps, plan versions, customers, order lines, entitlements and device bindings. Preserve anonymous single-product licenses and v1 clients.
- [ ] Start with two apps purchased in one order. Sign credentials independently for each app. Freeze membership at the purchased plan version. Allocate device slots per app first, keeping device digests app-specific.
- [ ] Specify upgrades, overlapping purchases, renewals, refunds and offline revocation timing. Then add feature tiers, monthly and annual terms, multiple devices, batch actions and CSV.

**Acceptance** — One order grants both included apps and excludes other apps. Duplicate delivery grants no extra slots. A refund removes only the affected order’s entitlements. Independently purchased rights remain valid. Verify old clients and offline expiry.

## P1 · v0.4 Developer onboarding (initial estimate 2–3 weeks)

- [ ] Ship one SDK used by a real client, a NAS example and a runnable guide. Prioritize Rust, TypeScript, Swift and Python using pilot feedback.
- [ ] Issue revocable, app-scoped API keys. Integrate one payment provider with callback verification, deduplication, out-of-order handling, retries and reconciliation.
- [ ] Provide Docker deployment, protocol compatibility tests and troubleshooting guidance.

**Acceptance** — An external developer can activate and refresh within 30 minutes using the guide. Repeated test payment events cannot issue extra codes or extend a term twice.

## P2 · Invite-only Cloud pilot (initial estimate 4–8 weeks after validation)

Start interviews during v0.2. Record evidence for each proposed threshold before funding a hosted platform.

| Measure | Proposed threshold |
| --- | --- |
| Adoption | 3 first-party apps live and 5 external developers integrated |
| Willingness to pay | 15 interviews and at least 3 developers willing to pilot at a stated price |
| Operations | 30 stable days and 2 independent recovery drills |
| Onboarding | First integration within 30 minutes |

- [ ] Share the licensing core. Start Cloud as a modular monolith with organizations, roles, quotas, billing, managed keys and monitoring. Require tenant isolation and single-tenant recovery tests before inviting customers.
- [ ] Compare shared PostgreSQL with one Turso Cloud database per organization under identical workloads and failure drills. Pick one production approach. Support migration both ways with Community, a billing grace period and a documented exit path.
- [ ] Test pricing by app count and active paid licenses. Free, CNY 29, 99 and 299 per month are interview hypotheses. Define the activity window, trial allowance and overages first. Review conversion, retention, hosting and support costs before expanding.

**Acceptance** — One tenant can onboard, pay, recover, export and leave without affecting others. If validation falls short, continue Community and bundles and defer public SaaS.

## P3 · Expand on paid demand

Consider self-service transfers, custom domains, reseller tools, team seats, floating licenses, release distribution and enterprise deployments. Prioritize repeated requests from paying customers. Update milestone status, test evidence and investment decisions after each release.
