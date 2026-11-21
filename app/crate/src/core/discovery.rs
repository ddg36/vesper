// Binary discovery (ported from Aurora runtime_discovery.py): PATH lookup
// plus the usual install dirs a desktop launcher does not inherit.

use std::path::PathBuf;

/// First match in PATH for the name or any alias.
pub fn find_binary(name: &str, aliases: &[&str]) -> Option<PathBuf> {
    for n in std::iter::once(name).chain(aliases.iter().map(|s| *s)) {
        if let Some(found) = which(n) {
            return Some(found);
        }
    }
    None
}

/// Every match in PATH, deduplicated, in PATH order.
pub fn find_binary_all(name: &str, aliases: &[&str]) -> Vec<PathBuf> {
    let mut found_all: Vec<PathBuf> = Vec::new();
    let mut seen: Vec<PathBuf> = Vec::new();

    for n in std::iter::once(name).chain(aliases.iter().map(|s| *s)) {
        for found in scan_path(n) {
            if !seen.contains(&found) {
                seen.push(found.clone());
                found_all.push(found);
            }
        }
    }
    found_all
}

/// Looks a name up in PATH.
fn which(name: &str) -> Option<PathBuf> {
    scan_path(name).into_iter().next()
}

/// Scans the whole PATH for a name (split_paths handles ':' and ';').
fn scan_path(name: &str) -> Vec<PathBuf> {
    let path_var = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path_var)
        .flat_map(|dir| {
            #[cfg(windows)]
            {
                // Windows cannot execute a Unix-style extensionless npm shim.
                [".exe", ".cmd", ".bat"].map(|ext| dir.join(format!("{name}{ext}"))).to_vec()
            }
            #[cfg(not(windows))]
            { vec![dir.join(name)] }
        })
        .filter(|c| c.is_file())
        .collect()
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// Pi CLI: VESPER_PI_BIN, then PATH, then the usual global install dirs
/// (a desktop launcher does not always inherit the shell PATH).
pub fn find_pi() -> Option<PathBuf> {
    if let Some(bin) = std::env::var_os("VESPER_PI_BIN")
        .map(PathBuf::from)
        .filter(|p| p.is_file())
    {
        return Some(bin);
    }
    find_binary("pi", &[]).or_else(|| {
        let home = home()?;
        #[cfg(windows)]
        {
            let roaming = std::env::var_os("APPDATA").map(PathBuf::from);
            let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
            let locations = [
                home.join(".pi/agent/bin/pi.cmd"),
                home.join(".pi/agent/bin/pi.exe"),
                home.join(".npm-global/bin/pi.cmd"),
            ];
            locations.into_iter()
                .chain(roaming.map(|dir| dir.join("npm/pi.cmd")))
                .chain(local.map(|dir| dir.join("pi-node/current/pi.cmd")))
                .find(|p| p.is_file())
        }
        #[cfg(not(windows))]
        {
            [".bun/bin/pi", ".local/bin/pi", ".npm-global/bin/pi"]
                .iter()
                .map(|rel| home.join(rel))
                .find(|p| p.is_file())
        }
    })
}

/// Pi's host needs Node >= 20.10 (JSON import attributes); older ones fail at startup.
const MIN_NODE: (u32, u32) = (20, 10);

fn node_version(path: &std::path::Path) -> Option<(u32, u32)> {
    let mut command = std::process::Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let out = command.arg("--version")
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut parts = text.trim().trim_start_matches('v').split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

/// Node runtime to run Pi: PATH plus version managers (nvm, fnm, volta, bun),
/// highest compatible version wins. Falls back to bun when no node qualifies.
pub fn find_node() -> Option<PathBuf> {
    if let Some(bundled) = std::env::var_os("VESPER_NODE_BIN")
        .map(PathBuf::from)
        .filter(|p| p.is_file() && node_version(p).is_some_and(|v| v >= MIN_NODE))
    {
        return Some(bundled);
    }
    let mut candidates = find_binary_all("node", &["nodejs"]);
    if let Some(home) = home() {
        #[cfg(windows)]
        {
            if let Some(local) = std::env::var_os("LOCALAPPDATA") {
                candidates.push(PathBuf::from(local).join("pi-node/current/node.exe"));
            }
            if let Some(program_files) = std::env::var_os("ProgramFiles") {
                candidates.push(PathBuf::from(program_files).join("nodejs/node.exe"));
            }
        }
        for base in [
            ".nvm/versions/node",
            ".fnm/node-versions",
            ".volta/tools/image/node",
        ] {
            let Ok(entries) = std::fs::read_dir(home.join(base)) else {
                continue;
            };
            for entry in entries.flatten() {
                for rel in ["bin/node", "installation/bin/node"] {
                    #[cfg(windows)]
                    let node = entry.path().join(format!("{rel}.exe"));
                    #[cfg(not(windows))]
                    let node = entry.path().join(rel);
                    if node.is_file() {
                        candidates.push(node);
                    }
                }
            }
        }
    }
    candidates.dedup();
    let best = candidates
        .into_iter()
        .filter_map(|p| node_version(&p).map(|v| (v, p)))
        .filter(|(v, _)| *v >= MIN_NODE)
        .max_by_key(|(v, _)| *v)
        .map(|(_, p)| p);
    best.or_else(|| {
        find_binary("bun", &[]).or_else(|| {
            home()
                .map(|h| h.join(".bun/bin/bun"))
                .filter(|p| p.is_file())
        })
    })
}
