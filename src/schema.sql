PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS apps(
 app TEXT PRIMARY KEY, name TEXT NOT NULL, days INTEGER NOT NULL, offline INTEGER NOT NULL,
 refresh INTEGER NOT NULL, issue INTEGER NOT NULL, trial INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS licenses(
 id INTEGER PRIMARY KEY, app TEXT NOT NULL REFERENCES apps, kind TEXT NOT NULL,
 digest TEXT, suffix TEXT, days INTEGER NOT NULL, note TEXT NOT NULL,
 created INTEGER NOT NULL, bound INTEGER, expires INTEGER, device TEXT, pub TEXT,
 disabled INTEGER DEFAULT 0, converted INTEGER DEFAULT 0, rev INTEGER DEFAULT 1,
 UNIQUE(app,digest));
CREATE UNIQUE INDEX IF NOT EXISTS trial_once ON licenses(app,device) WHERE kind='trial';
CREATE UNIQUE INDEX IF NOT EXISTS one_code ON licenses(app,device) WHERE kind='code' AND device IS NOT NULL;
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, app TEXT REFERENCES apps, license INTEGER, action TEXT NOT NULL, at INTEGER NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS nonces(app TEXT, nonce TEXT, until INTEGER, PRIMARY KEY(app,nonce));
CREATE INDEX IF NOT EXISTS nonce_time ON nonces(until);

BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS device_policy(
 app TEXT PRIMARY KEY REFERENCES apps, versions INTEGER NOT NULL, basic INTEGER NOT NULL,
 environment INTEGER NOT NULL, hardware INTEGER NOT NULL, diagnostics INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS devices(
 id INTEGER PRIMARY KEY, app TEXT NOT NULL REFERENCES apps, device TEXT NOT NULL,
 first_seen INTEGER NOT NULL, last_seen INTEGER, verified INTEGER,
 checks INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
 consecutive INTEGER NOT NULL DEFAULT 0, last_status TEXT,
 info TEXT NOT NULL DEFAULT '{}', UNIQUE(app,device));
CREATE INDEX IF NOT EXISTS device_seen ON devices(app,last_seen);
CREATE TABLE IF NOT EXISTS device_versions(
 id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES devices ON DELETE CASCADE,
 version TEXT NOT NULL, build TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS version_owner ON device_versions(owner,id);
CREATE TABLE IF NOT EXISTS verification_errors(
 owner INTEGER NOT NULL REFERENCES devices ON DELETE CASCADE,
 day INTEGER NOT NULL, code TEXT NOT NULL, at INTEGER NOT NULL, count INTEGER NOT NULL,
 PRIMARY KEY(owner,day,code));
CREATE INDEX IF NOT EXISTS error_at ON verification_errors(at);
-- Legacy bindings establish a registration date, not a fabricated verification.
INSERT OR IGNORE INTO devices(app,device,first_seen)
 SELECT app,device,min(CASE WHEN kind='trial' THEN created ELSE bound END)
 FROM licenses WHERE device IS NOT NULL GROUP BY app,device;
COMMIT;

CREATE TABLE IF NOT EXISTS issuance(
 order_line TEXT PRIMARY KEY NOT NULL,
 request_key TEXT NOT NULL UNIQUE,
 fingerprint TEXT NOT NULL,
 license_ids TEXT NOT NULL,
 created INTEGER NOT NULL,
 delivery TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS licenses_app_id ON licenses(app,id);
