// Characters from the web. The browser cannot read other sites (CORS), so
// vesper fetches for it, behind web.fetch's guard (public addresses only):
// a card by its link (a PNG with the card inside, a JSON, a CharX), and
// Discover, a search across the sites that hand their cards out (Chub,
// Character Tavern, RisuRealm, Pygmalion, Wyvern), whose cards import the same
// way. Janitor, CrushOn and SpicyChat keep their cards to themselves (hidden
// definitions, Cloudflare challenges): not here.
// Search all of them at once (provider=all), safe / all / NSFW only (rating), signed in where the
// person gave a site their sign-in (Wyvern's sprites, Pygmalion's sensitive cards); each card says
// what it brings (sprites, gallery, scene) when the search tells.
// Routes: GET /api/ai-chat/fetch?url=… and GET /api/ai-chat/discover?q=…&provider=…&rating=…
// and GET /api/ai-chat/gallery?path=… or?id=…, GET /api/ai-chat/discover/health

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, StatusCode};
use axum::response::Response;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;
use crate::state::AppState;

// A CharX carries its pictures: RisuRealm's run past 30 MB.
const CARD_MAX: usize = 64 * 1024 * 1024;
const PAGE: u32 = 30;
const GALLERY_PAGE_SIZE: u32 = 50;

fn enc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let c = b as char;
        if c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else if c == ' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

#[derive(Deserialize)]
pub struct FetchQuery {
    url: String,
}

/// Only what a card or its picture can be.
fn allowed(content_type: &str) -> bool {
    let t = content_type.split(';').next().unwrap_or("").trim();
    t.is_empty()
        || t.starts_with("image/")
        || t.starts_with("text/")
        || matches!(
            t,
            "application/json"
                | "application/octet-stream"
                | "application/zip"
                | "application/x-zip-compressed"
                | "application/charx"
        )
}

pub async fn fetch(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<FetchQuery>,
) -> Result<Response, ApiError> {
    only_the_app(&caller)?;
    // A Wyvern or Pygmalion card asked of the site signed in, when the person gave it their sign-in.
    let site = if q.url.starts_with("https://api.wyvern.chat/") {
        "wyvern"
    } else if q.url.starts_with("https://server.pygmalion.chat/") {
        "pygmalion"
    } else {
        ""
    };
    let header = signed_in(&sign_ins(&state, caller.user_id).await, site);
    let (content_type, bytes) = crate::tools::web::fetch_bytes_as(
        &q.url,
        CARD_MAX,
        header.as_ref().map(|(n, v)| (*n, v.as_str())),
    )
    .await
    .map_err(|code| ApiError::new(StatusCode::BAD_GATEWAY, code))?;
    if !allowed(&content_type) {
        return Err(ApiError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            format!("fetch.unsupported: {content_type}"),
        ));
    }
    let served = if content_type.starts_with("image/") {
        content_type.as_str()
    } else {
        "application/octet-stream"
    };
    Response::builder()
        .header(header::CONTENT_TYPE, served)
        .header("x-content-type-options", "nosniff")
        .header("x-source-content-type", &content_type)
        .header(header::CACHE_CONTROL, "private, max-age=3600")
        .body(Body::from(bytes))
        .map_err(ApiError::internal)
}

#[derive(Deserialize, Default)]
pub struct DiscoverQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    page: u32,
    #[serde(default)]
    nsfw: bool,
    #[serde(default)]
    sort: String,
    #[serde(default)]
    has_images: bool,
    #[serde(default)]
    provider: String,
    /// sfw | all | nsfw (NSFW only) | mature (Wyvern's other rating); none: `nsfw` says.
    #[serde(default)]
    rating: String,
}

/// How far a search goes: safe cards, all of them, NSFW only, or Wyvern's "mature" (NSFW only elsewhere).
fn rating(q: &DiscoverQuery) -> &str {
    match q.rating.as_str() {
        r @ ("sfw" | "all" | "nsfw" | "mature") => r,
        _ if q.nsfw => "nsfw",
        _ => "sfw",
    }
}

/// The person's sign-in for a site (roleplay settings `providers.<site>`): a token goes as
/// `authorization` (Bearer), `name=value` pairs as `cookie`.
fn signed_in(auth: &Value, site: &str) -> Option<(&'static str, String)> {
    let v = auth[site].as_str()?.trim();
    if v.is_empty() {
        None
    } else if v.starts_with("Bearer ") {
        Some(("authorization", v.to_owned()))
    } else if v.contains('=') {
        Some(("cookie", v.to_owned()))
    } else {
        Some(("authorization", format!("Bearer {v}")))
    }
}

/// What a card brings, by the search's own flags: sprites, gallery, scene.
fn brings_of(flags: &[(&str, bool)]) -> Value {
    json!(flags
        .iter()
        .filter(|(_, on)| *on)
        .map(|(what, _)| *what)
        .collect::<Vec<_>>())
}

#[derive(Deserialize)]
pub struct GalleryQuery {
    #[serde(default)]
    id: Option<i64>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    page: Option<u32>,
    /// A Wyvern or Pygmalion character's page.
    #[serde(default)]
    url: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Provider {
    Chub,
    Tavern,
    Risu,
    Pygmalion,
    Wyvern,
    /// Every site at once, their cards one of each in turn.
    All,
}

impl Provider {
    fn from_str(s: &str) -> Self {
        match s.to_ascii_lowercase().as_str() {
            "tavern" | "charactertavern" | "character_tavern" => Self::Tavern,
            "risu" | "risurealm" | "realm" => Self::Risu,
            "pygmalion" | "pyg" => Self::Pygmalion,
            "wyvern" => Self::Wyvern,
            "all" => Self::All,
            _ => Self::Chub,
        }
    }
    fn as_str(&self) -> &'static str {
        match self {
            Self::Chub => "chub",
            Self::Tavern => "tavern",
            Self::Risu => "risu",
            Self::Pygmalion => "pygmalion",
            Self::Wyvern => "wyvern",
            Self::All => "all",
        }
    }
    fn label(&self) -> &'static str {
        match self {
            Self::Chub => "Chub AI",
            Self::All => "All sites",
            Self::Tavern => "Character Tavern",
            Self::Risu => "RisuRealm",
            Self::Pygmalion => "Pygmalion",
            Self::Wyvern => "Wyvern",
        }
    }
}

fn node_has_custom_images_quick(n: &Value) -> bool {
    if n["hasGallery"].as_bool().unwrap_or(false) {
        return true;
    }
    if let Some(topics) = n["topics"].as_array() {
        for t in topics {
            if let Some(s) = t.as_str() {
                let ls = s.to_ascii_lowercase();
                if ls.contains("expression") || ls.contains("sprite") || ls.contains("emotions") {
                    return true;
                }
            }
        }
    }
    false
}

fn definition_has_images(v: &Value) -> bool {
    let def = &v["node"]["definition"];
    if let Some(exprs) = def["extensions"]["chub"]["expressions"]["expressions"].as_object() {
        if !exprs.is_empty() {
            return true;
        }
    }
    if let Some(exprs) = def["extensions"]["chub"]["expressions"].as_object() {
        for (_k, val) in exprs {
            if val.as_str().map(|s| s.starts_with("http")).unwrap_or(false) {
                return true;
            }
            if val.is_object() && val["url"].as_str().is_some() {
                return true;
            }
        }
        if def["extensions"]["chub"]["background_image"]
            .as_str()
            .is_some()
        {
            return true;
        }
        if let Some(assets) = def["assets"].as_array() {
            for a in assets {
                if a["type"].as_str() == Some("emotion") {
                    return true;
                }
            }
        }
        if let Some(assets) = def["data"]["assets"].as_array() {
            for a in assets {
                if a["type"].as_str() == Some("emotion") {
                    return true;
                }
            }
        }
        if let Some(emos) = def["extensions"]["risuai"]["emotions"].as_array() {
            if !emos.is_empty() {
                return true;
            }
        }
    }
    false
}

fn base64_decode(s: &str) -> Result<Vec<u8>, ()> {
    let s = s.trim();
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits = 0usize;
    for c in s.chars() {
        let val = match c {
            'A'..='Z' => c as u32 - 'A' as u32,
            'a'..='z' => c as u32 - 'a' as u32 + 26,
            '0'..='9' => c as u32 - '0' as u32 + 52,
            '+' | '-' => 62,
            '/' | '_' => 63,
            '=' => break,
            _ => continue,
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1 << bits) - 1;
        }
    }
    if out.is_empty() {
        Err(())
    } else {
        Ok(out)
    }
}

async fn check_has_images(full_path: &str) -> bool {
    let url = format!("https://api.chub.ai/api/characters/{}?full=true", full_path);
    if let Ok((_, bytes)) = crate::tools::web::fetch_bytes(&url, 2 * 1024 * 1024).await {
        if let Ok(v) = serde_json::from_slice::<Value>(&bytes) {
            if definition_has_images(&v) {
                return true;
            }
        }
    }
    let png_url = format!(
        "https://avatars.charhub.io/avatars/{}/chara_card_v2.png",
        full_path
    );
    if let Ok((_, bytes)) = crate::tools::web::fetch_bytes(&png_url, 8 * 1024 * 1024).await {
        if bytes.len() > 8 && bytes[0..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
            let mut i = 8usize;
            while i + 12 <= bytes.len() {
                let len = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]])
                    as usize;
                if i + 8 + len + 4 > bytes.len() {
                    break;
                }
                let typ = &bytes[i + 4..i + 8];
                let data = &bytes[i + 8..i + 8 + len];
                if typ == b"tEXt" || typ == b"iTXt" || typ == b"zTXt" {
                    if let Some(zero) = data.iter().position(|&b| b == 0) {
                        let keyword = &data[..zero];
                        let text = &data[zero + 1..];
                        if keyword == b"ccv3"
                            || keyword == b"chara"
                            || keyword.starts_with(b"chara-ext-asset")
                        {
                            let b64_str = String::from_utf8_lossy(text);
                            if let Ok(decoded) = base64_decode(&b64_str) {
                                if let Ok(v) = serde_json::from_slice::<Value>(&decoded) {
                                    if definition_has_images(&json!({"node":{"definition": v}})) {
                                        return true;
                                    }
                                }
                            }
                        }
                    }
                }
                if typ == b"IEND" {
                    break;
                }
                i += 12 + len;
            }
            if bytes.windows(7).any(|w| w == b"emotion") {
                return true;
            }
        }
    }
    false
}

fn chub_card(n: &Value, has_images: bool) -> Option<Value> {
    let path = n["fullPath"].as_str()?;
    Some(json!({
    "name": n["name"].as_str().unwrap_or(path),
    "path": path,
    "id": n["id"].as_i64().unwrap_or(0),
    "tagline": n["tagline"].as_str().unwrap_or(""),
    "tags": n["topics"].as_array().cloned().unwrap_or_default(),
    "stars": n["starCount"].as_i64().unwrap_or(0),
    "tokens": n["nTokens"].as_i64().unwrap_or(0),
    "avatar": format!("https://avatars.charhub.io/avatars/{path}/avatar.webp"),
    "card": format!("https://avatars.charhub.io/avatars/{path}/chara_card_v2.png"),
    "url": format!("https://chub.ai/characters/{path}"),
    "hasGallery": n["hasGallery"].as_bool().unwrap_or(false),
    "hasImages": has_images,
    "brings": brings_of(&[
        ("sprites", n["topics"].as_array().into_iter().flatten().filter_map(Value::as_str).any(|t| { let t = t.to_ascii_lowercase(); t.contains("expression") || t.contains("sprite") || t.contains("emotions") })),
        ("gallery", n["hasGallery"].as_bool().unwrap_or(false)),
    ]),
    "provider": "chub",
    }))
}

pub fn cards_of(answer: &Value) -> Vec<Value> {
    answer["data"]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|n| chub_card(n, node_has_custom_images_quick(n)))
        .collect()
}

/// What a provider found: its cards and, when it says, how many there are in all.
type Found = Result<(Vec<Value>, Option<i64>), String>;

/// A site's JSON answer; a Cloudflare page (or any HTML) is `discover.not_json`.
async fn get_json(url: &str) -> Result<Value, String> {
    get_json_as(url, None).await
}

/// The same, signed in (the person's own header for that site).
async fn get_json_as(url: &str, header: Option<(&'static str, String)>) -> Result<Value, String> {
    let (_, bytes) = crate::tools::web::fetch_bytes_as(
        url,
        4 * 1024 * 1024,
        header.as_ref().map(|(n, v)| (*n, v.as_str())),
    )
    .await?;
    serde_json::from_slice(&bytes).map_err(|_| "discover.not_json".into())
}

/// A SvelteKit page's data (`…/__data.json`): streamed lines, the page's own
/// data first, in devalue's flat form.
async fn svelte_data(url: &str) -> Result<Value, String> {
    let (_, bytes) = crate::tools::web::fetch_bytes(url, 4 * 1024 * 1024).await?;
    let first = bytes.split(|&b| b == b'\n').next().unwrap_or_default();
    let page: Value = serde_json::from_slice(first).map_err(|_| "discover.not_json".to_string())?;
    page["nodes"]
        .as_array()
        .and_then(|nodes| nodes.iter().rev().find_map(|n| n["data"].as_array()))
        .map(|flat| devalue(flat))
        .ok_or_else(|| "discover.not_json".into())
}

/// devalue's flat form as plain JSON: every value is an index into `flat`;
/// tagged values (Date, Map, Promise…) become null.
fn devalue(flat: &[Value]) -> Value {
    fn at(flat: &[Value], i: &Value, depth: u8) -> Value {
        let Some(v) = i
            .as_u64()
            .filter(|_| depth < 32)
            .and_then(|i| flat.get(i as usize))
        else {
            return Value::Null;
        };
        match v {
            Value::Array(a) if a.first().is_some_and(Value::is_string) => Value::Null,
            Value::Array(a) => a.iter().map(|x| at(flat, x, depth + 1)).collect(),
            Value::Object(o) => o
                .iter()
                .map(|(k, x)| (k.clone(), at(flat, x, depth + 1)))
                .collect(),
            v => v.clone(),
        }
    }
    at(flat, &json!(0), 0)
}

/// A count as sites give it: 42, "42" (an int64 in JSON), "26.1k".
fn count(v: &Value) -> i64 {
    if let Some(n) = v.as_i64() {
        return n;
    }
    let s = v.as_str().unwrap_or("").trim().to_ascii_lowercase();
    let (n, by) = match (s.strip_suffix('k'), s.strip_suffix('m')) {
        (Some(n), _) => (n, 1e3),
        (_, Some(n)) => (n, 1e6),
        _ => (s.as_str(), 1.0),
    };
    (n.trim().parse::<f64>().unwrap_or(0.0) * by) as i64
}

fn short(v: &Value) -> String {
    v.as_str().unwrap_or("").chars().take(160).collect()
}

fn url_with(base: &str, pairs: &[(&str, String)]) -> String {
    let mut url = reqwest::Url::parse(base).expect("url");
    url.query_pairs_mut()
        .extend_pairs(pairs.iter().filter(|(_, v)| !v.is_empty()));
    url.into()
}

async fn discover_chub(q: &DiscoverQuery) -> Found {
    let sort = match q.sort.as_str() {
        "new" => "created_at",
        "active" => "last_activity_at",
        "downloads" => "download_count",
        _ => "star_count",
    };
    let orig = url_with(
        "https://api.chub.ai/search",
        &[
            ("search", q.q.trim().into()),
            ("first", PAGE.to_string()),
            ("page", q.page.max(1).to_string()),
            ("sort", sort.into()),
            ("nsfw", (rating(q) != "sfw").to_string()),
            // "nsfw" is NSFW only, on every site that has it; "all" both.
            (
                "nsfw_only",
                if matches!(rating(q), "nsfw" | "mature") {
                    "true".into()
                } else {
                    String::new()
                },
            ),
            ("include_forks", "true".into()),
        ],
    );
    async fn try_fetch(url_str: &str) -> Result<(String, Vec<u8>), String> {
        if let Ok(v) = crate::tools::web::fetch_bytes(url_str, 4 * 1024 * 1024).await {
            return Ok(v);
        }
        let enc_url = enc(url_str);
        let proxy_urls = [
            format!("https://api.allorigins.win/raw?url={}", enc_url),
            format!("https://corsproxy.io/?{}", enc_url),
        ];
        for pu in proxy_urls.iter() {
            if let Ok(v) = crate::tools::web::fetch_bytes(pu, 4 * 1024 * 1024).await {
                if v.1.len() > 20 {
                    return Ok(v);
                }
            }
        }
        crate::tools::web::fetch_bytes(
            &url_str.replace("api.chub.ai", "gateway.chub.ai"),
            4 * 1024 * 1024,
        )
        .await
    }
    let (_, bytes) = try_fetch(&orig).await?;
    let answer: Value =
        serde_json::from_slice(&bytes).map_err(|_| "discover.not_json".to_string())?;
    if !q.has_images {
        return Ok((cards_of(&answer), answer["data"]["count"].as_i64()));
    }
    let nodes = answer["data"]["nodes"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let checked = futures::future::join_all(nodes.iter().map(|n| async move {
        let path = n["fullPath"].as_str().unwrap_or("");
        node_has_custom_images_quick(n) || (!path.is_empty() && check_has_images(path).await)
    }))
    .await;
    let cards = nodes
        .iter()
        .zip(checked)
        .filter(|(_, has)| *has)
        .filter_map(|(n, _)| chub_card(n, true))
        .collect();
    Ok((cards, answer["data"]["count"].as_i64()))
}

async fn discover_tavern(q: &DiscoverQuery) -> Found {
    let found = svelte_data(&url_with(
        "https://character-tavern.com/search/cards/__data.json",
        &[
            ("query", q.q.trim().into()),
            ("page", q.page.max(1).to_string()),
            (
                "sort",
                if q.sort == "new" {
                    "newest".into()
                } else {
                    String::new()
                },
            ),
        ],
    ))
    .await?;
    let hits = &found["searchResults"];
    let cards = hits["hits"].as_array().into_iter().flatten().filter_map(|n| {
 let path = n["path"].as_str()?;
 Some(json!({
 "name": n["name"].as_str().unwrap_or(path),
 "path": path,
 "tagline": short(&n["tagline"]),
 "tags": [],
 "stars": 0,
 "tokens": count(&n["permanentTokens"]),
 "avatar": format!("https://ct-cards.storage.character-tavern.com/{path}.png?width=400&quality=80&format=auto"),
 "card": format!("https://cards.character-tavern.com/{path}.png?action=download"),
 "url": format!("https://character-tavern.com/character/{path}"),
 "provider": "tavern",
 }))
 }).collect();
    Ok((cards, hits["totalHits"].as_i64()))
}

/// RisuRealm's search says nothing of a card's pictures (its flags stay false):
/// its CharX brings them on import.
async fn discover_risu(q: &DiscoverQuery) -> Found {
    let r = rating(q);
    // Its NSFW cards carry one of these tags; `tag:` narrows a search to one: a search each, merged.
    let texts: Vec<String> = if matches!(r, "nsfw" | "mature") {
        ["nsfw", "r18", "smut", "lewd"]
            .iter()
            .map(|t| format!("{} tag:{t}", q.q.trim()).trim().to_owned())
            .collect()
    } else {
        vec![q.q.trim().to_owned()]
    };
    let urls: Vec<String> = texts
        .iter()
        .map(|text| {
            url_with(
                "https://realm.risuai.net/__data.json",
                &[
                    ("q", text.clone()),
                    ("page", q.page.max(1).to_string()),
                    ("nsfw", (r != "sfw").to_string()),
                    (
                        "sort",
                        match q.sort.as_str() {
                            "new" => "",
                            "active" => "trending",
                            _ => "downloads",
                        }
                        .into(),
                    ),
                ],
            )
        })
        .collect();
    let pages = futures::future::join_all(urls.iter().map(|u| svelte_data(u))).await;
    if pages.iter().all(Result::is_err) {
        return Err(pages.into_iter().find_map(Result::err).unwrap_or_default());
    }
    let mut seen = std::collections::HashSet::new();
    let mut cards: Vec<Value> = pages.iter().flatten().flat_map(|found| found["cards"].as_array().cloned().unwrap_or_default()).filter_map(|n| {
 let id = n["id"].as_str()?;
 if !seen.insert(id.to_owned()) {
     return None;
 }
 Some(json!({
 "name": n["name"].as_str().unwrap_or(id),
 "path": id,
 "tagline": short(&n["desc"]),
 "tags": n["tags"].as_array().cloned().unwrap_or_default(),
 "stars": count(&n["download"]),
 "tokens": 0,
 "avatar": n["img"].as_str().filter(|i| !i.is_empty()).map(|i| format!("https://sv.risuai.xyz/resource/{i}")).unwrap_or_default(),
 "card": format!("https://realm.risuai.net/api/v1/download/png-v3/{id}?non_commercial=true"),
 "url": format!("https://realm.risuai.net/character/{id}"),
 "provider": "risu",
 }))
 }).collect();
    // Its search says nothing of pictures: each CharX's first megabyte names them (approximate).
    if q.has_images {
        let charx: Vec<String> = cards
            .iter()
            .map(|c| {
                format!(
                    "https://realm.risuai.net/api/v1/download/charx-v3/{}?non_commercial=true",
                    c["path"].as_str().unwrap_or_default()
                )
            })
            .collect();
        let peeked = futures::future::join_all(charx.iter().map(|u| super::charx::head(u))).await;
        for (c, peek) in cards.iter_mut().zip(peeked) {
            let b = peek.map(|p| p["brings"].clone()).unwrap_or_default();
            let n = |k: &str| b[k].as_u64().unwrap_or(0) > 0;
            c["brings"] = brings_of(&[
                ("sprites", n("emotion")),
                ("gallery", n("other")),
                ("scene", n("background")),
            ]);
            c["hasImages"] = json!(n("emotion") || n("other") || n("background"));
        }
    }
    Ok((cards, None))
}

/// Pygmalion speaks Connect: a no-side-effect call goes as a GET with its message in the query.
async fn discover_pygmalion(q: &DiscoverQuery, auth: &Value) -> Found {
    let message = json!({
    "query": q.q.trim(),
    "orderBy": match q.sort.as_str() { "new" => "approved_at", "downloads" => "downloads", "active" => "views", _ => "stars" },
    "orderDescending": true,
    "pageSize": PAGE,
    "page": q.page.max(1) - 1,
    "includeSensitive": rating(q) != "sfw",
    });
    let found = get_json_as(
        &url_with(
            "https://server.pygmalion.chat/galatea.v1.PublicCharacterService/CharacterSearch",
            &[
                ("connect", "v1".into()),
                ("encoding", "json".into()),
                ("message", message.to_string()),
            ],
        ),
        signed_in(auth, "pygmalion"),
    )
    .await?;
    let cards = found["characters"].as_array().into_iter().flatten().filter_map(|n| {
 let id = n["id"].as_str()?;
 Some(json!({
 "name": n["displayName"].as_str().unwrap_or(id),
 "path": id,
 "tagline": short(&n["description"]),
 "tags": n["tags"].as_array().cloned().unwrap_or_default(),
 "stars": count(&n["chatCount"]),
 "tokens": count(&n["personalityTokenCount"]),
 // Pictures there run to megabytes: the site's own thumbnail (~40 kB).
 "avatar": n["avatarUrl"].as_str().filter(|a| !a.is_empty()).map(|a| format!("https://pygmalion.chat/_next/image?url={}&w=256&q=75", enc(a))).unwrap_or_default(),
 "card": format!("https://server.pygmalion.chat/api/export/character/{id}/v2"),
 "url": format!("https://pygmalion.chat/character/{id}"),
 "hasImages": n["altAvatars"].as_array().is_some_and(|a| !a.is_empty()),
 "brings": brings_of(&[("gallery", n["altAvatars"].as_array().is_some_and(|a| !a.is_empty()))]),
 "provider": "pygmalion",
 }))
 }).collect();
    Ok((cards, Some(count(&found["totalItems"]))))
}

async fn discover_wyvern(q: &DiscoverQuery, auth: &Value) -> Found {
    let found = get_json_as(
        &url_with(
            "https://api.wyvern.chat/exploreSearch/characters",
            &[
                ("q", q.q.trim().into()),
                ("limit", PAGE.to_string()),
                ("page", q.page.max(1).to_string()),
                // "popular" is a short window (some 55 cards): votes it is.
                (
                    "sort",
                    match q.sort.as_str() {
                        "new" => "created_at",
                        "downloads" => "views",
                        "active" => "messages",
                        _ => "votes",
                    }
                    .into(),
                ),
                ("order", "DESC".into()),
                // Without it Wyvern answers its safe cards only; "explicit" and "mature"
                // are its NSFW (one rating a search; none: all of them).
                (
                    "show_nsfw",
                    if rating(q) != "sfw" {
                        "true".into()
                    } else {
                        String::new()
                    },
                ),
                (
                    "rating",
                    match rating(q) {
                        "nsfw" => "explicit",
                        "mature" => "mature",
                        _ => "",
                    }
                    .into(),
                ),
            ],
        ),
        signed_in(auth, "wyvern"),
    )
    .await?;
    let mut cards: Vec<Value> = found["results"].as_array().into_iter().flatten().filter_map(|n| {
 let id = n["id"].as_str()?;
 Some(json!({
 "name": n["name"].as_str().unwrap_or(id),
 "path": id,
 "tagline": short(if n["tagline"].as_str().unwrap_or("").is_empty() { &n["description"] } else { &n["tagline"] }),
 "tags": n["tags"].as_array().cloned().unwrap_or_default(),
 "stars": count(&n["likes"]),
 "tokens": count(&n["token_count"]),
 "avatar": n["avatar"].as_str().unwrap_or(""),
 "card": format!("https://api.wyvern.chat/characters/{id}"),
 "url": format!("https://app.wyvern.chat/characters/{id}"),
 "hasImages": n["backgroundURL"].as_str().is_some_and(|b| !b.is_empty()),
 "brings": brings_of(&[("scene", n["backgroundURL"].as_str().is_some_and(|b| !b.is_empty()))]),
 "provider": "wyvern",
 }))
 }).collect();
    // Its gallery comes with the character only, not in the search.
    if q.has_images {
        let checked = futures::future::join_all(cards.iter().map(|c| async move {
            c["hasImages"] == true
                || !wyvern_pictures(c["path"].as_str().unwrap_or(""))
                    .await
                    .is_empty()
        }))
        .await;
        for (c, has) in cards.iter_mut().zip(checked) {
            c["hasImages"] = json!(has);
            if let Some(brought) = c["brings"]
                .as_array_mut()
                .filter(|b| has && !b.iter().any(|x| x == "gallery"))
            {
                brought.push(json!("gallery"));
            }
        }
    }
    Ok((cards, found["total"].as_i64()))
}

fn picture(url: &Value, name: &str) -> Option<Value> {
    url.as_str()
        .filter(|u| u.starts_with("https://"))
        .map(|u| json!({ "url": u, "name": name }))
}

/// A character id out of a site's link (letters, digits, `-`, `_`).
fn id_after<'a>(url: &'a str, marker: &str) -> Option<&'a str> {
    let rest = &url[url.find(marker)? + marker.len()..];
    rest.split(['/', '?', '#']).next().filter(|id| {
        !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    })
}

/// A Wyvern character's gallery and scene (its sprites are for signed-in people only).
async fn wyvern_pictures(id: &str) -> Vec<Value> {
    let Ok(c) = get_json(&format!("https://api.wyvern.chat/characters/{id}")).await else {
        return vec![];
    };
    c["gallery"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| picture(&g["imageURL"], g["title"].as_str().unwrap_or("")))
        .chain(picture(&c["backgroundURL"], "background"))
        .collect()
}

/// A Pygmalion character's other avatars and its chat background.
async fn pygmalion_pictures(id: &str) -> Result<Vec<Value>, String> {
    let found = get_json(&url_with(
        "https://server.pygmalion.chat/galatea.v1.PublicCharacterService/Character",
        &[
            ("connect", "v1".into()),
            ("encoding", "json".into()),
            ("message", json!({ "characterMetaId": id }).to_string()),
        ],
    ))
    .await?;
    let c = &found["character"];
    Ok(c["altAvatars"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| picture(a, ""))
        .chain(picture(&c["chatBackgroundUrl"], "background"))
        .collect())
}

/// GET /api/ai-chat/gallery?url=… : the pictures of a Wyvern or Pygmalion character.
async fn site_gallery(url: &str) -> Result<Value, ApiError> {
    let images = if let Some(id) = id_after(url, "wyvern.chat/characters/") {
        wyvern_pictures(id).await
    } else if let Some(id) = id_after(url, "pygmalion.chat/character/") {
        match pygmalion_pictures(id).await {
            Ok(images) => images,
            Err(reason) => {
                return Ok(json!({ "images": [], "count": 0, "blocked": true, "reason": reason }))
            }
        }
    } else {
        return Err(ApiError::new(StatusCode::BAD_REQUEST, "gallery.bad_path"));
    };
    Ok(json!({ "count": images.len(), "images": images }))
}

/// Every site at once: their cards one of each in turn; their totals added (those that say).
async fn discover_all(q: &DiscoverQuery, auth: &Value) -> Found {
    let (chub, tavern, risu, pygmalion, wyvern) = tokio::join!(
        discover_chub(q),
        discover_tavern(q),
        discover_risu(q),
        discover_pygmalion(q, auth),
        discover_wyvern(q, auth)
    );
    let all = [chub, tavern, risu, pygmalion, wyvern];
    if all.iter().all(Result::is_err) {
        return Err(all.into_iter().find_map(Result::err).unwrap_or_default());
    }
    let lists: Vec<&Vec<Value>> = all.iter().flatten().map(|(cards, _)| cards).collect();
    let mut cards = vec![];
    for i in 0..lists.iter().map(|l| l.len()).max().unwrap_or(0) {
        cards.extend(lists.iter().filter_map(|l| l.get(i).cloned()));
    }
    let total: i64 = all.iter().flatten().filter_map(|(_, t)| *t).sum();
    Ok((cards, Some(total).filter(|t| *t > 0)))
}

/// The person's sign-ins for the sites (roleplay settings `providers`).
async fn sign_ins(state: &AppState, user_id: i64) -> Value {
    super::binding::settings(&state.db, user_id)
        .await
        .map(|s| s["providers"].clone())
        .unwrap_or_default()
}

/// GET /api/ai-chat/discover/health: each site's search tried now, whether it answers as it
/// should (a site changes its shape without a word; Discover says which one broke).
pub async fn health(
    State(state): State<AppState>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let auth = sign_ins(&state, caller.user_id).await;
    let q = DiscoverQuery {
        page: 1,
        ..Default::default()
    };
    let (chub, tavern, risu, pygmalion, wyvern) = tokio::join!(
        discover_chub(&q),
        discover_tavern(&q),
        discover_risu(&q),
        discover_pygmalion(&q, &auth),
        discover_wyvern(&q, &auth)
    );
    let report = |f: Found| match f {
        Ok((cards, _)) if !cards.is_empty() => json!({ "ok": true, "cards": cards.len() }),
        Ok(_) => json!({ "ok": false, "reason": "discover.empty" }),
        Err(reason) => json!({ "ok": false, "reason": reason }),
    };
    Ok(Json(
        json!({ "at": crate::core::now_ms(), "chub": report(chub), "tavern": report(tavern), "risu": report(risu), "pygmalion": report(pygmalion), "wyvern": report(wyvern) }),
    ))
}

pub async fn discover(
    State(state): State<AppState>,
    caller: Caller,
    Query(q): Query<DiscoverQuery>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    let provider = Provider::from_str(&q.provider);
    let auth = sign_ins(&state, caller.user_id).await;
    let found = match provider {
        Provider::Chub => discover_chub(&q).await,
        Provider::Tavern => discover_tavern(&q).await,
        Provider::Risu => discover_risu(&q).await,
        Provider::Pygmalion => discover_pygmalion(&q, &auth).await,
        Provider::Wyvern => discover_wyvern(&q, &auth).await,
        Provider::All => discover_all(&q, &auth).await,
    };
    let page = q.page.max(1);
    let mut resp = json!({
    "cards": [],
    "total": 0,
    "page": page,
    "per_page": PAGE,
    "provider": provider.as_str(),
    "provider_label": provider.label(),
    });
    match found {
        Ok((mut cards, total)) => {
            // Without a total, one more page while pages come full (before the filter).
            let seen = ((page - 1) * PAGE) as i64 + cards.len() as i64;
            resp["total"] = json!(total.unwrap_or(seen + i64::from(cards.len() as u32 >= PAGE)));
            if q.has_images {
                cards.retain(|c| c["hasImages"] == true);
            }
            resp["cards"] = json!(cards);
        }
        Err(reason) => {
            resp["blocked"] = json!(true);
            resp["reason"] = json!(reason);
        }
    }
    Ok(Json(resp))
}

/// GET /api/ai-chat/gallery?id=123 or?path=creator/name
pub async fn gallery(
    State(_): State<AppState>,
    caller: Caller,
    Query(q): Query<GalleryQuery>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    if let Some(url) = q.url.as_deref() {
        return site_gallery(url).await.map(Json);
    }
    let card_id = if let Some(id) = q.id {
        if id == 0 {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "gallery.bad_id"));
        }
        id
    } else if let Some(path) = q.path {
        let path = path
            .trim()
            .trim_start_matches('/')
            .trim_start_matches("characters/")
            .to_string();
        if path.is_empty() || !path.contains('/') {
            return Err(ApiError::new(StatusCode::BAD_REQUEST, "gallery.bad_path"));
        }
        let url = format!("https://api.chub.ai/api/characters/{}?full=false", path);
        let fetch_res = crate::tools::web::fetch_bytes(&url, 2 * 1024 * 1024).await;
        let (_, bytes) = match fetch_res {
            Ok(v) => v,
            Err(e) => {
                return Ok(Json(
                    json!({ "images": [], "count": 0, "blocked": true, "path": path, "reason": e }),
                ));
            }
        };
        let v: Value = serde_json::from_slice(&bytes)
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "gallery.bad_answer"))?;
        let id = v["node"]["id"]
            .as_i64()
            .or_else(|| v["data"]["id"].as_i64())
            .or_else(|| v["id"].as_i64())
            .unwrap_or(0);
        if id == 0 {
            if let Some(nid) = v["node"]["id"].as_str().and_then(|s| s.parse::<i64>().ok()) {
                nid
            } else {
                return Ok(Json(json!({ "images": [], "count": 0, "path": path })));
            }
        } else {
            id
        }
    } else {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "gallery.missing_param",
        ));
    };

    let mut all_images: Vec<Value> = Vec::new();
    let mut page = q.page.unwrap_or(1).max(1);
    let mut total_pages = 1u32;
    for _ in 0..3 {
        let g_url = format!(
            "https://api.chub.ai/api/gallery/project/{}?nsfw=true&page={}&limit={}",
            card_id, page, GALLERY_PAGE_SIZE
        );
        let fetch_res = crate::tools::web::fetch_bytes(&g_url, 2 * 1024 * 1024).await;
        let (_, bytes) = match fetch_res {
            Ok(v) => v,
            Err(e) => {
                if all_images.is_empty() {
                    return Ok(Json(
                        json!({ "images": all_images, "count": all_images.len(), "blocked": true, "id": card_id, "reason": e }),
                    ));
                } else {
                    break;
                }
            }
        };
        let g: Value = serde_json::from_slice(&bytes)
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "gallery.bad_answer"))?;
        let nodes = g["nodes"].as_array().cloned().unwrap_or_default();
        if nodes.is_empty() {
            break;
        }
        for node in nodes.iter() {
            if let Some(url) = node["primary_image_path"]
                .as_str()
                .or_else(|| node["primaryImagePath"].as_str())
                .or_else(|| node["image_url"].as_str())
                .or_else(|| node["url"].as_str())
            {
                if !url.is_empty() {
                    all_images.push(json!({
                    "url": url,
                    "id": node["id"].as_i64().unwrap_or(0),
                    "name": node["name"].as_str().unwrap_or(""),
                    }));
                }
            }
        }
        let count = g["count"].as_i64().unwrap_or(all_images.len() as i64) as usize;
        if all_images.len() >= count
            || (g["nodes"]
                .as_array()
                .map(|a| a.len() < GALLERY_PAGE_SIZE as usize)
                .unwrap_or(true))
        {
            break;
        }
        page += 1;
        total_pages += 1;
        if page > 5 {
            break;
        }
    }

    Ok(Json(json!({
    "images": all_images,
    "count": all_images.len(),
    "id": card_id,
    "page": q.page.unwrap_or(1),
    "total_pages": total_pages,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_card_shaped_answers_pass() {
        assert!(
            allowed("image/png")
                && allowed("application/json; charset=utf-8")
                && allowed("application/zip")
                && allowed("")
                && allowed("application/charx")
        );
        assert!(!allowed("application/x-msdownload") && !allowed("video/mp4"));
    }

    #[test]
    fn chub_nodes_become_cards() {
        let answer = json!({ "data": { "count": 64, "nodes": [{ "name": "Seraphina", "fullPath": "tentyr/Seraphina", "id": 123, "topics": ["OC"], "starCount": 1695, "nTokens": 373 }, { "name": "no path" }] } });
        let cards = cards_of(&answer);
        assert_eq!(cards.len(), 1);
        assert_eq!(
            cards[0]["card"],
            "https://avatars.charhub.io/avatars/tentyr/Seraphina/chara_card_v2.png"
        );
        assert_eq!(cards[0]["stars"], 1695);
        assert_eq!(cards[0]["id"], 123);
    }

    #[test]
    fn provider_parsing() {
        assert_eq!(Provider::from_str("chub"), Provider::Chub);
        assert_eq!(Provider::from_str("tavern"), Provider::Tavern);
        assert_eq!(Provider::from_str("risu"), Provider::Risu);
        assert_eq!(Provider::from_str("pygmalion"), Provider::Pygmalion);
        assert_eq!(Provider::from_str("wyvern"), Provider::Wyvern);
        assert_eq!(Provider::from_str("janitor"), Provider::Chub);
        assert_eq!(Provider::from_str("all"), Provider::All);
    }

    #[test]
    fn a_search_goes_as_far_as_asked_and_signs_in_where_given() {
        let q = |rating: &str, nsfw: bool| DiscoverQuery {
            rating: rating.into(),
            nsfw,
            ..Default::default()
        };
        assert_eq!(
            (
                rating(&q("", false)),
                rating(&q("", true)),
                rating(&q("all", false)),
                rating(&q("mature", true)),
                rating(&q("wild", false))
            ),
            ("sfw", "nsfw", "all", "mature", "sfw")
        );
        let auth = json!({ "wyvern": "eyJhbGciOi", "pygmalion": "session=abc; other=1", "chub": "Bearer x", "risu": "  " });
        assert_eq!(
            signed_in(&auth, "wyvern"),
            Some(("authorization", "Bearer eyJhbGciOi".into()))
        );
        assert_eq!(
            signed_in(&auth, "pygmalion"),
            Some(("cookie", "session=abc; other=1".into()))
        );
        assert_eq!(
            signed_in(&auth, "chub"),
            Some(("authorization", "Bearer x".into()))
        );
        assert_eq!(
            (signed_in(&auth, "risu"), signed_in(&auth, "tavern")),
            (None, None)
        );
        assert_eq!(
            brings_of(&[("sprites", true), ("gallery", false), ("scene", true)]),
            json!(["sprites", "scene"])
        );
    }

    #[test]
    fn devalue_flat_form_reads_as_json() {
        let flat = json!([{ "cards": 1, "when": 5, "gone": -1 }, [2], { "name": 3, "tags": 4 }, "Nepheria", [3], ["Date", "2026-01-01"]]);
        assert_eq!(
            devalue(flat.as_array().unwrap()),
            json!({ "cards": [{ "name": "Nepheria", "tags": ["Nepheria"] }], "when": null, "gone": null })
        );
        let cycle = json!([[0]]);
        assert!(devalue(cycle.as_array().unwrap()).is_array());
    }

    #[test]
    fn ids_come_out_of_site_links() {
        assert_eq!(
            id_after(
                "https://app.wyvern.chat/characters/_zUB-9x?tab=1",
                "wyvern.chat/characters/"
            ),
            Some("_zUB-9x")
        );
        assert_eq!(
            id_after(
                "https://pygmalion.chat/character/fac8ab89-019a/",
                "pygmalion.chat/character/"
            ),
            Some("fac8ab89-019a")
        );
        assert_eq!(
            id_after(
                "https://app.wyvern.chat/characters/..%2F",
                "wyvern.chat/characters/"
            ),
            None
        );
        assert_eq!(
            id_after("https://chub.ai/characters/a/b", "wyvern.chat/characters/"),
            None
        );
    }

    #[test]
    fn counts_as_sites_write_them() {
        assert_eq!(count(&json!(42)), 42);
        assert_eq!(count(&json!("4515")), 4515);
        assert_eq!(count(&json!("26.1k")), 26100);
        assert_eq!(count(&json!("1.2M")), 1_200_000);
        assert_eq!(count(&json!(null)), 0);
    }
}
