//! Acceptance test of Phase 2 (section 25): "Die Referenzbibliothek entsteht
//! reproduzierbar." A small library (the full size runs in CI through
//! `node scripts/reference-library.mjs --check`). Phases 7 and 8 add the
//! structure and the media, Phase 19 rich text, internal links and
//! confirmed connections (ADR 0039).

mod common;

#[path = "../examples/reference_library/generate.rs"]
#[allow(dead_code)]
mod generate;

use project_write_lib::clock::Generators;
use project_write_lib::database::diagnostics;
use project_write_lib::services::library::{Library, OpenOptions};

const DOCUMENTS: usize = 150;

#[tokio::test]
async fn the_same_seed_builds_the_same_library() {
    let dir = common::temp_dir("pw-reference-");
    let first = dir.path().join("a");
    let second = dir.path().join("b");
    let other_seed = dir.path().join("c");

    let summary = generate::generate(&first, 7, DOCUMENTS, |_| {})
        .await
        .unwrap();
    generate::generate(&second, 7, DOCUMENTS, |_| {})
        .await
        .unwrap();
    generate::generate(&other_seed, 8, DOCUMENTS, |_| {})
        .await
        .unwrap();

    // The generator stops the background reader of Office files: its clock
    // would hand out times in an order that depends on the reader (Phase 18).
    let texts: i64 = {
        let database = project_write_lib::database::Database::open_existing(
            &first.join("database").join("projectwrite.db"),
            project_write_lib::database::JournalMode::Rollback,
        )
        .await
        .unwrap();
        let count = sqlx::query_scalar("SELECT count(*) FROM media_texts")
            .fetch_one(database.reader())
            .await
            .unwrap();
        database.close().await;
        count
    };
    assert_eq!(texts, 0);

    let a = generate::fingerprint(&first).await.unwrap();
    assert_eq!(a, generate::fingerprint(&second).await.unwrap());
    assert_ne!(a, generate::fingerprint(&other_seed).await.unwrap());
    assert_eq!(summary.documents, DOCUMENTS);
    assert_eq!(summary.markdown + summary.text + summary.pwrite, DOCUMENTS);
    // Phase 19: a fifth rich text, links and connections (ADR 0039).
    assert!(summary.pwrite > DOCUMENTS / 10 && summary.pwrite < DOCUMENTS * 3 / 10);
    assert!(summary.document_links > 0);
    assert_eq!(generate::connection_size(generate::FULL_DOCUMENTS), 30_000);
    assert_eq!(summary.connections, generate::connection_size(DOCUMENTS));
    assert!(summary.connection_notes > 0 && summary.connection_notes < summary.connections / 4);
    // F-65: about half of the documents edited later, with versions.
    assert!(summary.edits > DOCUMENTS / 3);
    assert!(summary.documents_with_versions > DOCUMENTS / 3);
    assert!(summary.versions >= summary.documents_with_versions);
    assert!(summary.named_versions > 0);
    // F-66: the edits grew the search index; merging at the end gave the
    // space back (ADR 0040).
    assert!(summary.index_bytes > 0 && summary.index_bytes < summary.index_bytes_edited);
    // Phase 7: subnets and tags in proportion, most documents assigned.
    let (subnets, tags) = generate::structure_size(DOCUMENTS);
    assert_eq!((summary.subnets, summary.tags), (subnets, tags));
    assert!(summary.unassigned > 0 && summary.unassigned < DOCUMENTS / 3);
    assert!(summary.memberships >= DOCUMENTS - summary.unassigned);
    assert_eq!(
        generate::structure_size(generate::FULL_DOCUMENTS),
        (500, 1_000)
    );
    // Phase 8: media of all three kinds, imported, used and placed.
    assert_eq!(generate::media_size(generate::FULL_DOCUMENTS), 5_000);
    assert_eq!(summary.media, generate::media_size(DOCUMENTS));
    assert_eq!(
        summary.images + summary.pdfs + summary.attachments,
        summary.media
    );
    assert!(summary.images > 0 && summary.pdfs > 0 && summary.attachments > 0);
    assert!(summary.media_uses > 0);
    assert!(summary.media_memberships >= summary.media - summary.media_unassigned);

    // It is an ordinary, intact library.
    let (library, report) = Library::open(&first, OpenOptions::default(), Generators::system())
        .await
        .unwrap();
    assert!(report.documents.orphaned_files.is_empty());
    assert!(report.documents.missing_files.is_empty());
    assert!(
        diagnostics::integrity_check(library.database().reader())
            .await
            .unwrap()
    );
    let scan = project_write_lib::services::media::scan_media(library.root(), library.database())
        .await
        .unwrap();
    assert!(scan.orphaned_files.is_empty(), "{:?}", scan.orphaned_files);
    assert!(scan.missing_files.is_empty(), "{:?}", scan.missing_files);
    let media = library.media().list().await.unwrap();
    assert_eq!(media.len(), summary.media);
    assert!(
        media
            .iter()
            .filter(|medium| medium.kind == project_write_lib::services::media::MediaKind::Pdf)
            .all(|pdf| pdf
                .page_count
                .is_some_and(|pages| (1..=40).contains(&pages)))
    );
    // Pictures in all five formats (ADR 0019, decision 16).
    let formats: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT extension FROM media WHERE kind = 'image' ORDER BY extension",
    )
    .fetch_all(library.database().reader())
    .await
    .unwrap();
    assert_eq!(formats, ["gif", "jpg", "png", "svg", "webp"]);
    let uses: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_media")
        .fetch_one(library.database().reader())
        .await
        .unwrap();
    assert_eq!(uses, summary.media_uses as i64);
    let links: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM document_links")
        .fetch_one(library.database().reader())
        .await
        .unwrap();
    assert_eq!(links, summary.document_links as i64);
    let connections = library.mesh().connections().await.unwrap();
    assert_eq!(connections.len(), summary.connections);
    assert_eq!(
        connections.iter().filter(|c| c.note.is_some()).count(),
        summary.connection_notes
    );
    let documents = library.documents();
    assert_eq!(documents.count().await.unwrap(), DOCUMENTS as u64);
    // Rich text is an ordinary `.pwrite` file of the current version, with
    // the media it shows in its envelope.
    let mut with_media = 0;
    for meta in documents.list().await.unwrap() {
        if meta.format != project_write_lib::services::documents::DocumentFormat::Pwrite {
            continue;
        }
        let (_, content) = documents.read(meta.id).await.unwrap();
        let project_write_lib::services::pwrite::Parsed::Current(file) =
            project_write_lib::services::pwrite::parse(&content).unwrap()
        else {
            panic!("{} is not of the current version", meta.title);
        };
        assert_eq!(file.title, meta.title);
        project_write_lib::services::pwrite::check_content(&file.content).unwrap();
        with_media += usize::from(!file.media.is_empty());
    }
    assert!(with_media > 0);
    let structure = library.structure();
    let rows = structure.subnets().await.unwrap();
    assert_eq!(rows.len(), subnets);
    // At most four levels, no cycles.
    for row in &rows {
        let mut depth = 1;
        let mut parent = row.parent_id.clone();
        while let Some(id) = parent {
            depth += 1;
            parent = rows.iter().find(|r| r.id == id).unwrap().parent_id.clone();
        }
        assert!(depth <= 4, "{} is on level {depth}", row.name);
    }

    // One document has the 50,000 words of the performance targets.
    let longest = documents
        .list()
        .await
        .unwrap()
        .into_iter()
        .max_by_key(|meta| meta.size_bytes)
        .unwrap();
    let (_, content) = documents.read(longest.id).await.unwrap();
    let words = String::from_utf8(content)
        .unwrap()
        .split_whitespace()
        .count();
    assert!(words >= generate::LONG_DOCUMENT_WORDS, "{words} words");
    library.close().await;
}

#[test]
fn ids_and_times_come_from_the_seed() {
    let a = generate::generators(1);
    let b = generate::generators(1);
    let c = generate::generators(2);
    let ids_a: Vec<_> = (0..5).map(|_| a.new_id()).collect();
    let ids_b: Vec<_> = (0..5).map(|_| b.new_id()).collect();
    assert_eq!(ids_a, ids_b);
    assert_ne!(ids_a[0], c.new_id());
    assert!(ids_a.iter().all(|id| id.get_version_num() == 4));
    let times: Vec<_> = (0..5).map(|_| a.now()).collect();
    assert!(times.windows(2).all(|w| w[0] < w[1]));
    assert_eq!(times, (0..5).map(|_| b.now()).collect::<Vec<_>>());
}

/// Rich text of the generator for the fixture: 60 documents against made-up
/// media and documents.
fn rich_text_sample() -> Vec<serde_json::Value> {
    use generate::rich_text::{Refers, Sources, Target, content};
    let mut ids = generate::Rng::new(19);
    let mut id = || {
        let mut bytes = [0u8; 16];
        bytes[..8].copy_from_slice(&ids.next().to_le_bytes());
        bytes[8..].copy_from_slice(&ids.next().to_le_bytes());
        uuid::Builder::from_random_bytes(bytes).into_uuid()
    };
    let targets = |n: usize, word: &str, pages: usize, id: &mut dyn FnMut() -> uuid::Uuid| {
        (0..n)
            .map(|i| Target {
                id: id(),
                title: format!("{word} {}", i + 1),
                pages: if pages == 0 { 0 } else { 1 + i % pages },
            })
            .collect::<Vec<_>>()
    };
    let images = targets(20, "Foto", 0, &mut id);
    let pdfs = targets(10, "Studie", 5, &mut id);
    let documents = targets(15, "Notizen", 0, &mut id);
    let mut rng = generate::Rng::new(2026);
    let mut references = generate::Rng::new(2026 ^ 0x3EF5);
    (0..60)
        .map(|i| {
            let words = rng.range(40, 200);
            content(
                &mut rng,
                &mut references,
                &format!("Entwurf {}", i + 1),
                words,
                &Sources {
                    images: &images,
                    pdfs: &pdfs,
                    documents: &documents,
                },
                &mut Refers::default(),
            )
        })
        .collect()
}

fn types_in(
    value: &serde_json::Value,
    nodes: &mut std::collections::BTreeSet<String>,
    marks: &mut std::collections::BTreeSet<String>,
) {
    if let Some(kind) = value.get("type").and_then(serde_json::Value::as_str) {
        nodes.insert(kind.to_owned());
    }
    for mark in value
        .get("marks")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(kind) = mark.get("type").and_then(serde_json::Value::as_str) {
            marks.insert(kind.to_owned());
        }
    }
    for child in value
        .get("content")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
    {
        types_in(child, nodes, marks);
    }
}

/// The rich text of the generator, pinned in `tests/fixtures/reference-pwrite.json`;
/// `src/modules/editor/referencePwrite.test.ts` checks it against the
/// editor's schema (ADR 0039, decision 5). `PW_UPDATE_FIXTURES=1` writes it.
#[test]
fn rich_text_matches_its_fixture_and_uses_the_whole_format() {
    let sample = rich_text_sample();
    let mut nodes = std::collections::BTreeSet::new();
    let mut marks = std::collections::BTreeSet::new();
    for content in &sample {
        project_write_lib::services::pwrite::check_content(content).unwrap();
        types_in(content, &mut nodes, &mut marks);
    }
    let expected_nodes = [
        "blockquote",
        "bulletList",
        "codeBlock",
        "doc",
        "hardBreak",
        "heading",
        "horizontalRule",
        "image",
        "listItem",
        "orderedList",
        "paragraph",
        "pdfReference",
        "table",
        "tableCell",
        "tableHeader",
        "tableRow",
        "taskItem",
        "taskList",
        "text",
    ];
    assert_eq!(
        nodes.iter().map(String::as_str).collect::<Vec<_>>(),
        expected_nodes
    );
    let expected_marks = [
        "bold",
        "code",
        "italic",
        "lang",
        "link",
        "strike",
        "underline",
    ];
    assert_eq!(
        marks.iter().map(String::as_str).collect::<Vec<_>>(),
        expected_marks
    );

    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("tests")
        .join("fixtures")
        .join("reference-pwrite.json");
    let text = serde_json::to_string_pretty(&sample).unwrap() + "\n";
    if std::env::var_os("PW_UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &text).unwrap();
    }
    let stored = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .replace("\r\n", "\n");
    assert!(
        stored == text,
        "{} differs from the generator; run the test with PW_UPDATE_FIXTURES=1",
        path.display()
    );
}
