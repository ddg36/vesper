// Data Bank: documents the model may draw on (retrieval-augmented replies),
// for every chat (global), one character (also when it speaks in a group) or
// one chat. Each document's text is split into chunks; before a turn the
// latest messages search them (SQLite FTS5, BM25) and the best chunks go in
// the prompt (prompt.rs). Sources: written by hand, a file read in the
// browser (text, Markdown, HTML, PDF, ePub), a web page, a web search, a
// YouTube video's transcript.
// ponytail: keyword search (BM25), no embeddings; add a vector index over
// the same chunks when an embedding model is configured.
// Routes: /api/ai-chat/bank (list, add), …/bank/:id (get, patch, delete),
// …/bank/web, …/bank/search, …/bank/youtube, …/bank/rechunk, …/bank/query.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;

use super::binding;
use super::library::all_theirs;
use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::core::{chats, now_ms, truncate_chars};
use crate::state::AppState;

const TEXT_MAX: usize = 5_000_000;
const SOURCES: [&str; 5] = ["notepad", "file", "web", "youtube", "search"];
/// Words too common to help a search.
const STOPWORDS: &[&str] = &[
    "the", "and", "you", "your", "are", "for", "with", "that", "this", "was", "but", "not", "have",
    "has", "had", "what", "she", "her", "his", "him", "they", "them", "from", "will", "would",
    "can", "could", "there", "their", "then", "than", "about", "into", "just", "like", "all",
    "que", "los", "las", "una", "uno", "por", "para", "con", "del", "pero", "más", "como", "esta",
    "este", "eso", "esa", "son", "fue", "muy",
];

#[derive(Serialize, sqlx::FromRow, Debug)]
pub struct Document {
    pub id: String,
    pub scope: String,
    pub character_id: Option<String>,
    pub chat_id: Option<String>,
    pub name: String,
    pub source: String,
    pub source_url: String,
    pub enabled: bool,
    pub chars: i64,
    pub chunks: i64,
    pub preview: String,
    pub created_at: i64,
    pub updated_at: i64,
}

const COLUMNS: &str = "d.id, d.scope, d.character_id, d.chat_id, d.name, d.source, d.source_url, d.enabled, length(d.text) AS chars,
  (SELECT count(*) FROM bank_chunks c WHERE c.document_id = d.id) AS chunks, substr(d.text, 1, 240) AS preview, d.created_at, d.updated_at";

/// The text in chunks of about `size` characters, cut at the boundary given,
/// else a blank line, a line end, a sentence end or a space (in the window's
/// last two thirds); each repeats `overlap_pct` % of the one before.
pub fn chunks(text: &str, size: usize, overlap_pct: usize, boundary: &str) -> Vec<String> {
    let at: Vec<usize> = text
        .char_indices()
        .map(|(i, _)| i)
        .chain(std::iter::once(text.len()))
        .collect();
    let n = at.len() - 1;
    let size = size.max(50);
    let overlap = size * overlap_pct.min(50) / 100;
    let mut out = vec![];
    let mut start = 0;
    while start < n {
        let end = (start + size).min(n);
        let mut cut = end;
        if end < n {
            let window = &text[at[start]..at[end]];
            for sep in [boundary, "\n\n", "\n", ". ", " "]
                .into_iter()
                .filter(|s| !s.is_empty())
            {
                if let Some(p) = window.rfind(sep).filter(|p| *p >= window.len() / 3) {
                    cut = at
                        .binary_search(&(at[start] + p + sep.len()))
                        .unwrap_or(end);
                    break;
                }
            }
        }
        let piece = text[at[start]..at[cut]].trim();
        if !piece.is_empty() {
            out.push(piece.to_owned());
        }
        if cut >= n {
            break;
        }
        start = cut.saturating_sub(overlap).max(start + 1);
    }
    out
}

/// The words worth searching for, as an FTS5 query (`"w1" OR "w2"`), or None.
pub fn fts_query(text: &str) -> Option<String> {
    let mut words: Vec<String> = vec![];
    for w in text
        .split(|c: char| !c.is_alphanumeric())
        .map(str::to_lowercase)
    {
        if w.chars().count() >= 3 && !STOPWORDS.contains(&w.as_str()) && !words.contains(&w) {
            words.push(w);
        }
        if words.len() == 32 {
            break;
        }
    }
    (!words.is_empty()).then(|| {
        words
            .iter()
            .map(|w| format!("\"{w}\""))
            .collect::<Vec<_>>()
            .join(" OR ")
    })
}

/// The best chunks for `query` among the documents a chat may see (global,
/// its characters', its own), in their documents' order.
pub async fn retrieve(
    db: &SqlitePool,
    user_id: i64,
    chat_id: &str,
    characters: &[String],
    query: &str,
    limit: usize,
) -> Result<Vec<String>, sqlx::Error> {
    let Some(q) = fts_query(query).filter(|_| limit > 0) else {
        return Ok(vec![]);
    };
    let marks = vec!["?"; characters.len()].join(", ");
    let sql = format!(
        "SELECT c.document_id, c.seq, c.text FROM bank_search s JOIN bank_chunks c ON c.id = s.rowid JOIN bank_documents d ON d.id = c.document_id
         WHERE bank_search MATCH ? AND d.user_id = ? AND d.enabled = 1
           AND (d.scope = 'global' OR d.chat_id = ? OR d.character_id IN ({}))
         ORDER BY bm25(bank_search) LIMIT ?",
        if marks.is_empty() { "NULL" } else { &marks }
    );
    let mut query = sqlx::query_as::<_, (String, i64, String)>(&sql)
        .bind(q)
        .bind(user_id)
        .bind(chat_id);
    for c in characters {
        query = query.bind(c);
    }
    let mut found = query.bind(limit as i64).fetch_all(db).await?;
    found.sort_by(|a, b| (&a.0, a.1).cmp(&(&b.0, b.1)));
    Ok(found.into_iter().map(|(_, _, t)| t).collect())
}

async fn rechunk(
    db: &SqlitePool,
    user_id: i64,
    document_id: &str,
    text: &str,
) -> Result<(), sqlx::Error> {
    let s = binding::settings(db, user_id).await?;
    let bank = &s["bank"];
    let pieces = chunks(
        text,
        bank["chunk_size"].as_u64().unwrap_or(1500) as usize,
        bank["overlap"].as_u64().unwrap_or(10) as usize,
        bank["boundary"].as_str().unwrap_or(""),
    );
    let mut tx = db.begin().await?;
    sqlx::query("DELETE FROM bank_chunks WHERE document_id = ?")
        .bind(document_id)
        .execute(&mut *tx)
        .await?;
    for (i, piece) in pieces.iter().enumerate() {
        sqlx::query("INSERT INTO bank_chunks (document_id, seq, text) VALUES (?, ?, ?)")
            .bind(document_id)
            .bind(i as i64)
            .bind(piece)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await
}

#[derive(Deserialize, Clone)]
pub struct Place {
    scope: String,
    character_id: Option<String>,
    chat_id: Option<String>,
}

fn bad(code: &str) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, format!("bank.{code}"))
}

async fn checked_place(db: &SqlitePool, user_id: i64, p: &Place) -> Result<(), ApiError> {
    let ok = match p.scope.as_str() {
        "global" => p.character_id.is_none() && p.chat_id.is_none(),
        "character" => {
            p.chat_id.is_none()
                && match &p.character_id {
                    Some(c) => {
                        all_theirs(db, "characters", user_id, std::slice::from_ref(c)).await?
                    }
                    None => false,
                }
        }
        "chat" => {
            p.character_id.is_none()
                && match &p.chat_id {
                    Some(c) => chats::owned(db, user_id, c).await?,
                    None => false,
                }
        }
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(bad("bad_scope"))
    }
}

pub async fn add_document(
    db: &SqlitePool,
    user_id: i64,
    place: &Place,
    name: &str,
    source: &str,
    source_url: &str,
    text: &str,
) -> Result<Document, ApiError> {
    checked_place(db, user_id, place).await?;
    if !SOURCES.contains(&source) {
        return Err(bad("bad_source"));
    }
    let name = truncate_chars(name.trim(), 200);
    if name.is_empty() {
        return Err(bad("name_required"));
    }
    if text.trim().is_empty() {
        return Err(bad("empty"));
    }
    let text = truncate_chars(text, TEXT_MAX);
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    sqlx::query("INSERT INTO bank_documents (id, user_id, scope, character_id, chat_id, name, source, source_url, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id).bind(user_id).bind(&place.scope).bind(&place.character_id).bind(&place.chat_id).bind(name).bind(source).bind(truncate_chars(source_url, 2000)).bind(text).bind(now).bind(now)
        .execute(db)
        .await?;
    rechunk(db, user_id, &id, text).await?;
    one(db, user_id, &id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "bank.not_found"))
}

async fn one(db: &SqlitePool, user_id: i64, id: &str) -> Result<Option<Document>, sqlx::Error> {
    sqlx::query_as(&format!(
        "SELECT {COLUMNS} FROM bank_documents d WHERE d.id = ? AND d.user_id = ?"
    ))
    .bind(id)
    .bind(user_id)
    .fetch_optional(db)
    .await
}

fn changed(state: &AppState, user_id: i64) {
    state.hub.publish(
        user_id,
        json!({ "type": "characters_changed", "kind": "bank" }),
    );
}

pub async fn list(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Vec<Document>>, ApiError> {
    only_the_app(&caller)?;
    Ok(Json(
        sqlx::query_as(&format!(
            "SELECT {COLUMNS} FROM bank_documents d WHERE d.user_id = ? ORDER BY d.updated_at DESC"
        ))
        .bind(caller.user_id)
        .fetch_all(&state.db)
        .await?,
    ))
}

pub async fn get(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let doc = one(&state.db, caller.user_id, &id)
        .await?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "bank.not_found"))?;
    let (text,): (String,) = sqlx::query_as("SELECT text FROM bank_documents WHERE id = ?")
        .bind(&id)
        .fetch_one(&state.db)
        .await?;
    let mut out = serde_json::to_value(doc).map_err(ApiError::internal)?;
    out["text"] = json!(text);
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct NewDocument {
    #[serde(flatten)]
    place: Place,
    name: String,
    source: String,
    #[serde(default)]
    source_url: String,
    text: String,
}

pub async fn create(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<NewDocument>,
) -> Result<Json<Document>, ApiError> {
    only_the_app(&caller)?;
    let doc = add_document(
        &state.db,
        caller.user_id,
        &body.place,
        &body.name,
        &body.source,
        &body.source_url,
        &body.text,
    )
    .await?;
    changed(&state, caller.user_id);
    Ok(Json(doc))
}

#[derive(Deserialize)]
pub struct DocumentPatch {
    name: Option<String>,
    text: Option<String>,
    enabled: Option<bool>,
}

pub async fn update(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
    Json(body): Json<DocumentPatch>,
) -> Result<Json<Document>, ApiError> {
    only_the_app(&caller)?;
    let name = body
        .name
        .as_deref()
        .map(|n| truncate_chars(n.trim(), 200).to_owned())
        .filter(|n| !n.is_empty());
    let text = body
        .text
        .as_deref()
        .map(|t| truncate_chars(t, TEXT_MAX).to_owned());
    let gone = sqlx::query("UPDATE bank_documents SET name = COALESCE(?, name), text = COALESCE(?, text), enabled = COALESCE(?, enabled), updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(name).bind(&text).bind(body.enabled).bind(now_ms()).bind(&id).bind(caller.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "bank.not_found"));
    }
    if let Some(text) = &text {
        rechunk(&state.db, caller.user_id, &id, text).await?;
    }
    changed(&state, caller.user_id);
    Ok(Json(
        one(&state.db, caller.user_id, &id)
            .await?
            .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "bank.not_found"))?,
    ))
}

pub async fn remove(
    State(state): State<AppState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    only_the_app(&caller)?;
    let gone = sqlx::query("DELETE FROM bank_documents WHERE id = ? AND user_id = ?")
        .bind(&id)
        .bind(caller.user_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if gone == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "bank.not_found"));
    }
    changed(&state, caller.user_id);
    Ok(StatusCode::NO_CONTENT)
}

/// Every document split again (after the chunk settings changed).
pub async fn rechunk_all(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let docs: Vec<(String, String)> =
        sqlx::query_as("SELECT id, text FROM bank_documents WHERE user_id = ?")
            .bind(caller.user_id)
            .fetch_all(&state.db)
            .await?;
    for (id, text) in &docs {
        rechunk(&state.db, caller.user_id, id, text).await?;
    }
    changed(&state, caller.user_id);
    Ok(Json(json!({ "documents": docs.len() })))
}

#[derive(Deserialize)]
pub struct WebBody {
    #[serde(flatten)]
    place: Place,
    url: String,
}

/// A public page's readable text (web.fetch's guard: never this machine or its network).
pub async fn from_web(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<WebBody>,
) -> Result<Json<Document>, ApiError> {
    only_the_app(&caller)?;
    let page = crate::tools::web::page_text(&body.url, TEXT_MAX)
        .await
        .map_err(|code| ApiError::new(StatusCode::BAD_GATEWAY, code))?;
    let name = page["title"]
        .as_str()
        .filter(|t| !t.is_empty())
        .unwrap_or(&body.url)
        .to_owned();
    let doc = add_document(
        &state.db,
        caller.user_id,
        &body.place,
        &name,
        "web",
        page["url"].as_str().unwrap_or(&body.url),
        page["text"].as_str().unwrap_or(""),
    )
    .await?;
    changed(&state, caller.user_id);
    Ok(Json(doc))
}

#[derive(Deserialize)]
pub struct SearchBody {
    #[serde(flatten)]
    place: Place,
    query: String,
    #[serde(default)]
    limit: Option<usize>,
    /// One document with every page, else one per page.
    #[serde(default)]
    combine: bool,
    /// The results' snippets too.
    #[serde(default)]
    snippets: bool,
}

/// A web search, its pages read and kept.
pub async fn from_search(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<SearchBody>,
) -> Result<Json<Vec<Document>>, ApiError> {
    only_the_app(&caller)?;
    let gateway = |code: String| ApiError::new(StatusCode::BAD_GATEWAY, code);
    let results =
        crate::tools::web::search_results(&body.query, body.limit.unwrap_or(3).clamp(1, 10))
            .await
            .map_err(gateway)?;
    let mut pages = vec![];
    for r in &results {
        let url = r["url"].as_str().unwrap_or_default();
        let Ok(page) = crate::tools::web::page_text(url, 200_000).await else {
            continue;
        };
        let snippet = if body.snippets {
            format!("{}\n\n", r["snippet"].as_str().unwrap_or(""))
        } else {
            String::new()
        };
        pages.push((
            r["title"].as_str().unwrap_or(url).to_owned(),
            url.to_owned(),
            format!("{snippet}{}", page["text"].as_str().unwrap_or("")),
        ));
    }
    if pages.is_empty() {
        return Err(bad("nothing_found"));
    }
    let mut docs = vec![];
    if body.combine {
        let text = pages
            .iter()
            .map(|(t, u, x)| format!("# {t}\n{u}\n\n{x}"))
            .collect::<Vec<_>>()
            .join("\n\n");
        docs.push(
            add_document(
                &state.db,
                caller.user_id,
                &body.place,
                &body.query,
                "search",
                "",
                &text,
            )
            .await?,
        );
    } else {
        for (title, url, text) in &pages {
            docs.push(
                add_document(
                    &state.db,
                    caller.user_id,
                    &body.place,
                    title,
                    "search",
                    url,
                    text,
                )
                .await?,
            );
        }
    }
    changed(&state, caller.user_id);
    Ok(Json(docs))
}

/// The video id of a YouTube link (watch, youtu.be, shorts, embed) or a bare id.
pub fn video_id(input: &str) -> Option<String> {
    let s = input.trim();
    let valid = |id: &str| {
        id.len() == 11
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    };
    if valid(s) {
        return Some(s.to_owned());
    }
    let url = reqwest::Url::parse(s).ok()?;
    let host = url
        .host_str()?
        .trim_start_matches("www.")
        .trim_start_matches("m.");
    let id = match host {
        "youtu.be" => url.path_segments()?.next()?.to_owned(),
        "youtube.com" | "music.youtube.com" => {
            match url.path_segments()?.collect::<Vec<_>>().as_slice() {
                ["watch"] => url.query_pairs().find(|(k, _)| k == "v")?.1.into_owned(),
                ["shorts" | "embed" | "live", id, ..] => (*id).to_owned(),
                _ => return None,
            }
        }
        _ => return None,
    };
    valid(&id).then_some(id)
}

/// The words of a caption file (`<p t=…>…</p>` lines, or `<text>` ones).
pub fn caption_text(xml: &str) -> String {
    let line = regex::Regex::new(r"(?s)<(?:p|text)\b[^>]*>(.*?)</(?:p|text)>").expect("regex");
    let tags = regex::Regex::new(r"<[^>]*>").expect("regex");
    let (_, text) = crate::tools::web::html_to_text(
        &line
            .captures_iter(xml)
            .map(|c| tags.replace_all(&c[1], "").replace('\n', " "))
            .collect::<Vec<_>>()
            .join("<br>"),
    );
    text
}

/// A video's title and transcript, through YouTube's own player API as its
/// Android app asks it (the web page's caption links answer empty now).
// ponytail: an unofficial API; when YouTube changes it, the browser
// extension's capture is the upgrade path.
async fn transcript(id: &str, lang: &str) -> Result<(String, String), String> {
    const UA: &str = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip";
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(UA)
        .build()
        .map_err(|e| e.to_string())?;
    let player: Value = client
        .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
        .json(&json!({ "context": { "client": { "clientName": "ANDROID", "clientVersion": "20.10.38", "androidSdkVersion": 34, "hl": "en" } }, "videoId": id }))
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;
    let tracks = player["captions"]["playerCaptionsTracklistRenderer"]["captionTracks"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let pick = |want: &dyn Fn(&Value) -> bool| tracks.iter().find(|t| want(t));
    let lang_of = |t: &Value| t["languageCode"].as_str().unwrap_or("").to_owned();
    let made_by_hand = |t: &Value| t["kind"].as_str() != Some("asr");
    let track = pick(&|t| !lang.is_empty() && lang_of(t).starts_with(lang) && made_by_hand(t))
        .or_else(|| pick(&|t| !lang.is_empty() && lang_of(t).starts_with(lang)))
        .or_else(|| pick(&|t| made_by_hand(t)))
        .or_else(|| tracks.first())
        .ok_or("bank.no_transcript")?;
    let xml = client
        .get(track["baseUrl"].as_str().unwrap_or_default())
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let text = caption_text(&xml);
    if text.trim().is_empty() {
        return Err("bank.no_transcript".into());
    }
    Ok((
        player["videoDetails"]["title"]
            .as_str()
            .unwrap_or(id)
            .to_owned(),
        text,
    ))
}

#[derive(Deserialize)]
pub struct VideoBody {
    #[serde(flatten)]
    place: Place,
    url: String,
    #[serde(default)]
    lang: String,
}

pub async fn from_youtube(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<VideoBody>,
) -> Result<Json<Document>, ApiError> {
    only_the_app(&caller)?;
    let id = video_id(&body.url).ok_or_else(|| bad("bad_video"))?;
    let (title, text) = transcript(&id, body.lang.trim())
        .await
        .map_err(|code| ApiError::new(StatusCode::BAD_GATEWAY, code))?;
    let doc = add_document(
        &state.db,
        caller.user_id,
        &body.place,
        &title,
        "youtube",
        &format!("https://www.youtube.com/watch?v={id}"),
        &text,
    )
    .await?;
    changed(&state, caller.user_id);
    Ok(Json(doc))
}

#[derive(Deserialize)]
pub struct QueryBody {
    text: String,
    #[serde(default)]
    chat_id: String,
    #[serde(default)]
    characters: Vec<String>,
}

/// What a message would draw from the bank (to try the settings).
pub async fn query(
    State(state): State<AppState>,
    caller: Caller,
    Json(body): Json<QueryBody>,
) -> Result<Json<Vec<String>>, ApiError> {
    only_the_app(&caller)?;
    let s = binding::settings(&state.db, caller.user_id).await?;
    let limit = s["bank"]["retrieve"].as_u64().unwrap_or(5) as usize;
    Ok(Json(
        retrieve(
            &state.db,
            caller.user_id,
            &body.chat_id,
            &body.characters,
            &body.text,
            limit,
        )
        .await?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[test]
    fn chunks_cut_at_natural_ends_and_overlap() {
        let text = "First paragraph about the forest.\n\nSecond paragraph about the castle and its towers.\n\nThird about dragons.";
        let pieces = chunks(text, 60, 0, "");
        assert_eq!(pieces[0], "First paragraph about the forest.");
        assert!(pieces.iter().all(|p| p.chars().count() <= 60));
        assert_eq!(
            pieces.join(" ").split_whitespace().count(),
            text.split_whitespace().count(),
            "nothing lost, nothing doubled"
        );
        let overlapped = chunks(&"word ".repeat(100), 100, 20, "");
        assert!(overlapped.len() > 5);
        assert!(overlapped.windows(2).all(|w| w[1].len() <= 100));
        assert_eq!(chunks("short", 1500, 10, ""), vec!["short"]);
        assert_eq!(
            chunks("a|b|c", 50, 0, "|"),
            vec!["a|b|c"],
            "fits: one chunk"
        );
        let marked = chunks(
            &format!("{}§{}", "x ".repeat(40), "y ".repeat(40)),
            100,
            0,
            "§",
        );
        assert!(
            marked[0].ends_with('§'),
            "the custom boundary first: {marked:?}"
        );
        assert_eq!(
            chunks("ñandú ".repeat(30).as_str(), 50, 10, "")
                .concat()
                .chars()
                .filter(|c| *c == 'ñ')
                .count()
                >= 30,
            true,
            "unicode safe"
        );
    }

    #[test]
    fn queries_keep_the_words_that_matter() {
        assert_eq!(
            fts_query("What is the castle of Eldoria?").as_deref(),
            Some("\"castle\" OR \"eldoria\"")
        );
        assert_eq!(fts_query("a an the"), None);
        assert_eq!(
            fts_query("\"drop\" table; --"),
            Some("\"drop\" OR \"table\"".into()),
            "punctuation never reaches FTS"
        );
    }

    #[test]
    fn youtube_links_and_captions() {
        for link in [
            "dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3",
            "https://youtu.be/dQw4w9WgXcQ?si=x",
            "https://youtube.com/shorts/dQw4w9WgXcQ",
        ] {
            assert_eq!(video_id(link).as_deref(), Some("dQw4w9WgXcQ"), "{link}");
        }
        assert_eq!(video_id("https://example.com/watch?v=dQw4w9WgXcQ"), None);
        assert_eq!(
            caption_text(
                r#"<timedtext><body><p t="1" d="2">Never gonna <s>give</s></p><p t="3">you up &amp; down</p></body></timedtext>"#
            ),
            "Never gonna give\nyou up & down"
        );
    }

    #[tokio::test]
    async fn retrieval_sees_only_what_the_chat_may() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO characters (id, user_id, name, created_at, updated_at) VALUES ('c1', 1, 'S', 0, 0), ('c2', 1, 'T', 0, 0)").await;
        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('chat1', 1, 0, 0), ('chat2', 1, 0, 0)").await;
        let global = Place {
            scope: "global".into(),
            character_id: None,
            chat_id: None,
        };
        let mine = Place {
            scope: "character".into(),
            character_id: Some("c1".into()),
            chat_id: None,
        };
        let other_chat = Place {
            scope: "chat".into(),
            character_id: None,
            chat_id: Some("chat2".into()),
        };
        add_document(
            &db.pool,
            1,
            &global,
            "Atlas",
            "notepad",
            "",
            "Eldoria is a kingdom of rivers.",
        )
        .await
        .ok()
        .unwrap();
        add_document(
            &db.pool,
            1,
            &mine,
            "Diary",
            "notepad",
            "",
            "Seraphina hides a silver key in Eldoria.",
        )
        .await
        .ok()
        .unwrap();
        add_document(
            &db.pool,
            1,
            &other_chat,
            "Elsewhere",
            "notepad",
            "",
            "Eldoria burned in another story.",
        )
        .await
        .ok()
        .unwrap();
        add_document(
            &db.pool,
            2,
            &global,
            "Theirs",
            "notepad",
            "",
            "Eldoria belongs to someone else.",
        )
        .await
        .ok()
        .unwrap();
        let seen = retrieve(
            &db.pool,
            1,
            "chat1",
            &["c1".into()],
            "Tell me about Eldoria",
            10,
        )
        .await
        .unwrap();
        assert_eq!(seen.len(), 2, "{seen:?}");
        assert!(seen
            .iter()
            .all(|t| !t.contains("another story") && !t.contains("someone else")));
        assert_eq!(
            retrieve(&db.pool, 1, "chat1", &[], "Eldoria", 10)
                .await
                .unwrap()
                .len(),
            1,
            "without the character: global only"
        );
        assert!(
            add_document(&db.pool, 2, &mine, "x", "notepad", "", "y")
                .await
                .is_err(),
            "another person's character"
        );
        assert!(add_document(&db.pool, 1, &global, "x", "fax", "", "y")
            .await
            .is_err());
        db.ok("DELETE FROM bank_documents WHERE name = 'Atlas'")
            .await;
        assert_eq!(
            retrieve(&db.pool, 1, "chat1", &["c1".into()], "Eldoria", 10)
                .await
                .unwrap()
                .len(),
            1,
            "chunks go with their document"
        );
    }
}
