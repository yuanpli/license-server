use super::*;
fn number(p: &Value, k: &str, min: i64, max: i64) -> Result<i64> {
    let n = p[k].as_i64().unwrap_or(-1);
    check((min..=max).contains(&n), "参数超出范围")?;
    Ok(n)
}
fn code() -> String {
    let mut bytes = [0u8; 25];
    SystemRandom::new().fill(&mut bytes).unwrap();
    bytes
        .chunks(5)
        .map(|g| {
            g.iter()
                .map(|b| b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[(b % 32) as usize] as char)
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("-")
}
pub fn read(dir: &std::path::Path, p: &Value, scope: Option<&[String]>) -> Result<Value> {
    // A read transaction pins one WAL snapshot without taking the writer lock.
    let db = Connection::open_with_flags(
        dir.join("license.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    // Shadow the business tables on this request's private connection. Apply
    // scope before joins, aggregates and pagination, including unfiltered reads.
    if let Some(ids) = scope {
        db.execute_batch("CREATE TEMP TABLE allowed_apps(app TEXT PRIMARY KEY);")?;
        db.execute(
            "INSERT INTO allowed_apps SELECT value FROM json_each(?)",
            [serde_json::to_string(ids)?],
        )?;
        for table in ["apps", "licenses", "devices", "audit", "device_policy"] {
            db.execute_batch(&format!("CREATE TEMP VIEW {table} AS SELECT * FROM main.{table} WHERE app IN (SELECT app FROM allowed_apps)"))?;
        }
    }
    let tx = db.unchecked_transaction()?;
    let db = &*tx;
    let t = now();
    let op = p["op"].as_str().unwrap_or("");
    let app = p["app"].as_str().unwrap_or("");
    if matches!(op, "devices" | "device") {
        return devices::query(db, p);
    }
    if op == "licenses" {
        let id = p["id"].as_i64().unwrap_or(0);
        let cursor = if id > 0 {
            id.saturating_add(1)
        } else {
            p["cursor"].as_i64().filter(|n| *n > 0).unwrap_or(i64::MAX)
        };
        let mut q=db.prepare("SELECT id,app,kind,suffix,days,note,created,bound,expires,substr(device,-8),disabled,converted,rev,(SELECT id FROM devices d WHERE d.app=licenses.app AND d.device=licenses.device) FROM licenses
 WHERE (?1='' OR app=?1) AND id < ?2 AND id >= ?3
 AND (?4='' OR instr(lower('#'||id||' '||app||' '||coalesce(suffix,'')||' '||coalesce(substr(device,-8),'')||' '||note),lower(?4))>0)
 AND (?5='' OR ?5=CASE WHEN converted THEN '已转换' WHEN disabled THEN '已停用' WHEN expires<=?6 THEN '已到期' WHEN device IS NULL THEN '未绑定' WHEN kind='trial' THEN '试用中' ELSE '已激活' END)
 ORDER BY id DESC LIMIT 13")?;
        let mut items=q.query_map(params![app,cursor,id,p["query"].as_str().unwrap_or("").trim(),p["status"].as_str().unwrap_or(""),t],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"app":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"suffix":r.get::<_,Option<String>>(3)?,"days":r.get::<_,i64>(4)?,"note":r.get::<_,String>(5)?,"created":r.get::<_,i64>(6)?,"bound":r.get::<_,Option<i64>>(7)?,"expires":r.get::<_,Option<i64>>(8)?,"device":r.get::<_,Option<String>>(9)?,"disabled":r.get::<_,bool>(10)?,"converted":r.get::<_,bool>(11)?,"rev":r.get::<_,i64>(12)?,"deviceId":r.get::<_,Option<i64>>(13)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let more = items.len() > 12;
        items.truncate(12);
        return Ok(json!({"items":items,"more":more,"now":t}));
    }
    if op == "list" {
        let mut q = db.prepare(
            "SELECT app,name,days,offline,refresh,issue,trial FROM apps ORDER BY created,app",
        )?;
        let mut apps = vec![];
        for row in q.query_map([],|r|Ok(json!({"app":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"days":r.get::<_,i64>(2)?,"offline":r.get::<_,i64>(3)?,"refresh":r.get::<_,i64>(4)?,"issue":r.get::<_,bool>(5)?,"trial":r.get::<_,bool>(6)?})))?{
 let mut v=row?;v["policy"]=json!(devices::policy(db,v["app"].as_str().unwrap())?);v["publicKey"]=json!(B64.encode(load_key(dir,v["app"].as_str().unwrap())?.public_key().as_ref()));apps.push(v);
 }
        let (active,trials,soon):(i64,i64,i64)=db.query_row(
        "SELECT count(*) FILTER(WHERE kind='code'),count(*) FILTER(WHERE kind='trial'),count(*) FILTER(WHERE expires<=?2)
         FROM licenses WHERE device IS NOT NULL AND NOT disabled AND NOT converted AND (expires IS NULL OR expires>?1)",params![t,t+7*DAY],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        let mut q = db
            .prepare("SELECT app,license,action,at,detail FROM audit ORDER BY id DESC LIMIT 500")?;
        let events=q.query_map([],|r|Ok(json!({"app":r.get::<_,String>(0)?,"id":r.get::<_,Option<i64>>(1)?,"action":r.get::<_,String>(2)?,"at":r.get::<_,i64>(3)?,"detail":r.get::<_,String>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(
            json!({"apps":apps,"metrics":{"active":active,"trials":trials,"soon":soon},"events":events,"now":t}),
        );
    }
    Err(anyhow!("client:INVALID_OPERATION"))
}
pub fn run(s: &Service, p: &Value) -> Result<Value> {
    let t = now();
    let db = &s.db;
    let op = p["op"].as_str().unwrap_or("");
    let app = p["app"].as_str().unwrap_or("");
    check(valid_id(app), "应用 ID 需为 2–48 位小写字母、数字或短横线")?;
    let tx = db.unchecked_transaction()?;
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM apps WHERE app=?)",
        [app],
        |r| r.get(0),
    )?;
    check(exists != (op == "create"), "应用不存在或 ID 已被占用")?;
    let mut codes = vec![];
    let mut ids = vec![];
    let mut target = None;
    let mut detail = String::new();
    let note = p["note"].as_str().unwrap_or("").trim();
    check(note.chars().count() <= 80, "备注最多 80 字")?;
    match op {
        "create" | "edit" => {
            let name = p["name"].as_str().unwrap_or("").trim();
            check((1..=40).contains(&name.chars().count()), "请填写应用名称")?;
            let days = number(p, "days", 1, 365)?;
            let offline = number(p, "offline", 1, 90)?;
            let refresh = number(p, "refresh", 1, offline * 24)?;
            let issue = p["issue"].as_bool().ok_or(anyhow!("client:缺少激活策略"))?;
            let trial = p["trial"].as_bool().ok_or(anyhow!("client:缺少试用策略"))?;
            tx.execute("INSERT INTO apps VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(app) DO UPDATE SET name=excluded.name,days=excluded.days,offline=excluded.offline,refresh=excluded.refresh,issue=excluded.issue,trial=excluded.trial",params![app,name,days,offline,refresh,issue,trial,t])?;
            devices::save_policy(&tx, app, &p["policy"])?;
            if !exists {
                let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
                    .map_err(|_| anyhow!("key generation"))?;
                private(&s.dir.join(format!("app-{app}.key")), key.as_ref())?;
            }
            detail=format!("{name} · 试用 {days} 天 · 离线 {offline} 天 · 刷新 {refresh} 小时 · 试用 {trial} / 激活 {issue}");
        }
        "generate" => {
            let n = number(p, "count", 1, 100)?;
            let days = number(p, "days", 0, 36500)?;
            let order = p["order_id"].as_str().unwrap_or("").trim();
            let key = p["idempotency_key"].as_str().unwrap_or("").trim();
            let order = if order.is_empty() { key } else { order };
            let key = if key.is_empty() { order } else { key };
            check(
                !key.is_empty() && order.len() <= 128 && key.len() <= 128,
                "ORDER_REQUIRED",
            )?;
            let fingerprint = hash(&json!([app, n, days, note]).to_string());
            let previous=tx.query_row(
                "SELECT order_line,request_key,fingerprint,license_ids FROM issuance WHERE order_line=? OR request_key=?",
                params![order,key],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))
            ).optional()?;
            if let Some((line, request, fp, stored)) = previous {
                check(
                    line == order && request == key && fp == fingerprint,
                    "ORDER_CONFLICT",
                )?;
                let ids: Vec<i64> = serde_json::from_str(&stored)?;
                return Ok(json!({"codes":[],"ids":ids,"replayed":true,"order_id":order}));
            }
            check(
                tx.query_row("SELECT issue FROM apps WHERE app=?", [app], |r| r.get(0))?,
                "该应用已关闭发码",
            )?;
            for _ in 0..n {
                let c = code();
                tx.execute("INSERT INTO licenses(app,kind,digest,suffix,days,note,created) VALUES(?,'code',?,?,?,?,?)",params![app,hash(&c),&c[24..],days,note,t])?;
                ids.push(tx.last_insert_rowid());
                codes.push(c);
            }
            tx.execute(
                "INSERT INTO issuance VALUES(?,?,?,?,?, 'issued')",
                params![order, key, fingerprint, serde_json::to_string(&ids)?, t],
            )?;
            detail = format!(
                "共 {n} 个 · {}",
                if days == 0 {
                    "长期".into()
                } else {
                    format!("{days} 天")
                }
            );
        }
        _ => {
            let id = number(p, "id", 1, i64::MAX)?;
            target = Some(id);
            let (kind,converted,rev,days,expires,bound):(String,bool,i64,i64,Option<i64>,Option<i64>)=tx.query_row("SELECT kind,converted,rev,days,expires,bound FROM licenses WHERE id=? AND app=?",params![id,app],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).optional()?.ok_or(anyhow!("client:未找到此应用的授权"))?;
            check(
                !converted && Some(rev) == p["rev"].as_i64(),
                "记录已变更，请刷新",
            )?;
            match op {
                "disable" | "enable" => {
                    tx.execute(
                        "UPDATE licenses SET disabled=? WHERE id=?",
                        params![op == "disable", id],
                    )?;
                }
                "note" => {
                    tx.execute("UPDATE licenses SET note=? WHERE id=?", params![note, id])?;
                }
                "extend" => {
                    let n = number(p, "days", 1, 3650)?;
                    check(days > 0, "长期授权无需延期")?;
                    if bound.is_some() {
                        tx.execute(
                            "UPDATE licenses SET expires=? WHERE id=?",
                            params![expires.unwrap_or(t).max(t) + n * DAY, id],
                        )?;
                    } else {
                        tx.execute("UPDATE licenses SET days=days+? WHERE id=?", params![n, id])?;
                    }
                    detail = format!("增加 {n} 天");
                }
                "unbind" | "replace" => {
                    check(kind == "code", "仅正式码支持此操作")?;
                    let c = code();
                    tx.execute(
                        "UPDATE licenses SET digest=?,suffix=? WHERE id=?",
                        params![hash(&c), &c[24..], id],
                    )?;
                    if op == "unbind" {
                        tx.execute("UPDATE licenses SET device=NULL,pub=NULL WHERE id=?", [id])?;
                    }
                    codes.push(c);
                }
                _ => return Err(anyhow!("client:无效操作")),
            }
            tx.execute("UPDATE licenses SET rev=rev+1 WHERE id=?", [id])?;
        }
    }
    tx.execute(
        "INSERT INTO audit(app,license,action,at,detail) VALUES(?,?,?,?,?)",
        params![app, target, op, t, detail],
    )?;
    tx.commit()?;
    Ok(json!({"codes":codes,"ids":ids}))
}
