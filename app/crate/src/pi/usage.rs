// Per-run usage metrics (`pi_usage`, 0003): one row per `agent_end`, summed
// over the assistant messages of that run (tokens, cache, cost, tool calls),
// plus the context use Pi reports right after (`get_session_stats`). Pi keeps
// the conversation; vesper keeps only these numbers.

use serde_json::Value;
use sqlx::SqlitePool;

use crate::core::now_ms;

#[derive(Debug, Default, PartialEq)]
pub struct RunUsage {
    pub provider: String,
    pub model: String,
    pub input: i64,
    pub output: i64,
    pub cache_read: i64,
    pub cache_write: i64,
    pub cost: f64,
    pub tool_calls: i64,
}

/// None when the run produced no assistant message (e.g. an extension command).
pub fn of_run(messages: &[Value]) -> Option<RunUsage> {
    let mut total = RunUsage::default();
    let mut any = false;
    for message in messages.iter().filter(|m| m["role"] == "assistant") {
        any = true;
        let usage = &message["usage"];
        let n = |key: &str| usage[key].as_i64().unwrap_or(0);
        total.input += n("input");
        total.output += n("output");
        total.cache_read += n("cacheRead");
        total.cache_write += n("cacheWrite");
        total.cost += usage["cost"]["total"].as_f64().unwrap_or(0.0);
        total.tool_calls += message["content"].as_array().map_or(0, |c| {
            c.iter().filter(|b| b["type"] == "toolCall").count() as i64
        });
        // The model that answered last is the run's model.
        total.provider = message["provider"].as_str().unwrap_or_default().to_owned();
        total.model = message["model"].as_str().unwrap_or_default().to_owned();
    }
    any.then_some(total)
}

pub async fn record(
    db: &SqlitePool,
    user_id: i64,
    chat_id: Option<&str>,
    run: &RunUsage,
    stats: &Value,
    duration_ms: Option<i64>,
) -> Result<(), sqlx::Error> {
    let context = &stats["contextUsage"];
    // ponytail: `thinking` stays NULL; fill it from get_state when a screen needs it.
    sqlx::query(
        "INSERT INTO pi_usage (user_id, chat_id, pi_session_id, provider, model, input_tokens, output_tokens,
                               cache_read_tokens, cache_write_tokens, cost_usd, tool_calls, context_tokens, context_window, duration_ms, created_at)
         VALUES (?, ?, (SELECT pi_session_id FROM chats WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(chat_id)
    .bind(chat_id)
    .bind(&run.provider)
    .bind(&run.model)
    .bind(run.input)
    .bind(run.output)
    .bind(run.cache_read)
    .bind(run.cache_write)
    .bind(run.cost)
    .bind(run.tool_calls)
    .bind(context["tokens"].as_i64())
    .bind(context["contextWindow"].as_i64())
    .bind(duration_ms)
    .bind(now_ms())
    .execute(db)
    .await
    .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;
    use serde_json::json;

    fn assistant(input: i64, output: i64, cost: f64, tools: usize, model: &str) -> Value {
        let mut content = vec![json!({"type": "text", "text": "x"})];
        content.extend((0..tools).map(|_| json!({"type": "toolCall", "name": "bash"})));
        json!({"role": "assistant", "provider": "exl3", "model": model, "content": content,
               "usage": {"input": input, "output": output, "cacheRead": 5, "cacheWrite": 1, "cost": {"total": cost}}})
    }

    #[tokio::test]
    async fn a_run_sums_its_assistant_messages() {
        assert_eq!(of_run(&[json!({"role": "user"})]), None, "nothing answered");
        let run = of_run(&[
            json!({"role": "user", "content": "hi"}),
            assistant(100, 10, 0.5, 1, "a"),
            json!({"role": "toolResult"}),
            assistant(120, 20, 0.25, 0, "b"),
        ])
        .unwrap();
        assert_eq!(
            run,
            RunUsage {
                provider: "exl3".into(),
                model: "b".into(),
                input: 220,
                output: 30,
                cache_read: 10,
                cache_write: 2,
                cost: 0.75,
                tool_calls: 1
            }
        );

        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        let chat = crate::core::chats::create(&db.pool, 1, "c").await.unwrap();
        let stats =
            json!({"contextUsage": {"tokens": 4000, "contextWindow": 229376, "percent": 2}});
        record(&db.pool, 1, Some(&chat.id), &run, &stats, Some(1500))
            .await
            .unwrap();
        record(&db.pool, 1, None, &run, &json!({}), None)
            .await
            .unwrap();
        assert_eq!(
            db.int("SELECT sum(input_tokens) FROM pi_usage WHERE user_id = 1")
                .await,
            440
        );
        assert_eq!(
            db.int("SELECT context_window FROM pi_usage WHERE chat_id IS NOT NULL")
                .await,
            229376
        );
        db.close().await;
    }
}
