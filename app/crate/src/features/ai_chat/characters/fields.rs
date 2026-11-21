// The fields each kind keeps in its `data` JSON, and how they are checked.
// A body is a patch (RFC 7396, what SQLite's json_patch applies): only the
// keys it names change, `null` removes one. Unknown keys are dropped; a
// known key with a wrong value is refused with `<kind>.bad_field: <key>`.

use serde_json::{Map, Value};

/// Long card text: descriptions and greetings run to thousands of tokens.
const LONG: usize = 100_000;
pub const ROLES: &[&str] = &["system", "user", "assistant"];

pub enum F {
    Text(usize),
    Texts(usize, usize),
    Bool,
    Int(i64, i64),
    Num(f64, f64),
    Choice(&'static [&'static str]),
    /// One of the person's ids (checked against the DB by the caller).
    Id,
    Ids(usize),
    /// A name → id object (a character's expressions: emotion → picture).
    Map(usize),
    /// Any JSON object up to this many bytes (a card's own extensions).
    Object(usize),
    Nested(&'static [(&'static str, F)]),
    /// A group's members: [{id, muted}] in speaking order.
    Members(usize),
}

pub const DEPTH_PROMPT: &[(&str, F)] = &[
    ("prompt", F::Text(20_000)),
    ("depth", F::Int(0, 999)),
    ("role", F::Choice(ROLES)),
];

/// How the model samples this character's replies (sent to the model server as is; absent = its default).
pub const SAMPLING: &[(&str, F)] = &[
    ("temperature", F::Num(0.0, 5.0)),
    ("top_p", F::Num(0.0, 1.0)),
    ("top_k", F::Int(0, 1000)),
    ("min_p", F::Num(0.0, 1.0)),
    ("repeat_penalty", F::Num(0.0, 3.0)),
    ("presence_penalty", F::Num(-2.0, 2.0)),
    ("frequency_penalty", F::Num(-2.0, 2.0)),
    ("max_tokens", F::Int(1, 131_072)),
];

pub const CHARACTER: &[(&str, F)] = &[
    ("description", F::Text(LONG)),
    ("personality", F::Text(LONG)),
    ("scenario", F::Text(LONG)),
    ("first_mes", F::Text(LONG)),
    ("alternate_greetings", F::Texts(100, LONG)),
    ("group_greetings", F::Texts(100, LONG)),
    ("mes_example", F::Text(LONG)),
    ("system_prompt", F::Text(LONG)),
    ("post_history_instructions", F::Text(LONG)),
    ("creator", F::Text(300)),
    ("creator_notes", F::Text(LONG)),
    ("character_version", F::Text(100)),
    ("tags", F::Texts(100, 100)),
    ("depth_prompt", F::Nested(DEPTH_PROMPT)),
    ("talkativeness", F::Num(0.0, 1.0)),
    ("tools", F::Bool),
    // With tools on, only these of Pi's (empty: all of them).
    ("tool_names", F::Texts(40, 60)),
    // How much it thinks before it answers (Pi's level: off, minimal, low, medium, high); a chat's own wins.
    (
        "thinking",
        F::Choice(&["off", "minimal", "low", "medium", "high", "xhigh"]),
    ),
    ("world", F::Id),
    ("gallery", F::Ids(2000)),
    // Sprites by emotion (SillyTavern's expressions, a CharX's `emotion` assets) and the scene behind them;
    // "joy#2" a variation, "joy@kimono" joy in a named outfit.
    ("expressions", F::Map(1000)),
    ("background", F::Id),
    ("source_url", F::Text(2000)),
    ("extensions", F::Object(512 * 1024)),
    ("sampling", F::Nested(SAMPLING)),
    // The character's own picture prefixes (SillyTavern's character-specific prompt prefix).
    ("image_prompt", F::Nested(IMAGE_PROMPT)),
    // How its pictures are drawn: its art (none: its tags decide), its own checkpoint and workflow (API format).
    ("art", F::Choice(&["anime", "photo", "none"])),
    ("image_model", F::Text(300)),
    ("workflow", F::Text(200_000)),
    // Named outfits: name → { cover (its portrait in it), change (what the editor was asked), when (places), nsfw }.
    ("outfits", F::Object(50_000)),
];

pub const IMAGE_PROMPT: &[(&str, F)] = &[("positive", F::Text(4000)), ("negative", F::Text(4000))];

pub const STRATEGIES: &[&str] = &["manual", "natural", "list", "pooled"];
pub const CARD_MODES: &[&str] = &["swap", "join_include_muted", "join_exclude_muted"];

pub const GROUP: &[(&str, F)] = &[
    ("members", F::Members(100)),
    ("strategy", F::Choice(STRATEGIES)),
    ("card_mode", F::Choice(CARD_MODES)),
    ("join_prefix", F::Text(4000)),
    ("join_suffix", F::Text(4000)),
    ("allow_self", F::Bool),
    ("auto_mode", F::Bool),
    ("auto_delay", F::Int(1, 600)),
    ("description", F::Text(LONG)),
    ("world", F::Id),
    // Each member its own Pi (characters/minds.rs).
    ("minds", F::Bool),
];

pub const PERSONA: &[(&str, F)] = &[
    ("title", F::Text(200)),
    ("description", F::Text(20_000)),
    (
        "position",
        F::Choice(&["in_prompt", "top_an", "bottom_an", "at_depth", "none"]),
    ),
    ("depth", F::Int(0, 999)),
    ("role", F::Choice(ROLES)),
    // Characters and groups it is locked to: their chats open as it.
    ("links", F::Ids(500)),
];

pub const VN: &[(&str, F)] = &[
    ("style", F::Choice(&["off", "stage", "classic"])),
    ("focus", F::Bool),
    ("letterbox", F::Bool),
    // How the sprite's emotion is read: the reply's words, or a local model.
    ("reader", F::Choice(&["words", "model"])),
    // Blips while a reply is written, a mood's music, three replies to choose from.
    ("blips", F::Bool),
    ("music", F::Bool),
    ("choices", F::Bool),
];

pub const WORLD: &[(&str, F)] = &[
    ("description", F::Text(LONG)),
    ("scan_depth", F::Int(0, 100)),
    ("budget", F::Int(0, 400_000)),
    ("recursive", F::Bool),
];

pub const POSITIONS: &[&str] = &[
    "before_char",
    "after_char",
    "before_examples",
    "after_examples",
    "before_an",
    "after_an",
    "at_depth",
];
pub const LOGICS: &[&str] = &["and_any", "and_all", "not_any", "not_all"];

pub const ENTRY: &[(&str, F)] = &[
    ("keys", F::Texts(200, 500)),
    ("secondary_keys", F::Texts(200, 500)),
    ("logic", F::Choice(LOGICS)),
    ("content", F::Text(LONG)),
    ("comment", F::Text(500)),
    ("constant", F::Bool),
    ("enabled", F::Bool),
    ("case_sensitive", F::Bool),
    ("whole_words", F::Bool),
    ("position", F::Choice(POSITIONS)),
    ("depth", F::Int(0, 999)),
    ("role", F::Choice(ROLES)),
    ("order", F::Int(-100_000, 100_000)),
    ("probability", F::Int(0, 100)),
];

pub const NOTE: &[(&str, F)] = &[
    ("text", F::Text(20_000)),
    ("position", F::Choice(&["after_scenario", "in_chat"])),
    ("depth", F::Int(0, 999)),
    ("frequency", F::Int(0, 999)),
    ("role", F::Choice(ROLES)),
];

/// A chat's own: the scenario that replaces the card's, the greeting chosen, the Author's Note,
/// the language replies are in (empty: the person's default).
pub const BINDING: &[(&str, F)] = &[
    ("scenario", F::Text(LONG)),
    ("greeting", F::Int(0, 1000)),
    ("note", F::Nested(NOTE)),
    ("language", F::Text(60)),
    // The visual novel's memory of the chat: each reply's emotion (entry id → emotion),
    // the latest one, the place it is in, and the moments kept (id → { emotion, line, sprite, … }).
    ("felt", F::Map(5000)),
    ("mood", F::Text(40)),
    ("place", F::Text(200)),
    ("memories", F::Object(200_000)),
    ("chapter", F::Int(1, 100_000)),
    ("chapter_at", F::Text(64)),
    // Painted backgrounds by place (ComfyUI).
    ("scenes", F::Map(200)),
    // Separate minds: on the stage, member → its own chat; on a member's chat, the stage.
    ("minds", F::Map(100)),
    ("mind_of", F::Id),
    // Episodes watched (the minds talking on their own).
    ("episode", F::Int(0, 100_000)),
    // What the character is after in this chat (life mode): unlisted, it was dropped on its way in.
    ("goal", F::Text(500)),
    // Work mode: the character keeps Pi's tools in this chat only.
    ("work", F::Bool),
    // Its routines: id → { at: "HH:MM", text, last: "YYYY-MM-DD" }, run by vesper at their hour.
    ("routines", F::Object(20_000)),
    // Its pictures, over the person's settings (images.rs for_chat).
    ("images", F::Nested(CHAT_IMAGES)),
    // What each character wears here: character → outfit name ("default": its own clothes).
    ("outfits", F::Map(100)),
    // The scene as the director last read it: the time of day, what each one wears (character → words).
    ("time", F::Text(20)),
    ("wearing", F::Map(100)),
];

/// A chat's own picture settings: how far its pictures go, who writes them, its checkpoint and style.
pub const CHAT_IMAGES: &[(&str, F)] = &[
    (
        "nsfw_ceiling",
        F::Choice(&["safe", "suggestive", "explicit"]),
    ),
    ("writer", F::Choice(&["writer", "tool", "character"])),
    ("comfy_model", F::Text(300)),
    ("style", F::Text(200)),
];

pub const BANK: &[(&str, F)] = &[
    ("chunk_size", F::Int(200, 20_000)),
    ("overlap", F::Int(0, 50)),
    ("retrieve", F::Int(0, 50)),
    ("query_messages", F::Int(1, 20)),
    ("template", F::Text(2000)),
    ("position", F::Choice(&["in_prompt", "in_chat"])),
    ("depth", F::Int(0, 999)),
    ("boundary", F::Text(50)),
];

/// The person's defaults for every character chat.
pub const SETTINGS: &[(&str, F)] = &[
    ("main_prompt", F::Text(20_000)),
    ("post_history", F::Text(20_000)),
    ("group_nudge", F::Text(2000)),
    ("note", F::Nested(NOTE)),
    ("bank", F::Nested(BANK)),
    (
        "tags_import",
        F::Choice(&["ask", "all", "existing", "none"]),
    ),
    ("hotswap", F::Bool),
    ("language", F::Text(60)),
    ("persona_multi", F::Bool),
    ("persona_autolock", F::Bool),
    ("vn", F::Nested(VN)),
    // Pictures: engine, prefixes, styles, captioning (characters/images.rs reads it).
    ("images", F::Object(200_000)),
    // The person's sign-ins for the card sites (site → a token or cookies): Discover signed in.
    ("providers", F::Object(8000)),
];

fn field(spec: &F, v: &Value) -> Option<Value> {
    let text = |max: usize| {
        v.as_str()
            .map(|s| Value::String(crate::core::truncate_chars(s, max).to_owned()))
    };
    match spec {
        F::Text(max) => text(*max),
        F::Texts(items, max) => {
            let list = v.as_array().filter(|l| l.len() <= *items)?;
            list.iter()
                .map(|s| {
                    s.as_str()
                        .map(|s| Value::String(crate::core::truncate_chars(s, *max).to_owned()))
                })
                .collect::<Option<Vec<_>>>()
                .map(Value::Array)
        }
        F::Bool => v.as_bool().map(Value::Bool),
        F::Int(lo, hi) => v.as_i64().filter(|n| n >= lo && n <= hi).map(Value::from),
        F::Num(lo, hi) => v.as_f64().filter(|n| n >= lo && n <= hi).map(Value::from),
        F::Choice(options) => v.as_str().filter(|s| options.contains(s)).map(Value::from),
        F::Id => v.as_str().filter(|s| s.len() <= 64).map(Value::from),
        F::Ids(items) => {
            let list = v.as_array().filter(|l| l.len() <= *items)?;
            list.iter()
                .all(|s| s.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 64))
                .then(|| v.clone())
        }
        F::Map(items) => {
            let map = v.as_object().filter(|m| m.len() <= *items)?;
            // null removes one (the data is merged).
            let ok = |k: &String, v: &Value| {
                (1..=40).contains(&k.chars().count())
                    && (v.is_null() || v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 64))
            };
            map.iter().all(|(k, v)| ok(k, v)).then(|| v.clone())
        }
        F::Object(max) => v
            .is_object()
            .then(|| v.to_string().len() <= *max)
            .filter(|ok| *ok)
            .map(|_| v.clone()),
        F::Nested(inner) => clean(inner, v).ok(),
        F::Members(items) => {
            let list = v.as_array().filter(|l| l.len() <= *items)?;
            let mut seen = std::collections::HashSet::new();
            list.iter()
                .map(|m| {
                    let id = m["id"].as_str().filter(|s| !s.is_empty() && s.len() <= 64 && seen.insert(s.to_string()))?;
                    Some(serde_json::json!({ "id": id, "muted": m["muted"].as_bool().unwrap_or(false) }))
                })
                .collect::<Option<Vec<_>>>()
                .map(Value::Array)
        }
    }
}

/// The patch as kept: known keys only, each checked; `null` passes (it removes the key).
pub fn clean(spec: &[(&str, F)], patch: &Value) -> Result<Value, String> {
    let body = patch
        .as_object()
        .ok_or_else(|| "bad_field: data".to_string())?;
    let mut kept = Map::new();
    for (key, rule) in spec {
        match body.get(*key) {
            None => {}
            Some(Value::Null) => {
                kept.insert((*key).to_owned(), Value::Null);
            }
            Some(v) => {
                kept.insert(
                    (*key).to_owned(),
                    field(rule, v).ok_or_else(|| format!("bad_field: {key}"))?,
                );
            }
        }
    }
    Ok(Value::Object(kept))
}

/// Ids a cleaned patch points at, by what they are: (worlds, files, characters).
pub fn references(data: &Value) -> (Vec<String>, Vec<String>, Vec<String>) {
    let strings = |v: &Value| {
        v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s.as_str().map(str::to_owned))
            .collect::<Vec<_>>()
    };
    let worlds = data["world"]
        .as_str()
        .filter(|w| !w.is_empty())
        .map(|w| vec![w.to_owned()])
        .unwrap_or_default();
    let members = data["members"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str().map(str::to_owned))
        .collect();
    let mut files = strings(&data["gallery"]);
    files.extend(
        data["expressions"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(_, id)| id.as_str().map(str::to_owned)),
    );
    files.extend(
        data["background"]
            .as_str()
            .filter(|b| !b.is_empty())
            .map(str::to_owned),
    );
    (worlds, files, members)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_patch_keeps_known_fields_checked() {
        let ok = clean(CHARACTER, &json!({ "description": "kind", "talkativeness": 0.8, "tools": true, "nonsense": 1, "scenario": null })).unwrap();
        assert_eq!(
            ok,
            json!({ "description": "kind", "talkativeness": 0.8, "tools": true, "scenario": null }),
            "unknown keys go, null passes"
        );
        assert_eq!(
            clean(CHARACTER, &json!({ "talkativeness": 2 })),
            Err("bad_field: talkativeness".into())
        );
        assert_eq!(
            clean(CHARACTER, &json!({ "alternate_greetings": ["a", 3] })),
            Err("bad_field: alternate_greetings".into())
        );
        assert_eq!(
            clean(
                CHARACTER,
                &json!({ "depth_prompt": { "depth": 4, "role": "narrator" } })
            ),
            Err("bad_field: depth_prompt".into())
        );
        assert_eq!(
            clean(
                CHARACTER,
                &json!({ "depth_prompt": { "depth": 4, "role": "user", "x": 1 } })
            )
            .unwrap(),
            json!({ "depth_prompt": { "depth": 4, "role": "user" } })
        );
        assert_eq!(clean(CHARACTER, &json!([])), Err("bad_field: data".into()));
        assert_eq!(clean(CHARACTER, &json!({ "sampling": { "temperature": 0.9, "min_p": 0.05, "top_k": null, "seed": 1 } })).unwrap(), json!({ "sampling": { "temperature": 0.9, "min_p": 0.05, "top_k": null } }), "null clears one; unknown ones go");
        assert!(clean(CHARACTER, &json!({ "sampling": { "temperature": 9 } })).is_err());
        let long = "é".repeat(LONG + 5);
        assert_eq!(
            clean(CHARACTER, &json!({ "first_mes": long })).unwrap()["first_mes"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            LONG,
            "cut, not refused"
        );
    }

    #[test]
    fn members_are_unique_in_order() {
        let ok = clean(GROUP, &json!({ "members": [{ "id": "b" }, { "id": "a", "muted": true }], "strategy": "pooled" })).unwrap();
        assert_eq!(
            ok["members"],
            json!([{ "id": "b", "muted": false }, { "id": "a", "muted": true }])
        );
        assert!(
            clean(GROUP, &json!({ "members": [{ "id": "a" }, { "id": "a" }] })).is_err(),
            "twice the same"
        );
        assert!(clean(GROUP, &json!({ "strategy": "chaos" })).is_err());
        assert_eq!(
            references(&ok),
            (vec![], vec![], vec!["b".to_owned(), "a".to_owned()])
        );
    }

    #[test]
    fn a_chats_goal_work_mode_and_routines_are_kept() {
        let ok = clean(BINDING, &json!({ "goal": "open a bakery", "work": true, "routines": { "r1": { "at": "09:00", "text": "Check my downloads" } } })).unwrap();
        assert_eq!(
            (ok["goal"].as_str(), ok["work"].as_bool()),
            (Some("open a bakery"), Some(true)),
            "kept, not dropped on their way in"
        );
        assert_eq!(ok["routines"]["r1"]["at"], "09:00");
        let own = clean(
            BINDING,
            &json!({ "images": { "nsfw_ceiling": "suggestive", "writer": "tool", "steps": 99 } }),
        )
        .unwrap();
        assert_eq!(
            own["images"],
            json!({ "nsfw_ceiling": "suggestive", "writer": "tool" }),
            "a chat's picture settings: known ones only"
        );
        assert!(clean(BINDING, &json!({ "images": { "nsfw_ceiling": "wild" } })).is_err());
        let worn = clean(
            BINDING,
            &json!({ "outfits": { "c1": "kimono", "c2": null } }),
        )
        .unwrap();
        assert_eq!(
            worn["outfits"],
            json!({ "c1": "kimono", "c2": null }),
            "what each one wears here; null: by the place again"
        );
        let card = clean(CHARACTER, &json!({ "outfits": { "kimono": { "cover": "f1", "when": "festival", "nsfw": false } }, "expressions": { "joy#2@kimono": "f2" } })).unwrap();
        assert_eq!(card["expressions"]["joy#2@kimono"], "f2");
        let tools = clean(
            CHARACTER,
            &json!({ "tools": true, "tool_names": ["read", "bash"] }),
        )
        .unwrap();
        assert_eq!(tools["tool_names"], json!(["read", "bash"]));
    }

    #[test]
    fn expressions_are_pictures_by_emotion() {
        let ok = clean(CHARACTER, &json!({ "expressions": { "joy": "f1", "anger": "f2" }, "background": "f3", "gallery": ["f0"] })).unwrap();
        let (_, files, _) = references(&ok);
        assert_eq!(files.len(), 4, "every picture is checked as the person's");
        assert!(files.contains(&"f2".to_owned()) && files.contains(&"f3".to_owned()));
        assert!(clean(CHARACTER, &json!({ "expressions": { "joy": 1 } })).is_err());
        assert!(clean(CHARACTER, &json!({ "expressions": { "": "f1" } })).is_err());
        assert!(clean(CHARACTER, &json!({ "expressions": { "joy": "" } })).is_err());
        assert!(
            clean(CHARACTER, &json!({ "expressions": { "joy": null } })).is_ok(),
            "null takes one away"
        );
    }
}
