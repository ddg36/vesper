// The control channel of vesper's Pi extension
// (pi-extension/vesper-session-control.ts): what Pi has no RPC command for
// is asked as `prompt "/vesper-session-control {json}"`, and the extension
// answers with a setStatus event carrying the same requestId.

use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::broadcast;

use super::{Lane, PiError};

pub const CONTROL_COMMAND: &str = "vesper-session-control";

#[derive(thiserror::Error, Debug)]
pub enum ControlError {
    #[error("pi.extension_missing")]
    ExtensionMissing,
    #[error("pi.control_no_reply")]
    NoReply,
    /// The extension's own stable code (e.g. `auth.cancelled`).
    #[error("{0}")]
    Control(String),
    #[error(transparent)]
    Pi(#[from] PiError),
}

/// Operations without an RPC command go through vesper's Pi extension
/// (pi-extension/vesper-session-control.ts). Its reply is a setStatus event
/// with our requestId; it can take minutes (a login waits for the user).
pub async fn run(
    lane: &Lane,
    action: &str,
    mut command: Value,
    timeout: Duration,
) -> Result<Value, ControlError> {
    // Without the extension Pi would send the slash command to the model.
    if !lane.process.launch().extension {
        return Err(ControlError::ExtensionMissing);
    }
    let request_id = uuid::Uuid::new_v4().to_string();
    let body = command
        .as_object_mut()
        .ok_or_else(|| ControlError::Control("control.invalid_command".into()))?;
    body.remove("type");
    body.remove("id");
    body.insert("action".into(), json!(action));
    body.insert("requestId".into(), json!(request_id));
    let mut events = lane.process.subscribe();
    let prompt = json!({ "type": "prompt", "message": format!("/{CONTROL_COMMAND} {command}") });
    lane.process.request(prompt, timeout).await?;

    let reply = tokio::time::timeout(timeout, async {
        loop {
            match events.recv().await {
                Ok(event) => {
                    if event["type"] == "extension_ui_request"
                        && event["method"] == "setStatus"
                        && event["statusKey"] == CONTROL_COMMAND
                    {
                        let reply: Value =
                            serde_json::from_str(event["statusText"].as_str().unwrap_or("{}"))
                                .unwrap_or_default();
                        if reply["requestId"] == request_id.as_str() {
                            return Some(reply);
                        }
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    })
    .await;
    let Ok(Some(mut reply)) = reply else {
        return Err(ControlError::NoReply);
    };
    if let Some(error) = reply["error"].as_str() {
        return Err(ControlError::Control(error.to_owned()));
    }
    reply.as_object_mut().map(|r| r.remove("requestId"));
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi::process::PiProcess;

    /// Pi's own tools run by the extension's `run-tool` (the relay path).
    /// Run with: cargo test -- --ignored real_pi
    #[tokio::test]
    #[ignore]
    async fn real_pi_runs_its_own_tools_for_relays() {
        let dir = std::env::temp_dir().join(format!("vesper-pi-{}", uuid::Uuid::new_v4()));
        let work = dir.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let launch = crate::pi::launch_spec(&dir.join("agent"), work.clone(), "test-token")
            .expect("pi installed");
        let lane = Lane::new(PiProcess::new(launch), 1, "s".into());
        let run = |tool: &str, args: Value| {
            run(
                &lane,
                "run-tool",
                json!({ "tool": tool, "args": args, "callId": "c1" }),
                Duration::from_secs(60),
            )
        };

        let wrote = run("write", json!({ "path": "a.txt", "content": "hi\n" }))
            .await
            .unwrap();
        assert_eq!(wrote["isError"], false, "{wrote}");
        assert_eq!(
            std::fs::read_to_string(work.join("a.txt")).unwrap(),
            "hi\n",
            "runs in the lane's cwd"
        );
        let out = run("bash", json!({ "command": "echo $((6*7))" }))
            .await
            .unwrap();
        assert!(
            out["content"][0]["text"].as_str().unwrap().contains("42"),
            "{out}"
        );
        let missing = run("read", json!({ "path": "nope.txt" })).await.unwrap();
        assert_eq!(
            missing["isError"], true,
            "a tool failure is a result for the model"
        );
        assert!(
            matches!(run("rm", json!({})).await, Err(ControlError::Control(ref c)) if c == "relay.unknown_tool")
        );
        assert!(
            matches!(run("ls", json!([])).await, Err(ControlError::Control(ref c)) if c == "relay.invalid_args")
        );
        lane.process.stop().await;
        let _ = std::fs::remove_dir_all(dir);
    }
}
