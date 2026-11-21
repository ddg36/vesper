// Images of image blocks: the bytes live in `<data>/files/<user>/`, the index
// in `note_files` (0002). Only raster images whose bytes say so (the
// browser's content type is not trusted; SVG can carry scripts), read back
// only by their owner.

use std::path::{Path, PathBuf};

use serde::Serialize;
use sqlx::SqlitePool;

use super::store::NoteError;
use crate::core::now_ms;

pub const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Serialize)]
pub struct NoteFile {
    pub id: String,
    pub mime: &'static str,
    pub bytes: usize,
}

/// The image type from its first bytes: (mime, extension).
fn sniff(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some(("image/png", "png")),
        [0xFF, 0xD8, 0xFF, ..] => Some(("image/jpeg", "jpg")),
        [b'G', b'I', b'F', b'8', ..] => Some(("image/gif", "gif")),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => {
            Some(("image/webp", "webp"))
        }
        _ => None,
    }
}

/// One of the person's images, for a note (it must be theirs) or for no note
/// (their own media, e.g. the avatar they chose).
pub async fn save(
    db: &SqlitePool,
    data_dir: &Path,
    user_id: i64,
    note_id: Option<&str>,
    bytes: &[u8],
) -> Result<NoteFile, NoteError> {
    if bytes.len() > MAX_BYTES {
        return Err(NoteError::BadFile("too big".into()));
    }
    let (mime, ext) = sniff(bytes).ok_or_else(|| NoteError::BadFile("not an image".into()))?;
    if let Some(note_id) = note_id {
        let owned: Option<(i64,)> =
            sqlx::query_as("SELECT 1 FROM notes WHERE id = ? AND user_id = ?")
                .bind(note_id)
                .bind(user_id)
                .fetch_optional(db)
                .await?;
        owned.ok_or(NoteError::NotFound)?;
    }
    let id = uuid::Uuid::new_v4().to_string();
    let relative = PathBuf::from("files")
        .join(user_id.to_string())
        .join(format!("{id}.{ext}"));
    let full = data_dir.join(&relative);
    let io = |e: std::io::Error| NoteError::BadFile(format!("storage: {e}"));
    tokio::fs::create_dir_all(full.parent().expect("has a parent"))
        .await
        .map_err(io)?;
    tokio::fs::write(&full, bytes).await.map_err(io)?;
    let saved = sqlx::query("INSERT INTO note_files (id, user_id, note_id, path, mime, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(user_id)
        .bind(note_id)
        .bind(relative.to_string_lossy())
        .bind(mime)
        .bind(bytes.len() as i64)
        .bind(now_ms())
        .execute(db)
        .await;
    if let Err(err) = saved {
        let _ = tokio::fs::remove_file(&full).await;
        return Err(err.into());
    }
    Ok(NoteFile {
        id,
        mime,
        bytes: bytes.len(),
    })
}

/// (mime, bytes) of one of the user's files. Another user's reads as not found.
// ponytail: files outlive their blocks (undo can bring a block back); prune
// files no block points at with the other pruning jobs (handoff §11).
pub async fn read(
    db: &SqlitePool,
    data_dir: &Path,
    user_id: i64,
    file_id: &str,
) -> Result<(String, Vec<u8>), NoteError> {
    let row: Option<(String, String)> =
        sqlx::query_as("SELECT mime, path FROM note_files WHERE id = ? AND user_id = ?")
            .bind(file_id)
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    let (mime, path) = row.ok_or(NoteError::NotFound)?;
    let bytes = tokio::fs::read(data_dir.join(path))
        .await
        .map_err(|_| NoteError::NotFound)?;
    Ok((mime, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::TestDb;

    #[tokio::test]
    async fn only_real_images_and_only_for_their_owner() {
        let db = TestDb::new().await;
        db.ok("INSERT INTO users (id, name, created_at) VALUES (1, 'a', 0), (2, 'b', 0)")
            .await;
        db.ok("INSERT INTO notes (id, user_id, position, created_at, updated_at) VALUES ('n', 1, 1, 0, 0)").await;
        let dir = std::env::temp_dir().join(format!("vesper-files-{}", uuid::Uuid::new_v4()));
        let png = b"\x89PNG\r\n\x1a\nrest";

        let file = save(&db.pool, &dir, 1, Some("n"), png).await.unwrap();
        assert_eq!(file.mime, "image/png");
        assert_eq!(
            read(&db.pool, &dir, 1, &file.id).await.unwrap(),
            ("image/png".into(), png.to_vec())
        );
        assert!(
            matches!(
                read(&db.pool, &dir, 2, &file.id).await,
                Err(NoteError::NotFound)
            ),
            "another user's file"
        );
        assert!(
            matches!(
                save(&db.pool, &dir, 2, Some("n"), png).await,
                Err(NoteError::NotFound)
            ),
            "another user's note"
        );
        assert!(
            matches!(
                save(&db.pool, &dir, 1, Some("n"), b"<svg onload=alert(1)>").await,
                Err(NoteError::BadFile(_))
            ),
            "svg refused"
        );
        assert!(
            save(&db.pool, &dir, 2, None, png).await.is_ok(),
            "the person's own media, for no note"
        );
        assert!(matches!(
            save(&db.pool, &dir, 1, Some("n"), &vec![0xFF; MAX_BYTES + 1]).await,
            Err(NoteError::BadFile(_))
        ));
        let _ = std::fs::remove_dir_all(dir);
        db.close().await;
    }
}
