use super::*;

pub fn list(db: &Connection) -> Result<Value> {
    let mut stmt=db.prepare("SELECT name,label,role,apps,disabled,otp IS NOT NULL,last_login FROM accounts ORDER BY name!='admin',name")?;
    let mut rows = stmt.query([])?;
    let mut users = Vec::new();
    while let Some(r) = rows.next()? {
        let apps = r
            .get::<_, Option<String>>(3)?
            .map(|s| serde_json::from_str::<Vec<String>>(&s))
            .transpose()?;
        users.push(json!({
            "name":r.get::<_,String>(0)?, "label":r.get::<_,String>(1)?,
            "role":r.get::<_,String>(2)?, "apps":apps, "disabled":r.get::<_,bool>(4)?,
            "mfa":r.get::<_,bool>(5)?, "last_login":r.get::<_,Option<i64>>(6)?
        }));
    }
    let mut stmt=db.prepare("SELECT at,actor,action,result FROM security_log WHERE action GLOB 'user_*' OR action LIKE 'account.%' ORDER BY id DESC LIMIT 100")?;
    let events = stmt
        .query_map([], |r| {
            Ok(json!({
                "at":r.get::<_,i64>(0)?, "actor":r.get::<_,String>(1)?,
                "action":r.get::<_,String>(2)?, "result":r.get::<_,String>(3)?
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"users":users,"events":events}))
}

pub fn change(s: &mut Service, actor: &str, op: &str, p: &Value) -> Response {
    let name = p["name"].as_str().unwrap_or("");
    if !valid_id(name)
        || name == actor
        || name == "admin"
        || !matches!(
            op,
            "user_add"
                | "user_edit"
                | "user_enable"
                | "user_disable"
                | "user_rotate"
                | "user_reset_mfa"
                | "user_revoke"
                | "user_delete"
        )
    {
        security::audit(&s.security, actor, "user_change", "invalid");
        return err(StatusCode::BAD_REQUEST, "INVALID_USER");
    }
    if !security::reauth(s, actor, p["token"].as_str().unwrap_or("")) {
        security::audit(&s.security, actor, op, &format!("{name} denied"));
        return err(StatusCode::FORBIDDEN, "LOGIN_FAILED");
    }
    let result = update(s, actor, name, op, p);
    if result.is_ok() {
        s.sessions.retain(|_, v| v.name != name);
    } else {
        security::audit(&s.security, actor, op, &format!("{name} failed"));
    }
    serve(result)
}

fn update(s: &mut Service, actor: &str, name: &str, op: &str, p: &Value) -> Result<Value> {
    let tx = s
        .security
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE name=?)",
        [name],
        |r| r.get(0),
    )?;
    check(exists != (op == "user_add"), "USER_CONFLICT")?;
    let epoch = random(24);
    let mut output = json!({"ok":true});
    let mut detail = format!("{name} ok");
    match op {
        "user_add" | "user_edit" => {
            let label = p["label"].as_str().unwrap_or("").trim();
            let role = p["role"].as_str().unwrap_or("");
            check(
                label.chars().count() <= 64 && matches!(role, "admin" | "operator" | "viewer"),
                "INVALID_USER",
            )?;
            // Only explicit null grants all present and future apps.
            let apps = match p.get("apps") {
                Some(Value::Null) => None,
                Some(Value::Array(ids)) => {
                    check(!ids.is_empty(), "INVALID_SCOPE")?;
                    let mut unique = std::collections::BTreeSet::new();
                    let mut exists =
                        s.db.prepare("SELECT EXISTS(SELECT 1 FROM apps WHERE app=?)")?;
                    for value in ids {
                        let id = value.as_str().unwrap_or("");
                        check(
                            valid_id(id)
                                && unique.insert(id)
                                && exists.query_row([id], |r| r.get::<_, bool>(0))?,
                            "INVALID_SCOPE",
                        )?;
                    }
                    Some(serde_json::to_string(&unique)?)
                }
                _ => return Err(anyhow!("client:INVALID_SCOPE")),
            };
            detail = format!("{name} ok {role} {}", apps.as_deref().unwrap_or("*"));
            if op == "user_add" {
                let key = random(32);
                tx.execute(
                    "INSERT INTO accounts(name,label,role,secret,epoch,apps) VALUES(?,?,?,?,?,?)",
                    params![name, label, role, hash(&key), epoch, apps],
                )?;
                output["key"] = json!(key);
            } else {
                tx.execute(
                    "UPDATE accounts SET label=?,role=?,apps=?,epoch=? WHERE name=?",
                    params![label, role, apps, epoch, name],
                )?;
            }
        }
        "user_rotate" => {
            let key = random(32);
            tx.execute(
                "UPDATE accounts SET secret=?,epoch=? WHERE name=?",
                params![hash(&key), epoch, name],
            )?;
            output["key"] = json!(key);
        }
        "user_reset_mfa" => {
            tx.execute(
                "UPDATE accounts SET otp=NULL,last_step=-1,epoch=? WHERE name=?",
                params![epoch, name],
            )?;
        }
        "user_revoke" => {
            tx.execute(
                "UPDATE accounts SET epoch=? WHERE name=?",
                params![epoch, name],
            )?;
        }
        "user_enable" | "user_disable" => {
            tx.execute(
                "UPDATE accounts SET disabled=?,epoch=? WHERE name=?",
                params![op == "user_disable", epoch, name],
            )?;
        }
        "user_delete" => {
            tx.execute("DELETE FROM accounts WHERE name=?", [name])?;
        }
        _ => return Err(anyhow!("client:INVALID_USER")),
    }
    tx.execute(
        "INSERT INTO security_log(at,actor,action,result) VALUES(?,?,?,?)",
        params![now(), actor, op, detail],
    )?;
    tx.commit()?;
    Ok(output)
}
