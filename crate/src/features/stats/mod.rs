// Stats tab: what the person's Pi runs cost, from `pi_usage` (one row per
// run, written by pi::watch_lane). Mirror of ui/src/modules/stats/.
// Route: /api/stats/usage?days=N (totals, per day, per model).

use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::api::ApiError;
use crate::core::now_ms;
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;

pub struct StatsFeature;

impl Feature for StatsFeature {
    fn id(&self) -> &'static str {
        "stats"
    }

    fn name(&self) -> &'static str {
        "Stats"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new().route("/stats/usage", get(usage))
    }
}

#[derive(Deserialize)]
struct Range {
    days: Option<i64>,
}

type Totals = (i64, i64, i64, i64, f64, i64, i64);

async fn usage(State(state): State<AppState>, caller: Caller, Query(range): Query<Range>) -> Result<Json<Value>, ApiError> {
    let days = range.days.unwrap_or(30).clamp(1, 365);
    let since = now_ms() - days * 24 * 60 * 60 * 1000;
    let sums = "count(*), coalesce(sum(input_tokens), 0), coalesce(sum(output_tokens), 0), coalesce(sum(cache_read_tokens), 0), coalesce(sum(cost_usd), 0.0), coalesce(sum(tool_calls), 0), coalesce(sum(duration_ms), 0)";
    let totals: Totals = sqlx::query_as(&format!("SELECT {sums} FROM pi_usage WHERE user_id = ? AND created_at >= ?"))
        .bind(caller.user_id)
        .bind(since)
        .fetch_one(&state.db)
        .await?;
    let per_day: Vec<(String, i64, i64, i64, f64)> = sqlx::query_as(
        "SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day, count(*), sum(input_tokens), sum(output_tokens), sum(cost_usd)
         FROM pi_usage WHERE user_id = ? AND created_at >= ? GROUP BY day ORDER BY day",
    )
    .bind(caller.user_id)
    .bind(since)
    .fetch_all(&state.db)
    .await?;
    let per_model: Vec<(String, String, i64, i64, i64, i64, f64, i64, i64)> = sqlx::query_as(&format!(
        "SELECT provider, model, {sums} FROM pi_usage WHERE user_id = ? AND created_at >= ? GROUP BY provider, model ORDER BY count(*) DESC"
    ))
    .bind(caller.user_id)
    .bind(since)
    .fetch_all(&state.db)
    .await?;
    let total = |t: &Totals| json!({ "runs": t.0, "input": t.1, "output": t.2, "cache_read": t.3, "cost": t.4, "tool_calls": t.5, "duration_ms": t.6 });
    Ok(Json(json!({
        "days": days,
        "totals": total(&totals),
        "per_day": per_day.iter().map(|(day, runs, input, output, cost)| json!({ "day": day, "runs": runs, "input": input, "output": output, "cost": cost })).collect::<Vec<_>>(),
        "per_model": per_model.iter().map(|(provider, model, runs, input, output, cache, cost, tools, ms)| json!({ "provider": provider, "model": model, "totals": total(&(*runs, *input, *output, *cache, *cost, *tools, *ms)) })).collect::<Vec<_>>(),
    })))
}
