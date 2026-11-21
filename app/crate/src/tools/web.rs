// web.search and web.fetch, without a browser. Port of the intent of
// Aurora's src/web (providers http.py / ddgs.py); the Chrome-backed variants
// come back with the browser extension.
//
// web.fetch never reaches this machine or its network (SSRF): every hop's
// host is resolved, every address must be public, and the connection is
// pinned to the address that was checked (no DNS rebinding in between).

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde_json::{json, Value};

use super::{BoxRun, Tool, ToolCtx};

const TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0 Safari/537.36";

pub const SEARCH: Tool = Tool {
    name: "web.search",
    description: "Search the web (DuckDuckGo). Returns title, url and snippet per result.",
    input_schema: || {
        json!({"type": "object", "additionalProperties": false, "required": ["query"], "properties": {
            "query": {"type": "string", "minLength": 1, "maxLength": 300, "description": "What to search for."},
            "limit": {"type": "integer", "minimum": 1, "maximum": 10, "description": "Results to return (default 5)."}
        }})
    },
    risk: |args| ("low", args["query"].as_str().unwrap_or_default().to_owned()),
    run: search,
};

pub const FETCH: Tool = Tool {
    name: "web.fetch",
    description: "Read a public web page or text file by URL and return its readable text. Local and private network addresses are refused.",
    input_schema: || json!({"type": "object", "additionalProperties": false, "required": ["url"], "properties": {
        "url": {"type": "string", "minLength": 8, "maxLength": 2000, "description": "http(s) URL."},
        "max_chars": {"type": "integer", "minimum": 1000, "maximum": 100000, "description": "Cut the text here (default 20000)."}
    }}),
    // ponytail: low (allowed by default) like Aurora; a rule per domain can
    // ask or deny. Upgrade path: medium for URLs carrying long query strings
    // if exfiltration through fetched URLs becomes a concern.
    risk: |args| ("low", args["url"].as_str().unwrap_or_default().to_owned()),
    run: fetch,
};

fn search(_: ToolCtx, args: Value) -> BoxRun {
    Box::pin(async move {
        let query = args["query"].as_str().unwrap_or_default().to_owned();
        let limit = args["limit"].as_u64().unwrap_or(5) as usize;
        let results = search_results(&query, limit).await?;
        Ok(json!({ "query": query, "results": results }))
    })
}

/// DuckDuckGo's results ({title, url, snippet}) for vesper's own features (the Data Bank's search source).
pub async fn search_results(query: &str, limit: usize) -> Result<Vec<Value>, String> {
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;
    // The lite endpoint answers plain HTML with direct links; html.duckduckgo.com
    // answers bots with a challenge.
    let html = client
        .post("https://lite.duckduckgo.com/lite/")
        .form(&[("q", query)])
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let results = parse_ddg_lite(&html, limit);
    if results.is_empty() && html.contains("anomaly") {
        return Err("web.search_blocked".into());
    }
    Ok(results)
}

/// ponytail: regex over DuckDuckGo lite's markup; breaks if they change it
/// (tests pin the shape). Upgrade path: the browser-backed search.
fn parse_ddg_lite(html: &str, limit: usize) -> Vec<Value> {
    let link = regex::Regex::new(r#"<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>(.*?)</a>"#)
        .expect("regex");
    let snippet = regex::Regex::new(r"(?s)<td class='result-snippet'>(.*?)</td>").expect("regex");
    let snippets: Vec<String> = snippet.captures_iter(html).map(|c| clean(&c[1])).collect();
    link.captures_iter(html)
        .enumerate()
        .filter(|(_, c)| c[1].starts_with("http"))
        .take(limit)
        .map(|(i, c)| json!({ "title": clean(&c[2]), "url": decode_entities(&c[1]), "snippet": snippets.get(i).cloned().unwrap_or_default() }))
        .collect()
}

fn fetch(_: ToolCtx, args: Value) -> BoxRun {
    fetch_url(args)
}

/// A public page's title and first words (bookmark blocks), behind the same
/// guard as web.fetch: never this machine or its network.
pub async fn page_summary(url: &str) -> Result<Value, String> {
    fetch_url(json!({ "url": url, "max_chars": 280 })).await
}

/// A public page's readable text ({url, status, content_type, title, text, truncated}), as web.fetch reads it.
pub async fn page_text(url: &str, max_chars: usize) -> Result<Value, String> {
    fetch_url(json!({ "url": url, "max_chars": max_chars })).await
}

/// A GET that follows redirects itself, each hop to a public address only and
/// pinned to the address checked.
async fn get_public(url: reqwest::Url) -> Result<(reqwest::Url, reqwest::Response), String> {
    get_public_as(url, None).await
}

/// The same, with a header of the person's for that site (a sign-in): sent to its own host only,
/// never on to where it redirects.
async fn get_public_as(
    mut url: reqwest::Url,
    header: Option<(&str, &str)>,
) -> Result<(reqwest::Url, reqwest::Response), String> {
    let first = url.host_str().unwrap_or_default().to_owned();
    for _ in 0..=MAX_REDIRECTS {
        let addr = public_address(&url).await?;
        let host = url.host_str().unwrap_or_default().to_owned();
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .user_agent(USER_AGENT)
            .redirect(reqwest::redirect::Policy::none())
            .resolve(&host, addr)
            .build()
            .map_err(|e| e.to_string())?;
        let mut request = client.get(url.clone());
        if let Some((name, value)) = header.filter(|_| host == first) {
            request = request.header(name, value);
        }
        let response = request.send().await.map_err(|e| e.to_string())?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get("location")
                .and_then(|l| l.to_str().ok())
                .ok_or("web.bad_redirect")?;
            url = url
                .join(location)
                .map_err(|_| "web.bad_redirect".to_string())?;
            continue;
        }
        return Ok((url, response));
    }
    Err("web.too_many_redirects".into())
}

async fn body_of(mut response: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        body.extend_from_slice(&chunk);
        if body.len() > max {
            body.truncate(max);
            break;
        }
    }
    Ok(body)
}

/// The first bytes of a public file, read until `enough` says so (the rest never downloaded):
/// a CharX's card without its assets. `web.too_big` when `max` bytes were not enough.
pub async fn fetch_prefix(
    url: &str,
    max: usize,
    mut enough: impl FnMut(&[u8]) -> bool,
) -> Result<Vec<u8>, String> {
    let url = reqwest::Url::parse(url).map_err(|_| "web.invalid_url".to_string())?;
    let (_, mut response) = get_public(url).await?;
    if !response.status().is_success() {
        return Err(format!("web.http_status: {}", response.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        body.extend_from_slice(&chunk);
        if enough(&body) {
            return Ok(body);
        }
        if body.len() > max {
            return Err("web.too_big".into());
        }
    }
    Ok(body)
}

/// A public file's bytes and content type (a character card, a picture),
/// behind the same guard; `web.too_big` past `max` bytes.
pub async fn fetch_bytes(url: &str, max: usize) -> Result<(String, Vec<u8>), String> {
    fetch_bytes_as(url, max, None).await
}

/// The same, signed in: a header of the person's for that site (`authorization`, `cookie`).
pub async fn fetch_bytes_as(
    url: &str,
    max: usize,
    header: Option<(&str, &str)>,
) -> Result<(String, Vec<u8>), String> {
    let url = reqwest::Url::parse(url).map_err(|_| "web.invalid_url".to_string())?;
    let (_, response) = get_public_as(url, header).await?;
    if !response.status().is_success() {
        return Err(format!("web.http_status: {}", response.status().as_u16()));
    }
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|c| c.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let body = body_of(response, max + 1).await?;
    if body.len() > max {
        return Err("web.too_big".into());
    }
    Ok((content_type, body))
}

fn fetch_url(args: Value) -> BoxRun {
    Box::pin(async move {
        let max_chars = args["max_chars"].as_u64().unwrap_or(20_000) as usize;
        let url = reqwest::Url::parse(args["url"].as_str().unwrap_or_default())
            .map_err(|_| "web.invalid_url".to_string())?;
        let (url, response) = get_public(url).await?;
        let status = response.status().as_u16();
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|c| c.to_str().ok())
            .unwrap_or("")
            .to_lowercase();
        if !(content_type.is_empty()
            || content_type.starts_with("text/")
            || content_type.contains("json")
            || content_type.contains("xml"))
        {
            return Err(format!("web.unsupported_content: {content_type}"));
        }
        let body = body_of(response, MAX_BODY_BYTES).await?;
        let raw = String::from_utf8_lossy(&body);
        let (title, text) = if content_type.contains("html") || raw.trim_start().starts_with('<') {
            html_to_text(&raw)
        } else {
            (String::new(), raw.into_owned())
        };
        let truncated = text.chars().count() > max_chars;
        Ok(json!({
            "url": url.as_str(), "status": status, "content_type": content_type, "title": title,
            "text": crate::core::truncate_chars(&text, max_chars), "truncated": truncated,
        }))
    })
}

/// The address to connect to, only if every address the host resolves to is public.
async fn public_address(url: &reqwest::Url) -> Result<SocketAddr, String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("web.scheme_not_allowed".into());
    }
    let host = url.host_str().ok_or("web.invalid_url")?;
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|_| "web.unresolvable".to_string())?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| !is_public(a.ip())) {
        return Err("web.private_address".into());
    }
    Ok(addrs[0])
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || a == 0
                || (a == 100 && (64..128).contains(&b))
                || a >= 240)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80)
        }
    }
}

/// (title, readable text): scripts / styles dropped, block ends as newlines.
pub fn html_to_text(html: &str) -> (String, String) {
    let drop = regex::Regex::new(r"(?is)<(script|style|noscript|svg|template|head)\b.*?</(script|style|noscript|svg|template|head)>|<!--.*?-->").expect("regex");
    let title = regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>")
        .expect("regex")
        .captures(html)
        .map(|c| clean(&c[1]))
        .unwrap_or_default();
    let body = drop.replace_all(html, " ");
    let breaks = regex::Regex::new(
        r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr|section|article|header|footer|pre|blockquote)>",
    )
    .expect("regex");
    let body = breaks.replace_all(&body, "\n");
    let tags = regex::Regex::new(r"(?s)<[^>]*>").expect("regex");
    // A space per tag: adjacent links ("<a>Learn</a><a>API</a>") stay words.
    let text = decode_entities(&tags.replace_all(&body, " "));
    let lines: Vec<String> = text
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect();
    (title, lines.join("\n"))
}

fn clean(fragment: &str) -> String {
    let tags = regex::Regex::new(r"(?s)<[^>]*>").expect("regex");
    decode_entities(&tags.replace_all(fragment, ""))
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn decode_entities(text: &str) -> String {
    let entity = regex::Regex::new(r"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);").expect("regex");
    entity
        .replace_all(text, |c: &regex::Captures| {
            let e = &c[1];
            let code = if let Some(hex) = e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")) {
                u32::from_str_radix(hex, 16).ok()
            } else if let Some(dec) = e.strip_prefix('#') {
                dec.parse().ok()
            } else {
                match e {
                    "amp" => Some(38),
                    "lt" => Some(60),
                    "gt" => Some(62),
                    "quot" => Some(34),
                    "apos" => Some(39),
                    "nbsp" => Some(32),
                    _ => None,
                }
            };
            code.and_then(char::from_u32)
                .map_or_else(|| c[0].to_string(), String::from)
        })
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses_are_fetched() {
        for private in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.5",
            "172.16.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
        ] {
            assert!(!is_public(private.parse().unwrap()), "{private}");
        }
        for public in ["1.1.1.1", "93.184.216.34", "2606:4700::1111"] {
            assert!(is_public(public.parse().unwrap()), "{public}");
        }
    }

    #[tokio::test]
    async fn fetch_refuses_this_machine_and_odd_schemes() {
        for url in [
            "http://127.0.0.1:7780/health",
            "http://localhost:8888/v1/models",
            "file:///etc/passwd",
            "http://[::1]/",
        ] {
            let err = fetch_url(json!({ "url": url })).await.unwrap_err();
            assert!(
                err == "web.private_address" || err == "web.scheme_not_allowed",
                "{url}: {err}"
            );
        }
    }

    #[test]
    fn html_becomes_readable_text() {
        let (title, text) = html_to_text(
            "<html><head><title>A &amp; B</title><style>p{}</style></head><body><script>evil()</script>\
             <h1>Hello</h1><nav><a>Learn</a><a>API</a></nav><p>one&nbsp;<b>two</b></p><!-- hidden --><ul><li>x &#8211; y</li></ul></body></html>",
        );
        assert_eq!(title, "A & B");
        assert_eq!(text, "Hello\nLearn API one two\nx – y");
    }

    #[test]
    fn duckduckgo_lite_results_are_parsed() {
        let html = r#"<a rel="nofollow" href="https://tokio.rs/" class='result-link'>Tokio - An <b>asynchronous</b> runtime</a>
            <td class='result-snippet'>
              <b>Tokio</b> is a library &amp; more.
            </td>
            <a rel="nofollow" href="https://docs.rs/tokio/" class='result-link'>tokio - Docs.rs</a>
            <td class='result-snippet'>Docs</td>"#;
        let results = parse_ddg_lite(html, 5);
        assert_eq!(results.len(), 2);
        assert_eq!(
            results[0],
            json!({"title": "Tokio - An asynchronous runtime", "url": "https://tokio.rs/", "snippet": "Tokio is a library & more."})
        );
        assert_eq!(parse_ddg_lite(html, 1).len(), 1);
    }
}
