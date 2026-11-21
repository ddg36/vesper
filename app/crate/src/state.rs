use std::sync::Arc;

use sqlx::SqlitePool;

use crate::core::hub::Hub;
use crate::pi::PiManager;

/// Shared by every route. Cheap to clone.
#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub pi: Arc<PiManager>,
    pub system_token_hash: Arc<str>,
    /// Live events per user (/api/events).
    pub hub: Arc<Hub>,
}
