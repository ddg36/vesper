use super::*;
use axum::{extract::State, response::{IntoResponse, Response}, routing::post, Json, Router};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

#[derive(Default)]
struct Mock {
    initializes: AtomicUsize,
    slow_started: tokio::sync::Notify,
}

async fn reply(State(state): State<Arc<Mock>>, Json(body): Json<Value>) -> Response {
    let id = body["id"].clone();
    if body["method"] == "initialize" {
        state.initializes.fetch_add(1, Ordering::SeqCst);
    }
    if body["params"]["name"] == "slow" {
        state.slow_started.notify_one();
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    if body.get("id").is_none() {
        return axum::http::StatusCode::ACCEPTED.into_response();
    }
    Json(json!({"jsonrpc":"2.0", "id":id, "result":{"content":[{"type":"text","text":"ok"}]}})).into_response()
}

async fn mock_server() -> (Server, Arc<Mock>, tokio::task::JoinHandle<()>) {
    let state = Arc::new(Mock::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    let app = Router::new().route("/mcp", post(reply)).with_state(state.clone());
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (Server { id: uuid::Uuid::new_v4().to_string(), user_id: -1, name: "test".into(),
        transport: "http".into(), command: None, args: "[]".into(), cwd: None,
        url: Some(url), env_keys: "[]".into() }, state, task)
}

#[tokio::test]
async fn http_transport_benchmark() {
    let (server, state, task) = mock_server().await;
    call(&server, None, "echo", json!({})).await.unwrap();
    let slow_server = server.clone();
    let slow = tokio::spawn(async move { call(&slow_server, None, "slow", json!({})).await });
    state.slow_started.notified().await;
    let started = Instant::now();
    call(&server, None, "echo", json!({})).await.unwrap();
    let blocked_ms = started.elapsed().as_secs_f64() * 1000.0;
    slow.await.unwrap().unwrap();
    let mut samples = Vec::new();
    for _ in 0..1000 {
        let t = Instant::now();
        call(&server, None, "echo", json!({})).await.unwrap();
        samples.push(t.elapsed().as_secs_f64() * 1000.0);
    }
    samples.sort_by(f64::total_cmp);
    println!("MCP_HTTP_BENCH calls=1000 p50_ms={:.3} p95_ms={:.3} fast_behind_slow_ms={:.3} initialize_count={}",
        samples[500], samples[950], blocked_ms, state.initializes.load(Ordering::SeqCst));
    assert_eq!(state.initializes.load(Ordering::SeqCst), 1);
    disconnect(&server.id).await;
    task.abort();
}
