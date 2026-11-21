// A CharX peeked at from its first bytes (RisuRealm's run to 150 MB, with no size given and no
// ranges): a JPEG (the cover) with the zip behind it, its entries named as they come. The first
// megabyte tells its cover and what kinds of pictures it brings (assets/<kind>/…); its card too,
// when the zip puts card.json first (RisuRealm's puts it last, after the assets).
// Route: GET /api/ai-chat/charx-head?url=…

use std::io::Read;

use axum::extract::Query;
use axum::http::StatusCode;
use axum::Json;
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};

use super::only_the_app;
use crate::api::ApiError;
use crate::core::sessions::Caller;

/// How much of a CharX is read: its cover and its first entries' names.
const PEEK: usize = 1024 * 1024;
const HEAD_MAX: usize = 32 * 1024 * 1024;

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    hay.get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|i| i + from)
}

/// Where card.json's data is in a zip's first bytes, once all of it has come: (start, end, method).
pub fn card_in(buf: &[u8]) -> Option<(usize, usize, u16)> {
    let u16_at = |i: usize| u16::from_le_bytes([buf[i], buf[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes([buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]);
    let mut at = find(buf, b"PK\x03\x04", 0)?;
    loop {
        if buf.len() < at + 30 || &buf[at..at + 4] != b"PK\x03\x04" {
            return None;
        }
        let (flags, method, size) = (u16_at(at + 6), u16_at(at + 8), u32_at(at + 18) as usize);
        let start = at + 30 + u16_at(at + 26) as usize + u16_at(at + 28) as usize;
        if buf.len() < start {
            return None;
        }
        let name = &buf[at + 30..at + 30 + u16_at(at + 26) as usize];
        // Sizes written after the data (a descriptor): the data runs to the next signature.
        let end = if flags & 8 != 0 && size == 0 {
            find(buf, b"PK\x07\x08", start).or_else(|| find(buf, b"PK\x03\x04", start))?
        } else {
            start + size
        };
        if name == b"card.json" {
            return (buf.len() >= end).then_some((start, end, method));
        }
        if buf.len() < end + 4 {
            return None;
        }
        at = if &buf[end..end + 4] == b"PK\x07\x08" {
            end + 16
        } else {
            end
        };
    }
}

fn unpacked(data: &[u8], method: u16) -> Result<Vec<u8>, String> {
    match method {
        0 => Ok(data.to_vec()),
        8 => {
            let mut out = Vec::new();
            flate2::read::DeflateDecoder::new(data)
                .take(HEAD_MAX as u64)
                .read_to_end(&mut out)
                .map_err(|_| "charx.bad_zip".to_string())?;
            Ok(out)
        }
        _ => Err("charx.bad_zip".into()),
    }
}

/// The entries a zip's first bytes name, in the order they come (local headers; a name that is no
/// path, a signature met by chance inside a picture, left out).
pub fn names_in(buf: &[u8]) -> Vec<String> {
    let mut names = vec![];
    let mut at = 0;
    while let Some(i) = find(buf, b"PK\x03\x04", at) {
        let Some(len) = buf
            .get(i + 26..i + 28)
            .map(|b| u16::from_le_bytes([b[0], b[1]]) as usize)
        else {
            break;
        };
        let Some(name) = buf
            .get(i + 30..i + 30 + len)
            .and_then(|n| std::str::from_utf8(n).ok())
        else {
            break;
        };
        if name.starts_with("assets/") || name.ends_with(".json") || name.ends_with(".risum") {
            names.push(name.to_owned());
        }
        at = i + 4;
    }
    names
}

/// What the pictures named so far are, by kind (assets/<kind>/…), the card's own icon left out.
pub fn kinds(names: &[String]) -> Value {
    let (mut emotion, mut background, mut other) = (0, 0, 0);
    for kind in names
        .iter()
        .filter_map(|n| n.strip_prefix("assets/")?.split('/').next())
    {
        match kind {
            "emotion" => emotion += 1,
            "background" => background += 1,
            "icon" => {}
            _ => other += 1,
        }
    }
    json!({ "emotion": emotion, "background": background, "other": other })
}

/// What a card's assets list says it brings: its emotions, backgrounds, other pictures.
pub fn brings(card: &Value) -> Value {
    let (mut emotion, mut background, mut other) = (0, 0, 0);
    for a in card["data"]["assets"]
        .as_array()
        .or(card["assets"].as_array())
        .into_iter()
        .flatten()
    {
        match a["type"].as_str().unwrap_or_default() {
            t if t.contains("emotion") => emotion += 1,
            t if t.contains("background") || t == "bg" => background += 1,
            "icon" => {}
            _ => other += 1,
        }
    }
    json!({ "emotion": emotion, "background": background, "other": other })
}

/// A CharX's cover (a data URL), what it brings (by the names seen: approximate, `complete` when the
/// card came too) and its card when the zip puts it first, from its first megabyte.
pub async fn head(url: &str) -> Result<Value, String> {
    let bytes = crate::tools::web::fetch_prefix(url, HEAD_MAX, |b| b.len() >= PEEK).await?;
    let card = card_in(&bytes)
        .and_then(|(start, end, method)| unpacked(&bytes[start..end], method).ok())
        .and_then(|json| serde_json::from_slice::<Value>(&json).ok());
    let cover = find(&bytes, b"PK\x03\x04", 0)
        .filter(|&zip| zip > 0 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]))
        .map(|zip| format!("data:image/jpeg;base64,{}", B64.encode(&bytes[..zip])));
    let names = names_in(&bytes);
    let brought = card.as_ref().map(brings).unwrap_or_else(|| kinds(&names));
    Ok(
        json!({ "brings": brought, "complete": card.is_some(), "card": card, "cover": cover, "seen": names.len(), "read": bytes.len() }),
    )
}

#[derive(Deserialize)]
pub struct HeadQuery {
    url: String,
}

/// GET /api/ai-chat/charx-head?url=…: a CharX's card without its assets (a light import).
pub async fn head_route(
    caller: Caller,
    Query(q): Query<HeadQuery>,
) -> Result<Json<Value>, ApiError> {
    only_the_app(&caller)?;
    head(&q.url)
        .await
        .map(Json)
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn entry(name: &str, data: &[u8], deflate: bool) -> Vec<u8> {
        let body = if deflate {
            let mut e =
                flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
            e.write_all(data).unwrap();
            e.finish().unwrap()
        } else {
            data.to_vec()
        };
        let mut out = b"PK\x03\x04".to_vec();
        out.extend_from_slice(&[20, 0, 0, 0]);
        out.extend_from_slice(&(if deflate { 8u16 } else { 0 }).to_le_bytes());
        out.extend_from_slice(&[0; 8]);
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&(data.len() as u32).to_le_bytes());
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&body);
        out
    }

    #[test]
    fn a_charx_card_is_read_from_its_first_bytes() {
        let card = json!({ "spec": "chara_card_v3", "data": { "name": "Rin", "assets": [
            { "type": "icon", "uri": "embeded://a/icon.png" }, { "type": "emotion", "name": "joy" }, { "type": "emotion", "name": "anger" }, { "type": "background", "name": "bg" },
        ] } });
        let mut file = vec![0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
        file.extend(entry("assets/icon/a.png", &[9; 500], false));
        let cut = file.len();
        file.extend(entry("card.json", card.to_string().as_bytes(), true));
        let whole = file.len();
        file.extend(entry("assets/emotion/joy.png", &[7; 5000], false));
        assert_eq!(
            card_in(&file[..cut + 10]),
            None,
            "the card not all here yet"
        );
        let (start, end, method) = card_in(&file).expect("found");
        assert_eq!((end, method), (whole, 8));
        let read: Value =
            serde_json::from_slice(&unpacked(&file[start..end], method).unwrap()).unwrap();
        assert_eq!(read["data"]["name"], "Rin");
        assert_eq!(
            brings(&read),
            json!({ "emotion": 2, "background": 1, "other": 0 })
        );
        assert_eq!(
            card_in(&file[..whole]).map(|c| c.1),
            Some(whole),
            "enough without the assets after it"
        );
        let names = names_in(&file);
        assert_eq!(
            names,
            ["assets/icon/a.png", "card.json", "assets/emotion/joy.png"]
        );
        assert_eq!(
            kinds(&names),
            json!({ "emotion": 1, "background": 0, "other": 0 }),
            "by the names: the icon is the card's own"
        );
    }

    /// The real site (network): a 150 MB CharX peeked at, its first megabyte only. `cargo test charx -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn risu_charx_head_live() {
        let r = head("https://realm.risuai.net/api/v1/download/charx-v3/436b6024-f347-418f-af9d-f780f03e6200?non_commercial=true").await.expect("read");
        println!(
            "read {} bytes, {} entries, brings {}, cover {}",
            r["read"],
            r["seen"],
            r["brings"],
            r["cover"].is_string()
        );
        assert!(
            r["read"].as_u64().unwrap() < 4 * PEEK as u64
                && r["cover"].is_string()
                && r["brings"]["other"].as_u64().unwrap() > 0
        );
    }
}
