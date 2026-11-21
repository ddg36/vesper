use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::AsyncReadExt;

use crate::pi::{control, PiManager};

const MAX_BYTES: usize = 64 * 1024;

pub async fn read(pi: &PiManager, user_id: i64, cwd: PathBuf) -> Result<Value, String> {
    let project_root = tokio::fs::canonicalize(&cwd).await.map_err(|_| "mcp.workspace_invalid")?;
    let lane = pi
        .relay_lane(user_id, cwd.clone())
        .await
        .map_err(|error| error.to_string())?;
    let loaded = control::run(&lane, "instructions", json!({}), Duration::from_secs(15))
        .await
        .map_err(|error| error.to_string())?;
    let mut paths = Vec::new();
    let agent_dir = tokio::fs::canonicalize(pi.agent_dir()).await.ok();
    let context_files = loaded["contextFiles"].as_array().into_iter().flatten();
    for path in context_files.filter_map(Value::as_str) {
        let Some(path) = project_file(Path::new(path), &project_root, agent_dir.as_deref()).await else {
            continue;
        };
        if !paths.contains(&path) {
            paths.push(path);
        }
    }
    if !paths.iter().any(|path| path.parent() == Some(project_root.as_path())) {
        // Support the singular spelling as a fallback in the selected folder.
        for name in ["AGENT.md", "agent.md"] {
            if let Some(path) = project_file(&cwd.join(name), &project_root, agent_dir.as_deref()).await {
                paths.push(path);
                break;
            }
        }
    }

    let mut files = Vec::new();
    let mut remaining = MAX_BYTES;
    let mut truncated = false;
    for path in paths {
        if remaining == 0 {
            truncated = true;
            break;
        }
        let Ok(file) = tokio::fs::File::open(&path).await else {
            continue;
        };
        let mut bytes = Vec::new();
        if file.take((remaining + 1) as u64).read_to_end(&mut bytes).await.is_err() {
            continue;
        }
        truncated |= bytes.len() > remaining;
        bytes.truncate(remaining);
        remaining -= bytes.len();
        files.push(json!({ "path": path, "text": String::from_utf8_lossy(&bytes) }));
    }
    Ok(json!({ "workspace": cwd, "files": files, "truncated": truncated }))
}

async fn project_file(path: &Path, cwd: &Path, agent_dir: Option<&Path>) -> Option<PathBuf> {
    if !tokio::fs::symlink_metadata(path).await.ok()?.is_file() {
        return None;
    }
    let file = tokio::fs::canonicalize(path).await.ok()?;
    let parent = file.parent()?;
    if !cwd.starts_with(parent) || agent_dir.is_some_and(|dir| file.starts_with(dir)) {
        return None;
    }
    Some(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::{discovery, mcp_workspace};
    use crate::db::testing::TestDb;

    #[tokio::test]
    #[ignore = "requires the Pi CLI and Node runtime"]
    async fn mcp_workspace_starts_pi_in_the_selected_folder_and_reads_project_instructions() {
        if discovery::find_pi().is_none() {
            eprintln!("skipped: Pi not installed");
            return;
        }
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let root = std::env::temp_dir().join(format!("vesper-mcp-pi-{}", uuid::Uuid::new_v4()));
        let project = root.join("project");
        let child = project.join("child workspace");
        let agent_dir = root.join("agent");
        std::fs::create_dir_all(&child).unwrap();
        std::fs::create_dir_all(&agent_dir).unwrap();
        std::fs::write(project.join("AGENTS.md"), "Read project settings.").unwrap();
        std::fs::write(child.join("AGENT.md"), "Use the child workspace.").unwrap();
        std::fs::write(child.join("marker.txt"), "Child workspace marker").unwrap();
        std::fs::write(agent_dir.join("AGENTS.md"), "Private global instructions.").unwrap();
        let pi = PiManager::new(db.pool.clone(), root.join("data"), agent_dir, Default::default());
        mcp_workspace::set(&db.pool, 1, child.to_str())
            .await
            .unwrap();
        let cwd = pi.relay_workspace(1).await.unwrap();
        let instructions = read(&pi, 1, cwd.clone()).await.unwrap();
        let text: Vec<_> = instructions["files"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|file| file["text"].as_str())
            .collect();
        assert_eq!(text, ["Read project settings.", "Use the child workspace."]);
        let lane = pi.relay_lane(1, cwd).await.unwrap();
        let result = control::run(
            &lane,
            "run-tool",
            json!({"tool":"read","args":{"path":"marker.txt"}}),
            Duration::from_secs(15),
        )
        .await
        .unwrap();
        assert_eq!(result["content"][0]["text"], "Child workspace marker");
        mcp_workspace::set(&db.pool, 1, project.to_str())
            .await
            .unwrap();
        let new_cwd = pi.relay_workspace(1).await.unwrap();
        let new_lane = pi.relay_lane(1, new_cwd.clone()).await.unwrap();
        assert_eq!(new_lane.process.launch().cwd, new_cwd);
        assert_ne!(new_lane.session_id, lane.session_id);
        assert!(lane.process.is_alive().await);
        pi.stop_all().await;
        std::fs::remove_dir_all(root).unwrap();
        db.close().await;
    }
}
