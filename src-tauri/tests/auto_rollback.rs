//! What a transaction that SQLite ends by itself does to the open library.
//!
//! SQLite rolls a transaction back without being asked when a write fails for
//! good: disk full, I/O error, `RAISE(ROLLBACK)`. SQLx 0.9.0 did not notice
//! (fixed in 0.9.1, #4473): from then on every transaction was a savepoint,
//! and the first one that was rolled back left the outer one open. Nothing
//! that followed was ever committed, though the app reported it as saved.

use project_write_lib::clock::Generators;
use project_write_lib::services::documents::DocumentFormat;
use project_write_lib::services::library::{Library, OpenOptions};
use uuid::Uuid;

fn id(text: Option<&str>) -> Uuid {
    Uuid::parse_str(text.expect("an id")).unwrap()
}

#[tokio::test]
async fn work_after_a_rollback_by_sqlite_itself_is_saved() {
    let dir = tempfile::Builder::new()
        .prefix("pw-auto-rollback-")
        .tempdir_in(env!("CARGO_TARGET_TMPDIR"))
        .unwrap();
    let path = dir.path().join("lib");
    let (library, _) = Library::create(&path, Generators::system()).await.unwrap();
    let docs = library.documents();
    let structure = library.structure();
    let first = docs
        .create("Vorher", DocumentFormat::Md, b"eins")
        .await
        .unwrap();
    let parent = structure
        .create_subnet("Roman", None, None, "")
        .await
        .unwrap();
    let parent = id(parent.subject_id.as_deref());
    let child = structure
        .create_subnet("Kapitel", Some(parent), None, "")
        .await
        .unwrap();
    let child = id(child.subject_id.as_deref());

    // Like a full disk, on every system.
    sqlx::query(
        "CREATE TEMP TRIGGER disk_full BEFORE INSERT ON main.subnets WHEN NEW.name = 'Voll' \
         BEGIN SELECT RAISE(ROLLBACK, 'database or disk is full'); END",
    )
    .execute(library.database().writer())
    .await
    .unwrap();
    structure
        .create_subnet("Voll", None, None, "")
        .await
        .unwrap_err();

    docs.create("Direkt danach", DocumentFormat::Md, b"zwei")
        .await
        .unwrap();
    // An everyday refusal rolls back: a subnet cannot move below its own child.
    structure
        .move_subnet(parent, Some(child))
        .await
        .unwrap_err();
    docs.create("Nach der Ablehnung", DocumentFormat::Md, b"drei")
        .await
        .unwrap();
    structure
        .create_subnet("Neues Subnetz", None, None, "")
        .await
        .unwrap();
    let renamed = docs.rename(first.id, "Umbenannt").await.unwrap();
    assert_eq!(renamed.title, "Umbenannt");
    library.close().await;

    let (library, report) = Library::open(&path, OpenOptions::default(), Generators::system())
        .await
        .unwrap();
    let mut titles: Vec<String> = library
        .documents()
        .list()
        .await
        .unwrap()
        .into_iter()
        .map(|meta| meta.title)
        .collect();
    titles.sort();
    assert_eq!(titles, ["Direkt danach", "Nach der Ablehnung", "Umbenannt"]);
    let subnets: Vec<String> = sqlx::query_scalar("SELECT name FROM subnets ORDER BY name")
        .fetch_all(library.database().writer())
        .await
        .unwrap();
    assert_eq!(subnets, ["Kapitel", "Neues Subnetz", "Roman"]);
    assert!(report.documents.orphaned_files.is_empty());
    library.close().await;
}
