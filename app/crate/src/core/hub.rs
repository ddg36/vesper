// Live events for every device of a user (approval requested / resolved...),
// served by /api/events. Only a wake-up channel: the truth is in the DB, a
// client that was offline reads it again (e.g. GET /api/approvals).

use dashmap::DashMap;
use serde_json::Value;
use tokio::sync::broadcast;

const BUFFER: usize = 256;

#[derive(Default)]
pub struct Hub {
    users: DashMap<i64, broadcast::Sender<Value>>,
}

impl Hub {
    pub fn publish(&self, user_id: i64, event: Value) {
        if let Some(channel) = self.users.get(&user_id) {
            let _ = channel.send(event);
        }
    }

    pub fn subscribe(&self, user_id: i64) -> broadcast::Receiver<Value> {
        self.users
            .entry(user_id)
            .or_insert_with(|| broadcast::channel(BUFFER).0)
            .subscribe()
    }
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn events_reach_only_their_user() {
        let hub = super::Hub::default();
        let mut mine = hub.subscribe(1);
        let mut theirs = hub.subscribe(2);
        hub.publish(1, serde_json::json!({"type": "ping"}));
        hub.publish(3, serde_json::json!({"type": "nobody listens"}));
        assert_eq!(mine.recv().await.unwrap()["type"], "ping");
        assert!(theirs.try_recv().is_err());
    }
}
