use super::*;
use data_encoding::BASE32_NOPAD;
use ring::hmac;
use std::path::Path;

pub struct Session {
    pub name: String,
    pub until: i64,
    stamp: String,
    pending: Option<(Vec<u8>, i64)>,
}
pub fn open(root: &Path) -> Result<Connection> {
    let mut db = Connection::open(root.join("security.db"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS accounts(name TEXT PRIMARY KEY,secret TEXT,role TEXT NOT NULL,otp BLOB,last_step INTEGER DEFAULT -1,epoch TEXT NOT NULL);
    INSERT OR IGNORE INTO accounts(name,role,epoch) VALUES('admin','owner','initial');
    CREATE TABLE IF NOT EXISTS security_log(id INTEGER PRIMARY KEY,at INTEGER,actor TEXT,action TEXT,result TEXT);")?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 0 {
        tx.execute_batch(
            "
            ALTER TABLE accounts ADD COLUMN label TEXT NOT NULL DEFAULT '';
            ALTER TABLE accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE accounts ADD COLUMN apps TEXT;
            ALTER TABLE accounts ADD COLUMN last_login INTEGER;
            UPDATE accounts SET role='owner' WHERE name='admin';
            UPDATE accounts SET last_login=(SELECT max(at) FROM security_log
              WHERE actor=accounts.name AND action='login' AND result='ok');
            PRAGMA user_version=1;",
        )?;
    }
    tx.commit()?;
    Ok(db)
}
pub fn audit(db: &Connection, name: &str, action: &str, result: &str) {
    if let Err(e) = db.execute(
        "INSERT INTO security_log(at,actor,action,result) VALUES(?,?,?,?)",
        params![now(), name, action, result],
    ) {
        eprintln!("security audit write failed: {e}");
    }
}

fn code(seed: &[u8], step: i64) -> String {
    let k = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, seed);
    let mac = hmac::sign(&k, &step.to_be_bytes());
    let b = mac.as_ref();
    let i = (b[19] & 15) as usize;
    let n = u32::from_be_bytes(b[i..i + 4].try_into().unwrap()) & 0x7fffffff;
    format!("{:06}", n % 1_000_000)
}
fn step(seed: &[u8], otp: &str) -> Option<i64> {
    let current = now() / 30;
    (current - 1..=current + 1).find(|n| code(seed, *n) == otp)
}

struct Account {
    secret: String,
    role: String,
    apps: Option<String>,
    otp: Option<Vec<u8>>,
    epoch: String,
}
fn account(s: &Service, name: &str) -> Result<Account> {
    let mut a = s.security.query_row(
        "SELECT coalesce(secret,''),role,otp,epoch,apps FROM accounts WHERE name=? AND disabled=0",
        [name],
        |r| {
            Ok(Account {
                secret: r.get(0)?,
                role: r.get(1)?,
                otp: r.get(2)?,
                epoch: r.get(3)?,
                apps: r.get(4)?,
            })
        },
    )?;
    if name == "admin" {
        let token = fs::read_to_string(s.root.join("admin.key"))?;
        ensure!(token.trim().len() >= 40, "invalid admin key");
        a.secret = hash(token.trim());
    }
    Ok(a)
}
impl Account {
    fn stamp(&self) -> String {
        hash(&format!("{}:{}", self.epoch, self.secret))
    }
}
pub struct Identity {
    pub name: String,
    pub role: String,
    pub apps: Option<Vec<String>>,
    pub mfa: bool,
}
pub fn identity(s: &Service, id: &str) -> Option<Identity> {
    let v = s.sessions.get(id)?;
    let a = account(s, &v.name).ok()?;
    if v.until <= now() || v.stamp != a.stamp() {
        return None;
    }
    let apps = a
        .apps
        .as_deref()
        .map(serde_json::from_str::<Vec<String>>)
        .transpose()
        .ok()?;
    Some(Identity {
        name: v.name.clone(),
        role: a.role,
        apps,
        mfa: a.otp.is_some(),
    })
}
pub fn reauth(s: &Service, name: &str, token: &str) -> bool {
    account(s, name).is_ok_and(|a| a.role == "owner" && a.secret == hash(token.trim()))
}
pub fn login(s: &mut Service, p: &Value) -> Response {
    let name = p["username"].as_str().unwrap_or("").trim();
    let name = if name.is_empty() { "admin" } else { name };
    let candidate = account(s, name).ok();
    let actor = if candidate.is_some() { name } else { "unknown" };
    let mut missing = false;
    let ok = candidate.filter(|a| {
        if hash(p["token"].as_str().unwrap_or("").trim()) != a.secret {
            return false;
        }
        if let Some(seed) = &a.otp {
            let otp = p["otp"].as_str().unwrap_or("").trim();
            missing = otp.is_empty();
            let Some(n) = step(seed, otp) else {
                return false;
            };
            return s
                .security
                .execute(
                    "UPDATE accounts SET last_step=? WHERE name=? AND epoch=? AND last_step<?",
                    params![n, name, a.epoch, n],
                )
                .ok()
                == Some(1);
        }
        true
    });
    let Some(a) = ok else {
        if missing {
            audit(&s.security, actor, "login", "mfa_required");
            return err(StatusCode::UNAUTHORIZED, "MFA_REQUIRED");
        }
        audit(&s.security, actor, "login", "failed");
        return err(StatusCode::UNAUTHORIZED, "LOGIN_FAILED");
    };
    if s.security
        .execute(
            "UPDATE accounts SET last_login=? WHERE name=? AND epoch=? AND disabled=0",
            params![now(), name, a.epoch],
        )
        .ok()
        != Some(1)
    {
        return err(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR");
    }
    let session = random(32);
    s.sessions.insert(
        hash(&session),
        Session {
            name: name.into(),
            until: now() + 8 * 3600,
            stamp: a.stamp(),
            pending: None,
        },
    );
    audit(&s.security, name, "login", "ok");
    Json(json!({"session":session,"username":name,"role":a.role})).into_response()
}

// The account is always taken from the authenticated session. A pending seed
// stays in memory and cannot be used for login before the first proof.
pub fn mfa(s: &mut Service, id: &str, name: &str, op: &str, p: &Value) -> Result<Value> {
    let a = account(s, name)?;
    let session = s.sessions.get_mut(id).ok_or(anyhow!("missing session"))?;
    check(session.stamp == a.stamp(), "LOGIN_REQUIRED")?;
    let otp = p["otp"].as_str().unwrap_or("").trim();
    if op != "mfa_confirm" {
        check(
            hash(p["token"].as_str().unwrap_or("").trim()) == a.secret,
            "LOGIN_FAILED",
        )?;
    }
    match op {
        "mfa_begin" => {
            check(a.otp.is_none(), "MFA_CHANGED")?;
            let seed = B64.decode(random(20))?;
            let secret = BASE32_NOPAD.encode(&seed);
            let uri = format!("otpauth://totp/License%20Server:{name}?secret={secret}&issuer=License%20Server&algorithm=SHA1&digits=6&period=30");
            let qr = qrcode::QrCode::new(uri.as_bytes())?;
            let rows: Vec<String> = qr
                .to_colors()
                .chunks(qr.width())
                .map(|row| {
                    row.iter()
                        .map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' })
                        .collect()
                })
                .collect();
            session.pending = Some((seed, now() + 300));
            return Ok(json!({"secret":secret,"qr":rows}));
        }
        "mfa_confirm" => {
            let Some((seed, _)) = session
                .pending
                .as_ref()
                .filter(|(_, expiry)| *expiry > now())
            else {
                return Err(anyhow!("client:MFA_EXPIRED"));
            };
            let n = step(seed, otp).ok_or(anyhow!("client:INVALID_OTP"))?;
            let epoch = random(24);
            let changed=s.security.execute("UPDATE accounts SET otp=?,last_step=?,epoch=? WHERE name=? AND epoch=? AND otp IS NULL", params![seed,n,epoch,name,a.epoch])?;
            check(changed == 1, "MFA_CHANGED")?;
            session.stamp = Account { epoch, ..a }.stamp();
        }
        "mfa_disable" => {
            let n = a
                .otp
                .as_ref()
                .and_then(|seed| step(seed, otp))
                .ok_or(anyhow!("client:INVALID_OTP"))?;
            let epoch = random(24);
            let changed=s.security.execute("UPDATE accounts SET otp=NULL,last_step=-1,epoch=? WHERE name=? AND epoch=? AND otp IS NOT NULL AND last_step<?", params![epoch,name,a.epoch,n])?;
            check(changed == 1, "INVALID_OTP")?;
            session.stamp = Account { epoch, ..a }.stamp();
        }
        _ => return Err(anyhow!("client:INVALID_OPERATION")),
    }
    session.pending = None;
    s.sessions.retain(|k, v| k == id || v.name != name);
    Ok(json!({"mfa":op=="mfa_confirm"}))
}

// Host-only account administration. The service checks the epoch on every request.
pub fn command(root: &Path, args: &[String]) -> Result<()> {
    let db = open(root)?;
    let op = args.first().map(String::as_str).unwrap_or("");
    if op == "audit" {
        let mut q = db.prepare(
            "SELECT at,actor,action,result FROM security_log ORDER BY id DESC LIMIT 200",
        )?;
        let mut rows = q.query([])?;
        while let Some(r) = rows.next()? {
            println!(
                "{}",
                json!({"time":r.get::<_,i64>(0)?,"actor":r.get::<_,String>(1)?,"action":r.get::<_,String>(2)?,"result":r.get::<_,String>(3)?})
            );
        }
        return Ok(());
    }
    let name = args.get(1).ok_or(anyhow!(
        "account <add|rotate|role|remove|revoke|mfa|reset-mfa> NAME [admin|operator|viewer]"
    ))?;
    ensure!(valid_id(name), "invalid account name");
    let epoch = random(24);
    let role = args.get(2).map(String::as_str).unwrap_or("viewer");
    ensure!(
        matches!(role, "admin" | "operator" | "viewer"),
        "invalid role"
    );
    let exists = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE name=?)",
        [name],
        |r| r.get::<_, bool>(0),
    )?;
    ensure!(exists != (op == "add"), "unknown or duplicate account");
    match op {
        "add" | "rotate" => {
            let key = random(32);
            if name == "admin" {
                let tmp = root.join(format!("rotate-{}.key", random(12)));
                private(&tmp, key.as_bytes())?;
                fs::rename(tmp, root.join("admin.key"))?;
                fs::File::open(root)?.sync_all()?;
                println!("Updated admin.key");
            } else {
                if op == "add" {
                    db.execute(
                        "INSERT INTO accounts(name,secret,role,epoch) VALUES(?,?,?,?)",
                        params![name, hash(&key), role, epoch],
                    )?;
                } else {
                    db.execute(
                        "UPDATE accounts SET secret=?,epoch=? WHERE name=?",
                        params![hash(&key), epoch, name],
                    )?;
                }
                println!("{key}");
            }
        }
        "role" if name != "admin" && args.len() == 3 => {
            db.execute(
                "UPDATE accounts SET role=?,epoch=? WHERE name=?",
                params![role, epoch, name],
            )?;
        }
        "remove" if name != "admin" => {
            db.execute("DELETE FROM accounts WHERE name=?", [name])?;
        }
        "revoke" => {
            db.execute(
                "UPDATE accounts SET epoch=? WHERE name=?",
                params![epoch, name],
            )?;
        }
        "mfa" => {
            let seed = B64.decode(random(20))?;
            println!(
                "TOTP SHA1 / 6 digits / 30 s: {}",
                BASE32_NOPAD.encode(&seed)
            );
            println!("Enter the current code to confirm:");
            std::io::stdout().flush()?;
            let mut otp = String::new();
            std::io::stdin().read_line(&mut otp)?;
            let n = step(&seed, otp.trim()).ok_or(anyhow!("invalid code"))?;
            db.execute(
                "UPDATE accounts SET otp=?,last_step=?,epoch=? WHERE name=?",
                params![seed, n, epoch, name],
            )?;
        }
        "reset-mfa" => {
            db.execute(
                "UPDATE accounts SET otp=NULL,last_step=-1,epoch=? WHERE name=?",
                params![epoch, name],
            )?;
        }
        _ => return Err(anyhow!("invalid account operation")),
    }
    audit(
        &db,
        "local",
        &format!("account.{op}"),
        &format!(
            "{name} {}",
            if op == "role" || op == "add" {
                role
            } else {
                "ok"
            }
        ),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn totp_vector() {
        assert_eq!(super::code(b"12345678901234567890", 1), "287082");
    }
}
