// characters sub-feature of ai_chat: SillyTavern's characters brought to
// vesper's Pi chat. Mirror of ui/src/modules/ai-chat/{scripts,view}/characters/.
// The person's characters, groups, personas and lorebooks (library.rs,
// worlds.rs), tags (tags.rs), a chat bound to a character or a group and the
// defaults (binding.rs), the prompt built for each turn (prompt.rs, read by
// pi-extension/characters.ts), the Data Bank (bank.rs), cards from the
// web (fetch.rs), the visual novel's director (emotion.rs) and groups whose
// members each have their own Pi (minds.rs), pictures drawn and described (images.rs).

pub mod activity;
pub mod bank;
pub mod binding;
pub mod charx;
pub mod emotion;
pub mod fetch;
pub mod fields;
pub mod images;
pub mod library;
pub mod minds;
pub mod prompt;
pub mod routines;
pub mod tags;
pub mod worlds;

use axum::extract::{Path, State};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};

use crate::api::ApiError;
use crate::core::auth::{AuthError, LOGIN_CLIENTS};
use crate::core::sessions::Caller;
use crate::features::Feature;
use crate::state::AppState;
use library::{Body, Kind};

pub struct CharactersFeature;

/// Only the person's own app manages their characters (Pi reads the prompt only).
pub(crate) fn only_the_app(caller: &Caller) -> Result<(), ApiError> {
    if LOGIN_CLIENTS.contains(&caller.client.as_str()) {
        Ok(())
    } else {
        Err(AuthError::Forbidden.into())
    }
}

/// The routes of one kind of record: list, create, get, patch, delete, duplicate.
fn records(base: &'static str, kind: Kind) -> Router<AppState> {
    Router::new()
        .route(
            &format!("/ai-chat/{base}"),
            get(move |s: State<AppState>, c: Caller| library::list(s, c, kind)).post(
                move |s: State<AppState>, c: Caller, b: Json<Body>| library::create(s, c, kind, b),
            ),
        )
        .route(
            &format!("/ai-chat/{base}/:id"),
            get(move |s: State<AppState>, c: Caller, p: Path<String>| library::get(s, c, p, kind))
                .patch(
                    move |s: State<AppState>, c: Caller, p: Path<String>, b: Json<Body>| {
                        library::update(s, c, p, kind, b)
                    },
                )
                .delete(move |s: State<AppState>, c: Caller, p: Path<String>| {
                    library::remove(s, c, p, kind)
                }),
        )
        .route(
            &format!("/ai-chat/{base}/:id/duplicate"),
            post(move |s: State<AppState>, c: Caller, p: Path<String>| {
                library::duplicate(s, c, p, kind)
            }),
        )
}

/// A character's or a group's: a new chat with it, and what its chats used.
fn playable(base: &'static str, kind: Kind) -> Router<AppState> {
    Router::new()
        .route(
            &format!("/ai-chat/{base}/:id/chat"),
            post(move |s: State<AppState>, c: Caller, p: Path<String>| {
                binding::start(s, c, p, kind)
            }),
        )
        .route(
            &format!("/ai-chat/{base}/:id/stats"),
            get(move |s: State<AppState>, c: Caller, p: Path<String>| {
                library::stats(s, c, p, kind)
            }),
        )
}

impl Feature for CharactersFeature {
    fn id(&self) -> &'static str {
        "ai_chat.characters"
    }

    fn routes(&self) -> Router<AppState> {
        Router::new()
            .merge(records("characters", Kind::Character))
            .merge(records("groups", Kind::Group))
            .merge(records("personas", Kind::Persona))
            .merge(records("worlds", Kind::World))
            .merge(playable("characters", Kind::Character))
            .merge(playable("groups", Kind::Group))
            .route("/ai-chat/worlds/:id/entries", post(worlds::add))
            .route(
                "/ai-chat/worlds/:id/entries/:entry",
                patch(worlds::update).delete(worlds::remove),
            )
            .route("/ai-chat/worlds/:id/order", put(worlds::reorder))
            .route("/ai-chat/tags", get(tags::list).post(tags::create))
            .route(
                "/ai-chat/tags/:id",
                patch(tags::update).delete(tags::remove),
            )
            .route("/ai-chat/tag-order", put(tags::reorder))
            .route("/ai-chat/tag-links", post(tags::links))
            .route("/ai-chat/tag-restore", post(tags::restore))
            .route(
                "/ai-chat/chats/:id/character",
                get(binding::get).put(binding::put),
            )
            .route(
                "/ai-chat/chats/:id/prompt-preview",
                post(prompt::preview_route),
            )
            .route(
                "/ai-chat/roleplay",
                get(binding::get_settings).put(binding::put_settings),
            )
            .route("/ai-chat/pi/roleplay", post(prompt::pi_route))
            .route("/ai-chat/bank", get(bank::list).post(bank::create))
            .route(
                "/ai-chat/bank/:id",
                get(bank::get).patch(bank::update).delete(bank::remove),
            )
            .route("/ai-chat/bank-web", post(bank::from_web))
            .route("/ai-chat/bank-search", post(bank::from_search))
            .route("/ai-chat/bank-youtube", post(bank::from_youtube))
            .route("/ai-chat/bank-rechunk", post(bank::rechunk_all))
            .route("/ai-chat/bank-query", post(bank::query))
            .route("/ai-chat/fetch", get(fetch::fetch))
            .route("/ai-chat/charx-head", get(charx::head_route))
            .route("/ai-chat/emotion", post(emotion::read))
            .route("/ai-chat/scene", post(emotion::scene))
            .route("/ai-chat/choices", post(emotion::choices))
            .route("/ai-chat/impersonate", post(emotion::impersonate))
            .route(
                "/ai-chat/local-models",
                get(emotion::local_models).put(emotion::pick_local_model),
            )
            .route("/ai-chat/images/prompt", post(images::prompt_route))
            .route("/ai-chat/images/generate", post(images::generate_route))
            .route("/ai-chat/images/caption", post(images::caption_route))
            .route(
                "/ai-chat/images/workflow",
                get(images::workflow_route).post(images::placed_route),
            )
            .route("/ai-chat/images/studio", post(images::studio_route))
            .route("/ai-chat/images/looks", post(images::looks_route))
            .route("/ai-chat/images/models", get(images::models_route))
            .route("/ai-chat/images/last-graph", get(images::last_graph_route))
            .route("/ai-chat/images/warm", post(images::warm_route))
            .route("/ai-chat/images/inpaint", post(images::inpaint_route))
            .route("/ai-chat/chats/:id/goal-check", post(routines::goal_route))
            .route("/ai-chat/characters/:id/art", get(images::art_route))
            .route("/ai-chat/images/revise", post(images::revise_route))
            .route("/ai-chat/images/edit", post(images::edit_route))
            .route(
                "/ai-chat/images/remove-background",
                post(images::remove_background_route),
            )
            .route(
                "/ai-chat/characters/:id/sprites/export",
                get(images::export_sprites_route),
            )
            .route("/ai-chat/images/cancel", post(images::cancel_route))
            .route("/ai-chat/pi/picture", post(images::pi_picture))
            .route("/ai-chat/pi/activity", post(activity::pi_route))
            .route(
                "/ai-chat/characters/:id/activity",
                get(activity::list_route),
            )
            .route("/ai-chat/moods", get(emotion::moods))
            .route("/ai-chat/chats/:id/minds", get(minds::list))
            .route("/ai-chat/chats/:id/minds/say", post(minds::say))
            .route("/ai-chat/chats/:id/minds/turn", post(minds::turn))
            .route("/ai-chat/discover", get(fetch::discover))
            .route("/ai-chat/discover/health", get(fetch::health))
            .route("/ai-chat/gallery", get(fetch::gallery))
    }
}
