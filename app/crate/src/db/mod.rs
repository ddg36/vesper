use std::str::FromStr;
use std::time::Duration;

use sha2::{Digest, Sha384};
use sqlx::migrate::{Migrate, MigrateError, Migrator};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Connection, SqlitePool};

pub async fn open(url: &str) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::from_str(url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new().connect_with(options).await?;
    migrate(&pool, sqlx::migrate!("./migrations")).await?;
    Ok(pool)
}

async fn migrate(pool: &SqlitePool, mut migrator: Migrator) -> Result<(), MigrateError> {
    let mut connection = pool.acquire().await?;
    // Keep the checksum snapshot and SQLx's validation/application on the same
    // SQLite write transaction so another startup cannot change the history in between.
    let mut transaction = connection.begin_with("BEGIN IMMEDIATE").await?;
    transaction.ensure_migrations_table().await?;
    for applied in transaction.list_applied_migrations().await? {
        let Some((index, migration)) = migrator.iter().enumerate().find(|(_, migration)| {
            migration.version == applied.version && !migration.migration_type.is_down_migration()
        }) else {
            continue;
        };
        if migration.checksum != applied.checksum
            && line_ending_checksum_matches(&migration.sql, &applied.checksum)
        {
            // Accept the alternate checkout's checksum in memory. New migrations
            // still use their embedded checksum and the existing rows stay intact.
            migrator.migrations.to_mut()[index].checksum = applied.checksum;
        }
    }
    migrator.run_direct(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(())
}

fn line_ending_checksum_matches(sql: &str, recorded: &[u8]) -> bool {
    let lf = sql.replace("\r\n", "\n");
    let matches = |sql: &str| Sha384::digest(sql.as_bytes()).as_slice() == recorded;
    matches(&lf) || matches(&lf.replace('\n', "\r\n"))
}

#[cfg(test)]
pub mod testing {
    use super::*;

    pub struct TestDb {
        pub pool: SqlitePool,
        dir: std::path::PathBuf,
    }

    impl TestDb {
        pub async fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("vesper-db-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&dir).unwrap();
            let pool = open(&format!("sqlite://{}", dir.join("t.db").display()))
                .await
                .unwrap();
            Self { pool, dir }
        }

        pub async fn ok(&self, sql: &str) {
            sqlx::query(sql)
                .execute(&self.pool)
                .await
                .unwrap_or_else(|e| panic!("{sql}: {e}"));
        }

        pub async fn fails(&self, sql: &str) -> String {
            match sqlx::query(sql).execute(&self.pool).await {
                Ok(_) => panic!("expected failure: {sql}"),
                Err(e) => e.to_string(),
            }
        }

        pub async fn int(&self, sql: &str) -> i64 {
            sqlx::query_as::<_, (i64,)>(sql)
                .fetch_one(&self.pool)
                .await
                .unwrap()
                .0
        }

        pub async fn opt(&self, sql: &str) -> Option<String> {
            sqlx::query_as::<_, (Option<String>,)>(sql)
                .fetch_one(&self.pool)
                .await
                .unwrap()
                .0
        }

        pub async fn close(self) {
            self.pool.close().await;
            std::fs::remove_dir_all(self.dir).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{migrate, testing::TestDb};
    use sqlx::migrate::{MigrateError, Migration, MigrationType, Migrator};
    use sqlx::sqlite::SqlitePoolOptions;

    #[tokio::test]
    async fn migration_line_endings_preserve_history_and_reject_sql_edits() {
        const FIRST: &str = "CREATE TABLE example (value TEXT NOT NULL);\nINSERT INTO example VALUES ('before');\n";
        const SECOND: &str = "INSERT INTO example VALUES ('second');\n";
        const THIRD: &str = "INSERT INTO example VALUES ('after');\n";
        let create = |version, sql: String| {
            Migration::new(version, "example".into(), MigrationType::Simple, sql.into(), false)
        };
        let history = Migrator {
            migrations: vec![create(1, FIRST.into()), create(2, SECOND.replace('\n', "\r\n"))].into(),
            ..Migrator::DEFAULT
        };
        let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
        history.run(&pool).await.unwrap();

        let current = vec![
            create(1, FIRST.replace('\n', "\r\n")),
            create(2, SECOND.into()),
            create(3, THIRD.into()),
        ];
        let mut expected_checksums: Vec<_> = history.iter().map(|migration| migration.checksum.to_vec()).collect();
        expected_checksums.push(current[2].checksum.to_vec());
        let release = Migrator { migrations: current.clone().into(), ..Migrator::DEFAULT };
        migrate(&pool, release).await.unwrap();

        let mut edited = current;
        edited[1] = create(2, SECOND.replace("second", "changed"));
        let edited = Migrator { migrations: edited.into(), ..Migrator::DEFAULT };
        assert!(matches!(migrate(&pool, edited).await, Err(MigrateError::VersionMismatch(2))));
        let checksums: Vec<Vec<u8>> = sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(checksums, expected_checksums);
        let values: Vec<String> = sqlx::query_scalar("SELECT value FROM example ORDER BY rowid")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(values, ["before", "second", "after"]);
    }

    #[tokio::test]
    async fn core_sessions_and_pi() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, locale, timezone, created_at) VALUES (1, 'a', 'es', 'America/Lima', 0)").await;
        db.fails("INSERT INTO users (id, name, locale, created_at) VALUES (2, 'b', 'ES!', 0)")
            .await;

        db.ok("INSERT INTO pi_resources (id, user_id, type, scope, name, path, seen_at) VALUES ('r1', 1, 'session', 'agent', 's', 'sessions/s.jsonl', 0)").await;
        db.fails("INSERT INTO pi_resources (id, user_id, type, scope, name, path, seen_at) VALUES ('r2', 1, 'made_up', 'agent', 'x', 'x', 0)").await;
        db.fails("INSERT INTO pi_resources (id, user_id, type, scope, name, path, seen_at) VALUES ('r3', 1, 'skill', 'project', 'x', 'skills/x', 0)").await;
        db.ok("INSERT INTO chats (id, user_id, pi_session_id, created_at, updated_at) VALUES ('c1', 1, 'r1', 0, 0)").await;
        db.ok("DELETE FROM pi_resources WHERE id = 'r1'").await;
        assert_eq!(
            db.opt("SELECT pi_session_id FROM chats WHERE id = 'c1'")
                .await,
            None
        );

        db.ok("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s1', 1, 'vscode', 'h', 0, 0)").await;
        db.ok("INSERT INTO events (user_id, session_id, kind, action, source, created_at) VALUES (1, 's1', 'audit', 'x', 'vscode', 0)").await;
        db.fails("INSERT INTO events (user_id, kind, action, source, created_at) VALUES (1, 'notif', 'x', 'y', 0)").await;
        db.fails("INSERT INTO sessions (id, user_id, client, token_hash, created_at, last_used_at) VALUES ('s2', 1, 'other', 'h2', 0, 0)").await;
        db.fails("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (1, 'x', 'not-json', 0)").await;
        db.fails("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c2', 99, 0, 0)")
            .await;

        assert_eq!(db.int("SELECT count(*) FROM pi_resource_types").await, 13);
        assert_eq!(db.int("SELECT count(*) FROM pi_settings_catalog").await, 68);
        assert_eq!(db.int("SELECT count(*) FROM pi_operations").await, 80);
        assert_eq!(
            db.int("SELECT count(*) FROM pi_operations WHERE channel = 'rpc'")
                .await,
            33
        );
        assert_eq!(
            db.int("SELECT count(*) FROM pi_operations WHERE command IS NOT NULL")
                .await,
            24
        );
        db.fails("INSERT INTO pi_settings_catalog (path, category, value_type, description) VALUES ('x', 'g', 'choice', 'no options')").await;

        db.ok("DELETE FROM users WHERE id = 1").await;
        assert_eq!(db.int("SELECT count(*) FROM chats").await, 0);
        assert_eq!(db.int("SELECT count(*) FROM sessions").await, 0);
        db.close().await;
    }

    #[tokio::test]
    async fn notes_blocks_search_history_and_context() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c1', 1, 0, 0)")
            .await;
        db.ok("INSERT INTO notes (id, user_id, chat_id, position, created_at, updated_at) VALUES ('n1', 1, 'c1', 1, 0, 0)").await;
        db.fails("INSERT INTO notes (id, user_id, chat_id, position, created_at, updated_at) VALUES ('n2', 1, 'c1', 2, 0, 0)").await;
        db.ok("INSERT INTO note_blocks (id, note_id, position, type, text, source_chat_id, created_at, updated_at) VALUES ('b1', 'n1', 1, 'paragraph', 'receta de canción', 'c1', 0, 0)").await;
        db.fails("INSERT INTO note_blocks (id, note_id, position, type, created_at, updated_at) VALUES ('b2', 'n1', 2, 'made_up', 0, 0)").await;

        let search = "SELECT count(*) FROM note_search WHERE note_search MATCH 'cancion'";
        assert_eq!(db.int(search).await, 1);
        db.ok("UPDATE note_blocks SET text = 'something else' WHERE id = 'b1'")
            .await;
        assert_eq!(db.int(search).await, 0);

        db.ok("DELETE FROM chats WHERE id = 'c1'").await;
        assert_eq!(
            db.opt("SELECT chat_id FROM notes WHERE id = 'n1'").await,
            None
        );
        assert_eq!(
            db.opt("SELECT source_chat_id FROM note_blocks WHERE id = 'b1'")
                .await,
            None
        );

        db.ok(r#"INSERT INTO note_history (note_id, group_id, block_id, action, before_state, after_state, created_at) VALUES ('n1', 'g1', 'b1', 'update', '{"text":"a"}', '{"text":"b"}', 0)"#).await;
        db.fails("INSERT INTO note_history (note_id, group_id, action, created_at) VALUES ('n1', 'g2', 'update', 0)").await;
        db.ok("INSERT INTO user_context (user_id, view, note_id, block_id, updated_at) VALUES (1, 'scratchpad', 'n1', 'b1', 0)").await;

        db.ok("DELETE FROM notes WHERE id = 'n1'").await;
        assert_eq!(db.int("SELECT count(*) FROM note_blocks").await, 0);
        assert_eq!(db.int("SELECT count(*) FROM note_history").await, 0);
        assert_eq!(
            db.int("SELECT count(*) FROM note_search WHERE note_search MATCH 'something'")
                .await,
            0
        );
        assert_eq!(
            db.opt("SELECT note_id FROM user_context WHERE user_id = 1")
                .await,
            None
        );
        assert_eq!(
            db.opt("SELECT view FROM user_context WHERE user_id = 1")
                .await
                .as_deref(),
            Some("scratchpad")
        );
        db.close().await;
    }

    #[tokio::test]
    async fn forge_immutable_versions_and_activation() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        db.ok("INSERT INTO forge_packages (id, user_id, name, created_at, updated_at) VALUES ('p1', 1, 'forge.weather', 0, 0)").await;
        db.fails("INSERT INTO forge_packages (id, user_id, name, created_at, updated_at) VALUES ('p2', 1, 'weather', 0, 0)").await;
        db.ok("INSERT INTO forge_versions (id, package_id, version, hash, path, risk, requires_approval, created_at) VALUES ('v1', 'p1', '1.0.0', 'h1', '1/forge.weather/1.0.0', 'low', 0, 0)").await;
        db.fails("INSERT INTO forge_versions (id, package_id, version, hash, path, risk, requires_approval, created_at) VALUES ('v2', 'p1', '2.0.0', 'h2', 'x', 'high', 0, 0)").await;

        assert!(db
            .fails("UPDATE forge_packages SET active_version_id = 'v1' WHERE id = 'p1'")
            .await
            .contains("forge.active_not_approved"));
        db.fails("UPDATE forge_versions SET status = 'approved' WHERE id = 'v1'")
            .await;
        db.ok("UPDATE forge_versions SET status = 'approved', approved_at = 1 WHERE id = 'v1'")
            .await;
        db.ok("UPDATE forge_packages SET active_version_id = 'v1' WHERE id = 'p1'")
            .await;
        assert!(db
            .fails("UPDATE forge_versions SET hash = 'other' WHERE id = 'v1'")
            .await
            .contains("forge.version_immutable"));

        db.ok("UPDATE forge_versions SET status = 'retired' WHERE id = 'v1'")
            .await;
        assert_eq!(
            db.opt("SELECT active_version_id FROM forge_packages WHERE id = 'p1'")
                .await,
            None
        );
        db.close().await;
    }

    #[tokio::test]
    async fn permissions_defaults_and_mcp() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        assert_eq!(db.int("SELECT count(*) FROM permissions WHERE scope = '*' AND risk = 'low' AND decision = 'allow'").await, 1);
        assert_eq!(
            db.int("SELECT count(*) FROM permissions WHERE scope = '*' AND decision = 'ask'")
                .await,
            2
        );

        db.ok("INSERT INTO chats (id, user_id, created_at, updated_at) VALUES ('c1', 1, 0, 0)")
            .await;
        db.ok("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('p1', 1, 'tool', 'web_search', 'allow', 0)").await;
        db.fails("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('p2', 1, 'tool', 'web_search', 'deny', 0)").await;
        db.ok("INSERT INTO permissions (id, user_id, scope, target, resource, chat_id, decision, origin, created_at) VALUES ('p3', 1, 'browser', 'debug.console', 'github.com', 'c1', 'allow', 'remembered', 0)").await;
        db.ok("INSERT INTO approvals (id, user_id, chat_id, action, command, status, created_at, expires_at, resolved_at, permission_id) VALUES ('a1', 1, 'c1', 'debug.console', '{}', 'approved', 0, 1, 1, 'p3')").await;
        db.fails("INSERT INTO permissions (id, user_id, scope, target, decision, created_at) VALUES ('p4', 1, 'made_up', 'x', 'allow', 0)").await;

        db.ok("INSERT INTO mcp_servers (id, user_id, name, transport, command, created_at, updated_at) VALUES ('m1', 1, 'github', 'stdio', 'npx', 0, 0)").await;
        db.fails("INSERT INTO mcp_servers (id, user_id, name, transport, created_at, updated_at) VALUES ('m2', 1, 'web', 'http', 0, 0)").await;
        db.fails("INSERT INTO mcp_servers (id, user_id, name, transport, command, created_at, updated_at) VALUES ('m3', 1, 'Bad Name', 'stdio', 'x', 0, 0)").await;
        db.ok("INSERT INTO mcp_tools (server_id, name, seen_at) VALUES ('m1', 'create_issue', 0)")
            .await;

        db.ok("DELETE FROM chats WHERE id = 'c1'").await;
        assert_eq!(
            db.int("SELECT count(*) FROM permissions WHERE id NOT LIKE 'default-%'")
                .await,
            1
        );
        db.ok("DELETE FROM mcp_servers WHERE id = 'm1'").await;
        assert_eq!(db.int("SELECT count(*) FROM mcp_tools").await, 0);
        db.close().await;
    }

    #[tokio::test]
    async fn extensions_endpoints_and_tool_runs() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0)")
            .await;
        assert_eq!(
            db.int("SELECT count(*) FROM user_extensions WHERE user_id = 1 AND enabled = 1")
                .await,
            6
        );
        assert_eq!(
            db.int("SELECT count(*) FROM users WHERE id = 1 AND locale = 'auto'")
                .await,
            1,
            "a new person follows the browser's language"
        );
        assert_eq!(db.int("SELECT json_extract(config, '$.tool_delay_ms') FROM user_extensions WHERE extension_id = 'relay'").await, 0);
        db.fails("UPDATE user_extensions SET config = 'nope' WHERE extension_id = 'bold'")
            .await;

        db.ok("INSERT INTO endpoints (id, user_id, provider, conversation_key, tab_id, status, created_at, updated_at) VALUES ('chatgpt|pane-1', 1, 'chatgpt', '/c/abc', 11, 'idle', 0, 0)").await;
        db.ok("INSERT INTO endpoints (id, user_id, provider, conversation_key, tab_id, status, created_at, updated_at) VALUES ('chatgpt|pane-2', 1, 'chatgpt', '/c/def', 12, 'idle', 0, 0)").await;
        db.fails("UPDATE endpoints SET tool_delay_ms = 999999 WHERE id = 'chatgpt|pane-1'")
            .await;

        let run = "INSERT INTO tool_runs (id, user_id, source, endpoint_id, request_id, tool, input_hash, created_at) VALUES";
        db.ok(&format!(
            "{run} ('t1', 1, 'relay', 'chatgpt|pane-1', 'req-1', 'web_search', 'h', 0)"
        ))
        .await;
        db.ok(&format!(
            "{run} ('t2', 1, 'relay', 'chatgpt|pane-2', 'req-2', 'web_search', 'h', 0)"
        ))
        .await;
        db.fails(&format!(
            "{run} ('t3', 1, 'relay', 'chatgpt|pane-1', 'req-1', 'web_search', 'h', 0)"
        ))
        .await;
        db.ok(
            "UPDATE tool_runs SET status = 'done', pending_result = 'full output' WHERE id = 't1'",
        )
        .await;
        db.fails("UPDATE tool_runs SET delivered_at = 1 WHERE id = 't1'")
            .await;
        db.ok("UPDATE tool_runs SET delivered_at = 1, pending_result = NULL WHERE id = 't1'")
            .await;

        db.ok("DELETE FROM endpoints WHERE id = 'chatgpt|pane-1'")
            .await;
        assert_eq!(
            db.opt("SELECT endpoint_id FROM tool_runs WHERE id = 't1'")
                .await,
            None
        );
        assert_eq!(
            db.opt("SELECT endpoint_id FROM tool_runs WHERE id = 't2'")
                .await
                .as_deref(),
            Some("chatgpt|pane-2")
        );

        assert_eq!(
            db.int("SELECT count(*) FROM quick_prompts WHERE user_id IS NULL")
                .await,
            15
        );
        assert_eq!(
            db.int(
                "SELECT instr(prompt, char(10)) > 0 FROM quick_prompts WHERE id = 'cycle_debug'"
            )
            .await,
            1
        );
        db.close().await;
    }

    #[tokio::test]
    async fn notifications_studio_and_appearance() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;

        db.ok("INSERT INTO approvals (id, user_id, action, command, created_at, expires_at) VALUES ('a1', 1, 'bash', '{}', 0, 9)").await;
        db.ok(r#"INSERT INTO notifications (id, user_id, level, kind, message_key, params, fallback_text, approval_id, created_at, updated_at) VALUES ('n1', 1, 'action', 'approval', 'approval.requested', '{"tool":"bash"}', 'Permission requested: bash', 'a1', 0, 0)"#).await;
        db.ok("INSERT INTO notifications (id, user_id, level, kind, message_key, fallback_text, dedup_key, created_at, updated_at) VALUES ('n2', 1, 'problem', 'mcp', 'mcp.down', 'MCP down', 'mcp:github', 0, 0)").await;
        db.fails("INSERT INTO notifications (id, user_id, level, kind, message_key, fallback_text, dedup_key, created_at, updated_at) VALUES ('n3', 1, 'problem', 'mcp', 'mcp.down', 'MCP down', 'mcp:github', 0, 0)").await;
        db.ok("UPDATE approvals SET status = 'approved', resolved_at = 5 WHERE id = 'a1'")
            .await;
        assert_eq!(
            db.int("SELECT resolved_at FROM notifications WHERE id = 'n1'")
                .await,
            5
        );

        db.ok("INSERT INTO studio_artifacts (id, user_id, kind, slug, created_at, updated_at) VALUES ('s1', 1, 'component', 'turn-pill', 0, 0)").await;
        db.ok("INSERT INTO studio_revisions (artifact_id, revision, js, created_at) VALUES ('s1', 1, 'v1', 1)").await;
        db.fails("INSERT INTO studio_revisions (artifact_id, revision, js, created_at) VALUES ('s1', 1, 'overwrite', 2)").await;
        assert!(db.fails("INSERT INTO studio_revisions (artifact_id, revision, js, created_at) VALUES ('s1', 3, 'skip', 2)").await.contains("studio.revision_conflict"));
        db.ok("INSERT INTO studio_revisions (artifact_id, revision, js, created_at) VALUES ('s1', 2, 'v2', 2)").await;
        assert!(db
            .fails("UPDATE studio_revisions SET js = 'x' WHERE revision = 1")
            .await
            .contains("studio.revision_immutable"));
        assert_eq!(
            db.int("SELECT current_revision FROM studio_artifacts WHERE id = 's1'")
                .await,
            2
        );

        assert_eq!(
            db.int("SELECT count(*) FROM themes WHERE user_id IS NULL")
                .await,
            33
        );
        assert_eq!(db.int("SELECT count(*) FROM user_appearance").await, 2);
        db.ok(r##"INSERT INTO themes (id, user_id, name, category, tokens, created_at) VALUES ('mine', 1, 'Mine', 'custom', '{"accent":"#123456"}', 0)"##).await;
        db.fails(r#"INSERT INTO themes (id, user_id, name, category, tokens, created_at) VALUES ('bad', 1, 'B', 'c', '{"accent":"red"}', 0)"#).await;
        db.ok("UPDATE user_appearance SET theme_id = 'mine' WHERE user_id = 1")
            .await;
        assert!(db
            .fails("UPDATE user_appearance SET theme_id = 'mine' WHERE user_id = 2")
            .await
            .contains("appearance.foreign_theme"));
        db.ok("DELETE FROM themes WHERE id = 'mine'").await;
        assert_eq!(
            db.opt("SELECT theme_id FROM user_appearance WHERE user_id = 1")
                .await
                .as_deref(),
            Some("aurora")
        );
        db.close().await;
    }
}
