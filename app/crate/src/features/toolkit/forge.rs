// Tool Forge (toolkit/forge): tools the person — or an agent, as a draft —
// writes. A version is immutable code + manifest in
// `<data>/forge/<user>/<name>/<version>/` (the DB, 0005_forge, is the index
// and the lifecycle): draft → tests run → the person approves it typing
// `name@version` → active. Active tools reach Pi and the relays as
// `forge.<name>`, gated with scope `forge` at the version's risk, and run in a
// bubblewrap sandbox (Linux): no network unless allowed, the workspace only
// if allowed, read-only unless allowed. Without bubblewrap nothing runs.
//
// A handler reads its arguments as JSON on stdin and prints one JSON object.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use sqlx::SqlitePool;
use tokio::io::AsyncWriteExt;

use crate::core::{now_ms, paths};
use crate::features::scratchpad::runs;
use crate::tools::schema;

pub const PERMISSIONS: [&str; 3] = ["workspace:read", "workspace:write", "network"];
const LANGUAGES: [(&str, &str); 3] = [("python", "py"), ("js", "js"), ("sh", "sh")];
const MAX_CODE: usize = 120_000;
const MAX_OUTPUT: usize = 1_000_000;

#[derive(thiserror::Error, Debug)]
pub enum ForgeError {
    #[error("forge.invalid: {0}")]
    Invalid(String),
    #[error("forge.exists")]
    Exists,
    #[error("forge.not_found")]
    NotFound,
    #[error("forge.no_sandbox")]
    NoSandbox,
    #[error("forge.not_tested")]
    NotTested,
    #[error("forge.bad_confirmation")]
    BadConfirmation,
    #[error("forge.io: {0}")]
    Io(String),
    #[error(transparent)]
    Db(#[from] sqlx::Error),
}

fn invalid(why: &str) -> ForgeError {
    ForgeError::Invalid(why.into())
}

fn minimum_risk(permissions: &[String]) -> &'static str {
    if permissions
        .iter()
        .any(|p| p == "workspace:write" || p == "network")
    {
        "high"
    } else if permissions.iter().any(|p| p == "workspace:read") {
        "medium"
    } else {
        "low"
    }
}

fn rank(risk: &str) -> u8 {
    match risk {
        "high" => 2,
        "medium" => 1,
        _ => 0,
    }
}

/// The manifest as stored: checked, its risk never below what its permissions need.
pub fn validate(raw: &Value) -> Result<Value, ForgeError> {
    let name = raw["name"].as_str().unwrap_or_default();
    let ok_name = name.strip_prefix("forge.").is_some_and(|n| {
        (3..=48).contains(&n.len())
            && n.starts_with(|c: char| c.is_ascii_lowercase())
            && n.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    });
    if !ok_name {
        return Err(invalid("name: forge.<a-z0-9_>, 3 to 48 characters"));
    }
    let version = raw["version"].as_str().unwrap_or_default();
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3
        || !parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(invalid("version: MAJOR.MINOR.PATCH"));
    }
    let description = raw["description"].as_str().unwrap_or_default().trim();
    if description.chars().count() < 12 {
        return Err(invalid(
            "description: say what it does (12 characters or more)",
        ));
    }
    let input_schema = &raw["input_schema"];
    if input_schema["type"] != "object" {
        return Err(invalid("input_schema: a JSON schema of type object"));
    }
    let tests = raw["tests"]
        .as_array()
        .filter(|t| !t.is_empty())
        .ok_or_else(|| invalid("tests: at least one {input, expect}"))?;
    if tests.iter().any(|t| !t["input"].is_object()) {
        return Err(invalid("tests[].input: an object"));
    }
    let mut permissions: Vec<String> = raw["permissions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| p.as_str().map(str::to_owned))
        .collect();
    permissions.sort();
    permissions.dedup();
    if let Some(bad) = permissions
        .iter()
        .find(|p| !PERMISSIONS.contains(&p.as_str()))
    {
        return Err(ForgeError::Invalid(format!("permissions: unknown {bad}")));
    }
    let language = raw["language"].as_str().unwrap_or("python");
    if !LANGUAGES.iter().any(|(l, _)| *l == language) {
        return Err(invalid("language: python, js or sh"));
    }
    let declared = raw["risk"].as_str().unwrap_or("low");
    if rank(declared) == 0 && declared != "low" {
        return Err(invalid("risk: low, medium or high"));
    }
    let minimum = minimum_risk(&permissions);
    let risk = if rank(declared) >= rank(minimum) {
        declared
    } else {
        minimum
    };
    let timeout = raw["timeout"].as_i64().unwrap_or(15).clamp(1, 120);
    Ok(json!({
        "name": name, "version": version, "description": description, "input_schema": input_schema,
        "permissions": permissions, "risk": risk, "requires_approval": risk == "high" || raw["requires_approval"] == true,
        "timeout": timeout, "tests": tests, "language": language,
    }))
}

fn root(user_id: i64) -> PathBuf {
    paths::data_dir().join("forge").join(user_id.to_string())
}

fn handler_file(dir: &Path, manifest: &Value) -> PathBuf {
    let ext = LANGUAGES
        .iter()
        .find(|(l, _)| Some(*l) == manifest["language"].as_str())
        .map_or("py", |(_, e)| e);
    dir.join(format!("handler.{ext}"))
}

fn hash(manifest: &Value, code: &str) -> String {
    crate::core::sessions::hash_token(&format!("{manifest}\n{code}"))
}

/// A new version (a draft). Returns its id.
pub async fn create(
    db: &SqlitePool,
    user_id: i64,
    session_id: &str,
    raw: &Value,
    code: &str,
) -> Result<String, ForgeError> {
    let manifest = validate(raw)?;
    if code.trim().is_empty() || code.len() > MAX_CODE {
        return Err(invalid("code: empty or over 120 KB"));
    }
    let name = manifest["name"].as_str().unwrap();
    let version = manifest["version"].as_str().unwrap();
    let dir = root(user_id).join(name).join(version);
    if dir.exists() {
        return Err(ForgeError::Exists);
    }
    std::fs::create_dir_all(&dir).map_err(|e| ForgeError::Io(e.to_string()))?;
    std::fs::write(handler_file(&dir, &manifest), code)
        .map_err(|e| ForgeError::Io(e.to_string()))?;
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec_pretty(&manifest).unwrap_or_default(),
    )
    .map_err(|e| ForgeError::Io(e.to_string()))?;
    let now = now_ms();
    let mut tx = db.begin().await?;
    sqlx::query("INSERT INTO forge_packages (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, name) DO UPDATE SET updated_at = excluded.updated_at")
        .bind(uuid::Uuid::new_v4().to_string()).bind(user_id).bind(name).bind(now).bind(now).execute(&mut *tx).await?;
    let id = uuid::Uuid::new_v4().to_string();
    let inserted = sqlx::query(
        "INSERT INTO forge_versions (id, package_id, version, hash, path, description, permissions, risk, requires_approval, timeout_s, created_by_session_id, created_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM forge_packages WHERE user_id = ? AND name = ?",
    )
    .bind(&id).bind(version).bind(hash(&manifest, code)).bind(dir.display().to_string())
    .bind(manifest["description"].as_str()).bind(manifest["permissions"].to_string()).bind(manifest["risk"].as_str())
    .bind(manifest["requires_approval"] == true).bind(manifest["timeout"].as_i64()).bind(session_id).bind(now)
    .bind(user_id).bind(name)
    .execute(&mut *tx)
    .await;
    match inserted {
        Ok(_) => tx.commit().await?,
        Err(err) => {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(if err.to_string().contains("UNIQUE") {
                ForgeError::Exists
            } else {
                err.into()
            });
        }
    }
    Ok(id)
}

/// The version's folder and manifest, if it is the person's.
async fn load(
    db: &SqlitePool,
    user_id: i64,
    version_id: &str,
) -> Result<(PathBuf, Value, String), ForgeError> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT v.path, v.status FROM forge_versions v JOIN forge_packages p ON p.id = v.package_id WHERE v.id = ? AND p.user_id = ?",
    )
    .bind(version_id).bind(user_id).fetch_optional(db).await?;
    let (dir, status) = row.ok_or(ForgeError::NotFound)?;
    let dir = PathBuf::from(dir);
    let manifest = serde_json::from_slice(
        &std::fs::read(dir.join("manifest.json")).map_err(|e| ForgeError::Io(e.to_string()))?,
    )
    .map_err(|e| ForgeError::Io(e.to_string()))?;
    Ok((dir, manifest, status))
}

pub fn sandbox_available() -> bool {
    cfg!(target_os = "linux") && crate::core::discovery::find_binary("bwrap", &[]).is_some()
}

/// Runs a handler in bubblewrap with what its permissions allow.
pub async fn execute(
    dir: &Path,
    manifest: &Value,
    workspace: &Path,
    args: &Value,
) -> Result<Value, String> {
    let bwrap = crate::core::discovery::find_binary("bwrap", &[])
        .filter(|_| cfg!(target_os = "linux"))
        .ok_or("forge.no_sandbox")?;
    let language = manifest["language"].as_str().unwrap_or("python");
    let (program, prog_args) = runs::interpreter(language).ok_or("forge.no_interpreter")?;
    let perms: Vec<&str> = manifest["permissions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| p.as_str())
        .collect();
    let mut cmd = tokio::process::Command::new(bwrap);
    cmd.args([
        "--die-with-parent",
        "--new-session",
        "--unshare-pid",
        "--unshare-ipc",
        "--unshare-uts",
        "--clearenv",
    ]);
    if !perms.contains(&"network") {
        cmd.arg("--unshare-net");
    }
    for system in [
        "/usr",
        "/lib",
        "/lib64",
        "/bin",
        "/etc/alternatives",
        "/etc/ssl",
        "/etc/resolv.conf",
    ] {
        if Path::new(system).exists() {
            cmd.args(["--ro-bind", system, system]);
        }
    }
    // An interpreter outside /usr (nvm, bun...) is bound read-only where it is.
    if let Some(home) = program
        .parent()
        .and_then(Path::parent)
        .filter(|p| !p.starts_with("/usr") && !p.starts_with("/bin"))
    {
        cmd.arg("--ro-bind").arg(home).arg(home);
    }
    cmd.args(["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"])
        .arg("--ro-bind")
        .arg(dir)
        .arg("/tool");
    if perms.contains(&"workspace:write") {
        cmd.arg("--bind").arg(workspace).arg("/workspace");
    } else if perms.contains(&"workspace:read") {
        cmd.arg("--ro-bind").arg(workspace).arg("/workspace");
    }
    let handler = handler_file(Path::new("/tool"), manifest);
    cmd.args([
        "--chdir",
        "/tool",
        "--setenv",
        "PATH",
        "/usr/bin:/bin",
        "--setenv",
        "LANG",
        "C.UTF-8",
        "--setenv",
        "VESPER_FORGE",
        "1",
    ]);
    if perms.iter().any(|p| p.starts_with("workspace")) {
        cmd.args(["--setenv", "VESPER_WORKSPACE", "/workspace"]);
    }
    // The handler is the program's file argument; its arguments come on stdin.
    let file_args: Vec<&str> = prog_args
        .iter()
        .copied()
        .filter(|a| *a != "-" && *a != "-s")
        .collect();
    cmd.arg(&program)
        .args(&file_args)
        .arg(&handler)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("forge.spawn_failed: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(args.to_string().as_bytes()).await;
    }
    let timeout = Duration::from_secs(manifest["timeout"].as_u64().unwrap_or(15));
    let started = Instant::now();
    let out = tokio::time::timeout(timeout, child.wait_with_output())
        .await
        .map_err(|_| "forge.timeout".to_owned())?
        .map_err(|e| e.to_string())?;
    if out.stdout.len() > MAX_OUTPUT {
        return Err("forge.output_too_large".into());
    }
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!(
            "forge.failed: {}",
            err.trim().chars().take(2000).collect::<String>()
        ));
    }
    let mut result: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| "forge.not_json: print one JSON object".to_owned())?;
    if !result.is_object() {
        return Err("forge.not_json: print one JSON object".into());
    }
    result["forge"] = json!({ "name": manifest["name"], "version": manifest["version"], "duration_ms": started.elapsed().as_millis() as u64 });
    Ok(result)
}

/// `expect` matches when each of its keys (deeply) is in the answer.
pub fn partial_match(actual: &Value, expected: &Value) -> bool {
    match expected {
        Value::Object(e) => actual.as_object().is_some_and(|a| {
            e.iter()
                .all(|(k, v)| a.get(k).is_some_and(|x| partial_match(x, v)))
        }),
        Value::Array(e) => actual.as_array().is_some_and(|a| {
            a.len() == e.len() && a.iter().zip(e).all(|(x, y)| partial_match(x, y))
        }),
        other => actual == other,
    }
}

/// Runs every test in the sandbox; the version becomes `tested` or `failed`.
pub async fn test(
    db: &SqlitePool,
    user_id: i64,
    version_id: &str,
    workspace: &Path,
) -> Result<Value, ForgeError> {
    if !sandbox_available() {
        return Err(ForgeError::NoSandbox);
    }
    let (dir, manifest, _) = load(db, user_id, version_id).await?;
    let mut cases = vec![];
    let mut passed = true;
    for (i, case) in manifest["tests"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let input = &case["input"];
        let valid = schema::validate(&manifest["input_schema"], input, "input").err();
        let outcome = if let Some(why) = valid {
            Err(why)
        } else {
            execute(&dir, &manifest, workspace, input).await
        };
        let ok = match (&outcome, case.get("expect")) {
            (Ok(answer), Some(expect)) => partial_match(answer, expect),
            (Ok(answer), None) => answer["ok"] != false,
            (Err(_), _) => false,
        };
        passed &= ok;
        cases.push(json!({ "case": i, "ok": ok, "answer": outcome.as_ref().ok(), "error": outcome.as_ref().err() }));
    }
    let report = json!({ "passed": passed, "cases": cases, "at": now_ms() });
    sqlx::query("UPDATE forge_versions SET status = ?, test_report = ? WHERE id = ? AND status IN ('draft', 'tested', 'failed')")
        .bind(if passed { "tested" } else { "failed" }).bind(report.to_string()).bind(version_id).execute(db).await?;
    Ok(report)
}

/// The person approves a tested version by typing `name@version`, and it becomes the active one.
pub async fn approve(
    db: &SqlitePool,
    user_id: i64,
    session_id: &str,
    version_id: &str,
    confirmation: &str,
) -> Result<(), ForgeError> {
    let (_, manifest, status) = load(db, user_id, version_id).await?;
    if status != "tested" {
        return Err(ForgeError::NotTested);
    }
    if confirmation
        != format!(
            "{}@{}",
            manifest["name"].as_str().unwrap_or(""),
            manifest["version"].as_str().unwrap_or("")
        )
    {
        return Err(ForgeError::BadConfirmation);
    }
    let mut tx = db.begin().await?;
    sqlx::query("UPDATE forge_versions SET status = 'approved', approved_at = ?, approved_by_session_id = ? WHERE id = ?")
        .bind(now_ms()).bind(session_id).bind(version_id).execute(&mut *tx).await?;
    sqlx::query("UPDATE forge_packages SET active_version_id = ?, updated_at = ? WHERE id = (SELECT package_id FROM forge_versions WHERE id = ?)")
        .bind(version_id).bind(now_ms()).bind(version_id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Retires a version (the active one stops being active: a trigger).
pub async fn retire(db: &SqlitePool, user_id: i64, version_id: &str) -> Result<(), ForgeError> {
    load(db, user_id, version_id).await?;
    sqlx::query("UPDATE forge_versions SET status = 'retired' WHERE id = ?")
        .bind(version_id)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn list(db: &SqlitePool, user_id: i64) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String, Option<String>, String, String, String, String, String, bool, i64, String, Option<String>, i64)> = sqlx::query_as(
        "SELECT p.id, p.name, p.active_version_id, v.id, v.version, v.description, v.permissions, v.risk, v.requires_approval, v.timeout_s, v.status, v.test_report, v.created_at
         FROM forge_packages p JOIN forge_versions v ON v.package_id = p.id WHERE p.user_id = ? ORDER BY p.name, v.created_at DESC",
    )
    .bind(user_id).fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .map(|(pid, name, active, vid, version, description, perms, risk, approval, timeout, status, report, at)| {
            json!({ "package_id": pid, "name": name, "id": vid, "version": version, "description": description,
                "permissions": serde_json::from_str::<Value>(&perms).unwrap_or_default(), "risk": risk, "requires_approval": approval,
                "timeout": timeout, "status": status, "active": active.as_deref() == Some(vid.as_str()),
                "test_report": report.and_then(|r| serde_json::from_str::<Value>(&r).ok()), "created_at": at })
        })
        .collect())
}

/// The code of a version (to read it before approving).
pub async fn code(
    db: &SqlitePool,
    user_id: i64,
    version_id: &str,
) -> Result<(Value, String), ForgeError> {
    let (dir, manifest, _) = load(db, user_id, version_id).await?;
    let text = std::fs::read_to_string(handler_file(&dir, &manifest))
        .map_err(|e| ForgeError::Io(e.to_string()))?;
    Ok((manifest, text))
}

/// The person's active forge tools as catalog entries.
pub async fn catalog(db: &SqlitePool, user_id: i64) -> Result<Vec<Value>, sqlx::Error> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT v.path, v.risk FROM forge_packages p JOIN forge_versions v ON v.id = p.active_version_id WHERE p.user_id = ?",
    )
    .bind(user_id).fetch_all(db).await?;
    Ok(rows
        .into_iter()
        .filter_map(|(dir, risk)| {
            let manifest: Value = serde_json::from_slice(&std::fs::read(Path::new(&dir).join("manifest.json")).ok()?).ok()?;
            let name = manifest["name"].as_str()?.to_owned();
            Some(json!({ "name": name, "pi_name": crate::mcp::pi_name(&name), "description": format!("[Forge] {}", manifest["description"].as_str().unwrap_or("")),
                         "input_schema": manifest["input_schema"], "risk": risk }))
        })
        .collect())
}

/// The active version of one of the person's forge tools: (folder, manifest, risk).
pub async fn active(
    db: &SqlitePool,
    user_id: i64,
    name: &str,
) -> Result<Option<(PathBuf, Value, String)>, sqlx::Error> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT v.path, v.risk FROM forge_packages p JOIN forge_versions v ON v.id = p.active_version_id WHERE p.user_id = ? AND p.name = ?",
    )
    .bind(user_id).bind(name).fetch_optional(db).await?;
    Ok(row.and_then(|(dir, risk)| {
        let manifest =
            serde_json::from_slice(&std::fs::read(Path::new(&dir).join("manifest.json")).ok()?)
                .ok()?;
        Some((PathBuf::from(dir), manifest, risk))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    fn manifest() -> Value {
        json!({"name": "forge.add_two", "version": "1.0.0", "description": "Adds two numbers together", "language": "sh",
               "input_schema": {"type": "object", "required": ["a", "b"], "properties": {"a": {"type": "integer"}, "b": {"type": "integer"}}},
               "tests": [{"input": {"a": 2, "b": 3}, "expect": {"sum": 5}}]})
    }

    #[test]
    fn manifests_are_checked_and_risk_follows_permissions() {
        assert!(validate(&manifest()).is_ok());
        let mut m = manifest();
        m["permissions"] = json!(["network"]);
        let v = validate(&m).unwrap();
        assert_eq!(
            (v["risk"].as_str(), v["requires_approval"].as_bool()),
            (Some("high"), Some(true))
        );
        m["name"] = json!("addtwo");
        assert!(validate(&m).is_err());
        let mut m = manifest();
        m["permissions"] = json!(["root"]);
        assert!(validate(&m).is_err());
        assert!(partial_match(
            &json!({"sum": 5, "x": 1}),
            &json!({"sum": 5})
        ));
        assert!(!partial_match(&json!({"sum": 4}), &json!({"sum": 5})));
    }

    #[tokio::test]
    async fn a_draft_is_tested_in_the_sandbox_then_approved_by_name_and_version() {
        if !sandbox_available() {
            return;
        }
        let db = TestDb::new().await;
        let user = 900_000 + (std::process::id() as i64 % 1000);
        db.ok(&format!(
            "INSERT INTO users (id, name, created_at) VALUES ({user}, 'f', 0)"
        ))
        .await;
        db.ok(&format!("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s', {user}, 'app', 'h', 0, 0)")).await;
        let code = "read -r line\na=$(printf '%s' \"$line\" | sed -n 's/.*\"a\":\\([0-9]*\\).*/\\1/p')\nb=$(printf '%s' \"$line\" | sed -n 's/.*\"b\":\\([0-9]*\\).*/\\1/p')\nprintf '{\"sum\":%s}' $((a+b))\n";
        let id = create(&db.pool, user, "s", &manifest(), code)
            .await
            .unwrap();
        assert!(matches!(
            create(&db.pool, user, "s", &manifest(), code).await,
            Err(ForgeError::Exists)
        ));
        assert!(matches!(
            approve(&db.pool, user, "s", &id, "forge.add_two@1.0.0").await,
            Err(ForgeError::NotTested)
        ));
        let report = test(&db.pool, user, &id, &std::env::temp_dir())
            .await
            .unwrap();
        assert_eq!(report["passed"], true, "{report}");
        assert!(matches!(
            approve(&db.pool, user, "s", &id, "yes").await,
            Err(ForgeError::BadConfirmation)
        ));
        approve(&db.pool, user, "s", &id, "forge.add_two@1.0.0")
            .await
            .unwrap();
        assert_eq!(
            catalog(&db.pool, user).await.unwrap()[0]["pi_name"],
            "vesper_forge_add_two"
        );
        let (dir, m, _) = active(&db.pool, user, "forge.add_two")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            execute(&dir, &m, &std::env::temp_dir(), &json!({"a": 20, "b": 22}))
                .await
                .unwrap()["sum"],
            42
        );
        retire(&db.pool, user, &id).await.unwrap();
        assert!(catalog(&db.pool, user).await.unwrap().is_empty());
        let _ = std::fs::remove_dir_all(root(user));
        db.close().await;
    }
}
