// notes.* — Pi reads and writes the person's scratchpad. Port of the intent
// of Aurora's tools/notes.py, on the scratchpad store: Pi writes markdown,
// it lands as blocks marked with Pi's session (edited by the AI) and the
// chat it came from; every open device sees it at once.

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};
use crate::features::scratchpad::store::{self, By};

pub const LIST: Tool = Tool {
    name: "notes.list",
    description: "List the user's scratchpad notes (id, title, last change).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: list,
};

pub const READ: Tool = Tool {
    name: "notes.read",
    description: "Read one scratchpad note as markdown. Each block is preceded by an <!-- block <id> --> comment.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["note_id"], "properties": {
        "note_id": {"type": "string", "minLength": 1, "maxLength": 64}
    }}),
    risk: |args| ("low", args["note_id"].as_str().unwrap_or_default().to_owned()),
    run: read,
};

pub const SEARCH: Tool = Tool {
    name: "notes.search",
    description: "Search the user's scratchpad notes (accent-insensitive). Returns note, block and a snippet per hit.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["query"], "properties": {
        "query": {"type": "string", "minLength": 1, "maxLength": 200}
    }}),
    risk: |args| ("low", args["query"].as_str().unwrap_or_default().to_owned()),
    run: search,
};

pub const APPEND: Tool = Tool {
    name: "notes.append",
    description: "Write markdown into the user's scratchpad (headings, bullets, - [ ] todos, > quotes, ``` code, ---). \
                  Give note_id to add to an existing note (at the end, or after block `after`), or title to start a new note.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["markdown"], "properties": {
        "markdown": {"type": "string", "minLength": 1, "maxLength": 50000},
        "note_id": {"type": "string", "maxLength": 64},
        "title": {"type": "string", "maxLength": 200},
        "after": {"type": "string", "maxLength": 64, "description": "Block id to insert after."}
    }}),
    // Adding to the person's own notes is reversible (delete the block):
    // low, like Aurora. Rewriting or deleting blocks would be medium.
    risk: |args| ("low", args["note_id"].as_str().or(args["title"].as_str()).unwrap_or_default().to_owned()),
    run: append,
};

pub const CURRENT: Tool = Tool {
    name: "notes.current",
    description: "Read the scratchpad note the user has open right now, as markdown (same shape as notes.read).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: current,
};

// Changing or removing what the person wrote is medium (asks by default);
// every change can still be undone from the scratchpad (Ctrl+Z).
const BLOCK_ID: fn() -> Value = || json!({"type": "string", "minLength": 1, "maxLength": 64});

pub const UPDATE_BLOCK: Tool = Tool {
    name: "notes.update_block",
    description: "Replace the text and/or the type of one scratchpad block (ids come from notes.read).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id"], "properties": {
        "block_id": BLOCK_ID(),
        "text": {"type": "string", "maxLength": 50000},
        "type": {"type": "string", "enum": store::BLOCK_TYPES}
    }}),
    risk: block_risk,
    run: update_block,
};

pub const SET_TASK: Tool = Tool {
    name: "notes.set_task",
    description: "Check or uncheck a to-do block (a block of another type becomes a to-do).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id", "checked"], "properties": {
        "block_id": BLOCK_ID(),
        "checked": {"type": "boolean"}
    }}),
    risk: block_risk,
    run: set_task,
};

pub const MOVE_BLOCK: Tool = Tool {
    name: "notes.move_block",
    description: "Move a block right after another block of the same note (after = \"\" moves it to the top).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id", "after"], "properties": {
        "block_id": BLOCK_ID(),
        "after": {"type": "string", "maxLength": 64}
    }}),
    risk: block_risk,
    run: move_block,
};

pub const DELETE_BLOCK: Tool = Tool {
    name: "notes.delete_block",
    description: "Delete one scratchpad block.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id"], "properties": {
        "block_id": BLOCK_ID()
    }}),
    risk: block_risk,
    run: delete_block,
};

pub const UPDATE_ROW: Tool = Tool {
    name: "notes.update_row",
    description: "Set the cells of one row of a table block (0 = first row under the header; row = the number of rows appends one). \
                  Missing cells stay empty, extra cells are dropped.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id", "row", "cells"], "properties": {
        "block_id": BLOCK_ID(),
        "row": {"type": "integer", "minimum": 0, "maximum": 10000},
        "cells": {"type": "array", "items": {"type": "string", "maxLength": 5000}}
    }}),
    risk: block_risk,
    run: update_row,
};

fn block_risk(args: &Value) -> (&'static str, String) {
    ("medium", args["block_id"].as_str().unwrap_or_default().to_owned())
}

fn current(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let note_id = store::current(&ctx.db, ctx.user_id).await.map_err(|e| e.to_string())?.ok_or("notes.none_open")?;
        read(ctx, json!({ "note_id": note_id })).await
    })
}

fn patch_block(ctx: ToolCtx, args: Value, patch: store::BlockPatch) -> BoxRun {
    Box::pin(async move {
        let by = By { user_id: ctx.user_id, session_id: &ctx.session_id, hub: &ctx.hub };
        let block = store::update_block(&ctx.db, &by, args["block_id"].as_str().unwrap_or_default(), &patch).await.map_err(|e| e.to_string())?;
        Ok(json!({ "block_id": block.id, "note_id": block.note_id, "type": block.kind }))
    })
}

fn update_block(ctx: ToolCtx, args: Value) -> BoxRun {
    if args["type"].is_null() && args["text"].is_null() {
        return Box::pin(async { Err("notes.text_or_type_required".into()) });
    }
    let patch = store::BlockPatch { kind: args["type"].as_str().map(Into::into), text: args["text"].as_str().map(Into::into), ..Default::default() };
    patch_block(ctx, args, patch)
}

fn set_task(ctx: ToolCtx, args: Value) -> BoxRun {
    let patch = store::BlockPatch { kind: Some("todo".into()), data: Some(json!({ "checked": args["checked"] == true })), ..Default::default() };
    patch_block(ctx, args, patch)
}

fn move_block(ctx: ToolCtx, args: Value) -> BoxRun {
    let patch = store::BlockPatch { after: args["after"].as_str().map(Into::into), ..Default::default() };
    patch_block(ctx, args, patch)
}

fn update_row(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let block_id = args["block_id"].as_str().unwrap_or_default();
        let block = store::get_block(&ctx.db, ctx.user_id, block_id).await.map_err(|e| e.to_string())?;
        if block.kind != "mini_table" {
            return Err("notes.not_a_table".into());
        }
        // ponytail: read-modify-write; a person editing the same table in the
        // same instant loses one side. Patch cells in SQL if that shows up.
        let mut data = block.data.0;
        let width = data["columns"].as_array().map_or(0, Vec::len);
        let mut cells: Vec<Value> = args["cells"].as_array().cloned().unwrap_or_default();
        cells.resize(width, json!(""));
        let rows = data["rows"].as_array_mut().ok_or("notes.not_a_table")?;
        let row = args["row"].as_u64().unwrap_or_default() as usize;
        match row.cmp(&rows.len()) {
            std::cmp::Ordering::Less => rows[row] = json!(cells),
            std::cmp::Ordering::Equal => rows.push(json!(cells)),
            std::cmp::Ordering::Greater => return Err("notes.row_out_of_range".into()),
        }
        let patch = store::BlockPatch { data: Some(data), ..Default::default() };
        patch_block(ctx, args, patch).await
    })
}

fn delete_block(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let by = By { user_id: ctx.user_id, session_id: &ctx.session_id, hub: &ctx.hub };
        store::delete_block(&ctx.db, &by, args["block_id"].as_str().unwrap_or_default()).await.map_err(|e| e.to_string())?;
        Ok(json!({ "deleted": args["block_id"] }))
    })
}

fn list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let notes = store::list_notes(&ctx.db, ctx.user_id, false).await.map_err(|e| e.to_string())?;
        Ok(json!(notes.iter().map(|n| json!({ "id": n.id, "title": n.title, "updated_at": n.updated_at })).collect::<Vec<_>>()))
    })
}

fn read(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let (note, blocks) = store::get_note(&ctx.db, ctx.user_id, args["note_id"].as_str().unwrap_or_default()).await.map_err(|e| e.to_string())?;
        Ok(json!({ "id": note.id, "title": note.title, "markdown": store::blocks_to_markdown(&blocks) }))
    })
}

fn search(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let hits = store::search(&ctx.db, ctx.user_id, args["query"].as_str().unwrap_or_default(), 20).await.map_err(|e| e.to_string())?;
        Ok(json!(hits))
    })
}

fn append(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let note_id = match (args["note_id"].as_str().filter(|s| !s.is_empty()), args["title"].as_str()) {
            (Some(id), _) => id.to_owned(),
            (None, Some(title)) => store::create_note(&ctx.db, ctx.user_id, title).await.map_err(|e| e.to_string())?.id,
            (None, None) => return Err("notes.note_id_or_title_required".into()),
        };
        let blocks = store::markdown_to_blocks(args["markdown"].as_str().unwrap_or_default());
        let by = By { user_id: ctx.user_id, session_id: &ctx.session_id, hub: &ctx.hub };
        let created = store::insert_blocks(&ctx.db, &by, &note_id, args["after"].as_str(), blocks, (ctx.chat_id.as_deref(), None))
            .await
            .map_err(|e| e.to_string())?;
        Ok(json!({ "note_id": note_id, "blocks_added": created.len(), "block_ids": created.iter().map(|b| &b.id).collect::<Vec<_>>() }))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn pi_writes_and_reads_the_scratchpad() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('pi-s', 1, 'pi', 'h', 0, 0)").await;
        let ctx = ToolCtx { db: db.pool.clone(), hub: Default::default(), user_id: 1, session_id: "pi-s".into(), client: "pi".into(), chat_id: None };

        let made = append(ctx.clone(), json!({"title": "Research", "markdown": "# Tokio\n- async runtime\n- [ ] read docs"})).await.unwrap();
        assert_eq!(made["blocks_added"], 3);
        let note_id = made["note_id"].as_str().unwrap().to_owned();
        append(ctx.clone(), json!({"note_id": note_id, "markdown": "more"})).await.unwrap();
        assert!(append(ctx.clone(), json!({"markdown": "x"})).await.is_err(), "where to write");

        let listed = list(ctx.clone(), json!({})).await.unwrap();
        assert_eq!(listed[0]["title"], "Research");
        let note = read(ctx.clone(), json!({"note_id": note_id})).await.unwrap();
        let markdown = note["markdown"].as_str().unwrap();
        assert!(markdown.contains("# Tokio") && markdown.contains("- [ ] read docs") && markdown.ends_with("more"), "{markdown}");
        assert_eq!(search(ctx.clone(), json!({"query": "runtime"})).await.unwrap()[0]["note_title"], "Research");
        assert_eq!(db.int("SELECT count(*) FROM note_blocks WHERE edited_by_session_id = 'pi-s'").await, 4, "marked as the AI's");
        db.close().await;
    }

    #[tokio::test]
    async fn pi_edits_the_open_note() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)").await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('pi-s', 1, 'pi', 'h', 0, 0), ('pi-b', 2, 'pi', 'h2', 0, 0)").await;
        let ctx = ToolCtx { db: db.pool.clone(), hub: Default::default(), user_id: 1, session_id: "pi-s".into(), client: "pi".into(), chat_id: None };
        assert_eq!(current(ctx.clone(), json!({})).await.unwrap_err(), "notes.none_open");

        let made = append(ctx.clone(), json!({"title": "Plan", "markdown": "one\n\n- two\n\nthree"})).await.unwrap();
        let note_id = made["note_id"].as_str().unwrap();
        let ids: Vec<String> = made["block_ids"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect();
        store::set_current(&db.pool, 1, "pi-s", note_id).await.unwrap();
        assert!(matches!(store::set_current(&db.pool, 2, "pi-b", note_id).await, Err(store::NoteError::NotFound)), "another user's note");

        update_block(ctx.clone(), json!({"block_id": ids[0], "text": "ONE", "type": "heading_1"})).await.unwrap();
        assert!(update_block(ctx.clone(), json!({"block_id": ids[0]})).await.is_err(), "nothing to change");
        set_task(ctx.clone(), json!({"block_id": ids[1], "checked": true})).await.unwrap();
        move_block(ctx.clone(), json!({"block_id": ids[2], "after": ""})).await.unwrap();
        let markdown = current(ctx.clone(), json!({})).await.unwrap()["markdown"].as_str().unwrap().to_owned();
        let body: Vec<&str> = markdown.lines().filter(|l| !l.starts_with("<!--") && !l.is_empty()).collect();
        assert_eq!(body, ["three", "# ONE", "- [x] two"]);

        delete_block(ctx.clone(), json!({"block_id": ids[2]})).await.unwrap();
        let other = ToolCtx { user_id: 2, session_id: "pi-b".into(), ..ctx.clone() };
        assert!(delete_block(other, json!({"block_id": ids[0]})).await.is_err(), "another user's block");
        assert_eq!(db.int("SELECT count(*) FROM note_blocks").await, 2);
        assert_eq!(block_risk(&json!({"block_id": "b"})), ("medium", "b".into()));

        let table = append(ctx.clone(), json!({"note_id": note_id, "markdown": "| a | b |\n|---|---|\n| 1 | 2 |"})).await.unwrap();
        let table_id = table["block_ids"][0].as_str().unwrap();
        update_row(ctx.clone(), json!({"block_id": table_id, "row": 0, "cells": ["one"]})).await.unwrap();
        update_row(ctx.clone(), json!({"block_id": table_id, "row": 1, "cells": ["3", "4", "extra"]})).await.unwrap();
        assert_eq!(update_row(ctx.clone(), json!({"block_id": table_id, "row": 5, "cells": []})).await.unwrap_err(), "notes.row_out_of_range");
        assert_eq!(update_row(ctx.clone(), json!({"block_id": ids[0], "row": 0, "cells": []})).await.unwrap_err(), "notes.not_a_table");
        let block = store::get_block(&db.pool, 1, table_id).await.unwrap();
        assert_eq!(block.data.0["rows"], json!([["one", ""], ["3", "4"]]));
        assert!(block.text.contains("one |"), "search text follows");
        db.close().await;
    }
}
