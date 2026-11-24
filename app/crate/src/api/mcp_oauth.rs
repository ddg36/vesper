use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::{routing::{get, post}, Form, Json, Router};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

use crate::{core::{mcp_oauth, ngrok}, state::AppState};
use super::ApiError;

use mcp_oauth::Client;
const RESOURCE_METADATA: &str = "/.well-known/oauth-protected-resource/mcp";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(RESOURCE_METADATA, get(resource_metadata))
        .route("/.well-known/oauth-protected-resource", get(resource_metadata))
        .route("/.well-known/oauth-authorization-server", get(authorization_metadata))
        .route("/oauth/register", post(register))
        .route("/oauth/authorize", get(authorize).post(approve))
        .route("/oauth/token", post(token))
        .layer(DefaultBodyLimit::max(8192))
}

pub fn challenge() -> HeaderValue {
    ngrok::oauth_issuer().ok().flatten().and_then(|issuer| {
        HeaderValue::from_str(&format!("Bearer resource_metadata=\"{issuer}{RESOURCE_METADATA}\"")).ok()
    }).unwrap_or_else(|| HeaderValue::from_static("Bearer"))
}

fn issuer() -> Result<String, ApiError> {
    ngrok::oauth_issuer().map_err(ApiError::internal)?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "integrations.chatgpt_disabled"))
}

async fn resource_metadata() -> Result<Json<Value>, ApiError> {
    let issuer = issuer()?;
    Ok(Json(json!({
        "resource": format!("{issuer}/mcp"),
        "authorization_servers": [issuer],
        "scopes_supported": ["mcp", "offline_access"],
        "bearer_methods_supported": ["header"],
    })))
}

async fn authorization_metadata() -> Result<Json<Value>, ApiError> {
    let issuer = issuer()?;
    Ok(Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/oauth/authorize"),
        "token_endpoint": format!("{issuer}/oauth/token"),
        "client_id_metadata_document_supported": true,
        "registration_endpoint": format!("{issuer}/oauth/register"),
        "authorization_response_iss_parameter_supported": true,
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_methods_supported": ["none"],
        "code_challenge_methods_supported": ["S256"],
        "scopes_supported": ["mcp", "offline_access"],
    })))
}

// Idempotent registration of supported public web clients.
// The fixed identifier does not grant access; consent still requires a link.
#[derive(Deserialize)]
struct Registration {
    redirect_uris: Vec<String>,
    token_endpoint_auth_method: Option<String>,
    grant_types: Option<Vec<String>>,
    response_types: Option<Vec<String>>,
}
impl Registration {
    fn client(&self) -> Option<Client> {
        let client = [Client::ChatGpt, Client::Grok].into_iter()
            .find(|client| self.redirect_uris.as_slice() == [client.redirect()])?;
        (self.token_endpoint_auth_method.as_deref().is_none_or(|method| method == "none")
            && self.grant_types.as_ref().is_none_or(|grants| !grants.is_empty()
                && grants.iter().all(|grant| matches!(grant.as_str(), "authorization_code" | "refresh_token"))
                && grants.iter().any(|grant| grant == "authorization_code"))
            && self.response_types.as_ref().is_none_or(|types| types.as_slice() == ["code"])).then_some(client)
    }
}
async fn register(Json(request): Json<Registration>) -> Result<Response, ApiError> {
    issuer()?;
    let Some(client) = request.client() else {
        return Ok(no_store((StatusCode::BAD_REQUEST, Json(json!({"error":"invalid_client_metadata"}))).into_response()));
    };
    Ok(no_store((StatusCode::CREATED, Json(json!({
        "client_id": client.id(),
        "client_name": client.label(),
        "redirect_uris": [client.redirect()],
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "scope": "mcp offline_access",
    }))).into_response()))
}

#[derive(Deserialize)]
struct Request {
    client_id: String,
    redirect_uri: String,
    response_type: String,
    code_challenge_method: String,
    code_challenge: String,
    state: String,
    #[serde(default)]
    resource: Option<String>,
    #[serde(default)]
    scope: Option<String>,
}

fn valid_resource(value: Option<&str>, issuer: &str) -> bool {
    value.is_none_or(|value| value == format!("{issuer}/mcp"))
}

impl Request {
    fn valid(&self, issuer: &str) -> bool {
        Client::from_id(&self.client_id).is_some_and(|client| self.redirect_uri == client.redirect())
            && self.response_type == "code" && self.code_challenge_method == "S256"
            && self.code_challenge.len() == 43
            && URL_SAFE_NO_PAD.decode(&self.code_challenge).is_ok_and(|value| value.len() == 32)
            && (1..=512).contains(&self.state.len()) && !self.state.chars().any(char::is_control)
            && valid_resource(self.resource.as_deref(), issuer)
    }

    fn requested_scope(&self) -> Option<&'static str> {
        let mut offline = false;
        for scope in self.scope.as_deref().unwrap_or("mcp offline_access").split_ascii_whitespace() {
            match scope {
                "mcp" => {}
                "offline_access" => offline = true,
                _ => return None,
            }
        }
        Some(if offline { "mcp offline_access" } else { "mcp" })
    }
}

#[derive(Deserialize)]
struct Consent {
    #[serde(flatten)]
    request: Request,
    link: String,
}

static EN: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("../../../ui/src/locales/en.json")).unwrap());
static ES: LazyLock<Value> = LazyLock::new(|| serde_json::from_str(include_str!("../../../ui/src/locales/es.json")).unwrap());

fn messages(headers: &HeaderMap) -> (&'static str, &'static Value) {
    if headers.get(header::ACCEPT_LANGUAGE).and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.to_ascii_lowercase().starts_with("es"))
    {
        ("es", &ES)
    } else {
        ("en", &EN)
    }
}

fn escape(value: &str) -> String {
    value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
        .replace('"', "&quot;").replace('\'', "&#39;")
}

fn page(request: &Request, issuer: &str, headers: &HeaderMap, invalid_code: bool) -> Response {
    let (language, catalog) = messages(headers);
    let label = |name: &str| escape(catalog[format!("settings.integrations.{name}")].as_str().unwrap_or(""));
    let resource = format!("{issuer}/mcp");
    let fields: String = [
        ("client_id", request.client_id.as_str()), ("redirect_uri", request.redirect_uri.as_str()),
        ("response_type", request.response_type.as_str()),
        ("code_challenge_method", request.code_challenge_method.as_str()),
        ("code_challenge", request.code_challenge.as_str()), ("state", request.state.as_str()),
        ("scope", request.requested_scope().unwrap_or("mcp")),
        ("resource", &resource),
    ].into_iter().map(|(name, value)| format!(r#"<input type="hidden" name="{name}" value="{}">"#, escape(value))).collect();
    let client = Client::from_id(&request.client_id).expect("validated public client");
    let title = label(if client == Client::Grok { "grok_oauth_title" } else { "chatgpt_oauth_title" });
    let hint = label("chatgpt_oauth_page_help");
    let code = label("chatgpt_oauth_code");
    let accept = label(if client == Client::Grok { "grok_oauth_allow" } else { "chatgpt_oauth_allow" });
    let error = if invalid_code { format!("<p role=\"alert\">{}</p>", label("chatgpt_oauth_bad_code")) } else { String::new() };
    let html = format!(r#"<!doctype html><html lang="{language}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title>
<main><h1>{title}</h1><p>{hint}</p>{error}
<form method="post" action="/oauth/authorize">{fields}
<label for="link">{code}</label>
<input id="link" name="link" required minlength="64" maxlength="64" autocomplete="off" spellcheck="false">
<button type="submit">{accept}</button></form></main></html>"#);
    let mut response = Html(html).into_response();
    response.headers_mut().insert(header::CONTENT_SECURITY_POLICY,
        // Chromium applies form-action to the redirect after a form POST.
        HeaderValue::from_str(&format!("default-src 'none'; form-action 'self' {}; frame-ancestors 'none'; base-uri 'none'", client.redirect()))
            .expect("fixed public client callback is valid in CSP"));
    response.headers_mut().insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    no_store(response)
}

fn callback(issuer: &str, request: &Request, name: &str, value: &str) -> Response {
    let client = Client::from_id(&request.client_id).expect("validated public client");
    let mut url = reqwest::Url::parse(client.redirect()).expect("fixed public client callback");
    url.query_pairs_mut().append_pair(name, value).append_pair("state", &request.state).append_pair("iss", issuer);
    let mut response = Redirect::to(url.as_str()).into_response();
    response.headers_mut().insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    no_store(response)
}

fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    response
}

async fn authorize(headers: HeaderMap, Query(request): Query<Request>) -> Result<Response, ApiError> {
    let issuer = issuer()?;
    if !request.valid(&issuer) { return Ok(StatusCode::BAD_REQUEST.into_response()); }
    if request.requested_scope().is_none() { return Ok(callback(&issuer, &request, "error", "invalid_scope")); }
    Ok(page(&request, &issuer, &headers, false))
}

async fn approve(
    State(app): State<AppState>, headers: HeaderMap, Form(consent): Form<Consent>,
) -> Result<Response, ApiError> {
    let issuer = issuer()?;
    let origin = headers.get(header::ORIGIN).and_then(|value| value.to_str().ok());
    // A navigation using no-referrer can send "null" for Origin. Modern
    // browsers still mark a form submitted from this page as same-origin.
    let same_origin = origin == Some(issuer.as_str()) || (matches!(origin, None | Some("null"))
        && headers.get("sec-fetch-site").is_some_and(|value| value == "same-origin"));
    if !same_origin || !consent.request.valid(&issuer) {
        return Ok(StatusCode::BAD_REQUEST.into_response());
    }
    let Some(scope) = consent.request.requested_scope() else {
        return Ok(callback(&issuer, &consent.request, "error", "invalid_scope"));
    };
    let client = Client::from_id(&consent.request.client_id).expect("validated public client");
    let code = mcp_oauth::approve(&app.db, &issuer, consent.link.trim(),
        &consent.request.code_challenge, scope, client).await?;
    Ok(match code {
        Some(code) => callback(&issuer, &consent.request, "code", &code),
        None => page(&consent.request, &issuer, &headers, true),
    })
}

#[derive(Deserialize)]
struct TokenRequest {
    grant_type: String,
    client_id: String,
    resource: Option<String>,
    code: Option<String>,
    code_verifier: Option<String>,
    redirect_uri: Option<String>,
    refresh_token: Option<String>,
}

fn token_error(error: &'static str) -> Response {
    no_store((StatusCode::BAD_REQUEST, Json(json!({ "error": error }))).into_response())
}

async fn token(State(app): State<AppState>, Form(request): Form<TokenRequest>) -> Result<Response, ApiError> {
    let issuer = issuer()?;
    let Some(client) = Client::from_id(&request.client_id) else { return Ok(token_error("invalid_client")); };
    if !valid_resource(request.resource.as_deref(), &issuer) { return Ok(token_error("invalid_target")); }
    let result = match request.grant_type.as_str() {
        "authorization_code" => {
            let Some(verifier) = request.code_verifier.filter(|v| (43..=128).contains(&v.len())
                && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._~".contains(&b)))
            else { return Ok(token_error("invalid_grant")); };
            if request.redirect_uri.as_deref() != Some(client.redirect()) { return Ok(token_error("invalid_grant")); }
            let Some(code) = request.code else { return Ok(token_error("invalid_grant")); };
            let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            let result = mcp_oauth::exchange(&app.db, &issuer, &code, &challenge, client).await?;
            if let Some((user_id, _)) = &result {
                app.hub.publish(*user_id, json!({ "type": "devices_changed" }));
            }
            result.map(|(_, tokens)| tokens)
        }
        "refresh_token" => {
            let Some(refresh) = request.refresh_token else { return Ok(token_error("invalid_grant")); };
            mcp_oauth::refresh(&app.db, &issuer, &refresh, client).await?
        }
        _ => return Ok(token_error("unsupported_grant_type")),
    };
    Ok(match result {
        Some(tokens) => no_store(Json(tokens).into_response()),
        None => token_error("invalid_grant"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oauth_clients_require_exact_callback_and_pkce_registration() {
        let registration = |redirect: &str, method: &str| Registration {
            redirect_uris: vec![redirect.into()],
            token_endpoint_auth_method: Some(method.into()),
            grant_types: Some(vec!["authorization_code".into(), "refresh_token".into()]),
            response_types: Some(vec!["code".into()]),
        };
        assert_eq!(registration(Client::Grok.redirect(), "none").client(), Some(Client::Grok));
        assert_eq!(registration(Client::ChatGpt.redirect(), "none").client(), Some(Client::ChatGpt));
        assert!(registration("https://evil.example/callback", "none").client().is_none());
        assert!(registration("https://grok.com/connectors-oauth-exchange-code/?x=1", "none").client().is_none());
        assert!(registration(Client::Grok.redirect(), "client_secret_post").client().is_none());
        let issuer = "https://vesper.example";
        let mut request = Request {
            client_id: Client::Grok.id().into(), redirect_uri: Client::Grok.redirect().into(),
            response_type: "code".into(), code_challenge_method: "S256".into(),
            code_challenge: URL_SAFE_NO_PAD.encode([0_u8; 32]), state: "fixture".into(),
            resource: Some(format!("{issuer}/mcp")), scope: Some("mcp offline_access".into()),
        };
        assert!(request.valid(issuer));
        let response = callback(issuer, &request, "code", "fixture-code");
        let location = response.headers()[header::LOCATION].to_str().unwrap();
        assert!(location.starts_with(Client::Grok.redirect()));
        request.redirect_uri = Client::ChatGpt.redirect().into();
        assert!(!request.valid(issuer));
        request.client_id = Client::ChatGpt.id().into();
        assert!(request.valid(issuer));
    }
}
