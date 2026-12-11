//! SQL for the text of media (migration 0012, ADR 0038). Only the media
//! text service (`services::media::text`) calls these functions.

use sqlx::{Row, SqliteConnection, SqlitePool};

/// Outcome of reading a medium.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextState {
    Text,
    Empty,
    Failed,
}

impl TextState {
    pub fn as_str(self) -> &'static str {
        match self {
            TextState::Text => "text",
            TextState::Empty => "empty",
            TextState::Failed => "failed",
        }
    }
}

/// A medium whose text is missing or comes from an older reader.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingMedium {
    pub id: String,
    pub mime_type: String,
    pub extension: String,
}

/// Media of `kind` without text of reader `reader` or newer, oldest import
/// first; trashed media included (the search can show the trash).
pub async fn pending(
    pool: &SqlitePool,
    kind: &str,
    reader: i64,
    limit: i64,
) -> Result<Vec<PendingMedium>, sqlx::Error> {
    sqlx::query(
        "SELECT x.id, x.mime_type, x.extension FROM media AS x \
         LEFT JOIN media_texts AS t ON t.media_id = x.id \
         WHERE x.kind = ?1 AND (t.media_id IS NULL OR t.reader < ?2) \
         ORDER BY x.created_at, x.id LIMIT ?3",
    )
    .bind(kind)
    .bind(reader)
    .bind(limit)
    .fetch_all(pool)
    .await?
    .iter()
    .map(|row| {
        Ok(PendingMedium {
            id: row.try_get("id")?,
            mime_type: row.try_get("mime_type")?,
            extension: row.try_get("extension")?,
        })
    })
    .collect()
}

/// How many media of `kind` still wait for reader `reader`.
pub async fn count_pending(pool: &SqlitePool, kind: &str, reader: i64) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT count(*) FROM media AS x \
         LEFT JOIN media_texts AS t ON t.media_id = x.id \
         WHERE x.kind = ?1 AND (t.media_id IS NULL OR t.reader < ?2)",
    )
    .bind(kind)
    .bind(reader)
    .fetch_one(pool)
    .await
}

/// Stores the outcome of reading a medium and its pages (`(page, text)`,
/// pages with text only) and puts the text into the search index. Runs in
/// the caller's transaction.
pub async fn store(
    connection: &mut SqliteConnection,
    media_id: &str,
    state: TextState,
    reader: i64,
    truncated: bool,
    pages: &[(i64, String)],
    read_at: &str,
) -> Result<(), sqlx::Error> {
    // The pages go with their row (ON DELETE CASCADE).
    sqlx::query("DELETE FROM media_texts WHERE media_id = ?1")
        .bind(media_id)
        .execute(&mut *connection)
        .await?;
    sqlx::query(
        "INSERT INTO media_texts (media_id, state, reader, truncated, read_at) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )
    .bind(media_id)
    .bind(state.as_str())
    .bind(reader)
    .bind(i64::from(truncated))
    .bind(read_at)
    .execute(&mut *connection)
    .await?;
    for (page, text) in pages {
        sqlx::query("INSERT INTO media_text_pages (media_id, page, text) VALUES (?1, ?2, ?3)")
            .bind(media_id)
            .bind(page)
            .bind(text)
            .execute(&mut *connection)
            .await?;
    }
    for sql in [
        "UPDATE search_words SET body = (SELECT body FROM search_media_fields WHERE id = ?1) \
         WHERE rowid = (SELECT id FROM search_entries WHERE media_id = ?1)",
        "UPDATE search_parts SET body = (SELECT body FROM search_media_fields WHERE id = ?1) \
         WHERE rowid = (SELECT id FROM search_entries WHERE media_id = ?1)",
    ] {
        sqlx::query(sql)
            .bind(media_id)
            .execute(&mut *connection)
            .await?;
    }
    Ok(())
}

/// The pages of a medium with text, in order.
pub async fn pages(pool: &SqlitePool, media_id: &str) -> Result<Vec<(i64, String)>, sqlx::Error> {
    sqlx::query("SELECT page, text FROM media_text_pages WHERE media_id = ?1 ORDER BY page")
        .bind(media_id)
        .fetch_all(pool)
        .await?
        .iter()
        .map(|row| Ok((row.try_get("page")?, row.try_get("text")?)))
        .collect()
}
