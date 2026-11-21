// notes.* — Pi reads and writes the person's scratchpad. Port of the intent
// of Aurora's tools/notes.py, on the scratchpad store: Pi writes markdown,
// it lands as blocks marked with Pi's session (edited by the AI) and the
// chat it came from; every open device sees it at once.

use serde_json::{json, Value};

use super::{grid, BoxRun, Tool, ToolCtx};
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
    description: "Read one scratchpad note as markdown, including its actual images as visual content when present. Each block is preceded by an <!-- block <number> <id> \"<title>\" --> comment: the number is the one the person sees on the block (1 first), the id is what the other notes tools take.",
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
    description: "Read the scratchpad note the user has open right now, as markdown with its actual images as visual content (same shape as notes.read).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "properties": {}}),
    risk: |_| ("low", String::new()),
    run: current,
};

// Changing or removing what the person wrote is medium (asks by default);
// every change can still be undone from the scratchpad (Ctrl+Z).
const BLOCK_ID: fn() -> Value = || json!({"type": "string", "minLength": 1, "maxLength": 64});

pub const UPDATE_BLOCK: Tool = Tool {
    name: "notes.update_block",
    description:
        "Replace the text and/or the type of one scratchpad block (ids come from notes.read).",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["block_id"], "properties": {
            "block_id": BLOCK_ID(),
            "text": {"type": "string", "maxLength": 50000},
            "type": {"type": "string", "enum": store::BLOCK_TYPES}
        }})
    },
    risk: block_risk,
    run: update_block,
};

pub const SET_TASK: Tool = Tool {
    name: "notes.set_task",
    description: "Check or uncheck one task of a to-do block: a to-do block holds one task per line, `row` 0 is its first line \
                  (a block of another type becomes a to-do, one task per line).",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id", "checked"], "properties": {
        "block_id": BLOCK_ID(),
        "checked": {"type": "boolean"},
        "row": {"type": "integer", "minimum": 0, "maximum": 10000}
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
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["block_id"], "properties": {
            "block_id": BLOCK_ID()
        }})
    },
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

pub const DRAW: Tool = Tool {
    name: "notes.draw",
    description: "Draw into a drawing block's text grid (notes.read shows it as a ```text block; empty cells are spaces). \
                  `rows` are lines placed with their first character at row `top`, column `left` (0 = the first); a space \
                  keeps the cell as it was, unless `clear` empties the rectangle first. What falls off the grid is dropped. \
                  Box lines (─ │ ┌ ┐ └ ┘ ├ ┤ ┬ ┴ ┼), arrows and shades (░ ▒ ▓ █) draw diagrams.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id", "rows"], "properties": {
        "block_id": BLOCK_ID(),
        "rows": {"type": "array", "maxItems": 80, "items": {"type": "string", "maxLength": 160}},
        "top": {"type": "integer", "minimum": 0, "maximum": 79},
        "left": {"type": "integer", "minimum": 0, "maximum": 159},
        "clear": {"type": "boolean"}
    }}),
    risk: block_risk,
    run: draw,
};

pub const GRID: Tool = Tool {
    name: "notes.grid",
    description: "Edit a drawing block's text grid by coordinates (row, column; 0 is the first) and see the result with its \
                  row and column numbers. `ops` run in order: text {r,c,text} (a space keeps the cell), fill {r,c,rows,cols,ch}, \
                  clear {r,c,rows,cols}, line / arrow / rect {r,c,r2,c2,ch?} (corners or ends), wrap {r,c,rows,cols,text} \
                  (the region is emptied and the text wrapped into it). Without `ch`, line, arrow and rect draw box lines that \
                  join where they meet (─ │ ┌ ┐ └ ┘ ├ ┤ ┬ ┴ ┼); with it, that character. What falls off the grid is dropped. \
                  Send no ops to only look: notes.read trims the empty rows above a drawing, the numbers here are the grid's own.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["block_id"], "properties": {
        "block_id": BLOCK_ID(),
        "ops": {"type": "array", "maxItems": 200, "items": {"type": "object", "additionalProperties": false, "required": ["op"], "properties": {
            "op": {"type": "string", "enum": ["text", "fill", "clear", "line", "arrow", "rect", "wrap"]},
            "r": {"type": "integer", "minimum": 0, "maximum": 159}, "c": {"type": "integer", "minimum": 0, "maximum": 159},
            "r2": {"type": "integer", "minimum": 0, "maximum": 159}, "c2": {"type": "integer", "minimum": 0, "maximum": 159},
            "rows": {"type": "integer", "minimum": 0, "maximum": 160}, "cols": {"type": "integer", "minimum": 0, "maximum": 160},
            "ch": {"type": "string", "minLength": 1, "maxLength": 4},
            "text": {"type": "string", "maxLength": 5000}
        }}}
    }}),
    risk: block_risk,
    run: grid_edit,
};

/// One `notes.grid` op on the cells; what falls off the grid is dropped.
fn grid_op(cells: &mut grid::Cells, op: &Value) -> Result<(), String> {
    let need = |k: &str| op[k].as_u64().map(|v| v as usize).ok_or_else(|| format!("notes.grid_missing:{k}"));
    let ch = op["ch"].as_str().and_then(|s| s.chars().next());
    let text = || op["text"].as_str().ok_or_else(|| "notes.grid_missing:text".to_owned());
    let (a, b) = ((need("r"), need("c")), (need("r2"), need("c2")));
    match op["op"].as_str().unwrap_or_default() {
        "text" => grid::text(cells, (need("r")?, need("c")?), text()?),
        "fill" => grid::fill(cells, need("r")?, need("c")?, need("rows")?, need("cols")?, ch.ok_or("notes.grid_missing:ch")?),
        "clear" => grid::fill(cells, need("r")?, need("c")?, need("rows")?, need("cols")?, ' '),
        "wrap" => grid::write_wrapped(cells, need("r")?, need("c")?, need("rows")?, need("cols")?, text()?),
        kind @ ("line" | "arrow" | "rect") => {
            let (from, to) = ((a.0?, a.1?), (b.0?, b.1?));
            match kind {
                "line" => grid::line(cells, from, to, ch),
                "arrow" => grid::arrow(cells, from, to, ch),
                _ => grid::rect(cells, from, to, ch),
            }
        }
        other => return Err(format!("notes.grid_unknown_op:{other}")),
    }
    Ok(())
}

/// What a model should see of a grid: its size and what is drawn with the grid's own coordinates.
fn grid_view(cells: &grid::Cells) -> String {
    let drawing = grid::crop(cells)
        .map(|(rows, top, left)| grid::with_rulers(&rows, top, left))
        .unwrap_or_else(|| "(empty)".to_owned());
    format!("grid {} rows × {} columns; the numbers are the grid's own\n{drawing}", cells.len(), cells.first().map_or(0, Vec::len))
}

fn grid_edit(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let block_id = args["block_id"].as_str().unwrap_or_default();
        let block = store::get_block(&ctx.db, ctx.user_id, block_id)
            .await
            .map_err(|e| e.to_string())?;
        if block.kind != "drawing" {
            return Err("notes.not_a_drawing".into());
        }
        let ops: Vec<&Value> = args["ops"].as_array().into_iter().flatten().collect();
        let mut data = block.data.0;
        let mut cells = grid::to_cells(&store::grid_of(&data));
        for op in &ops {
            grid_op(&mut cells, op)?;
        }
        let view = grid_view(&cells);
        if ops.is_empty() {
            return Ok(json!({ "block_id": block.id, "note_id": block.note_id, "type": block.kind, "grid": view }));
        }
        // ponytail: read-modify-write like draw; a stroke made in the same instant on another device loses one side.
        data["cells"] = json!(grid::to_grid(&cells));
        data["mode"] = json!("grid");
        let patch = store::BlockPatch { data: Some(data), ..Default::default() };
        let mut done = patch_block(ctx, args, patch).await?;
        done["grid"] = json!(view);
        Ok(done)
    })
}

/// `rows` over `grid` from (top, left): a space keeps the cell, unless `clear`
/// empties the rectangle first; what falls off the grid is dropped.
fn draw_into(grid: &str, rows: &[&str], top: usize, left: usize, clear: bool) -> String {
    let mut cells: Vec<Vec<char>> = grid.split('\n').map(|r| r.chars().collect()).collect();
    for (i, row) in rows.iter().enumerate() {
        let Some(line) = cells.get_mut(top + i) else {
            break;
        };
        for (j, ch) in row.chars().enumerate() {
            if let Some(cell) = line.get_mut(left + j) {
                if ch != ' ' || clear {
                    *cell = ch;
                }
            }
        }
    }
    cells
        .into_iter()
        .map(String::from_iter)
        .collect::<Vec<_>>()
        .join("\n")
}

fn draw(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let block_id = args["block_id"].as_str().unwrap_or_default();
        let block = store::get_block(&ctx.db, ctx.user_id, block_id)
            .await
            .map_err(|e| e.to_string())?;
        if block.kind != "drawing" {
            return Err("notes.not_a_drawing".into());
        }
        // ponytail: read-modify-write like update_row; a stroke made in the
        // same instant on another device loses one side.
        let mut data = block.data.0;
        let rows: Vec<&str> = args["rows"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let at = |k: &str| args[k].as_u64().unwrap_or(0) as usize;
        data["cells"] = json!(draw_into(
            &store::grid_of(&data),
            &rows,
            at("top"),
            at("left"),
            args["clear"] == true
        ));
        data["mode"] = json!("grid");
        let patch = store::BlockPatch {
            data: Some(data),
            ..Default::default()
        };
        patch_block(ctx, args, patch).await
    })
}

fn block_risk(args: &Value) -> (&'static str, String) {
    (
        "medium",
        args["block_id"].as_str().unwrap_or_default().to_owned(),
    )
}

fn current(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let note_id = store::current(&ctx.db, ctx.user_id)
            .await
            .map_err(|e| e.to_string())?
            .ok_or("notes.none_open")?;
        read(ctx, json!({ "note_id": note_id })).await
    })
}

fn patch_block(ctx: ToolCtx, args: Value, patch: store::BlockPatch) -> BoxRun {
    Box::pin(async move {
        let by = By {
            user_id: ctx.user_id,
            session_id: &ctx.session_id,
            hub: &ctx.hub,
        };
        let block = store::update_block(
            &ctx.db,
            &by,
            args["block_id"].as_str().unwrap_or_default(),
            &patch,
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(json!({ "block_id": block.id, "note_id": block.note_id, "type": block.kind }))
    })
}

fn update_block(ctx: ToolCtx, args: Value) -> BoxRun {
    if args["type"].is_null() && args["text"].is_null() {
        return Box::pin(async { Err("notes.text_or_type_required".into()) });
    }
    let patch = store::BlockPatch {
        kind: args["type"].as_str().map(Into::into),
        text: args["text"].as_str().map(Into::into),
        ..Default::default()
    };
    patch_block(ctx, args, patch)
}

fn set_task(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let block_id = args["block_id"].as_str().unwrap_or_default();
        let block = store::get_block(&ctx.db, ctx.user_id, block_id)
            .await
            .map_err(|e| e.to_string())?;
        let rows = block.text.split('\n').count();
        let row = args["row"].as_u64().unwrap_or(0) as usize;
        if row >= rows {
            return Err("notes.row_out_of_range".into());
        }
        // ponytail: read-modify-write like update_row; a check made in the
        // same instant on another device loses one side.
        let was_todo = block.kind == "todo";
        let mut checked: Vec<bool> = (0..rows)
            .map(|i| was_todo && store::row_checked(&block.data.0, i))
            .collect();
        checked[row] = args["checked"] == true;
        let mut data = if was_todo { block.data.0 } else { json!({}) };
        data["checked"] = json!(checked);
        let patch = store::BlockPatch {
            kind: Some("todo".into()),
            data: Some(data),
            ..Default::default()
        };
        let by = By {
            user_id: ctx.user_id,
            session_id: &ctx.session_id,
            hub: &ctx.hub,
        };
        let block = store::update_block(&ctx.db, &by, block_id, &patch)
            .await
            .map_err(|e| e.to_string())?;
        Ok(
            json!({ "block_id": block.id, "note_id": block.note_id, "type": block.kind, "row": row }),
        )
    })
}

fn move_block(ctx: ToolCtx, args: Value) -> BoxRun {
    let patch = store::BlockPatch {
        after: args["after"].as_str().map(Into::into),
        ..Default::default()
    };
    patch_block(ctx, args, patch)
}

fn update_row(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let block_id = args["block_id"].as_str().unwrap_or_default();
        let block = store::get_block(&ctx.db, ctx.user_id, block_id)
            .await
            .map_err(|e| e.to_string())?;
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
        let patch = store::BlockPatch {
            data: Some(data),
            ..Default::default()
        };
        patch_block(ctx, args, patch).await
    })
}

fn delete_block(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let by = By {
            user_id: ctx.user_id,
            session_id: &ctx.session_id,
            hub: &ctx.hub,
        };
        store::delete_block(&ctx.db, &by, args["block_id"].as_str().unwrap_or_default())
            .await
            .map_err(|e| e.to_string())?;
        Ok(json!({ "deleted": args["block_id"] }))
    })
}

fn list(ctx: ToolCtx, _: Value) -> BoxRun {
    Box::pin(async move {
        let notes = store::list_notes(&ctx.db, ctx.user_id, false)
            .await
            .map_err(|e| e.to_string())?;
        Ok(json!(notes
            .iter()
            .map(|n| json!({ "id": n.id, "title": n.title, "updated_at": n.updated_at }))
            .collect::<Vec<_>>()))
    })
}

const MAX_NOTE_IMAGE_BYTES_FOR_PI: usize = 6_000_000;
const MAX_NOTE_IMAGE_BASE64_FOR_PI: usize = 8_000_000;

/// Pi replaces unreadable images in chat history; do not send a payload it will reject.
fn image_content(mime: &str, bytes: &[u8]) -> Option<Value> {
    if bytes.is_empty() || bytes.len() > MAX_NOTE_IMAGE_BYTES_FOR_PI {
        return None;
    }
    if !matches!(
        mime,
        "image/jpeg" | "image/png" | "image/webp" | "image/gif"
    ) {
        return None;
    }
    use base64::Engine as _;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    if data.len() > MAX_NOTE_IMAGE_BASE64_FOR_PI {
        return None;
    }
    Some(json!({ "type": "image", "data": data, "mimeType": mime }))
}

fn read(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let (note, blocks) = store::get_note(
            &ctx.db,
            ctx.user_id,
            args["note_id"].as_str().unwrap_or_default(),
        )
        .await
        .map_err(|e| e.to_string())?;
        let markdown = store::blocks_to_markdown(&blocks);
        // MCP/Pi accepts structured image content. Keep Markdown available as
        // ordinary text, but attach the bytes as image blocks so they are never
        // dumped into the note as visible Base64 text.
        let mut content = vec![json!({
            "type": "text",
            "text": format!("Note: {}\n\n{}", note.title, markdown)
        })];
        for (index, block) in blocks
            .iter()
            .enumerate()
            .filter(|(_, block)| block.kind == "image")
        {
            let Some(file_id) = block.data.0["file_id"].as_str() else {
                continue;
            };
            let label = if block.text.trim().is_empty() {
                format!("Image in note block {}.", index + 1)
            } else {
                format!("Image in note block {}: {}", index + 1, block.text.trim())
            };
            content.push(json!({ "type": "text", "text": label }));
            match crate::features::scratchpad::files::read(
                &ctx.db,
                &crate::core::paths::data_dir(),
                ctx.user_id,
                file_id,
            ).await {
                Ok((mime, bytes)) => match image_content(&mime, &bytes) {
                    Some(image) => content.push(image),
                    None => content.push(json!({
                        "type": "text",
                        "text": format!("[Image in block {} is too large or unsupported for visual model context; it remains saved in the note.]", index + 1)
                    })),
                },
                Err(_) => content.push(json!({
                    "type": "text",
                    "text": format!("[Image in block {} could not be loaded.]", index + 1)
                })),
            }
        }
        // Preserve the old fields for consumers/tests that use the JSON tool API;
        // the Pi/MCP bridge forwards `content` as multimodal tool output.
        Ok(json!({ "id": note.id, "title": note.title, "markdown": markdown, "content": content }))
    })
}

fn search(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let hits = store::search(
            &ctx.db,
            ctx.user_id,
            args["query"].as_str().unwrap_or_default(),
            20,
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(json!(hits))
    })
}

fn append(ctx: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let note_id = match (
            args["note_id"].as_str().filter(|s| !s.is_empty()),
            args["title"].as_str(),
        ) {
            (Some(id), _) => id.to_owned(),
            (None, Some(title)) => {
                store::create_note(&ctx.db, ctx.user_id, title)
                    .await
                    .map_err(|e| e.to_string())?
                    .id
            }
            (None, None) => return Err("notes.note_id_or_title_required".into()),
        };
        let blocks = store::markdown_to_blocks(args["markdown"].as_str().unwrap_or_default());
        let by = By {
            user_id: ctx.user_id,
            session_id: &ctx.session_id,
            hub: &ctx.hub,
        };
        let created = store::insert_blocks(
            &ctx.db,
            &by,
            &note_id,
            args["after"].as_str(),
            blocks,
            (ctx.chat_id.as_deref(), None),
        )
        .await
        .map_err(|e| e.to_string())?;
        Ok(
            json!({ "note_id": note_id, "blocks_added": created.len(), "block_ids": created.iter().map(|b| &b.id).collect::<Vec<_>>() }),
        )
    })
}

#[cfg(test)]
mod note_image_content_tests {
    use super::*;

    #[test]
    fn note_images_stay_within_pi_limits() {
        let at_limit = vec![0_u8; MAX_NOTE_IMAGE_BYTES_FOR_PI];
        let part = image_content("image/png", &at_limit).expect("maximum safe image is included");
        assert_eq!(part["type"], "image");
        assert_eq!(part["mimeType"], "image/png");
        assert_eq!(
            part["data"].as_str().unwrap().len(),
            MAX_NOTE_IMAGE_BASE64_FOR_PI
        );

        let over_limit = vec![0_u8; MAX_NOTE_IMAGE_BYTES_FOR_PI + 1];
        assert!(image_content("image/png", &over_limit).is_none());
        assert!(image_content("image/svg+xml", b"<svg/>").is_none());
        assert!(image_content("image/png", b"").is_none());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn draw_places_rows_and_keeps_what_spaces_cover() {
        let grid = store::blank_grid(3, 6);
        let boxed = draw_into(&grid, &["┌──┐", "│  │", "└──┘"], 0, 1, false);
        assert_eq!(boxed, " ┌──┐ \n │  │ \n └──┘ ");
        assert_eq!(
            draw_into(&boxed, &["AB"], 1, 2, false),
            " ┌──┐ \n │AB│ \n └──┘ ",
            "a space keeps the cell"
        );
        assert_eq!(
            draw_into(&boxed, &["  "], 1, 1, true),
            " ┌──┐ \n    │ \n └──┘ ",
            "clear empties the rectangle"
        );
        assert_eq!(
            draw_into(&grid, &["xyz"], 2, 4, false),
            "      \n      \n    xy",
            "what falls off the grid is dropped"
        );
        assert_eq!(
            store::grid_of(&json!({ "grid": ".a.\n..." })),
            " a \n   ",
            "an older grid: its dots were empty cells"
        );
        assert_eq!(
            store::grid_of(&json!({ "cells": ".a." })),
            ".a.",
            "cells win: a dot there is a drawn dot"
        );
    }

    #[tokio::test]
    async fn grid_edits_by_coordinates_and_read_says_where_the_drawing_starts() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)").await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('pi-s', 1, 'pi', 'h', 0, 0)").await;
        let ctx = ToolCtx {
            db: db.pool.clone(),
            hub: Default::default(),
            user_id: 1,
            session_id: "pi-s".into(),
            client: "pi".into(),
            chat_id: None,
            working_directory: None,
        };
        let by = store::By { user_id: 1, session_id: "pi-s", hub: &ctx.hub };
        let note = store::create_note(&db.pool, 1, "n").await.unwrap();
        let regions = json!([{ "name": "box", "top": 3, "left": 1, "rows": 3, "cols": 6 }]);
        let made = store::insert_blocks(&db.pool, &by, &note.id, None, vec![store::NewBlock {
            kind: "drawing".into(),
            text: String::new(),
            data: Some(json!({ "mode": "grid", "cells": store::blank_grid(8, 12), "regions": regions })),
        }], (None, None)).await.unwrap();
        let id = made[0].id.clone();

        let seen = grid_edit(ctx.clone(), json!({ "block_id": id, "ops": [
            { "op": "rect", "r": 3, "c": 1, "r2": 5, "c2": 6 },
            { "op": "text", "r": 4, "c": 2, "text": "Hi" },
            { "op": "arrow", "r": 4, "c": 7, "r2": 4, "c2": 11 },
        ] })).await.unwrap();
        assert_eq!(
            seen["grid"],
            [
                "grid 8 rows × 12 columns; the numbers are the grid's own",
                &format!("{}11", " ".repeat(13)),
                "    12345678901",
                "3 │ ┌────┐",
                "4 │ │Hi  │────→",
                "5 │ └────┘",
            ].join("\n"),
            "the result, with the grid's own row and column numbers"
        );

        // Looking changes nothing; a drawing starting at row 3 is read as starting at row 3.
        let looked = grid_edit(ctx.clone(), json!({ "block_id": id })).await.unwrap();
        assert_eq!(looked["grid"], seen["grid"]);
        let markdown = store::blocks_to_markdown(&store::get_note(&db.pool, 1, &note.id).await.unwrap().1);
        assert!(
            markdown.contains("<!-- grid 8 rows × 12 columns; the first row shown is row 3 (0 = the top); regions — box: row 3, column 1, 3×6 -->\n```text\n ┌────┐\n │Hi  │────→\n └────┘\n```"),
            "{markdown}"
        );

        // A broken op names what it lacks and changes nothing.
        assert_eq!(grid_edit(ctx.clone(), json!({ "block_id": id, "ops": [{ "op": "fill", "r": 0, "c": 0, "rows": 1, "cols": 1 }] })).await.unwrap_err(), "notes.grid_missing:ch");
        assert_eq!(grid_edit(ctx.clone(), json!({ "block_id": id, "ops": [{ "op": "zig" }] })).await.unwrap_err(), "notes.grid_unknown_op:zig");
        assert_eq!(grid_edit(ctx, json!({ "block_id": id })).await.unwrap()["grid"], seen["grid"], "nothing changed after the errors");
        db.close().await;
    }

    #[tokio::test]
    async fn pi_writes_and_reads_the_scratchpad() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('pi-s', 1, 'pi', 'h', 0, 0)").await;
        let ctx = ToolCtx {
            db: db.pool.clone(),
            hub: Default::default(),
            user_id: 1,
            session_id: "pi-s".into(),
            client: "pi".into(),
            chat_id: None,
            working_directory: None,
        };

        let made = append(
            ctx.clone(),
            json!({"title": "Research", "markdown": "# Tokio\n- async runtime\n- [ ] read docs"}),
        )
        .await
        .unwrap();
        assert_eq!(made["blocks_added"], 3);
        let note_id = made["note_id"].as_str().unwrap().to_owned();
        append(ctx.clone(), json!({"note_id": note_id, "markdown": "more"}))
            .await
            .unwrap();
        assert!(
            append(ctx.clone(), json!({"markdown": "x"})).await.is_err(),
            "where to write"
        );

        let listed = list(ctx.clone(), json!({})).await.unwrap();
        assert_eq!(listed[0]["title"], "Research");
        let note = read(ctx.clone(), json!({"note_id": note_id}))
            .await
            .unwrap();
        let markdown = note["markdown"].as_str().unwrap();
        assert!(
            markdown.contains("# Tokio")
                && markdown.contains("- [ ] read docs")
                && markdown.ends_with("more"),
            "{markdown}"
        );
        assert_eq!(
            search(ctx.clone(), json!({"query": "runtime"}))
                .await
                .unwrap()[0]["note_title"],
            "Research"
        );
        assert_eq!(
            db.int("SELECT count(*) FROM note_blocks WHERE edited_by_session_id = 'pi-s'")
                .await,
            4,
            "marked as the AI's"
        );
        db.close().await;
    }

    #[tokio::test]
    async fn pi_edits_the_open_note() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('pi-s', 1, 'pi', 'h', 0, 0), ('pi-b', 2, 'pi', 'h2', 0, 0)").await;
        let ctx = ToolCtx {
            db: db.pool.clone(),
            hub: Default::default(),
            user_id: 1,
            session_id: "pi-s".into(),
            client: "pi".into(),
            chat_id: None,
            working_directory: None,
        };
        assert_eq!(
            current(ctx.clone(), json!({})).await.unwrap_err(),
            "notes.none_open"
        );

        let made = append(
            ctx.clone(),
            json!({"title": "Plan", "markdown": "one\n\n- two\n\nthree"}),
        )
        .await
        .unwrap();
        let note_id = made["note_id"].as_str().unwrap();
        let ids: Vec<String> = made["block_ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect();
        store::set_current(&db.pool, 1, "pi-s", note_id)
            .await
            .unwrap();
        assert!(
            matches!(
                store::set_current(&db.pool, 2, "pi-b", note_id).await,
                Err(store::NoteError::NotFound)
            ),
            "another user's note"
        );

        update_block(
            ctx.clone(),
            json!({"block_id": ids[0], "text": "ONE", "type": "heading_1"}),
        )
        .await
        .unwrap();
        assert!(
            update_block(ctx.clone(), json!({"block_id": ids[0]}))
                .await
                .is_err(),
            "nothing to change"
        );
        set_task(ctx.clone(), json!({"block_id": ids[1], "checked": true}))
            .await
            .unwrap();
        move_block(ctx.clone(), json!({"block_id": ids[2], "after": ""}))
            .await
            .unwrap();
        let markdown = current(ctx.clone(), json!({})).await.unwrap()["markdown"]
            .as_str()
            .unwrap()
            .to_owned();
        let body: Vec<&str> = markdown
            .lines()
            .filter(|l| !l.starts_with("<!--") && !l.is_empty())
            .collect();
        assert_eq!(body, ["three", "# ONE", "- [x] two"]);

        let tasks = append(
            ctx.clone(),
            json!({"note_id": note_id, "markdown": "- [ ] a\n- [ ] b"}),
        )
        .await
        .unwrap();
        let list = tasks["block_ids"][0].as_str().unwrap().to_owned();
        set_task(
            ctx.clone(),
            json!({"block_id": list, "checked": true, "row": 1}),
        )
        .await
        .unwrap();
        assert_eq!(
            set_task(
                ctx.clone(),
                json!({"block_id": list, "checked": true, "row": 2})
            )
            .await
            .unwrap_err(),
            "notes.row_out_of_range"
        );
        let markdown = current(ctx.clone(), json!({})).await.unwrap()["markdown"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(
            markdown.contains("- [ ] a\n- [x] b"),
            "one task of two checked: {markdown}"
        );
        delete_block(ctx.clone(), json!({"block_id": list}))
            .await
            .unwrap();

        delete_block(ctx.clone(), json!({"block_id": ids[2]}))
            .await
            .unwrap();
        let other = ToolCtx {
            user_id: 2,
            session_id: "pi-b".into(),
            ..ctx.clone()
        };
        assert!(
            delete_block(other, json!({"block_id": ids[0]}))
                .await
                .is_err(),
            "another user's block"
        );
        assert_eq!(db.int("SELECT count(*) FROM note_blocks").await, 2);
        assert_eq!(
            block_risk(&json!({"block_id": "b"})),
            ("medium", "b".into())
        );

        let table = append(
            ctx.clone(),
            json!({"note_id": note_id, "markdown": "| a | b |\n|---|---|\n| 1 | 2 |"}),
        )
        .await
        .unwrap();
        let table_id = table["block_ids"][0].as_str().unwrap();
        update_row(
            ctx.clone(),
            json!({"block_id": table_id, "row": 0, "cells": ["one"]}),
        )
        .await
        .unwrap();
        update_row(
            ctx.clone(),
            json!({"block_id": table_id, "row": 1, "cells": ["3", "4", "extra"]}),
        )
        .await
        .unwrap();
        assert_eq!(
            update_row(
                ctx.clone(),
                json!({"block_id": table_id, "row": 5, "cells": []})
            )
            .await
            .unwrap_err(),
            "notes.row_out_of_range"
        );
        assert_eq!(
            update_row(
                ctx.clone(),
                json!({"block_id": ids[0], "row": 0, "cells": []})
            )
            .await
            .unwrap_err(),
            "notes.not_a_table"
        );
        let block = store::get_block(&db.pool, 1, table_id).await.unwrap();
        assert_eq!(block.data.0["rows"], json!([["one", ""], ["3", "4"]]));
        assert!(block.text.contains("one |"), "search text follows");
        db.close().await;
    }
}
