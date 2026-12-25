//! The global search (Phase 9, section 19, ADR 0020).
//!
//! Acceptance criteria of Phase 9 in Rust: `Muller` and `Mueller` find
//! `Müller`, `Strasse` finds `Straße`, `haus` finds `Krankenhaus` and
//! `Häuser`, `C++` and a lone `"` raise no error; archived elements appear
//! only through the filter; the index is right after editing, deleting and
//! restoring.

mod common;

use std::collections::BTreeMap;
use std::path::Path;

use project_write_lib::clock::Generators;
use project_write_lib::database::search as rows;
use project_write_lib::services::documents::{DocumentFormat, DocumentMeta};
use project_write_lib::services::library::{Library, OpenOptions};
use project_write_lib::services::media::{Decision, SubnetPlacement};
use project_write_lib::services::pwrite;
use project_write_lib::services::search::{SearchHit, SearchKind, SearchMatch, SearchOptions};
use project_write_lib::services::structure::ElementKind;
use uuid::Uuid;

const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#3a7"/></svg>"##;

fn options() -> SearchOptions {
    SearchOptions {
        limit: 50,
        ..SearchOptions::default()
    }
}

async fn create(path: &Path) -> Library {
    Library::create(path, Generators::system()).await.unwrap().0
}

async fn open(path: &Path) -> Library {
    Library::open(path, OpenOptions::default(), Generators::system())
        .await
        .unwrap()
        .0
}

async fn document(
    library: &Library,
    title: &str,
    format: DocumentFormat,
    text: &str,
) -> DocumentMeta {
    let content = match format {
        DocumentFormat::Pwrite => pwrite::to_bytes(&pwrite::new_file(
            &Uuid::nil().to_string(),
            title,
            "2026-11-11T10:00:00.000Z",
            "de",
            serde_json::json!({
                "type": "doc",
                "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]
            }),
        )),
        _ => text.as_bytes().to_vec(),
    };
    library
        .documents()
        .create(title, format, &content)
        .await
        .unwrap()
}

async fn search(library: &Library, query: &str) -> Vec<SearchHit> {
    search_with(library, query, &options()).await
}

async fn search_with(library: &Library, query: &str, options: &SearchOptions) -> Vec<SearchHit> {
    library.search().search(query, options).await.unwrap()
}

fn ids(hits: &[SearchHit]) -> Vec<String> {
    hits.iter().map(|hit| hit.id.clone()).collect()
}

fn found(hits: &[SearchHit], meta: &DocumentMeta) -> bool {
    hits.iter().any(|hit| hit.id == meta.id.to_string())
}

async fn import_svg(library: &Library, name: &str) -> Uuid {
    let media = library.media();
    let preview = media.prepare_bytes(name, SVG.as_bytes()).await.unwrap();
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

/// Entries for every document, medium and subnet, and as many FTS rows.
async fn assert_consistent(library: &Library) {
    let pool = library.database().reader();
    let elements: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM documents) + (SELECT count(*) FROM media) + (SELECT count(*) FROM subnets)",
    )
    .fetch_one(pool)
    .await
    .unwrap();
    let (entries, words, parts) = rows::counts(pool).await.unwrap();
    assert_eq!((entries, words, parts), (elements, elements, elements));
    assert!(rows::stale_documents(pool).await.unwrap().is_empty());
}

#[tokio::test]
async fn spellings_find_umlauts_sharp_s_and_parts_of_words() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let mueller = document(
        &library,
        "Brief",
        DocumentFormat::Md,
        "Sehr geehrter Herr **Müller**,",
    )
    .await;
    let strasse = document(&library, "Adresse", DocumentFormat::Txt, "Hauptstraße 5").await;
    let spital = document(
        &library,
        "Dienstplan",
        DocumentFormat::Pwrite,
        "Schicht im Krankenhaus",
    )
    .await;
    let haeuser = document(
        &library,
        "Altstadt",
        DocumentFormat::Txt,
        "Alte Häuser am Markt",
    )
    .await;
    let other = document(&library, "Einkauf", DocumentFormat::Txt, "Milch und Brot").await;

    for query in ["Muller", "Mueller", "Müller", "MÜLLER", "müll"] {
        let hits = search(&library, query).await;
        assert_eq!(ids(&hits), [mueller.id.to_string()], "{query}");
        assert_eq!(hits[0].matched, SearchMatch::Words, "{query}");
    }

    // A whole word and a part of one: "Strasse" finds "Hauptstraße" only as
    // a part, "Hauptstrasse" as a word.
    let hits = search(&library, "Strasse").await;
    assert_eq!(ids(&hits), [strasse.id.to_string()]);
    assert_eq!(hits[0].matched, SearchMatch::Parts);
    let hits = search(&library, "Hauptstrasse").await;
    assert_eq!(ids(&hits), [strasse.id.to_string()]);
    assert_eq!(hits[0].matched, SearchMatch::Words);

    let hits = search(&library, "haus").await;
    assert!(found(&hits, &spital), "{hits:?}");
    assert!(found(&hits, &haeuser), "{hits:?}");
    assert!(!found(&hits, &other));
    // Words before parts: "Häuser" begins with the word, "Krankenhaus" only
    // contains it.
    assert_eq!(hits[0].id, haeuser.id.to_string());
    assert_eq!(hits[0].matched, SearchMatch::Words);
    assert_eq!(hits[1].id, spital.id.to_string());
    assert_eq!(hits[1].matched, SearchMatch::Parts);

    // The snippet marks what matched.
    let marked: Vec<&str> = hits[0]
        .snippet
        .iter()
        .filter(|part| part.hit)
        .map(|part| part.text.as_str())
        .collect();
    assert_eq!(marked, ["Häuser"]);
    library.close().await;
}

#[tokio::test]
async fn signs_and_quotes_raise_no_error() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let cpp = document(
        &library,
        "Sprachen",
        DocumentFormat::Md,
        "Ich programmiere in C++ und Rust.",
    )
    .await;
    document(
        &library,
        "Zitat",
        DocumentFormat::Txt,
        "Er sagte \"Hallo\" und ging.",
    )
    .await;
    document(
        &library,
        "Code",
        DocumentFormat::Txt,
        "Cobol, C und Clojure",
    )
    .await;

    for query in [
        "\"", "\"\"", "C++", "c++ rust", "\"Hallo", "Hallo\"", "a\"b", "*", "(", ")", "-", "NOT",
        "AND OR", "NEAR(", "^", ":", "title:x", "{x}", "'", "\\", "%", "_",
    ] {
        library
            .search()
            .search(query, &options())
            .await
            .unwrap_or_else(|error| panic!("{query}: {error}"));
    }
    assert!(search(&library, "\"").await.is_empty());
    // "C++" is neither the beginning of every word with a c nor the word "C".
    let hits = search(&library, "C++").await;
    assert_eq!(ids(&hits), [cpp.id.to_string()]);
    assert_eq!(hits[0].matched, SearchMatch::Words);
    let hits = search(&library, "\"Hallo\"").await;
    assert_eq!(hits.len(), 1);
    library.close().await;
}

/// One text and one search each, as people type them.
#[tokio::test]
async fn what_people_type_finds_what_they_mean() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let cases = [
        // Every umlaut and every ß of a word varies on its own.
        ("Die Steuerprüfung kommt", "Steuerpruefung"),
        ("Am Ende der Wasserstraße", "Wasserstrasse"),
        ("Wasserstrasse in Basel", "Wasserstraße"),
        ("Eine Feuertür", "Feuertuer"),
        ("Alle Abenteuerbücher", "Abenteuerbuecher"),
        ("In der Messestraße", "Messestrasse"),
        // Signs around a word do not belong to it.
        ("die rote Katze schläft", "\"rote Katze\""),
        ("die graue Katze schläft", "„graue Katze“"),
        ("Haus am See", "(Haus)"),
        ("Wo ist der Schlüssel", "Schlüssel?"),
        ("Hund und Esel", "Hund, Esel"),
        ("ein Stern", "ster*"),
        ("50 % Rabatt", "50%"),
        // Signs inside a word: whatever stands there.
        ("wie geht’s dir", "geht's"),
        ("wie steht's um uns", "steht’s"),
        ("Baden\u{2011}Württemberg", "Baden-Württemberg"),
        ("Rheinland Pfalz", "Rheinland-Pfalz"),
        ("eine E-Mail schreiben", "e-mail"),
        ("am 24.12.2026", "24.12."),
        ("kostet 3,50 Euro", "3,50"),
        // Characters without width, and umlauts in two characters.
        ("ins Kranken\u{ad}haus", "Krankenhaus"),
        ("ins Kran\u{200b}kenbett", "Krankenbett"),
        ("in der Apotheke", "Apo\u{ad}theke"),
        ("Frau Mueller", "Mu\u{308}ller"),
    ];
    let mut documents = Vec::new();
    for (text, _) in cases {
        documents.push(document(&library, "Text", DocumentFormat::Txt, text).await);
    }
    let missed: Vec<_> = {
        let mut missed = Vec::new();
        for ((text, query), meta) in cases.iter().zip(&documents) {
            if !found(&search(&library, query).await, meta) {
                missed.push((text, query));
            }
        }
        missed
    };
    assert!(missed.is_empty(), "{missed:#?}");
    library.close().await;
}

#[tokio::test]
async fn words_with_signs_are_found_in_tags_and_file_names() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let film = document(&library, "Film", DocumentFormat::Txt, "Notizen").await;
    let course = document(&library, "Kurs", DocumentFormat::Txt, "Vitamin C").await;
    library
        .structure()
        .tag_by_names(film.id, &["Sci-Fi".to_owned()])
        .await
        .unwrap();
    library
        .structure()
        .tag_by_names(course.id, &["C++".to_owned()])
        .await
        .unwrap();
    let image = import_svg(&library, "scan_001-neu.svg").await;

    assert_eq!(
        ids(&search(&library, "Sci-Fi").await),
        [film.id.to_string()]
    );
    assert_eq!(ids(&search(&library, "C++").await), [course.id.to_string()]);
    assert_eq!(
        ids(&search(&library, "scan_001-neu.svg").await),
        [image.to_string()]
    );
    library.close().await;
}

#[tokio::test]
async fn the_mark_of_a_word_with_a_sign_holds_the_sign() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    document(
        &library,
        "Kurs",
        DocumentFormat::Txt,
        "Erst Vitamin C, dann C++ lernen",
    )
    .await;
    let marks = |hits: &[SearchHit]| -> Vec<String> {
        hits[0]
            .snippet
            .iter()
            .filter(|part| part.hit)
            .map(|part| part.text.clone())
            .collect()
    };
    // Opening a hit jumps to the first mark.
    assert_eq!(marks(&search(&library, "c++").await), ["C++"]);
    assert_eq!(
        marks(&search(&library, "c++ vitamin").await),
        ["Vitamin", "C++"]
    );
    library.close().await;
}

#[tokio::test]
async fn archived_and_deleted_elements_appear_only_through_the_filter() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let documents = library.documents();
    let active = document(
        &library,
        "Laufend",
        DocumentFormat::Txt,
        "Gartenplanung aktiv",
    )
    .await;
    let archived = document(&library, "Alt", DocumentFormat::Txt, "Gartenplanung früher").await;
    let trashed = document(
        &library,
        "Weg",
        DocumentFormat::Txt,
        "Gartenplanung verworfen",
    )
    .await;
    documents.set_archived(archived.id, true).await.unwrap();
    documents.move_to_trash(trashed.id).await.unwrap();

    let hits = search(&library, "Gartenplanung").await;
    assert_eq!(ids(&hits), [active.id.to_string()]);

    let with_archive = SearchOptions {
        include_archived: true,
        ..options()
    };
    let hits = search_with(&library, "Gartenplanung", &with_archive).await;
    assert!(found(&hits, &active) && found(&hits, &archived) && !found(&hits, &trashed));
    let archived_hit = hits
        .iter()
        .find(|hit| hit.id == archived.id.to_string())
        .unwrap();
    assert!(archived_hit.archived);

    let with_trash = SearchOptions {
        include_trash: true,
        ..options()
    };
    let hits = search_with(&library, "Gartenplanung", &with_trash).await;
    assert!(found(&hits, &active) && !found(&hits, &archived) && found(&hits, &trashed));
    assert!(hits.iter().any(|hit| hit.deleted));
    library.close().await;
}

#[tokio::test]
async fn the_index_is_right_after_editing_deleting_and_restoring() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let documents = library.documents();
    let structure = library.structure();
    let note = document(
        &library,
        "Notiz",
        DocumentFormat::Md,
        "Erster Entwurf über Leuchttürme",
    )
    .await;
    assert_consistent(&library).await;

    // Editing: the old word goes, the new one comes.
    documents
        .save(note.id, "Zweiter Entwurf über Windmühlen".as_bytes())
        .await
        .unwrap();
    assert!(search(&library, "Leuchttürme").await.is_empty());
    assert_eq!(
        ids(&search(&library, "Windmuehlen").await),
        [note.id.to_string()]
    );

    // Renaming.
    documents.rename(note.id, "Küstenreise").await.unwrap();
    assert_eq!(
        ids(&search(&library, "kuestenreise").await),
        [note.id.to_string()]
    );
    assert!(search(&library, "Notiz").await.is_empty());

    // Tags: given, renamed, taken away.
    structure.tag_document(note.id, "Nordsee").await.unwrap();
    assert_eq!(
        ids(&search(&library, "Nordsee").await),
        [note.id.to_string()]
    );
    let tag = structure.tags().await.unwrap()[0].id.clone();
    structure
        .rename_tag(Uuid::try_parse(&tag).unwrap(), "Ostsee")
        .await
        .unwrap();
    assert!(search(&library, "Nordsee").await.is_empty());
    assert_eq!(
        ids(&search(&library, "Ostsee").await),
        [note.id.to_string()]
    );
    structure
        .untag_document(note.id, Uuid::try_parse(&tag).unwrap())
        .await
        .unwrap();
    assert!(search(&library, "Ostsee").await.is_empty());

    // Subnets: assigned, renamed; the subnet is found itself.
    let outcome = structure
        .create_subnet("Reisen", None, None, "Pläne für Urlaube")
        .await
        .unwrap();
    let subnet = Uuid::try_parse(outcome.subject_id.as_deref().unwrap()).unwrap();
    structure.assign(note.id, subnet).await.unwrap();
    let hits = search(&library, "Reisen").await;
    assert!(hits.iter().any(|hit| hit.kind == SearchKind::Subnet));
    assert!(found(&hits, &note));
    structure
        .update_subnet(subnet, Some("Fahrten"), None, None)
        .await
        .unwrap();
    assert!(search(&library, "Reisen").await.is_empty());
    let hits = search(&library, "Fahrten").await;
    assert_eq!(hits.len(), 2, "{hits:?}");
    assert_eq!(
        search(&library, "Urlaube").await[0].kind,
        SearchKind::Subnet
    );
    assert_consistent(&library).await;

    // Deleting: in the trash only through the filter, back after restoring,
    // gone for good after purging.
    documents.move_to_trash(note.id).await.unwrap();
    assert!(search(&library, "Windmühlen").await.is_empty());
    documents.restore_from_trash(note.id).await.unwrap();
    assert_eq!(
        ids(&search(&library, "Windmühlen").await),
        [note.id.to_string()]
    );
    structure.set_deleted(note.id, true).await.unwrap();
    assert!(search(&library, "Windmühlen").await.is_empty());
    structure.undo().await.unwrap();
    assert_eq!(
        ids(&search(&library, "Windmühlen").await),
        [note.id.to_string()]
    );

    documents.move_to_trash(note.id).await.unwrap();
    documents.purge(note.id).await.unwrap();
    let everything = SearchOptions {
        include_archived: true,
        include_trash: true,
        ..options()
    };
    assert!(
        search_with(&library, "Windmühlen", &everything)
            .await
            .is_empty()
    );
    // The subnet stays; deleting it removes its entry.
    structure.delete_subnet(subnet, false).await.unwrap();
    assert!(search(&library, "Fahrten").await.is_empty());
    assert_consistent(&library).await;
    library.close().await;
}

#[tokio::test]
async fn media_are_found_by_name_description_tags_and_subnets() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let medium = import_svg(&library, "leuchtturm-skizze.svg").await;
    let id = medium.to_string();

    // The file name is metadata; the title starts as the name.
    let hits = search(&library, "leuchtturm").await;
    assert_eq!(ids(&hits), std::slice::from_ref(&id));
    assert_eq!(hits[0].kind, SearchKind::Image);

    library
        .media()
        .update_details(medium, Some("Westerhever"), Some("Rot und weiß gestreift"))
        .await
        .unwrap();
    assert_eq!(
        ids(&search(&library, "Westerhever").await),
        std::slice::from_ref(&id)
    );
    assert_eq!(
        ids(&search(&library, "weiss gestreift").await),
        std::slice::from_ref(&id)
    );
    // Still found by its file name.
    assert_eq!(
        ids(&search(&library, "skizze").await),
        std::slice::from_ref(&id)
    );

    let structure = library.structure();
    structure
        .tag_element(ElementKind::Media, medium, "Nordfriesland")
        .await
        .unwrap();
    assert_eq!(
        ids(&search(&library, "Nordfriesland").await),
        std::slice::from_ref(&id)
    );

    let only_documents = SearchOptions {
        kinds: vec![SearchKind::Document],
        ..options()
    };
    assert!(
        search_with(&library, "Westerhever", &only_documents)
            .await
            .is_empty()
    );
    let only_images = SearchOptions {
        kinds: vec![SearchKind::Image, SearchKind::Pdf],
        ..options()
    };
    assert_eq!(
        ids(&search_with(&library, "Westerhever", &only_images).await),
        [id]
    );
    assert_consistent(&library).await;
    library.close().await;
}

#[tokio::test]
async fn filters_by_tags_subnet_favourites_and_date() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let structure = library.structure();
    let a = document(
        &library,
        "Apfel",
        DocumentFormat::Txt,
        "Obstgarten Sorte eins",
    )
    .await;
    let b = document(
        &library,
        "Birne",
        DocumentFormat::Txt,
        "Obstgarten Sorte zwei",
    )
    .await;
    let c = document(
        &library,
        "Kirsche",
        DocumentFormat::Txt,
        "Obstgarten Sorte drei",
    )
    .await;
    structure.tag_document(a.id, "rot").await.unwrap();
    structure.tag_document(a.id, "süß").await.unwrap();
    structure.tag_document(b.id, "rot").await.unwrap();
    let tag = |name: &str| {
        let structure = structure.clone();
        let name = name.to_owned();
        async move {
            let tags = structure.tags().await.unwrap();
            Uuid::try_parse(&tags.iter().find(|tag| tag.name == name).unwrap().id).unwrap()
        }
    };
    let red = tag("rot").await;
    let sweet = tag("süß").await;

    let by_tags = |tags: Vec<Uuid>| SearchOptions { tags, ..options() };
    let mut hits = ids(&search_with(&library, "Obstgarten", &by_tags(vec![red])).await);
    hits.sort();
    let mut expected = vec![a.id.to_string(), b.id.to_string()];
    expected.sort();
    assert_eq!(hits, expected);
    // Every tag must be on the element.
    assert_eq!(
        ids(&search_with(&library, "Obstgarten", &by_tags(vec![red, sweet])).await),
        [a.id.to_string()]
    );

    // A subnet and its children.
    let top = structure
        .create_subnet("Garten", None, None, "")
        .await
        .unwrap();
    let top = Uuid::try_parse(top.subject_id.as_deref().unwrap()).unwrap();
    let child = structure
        .create_subnet("Beete", Some(top), None, "")
        .await
        .unwrap();
    let child = Uuid::try_parse(child.subject_id.as_deref().unwrap()).unwrap();
    structure.assign(b.id, child).await.unwrap();
    let in_top = SearchOptions {
        subnet: Some(top),
        ..options()
    };
    assert_eq!(
        ids(&search_with(&library, "Obstgarten", &in_top).await),
        [b.id.to_string()]
    );
    let in_child = SearchOptions {
        subnet: Some(child),
        ..options()
    };
    assert_eq!(
        ids(&search_with(&library, "Obstgarten", &in_child).await),
        [b.id.to_string()]
    );
    // The child subnet is found within its parent, by its name first, then
    // the document in it by the name of its subnet.
    let hits = search_with(&library, "Beete", &in_top).await;
    assert_eq!(ids(&hits), [child.to_string(), b.id.to_string()]);
    assert_eq!(hits[0].kind, SearchKind::Subnet);

    library.documents().set_favorite(c.id, true).await.unwrap();
    let favourites = SearchOptions {
        favorites_only: true,
        ..options()
    };
    assert_eq!(
        ids(&search_with(&library, "Obstgarten", &favourites).await),
        [c.id.to_string()]
    );

    let future = SearchOptions {
        updated_from: Some("2999-01-01T00:00:00.000Z".into()),
        ..options()
    };
    assert!(
        search_with(&library, "Obstgarten", &future)
            .await
            .is_empty()
    );
    let past = SearchOptions {
        updated_before: Some("2999-01-01T00:00:00.000Z".into()),
        updated_from: Some("2000-01-01T00:00:00.000Z".into()),
        ..options()
    };
    assert_eq!(search_with(&library, "Obstgarten", &past).await.len(), 3);

    let one = SearchOptions {
        limit: 1,
        ..options()
    };
    assert_eq!(search_with(&library, "Obstgarten", &one).await.len(), 1);
    library.close().await;
}

#[tokio::test]
async fn titles_rank_before_bodies() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let body = document(
        &library,
        "Notizen",
        DocumentFormat::Txt,
        "Etwas über Bienen und Honig",
    )
    .await;
    let title = document(
        &library,
        "Bienen",
        DocumentFormat::Txt,
        "Ein Volk im Garten",
    )
    .await;
    let hits = search(&library, "Bienen").await;
    assert_eq!(ids(&hits), [title.id.to_string(), body.id.to_string()]);
    library.close().await;
}

#[tokio::test]
async fn opening_fills_in_missing_bodies_and_the_index_can_be_rebuilt() {
    let dir = common::temp_dir("pw-search-");
    let path = dir.path().join("lib");
    let library = create(&path).await;
    let note = document(
        &library,
        "Logbuch",
        DocumentFormat::Pwrite,
        "Kompass und Sextant",
    )
    .await;
    import_svg(&library, "karte.svg").await;
    library
        .structure()
        .create_subnet("Seefahrt", None, None, "")
        .await
        .unwrap();

    // As right after migration 0009: no bodies, nothing indexed.
    sqlx::query("UPDATE search_words SET body = '' WHERE rowid IN (SELECT id FROM search_entries WHERE document_id IS NOT NULL)")
        .execute(library.database().writer())
        .await
        .unwrap();
    sqlx::query("UPDATE search_parts SET body = '' WHERE rowid IN (SELECT id FROM search_entries WHERE document_id IS NOT NULL)")
        .execute(library.database().writer())
        .await
        .unwrap();
    sqlx::query("UPDATE search_entries SET indexed_sha256 = NULL")
        .execute(library.database().writer())
        .await
        .unwrap();
    assert!(search(&library, "Sextant").await.is_empty());
    library.close().await;

    let library = open(&path).await;
    assert_eq!(
        ids(&search(&library, "Sextant").await),
        [note.id.to_string()]
    );
    assert_consistent(&library).await;

    // Rebuilt from scratch: the same hits.
    let before = search(&library, "Kompass").await;
    let report = library.search().rebuild().await.unwrap();
    assert_eq!(report.indexed, 1);
    assert_eq!(report.unreadable, 0);
    assert_eq!(search(&library, "Kompass").await, before);
    assert_eq!(search(&library, "karte").await.len(), 1);
    assert_eq!(search(&library, "Seefahrt").await.len(), 1);
    assert_consistent(&library).await;
    library.close().await;
}

#[tokio::test]
async fn links_and_media_ids_are_not_indexed() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let target = document(&library, "Ziel", DocumentFormat::Txt, "").await;
    let source = document(
        &library,
        "Quelle",
        DocumentFormat::Md,
        &format!("Siehe [das Ziel](pwrite://{})", target.id),
    )
    .await;
    assert_eq!(
        ids(&search(&library, "Siehe").await),
        [source.id.to_string()]
    );
    let part_of_id: String = target.id.to_string().chars().take(8).collect();
    assert!(search(&library, &part_of_id).await.is_empty());
    library.close().await;
}

/// Phase 9, "Erste Treffer erscheinen in der Referenzbibliothek innerhalb
/// des Zielwerts" (section 6: 300 ms), measured below the interface: the
/// time of `SearchIndex::search` with the reference library that
/// `scripts/reference-library.mjs` built inside `target/`. The app adds the
/// IPC call and drawing the list; the E2E test measures that.
///
/// `PW_REFERENCE_LIBRARY=<folder> cargo test --test search -- --ignored`
/// (SQLite is optimised in debug builds too, see Cargo.toml).
#[tokio::test]
#[ignore = "needs the reference library (PW_REFERENCE_LIBRARY)"]
async fn first_hits_in_the_reference_library() {
    let Some(path) = std::env::var_os("PW_REFERENCE_LIBRARY") else {
        panic!("PW_REFERENCE_LIBRARY is not set");
    };
    let path = std::path::PathBuf::from(path);
    let target = Path::new(env!("CARGO_TARGET_TMPDIR")).parent().unwrap();
    assert!(
        path.canonicalize()
            .unwrap()
            .starts_with(target.canonicalize().unwrap()),
        "only a reference library inside target/"
    );
    let started = std::time::Instant::now();
    let library = open(&path).await;
    println!("opened in {:?}", started.elapsed());
    let queries = [
        "Krankenhaus",
        "haus",
        "Muller",
        "Mueller",
        "Strasse",
        "C++",
        "\"",
        "Kapitel",
        "der",
        "e",
        "Notizen Entwurf",
        "Zürich",
        "zuerich",
        "rechtschreib",
        "Wasserstrassenmaeuse",
        "Schueler (Musse)",
        "xyzzy",
        "Literatur Quelle Zitat",
    ];
    let mut worst = std::time::Duration::ZERO;
    for round in 0..2 {
        for query in queries {
            let started = std::time::Instant::now();
            let hits = library.search().search(query, &options()).await.unwrap();
            let elapsed = started.elapsed();
            if round == 1 {
                worst = worst.max(elapsed);
                println!("{query:>24}: {:>4} hits in {elapsed:?}", hits.len());
            }
        }
    }
    println!("slowest: {worst:?}");
    library.close().await;
    assert!(worst <= std::time::Duration::from_millis(300), "{worst:?}");
}

/// ADR 0020, decision 14: in WAL mode opening checks every table; the check
/// of the whole database runs afterwards and rebuilds a damaged search
/// index.
#[tokio::test]
async fn a_damaged_search_index_is_found_and_rebuilt() {
    use project_write_lib::services::library::DatabaseCheck;

    let dir = common::temp_dir("pw-search-");
    let path = dir.path().join("lib");
    let library = create(&path).await;
    let note = document(
        &library,
        "Logbuch",
        DocumentFormat::Txt,
        "Kompass und Sextant",
    )
    .await;
    library.close().await;

    let library = open(&path).await;
    // Still waiting for its turn in the background.
    assert_eq!(library.database_check(), DatabaseCheck::Pending);
    assert_eq!(library.check_database().await, DatabaseCheck::Passed);

    // The stored text no longer matches the index.
    sqlx::query("UPDATE search_words_content SET c1 = 'Ganz anderer Inhalt'")
        .execute(library.database().writer())
        .await
        .unwrap();
    assert_eq!(
        library.check_database().await,
        DatabaseCheck::RepairedSearchIndex
    );
    assert_eq!(library.database_check(), DatabaseCheck::RepairedSearchIndex);
    assert_eq!(
        ids(&search(&library, "Sextant").await),
        [note.id.to_string()]
    );
    assert!(search(&library, "anderer").await.is_empty());
    assert_consistent(&library).await;
    assert_eq!(library.check_database().await, DatabaseCheck::Passed);
    // Closing does not wait for the check still due in the background.
    let started = std::time::Instant::now();
    library.close().await;
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
}

/// FTS5 checks with the segments a connection remembers from its last
/// search; written by another connection meanwhile, they look damaged.
#[tokio::test]
async fn a_check_after_searching_and_writing_finds_no_damage() {
    use project_write_lib::database::diagnostics;
    use project_write_lib::services::library::DatabaseCheck;

    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    for number in 0..12 {
        let title = format!("Logbuch {number}");
        document(&library, &title, DocumentFormat::Txt, "Kompass und Sextant").await;
        for _ in 0..4 {
            assert_eq!(search(&library, "Kompass").await.len(), number + 1);
        }
        let reader = library.database().reader();
        assert!(diagnostics::quick_check(reader).await.unwrap(), "{number}");
        assert!(diagnostics::integrity_check(reader).await.unwrap());
        assert_eq!(library.check_database().await, DatabaseCheck::Passed);
    }
    library.close().await;
}

/// F-66 (ADR 0040): every edit leaves deleted entries in the index until
/// its segments are merged; merging gives the space back, and the index
/// answers as before.
#[tokio::test]
async fn merging_gives_back_the_space_of_edits() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let documents = library.documents();
    let text = |round: usize, n: usize| {
        let words: Vec<String> = (0..400).map(|w| format!("wort{n}x{w}")).collect();
        format!("Fassung runde{round} von Dokument {n}: {}", words.join(" "))
    };
    let mut notes = Vec::new();
    for n in 0..20 {
        notes.push(
            document(
                &library,
                &format!("Notiz {n}"),
                DocumentFormat::Md,
                &text(0, n),
            )
            .await,
        );
    }
    let merged = library.search().merge().await.unwrap();
    assert!(merged.steps > 0, "20 documents make several segments");
    let pool = library.database().reader();
    let before = rows::index_bytes(pool).await.unwrap();
    for round in 1..=10 {
        for (n, note) in notes.iter().enumerate() {
            documents
                .save(note.id, text(round, n).as_bytes())
                .await
                .unwrap();
        }
    }
    let edited = rows::index_bytes(pool).await.unwrap();
    assert!(edited > before * 2, "200 edits: {before} -> {edited} bytes");

    let report = library.search().merge().await.unwrap();
    assert!(report.steps > 0);
    let after = rows::index_bytes(pool).await.unwrap();
    assert!(
        after < before + before / 10,
        "merged: {before} -> {after} bytes (edited {edited})"
    );
    // Nothing left: the next merge does no work.
    assert_eq!(library.search().merge().await.unwrap().steps, 0);

    // The index answers as before: the last version is found, earlier ones are not.
    assert_eq!(
        ids(&search(&library, "wort7x399").await),
        [notes[7].id.to_string()]
    );
    assert_eq!(search(&library, "runde10").await.len(), 20);
    assert!(search(&library, "runde9").await.is_empty());
    assert_consistent(&library).await;
    library.close().await;
}

/// ADR 0041: the background merge waits until the database has grown by a
/// tenth (at least 8 MiB) since the last merge; a few edits do not rewrite
/// the whole index.
#[tokio::test]
async fn the_background_merge_waits_for_growth() {
    use project_write_lib::services::library::merge_due;
    use project_write_lib::services::settings::library::SearchUsedBytesAfterMerge;

    const MIB: u64 = 1024 * 1024;
    assert!(merge_due(None, 0));
    assert!(!merge_due(Some(10 * MIB), 18 * MIB));
    assert!(merge_due(Some(10 * MIB), 18 * MIB + 1));
    assert!(!merge_due(Some(500 * MIB), 550 * MIB));
    assert!(merge_due(Some(500 * MIB), 551 * MIB));

    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let mut notes = Vec::new();
    for n in 0..10 {
        let text = format!("Notiz {n} über Leuchttürme und Windmühlen");
        notes.push(document(&library, &format!("Notiz {n}"), DocumentFormat::Md, &text).await);
    }
    // Never merged: due once, and the size is recorded.
    assert!(
        library
            .merge_search_index_when_due()
            .await
            .unwrap()
            .is_some()
    );
    let settings = library.settings();
    let recorded = settings.get::<SearchUsedBytesAfterMerge>().await.unwrap();
    assert!(recorded.is_some_and(|bytes| bytes > 0));

    // A few edits: not due.
    for (n, note) in notes.iter().enumerate() {
        let text = format!("Notiz {n}, zweite Fassung über Leuchttürme");
        library
            .documents()
            .save(note.id, text.as_bytes())
            .await
            .unwrap();
    }
    assert!(
        library
            .merge_search_index_when_due()
            .await
            .unwrap()
            .is_none()
    );
    assert_eq!(
        settings.get::<SearchUsedBytesAfterMerge>().await.unwrap(),
        recorded
    );

    // No recorded size (a library from before Phase 21): merged again. The
    // thresholds themselves are checked with `merge_due` above.
    settings.reset::<SearchUsedBytesAfterMerge>().await.unwrap();
    assert!(
        library
            .merge_search_index_when_due()
            .await
            .unwrap()
            .is_some()
    );
    let after = settings.get::<SearchUsedBytesAfterMerge>().await.unwrap();
    assert!(after.is_some_and(|bytes| bytes > 0));
    assert_eq!(ids(&search(&library, "Fassung").await).len(), 10);
    library.close().await;
}

/// Review of phase 24 (R2-3): two words with a sign, one in the title and
/// one in a tag.
#[tokio::test]
async fn words_with_signs_are_found_across_title_and_tags() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let editor = document(&library, "Notepad++", DocumentFormat::Txt, "Notizen").await;
    library
        .structure()
        .tag_by_names(editor.id, &["C++".to_owned()])
        .await
        .unwrap();
    assert!(found(&search(&library, "Notepad++").await, &editor));
    assert!(found(&search(&library, "C++").await, &editor));
    assert!(found(&search(&library, "Notepad++ C++").await, &editor));
    library.close().await;
}

/// Review of phase 24 (R2-3): SQLite's `lower` knows ASCII only.
#[tokio::test]
async fn a_tag_with_an_umlaut_and_a_sign_is_found() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let text = document(&library, "Aufsatz", DocumentFormat::Txt, "Notizen").await;
    library
        .structure()
        .tag_by_names(text.id, &["Übung++".to_owned()])
        .await
        .unwrap();
    assert!(found(&search(&library, "übung").await, &text));
    assert!(found(&search(&library, "Übung++").await, &text));
    library.close().await;
}

/// Review of phase 24 (R2-4): the query loses its soft hyphens, titles, tags
/// and subnets in the index keep theirs.
#[tokio::test]
async fn soft_hyphens_in_titles_and_tags_do_not_divide_words() {
    let dir = common::temp_dir("pw-search-");
    let library = create(&dir.path().join("lib")).await;
    let titled = document(&library, "Kranken\u{ad}haus", DocumentFormat::Txt, "x").await;
    let tagged = document(&library, "Andere", DocumentFormat::Txt, "y").await;
    library
        .structure()
        .tag_by_names(tagged.id, &["Kranken\u{ad}haus".to_owned()])
        .await
        .unwrap();
    for query in ["Kranken\u{ad}haus", "Krankenhaus"] {
        let hits = search(&library, query).await;
        assert!(found(&hits, &titled), "title, {query:?}");
        assert!(found(&hits, &tagged), "tag, {query:?}");
    }
    library.close().await;
}

/// Review of phase 24 (R2-4): the index of a library made by the version
/// before holds the texts with their soft hyphens. Media are read again
/// (reader version 2), documents are not.
#[tokio::test]
async fn texts_indexed_by_the_version_before_are_found_without_soft_hyphens() {
    let dir = common::temp_dir("pw-search-");
    let path = dir.path().join("lib");
    let library = create(&path).await;
    let old = document(
        &library,
        "Alt",
        DocumentFormat::Txt,
        "Im Kranken\u{ad}haus am See",
    )
    .await;
    assert!(found(&search(&library, "Krankenhaus").await, &old));
    // As version 0009 of the schema and the text reader before phase 24 left it.
    for table in ["search_words", "search_parts"] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "UPDATE {table} SET body = ?1 WHERE rowid = \
             (SELECT id FROM search_entries WHERE document_id = ?2)"
        )))
        .bind("Im Kranken\u{ad}haus am See")
        .bind(old.id.to_string())
        .execute(library.database().writer())
        .await
        .unwrap();
    }
    library.close().await;
    let library = open(&path).await;
    // The library does this once in the background.
    let report = library.search().refresh_old_texts().await.unwrap();
    assert_eq!(report.indexed, 1);
    assert!(found(&search(&library, "Krankenhaus").await, &old));
    assert_eq!(
        library.search().refresh_old_texts().await.unwrap().indexed,
        0
    );
    library.close().await;
}
