use super::*;
use axum::body::{to_bytes, Body};
use ring::{aead, pbkdf2};
use rusqlite::{params_from_iter, types::ValueRef};
use std::{collections::BTreeMap, num::NonZeroU32, os::unix::fs::DirBuilderExt, path::Path};
use tokio::sync::Semaphore;

// V1 stores logical rows, never SQL or filesystem paths from the upload.
const TABLES: &[&str] = &[
    "apps",
    "licenses",
    "audit",
    "nonces",
    "device_policy",
    "devices",
    "device_versions",
    "verification_errors",
    "issuance",
];
const MAGIC: &[u8] = b"LSBACKUP1";
const LIMIT: usize = 64 * 1024 * 1024;
static BUSY: Semaphore = Semaphore::const_new(1);

pub fn active_dir(root: &Path) -> Result<PathBuf> {
    let name = match fs::read_to_string(root.join("CURRENT")) {
        Ok(name) => name,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(root.into()),
        Err(e) => return Err(e.into()),
    };
    ensure!(
        name.starts_with("restore-")
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c)),
        "invalid CURRENT"
    );
    let dir = root.join(name);
    ensure!(
        dir.join("license.db").is_file(),
        "missing restored database"
    );
    Ok(dir)
}

fn key(password: &str, salt: &[u8]) -> Result<aead::LessSafeKey> {
    let mut bytes = [0; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        NonZeroU32::new(600_000).unwrap(),
        salt,
        password.as_bytes(),
        &mut bytes,
    );
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, &bytes).map_err(|_| anyhow!("backup key"))?,
    ))
}

fn export(dir: &Path, password: &str) -> Result<Vec<u8>> {
    // The backup semaphore keeps the active directory stable. WAL readers can
    // hold a snapshot without blocking the service connection during export.
    let mut db = Connection::open_with_flags(
        dir.join("license.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let tx = db.transaction()?;
    let table_count: usize = tx.query_row(
        "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
        [],
        |r| r.get(0),
    )?;
    ensure!(table_count == TABLES.len(), "unsupported schema");
    let mut keys = BTreeMap::new();
    for app in tx
        .prepare("SELECT app FROM apps")?
        .query_map([], |r| r.get::<_, String>(0))?
    {
        let app = app?;
        ensure!(valid_id(&app), "invalid app");
        let bytes = fs::read(dir.join(format!("app-{app}.key")))?;
        Ed25519KeyPair::from_pkcs8(&bytes).map_err(|_| anyhow!("invalid signing key"))?;
        keys.insert(app, B64.encode(bytes));
    }
    let mut data =
        serde_json::to_vec(&json!({"keys":keys,"format":2,"version":VERSION,"created":now()}))?;
    for table in TABLES {
        let mut stmt = tx.prepare(&format!("SELECT * FROM {table}"))?;
        let count = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let mut values = vec![json!(table)];
            for i in 0..count {
                values.push(match row.get_ref(i)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => n.into(),
                    ValueRef::Text(t) => std::str::from_utf8(t)?.into(),
                    _ => return Err(anyhow!("unsupported column type")),
                });
            }
            data.push(b'\n');
            serde_json::to_writer(&mut data, &values)?;
            check(
                data.len() + MAGIC.len() + 28 + 16 <= LIMIT,
                "BACKUP_TOO_LARGE",
            )?;
        }
    }
    tx.commit()?;
    let mut salt = [0; 16];
    let mut nonce = [0; 12];
    let rng = SystemRandom::new();
    rng.fill(&mut salt).map_err(|_| anyhow!("salt"))?;
    rng.fill(&mut nonce).map_err(|_| anyhow!("nonce"))?;
    key(password, &salt)?
        .seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::from(MAGIC),
            &mut data,
        )
        .map_err(|_| anyhow!("seal"))?;
    Ok([MAGIC, &salt, &nonce, &data].concat())
}

fn decrypt<'a>(file: &'a mut [u8], password: &str) -> Result<&'a [u8]> {
    ensure!(
        file.starts_with(MAGIC) && file.len() >= MAGIC.len() + 28 + 16,
        "invalid header"
    );
    let (header, data) = file[MAGIC.len()..].split_at_mut(28);
    let (salt, nonce) = header.split_at(16);
    key(password, salt)?
        .open_in_place(
            aead::Nonce::assume_unique_for_key(nonce.try_into()?),
            aead::Aad::from(MAGIC),
            data,
        )
        .map(|v| &*v)
        .map_err(|_| anyhow!("authentication failed"))
}

fn populate(dir: &Path, data: &[u8]) -> Result<Connection> {
    let mut lines = data.split(|b| *b == b'\n');
    let mut header: Value = serde_json::from_slice(lines.next().unwrap())?;
    let mut keys: BTreeMap<String, String> = if header["format"].is_number() {
        ensure!(header["format"] == 2, "unknown backup version");
        serde_json::from_value(header["keys"].take())?
    } else {
        serde_json::from_value(header)?
    };
    let mut db = Connection::open(dir.join("license.db"))?;
    db.execute_batch(include_str!("schema.sql"))?;
    let tx = db.transaction()?;
    for line in lines {
        let row: Vec<Value> = serde_json::from_slice(line)?;
        let table = TABLES
            .iter()
            .find(|t| row.first().and_then(Value::as_str) == Some(**t))
            .ok_or(anyhow!("unknown table"))?;
        let values = row[1..]
            .iter()
            .map(|v| {
                Ok(match v {
                    Value::Null => rusqlite::types::Value::Null,
                    Value::String(t) => t.clone().into(),
                    _ => v.as_i64().ok_or(anyhow!("invalid field"))?.into(),
                })
            })
            .collect::<Result<Vec<_>>>()?;
        ensure!(values.len() <= 32, "too many columns");
        let placeholders = vec!["?"; values.len()].join(",");
        tx.prepare_cached(&format!("INSERT INTO {table} VALUES ({placeholders})"))?
            .execute(params_from_iter(values))?;
    }
    for app in tx
        .prepare("SELECT app FROM apps")?
        .query_map([], |r| r.get::<_, String>(0))?
    {
        let app = app?;
        ensure!(valid_id(&app), "invalid app id");
        let bytes = B64.decode(keys.remove(&app).ok_or(anyhow!("missing key"))?)?;
        Ed25519KeyPair::from_pkcs8(&bytes).map_err(|_| anyhow!("invalid signing key"))?;
        private(&dir.join(format!("app-{app}.key")), &bytes)?;
    }
    ensure!(keys.is_empty(), "unexpected key");
    ensure!(!tx.prepare("SELECT 1 FROM apps WHERE days NOT BETWEEN 1 AND 365 OR offline NOT BETWEEN 1 AND 90 OR refresh NOT BETWEEN 1 AND offline*24 OR issue NOT IN (0,1) OR trial NOT IN (0,1)")?.exists([])?, "invalid app policy");
    ensure!(!tx.prepare("SELECT 1 FROM licenses WHERE kind NOT IN ('code','trial') OR days < 0 OR days > 100000000 OR rev < 1 OR (device IS NULL) != (pub IS NULL)")?.exists([])?, "invalid license");
    ensure!(
        !tx.prepare("SELECT 1 FROM devices WHERE NOT json_valid(info)")?
            .exists([])?,
        "invalid device info"
    );
    ensure!(
        !tx.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "reference error"
    );
    ensure!(
        tx.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok",
        "integrity error"
    );
    tx.commit()?;
    db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?;
    Ok(db)
}

// The root admin key never moves. A single rename switches the database and all keys together.
fn counts(db: &Connection) -> Result<Value> {
    Ok(db.query_row("SELECT (SELECT count(*) FROM apps),(SELECT count(*) FROM licenses),(SELECT count(*) FROM devices)",[],|r|Ok(json!({"apps":r.get::<_,i64>(0)?,"licenses":r.get::<_,i64>(1)?,"devices":r.get::<_,i64>(2)?})))?)
}
fn snapshot(root: &Path, dir: &Path) -> Result<()> {
    let key = root.join("recovery.key");
    if !key.try_exists()? {
        private(&key, random(32).as_bytes())?;
    }
    let password = fs::read_to_string(key)?;
    ensure!(password.trim().len() >= 40, "invalid recovery.key");
    let file = root.join(format!("before-restore-{}-{}.lsbak", now(), random(8)));
    let data = export(dir, password.trim())?;
    private(&file, &data)?;
    fs::File::open(root)?.sync_all()?;
    Ok(())
}
fn restore(
    state: &Shared,
    root: &Path,
    session: &str,
    data: &[u8],
    preview: Option<&str>,
) -> Result<Value> {
    let name = format!("restore-{}-{}", now(), random(12));
    let dir = root.join(&name);
    let pointer = root.join(format!("{name}.tmp"));
    fs::DirBuilder::new().mode(0o700).create(&dir)?;
    let result = (|| -> Result<Value> {
        let db = populate(&dir, data)?;
        let fingerprint = B64.encode(digest::digest(&digest::SHA256, data));
        let ticket = |s: &Service| {
            hash(&format!(
                "{session}:{fingerprint}:{}:{}",
                s.dir.display(),
                s.db.total_changes()
            ))
        };
        if preview.is_none() {
            let meta: Value = serde_json::from_slice(data.split(|b| *b == b'\n').next().unwrap())?;
            let s = state.lock().unwrap();
            return Ok(
                json!({"preview":ticket(&s),"current":counts(&s.db)?,"incoming":counts(&db)?,
                "created":meta["created"].as_i64(),"version":meta["version"].as_str().filter(|_|meta["format"]==2).unwrap_or("0.1.x")}),
            );
        }
        let active = {
            let mut s = state.lock().unwrap();
            check(preview == Some(ticket(&s).as_str()), "STALE_PREVIEW")?;
            ensure!(security::identity(&s, session).is_some(), "expired session");
            s.maintenance = true;
            s.dir.clone()
        };
        snapshot(root, &active)?;
        fs::File::open(&dir)?.sync_all()?;
        private(&pointer, name.as_bytes())?;
        let mut s = state.lock().unwrap();
        ensure!(security::identity(&s, session).is_some(), "session expired");
        fs::rename(&pointer, root.join("CURRENT"))?;
        s.db = db;
        s.dir = dir.clone();
        s.sessions.clear();
        if let Err(e) = fs::File::open(root).and_then(|f| f.sync_all()) {
            eprintln!("backup directory sync failed: {e}");
        }
        Ok(json!({"restored":true}))
    })();
    if preview.is_some() {
        state.lock().unwrap().maintenance = false;
    }
    if result.is_err() || preview.is_none() {
        let _ = fs::remove_file(pointer);
        let _ = fs::remove_dir_all(dir);
    }
    result
}

#[derive(serde::Deserialize)]
struct Options {
    op: String,
    token: String,
    password: String,
    #[serde(default)]
    replace: bool,
    preview: Option<String>,
}

pub async fn handle(State(state): State<Shared>, h: HeaderMap, body: Body) -> Response {
    let session = session_id(&h);
    {
        let mut s = state.lock().unwrap();
        let Some(security::Identity { name, role, .. }) = security::identity(&s, &session) else {
            return err(StatusCode::UNAUTHORIZED, "LOGIN_REQUIRED");
        };
        if role != "owner" {
            security::audit(&s.security, &name, "backup", "denied");
            return err(StatusCode::FORBIDDEN, "FORBIDDEN");
        }
        if !s.allowed("backup".into(), 10) {
            return err(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMIT");
        }
    }
    let Ok(permit) = BUSY.try_acquire() else {
        return err(StatusCode::CONFLICT, "BACKUP_BUSY");
    };
    // A short JSON line precedes the raw file. Only this authenticated endpoint accepts large bodies.
    let Ok(bytes) = to_bytes(body, LIMIT + 4096).await else {
        return err(StatusCode::PAYLOAD_TOO_LARGE, "BACKUP_TOO_LARGE");
    };
    let Some(i) = bytes.iter().take(4096).position(|b| *b == b'\n') else {
        return err(StatusCode::BAD_REQUEST, "INVALID_BACKUP");
    };
    let Ok(opts) = serde_json::from_slice::<Options>(&bytes[..i]) else {
        return err(StatusCode::BAD_REQUEST, "INVALID_BACKUP");
    };
    if opts.password.chars().count() < 12
        || opts.password.len() > 1024
        || bytes.len() - i - 1 > LIMIT
    {
        return err(StatusCode::BAD_REQUEST, "INVALID_BACKUP");
    }
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let s = state.lock().unwrap();
        let Some(security::Identity {
            name: actor, role, ..
        }) = security::identity(&s, &session)
        else {
            return err(StatusCode::UNAUTHORIZED, "LOGIN_REQUIRED");
        };
        let op = match opts.op.as_str() {
            "export" | "preview" | "import" => opts.op.as_str(),
            _ => "backup",
        };
        if role != "owner" || !security::reauth(&s, &actor, &opts.token) {
            security::audit(&s.security, &actor, op, "denied");
            return err(StatusCode::FORBIDDEN, "LOGIN_FAILED");
        }
        let dir = s.dir.clone();
        let root = s.root.clone();
        drop(s);
        let response = match op {
            "export" if bytes.len() == i + 1 => match export(&dir, &opts.password) {
                Ok(file) => (
                    [
                        ("content-type", "application/octet-stream"),
                        ("content-disposition", "attachment; filename=licenses.lsbak"),
                    ],
                    file,
                )
                    .into_response(),
                Err(e) => serve(Err(e)),
            },
            "preview" | "import" if op == "preview" || (opts.replace && opts.preview.is_some()) => {
                let mut file = bytes[i + 1..].to_vec();
                let proof = if op == "import" {
                    opts.preview.as_deref()
                } else {
                    None
                };
                match decrypt(&mut file, &opts.password)
                    .and_then(|data| restore(&state, &root, &session, data, proof))
                {
                    Ok(v) => Json(v).into_response(),
                    Err(e) if e.to_string() == "client:STALE_PREVIEW" => {
                        err(StatusCode::CONFLICT, "STALE_PREVIEW")
                    }
                    Err(_) => err(StatusCode::BAD_REQUEST, "INVALID_BACKUP"),
                }
            }
            _ => err(StatusCode::BAD_REQUEST, "INVALID_BACKUP"),
        };
        security::audit(
            &state.lock().unwrap().security,
            &actor,
            op,
            if response.status().is_success() {
                "ok"
            } else {
                "failed"
            },
        );
        response
    })
    .await
    .unwrap_or_else(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"))
}

// Run from a timer under the service user. Never accept passwords in argv.
pub fn command(root: &Path, args: &[String]) -> Result<()> {
    let security = security::open(root)?;
    let op = args[0].as_str();
    let run = || -> Result<()> {
        if op == "prune" {
            let days = args.get(1).ok_or(anyhow!("prune DAYS"))?.parse::<u64>()?;
            ensure!((1..=3650).contains(&days), "invalid retention");
            for entry in fs::read_dir(root)? {
                let entry = entry?;
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("before-restore-")
                    && name.ends_with(".lsbak")
                    && entry.file_type()?.is_file()
                    && entry.metadata()?.modified()?.elapsed()?.as_secs() >= days * 86400
                {
                    fs::remove_file(entry.path())?;
                }
            }
            return Ok(());
        }
        let filename = PathBuf::from(args.get(1).ok_or(anyhow!("backup|drill FILE"))?);
        let path = std::env::var_os("LICENSE_BACKUP_PASSWORD_FILE")
            .ok_or(anyhow!("set LICENSE_BACKUP_PASSWORD_FILE"))?;
        ensure!(
            fs::metadata(&path)?.permissions().mode() & 0o077 == 0,
            "password file must be private"
        );
        let secret = fs::read_to_string(path)?;
        let password = secret.trim_end_matches(['\n', '\r']);
        ensure!(
            password.chars().count() >= 12 && password.len() <= 1024,
            "invalid password length"
        );
        if op == "backup" {
            let dir = active_dir(root)?;
            let bytes = export(&dir, password)?;
            ensure!(active_dir(root)? == dir, "restore in progress");
            private(&filename, &bytes)?;
        } else {
            ensure!(
                fs::metadata(&filename)?.len() <= LIMIT as u64,
                "backup too large"
            );
            let mut bytes = fs::read(filename)?;
            let data = decrypt(&mut bytes, password)?;
            let dir = root.join(format!("drill-{}", random(12)));
            fs::DirBuilder::new().mode(0o700).create(&dir)?;
            let result = populate(&dir, data).and_then(|db| counts(&db));
            fs::remove_dir_all(&dir)?;
            println!("{}", result?);
        }
        Ok(())
    };
    let result = run();
    audit_result(&security, op, &result);
    result
}
fn audit_result(db: &Connection, op: &str, result: &Result<()>) {
    security::audit(
        db,
        "local",
        op,
        if result.is_ok() { "ok" } else { "failed" },
    );
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_rows_never_replace_current_data() -> Result<()> {
        let root = std::env::temp_dir().join(format!("license-backup-{}", random(12)));
        fs::DirBuilder::new().mode(0o700).create(&root)?;
        let state = Arc::new(Mutex::new(Service {
            db: Connection::open_in_memory()?,
            root: root.clone(),
            dir: root.clone(),
            security: Connection::open_in_memory()?,
            maintenance: false,
            sessions: HashMap::new(),
            limits: HashMap::new(),
        }));
        for rows in [
            "{}\n[\"apps\",\"demo\",\"Demo\",7,7,24,1,1,1]",
            "{}\n[\"device_policy\",\"missing\",1,1,0,0,1]",
            "{}\n[\"unknown\",1]",
            "{\"demo\":\"invalid\"}\n[\"apps\",\"demo\",\"Demo\",7,7,24,1,1,1]",
        ] {
            assert!(restore(&state, &root, "test", rows.as_bytes(), None).is_err());
            assert_eq!(active_dir(&root)?, root);
            assert_eq!(fs::read_dir(&root)?.count(), 0);
        }
        fs::remove_dir(root)?;
        Ok(())
    }
}
