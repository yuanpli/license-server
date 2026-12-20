use super::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Policy {
    versions: bool,
    basic: bool,
    environment: bool,
    hardware: bool,
    diagnostics: bool,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            versions: true,
            basic: true,
            environment: false,
            hardware: false,
            diagnostics: true,
        }
    }
}
pub fn policy(db: &Connection, app: &str) -> Result<Policy> {
    Ok(db
        .query_row(
            "SELECT versions,basic,environment,hardware,diagnostics FROM device_policy WHERE app=?",
            [app],
            |r| {
                Ok(Policy {
                    versions: r.get(0)?,
                    basic: r.get(1)?,
                    environment: r.get(2)?,
                    hardware: r.get(3)?,
                    diagnostics: r.get(4)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}
pub fn save_policy(db: &Connection, app: &str, p: &Value) -> Result<()> {
    if p.is_null() {
        return Ok(());
    }
    let v: Policy =
        serde_json::from_value(p.clone()).map_err(|_| anyhow!("client:无效的设备策略"))?;
    db.execute(
        "INSERT OR REPLACE INTO device_policy VALUES(?,?,?,?,?,?)",
        params![
            app,
            v.versions,
            v.basic,
            v.environment,
            v.hardware,
            v.diagnostics
        ],
    )?;
    for (on, group) in [
        (v.versions, "version"),
        (v.basic, "basic"),
        (v.hardware, "hardware"),
        (v.environment, "environment"),
    ] {
        if !on {
            db.execute(
                "UPDATE devices SET info=json_remove(info,?) WHERE app=?",
                params![format!("$.{group}"), app],
            )?;
        }
    }
    if !v.versions {
        db.execute(
            "DELETE FROM device_versions WHERE owner IN (SELECT id FROM devices WHERE app=?)",
            [app],
        )?;
    }
    if !v.diagnostics {
        db.execute(
            "DELETE FROM verification_errors WHERE owner IN (SELECT id FROM devices WHERE app=?)",
            [app],
        )?;
        db.execute(
            "UPDATE devices SET failures=0,consecutive=0,last_status=NULL WHERE app=?",
            [app],
        )?;
    }
    Ok(())
}
fn fields(sources: &[&Value], names: &[&str]) -> Value {
    let mut out = json!({});
    for &name in names {
        let Some(v) = sources.iter().find_map(|s| s.get(name)) else {
            continue;
        };
        let valid = match name {
            "proxy_enabled" | "virtualized" => v.is_boolean(),
            "cpu_cores" => v.as_u64().is_some_and(|x| (1..=4096).contains(&x)),
            "platform" => matches!(
                v.as_str(),
                Some("nas" | "mobile" | "desktop" | "mini_program" | "extension" | "web" | "other")
            ),
            _ => v.as_str().is_some_and(|x| {
                !x.trim().is_empty()
                    && x.len() <= 96
                    && x.chars()
                        .all(|c| c.is_alphanumeric() || " ._-+()/,:".contains(c))
            }),
        };
        if valid {
            out[name] = v.clone()
        }
    }
    out
}
fn sanitize(m: &Value, p: &Policy) -> Value {
    let mut out = json!({});
    let d = &m["device_info"];
    let ext = &m["platform_info"];
    if p.versions {
        out["version"] = fields(
            &[m],
            &[
                "app_version",
                "build_number",
                "release_channel",
                "sdk_version",
                "install_channel",
            ],
        )
    }
    if p.basic {
        out["basic"] = fields(
            &[m, d, ext],
            &[
                "platform",
                "device_type",
                "manufacturer",
                "model",
                "os_name",
                "os_version",
                "os_build",
                "architecture",
                "deployment",
                "runtime",
                "runtime_version",
                "browser",
                "browser_version",
                "manifest_version",
                "host",
                "host_version",
                "base_library",
                "distribution",
            ],
        )
    }
    if p.hardware {
        out["hardware"] = fields(
            &[d, ext],
            &["cpu_model", "cpu_cores", "memory_bucket", "virtualized"],
        )
    }
    if p.environment {
        out["environment"] = fields(
            &[&m["environment"], ext],
            &["timezone", "locale", "app_language", "proxy_enabled"],
        )
    }
    out
}

// Optional reporting cannot grant access or invalidate a successful license request.
pub fn record(db: &Connection, app: &str, result: &Value, m: &Value) -> Result<()> {
    let t = result["time"].as_i64().unwrap();
    let device = result["device"].as_str().unwrap();
    let status = result["status"].as_str().unwrap();
    let success = status == "OK";
    let tx = db.unchecked_transaction()?;
    // A self-signed claim to another device's digest must never update its history.
    let owns: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM licenses WHERE app=? AND device=? AND pub=? AND converted=0)",
        params![app, device, result["public_key"].as_str()],
        |r| r.get(0),
    )?;
    if !owns {
        return Ok(());
    }
    let p = policy(&tx, app)?;
    let fail = !success && p.diagnostics;
    let id:i64=tx.query_row("INSERT INTO devices(app,device,first_seen,last_seen,verified,checks,failures,consecutive,last_status)
 VALUES(?1,?2,?3,?3,?4,1,?5,?5,?6)
 ON CONFLICT(app,device) DO UPDATE SET last_seen=?3,verified=coalesce(?4,verified),checks=checks+1,
 failures=failures+?5,consecutive=CASE WHEN ?5 THEN consecutive+1 ELSE 0 END,last_status=?6 RETURNING id",
 params![app,device,t,success.then_some(t),fail,p.diagnostics.then_some(status)],|r|r.get(0))?;
    if fail {
        tx.execute("INSERT INTO verification_errors VALUES(?,?,?,?,1) ON CONFLICT(owner,day,code) DO UPDATE SET at=excluded.at,count=count+1",params![id,t/DAY,status,t])?;
    }
    tx.execute(
        "DELETE FROM verification_errors WHERE at<=?",
        [t - 30 * DAY],
    )?;
    if m["consent"] == false {
        tx.execute("UPDATE devices SET info='{}' WHERE id=?", [id])?;
        tx.execute("DELETE FROM device_versions WHERE owner=?", [id])?;
    } else if success && m["metadata_version"] == 1 && m["consent"] == true {
        let info = sanitize(m, &p);
        if let Some(version) = info["version"]["app_version"].as_str() {
            let build = info["version"]["build_number"].as_str().unwrap_or("");
            tx.execute("INSERT INTO device_versions(owner,version,build,at)
 SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM device_versions WHERE id=(SELECT max(id) FROM device_versions WHERE owner=?1) AND version=?2 AND build=?3)",params![id,version,build,t])?;

            tx.execute("DELETE FROM device_versions WHERE owner=?1 AND id <= (SELECT id FROM device_versions WHERE owner=?1 ORDER BY id DESC LIMIT 1 OFFSET 30)",[id])?;
        }
        tx.execute(
            "UPDATE devices SET info=? WHERE id=?",
            params![info.to_string(), id],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn query(db: &Connection, p: &Value) -> Result<Value> {
    let app = p["app"].as_str().unwrap_or("");
    let detail = p["op"] == "device";
    let id = p["id"].as_i64().unwrap_or(0);
    if detail {
        check(id > 0 && valid_id(app), "请指定应用和设备")?
    }
    let mut stmt=db.prepare("SELECT d.id,d.app,substr(d.device,-8),d.first_seen,d.last_seen,d.verified,d.checks,d.failures,d.consecutive,d.last_status,d.info,l.id,l.kind,l.expires,l.disabled
 FROM devices d LEFT JOIN licenses l ON l.app=d.app AND l.device=d.device AND l.converted=0
 WHERE (?1='' OR d.app=?1) AND (?2=0 OR d.id=?2)
 AND (?3='' OR json_extract(d.info,'$.basic.platform')=?3)
 AND (?4='' OR instr(lower(d.info||' '||substr(d.device,-8)||' '||d.app||' #'||coalesce(l.id,'')),lower(?4))>0)
 AND (?5='' OR (?5='error' AND d.consecutive>0) OR (?5='ok' AND d.last_status='OK') OR (?5='unknown' AND d.last_status IS NULL))
 ORDER BY d.last_seen DESC,d.id DESC LIMIT 13 OFFSET ?6")?;
    let offset = p["page"].as_i64().unwrap_or(0).clamp(0, 1_000_000) * 12;
    let field = |k: &str| p[k].as_str().unwrap_or("");
    let mut items=stmt.query_map(params![app,id,field("platform"),field("query"),field("status"),offset],|r|{
 let info=serde_json::from_str::<Value>(&r.get::<_,String>(10)?).unwrap_or_default();
 Ok(json!({"id":r.get::<_,i64>(0)?,"app":r.get::<_,String>(1)?,"suffix":r.get::<_,String>(2)?,"first":r.get::<_,i64>(3)?,"seen":r.get::<_,Option<i64>>(4)?,"verified":r.get::<_,Option<i64>>(5)?,"checks":r.get::<_,i64>(6)?,"failures":r.get::<_,i64>(7)?,"consecutive":r.get::<_,i64>(8)?,"status":r.get::<_,Option<String>>(9)?,"info":info,"license":r.get::<_,Option<i64>>(11)?,"kind":r.get::<_,Option<String>>(12)?,"expires":r.get::<_,Option<i64>>(13)?,"disabled":r.get::<_,Option<bool>>(14)?}))
 })?.collect::<rusqlite::Result<Vec<_>>>()?;
    if detail {
        let mut item = items.pop().ok_or(anyhow!("client:未找到设备"))?;
        let mut versions = db.prepare(
            "SELECT version,build,at FROM device_versions WHERE owner=? ORDER BY id DESC LIMIT 30",
        )?;
        item["versions"]=json!(versions.query_map([id],|r|Ok(json!({"version":r.get::<_,String>(0)?,"build":r.get::<_,String>(1)?,"at":r.get::<_,i64>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?);
        let mut errors=db.prepare("SELECT code,sum(count),max(at) FROM verification_errors WHERE owner=? AND at>? GROUP BY code ORDER BY max(at) DESC")?;
        item["errors"]=json!(errors.query_map(params![id,now()-30*DAY],|r|Ok(json!({"code":r.get::<_,String>(0)?,"count":r.get::<_,i64>(1)?,"at":r.get::<_,i64>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?);
        return Ok(item);
    }
    let more = items.len() > 12;
    items.truncate(12);
    Ok(json!({"devices":items,"more":more}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrates_bound_devices_once_without_guessing_activity() -> Result<()> {
        let db = Connection::open_in_memory()?;
        let schema = include_str!("schema.sql");
        db.execute_batch(schema.split_once("BEGIN IMMEDIATE;").unwrap().0)?;
        db.execute_batch(
            "INSERT INTO apps VALUES ('aa','A',7,7,24,1,1,1),('bb','B',7,7,24,1,1,1);
 INSERT INTO licenses(app,kind,days,note,created,bound,device,pub,converted) VALUES
 ('aa','trial',7,'',20,20,'abcdefgh','key',1),
 ('aa','code',7,'',10,30,'abcdefgh','key',0),
 ('bb','trial',7,'',40,40,'abcdefgh','key2',0),
 ('bb','code',7,'',10,NULL,NULL,NULL,0);",
        )?;
        db.execute_batch(schema)?;
        db.execute_batch(schema)?;
        let all = query(&db, &json!({"op":"devices"}))?;
        assert_eq!(all["devices"].as_array().unwrap().len(), 2);
        let a = query(&db, &json!({"op":"devices","app":"aa"}))?;
        let d = &a["devices"][0];
        assert_eq!(d["first"], 20);
        assert_eq!(d["license"], 2);
        assert_eq!(d["checks"], 0);
        assert!(d["verified"].is_null());
        Ok(())
    }
    #[test]
    fn drops_unlisted_fields_and_wrong_types() {
        let m = json!({"app_version":"<script>","device_info":{"serial":"secret","model":"x".repeat(100)},"platform":"nas","platform_info":{"cpu_cores":"text","host_version":"8.0","proxy_enabled":true}});
        let clean = sanitize(&m, &Policy::default());
        assert_eq!(
            clean,
            json!({"basic":{"platform":"nas","host_version":"8.0"},"version":{}})
        );
    }
}
