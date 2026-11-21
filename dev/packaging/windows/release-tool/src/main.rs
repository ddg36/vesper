// Build-time payload filtering, extension manifest verification and privacy auditing.
// Never installed in the user's Vesper tree.
use anyhow::{bail, ensure, Context, Result};
use regex::bytes::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

const TOOLS: &[&str] = &["stop-managed.ps1", "vesper-unified.ps1"];
const SDK_CODE_ROOTS: &[&[&str]] = &[
    &["node_modules", "openai", "resources"],
    &["node_modules", "openai", "src", "resources"],
    &["node_modules", "@anthropic-ai", "sdk", "lib"],
    &["node_modules", "@anthropic-ai", "sdk", "resources"],
    &["node_modules", "@anthropic-ai", "sdk", "src", "lib"],
    &["node_modules", "@anthropic-ai", "sdk", "src", "resources"],
];

fn parts(path: &str) -> Vec<String> {
    path.replace(char::from(92), "/")
        .to_lowercase()
        .split('/')
        .map(str::to_owned)
        .collect()
}
fn ends(name: &str, variants: &[&str]) -> bool {
    variants.iter().any(|suffix| name.ends_with(suffix))
}
fn excluded(path: &str) -> bool {
    let ps = parts(path);
    let name = ps.last().map(String::as_str).unwrap_or("");
    if matches!(
        ps.first().map(String::as_str),
        Some("sidecars" | "browser-extension")
    ) || ps.starts_with(&["runtime".into(), "python".into()])
        || ps.starts_with(&["runtime".into(), "tunnel".into()])
        || ps.starts_with(&["tools".into(), "openai-tunnel".into()])
        || matches!(
            ps.join("/").as_str(),
            "tools/launch-aurora.ps1" | "tools/start-vesper-unified.bat"
        )
    {
        return true;
    }
    if ps.iter().any(|part| {
        matches!(
            part.as_str(),
            "test"
                | "tests"
                | "__tests__"
                | "__pycache__"
                | ".pytest_cache"
                | ".mypy_cache"
                | ".ruff_cache"
                | ".git"
                | ".github"
                | ".history"
                | "coverage"
                | "htmlcov"
                | "idle_test"
                | "examples"
                | "fixtures"
                | "__fixtures__"
                | "benchmarks"
                | "benches"
                | "demos"
        )
    }) {
        return true;
    }
    if ends(name, &[".pyc", ".pyo", ".map", ".tsbuildinfo", ".bak"])
        || name.contains(".backup-")
        || matches!(name, "pytest.ini" | "conftest.py" | ".coverage")
    {
        return true;
    }
    if (name.starts_with("test_")
        || name.starts_with("test-")
        || name.starts_with("bench_")
        || name.starts_with("benchmark_"))
        && ends(
            name,
            &[
                ".py", ".ps1", ".mjs", ".cjs", ".js", ".ts", ".tsx", ".sh", ".bat", ".cmd", ".rs",
            ],
        )
    {
        return true;
    }
    if ends(
        name,
        &[
            ".test.js",
            ".test.ts",
            ".test.tsx",
            ".spec.js",
            ".spec.ts",
            ".spec.tsx",
            ".py",
            ".pyw",
        ],
    ) {
        return true;
    }
    matches!(
        name,
        "python.exe" | "pythonw.exe" | "cloudflared.exe" | "tunnel-client.exe" | "ngrok.exe"
    )
}
fn private_path(path: &str) -> bool {
    let ps = parts(path);
    let name = ps.last().map(String::as_str).unwrap_or("");
    if ps.iter().any(|part| {
        matches!(
            part.as_str(),
            ".pi"
                | ".codex"
                | ".aws"
                | ".ssh"
                | "secrets"
                | "tmp"
                | "user-data"
                | "user data"
                | "browser-profile"
                | "browser-profiles"
                | "logs"
                | "maintenance"
                | "backups"
                | ".cache"
        )
    }) {
        return true;
    }
    let sdk = ps.starts_with(&["runtime".into(), "pi".into(), "node_modules".into()])
        && ps.iter().enumerate().any(|(i, p)| {
            p == "node_modules"
                && SDK_CODE_ROOTS.iter().any(|root| {
                    ps[i..].starts_with(&root.iter().map(|p| p.to_string()).collect::<Vec<_>>())
                })
        })
        && ends(name, &[".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
    if !sdk
        && ps
            .iter()
            .any(|p| matches!(p.as_str(), "profiles" | "users" | "sessions"))
    {
        return true;
    }
    if name.starts_with(".env") && name != ".env.example" {
        return true;
    }
    if matches!(
        name,
        "auth.json"
            | "credentials.json"
            | "service-token.txt"
            | "system.token"
            | "mcp-gateway-token.txt"
            | "mcp-host.json"
            | "ngrok.json"
            | "ngrok.yml"
            | "ngrok.yaml"
            | ".npmrc"
            | ".netrc"
            | "cookies"
            | "cookies-journal"
            | "login data"
            | "web data"
            | "local state"
            | "preferences"
            | "secure preferences"
    ) {
        return true;
    }
    ends(
        name,
        &[
            ".db",
            ".sqlite",
            ".sqlite3",
            ".db-wal",
            ".db-shm",
            ".db-journal",
            ".sqlite-wal",
            ".sqlite-shm",
            ".sqlite-journal",
            ".sqlite3-wal",
            ".sqlite3-shm",
            ".sqlite3-journal",
            ".dpapi",
            ".jsonl",
            ".log",
            ".key",
            ".p12",
            ".pfx",
        ],
    )
}

fn no_link(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path).with_context(|| format!("reading {}", path.display()))?;
    ensure!(
        !meta.file_type().is_symlink(),
        "Linked release input: {}",
        path.display()
    );
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            meta.file_attributes() & 0x400 == 0,
            "Junction/reparse input: {}",
            path.display()
        );
    }
    Ok(())
}
fn list(root: &Path) -> Result<Vec<PathBuf>> {
    let mut pending = vec![root.to_owned()];
    let mut result = Vec::new();
    while let Some(dir) = pending.pop() {
        no_link(&dir)?;
        for entry in fs::read_dir(&dir).with_context(|| format!("reading {}", dir.display()))? {
            let path = entry?.path();
            no_link(&path)?;
            if path.is_dir() {
                pending.push(path);
            } else if path.is_file() {
                result.push(path);
            } else {
                bail!("Nonregular release input: {}", path.display());
            }
        }
    }
    result.sort();
    Ok(result)
}
fn relative(root: &Path, path: &Path) -> Result<String> {
    Ok(path
        .strip_prefix(root)?
        .to_string_lossy()
        .replace(char::from(92), "/"))
}
fn digest(path: &Path) -> Result<(u64, String)> {
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    let mut buf = [0; 65536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        hash.update(&buf[..n]);
    }
    Ok((bytes, format!("{:x}", hash.finalize())))
}
fn audit_private(root: &Path, subset: Option<&[PathBuf]>) -> Result<()> {
    use std::sync::OnceLock;
    static PRIVATE_KEY: OnceLock<Regex> = OnceLock::new();
    static API_KEY: OnceLock<Regex> = OnceLock::new();
    static TUNNEL: OnceLock<Regex> = OnceLock::new();
    let key_re = PRIVATE_KEY.get_or_init(|| Regex::new(r"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s+[A-Za-z0-9+/=\r\n]{64,}").unwrap());
    let api_re = API_KEY.get_or_init(|| Regex::new(r"\bsk-[A-Za-z0-9_-]{32,}").unwrap());
    let tunnel_re = TUNNEL.get_or_init(|| Regex::new(r"\btunnel_[a-z0-9]{24,}\b").unwrap());
    let own;
    let entries = match subset {
        Some(paths) => paths,
        None => {
            own = list(root)?;
            &own
        }
    };
    for path in entries {
        no_link(path)?;
        let rel = relative(root, path)?;
        ensure!(
            !private_path(&rel),
            "Private/runtime file in release: {rel}"
        );
        let mut stream = File::open(path)?;
        let mut head = [0u8; 32];
        let n = stream.read(&mut head)?;
        if head[..n].starts_with(b"SQLite format 3\0") {
            bail!("SQLite database in release: {rel}");
        }
        if n == 0 {
            continue;
        }
        let contents =
            if head[..n].starts_with(&[0xff, 0xfe]) || head[..n].starts_with(&[0xfe, 0xff]) {
                let little = head[..n].starts_with(&[0xff, 0xfe]);
                let mut bytes = head[..n].to_vec();
                stream.read_to_end(&mut bytes)?;
                ensure!(bytes.len() % 2 == 0, "Odd UTF-16 text asset: {rel}");
                let chars = bytes[2..]
                    .chunks_exact(2)
                    .map(|v| {
                        if little {
                            u16::from_le_bytes([v[0], v[1]])
                        } else {
                            u16::from_be_bytes([v[0], v[1]])
                        }
                    })
                    .collect::<Vec<_>>();
                String::from_utf16_lossy(&chars).into_bytes()
            } else if !head[..n].contains(&0) {
                let mut bytes = head[..n].to_vec();
                stream.read_to_end(&mut bytes)?;
                bytes
            } else {
                Vec::new()
            };
        if key_re.is_match(&contents) || api_re.is_match(&contents) || tunnel_re.is_match(&contents)
        {
            bail!("Credential-like content in release: {rel}");
        }
    }
    println!("RELEASE_PRIVACY_AUDIT_OK files={}", entries.len());
    Ok(())
}
fn copy_filtered(source: &Path, dest: &Path, prefix: &str) -> Result<()> {
    ensure!(!dest.exists(), "Release copy requires a new destination");
    no_link(source)?;
    fs::create_dir_all(dest)?;
    let mut pending = vec![source.to_owned()];
    let (mut copied, mut skipped) = (0, 0);
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            no_link(&path)?;
            let rel = relative(source, &path)?;
            let full = format!("{prefix}/{rel}");
            if excluded(&full) {
                skipped += usize::from(path.is_file());
                continue;
            }
            if path.is_dir() {
                pending.push(path);
            } else if path.is_file() {
                let target = dest.join(path.strip_prefix(source)?);
                fs::create_dir_all(target.parent().context("missing destination parent")?)?;
                fs::copy(&path, target)?;
                copied += 1;
            } else {
                bail!("Nonregular release input: {}", path.display());
            }
        }
    }
    println!("RELEASE_COPY prefix={prefix} files={copied} skipped_files={skipped}");
    Ok(())
}

fn safe_browser_path(raw: &str) -> Result<()> {
    ensure!(
        !raw.is_empty()
            && !raw.starts_with('/')
            && !raw.ends_with('/')
            && !raw.contains(char::from(92))
            && !raw.contains(':')
            && raw
                .split('/')
                .all(|p| !p.is_empty() && p != "." && p != ".."),
        "Unsafe Aurora Hub path: {raw}"
    );
    Ok(())
}
fn build_browser(source: &Path, output: &Path) -> Result<()> {
    no_link(source)?;
    let hub = source.join("aurora/extensions/aihub");
    no_link(&hub)?;
    let reviewed: Value = serde_json::from_slice(&fs::read(source.join("manifest.json"))?)?;
    let entries = reviewed["files"]
        .as_array()
        .context("missing reviewed files array")?;
    let mut checked: BTreeMap<String, (PathBuf, String)> = BTreeMap::new();
    for entry in entries {
        let Some(name) = entry["path"].as_str() else {
            bail!("missing reviewed file path");
        };
        let Some(raw) = name.strip_prefix("aurora/extensions/aihub/") else {
            continue;
        };
        safe_browser_path(raw)?;
        if matches!(
            raw.split('/').next(),
            Some("_metadata" | "download-bridge" | "terminal-server" | "MCP_VESPER_MIGRATION.md")
        ) || excluded(raw)
        {
            continue;
        }
        let key = raw.to_lowercase();
        ensure!(
            !checked.contains_key(&key),
            "Duplicate Aurora Hub path: {raw}"
        );
        let path = hub.join(raw);
        no_link(&path)?;
        ensure!(path.is_file(), "Missing Aurora Hub asset: {raw}");
        let (size, sha) = digest(&path)?;
        ensure!(
            entry["bytes"].as_u64() == Some(size) && entry["sha256"].as_str() == Some(&sha),
            "Unreviewed Aurora Hub asset: {raw}"
        );
        checked.insert(key, (path, raw.to_owned()));
    }
    let path = &checked
        .get("manifest.json")
        .context("Missing Aurora Hub manifest.json")?
        .0;
    let manifest: Value = serde_json::from_slice(&fs::read(path)?)?;
    let version = manifest["version"]
        .as_str()
        .context("Invalid extension version")?;
    let re = regex::Regex::new(r"^\d+(?:\.\d+){0,3}$")?;
    ensure!(
        manifest["manifest_version"].as_u64() == Some(3) && re.is_match(version),
        "Invalid Aurora Hub release manifest"
    );
    let mut references = Vec::new();
    for pointer in [
        "/background/service_worker",
        "/side_panel/default_path",
        "/action/default_popup",
    ] {
        if let Some(name) = manifest.pointer(pointer).and_then(Value::as_str) {
            references.push(name.to_owned());
        }
    }
    if let Some(overrides) = manifest["chrome_url_overrides"].as_object() {
        for value in overrides.values() {
            if let Some(name) = value.as_str() {
                references.push(name.to_owned());
            }
        }
    }
    if let Some(scripts) = manifest["content_scripts"].as_array() {
        for item in scripts {
            for kind in ["js", "css"] {
                if let Some(paths) = item[kind].as_array() {
                    for value in paths {
                        if let Some(name) = value.as_str() {
                            references.push(name.to_owned());
                        }
                    }
                }
            }
        }
    }
    if let Some(resources) = manifest["declarative_net_request"]["rule_resources"].as_array() {
        for item in resources {
            if let Some(name) = item["path"].as_str() {
                references.push(name.to_owned());
            }
        }
    }
    for reference in references {
        safe_browser_path(&reference)?;
        ensure!(
            checked.contains_key(&reference.to_lowercase()),
            "Aurora Hub manifest points at a missing file: {reference}"
        );
    }
    let approved = checked
        .values()
        .map(|(path, _)| path.clone())
        .collect::<Vec<_>>();
    audit_private(&hub, Some(&approved))?;
    fs::create_dir_all(output)?;
    let archive = output.join(format!("Aurora-Hub-{version}.zip"));
    ensure!(
        !archive.exists(),
        "Browser archive already exists: {}",
        archive.display()
    );
    let file = File::create(&archive)?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for (path, name) in checked.values() {
        zip.start_file(name, options)?;
        std::io::copy(&mut File::open(path)?, &mut zip)?;
    }
    zip.finish()?;
    println!(
        "AURORA_HUB_ARCHIVE_OK version={version} files={}",
        checked.len()
    );
    Ok(())
}

fn prune(stage: &Path) -> Result<()> {
    let stage = stage.canonicalize().context("missing staging tree")?;
    let temp = PathBuf::from(env::var("TEMP").context("TEMP not set")?).canonicalize()?;
    ensure!(
        stage.starts_with(&temp)
            && stage != temp
            && stage.join("Vesper.exe").is_file()
            && stage.join("runtime").is_dir()
            && stage
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|name| name.to_string_lossy().starts_with("vs-bld-")),
        "Pruning restricted to a temporary Vesper staging tree"
    );
    let report = stage.with_file_name(format!(
        "{}-release-filter.json",
        stage
            .file_name()
            .context("missing stage directory name")?
            .to_string_lossy()
    ));
    let existing: Value = if report.is_file() {
        serde_json::from_slice(&fs::read(&report)?)?
    } else {
        json!({})
    };
    let mut removed = existing["paths"].as_array().cloned().unwrap_or_default();
    let mut bytes = existing["removed_bytes"].as_u64().unwrap_or(0);
    for path in list(&stage)? {
        let rel = relative(&stage, &path)?;
        if excluded(&rel) {
            bytes = bytes.saturating_add(path.metadata()?.len());
            fs::remove_file(&path)?;
            removed.push(Value::String(rel));
        }
    }
    let mut dirs = Vec::new();
    let mut pending = vec![stage.clone()];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(&dir)? {
            let path = entry?.path();
            no_link(&path)?;
            if path.is_dir() {
                dirs.push(path.clone());
                pending.push(path);
            }
        }
    }
    dirs.sort_by_key(|p| std::cmp::Reverse(p.components().count()));
    for dir in dirs {
        if fs::read_dir(&dir)?.next().is_none() {
            fs::remove_dir(dir)?;
        }
    }
    let result =
        json!({ "removed_files": removed.len(), "removed_bytes": bytes, "paths": removed });
    fs::write(report, serde_json::to_vec_pretty(&result)?)?;
    println!(
        "{{\"removed_files\":{},\"removed_bytes\":{bytes}}}",
        removed.len()
    );
    Ok(())
}
fn audit(stage: &Path) -> Result<()> {
    let allowed: HashSet<&str> = ["vesper.exe", "runtime", "tools"].into_iter().collect();
    let runtime: HashSet<&str> = [
        // Pi and Node belong to the user; their private runtime is never shipped.
        "native",
        "webview2-installer.exe",
        "install-manifest.json",
        "install-files.json",
        "retired-files.json",
    ]
    .into_iter()
    .collect();
    no_link(stage)?;
    for entry in fs::read_dir(stage)? {
        let entry = entry?;
        let path = entry.path();
        no_link(&path)?;
        let name = entry.file_name().to_string_lossy().to_lowercase();
        ensure!(
            allowed.contains(name.as_str()),
            "Unexpected release root: {name}"
        );
    }
    for entry in fs::read_dir(stage.join("runtime"))? {
        let entry = entry?;
        let path = entry.path();
        no_link(&path)?;
        let name = entry.file_name().to_string_lossy().to_lowercase();
        ensure!(
            runtime.contains(name.as_str()),
            "Unexpected runtime component: {name}"
        );
    }
    for path in list(&stage.join("tools"))? {
        let rel = relative(&stage.join("tools"), &path)?.to_lowercase();
        ensure!(
            TOOLS.contains(&rel.as_str()),
            "Unexpected installed helper: {rel}"
        );
    }
    audit_private(stage, None)?;
    for path in list(stage)? {
        let rel = relative(stage, &path)?;
        ensure!(
            !excluded(&rel),
            "Development file in release payload: {rel}"
        );
    }
    let retired = stage.join("runtime/retired-files.json");
    if retired.is_file() {
        let ledger: Value = serde_json::from_slice(&fs::read(&retired)?)?;
        let rows = ledger["files"]
            .as_array()
            .context("Missing retired-files entries")?;
        let hash = regex::Regex::new(r"^[a-fA-F0-9]{64}$")?;
        for entry in rows {
            let raw = entry["path"]
                .as_str()
                .context("Retired entry missing path")?;
            // Historical Windows ledgers contain backslashes. Normalize separators
            // before validating against traversal, drive letters and absolute paths.
            let normalized = raw.replace(char::from(92), "/");
            safe_browser_path(&normalized)?;
            let sha = entry["sha256"]
                .as_str()
                .context("Retired entry missing sha256")?;
            ensure!(
                (excluded(raw) || normalized.starts_with("runtime/pi/"))
                    && hash.is_match(sha) && !stage.join(&normalized).exists(),
                "Unsafe or current retired payload entry: {raw}"
            );
        }
    }
    println!("RELEASE_PAYLOAD_AUDIT_OK");
    Ok(())
}
fn main() -> Result<()> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    match args.as_slice() {
        [action, source, output, prefix] if action == "copy" =>
            copy_filtered(Path::new(source), Path::new(output), prefix),
        [action, source, output] if action == "build-browser" =>
            build_browser(Path::new(source), Path::new(output)),
        [action, stage] if action == "prune" => prune(Path::new(stage)),
        [action, stage] if action == "audit" => audit(Path::new(stage)),
        [action, stage] if action == "audit-private" => audit_private(Path::new(stage), None),
        _ => bail!("Usage: release-payload <copy source destination prefix | build-browser source output | prune stage | audit stage | audit-private stage>"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::{Builder, TempDir};
    fn sandbox() -> TempDir {
        Builder::new()
            .prefix("vs-bld-release-test-")
            .tempdir()
            .unwrap()
    }
    fn write(root: &Path, rel: &str, body: &[u8]) -> PathBuf {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, body).unwrap();
        path
    }
    fn stage(root: &Path) -> PathBuf {
        let s = root.join("stage");
        write(&s, "Vesper.exe", b"MZ");
        fs::create_dir_all(s.join("runtime/native")).unwrap();
        fs::create_dir_all(s.join("tools")).unwrap();
        write(&s, "tools/stop-managed.ps1", b"Stop-Process");
        s
    }
    #[test]
    fn filters_legacy_and_protects_sdk_code() {
        for item in [
            "sidecars/mcp-gateway/server_mcp.py",
            "runtime/python/python.exe",
            "runtime/tunnel/cloudflared.exe",
            "browser-extension/manifest.json",
            "runtime/pi/node_modules/mod/__tests__/foo.js",
        ] {
            assert!(excluded(item), "{item}");
        }
        for item in [
            "runtime/pi/node_modules/openai/resources/users/index.ts",
            "runtime/pi/node_modules/@anthropic-ai/sdk/lib/sessions/read.mjs",
            "runtime/pi/node_modules/@anthropic-ai/sdk/resources/beta/sessions/events.js",
        ] {
            assert!(!excluded(item) && !private_path(item), "{item}");
        }
        assert!(private_path(
            "runtime/pi/node_modules/openai/resources/users/owner.json"
        ));
        assert!(private_path("runtime/pi/maintenance/result.json"));
    }
    #[test]
    fn privacy_scans_contents_not_just_extensions() {
        let tmp = sandbox();
        let file = write(tmp.path(), "cache.dat", b"SQLite format 3\0fixture");
        assert!(audit_private(tmp.path(), None).is_err());
        fs::remove_file(file).unwrap();
        let file = write(
            tmp.path(),
            "notes.txt",
            format!("sk-{}", "A".repeat(40)).as_bytes(),
        );
        assert!(audit_private(tmp.path(), None).is_err());
        fs::remove_file(file).unwrap();
        write(tmp.path(), "safe.txt", b"public content only");
        audit_private(tmp.path(), None).unwrap();
    }
    #[test]
    fn audit_enforces_installer_topology() {
        let tmp = sandbox();
        let s = stage(tmp.path());
        write(&s, "runtime/native/msvcp140.dll", b"reviewed CRT");
        audit(&s).unwrap();
        for (name, content) in [
            ("runtime/pi/node.exe", "old private Pi runtime"),
            ("runtime/pi/node_modules/openai/resources/users/index.ts", "export class Users {}"),
            ("docs/readme.md", "x"),
            ("runtime/old/tmp.json", "{}"),
            ("runtime/pi/profiles/owner.json", "{}"),
            ("tools/launch-aurora.ps1", "x"),
        ] {
            let p = write(&s, name, content.as_bytes());
            assert!(audit(&s).is_err(), "accepted {name}");
            fs::remove_file(p).unwrap();
        }
    }
    #[test]
    fn retirement_accepts_previous_bundled_pi_without_shipping_it() {
        let tmp = sandbox();
        let s = stage(tmp.path());
        let ledger = json!({"files": [{
            "path": "runtime/pi/node.exe",
            "sha256": "a".repeat(64),
        }]});
        write(&s, "runtime/retired-files.json", &serde_json::to_vec(&ledger).unwrap());
        audit(&s).unwrap();
        write(&s, "runtime/pi/node.exe", b"obsolete embedded Node");
        assert!(audit(&s).is_err(), "retired file was present in new installer");
    }
    #[test]
    fn browser_zip_checks_hashes_and_references() {
        let tmp = sandbox();
        let src = tmp.path().join("integration-sources");
        let hub = src.join("aurora/extensions/aihub");
        let items: [(&str, &[u8]); 3] = [
            ("manifest.json", br#"{"manifest_version":3,"version":"2.1.8","background":{"service_worker":"background/bridge.js"}}"#),
            ("background/bridge.js", b"export const ok=true"),
            ("tests/bridge.test.js", b"test"),
        ];
        let mut entries = Vec::new();
        for (name, content) in items {
            let file = write(&hub, name, content);
            let (bytes, sha256) = digest(&file).unwrap();
            entries.push(json!({"path":format!("aurora/extensions/aihub/{name}"),"bytes":bytes,"sha256":sha256}));
        }
        write(
            &src,
            "manifest.json",
            &serde_json::to_vec(&json!({"files":entries})).unwrap(),
        );
        let out = tmp.path().join("out");
        build_browser(&src, &out).unwrap();
        let mut archive =
            zip::ZipArchive::new(File::open(out.join("Aurora-Hub-2.1.8.zip")).unwrap()).unwrap();
        assert_eq!(archive.len(), 2);
        assert!(archive.by_name("background/bridge.js").is_ok());
        assert!(archive.by_name("tests/bridge.test.js").is_err());
        write(&hub, "background/bridge.js", b"tampered");
        assert!(build_browser(&src, &tmp.path().join("out2")).is_err());
        assert!(safe_browser_path("../escape").is_err());
    }
    #[test]
    fn filtered_copy_cannot_bypass_external_pi_packaging_gate() {
        let tmp = sandbox();
        let source = tmp.path().join("source");
        let dest = tmp.path().join("copied");
        write(
            &source,
            "node_modules/openai/resources/users/index.js",
            b"exports.Users={}",
        );
        write(&source, "node_modules/test/__tests__/stub.js", b"test");
        copy_filtered(&source, &dest, "runtime/pi").unwrap();
        assert!(dest
            .join("node_modules/openai/resources/users/index.js")
            .is_file());
        assert!(!dest.join("node_modules/test/__tests__/stub.js").exists());
        let s = stage(tmp.path());
        write(
            &s,
            "runtime/pi/node_modules/example-sdk/__tests__/x.js",
            b"test",
        );
        write(&s, "runtime/pi/node_modules/example-sdk/index.js", b"ok");
        prune(&s).unwrap();
        assert!(!s
            .join("runtime/pi/node_modules/example-sdk/__tests__/x.js")
            .exists());
        assert!(s
            .join("runtime/pi/node_modules/example-sdk/index.js")
            .exists());
        assert!(audit(&s).is_err(), "old bundled Pi payload must be rejected");
        assert!(prune(tmp.path()).is_err());
    }

    #[test]
    fn accepts_reviewed_windows_ledger_but_rejects_path_traversal() {
        let tmp = sandbox();
        let s = stage(tmp.path());
        let checksum = "f".repeat(64);
        let legacy = format!("browser-extension{}background.js", char::from(92));
        let ledger = json!({"files": [{"path": legacy, "sha256": checksum}]});
        write(
            &s,
            "runtime/retired-files.json",
            &serde_json::to_vec(&ledger).unwrap(),
        );
        audit(&s).unwrap();
        let traversal = format!("..{}secret.txt", char::from(92));
        let ledger = json!({"files": [{"path": traversal, "sha256": "f".repeat(64)}]});
        write(
            &s,
            "runtime/retired-files.json",
            &serde_json::to_vec(&ledger).unwrap(),
        );
        assert!(audit(&s).is_err());
    }
}
