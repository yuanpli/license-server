use super::*;
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    op: String,
    device: String,
    public_key: String,
    time: i64,
    nonce: String,
    code: Option<String>,
    id: Option<i64>,
    first_open: Option<i64>,
    #[serde(default)]
    metadata: Value,
}
type Row = (
    String,
    i64,
    Option<String>,
    Option<String>,
    Option<i64>,
    bool,
    bool,
    i64,
    i64,
    Option<i64>,
);
pub fn run(s: &Service, app: &str, p: &Value) -> Result<Value> {
    check(valid_id(app), "INVALID_APP")?;
    let t = now();
    let (days, offline, refresh, issue, trial): (i64, i64, i64, bool, bool) =
        s.db.query_row(
            "SELECT days,offline,refresh,issue,trial FROM apps WHERE app=?",
            [app],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?
        .ok_or(anyhow!("client:INVALID_APP"))?;
    let body = p["payload"]
        .as_str()
        .ok_or(anyhow!("client:INVALID_REQUEST"))?;
    let decode = |v: &str| B64.decode(v).map_err(|_| anyhow!("client:INVALID_REQUEST"));
    let req: Request =
        serde_json::from_slice(&decode(body)?).map_err(|_| anyhow!("client:INVALID_REQUEST"))?;
    let Request {
        op,
        device,
        public_key,
        time,
        nonce,
        code,
        id,
        first_open,
        metadata,
    } = req;
    check(t.abs_diff(time) <= 300, "CLOCK_SKEW")?;
    check(
        decode(&device)?.len() == 32 && decode(&nonce)?.len() == 16,
        "INVALID_DEVICE",
    )?;
    let key = UnparsedPublicKey::new(&ED25519, decode(&public_key)?);
    key.verify(
        format!("v1/{app}/request/{body}").as_bytes(),
        &decode(p["signature"].as_str().unwrap_or(""))?,
    )
    .map_err(|_| anyhow!("client:INVALID_PROOF"))?;
    let signing = s.key(app)?;
    let tx = s.db.unchecked_transaction()?;
    tx.execute("DELETE FROM nonces WHERE until<?", [t])?;
    check(
        tx.execute(
            "INSERT OR IGNORE INTO nonces VALUES(?,?,?)",
            params![app, nonce, t + 601],
        )? == 1,
        "REPLAY",
    )?;
    let mut result = json!({"version":1,"op":op,"app":app,"nonce":nonce,"device":device,"public_key":public_key,"time":t,"refresh_hours":refresh});
    let mut event = None;
    let apply = || -> Result<&'static str> {
        let (condition, v) = match op.as_str() {
            "trial" => {
                let found:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM licenses WHERE app=? AND kind='trial' AND device=?)",params![app,device],|r|r.get(0))?;
                if !found {
                    if !trial {
                        return Ok("TRIAL_DISABLED");
                    }
                    let start = first_open.unwrap_or(t).clamp(0, t);
                    tx.execute("INSERT INTO licenses(app,kind,days,note,created,bound,expires,device,pub) VALUES(?,'trial',?,'',?,?,?,?,?)",params![app,days,t,start,start+days*DAY,device,public_key])?;
                    event = Some("trial");
                }
                ("kind='trial' AND device=?", device.clone())
            }
            "activate" => (
                "kind='code' AND digest=?",
                hash(&code.unwrap_or_default().trim().to_ascii_uppercase()),
            ),
            "refresh" => ("id=?", id.unwrap_or(0).to_string()),
            _ => return Err(anyhow!("client:INVALID_OPERATION")),
        };
        let row:Option<Row>=tx.query_row(&format!("SELECT kind,id,device,pub,expires,disabled,converted,rev,days,bound FROM licenses WHERE app=? AND {condition}"),params![app,v],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?,r.get(6)?,r.get(7)?,r.get(8)?,r.get(9)?))).optional()?;
        let Some((kind, id, d, k, mut end, disabled, converted, mut rev, length, bound)) = row
        else {
            return Ok("INVALID_LICENSE");
        };
        result["kind"] = json!(kind);
        if op == "refresh" {
            result["id"] = json!(id);
            result["rev"] = json!(rev);
        }
        if d.is_some() && (d.as_ref() != Some(&device) || k.as_ref() != Some(&public_key)) {
            return Ok(if op == "activate" {
                "DEVICE_LIMIT"
            } else {
                "DEVICE_MISMATCH"
            });
        }
        if d.is_none() && op != "activate" {
            return Ok("UNBOUND");
        }
        result["id"] = json!(id);
        result["rev"] = json!(rev);
        if disabled || converted {
            return Ok("REVOKED");
        }
        if end.is_some_and(|v| v <= t) {
            return Ok("EXPIRED");
        }
        if d.is_none() {
            if !issue {
                return Ok("ACTIVATION_DISABLED");
            }
            let occupied:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM licenses WHERE app=? AND kind='code' AND device=? AND disabled=0 AND (expires IS NULL OR expires>?))",params![app,device,t],|r|r.get(0))?;
            if occupied {
                return Ok("ALREADY_ACTIVE");
            }
            let previous:Option<i64>=tx.query_row("SELECT expires FROM licenses WHERE app=? AND device=? AND kind='trial' AND pub=? AND converted=0 AND disabled=0",params![app,device,public_key],|r|r.get(0)).optional()?;
            if bound.is_none() && length > 0 {
                end = Some(previous.unwrap_or(t).max(t) + length * DAY)
            }
            tx.execute("UPDATE licenses SET device=NULL,pub=NULL,rev=rev+1 WHERE app=? AND device=? AND kind='code'",params![app,device])?;
            tx.execute("INSERT INTO licenses(app,kind,days,note,created,bound,expires,device,pub,converted) VALUES(?,'trial',0,'',?,?,?,?,?,1) ON CONFLICT DO UPDATE SET converted=1,rev=rev+1",params![app,t,t,t,device,public_key])?;
            rev += 1;
            tx.execute("UPDATE licenses SET device=?,pub=?,expires=?,bound=coalesce(bound,?),rev=? WHERE id=?",params![device,public_key,end,t,rev,id])?;
            result["rev"] = json!(rev);
            event = Some("activate");
        }
        result["expires"] = json!(end);
        result["lease_until"] = json!(end.unwrap_or(i64::MAX).min(t + offline * DAY));
        Ok("OK")
    };
    let status = apply()?;
    result["status"] = json!(status);
    if let Some(action) = event {
        tx.execute(
            "INSERT INTO audit(app,license,action,at,detail) VALUES(?,?,?,?,'')",
            params![app, result["id"].as_i64(), action, t],
        )?;
    }
    let payload = B64.encode(serde_json::to_vec(&result)?);
    let signature = B64.encode(
        signing
            .sign(format!("v1/{app}/response/{payload}").as_bytes())
            .as_ref(),
    );
    tx.commit()?;
    if devices::record(&s.db, app, &result, &metadata).is_err() {
        eprintln!("device reporting failed");
    }
    Ok(json!({"payload":payload,"signature":signature}))
}
