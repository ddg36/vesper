// The person's terminals for agents (terminal phase 3): which are open and
// what each is for, the last lines of one (it may hold secrets: medium),
// typing into one (a command in the person's shell: high), and the
// terminal's mission / next step as the note agents and the person share
// (Aurora's context bridge).

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::features::terminal::sessions::{registry, Meta};

const READ_LINES: usize = 80;
const MAX_READ_LINES: u64 = 2000;

/// The text a person sees: terminal escapes (colors, cursor moves, titles) removed.
pub fn plain(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.next() {
                // CSI: parameters, then one final byte in @..~
                Some('[') => {
                    for n in chars.by_ref() {
                        if ('@'..='~').contains(&n) {
                            break;
                        }
                    }
                }
                // OSC: up to BEL or ESC \
                Some(']') => {
                    while let Some(n) = chars.next() {
                        if n == '\u{7}' || (n == '\u{1b}' && chars.peek() == Some(&'\\')) {
                            if n == '\u{1b}' {
                                chars.next();
                            }
                            break;
                        }
                    }
                }
                _ => {}
            },
            '\r' => {
                if chars.peek() != Some(&'\n') {
                    // A bare CR redraws the line: keep what comes after it.
                    if let Some(start) = out.rfind('\n') {
                        out.truncate(start + 1)
                    } else {
                        out.clear()
                    }
                }
            }
            '\u{8}' => {
                out.pop();
            }
            c if c.is_control() && c != '\n' && c != '\t' => {}
            c => out.push(c),
        }
    }
    out
}

fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(n)..].join("\n")
}

fn list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let terminals: Vec<Value> = registry()
            .list(ctx.user_id)
            .iter()
            .map(|s| s.info())
            .collect();
        Ok(json!({ "terminals": terminals }))
    })
}

fn read(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let session = registry()
            .get(ctx.user_id, args["id"].as_str().unwrap_or_default())
            .map_err(|e| e.to_string())?;
        let n = args["lines"]
            .as_u64()
            .unwrap_or(READ_LINES as u64)
            .min(MAX_READ_LINES) as usize;
        let info = session.info();
        Ok(Value::String(format!(
            "# {} ({}, {})\n{}",
            info["title"].as_str().unwrap_or(""),
            info["cwd"].as_str().unwrap_or(""),
            info["state"].as_str().unwrap_or(""),
            last_lines(&plain(&session.scrollback()), n)
        )))
    })
}

fn send(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let session = registry()
            .get(ctx.user_id, args["id"].as_str().unwrap_or_default())
            .map_err(|e| e.to_string())?;
        let mut text = args["text"].as_str().unwrap_or_default().to_owned();
        if args["enter"] != false {
            text.push('\r');
        }
        session
            .write(&text)
            .map_err(|e| format!("terminal.io: {e}"))?;
        Ok(Value::String(
            "Sent. Read the terminal (terminal.read) to see what it did.".into(),
        ))
    })
}

fn note(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let id = args["id"].as_str().unwrap_or_default().to_owned();
        let session = registry()
            .get(ctx.user_id, &id)
            .map_err(|e| e.to_string())?;
        let old = session.meta();
        let patch = Meta {
            title: old.title,
            mission: args["mission"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or(old.mission),
            next_action: args["next_action"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or(old.next_action),
            parent_id: old.parent_id,
        };
        let session = registry()
            .update(&ctx.db, ctx.user_id, &id, patch)
            .await
            .map_err(|e| e.to_string())?;
        Ok(session.info())
    })
}

fn id_schema(extra: Value) -> Value {
    let mut props = json!({ "id": {"type": "string", "minLength": 1, "maxLength": 64, "description": "A terminal id from terminal.list."} });
    if let (Some(p), Some(e)) = (props.as_object_mut(), extra.as_object()) {
        p.extend(e.clone());
    }
    json!({ "type": "object", "additionalProperties": false, "required": ["id"], "properties": props })
}

pub const LIST: Tool = Tool {
    name: "terminal.list",
    description:
        "The person's open terminals: id, title, mission, next step, folder, running or exited.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: list,
};
pub const READ: Tool = Tool {
    name: "terminal.read",
    description: "The last lines of one of the person's terminals, as plain text (default 80).",
    input_schema: || {
        id_schema(json!({"lines": {"type": "integer", "minimum": 1, "maximum": 2000}}))
    },
    risk: |args| ("medium", args["id"].as_str().unwrap_or_default().to_owned()),
    run: read,
};
pub const SEND: Tool = Tool {
    name: "terminal.send",
    description: "Type into one of the person's terminals (Enter at the end unless enter=false). It runs in their shell: say why first.",
    input_schema: || id_schema(json!({"text": {"type": "string", "maxLength": 8000}, "enter": {"type": "boolean"}})),
    risk: |args| ("high", args["text"].as_str().unwrap_or_default().to_owned()),
    run: send,
};
pub const NOTE: Tool = Tool {
    name: "terminal.note",
    description: "Set what a terminal is for (mission) and its next step, shared with the person and other agents.",
    input_schema: || id_schema(json!({"mission": {"type": "string", "maxLength": 2000}, "next_action": {"type": "string", "maxLength": 2000}})),
    risk: |args| ("low", args["id"].as_str().unwrap_or_default().to_owned()),
    run: note,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_text_without_escapes() {
        assert_eq!(plain("\u{1b}[1;32mok\u{1b}[0m done\r\n"), "ok done\n");
        assert_eq!(plain("\u{1b}]0;title\u{7}$ ls\r\n"), "$ ls\n");
        assert_eq!(plain("10%\r50%\r100%\n"), "100%\n");
        assert_eq!(plain("ab\u{8}c"), "ac");
        assert_eq!(last_lines("a\nb\nc", 2), "b\nc");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_agent_types_into_a_real_shell_and_reads_it() {
        let db = crate::db::testing::TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (77, 'a', 0)")
            .await;
        let spec = crate::terminal::Spawn {
            shell: "/bin/sh".into(),
            cwd: std::env::temp_dir(),
            cols: 80,
            rows: 24,
        };
        let session = registry()
            .create(&db.pool, 77, spec, Meta::default())
            .await
            .unwrap();
        let ctx = ToolCtx {
            db: db.pool.clone(),
            hub: Default::default(),
            user_id: 77,
            session_id: "s".into(),
            client: "pi".into(),
            chat_id: None,
            working_directory: None,
        };
        let listed = list(ctx.clone(), json!({})).await.unwrap();
        assert_eq!(listed["terminals"][0]["id"], session.id.as_str());
        send(
            ctx.clone(),
            json!({"id": session.id, "text": "echo vesper-$((20+22))"}),
        )
        .await
        .unwrap();
        let mut seen = String::new();
        for _ in 0..50 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            seen = read(ctx.clone(), json!({"id": session.id}))
                .await
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned();
            if seen.contains("vesper-42") {
                break;
            }
        }
        assert!(seen.contains("vesper-42"), "{seen}");
        let noted = note(
            ctx.clone(),
            json!({"id": session.id, "next_action": "run the tests"}),
        )
        .await
        .unwrap();
        assert_eq!(noted["next_action"], "run the tests");
        let other = ToolCtx { user_id: 78, ..ctx };
        assert!(
            read(other, json!({"id": session.id})).await.is_err(),
            "another person's terminal reads as not found"
        );
        registry().close(77, &session.id).unwrap();
        db.close().await;
    }
}
