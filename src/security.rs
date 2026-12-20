use super::*;
use data_encoding::BASE32_NOPAD;
use ring::hmac;
use std::path::Path;

pub struct Session {
    pub name: String,
    pub until: i64,
    stamp: String,
}
pub fn open(root: &Path) -> Result<Connection> {
    let db = Connection::open(root.join("security.db"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS accounts(name TEXT PRIMARY KEY,secret TEXT,role TEXT NOT NULL,otp BLOB,last_step INTEGER DEFAULT -1,epoch TEXT NOT NULL);
    INSERT OR IGNORE INTO accounts(name,role,epoch) VALUES('admin','admin','initial');
    CREATE TABLE IF NOT EXISTS security_log(id INTEGER PRIMARY KEY,at INTEGER,actor TEXT,action TEXT,result TEXT);")?;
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
    otp: Option<Vec<u8>>,
    epoch: String,
}
fn account(s: &Service, name: &str) -> Result<Account> {
    let mut a = s.security.query_row(
        "SELECT coalesce(secret,''),role,otp,epoch FROM accounts WHERE name=?",
        [name],
        |r| {
            Ok(Account {
                secret: r.get(0)?,
                role: r.get(1)?,
                otp: r.get(2)?,
                epoch: r.get(3)?,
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
pub fn identity(s: &Service, id: &str) -> Option<(String, String)> {
    let v = s.sessions.get(id)?;
    let a = account(s, &v.name).ok()?;
    (v.until > now() && v.stamp == a.stamp()).then(|| (v.name.clone(), a.role))
}
pub fn reauth(s: &Service, name: &str, token: &str) -> bool {
    account(s, name).is_ok_and(|a| a.role == "admin" && a.secret == hash(token.trim()))
}
pub fn login(s: &mut Service, p: &Value) -> Response {
    let name = p["username"].as_str().unwrap_or("").trim();
    let name = if name.is_empty() { "admin" } else { name };
    let candidate = account(s, name).ok();
    let actor = if candidate.is_some() { name } else { "unknown" };
    let ok = candidate.filter(|a| {
        if hash(p["token"].as_str().unwrap_or("").trim()) != a.secret {
            return false;
        }
        if let Some(seed) = &a.otp {
            let Some(n) = step(seed, p["otp"].as_str().unwrap_or("")) else {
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
        audit(&s.security, actor, "login", "failed");
        return err(StatusCode::UNAUTHORIZED, "LOGIN_FAILED");
    };
    let session = random(32);
    s.sessions.insert(
        hash(&session),
        Session {
            name: name.into(),
            until: now() + 8 * 3600,
            stamp: a.stamp(),
        },
    );
    audit(&s.security, name, "login", "ok");
    Json(json!({"session":session,"username":name,"role":a.role})).into_response()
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
        "account <add|rotate|role|remove|revoke|mfa|reset-mfa> NAME [admin|viewer]"
    ))?;
    ensure!(valid_id(name), "invalid account name");
    let epoch = random(24);
    let role = args.get(2).map(String::as_str).unwrap_or("viewer");
    ensure!(matches!(role, "admin" | "viewer"), "invalid role");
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
