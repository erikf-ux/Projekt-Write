//! Text in media (Phase 18, ADR 0038): the text of Office files is read in
//! the background, the text of PDFs comes from the interface; both reach
//! the search, survive edits of the description and a rebuild of the
//! index, and keep their pages.

mod common;

use std::collections::BTreeMap;
use std::io::{Cursor, Write};
use std::path::Path;

use project_write_lib::clock::Generators;
use project_write_lib::services::library::{Library, OpenOptions};
use project_write_lib::services::media::text::{OFFICE_READER, PDF_READER};
use project_write_lib::services::media::{Decision, MediaError, SubnetPlacement};
use project_write_lib::services::search::{SearchHit, SearchOptions};
use project_write_lib::services::structure::ElementKind;
use uuid::Uuid;

const DOCX_MAIN: &str =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#3a7"/></svg>"##;

/// A Word file with one paragraph per entry.
fn docx(paragraphs: &[&str]) -> Vec<u8> {
    let body: String = paragraphs
        .iter()
        .map(|text| format!("<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"))
        .collect();
    let mut buffer = Cursor::new(Vec::new());
    {
        let mut writer = zip::ZipWriter::new(&mut buffer);
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("[Content_Types].xml", options).unwrap();
        writer
            .write_all(
                format!(
                    r#"<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="{DOCX_MAIN}"/></Types>"#
                )
                .as_bytes(),
            )
            .unwrap();
        writer.start_file("word/document.xml", options).unwrap();
        writer
            .write_all(
                format!(
                    r#"<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>"#
                )
                .as_bytes(),
            )
            .unwrap();
        writer.finish().unwrap();
    }
    buffer.into_inner()
}

/// A valid PDF with one page per entry; the interface reads its text in
/// the real app, here the test hands it over.
fn pdf(pages: usize) -> Vec<u8> {
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
        format!(
            "<< /Type /Pages /Kids [{}] /Count {pages} >>",
            (0..pages)
                .map(|page| format!("{} 0 R", page + 3))
                .collect::<Vec<_>>()
                .join(" ")
        ),
    ];
    for _ in 0..pages {
        objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>".to_owned());
    }
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (index, object) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend(format!("{} 0 obj\n{object}\nendobj\n", index + 1).bytes());
    }
    let xref = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).bytes());
    for offset in offsets {
        out.extend(format!("{offset:010} 00000 n \n").bytes());
    }
    out.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .bytes(),
    );
    out
}

async fn create(path: &Path) -> Library {
    Library::create(path, Generators::system()).await.unwrap().0
}

async fn import(library: &Library, name: &str, data: &[u8]) -> Uuid {
    let media = library.media();
    let preview = media.prepare_bytes(name, data).await.unwrap();
    let outcome = media
        .commit_import(
            Uuid::try_parse(&preview.batch_id).unwrap(),
            &BTreeMap::new(),
            Decision::Import,
            &SubnetPlacement::default(),
        )
        .await
        .unwrap();
    Uuid::try_parse(&outcome.items[0].id).unwrap()
}

async fn search(library: &Library, query: &str) -> Vec<SearchHit> {
    library
        .search()
        .search(
            query,
            &SearchOptions {
                limit: 50,
                ..SearchOptions::default()
            },
        )
        .await
        .unwrap()
}

fn found(hits: &[SearchHit], id: Uuid) -> bool {
    hits.iter().any(|hit| hit.id == id.to_string())
}

async fn text_state(library: &Library, id: Uuid) -> Option<(String, i64)> {
    sqlx::query_as("SELECT state, reader FROM media_texts WHERE media_id = ?1")
        .bind(id.hyphenated().to_string())
        .fetch_optional(library.database().reader())
        .await
        .unwrap()
}

#[tokio::test]
async fn the_text_of_a_word_file_is_found_and_stays_after_edits_and_a_rebuild() {
    let dir = common::temp_dir("pw-media-text-");
    let path = dir.path().join("lib");
    let library = create(&path).await;
    let id = import(
        &library,
        "Gutachten.docx",
        &docx(&[
            "Die Brückenpfeiler sind sicher.",
            "Zweiter Absatz &amp; mehr",
        ]),
    )
    .await;
    // The background reader may be quicker; reading again changes nothing.
    library.media().read_office_texts().await.unwrap();
    assert_eq!(
        text_state(&library, id).await,
        Some(("text".to_owned(), OFFICE_READER))
    );

    let hits = search(&library, "Brückenpfeiler").await;
    assert!(found(&hits, id));
    let hit = hits.iter().find(|hit| hit.id == id.to_string()).unwrap();
    assert!(
        hit.snippet
            .iter()
            .any(|part| part.hit && part.text == "Brückenpfeiler")
    );
    // Parts of words and spellings without umlauts as with documents.
    assert!(found(&search(&library, "pfeiler").await, id));
    assert!(found(&search(&library, "Bruckenpfeiler").await, id));
    assert!(found(&search(&library, "Absatz & mehr").await, id));

    let pages = library.media().text_pages(id).await.unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].page, 1);
    assert!(pages[0].text.contains("sicher.\nZweiter"));

    // A new description keeps the text in the index.
    library
        .media()
        .update_details(id, None, Some("Statik"))
        .await
        .unwrap();
    assert!(found(&search(&library, "Statik").await, id));
    assert!(found(&search(&library, "Brückenpfeiler").await, id));

    // So does a rebuild of the whole index, and opening the library again.
    library.search().rebuild().await.unwrap();
    assert!(found(&search(&library, "Brückenpfeiler").await, id));
    library.close().await;
    let library = Library::open(&path, OpenOptions::default(), Generators::system())
        .await
        .unwrap()
        .0;
    assert!(found(&search(&library, "Brückenpfeiler").await, id));
    // Nothing left to read.
    assert_eq!(library.media().read_office_texts().await.unwrap(), 0);
    library.close().await;
}

#[tokio::test]
async fn the_text_of_a_pdf_comes_from_the_interface_page_by_page() {
    let dir = common::temp_dir("pw-media-text-");
    let library = create(&dir.path().join("lib")).await;
    let id = import(&library, "Studie.pdf", &pdf(3)).await;
    let image = import(&library, "Bild.svg", SVG.as_bytes()).await;

    let pending = library.media().pending_pdf_texts(10).await.unwrap();
    assert_eq!(pending.ids, vec![id.hyphenated().to_string()]);
    assert_eq!(pending.total, 1);

    library
        .media()
        .store_pdf_text(
            id,
            Some(vec![
                "Einleitung".to_owned(),
                "  \u{0}  ".to_owned(),
                "Die Zugspitze im Winter".to_owned(),
            ]),
        )
        .await
        .unwrap();
    assert_eq!(
        text_state(&library, id).await,
        Some(("text".to_owned(), OFFICE_READER))
    );
    assert!(found(&search(&library, "Zugspitze").await, id));
    let pages = library.media().text_pages(id).await.unwrap();
    let numbers: Vec<u32> = pages.iter().map(|page| page.page).collect();
    // The blank page is left out, the numbers stay those of the PDF.
    assert_eq!(numbers, vec![1, 3]);
    assert_eq!(pages[1].text, "Die Zugspitze im Winter");
    assert_eq!(
        library.media().pending_pdf_texts(10).await.unwrap().total,
        0
    );

    // Read again: the old text goes from the index.
    library
        .media()
        .store_pdf_text(id, Some(vec!["Matterhorn".to_owned()]))
        .await
        .unwrap();
    assert!(!found(&search(&library, "Zugspitze").await, id));
    assert!(found(&search(&library, "Matterhorn").await, id));

    // A PDF that PDF.js cannot read is not asked for again.
    library.media().store_pdf_text(id, None).await.unwrap();
    assert_eq!(
        text_state(&library, id).await,
        Some(("failed".to_owned(), PDF_READER))
    );
    assert!(library.media().text_pages(id).await.unwrap().is_empty());
    assert!(!found(&search(&library, "Matterhorn").await, id));
    assert_eq!(
        library.media().pending_pdf_texts(10).await.unwrap().total,
        0
    );

    // Only PDFs take text from the interface.
    assert!(matches!(
        library
            .media()
            .store_pdf_text(image, Some(vec!["Fremd".to_owned()]))
            .await,
        Err(MediaError::InvalidValue(_))
    ));
    assert!(matches!(
        library
            .media()
            .store_pdf_text(Uuid::new_v4(), Some(Vec::new()))
            .await,
        Err(MediaError::NotFound)
    ));
    library.close().await;
}

#[tokio::test]
async fn deleting_a_medium_for_good_removes_its_text() {
    let dir = common::temp_dir("pw-media-text-");
    let library = create(&dir.path().join("lib")).await;
    let id = import(&library, "Notiz.docx", &docx(&["Vergänglich"])).await;
    library.media().read_office_texts().await.unwrap();
    let pages = || async {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM media_text_pages")
            .fetch_one(library.database().reader())
            .await
            .unwrap()
    };
    assert_eq!(pages().await, 1);
    library
        .structure()
        .set_element_deleted(ElementKind::Media, id, true)
        .await
        .unwrap();
    // In the trash the text stays (the medium can come back).
    assert_eq!(pages().await, 1);
    library.media().purge(id).await.unwrap();
    assert_eq!(pages().await, 0);
    assert_eq!(text_state(&library, id).await, None);
    library.close().await;
}

// --- Measurement with the reference library (run by hand) --------------------------------

#[path = "../examples/reference_library/generate.rs"]
#[allow(dead_code)]
mod generate;

/// The text of each page of a PDF of the reference generator: its content
/// streams are not compressed, every line is `(…) Tj`.
fn generated_pdf_pages(bytes: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(bytes);
    let mut pages = Vec::new();
    for stream in text.split(">>\nstream\n").skip(1) {
        let Some((content, _)) = stream.split_once("\nendstream") else {
            continue;
        };
        if !content.contains(" Tj") {
            continue;
        }
        let mut lines = Vec::new();
        for piece in content.split("Td (").skip(1) {
            let mut line = String::new();
            let mut chars = piece.chars();
            while let Some(c) = chars.next() {
                match c {
                    '\\' => line.extend(chars.next()),
                    ')' => break,
                    c => line.push(c),
                }
            }
            lines.push(line);
        }
        pages.push(lines.join("\n"));
    }
    pages
}

async fn database_bytes(pool: &sqlx::SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()")
        .fetch_one(pool)
        .await
        .unwrap()
}

fn copy_folder(from: &Path, to: &Path) {
    fs_err(std::fs::create_dir_all(to));
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_folder(&entry.path(), &target);
        } else {
            fs_err(std::fs::copy(entry.path(), &target).map(|_| ()));
        }
    }
}

fn fs_err<T>(result: std::io::Result<T>) -> T {
    result.unwrap()
}

/// Phase 18, package D: how long the Office files of the reference library
/// take, and how much the text adds to the database. Run with
/// `cargo test --release --test media_text -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "measurement with the full reference library (several minutes)"]
async fn measure_the_text_of_the_reference_library() {
    let dir = common::temp_dir("pw-media-text-reference-");
    let path = dir.path().join("reference");
    let started = std::time::Instant::now();
    let summary = generate::generate(&path, 1, generate::FULL_DOCUMENTS, |_| {})
        .await
        .unwrap();
    println!(
        "generated {} documents, {} PDFs, {} attachments in {:.1} s",
        summary.documents,
        summary.pdfs,
        summary.attachments,
        started.elapsed().as_secs_f64()
    );

    // Without any text of media: the size the index had before Phase 18.
    let bare = dir.path().join("bare");
    copy_folder(&path, &bare);
    {
        let database = project_write_lib::database::Database::open_existing(
            &bare.join("database").join("projectwrite.db"),
            project_write_lib::database::JournalMode::Rollback,
        )
        .await
        .unwrap();
        let mut connection = database.writer().acquire().await.unwrap();
        for statement in [
            "DELETE FROM media_texts",
            "UPDATE search_words SET body = (SELECT f.body FROM search_media_fields AS f \
             JOIN search_entries AS e ON e.media_id = f.id WHERE e.rowid = search_words.rowid) \
             WHERE rowid IN (SELECT rowid FROM search_entries WHERE media_id IS NOT NULL)",
            "UPDATE search_parts SET body = (SELECT f.body FROM search_media_fields AS f \
             JOIN search_entries AS e ON e.media_id = f.id WHERE e.rowid = search_parts.rowid) \
             WHERE rowid IN (SELECT rowid FROM search_entries WHERE media_id IS NOT NULL)",
            "VACUUM",
        ] {
            sqlx::query(statement)
                .execute(&mut *connection)
                .await
                .unwrap();
        }
        drop(connection);
        println!(
            "database without text of media: {:.1} MB",
            database_bytes(database.reader()).await as f64 / 1e6
        );
        database.close().await;
    }

    // Office files: from opening until every attachment has its text.
    let started = std::time::Instant::now();
    let library = Library::open(&bare, OpenOptions::default(), Generators::system())
        .await
        .unwrap()
        .0;
    let opened = started.elapsed();
    let attachments = summary.attachments as i64;
    loop {
        let read: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM media_texts AS t JOIN media AS m ON m.id = t.media_id \
             WHERE m.kind = 'attachment'",
        )
        .fetch_one(library.database().reader())
        .await
        .unwrap();
        if read >= attachments {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    println!(
        "{attachments} Office files read {:.2} s after opening (opening {:.2} s)",
        started.elapsed().as_secs_f64(),
        opened.as_secs_f64()
    );

    // PDFs: the text the interface would hand over, stored the same way.
    let pdfs: Vec<(String,)> =
        sqlx::query_as("SELECT id FROM media WHERE kind = 'pdf' ORDER BY id")
            .fetch_all(library.database().reader())
            .await
            .unwrap();
    let started = std::time::Instant::now();
    let mut pages = 0;
    for (id,) in &pdfs {
        let file = bare.join("media").join("pdf").join(format!("{id}.pdf"));
        let text = generated_pdf_pages(&std::fs::read(file).unwrap());
        pages += text.len();
        library
            .media()
            .store_pdf_text(Uuid::try_parse(id).unwrap(), Some(text))
            .await
            .unwrap();
    }
    println!(
        "{} PDFs with {pages} pages stored in {:.2} s (Rust side only)",
        pdfs.len(),
        started.elapsed().as_secs_f64()
    );
    let (characters, rows): (i64, i64) =
        sqlx::query_as("SELECT sum(length(text)), count(*) FROM media_text_pages")
            .fetch_one(library.database().reader())
            .await
            .unwrap();
    sqlx::query("VACUUM")
        .execute(library.database().writer())
        .await
        .unwrap();
    println!(
        "database with text of media: {:.1} MB ({characters} characters on {rows} pages)",
        database_bytes(library.database().reader()).await as f64 / 1e6
    );
    let started = std::time::Instant::now();
    let hits = search(&library, "Kapitel").await;
    println!(
        "search for Kapitel: {} hits in {:.1} ms",
        hits.len(),
        started.elapsed().as_secs_f64() * 1e3
    );
    library.close().await;
}
