// Visible tabs. Every features/<tab>/ mirrors ui/src/modules/<tab>/.
// Airbag (Aurora's _rutas_opcionales): a tab that fails to init never takes
// vesper down; it is recorded in BROKEN_FEATURES and shown by /health, and
// its routes are not mounted. A feature's routes live under /api/<tab>/.

pub mod ai_chat;
pub mod comfyui;
pub mod editor;
pub mod files;
pub mod footer;
pub mod home;
pub mod music;
pub mod pdf;
pub mod productivity;
pub mod scratchpad;
pub mod stats;
pub mod terminal;
pub mod toolkit;
pub mod ui_studio;
pub mod wiki;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::Router;

use crate::state::AppState;

static BROKEN_FEATURES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn broken() -> &'static Mutex<HashMap<String, String>> {
    BROKEN_FEATURES.get_or_init(Default::default)
}

pub trait Feature: Send + Sync {
    fn id(&self) -> &'static str;
    fn init(&mut self) -> Result<(), String> {
        Ok(())
    }
    /// Paths start with `/<tab-in-kebab-case>/`; mounted under `/api`.
    fn routes(&self) -> Router<AppState> {
        Router::new()
    }
}

pub fn try_load_feature<F: Feature + 'static>(mut feature: F) -> Option<Arc<Mutex<F>>> {
    match feature.init() {
        Ok(()) => {
            tracing::info!(feature = feature.id(), "feature ready");
            Some(Arc::new(Mutex::new(feature)))
        }
        Err(err) => {
            tracing::warn!(feature = feature.id(), "optional feature disabled: {err}");
            broken()
                .lock()
                .unwrap()
                .insert(feature.id().to_string(), err);
            None
        }
    }
}

pub fn broken_features() -> HashMap<String, String> {
    broken().lock().unwrap().clone()
}

/// Inits every feature through the airbag and merges the routes of the ones
/// that came up.
pub fn router() -> Router<AppState> {
    let mut loaded: Vec<Arc<Mutex<dyn Feature>>> = Vec::new();
    loaded
        .extend(try_load_feature(music::MusicFeature::new()).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded
        .extend(try_load_feature(ai_chat::chat::ChatFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded
        .extend(try_load_feature(ai_chat::voice::VoiceFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(
        try_load_feature(ai_chat::characters::CharactersFeature)
            .map(|f| f as Arc<Mutex<dyn Feature>>),
    );
    loaded.extend(
        try_load_feature(terminal::TerminalFeature::new()).map(|f| f as Arc<Mutex<dyn Feature>>),
    );
    loaded.extend(
        try_load_feature(scratchpad::ScratchpadFeature).map(|f| f as Arc<Mutex<dyn Feature>>),
    );
    loaded.extend(try_load_feature(files::FilesFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(stats::StatsFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(wiki::WikiFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(home::HomeFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(footer::FooterFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(
        try_load_feature(productivity::ProductivityFeature).map(|f| f as Arc<Mutex<dyn Feature>>),
    );
    loaded.extend(try_load_feature(editor::EditorFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(comfyui::ComfyFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(pdf::PdfFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.extend(try_load_feature(toolkit::ToolkitFeature).map(|f| f as Arc<Mutex<dyn Feature>>));
    loaded.iter().fold(Router::new(), |router, feature| {
        router.merge(feature.lock().unwrap().routes())
    })
}
