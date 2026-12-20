use anyhow::{anyhow, ensure, Result};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
    signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    net::SocketAddr,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
mod admin;
mod backup;
mod devices;
mod security;
mod users;
mod verify;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const DAY: i64 = 86400;
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
fn random(n: usize) -> String {
    let mut b = vec![0; n];
    SystemRandom::new().fill(&mut b).expect("random");
    B64.encode(b)
}
fn hash(s: &str) -> String {
    B64.encode(digest::digest(&digest::SHA256, s.as_bytes()))
}
fn private(path: &std::path::Path, data: &[u8]) -> Result<()> {
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}
struct Service {
    db: Connection,
    root: PathBuf,
    dir: PathBuf,
    security: Connection,
    maintenance: bool,
    sessions: HashMap<String, security::Session>,
    limits: HashMap<String, (i64, i64)>,
}
type Shared = Arc<Mutex<Service>>;
fn load_key(dir: &std::path::Path, app: &str) -> Result<Ed25519KeyPair> {
    Ed25519KeyPair::from_pkcs8(&fs::read(dir.join(format!("app-{app}.key")))?)
        .map_err(|_| anyhow!("invalid key"))
}
impl Service {
    fn key(&self, app: &str) -> Result<Ed25519KeyPair> {
        load_key(&self.dir, app)
    }
    fn allowed(&mut self, id: String, n: i64) -> bool {
        let t = now() / 60;
        if self.limits.len() > 10000 {
            self.limits.retain(|_, v| v.0 == t);
            if self.limits.len() > 10000 {
                return false;
            }
        }
        let v = self.limits.entry(id).or_insert((t, 0));
        if v.0 != t {
            *v = (t, 0)
        }
        v.1 += 1;
        v.1 <= n
    }
}
fn err(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"error":code}))).into_response()
}
fn serve(result: Result<Value>) -> Response {
    match result {
        Ok(v) => Json(v).into_response(),
        Err(e) => {
            let msg = e.to_string();
            if let Some(code) = msg.strip_prefix("client:") {
                err(StatusCode::BAD_REQUEST, code)
            } else {
                eprintln!("operation failed: {e}");
                err(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR")
            }
        }
    }
}
fn check(ok: bool, msg: &str) -> Result<()> {
    ensure!(ok, "client:{msg}");
    Ok(())
}
fn valid_id(s: &str) -> bool {
    (2..=48).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}
fn session_id(h: &HeaderMap) -> String {
    hash(
        h.get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or(""),
    )
}
async fn manage(
    State(s): State<Shared>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    h: HeaderMap,
    Json(p): Json<Value>,
) -> Response {
    tokio::task::spawn_blocking(move || {
        let mut s = s.lock().unwrap();
        let t = now();
        s.sessions.retain(|_, v| v.until > t);
        if p["op"] == "login" {
            if !s.allowed(format!("login{}", addr.ip()), 10) {
                return err(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMIT");
            }
            return security::login(&mut s, &p);
        }
        let token = session_id(&h);
        let Some(security::Identity {
            name: actor,
            role,
            apps,
            mfa,
        }) = security::identity(&s, &token)
        else {
            return err(StatusCode::UNAUTHORIZED, "LOGIN_REQUIRED");
        };
        let op = p["op"].as_str().unwrap_or("");
        if op == "logout" {
            s.sessions.remove(&token);
            security::audit(&s.security, &actor, "logout", "ok");
            return Json(json!({})).into_response();
        }
        if s.maintenance {
            return err(StatusCode::SERVICE_UNAVAILABLE, "MAINTENANCE");
        }
        if matches!(op, "mfa_begin" | "mfa_confirm" | "mfa_disable") {
            if !s.allowed(format!("mfa:{actor}"), 10) {
                return err(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMIT");
            }
            let result = security::mfa(&mut s, &token, &actor, op, &p);
            security::audit(
                &s.security,
                &actor,
                op,
                if result.is_ok() { "ok" } else { "failed" },
            );
            return serve(result);
        }
        if op == "users" || op.starts_with("user_") {
            if role != "owner" {
                security::audit(&s.security, &actor, "users", "denied");
                return err(StatusCode::FORBIDDEN, "FORBIDDEN");
            }
            if op == "users" {
                return serve(users::list(&s.security));
            }
            if !s.allowed(format!("users:{actor}"), 30) {
                return err(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMIT");
            }
            return users::change(&mut s, &actor, op, &p);
        }
        let read = matches!(op, "list" | "devices" | "device" | "licenses");
        let app = p["app"].as_str().unwrap_or("");
        let in_scope = apps
            .as_ref()
            .is_none_or(|ids| ids.iter().any(|id| id == app));
        let allowed = match op {
            "create" => matches!(role.as_str(), "owner" | "admin") && apps.is_none(),
            "edit" => matches!(role.as_str(), "owner" | "admin") && in_scope,
            "generate" | "disable" | "enable" | "note" | "extend" | "replace" | "unbind" => {
                matches!(role.as_str(), "owner" | "admin" | "operator") && in_scope
            }
            _ => read && (app.is_empty() || in_scope),
        };
        if !allowed {
            security::audit(&s.security, &actor, "permission", "denied");
            return err(StatusCode::FORBIDDEN, "FORBIDDEN");
        }
        if read {
            let dir = s.dir.clone();
            drop(s);
            let mut result = admin::read(&dir, &p, apps.as_deref());
            if op == "list" {
                if let Ok(v) = &mut result {
                    v["mfa"] = json!(mfa);
                    v["all_apps"] = json!(apps.is_none());
                    v["username"] = json!(actor);
                    v["role"] = json!(role);
                    v["version"] = json!(VERSION);
                }
            }
            return serve(result);
        }
        let result = admin::run(&s, &p);
        let action = match op {
            "create" | "edit" | "generate" | "disable" | "enable" | "note" | "extend"
            | "replace" | "unbind" => op,
            _ => "unknown",
        };
        security::audit(
            &s.security,
            &actor,
            action,
            if result.is_ok() { "ok" } else { "failed" },
        );
        drop(s);
        serve(result)
    })
    .await
    .unwrap_or_else(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"))
}
async fn verify_api(
    State(s): State<Shared>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Path(app): Path<String>,
    Json(p): Json<Value>,
) -> Response {
    tokio::task::spawn_blocking(move || {
        let mut s = s.lock().unwrap();
        if s.maintenance {
            return err(StatusCode::SERVICE_UNAVAILABLE, "MAINTENANCE");
        }
        if !s.allowed(format!("verify{}", addr.ip()), 600) {
            return err(StatusCode::TOO_MANY_REQUESTS, "RATE_LIMIT");
        }
        serve(verify::run(&s, &app, &p))
    })
    .await
    .unwrap_or_else(|_| err(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"))
}
async fn headers(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let mut r = next.run(req).await;
    for(k,v)in [("cache-control","no-store"),("x-content-type-options","nosniff"),("content-security-policy","default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")] {r.headers_mut().insert(k,v.parse().unwrap());}
    r
}
#[tokio::main]
async fn main() -> Result<()> {
    let dir = PathBuf::from(std::env::var_os("LICENSE_DATA").unwrap_or_else(|| "data".into()));
    let file = dir.join("admin.key");
    if std::env::args().nth(1).as_deref() == Some("init") {
        if !dir.exists() {
            fs::create_dir_all(&dir)?;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        private(&file, random(32).as_bytes())?;
        println!(
            "Admin key saved to {}. Keep it private. / 管理员密钥已写入该文件，请妥善保管。",
            file.display()
        );
        return Ok(());
    }
    ensure!(
        fs::metadata(&dir)?.permissions().mode() & 0o077 == 0,
        "Data directory permissions must be 0700 / 授权数据目录权限应为 0700"
    );
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("account") => return security::command(&dir, &args[1..]),
        Some("backup" | "drill" | "prune") => return backup::command(&dir, &args),
        Some(_) => return Err(anyhow!("unknown command")),
        None => {}
    }
    let secret = fs::read_to_string(file)?;
    ensure!(secret.trim().len() >= 40, "invalid admin.key");
    let root = dir;
    let dir = backup::active_dir(&root)?;
    let db = Connection::open(dir.join("license.db"))?;
    db.execute_batch(include_str!("schema.sql"))?;
    let state = Arc::new(Mutex::new(Service {
        db,
        security: security::open(&root)?,
        root,
        dir,
        maintenance: false,
        sessions: HashMap::new(),
        limits: HashMap::new(),
    }));
    let admin = Router::new()
        .route(
            "/",
            get(|| async { Html(include_str!("../web/index.html")) }),
        )
        .route(
            "/app.css",
            get(|| async {
                (
                    [("content-type", "text/css")],
                    include_str!("../web/app.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [("content-type", "text/javascript")],
                    include_str!("../web/app.js"),
                )
            }),
        )
        .route(
            "/i18n.js",
            get(|| async {
                (
                    [("content-type", "text/javascript")],
                    include_str!("../web/i18n.js"),
                )
            }),
        )
        .route("/healthz", get(|State(s):State<Shared>|async move {
            let Ok(s)=s.try_lock() else {return err(StatusCode::SERVICE_UNAVAILABLE,"BUSY")};
            if s.maintenance || s.db.query_row("SELECT 1 FROM apps LIMIT 1",[],|_|Ok(())).optional().is_err(){return err(StatusCode::SERVICE_UNAVAILABLE,"NOT_READY");}
            Json(json!({"status":"ok","version":VERSION,"build":option_env!("BUILD_REVISION").unwrap_or("local")})).into_response()
        }))
        .route("/admin", post(manage))
        .route("/admin/backup", post(backup::handle))
        .with_state(state.clone());
    let api = Router::new()
        .route("/v1/apps/{app}/verify", post(verify_api))
        .with_state(state);
    let listen = |k: &str, default: &str| std::env::var(k).unwrap_or_else(|_| default.into());
    let a = tokio::net::TcpListener::bind(listen("ADMIN_ADDR", "127.0.0.1:9081")).await?;
    let b = tokio::net::TcpListener::bind(listen("API_ADDR", "127.0.0.1:9080")).await?;
    println!(
        "Console http://{}   API http://{}",
        a.local_addr()?,
        b.local_addr()?
    );
    let routes = |r: Router| {
        r.layer(DefaultBodyLimit::max(16384))
            .layer(axum::middleware::from_fn(headers))
            .into_make_service_with_connect_info::<SocketAddr>()
    };
    tokio::select! {r=axum::serve(a,routes(admin))=>r?,r=axum::serve(b,routes(api))=>r?,_=tokio::signal::ctrl_c()=>{}}
    Ok(())
}
