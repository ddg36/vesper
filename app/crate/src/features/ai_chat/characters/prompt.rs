// The prompt of a character chat, built for every turn (SillyTavern's order
// for chat models): the main prompt, lore before, the card (description,
// personality, scenario), lore after, the Author's Note when it sits at the
// top, the persona, examples, retrieved data; then what goes inside the
// conversation at a depth (0 = after the last message): the Author's Note,
// the character's note, deep lore, the persona, retrieved data, the
// post-history instructions and a group's nudge. vesper's Pi extension
// (pi-extension/characters.ts) asks for it before each turn and puts it in.
//
// `{{original}}` is Pi's own system prompt (its tools, the project's
// instructions) in the person's main prompt; in a card's own main prompt it
// is the person's main prompt, as in SillyTavern. A card with tools on keeps
// Pi's prompt first. Route: POST /api/ai-chat/pi/roleplay (Pi only).

use axum::extract::{Path, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::binding;
use super::library::{self, Kind};
use super::worlds::{self, Woken};
use crate::api::ApiError;
use crate::core::auth::AuthError;
use crate::core::sessions::Caller;
use crate::state::AppState;

const ADULT_RULE: &str = "[Adult fiction between adults: when the story leads there, sexual and explicit content is welcome, written vividly in {{char}}'s own voice, with no fade to black. {{char}} keeps their personality, will and limits, and may refuse.]";
const SUGGESTIVE_RULE: &str = "[Romance between adults: desire, kisses, touch and tension are welcome in {{char}}'s own voice; nothing explicit. Where the story would go further, the scene cuts away.]";
const MINOR_RULE: &str =
    "[{{char}} reads as a minor: nothing sexual or suggestive involving {{char}}, ever.]";
const PICTURE_ASK: &str = "[Pictures: when this moment is worth a picture, end the reply with one line <image>…</image>: in English, comma-separated keywords for an image generator: who is in it, how each looks and what they wear now, their faces and poses, what happens, the place, time of day and light. No art style words, nothing sexual. Not every reply; never mention it in the story.]";
const PICTURE_TOOL: &str = "[Pictures: when this moment is worth a picture, call send_picture at the end of your reply, its description in English image-generator keywords (who, how they look and what they wear now, faces, poses, what happens, the place, the light), rating safe; or edit: true to change your own look. At most one per scene; never mention the tool in the story.]";
const PICTURE_TOOL_ADULT: &str = "[Pictures: when this moment is worth a picture, call send_picture at the end of your reply, its description in English image-generator keywords (who, how they look and what they wear now, faces, poses, what happens, the place, the light) and its rating as the moment really is; or edit: true to change your own look. Everyone is an adult. At most one per scene; never mention the tool in the story.]";
const WORK_IN_CHARACTER: &str = "[You can work with tools (files, terminal, the web) and stay {{char}} while you do: say what you are doing in your own voice, briefly; the commands and their output are shown apart. Ask before anything that deletes or cannot be undone.]";
const PICTURE_ASK_ADULT: &str = "[Pictures: when this moment is worth a picture, end the reply with one line <image>…</image>: first its rating as the moment is, [safe], [suggestive] or [explicit], then in English, comma-separated keywords for an image generator: who is in it, how each looks and what they wear now, their faces and poses, what happens, the place, time of day and light. No art style words; everyone is an adult. Not every reply; never mention it in the story.]";

pub struct Card {
    pub id: String,
    pub name: String,
    pub data: Value,
}

pub struct Scene<'a> {
    /// {{user}}: the persona's name, else the person's.
    pub user: &'a str,
    pub speaker: &'a Card,
    /// A group's members in list order (the speaker among them); empty alone.
    pub members: &'a [Card],
    pub muted: &'a [String],
    pub group: Option<&'a Value>,
    pub persona: Option<&'a Value>,
    /// The chat's own data (scenario override, Author's Note).
    pub chat: &'a Value,
    pub settings: &'a Value,
    pub lore: &'a [Woken],
    pub bank: &'a [String],
    /// The person's messages so far, this one included (the Author's Note's frequency).
    pub user_turns: usize,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Injection {
    pub depth: u32,
    pub role: String,
    pub text: String,
    /// Where it comes from (the prompt inspector's "why it is here"): note, card, lore, persona, bank,
    /// post_history, group, language, goal.
    pub source: &'static str,
}

#[derive(Serialize, Debug)]
pub struct Built {
    pub system: String,
    pub injections: Vec<Injection>,
    pub tools: bool,
    /// The only tools the character keeps (its card's list); empty: all of Pi's.
    pub tool_names: Vec<String>,
}

pub struct Names<'a> {
    pub char: &'a str,
    pub user: &'a str,
    pub group: &'a str,
    pub solo: bool,
}

/// The macros a card may carry, filled in; unknown ones and {{original}} stay.
/// `pick(n)` chooses one of n ({{random}}).
pub fn expand(text: &str, n: &Names, pick: &mut dyn FnMut(usize) -> usize) -> String {
    let re = regex::Regex::new(r"(?is)\{\{//.*?\}\}|\{\{\s*random\s*::?\s*(.*?)\}\}|\{\{\s*(char|user|group|charifnotgroup|time|date|weekday|isotime|isodate|newline|trim|noop)\s*\}\}|<(bot|user|char)>").expect("regex");
    let now = chrono::Local::now();
    re.replace_all(text, |c: &regex::Captures| {
        if let Some(options) = c.get(1) {
            let options = options.as_str();
            let list: Vec<&str> = if options.contains("::") {
                options.split("::").collect()
            } else {
                options.split(',').collect()
            };
            return list[pick(list.len()).min(list.len() - 1)].trim().to_owned();
        }
        let name = c
            .get(2)
            .or(c.get(3))
            .map(|m| m.as_str().to_lowercase())
            .unwrap_or_default();
        match name.as_str() {
            "char" | "bot" => n.char.to_owned(),
            "user" => n.user.to_owned(),
            "group" => n.group.to_owned(),
            "charifnotgroup" => (if n.solo { n.char } else { n.group }).to_owned(),
            "time" => now.format("%-I:%M %p").to_string(),
            "date" => now.format("%B %-d, %Y").to_string(),
            "weekday" => now.format("%A").to_string(),
            "isotime" => now.format("%H:%M").to_string(),
            "isodate" => now.format("%Y-%m-%d").to_string(),
            "newline" => "\n".to_owned(),
            _ => String::new(),
        }
    })
    .into_owned()
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").trim().to_owned()
}

/// A card's example chats: the blocks between <START> marks.
pub fn example_blocks(examples: &str) -> Vec<String> {
    let start = regex::Regex::new(r"(?i)<start>").expect("regex");
    start
        .split(examples)
        .map(str::trim)
        .filter(|b| !b.is_empty())
        .map(str::to_owned)
        .collect()
}

pub fn build(scene: &Scene, pick: &mut dyn FnMut(usize) -> usize) -> Built {
    let speaker = scene.speaker;
    let settings = scene.settings;
    let in_group = !scene.members.is_empty();
    let group_names = scene
        .members
        .iter()
        .map(|c| c.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let mut fill = |t: &str, char: &str| {
        expand(
            t,
            &Names {
                char,
                user: scene.user,
                group: &group_names,
                solo: !in_group,
            },
            pick,
        )
    };
    let lore = |position: &str| {
        scene
            .lore
            .iter()
            .filter(|w| w.position == position)
            .map(|w| w.content.as_str())
            .collect::<Vec<_>>()
            .join("\n")
    };
    // Tools: the card's (all of Pi's, or its own list), or this chat's work mode (all, for this chat).
    let working = scene.chat["work"].as_bool().unwrap_or(false);
    let listed: Vec<String> = speaker.data["tool_names"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_owned)
        .collect();
    let tools = working || speaker.data["tools"].as_bool().unwrap_or(false);
    let tool_names = if working { vec![] } else { listed };

    let person_main = text(&settings["main_prompt"]);
    let own_main = text(&speaker.data["system_prompt"]);
    let mut main = if own_main.is_empty() {
        person_main.clone()
    } else {
        own_main.replace("{{original}}", &person_main)
    };
    if tools && !main.contains("{{original}}") {
        main = format!("{{{{original}}}}\n\n{main}");
    }
    let lore_in_main = main.contains("{{lore}}");
    if lore_in_main {
        main = main.replace(
            "{{lore}}",
            &[lore("before_char"), lore("after_char")]
                .into_iter()
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join("\n"),
        );
    }
    let mut parts: Vec<String> = vec![fill(&main, &speaker.name)];
    if !lore_in_main {
        parts.push(lore("before_char"));
    }

    let mode = scene
        .group
        .and_then(|g| g["card_mode"].as_str())
        .unwrap_or("swap");
    let cards: Vec<&Card> = if !in_group || mode == "swap" {
        vec![speaker]
    } else {
        scene
            .members
            .iter()
            .filter(|c| {
                mode == "join_include_muted" || c.id == speaker.id || !scene.muted.contains(&c.id)
            })
            .collect()
    };
    let joined = cards.len() > 1;
    let prefix = scene
        .group
        .map(|g| text(&g["join_prefix"]))
        .unwrap_or_default();
    let suffix = scene
        .group
        .map(|g| text(&g["join_suffix"]))
        .unwrap_or_default();
    let mut field = |label: &str, value: String, card: &Card| {
        if value.is_empty() {
            return String::new();
        }
        let wrap = |t: &str| t.replace("<FIELDNAME>", label);
        let whole = if joined {
            [wrap(&prefix), value, wrap(&suffix)]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            value
        };
        fill(&whole, &card.name)
    };
    for card in &cards {
        parts.push(field("description", text(&card.data["description"]), card));
    }
    for card in &cards {
        let personality = text(&card.data["personality"]);
        let value = if personality.is_empty() {
            personality
        } else {
            format!("{}'s personality: {personality}", card.name)
        };
        parts.push(field("personality", value, card));
    }
    let override_scenario = text(&scene.chat["scenario"]);
    if override_scenario.is_empty() {
        for card in &cards {
            let scenario = text(&card.data["scenario"]);
            let value = if scenario.is_empty() {
                scenario
            } else {
                format!("Scenario: {scenario}")
            };
            parts.push(field("scenario", value, card));
        }
    } else {
        parts.push(fill(
            &format!("Scenario: {override_scenario}"),
            &speaker.name,
        ));
    }
    if !lore_in_main {
        parts.push(lore("after_char"));
    }

    let note = {
        let mut n = settings["note"].clone();
        if scene.chat["note"].is_object() {
            binding::merge(&mut n, &scene.chat["note"]);
        }
        n
    };
    let frequency = note["frequency"].as_u64().unwrap_or(1) as usize;
    let note_due = frequency > 0 && scene.user_turns.max(1) % frequency == 0;
    let note_text = if note_due {
        text(&note["text"])
    } else {
        String::new()
    };
    let persona = scene
        .persona
        .filter(|p| !text(&p["description"]).is_empty());
    let persona_at = persona
        .map(|p| p["position"].as_str().unwrap_or("in_prompt"))
        .unwrap_or("none");
    // At the top / bottom of the Author's Note: only when there is a note.
    let persona_in_note = |at: &str| {
        if persona_at == at && !note_text.is_empty() {
            text(&persona.expect("checked")["description"])
        } else {
            String::new()
        }
    };
    let author_note = [
        lore("before_an"),
        persona_in_note("top_an"),
        note_text.clone(),
        persona_in_note("bottom_an"),
        lore("after_an"),
    ]
    .into_iter()
    .filter(|t| !t.is_empty())
    .collect::<Vec<_>>()
    .join("\n");
    let note_in_chat = note["position"].as_str() != Some("after_scenario");
    if !note_in_chat {
        parts.push(fill(&author_note, &speaker.name));
    }

    if persona_at == "in_prompt" {
        parts.push(fill(
            &text(&persona.expect("checked")["description"]),
            &speaker.name,
        ));
    }

    parts.push(lore("before_examples"));
    let examples: Vec<String> = cards
        .iter()
        .flat_map(|card| {
            example_blocks(&text(&card.data["mes_example"]))
                .into_iter()
                .map(|b| (b, card.name.clone()))
                .collect::<Vec<_>>()
        })
        .map(|(block, name)| fill(&format!("[Example chat]\n{block}"), &name))
        .collect();
    if !examples.is_empty() {
        parts.push(format!(
            "Example dialogue (how {} writes; not part of this chat):\n{}\n\n[Start a new chat]",
            speaker.name,
            examples.join("\n\n")
        ));
    }
    parts.push(lore("after_examples"));

    let bank = &settings["bank"];
    let bank_text = (!scene.bank.is_empty())
        .then(|| text(&bank["template"]).replace("{{text}}", &scene.bank.join("\n\n")));
    let bank_in_chat = bank["position"].as_str() == Some("in_chat");
    if let (Some(b), false) = (&bank_text, bank_in_chat) {
        parts.push(b.clone());
    }
    if in_group {
        parts.push(fill(
            "This is a group chat. Members: {{group}}. You write only {{char}}'s replies.",
            &speaker.name,
        ));
    }
    let system = parts
        .into_iter()
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");

    let mut injections = vec![];
    let mut inject = |source: &'static str, depth: u64, role: &Value, text: String| {
        if !text.trim().is_empty() {
            injections.push(Injection {
                depth: depth.min(999) as u32,
                role: role.as_str().unwrap_or("system").to_owned(),
                text: text.trim().to_owned(),
                source,
            });
        }
    };
    if note_in_chat {
        inject(
            "note",
            note["depth"].as_u64().unwrap_or(4),
            &note["role"],
            fill(&author_note, &speaker.name),
        );
    }
    for card in &cards {
        let dp = &card.data["depth_prompt"];
        inject(
            "card",
            dp["depth"].as_u64().unwrap_or(4),
            &dp["role"],
            fill(&text(&dp["prompt"]), &card.name),
        );
    }
    for w in scene.lore.iter().filter(|w| w.position == "at_depth") {
        inject(
            "lore",
            w.depth as u64,
            &json!(w.role),
            fill(&w.content, &speaker.name),
        );
    }
    if persona_at == "at_depth" {
        let p = persona.expect("checked");
        inject(
            "persona",
            p["depth"].as_u64().unwrap_or(2),
            &p["role"],
            fill(&text(&p["description"]), &speaker.name),
        );
    }
    if let (Some(b), true) = (bank_text, bank_in_chat) {
        inject(
            "bank",
            bank["depth"].as_u64().unwrap_or(2),
            &json!("system"),
            b,
        );
    }
    let person_post = text(&settings["post_history"]);
    let own_post = text(&speaker.data["post_history_instructions"]);
    let post = if own_post.is_empty() {
        person_post.clone()
    } else {
        own_post.replace("{{original}}", &person_post)
    };
    inject(
        "post_history",
        0,
        &json!("system"),
        fill(&post, &speaker.name),
    );
    if in_group {
        inject(
            "group",
            0,
            &json!("system"),
            fill(&text(&settings["group_nudge"]), &speaker.name),
        );
    }
    // What the character is after in this chat (life mode's goal): its own drive, not the person's order.
    let goal = text(&scene.chat["goal"]);
    if !goal.is_empty() {
        inject(
            "goal",
            1,
            &json!("system"),
            fill(
                &format!("[What {{{{char}}}} is after, in their own heart: {goal}]"),
                &speaker.name,
            ),
        );
    }
    if let Some(rule) = language_rule(&scene.chat["language"], &settings["language"]) {
        inject("language", 0, &json!("system"), rule);
    }
    // Pictures written by the character itself (Pictures settings → written by the character): with
    // pictures on their own, the reply that is worth one ends with its <image> line, which vesper
    // draws and hides.
    // The person's picture settings as this chat has them (its NSFW ceiling, who writes its pictures).
    let images = &super::images::for_chat(&settings["images"], &scene.chat["images"]);
    let lewd = images["nsfw"].as_bool().unwrap_or(false)
        && !super::images::data_reads_as_minor(&speaker.data);
    if images["auto_every"].as_u64().unwrap_or(0) > 0 {
        match images["writer"].as_str() {
            Some("character") => inject(
                "picture",
                0,
                &json!("system"),
                fill(
                    if lewd { PICTURE_ASK_ADULT } else { PICTURE_ASK },
                    &speaker.name,
                ),
            ),
            // The same, through Pi's own tool (send_picture): structured, drawn while the story goes on.
            Some("tool") => inject(
                "picture",
                0,
                &json!("system"),
                fill(
                    if lewd {
                        PICTURE_TOOL_ADULT
                    } else {
                        PICTURE_TOOL
                    },
                    &speaker.name,
                ),
            ),
            _ => {}
        }
    }
    // Working with tools, still the character: what it does told in its voice, the commands shown apart.
    if tools {
        inject(
            "work",
            0,
            &json!("system"),
            fill(WORK_IN_CHARACTER, &speaker.name),
        );
    }
    // Adults only. With NSFW on (Pictures settings, one switch for the chat too) the adult character's
    // roleplay may go explicit where the story leads; one that reads as a child's gets the opposite rule, switch or not.
    if super::images::data_reads_as_minor(&speaker.data) {
        inject("nsfw", 0, &json!("system"), fill(MINOR_RULE, &speaker.name));
    } else if lewd {
        inject(
            "nsfw",
            0,
            &json!("system"),
            fill(
                if images["nsfw_ceiling"] == "suggestive" {
                    SUGGESTIVE_RULE
                } else {
                    ADULT_RULE
                },
                &speaker.name,
            ),
        );
    }
    Built {
        system,
        injections,
        tools,
        tool_names,
    }
}

/// The language replies are in, said last (where it weighs most): the chat's
/// own, else the person's default. Cards are mostly written in English; this
/// keeps the replies in the person's language anyway.
pub fn language_rule(chat: &Value, person: &Value) -> Option<String> {
    let own = text(chat);
    let language = if own.is_empty() { text(person) } else { own };
    match language.as_str() {
        "" | "off" => None,
        "auto" => Some("[Reply in the language the user writes in, whatever language the character's card and examples are written in.]".to_owned()),
        name => Some(format!("[Reply only in {name}, whatever language the character's card and examples are written in.]")),
    }
}

/// A random number from a fresh UUID (no rand crate for one roll).
fn random(n: usize) -> usize {
    let b = uuid::Uuid::new_v4();
    (u32::from_le_bytes(b.as_bytes()[..4].try_into().expect("4 bytes")) as usize) % n.max(1)
}

#[derive(Deserialize)]
pub struct Line {
    pub text: String,
}

#[derive(Deserialize)]
pub struct Ask {
    /// Who speaks this turn in a group (the extension was told by the app).
    speaker: Option<String>,
    /// The latest messages, newest last (lore keys and retrieval look here).
    #[serde(default)]
    recent: Vec<Line>,
    #[serde(default)]
    user_turns: usize,
}

async fn card(db: &sqlx::SqlitePool, user_id: i64, id: &str) -> Result<Option<Card>, sqlx::Error> {
    Ok(library::get_record(db, Kind::Character, user_id, id)
        .await?
        .map(|r| Card {
            id: r.id,
            name: r.name,
            data: r.data.0,
        }))
}

/// Pi's extension, before each turn of its chat: the prompt, or `active: false`
/// for a chat without a character; with the names its macros take ({{user}},
/// {{char}}…) either way, for what reaches the model without passing here
/// (the person's messages, inserted lines, Pi's own prompt).
pub async fn pi_route(
    State(state): State<AppState>,
    caller: Caller,
    Json(ask): Json<Ask>,
) -> Result<Json<Value>, ApiError> {
    if caller.client != "pi" {
        return Err(AuthError::Forbidden.into());
    }
    let chat_id = crate::api::permissions::lane_chat(&state, &caller.session_id).await?;
    Ok(Json(pack(&state, caller.user_id, chat_id, ask).await?))
}

/// POST /api/ai-chat/chats/:id/prompt-preview: what vesper puts in the chat's next request (its prompt,
/// each injection with where it comes from), built without calling the model: the inspector's dry run.
pub async fn preview_route(
    State(state): State<AppState>,
    caller: Caller,
    Path(chat_id): Path<String>,
    Json(ask): Json<Ask>,
) -> Result<Json<Value>, ApiError> {
    super::only_the_app(&caller)?;
    if !crate::core::chats::owned(&state.db, caller.user_id, &chat_id).await? {
        return Err(ApiError::new(
            axum::http::StatusCode::NOT_FOUND,
            "chat.not_found",
        ));
    }
    Ok(Json(
        pack(&state, caller.user_id, Some(chat_id), ask).await?,
    ))
}

async fn pack(
    state: &AppState,
    user_id: i64,
    chat_id: Option<String>,
    ask: Ask,
) -> Result<Value, ApiError> {
    let db = &state.db;
    let profile: (String,) = sqlx::query_as("SELECT name FROM users WHERE id = ?")
        .bind(user_id)
        .fetch_one(db)
        .await?;
    let off = json!({ "active": false, "names": { "user": profile.0, "char": "Pi", "group": "", "solo": true } });
    let Some(chat_id) = chat_id else {
        return Ok(off);
    };
    let Some(bound) = binding::load(db, user_id, &chat_id).await? else {
        return Ok(off);
    };
    let settings = binding::settings(db, user_id).await?;

    let mut members = vec![];
    let mut muted = vec![];
    let mut group_data = None;
    let speaker = if let Some(group_id) = &bound.group_id {
        let Some(group) = library::get_record(db, Kind::Group, user_id, group_id).await? else {
            return Ok(off);
        };
        for m in group.data.0["members"].as_array().into_iter().flatten() {
            let Some(id) = m["id"].as_str() else { continue };
            if let Some(c) = card(db, user_id, id).await? {
                if m["muted"].as_bool().unwrap_or(false) {
                    muted.push(c.id.clone());
                }
                members.push(c);
            }
        }
        group_data = Some(group.data.0);
        let chosen = ask
            .speaker
            .as_deref()
            .and_then(|s| members.iter().position(|c| c.id == s));
        let first_awake = members.iter().position(|c| !muted.contains(&c.id));
        match chosen
            .or(first_awake)
            .or((!members.is_empty()).then_some(0))
        {
            Some(i) => Card {
                id: members[i].id.clone(),
                name: members[i].name.clone(),
                data: members[i].data.clone(),
            },
            None => return Ok(off),
        }
    } else if let Some(character_id) = &bound.character_id {
        let Some(c) = card(db, user_id, character_id).await? else {
            return Ok(off);
        };
        c
    } else {
        return Ok(off);
    };

    let personas = library::list_records(db, Kind::Persona, user_id).await?;
    let persona_row = binding::persona_for(
        &personas,
        bound.persona_id.as_deref(),
        bound.group_id.as_deref().or(bound.character_id.as_deref()),
    );
    let user = persona_row
        .as_ref()
        .map(|p| p.name.clone())
        .unwrap_or(profile.0);

    // The lorebooks in play: the speaker's, the group's, the chat's and the ones on for every chat.
    let mut world_ids: Vec<String> = [
        speaker.data["world"].as_str(),
        group_data.as_ref().and_then(|g| g["world"].as_str()),
        bound.world_id.as_deref(),
    ]
    .into_iter()
    .flatten()
    .filter(|w| !w.is_empty())
    .map(str::to_owned)
    .collect();
    for w in library::list_records(db, Kind::World, user_id)
        .await?
        .into_iter()
        .filter(|w| w.favorite)
    {
        world_ids.push(w.id);
    }
    world_ids.dedup();
    let mut books = vec![];
    for id in world_ids
        .iter()
        .enumerate()
        .filter(|(i, id)| !world_ids[..*i].contains(id))
        .map(|(_, id)| id)
    {
        if let Some(w) = library::get_record(db, Kind::World, user_id, id).await? {
            let list = worlds::entries(db, id)
                .await?
                .into_iter()
                .map(|e| e.data.0)
                .collect();
            books.push((worlds::Scan::of(&w.data.0), list));
        }
    }
    let recent: Vec<String> = ask.recent.iter().map(|l| l.text.clone()).collect();
    let lore = worlds::wake(&books, &recent, &mut || random(100) as u32);

    let query_count = settings["bank"]["query_messages"].as_u64().unwrap_or(2) as usize;
    let query = recent[recent.len().saturating_sub(query_count)..].join("\n");
    let card_ids: Vec<String> = if members.is_empty() {
        vec![speaker.id.clone()]
    } else {
        members.iter().map(|c| c.id.clone()).collect()
    };
    let limit = settings["bank"]["retrieve"].as_u64().unwrap_or(5) as usize;
    let bank = super::bank::retrieve(db, user_id, &chat_id, &card_ids, &query, limit).await?;

    let scene = Scene {
        user: &user,
        speaker: &speaker,
        members: &members,
        muted: &muted,
        group: group_data.as_ref(),
        persona: persona_row.as_ref().map(|p| &p.data.0),
        chat: &bound.data.0,
        settings: &settings,
        lore: &lore,
        bank: &bank,
        user_turns: ask.user_turns,
    };
    let built = build(&scene, &mut random);
    Ok(json!({
        "active": true,
        "speaker": { "id": speaker.id, "name": speaker.name },
        "group": bound.group_id.is_some(),
        "system": built.system,
        "injections": built.injections,
        "tools": built.tools,
        "tool_names": built.tool_names,
        "sampling": speaker.data["sampling"],
        "names": { "user": user, "char": speaker.name, "group": members.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", "), "solo": members.is_empty() },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(id: &str, name: &str, data: Value) -> Card {
        Card {
            id: id.into(),
            name: name.into(),
            data,
        }
    }

    fn scene<'a>(speaker: &'a Card, settings: &'a Value, chat: &'a Value) -> Scene<'a> {
        Scene {
            user: "Ana",
            speaker,
            members: &[],
            muted: &[],
            group: None,
            persona: None,
            chat,
            settings,
            lore: &[],
            bank: &[],
            user_turns: 1,
        }
    }

    #[test]
    fn macros_fill_names_and_leave_original() {
        let n = Names {
            char: "Seraphina",
            user: "Ana",
            group: "Seraphina, Aqua",
            solo: true,
        };
        let mut first = |_: usize| 0;
        assert_eq!(
            expand(
                "{{char}} greets {{User}}. <BOT> and <USER>. {{original}}",
                &n,
                &mut first
            ),
            "Seraphina greets Ana. Seraphina and Ana. {{original}}"
        );
        assert_eq!(
            expand(
                "{{random::tea::coffee}} or {{random:a, b}}{{// a note}}",
                &n,
                &mut |len| len - 1
            ),
            "coffee or b"
        );
        assert_eq!(
            expand("{{charIfNotGroup}} {{unknown}}", &n, &mut first),
            "Seraphina {{unknown}}"
        );
        assert_eq!(
            example_blocks("<START>\n{{user}}: hi\n<start>\n{{char}}: hello\n<START>  "),
            vec!["{{user}}: hi", "{{char}}: hello"]
        );
    }

    #[test]
    fn a_solo_card_in_sillytaverns_order() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let chat = json!({ "note": { "text": "[Keep replies short.]", "depth": 2 } });
        let c = card(
            "c",
            "Seraphina",
            json!({
                "description": "{{char}} guards the forest.", "personality": "kind", "scenario": "A glade.",
                "mes_example": "<START>\n{{user}}: Hi\n{{char}}: Hello, {{user}}.",
                "depth_prompt": { "prompt": "{{char}} never lies.", "depth": 3, "role": "system" },
                "post_history_instructions": "{{original}} Stay warm.",
            }),
        );
        let built = build(&scene(&c, &settings, &chat), &mut |_| 0);
        let s = &built.system;
        let at = |t: &str| s.find(t).unwrap_or_else(|| panic!("{t} missing in {s}"));
        assert!(s.starts_with(
            "Write Seraphina's next reply in a fictional chat between Seraphina and Ana."
        ));
        assert!(at("Seraphina guards the forest.") < at("Seraphina's personality: kind"));
        assert!(at("Seraphina's personality: kind") < at("Scenario: A glade."));
        assert!(at("Scenario: A glade.") < at("[Example chat]\nAna: Hi\nSeraphina: Hello, Ana."));
        assert!(
            !s.contains("{{original}}"),
            "no tools: Pi's prompt stays out"
        );
        assert_eq!(
            built.injections,
            vec![
                Injection {
                    depth: 2,
                    role: "system".into(),
                    text: "[Keep replies short.]".into(),
                    source: "note"
                },
                Injection {
                    depth: 3,
                    role: "system".into(),
                    text: "Seraphina never lies.".into(),
                    source: "card"
                },
                Injection {
                    depth: 0,
                    role: "system".into(),
                    text: "Stay warm.".into(),
                    source: "post_history"
                },
            ]
        );
        assert!(!built.tools);
    }

    #[test]
    fn a_chats_goal_is_the_characters_own() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let chat = json!({ "goal": "open a bakery before winter, {{user}} or not" });
        let c = card("c", "Bulma", json!({ "description": "A genius." }));
        let built = build(&scene(&c, &settings, &chat), &mut |_| 0);
        assert!(built.injections.contains(&Injection {
            depth: 1,
            role: "system".into(),
            text:
                "[What Bulma is after, in their own heart: open a bakery before winter, Ana or not]"
                    .into(),
            source: "goal"
        }));
    }

    #[test]
    fn nsfw_is_for_adults_and_a_childs_card_never() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let chat = json!({});
        let nsfw = |built: &Built| {
            built
                .injections
                .iter()
                .find(|i| i.source == "nsfw")
                .map(|i| i.text.clone())
        };
        let adult = card(
            "a",
            "Jodie",
            json!({ "description": "A loving mother of two children." }),
        );
        assert_eq!(
            nsfw(&build(&scene(&adult, &settings, &chat), &mut |_| 0)),
            None,
            "off: nothing said"
        );
        settings["images"]["nsfw"] = json!(true);
        assert!(
            nsfw(&build(&scene(&adult, &settings, &chat), &mut |_| 0))
                .is_some_and(|t| t.contains("explicit content is welcome") && t.contains("Jodie")),
            "on: an adult's roleplay may go explicit"
        );
        let child = card("c", "Mimi", json!({ "description": "A 12-year-old girl." }));
        assert!(
            nsfw(&build(&scene(&child, &settings, &chat), &mut |_| 0))
                .is_some_and(|t| t.contains("nothing sexual")),
            "a child's card: the opposite rule, switch or not"
        );
        let capped = json!({ "images": { "nsfw_ceiling": "suggestive" } });
        assert!(
            nsfw(&build(&scene(&adult, &settings, &capped), &mut |_| 0))
                .is_some_and(|t| t.contains("nothing explicit")),
            "a chat's ceiling: romance, not explicit"
        );
        assert_eq!(
            nsfw(&build(
                &scene(
                    &adult,
                    &settings,
                    &json!({ "images": { "nsfw_ceiling": "safe" } })
                ),
                &mut |_| 0
            )),
            None,
            "safe: nothing said"
        );
    }

    #[test]
    fn the_character_writes_its_own_pictures_when_asked() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let chat = json!({});
        let c = card(
            "a",
            "Rebecca",
            json!({ "description": "A cyborg mercenary." }),
        );
        let ask = |s: &Value| {
            build(&scene(&c, s, &chat), &mut |_| 0)
                .injections
                .into_iter()
                .find(|i| i.source == "picture")
                .map(|i| i.text)
        };
        assert_eq!(ask(&settings), None, "the picture writer by default");
        settings["images"]["writer"] = json!("character");
        assert_eq!(ask(&settings), None, "only with pictures on their own");
        settings["images"]["auto_every"] = json!(1);
        assert!(
            ask(&settings).is_some_and(|t| t.contains("<image>") && t.contains("nothing sexual"))
        );
        settings["images"]["nsfw"] = json!(true);
        assert!(
            ask(&settings).is_some_and(|t| t.contains("[explicit]")),
            "with NSFW on, it rates its own picture"
        );
    }

    #[test]
    fn a_character_works_with_its_own_tools_or_the_chats_work_mode() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let chat = json!({});
        let pure = card("a", "Rebecca", json!({}));
        let b = build(&scene(&pure, &settings, &chat), &mut |_| 0);
        assert!(
            !b.tools && b.injections.iter().all(|i| i.source != "work"),
            "pure role-play"
        );
        let listed = card(
            "b",
            "Rebecca",
            json!({ "tools": true, "tool_names": ["read", "bash"] }),
        );
        let b = build(&scene(&listed, &settings, &chat), &mut |_| 0);
        assert!(
            b.tools && b.tool_names == ["read", "bash"] && b.system.starts_with("{{original}}"),
            "its own tools, Pi's prompt first"
        );
        assert!(
            b.injections
                .iter()
                .any(|i| i.source == "work" && i.text.contains("stay Rebecca")),
            "works in character"
        );
        let b = build(
            &scene(&pure, &settings, &json!({ "work": true })),
            &mut |_| 0,
        );
        assert!(
            b.tools && b.tool_names.is_empty(),
            "work mode: every tool, in this chat only"
        );
        settings["images"]["writer"] = json!("tool");
        settings["images"]["auto_every"] = json!(1);
        let b = build(&scene(&pure, &settings, &chat), &mut |_| 0);
        assert!(b.injections.iter().any(|i| i.source == "picture"
            && i.text.contains("call send_picture")
            && i.text.contains("rating safe")));
    }

    #[test]
    fn tools_keep_pis_prompt_and_overrides_win() {
        let settings = binding::defaults();
        let chat = json!({ "scenario": "A spaceship.", "note": { "text": "Note", "position": "after_scenario", "frequency": 2 } });
        let c = card(
            "c",
            "Engineer",
            json!({ "system_prompt": "You are {{char}}, a careful engineer.", "scenario": "A lab.", "tools": true }),
        );
        let mut s = scene(&c, &settings, &chat);
        let built = build(&s, &mut |_| 0);
        assert!(
            built
                .system
                .starts_with("{{original}}\n\nYou are Engineer, a careful engineer."),
            "{}",
            built.system
        );
        assert!(
            built.system.contains("Scenario: A spaceship.") && !built.system.contains("A lab."),
            "the chat's scenario wins"
        );
        assert!(
            !built.system.contains("Note"),
            "frequency 2: not on the first message"
        );
        s.user_turns = 2;
        assert!(
            build(&s, &mut |_| 0).system.contains("Note"),
            "on the second, after the scenario"
        );
        assert!(built.tools);
    }

    #[test]
    fn a_group_swaps_or_joins_cards() {
        let mut settings = binding::defaults();
        settings["main_prompt"] = json!("Main for {{char}}.");
        settings["language"] = json!("off");
        let chat = json!({});
        let members = vec![
            card("a", "Aqua", json!({ "description": "Aqua is a goddess." })),
            card(
                "m",
                "Megumin",
                json!({ "description": "Megumin casts explosions." }),
            ),
        ];
        let swap = json!({ "card_mode": "swap" });
        let mut s = scene(&members[1], &settings, &chat);
        s.members = &members;
        s.group = Some(&swap);
        let built = build(&s, &mut |_| 0);
        assert!(
            built.system.contains("Megumin casts explosions.")
                && !built.system.contains("Aqua is a goddess."),
            "swap: the speaker's card"
        );
        assert!(built
            .system
            .contains("Members: Aqua, Megumin. You write only Megumin's replies."));
        assert_eq!(
            built.injections.last().unwrap().text,
            "[Write the next reply only as Megumin.]"
        );

        let join = json!({ "card_mode": "join_exclude_muted", "join_prefix": "<{{char}}'s <FIELDNAME>>", "join_suffix": "</{{char}}>" });
        let muted = vec!["a".to_owned()];
        s.group = Some(&join);
        s.muted = &muted;
        assert!(
            !build(&s, &mut |_| 0).system.contains("Aqua is a goddess."),
            "a muted member left out"
        );
        s.muted = &[];
        let joined = build(&s, &mut |_| 0).system;
        assert!(
            joined.contains("<Aqua's description>\nAqua is a goddess.\n</Aqua>"),
            "{joined}"
        );
        assert!(joined.contains("<Megumin's description>\nMegumin casts explosions.\n</Megumin>"));
    }

    #[test]
    fn replies_keep_the_persons_language() {
        assert_eq!(language_rule(&json!(""), &json!("off")), None);
        assert!(language_rule(&json!(null), &json!("auto"))
            .unwrap()
            .contains("the language the user writes in"));
        assert_eq!(language_rule(&json!("Spanish"), &json!("auto")).unwrap(), "[Reply only in Spanish, whatever language the character's card and examples are written in.]", "the chat's own wins");
        let settings = binding::defaults();
        let chat = json!({ "language": "Japanese" });
        let c = card("c", "Aqua", json!({ "description": "A goddess." }));
        let built = build(&scene(&c, &settings, &chat), &mut |_| 0);
        assert!(
            built
                .injections
                .last()
                .unwrap()
                .text
                .contains("Reply only in Japanese"),
            "said last, at depth 0"
        );
        assert_eq!(built.injections.last().unwrap().depth, 0);
    }

    #[test]
    fn lore_persona_and_bank_find_their_places() {
        let mut settings = binding::defaults();
        settings["bank"]["position"] = json!("in_chat");
        let chat = json!({});
        let c = card("c", "Seraphina", json!({ "description": "Desc." }));
        let lore = vec![
            Woken {
                position: "before_char".into(),
                depth: 4,
                role: "system".into(),
                order: 1,
                content: "World before.".into(),
            },
            Woken {
                position: "at_depth".into(),
                depth: 1,
                role: "user".into(),
                order: 2,
                content: "{{user}} is tired.".into(),
            },
        ];
        let persona =
            json!({ "description": "{{user}} is a knight.", "position": "at_depth", "depth": 5 });
        let bank = vec!["Eldoria was founded in 902.".to_owned()];
        let mut s = scene(&c, &settings, &chat);
        s.lore = &lore;
        s.persona = Some(&persona);
        s.bank = &bank;
        let built = build(&s, &mut |_| 0);
        assert!(built.system.find("World before.").unwrap() < built.system.find("Desc.").unwrap());
        assert!(built.injections.contains(&Injection {
            depth: 1,
            role: "user".into(),
            text: "Ana is tired.".into(),
            source: "lore"
        }));
        assert!(built.injections.contains(&Injection {
            depth: 5,
            role: "system".into(),
            text: "Ana is a knight.".into(),
            source: "persona"
        }));
        assert!(built.injections.contains(&Injection {
            depth: 2,
            role: "system".into(),
            text: "Related information:\nEldoria was founded in 902.".into(),
            source: "bank"
        }));

        let main_with_lore = json!({ "description": "Desc.", "system_prompt": "Lore: {{lore}}" });
        let c2 = card("c", "Seraphina", main_with_lore);
        let mut s2 = scene(&c2, &settings, &chat);
        s2.lore = &lore;
        assert!(
            build(&s2, &mut |_| 0)
                .system
                .starts_with("Lore: World before."),
            "{{lore}} takes it"
        );
    }

    #[test]
    fn a_persona_at_the_authors_note_needs_a_note() {
        let mut settings = binding::defaults();
        settings["language"] = json!("off");
        let c = card("c", "Seraphina", json!({}));
        let persona = json!({ "description": "{{user}} is a knight.", "position": "top_an" });
        let no_note = json!({});
        let mut s = scene(&c, &settings, &no_note);
        s.persona = Some(&persona);
        assert!(
            !format!("{:?}", build(&s, &mut |_| 0)).contains("knight"),
            "no note, no persona"
        );
        let with_note = json!({ "note": { "text": "[Short replies.]" } });
        let mut s = scene(&c, &settings, &with_note);
        s.persona = Some(&persona);
        assert!(build(&s, &mut |_| 0)
            .injections
            .iter()
            .any(|i| i.text == "Ana is a knight.\n[Short replies.]"));
    }
}
