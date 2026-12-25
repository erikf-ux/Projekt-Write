//! Exports (Phase 10, section 21, ADR 0021): one document as Markdown with
//! its media, the whole library as a folder that is usable without the app.

mod common;

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use project_write_lib::clock::Generators;
use project_write_lib::services::backup;
use project_write_lib::services::documents::DocumentFormat;
use project_write_lib::services::export::exporters::{self, Exporter, ExporterError};
use project_write_lib::services::export::pack;
use project_write_lib::services::export::{ExportError, ExportOutcome};
use project_write_lib::services::extensions;
use project_write_lib::services::library::Library;
use project_write_lib::services::media::{Decision, SubnetPlacement};
use project_write_lib::services::pwrite;
use uuid::Uuid;

const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#3a7"/></svg>"##;

/// The registered exporter with `id`: the tests export as the commands do.
fn exporter(id: &str) -> &'static dyn Exporter {
    &**extensions::shared().exporters.get(id).unwrap()
}

async fn create(path: &Path) -> Library {
    Library::create(path, Generators::system()).await.unwrap().0
}

async fn import_svg(library: &Library, name: &str) -> Uuid {
    let media = library.media();
    let preview = media
        .prepare_bytes(name, format!("{SVG}<!-- {name} -->").as_bytes())
        .await
        .unwrap();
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

/// Resolves a percent-encoded relative link from the folder of `file`.
fn follow(file: &Path, link: &str) -> std::path::PathBuf {
    let mut decoded = Vec::new();
    let bytes = link.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            decoded.push(u8::from_str_radix(&link[index + 1..index + 3], 16).unwrap());
            index += 3;
        } else {
            decoded.push(bytes[index]);
            index += 1;
        }
    }
    let path = String::from_utf8(decoded).unwrap();
    let path = path.split('#').next().unwrap();
    let mut target = file.parent().unwrap().to_path_buf();
    for part in path.split('/') {
        if part == ".." {
            target.pop();
        } else {
            target.push(part);
        }
    }
    target
}

fn links_in(markdown: &str) -> Vec<String> {
    markdown
        .split("](")
        .skip(1)
        .map(|rest| rest.split(')').next().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn a_document_exports_as_markdown_with_its_media() {
    let dir = common::temp_dir("pw-export-");
    let library = create(&dir.path().join("lib")).await;
    let image = import_svg(&library, "Skizze vom Hafen.svg").await;
    let other = library
        .documents()
        .create("Anderes", DocumentFormat::Md, b"x")
        .await
        .unwrap();
    let text = format!(
        "# Hafen\n\n![Skizze](pwmedia://{image})\n\nSiehe [das Andere](pwrite://{}) und ![Fehlt](pwmedia://{}).\n",
        other.id,
        Uuid::new_v4()
    );
    let doc = library
        .documents()
        .create("Hafen: Notizen", DocumentFormat::Md, text.as_bytes())
        .await
        .unwrap();
    let exports = library.exports();
    let markdown = exporter(exporters::MARKDOWN);
    let name = markdown.suggested_name(&exports.suggested_stem(doc.id).await.unwrap());
    assert_eq!(name, "Hafen_ Notizen.md");
    let out = dir.path().join("ausgabe");
    fs::create_dir_all(&out).unwrap();
    let file = out.join(&name);
    let outcome = markdown
        .export_file(&exports, doc.id, &text, &file)
        .await
        .unwrap();
    assert_eq!(outcome.media, 1);
    let written = fs::read_to_string(&file).unwrap();
    assert!(written.contains("Siehe das Andere und"), "{written}");
    assert!(!written.contains("pwrite://"), "{written}");
    let links = links_in(&written);
    let copied = follow(&file, &links[0]);
    assert_eq!(
        copied,
        out.join("Hafen_ Notizen-Medien")
            .join("Skizze vom Hafen.svg")
    );
    assert_eq!(
        fs::read(&copied).unwrap(),
        format!("{SVG}<!-- Skizze vom Hafen.svg -->").as_bytes()
    );

    // TXT: the text as it is.
    let txt = out.join("Hafen.txt");
    exporter(exporters::TXT)
        .export_file(&exports, doc.id, "Nur Text\n", &txt)
        .await
        .unwrap();
    assert_eq!(fs::read_to_string(&txt).unwrap(), "Nur Text\n");

    // Inside the library only exports/ is a target.
    let inside = dir.path().join("lib/documents/x.md");
    assert!(matches!(
        exporter(exporters::TXT)
            .export_file(&exports, doc.id, "x", &inside)
            .await,
        Err(ExporterError::Export(ExportError::TargetInsideLibrary))
    ));
    library.close().await;
}

#[tokio::test]
async fn the_library_exports_as_a_usable_folder() {
    let dir = common::temp_dir("pw-export-");
    let library = create(&dir.path().join("lib")).await;
    let documents = library.documents();
    let structure = library.structure();
    let image = import_svg(&library, "plan.svg").await;
    let travel = structure
        .create_subnet("Reise", None, None, "")
        .await
        .unwrap()
        .subject_id
        .unwrap();
    let travel = Uuid::try_parse(&travel).unwrap();
    let day = structure
        .create_subnet("Tag 1: Ankunft", Some(travel), None, "")
        .await
        .unwrap()
        .subject_id
        .unwrap();
    let day = Uuid::try_parse(&day).unwrap();

    let top = documents
        .create("Übersicht", DocumentFormat::Md, b"Start")
        .await
        .unwrap();
    let rich = pwrite::new_file(
        &Uuid::nil().to_string(),
        "Tagebuch",
        "2026-11-11T10:00:00.000Z",
        "de",
        serde_json::json!({"type": "doc", "content": []}),
    );
    let diary = documents
        .create("Tagebuch", DocumentFormat::Pwrite, &pwrite::to_bytes(&rich))
        .await
        .unwrap();
    structure.assign(diary.id, day).await.unwrap();
    let note = documents
        .create(
            "Notiz",
            DocumentFormat::Md,
            format!(
                "Zum [Tagebuch](pwrite://{}) mit ![Plan](pwmedia://{image})\n",
                diary.id
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    structure.assign(note.id, travel).await.unwrap();
    let _plain = documents
        .create("Liste", DocumentFormat::Txt, b"eins\nzwei\n")
        .await
        .unwrap();
    let old = documents
        .create("Alt", DocumentFormat::Md, b"vorbei")
        .await
        .unwrap();
    documents.set_archived(old.id, true).await.unwrap();
    let gone = documents
        .create("Weg", DocumentFormat::Md, b"geloescht")
        .await
        .unwrap();
    documents.move_to_trash(gone.id).await.unwrap();
    let _ = top;

    let parent = dir.path().join("exporte");
    fs::create_dir_all(&parent).unwrap();
    let exports = library.exports();
    let plan = exporter(exporters::LIBRARY)
        .begin_folder(&exports, &parent)
        .await
        .unwrap();
    assert_eq!(plan.written, 4, "{plan:?}");
    assert_eq!(plan.to_convert.len(), 1);
    assert_eq!(plan.to_convert[0].id, diary.id.to_string());
    let export_id = Uuid::try_parse(&plan.export_id).unwrap();
    // Nothing looks finished yet.
    let visible: Vec<String> = fs::read_dir(&parent)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .collect();
    assert!(visible.is_empty(), "{visible:?}");
    exports
        .add_converted(
            export_id,
            diary.id,
            &format!(
                "# Tagebuch\n\n![Plan](pwmedia://{image}) und [Notiz](pwrite://{})\n",
                note.id
            ),
        )
        .await
        .unwrap();
    assert!(matches!(
        exports.add_converted(export_id, diary.id, "nochmal").await,
        Err(ExportError::NotFound)
    ));
    let outcome = exports.finish_library_export(export_id).await.unwrap();
    assert_eq!(outcome.documents, 5);
    assert_eq!(outcome.media, 1);

    let root = fs::read_dir(&parent)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("Project Write Export")
        })
        .expect("the export folder");
    assert!(root.join("Übersicht.md").is_file());
    assert_eq!(
        fs::read_to_string(root.join("Liste.txt")).unwrap(),
        "eins\nzwei\n"
    );
    assert!(root.join("Archiv/Alt.md").is_file());
    assert!(!root.join("Weg.md").exists());
    let note_file = root.join("Reise/Notiz.md");
    let diary_file = root.join("Reise/Tag 1_ Ankunft/Tagebuch.md");
    assert!(diary_file.is_file());
    // Links lead to the exported files.
    let note_text = fs::read_to_string(&note_file).unwrap();
    let links = links_in(&note_text);
    assert_eq!(follow(&note_file, &links[0]), diary_file);
    assert_eq!(follow(&note_file, &links[1]), root.join("Medien/plan.svg"));
    let diary_text = fs::read_to_string(&diary_file).unwrap();
    let links = links_in(&diary_text);
    assert_eq!(follow(&diary_file, &links[0]), root.join("Medien/plan.svg"));
    assert_eq!(follow(&diary_file, &links[1]), note_file);
    let index = fs::read_to_string(root.join("index.md")).unwrap();
    for link in links_in(&index) {
        assert!(follow(&root.join("index.md"), &link).is_file(), "{link}");
    }

    // A cancelled export leaves nothing.
    let plan = exporter(exporters::LIBRARY)
        .begin_folder(&exports, &parent)
        .await
        .unwrap();
    assert!(exports.cancel_library_export(Uuid::try_parse(&plan.export_id).unwrap()));
    let hidden: Vec<String> = fs::read_dir(&parent)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with('.'))
        .collect();
    assert!(hidden.is_empty(), "{hidden:?}");
    assert!(matches!(
        exporter(exporters::LIBRARY)
            .begin_folder(&exports, &dir.path().join("lib/media"))
            .await,
        Err(ExporterError::Export(
            ExportError::TargetInsideLibrary | ExportError::Path(_) | ExportError::Io(_)
        ))
    ));
    library.close().await;
}

/// Exports the library into `parent` and returns the outcome and the folder.
async fn export_library(library: &Library, parent: &Path) -> (ExportOutcome, std::path::PathBuf) {
    fs::create_dir_all(parent).unwrap();
    let exports = library.exports();
    let plan = exporter(exporters::LIBRARY)
        .begin_folder(&exports, parent)
        .await
        .unwrap();
    let outcome = exports
        .finish_library_export(Uuid::try_parse(&plan.export_id).unwrap())
        .await
        .unwrap();
    let folder = fs::read_dir(parent)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .next()
        .expect("the export folder");
    (outcome, folder)
}

#[tokio::test]
async fn documents_and_subnets_never_take_the_names_the_export_uses_itself() {
    let dir = common::temp_dir("pw-export-");
    let library = create(&dir.path().join("lib")).await;
    let documents = library.documents();
    for title in ["index", "Index"] {
        documents
            .create(title, DocumentFormat::Md, b"Eigener Text")
            .await
            .unwrap();
    }
    // A subnet called like the folder of the archive or of the media:
    // "archiv" and "Archiv" are one folder on Windows.
    for name in ["archiv", "Medien"] {
        let subnet = library
            .structure()
            .create_subnet(name, None, None, "")
            .await
            .unwrap()
            .subject_id
            .unwrap();
        let inside = documents
            .create("Notiz", DocumentFormat::Md, name.as_bytes())
            .await
            .unwrap();
        library
            .structure()
            .assign(inside.id, Uuid::try_parse(&subnet).unwrap())
            .await
            .unwrap();
    }
    let archived = documents
        .create("Notiz", DocumentFormat::Md, b"im Archiv")
        .await
        .unwrap();
    documents.set_archived(archived.id, true).await.unwrap();
    // A subnet called like the file of a document next to it.
    let like_a_file = library
        .structure()
        .create_subnet("Offen.md", None, None, "")
        .await
        .unwrap()
        .subject_id
        .unwrap();
    documents
        .create("Offen", DocumentFormat::Md, b"daneben")
        .await
        .unwrap();
    let inside = documents
        .create("Darin", DocumentFormat::Md, b"darin")
        .await
        .unwrap();
    library
        .structure()
        .assign(inside.id, Uuid::try_parse(&like_a_file).unwrap())
        .await
        .unwrap();

    let (outcome, folder) = export_library(&library, &dir.path().join("aus")).await;
    assert_eq!(outcome.documents, 7);
    let index = fs::read_to_string(folder.join("index.md")).unwrap();
    assert!(index.starts_with("# Project Write Export"), "{index}");
    let texts: Vec<String> = links_in(&index)
        .iter()
        .map(|link| fs::read_to_string(follow(&folder.join("index.md"), link)).unwrap())
        .collect();
    assert_eq!(texts.len(), 7);
    assert_eq!(
        texts.iter().filter(|text| *text == "Eigener Text").count(),
        2
    );
    let folders: std::collections::BTreeSet<String> = fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap())
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().to_lowercase())
        .collect();
    assert_eq!(
        folders.iter().map(String::as_str).collect::<Vec<_>>(),
        ["archiv", "archiv (2)", "medien (2)", "offen.md"]
    );
    library.close().await;
}

#[tokio::test]
async fn a_missing_file_leaves_out_one_document_not_the_whole_export() {
    let dir = common::temp_dir("pw-export-");
    let root = dir.path().join("lib");
    let library = create(&root).await;
    let documents = library.documents();
    let image = import_svg(&library, "Weg.svg").await;
    documents
        .create(
            "Da",
            DocumentFormat::Md,
            format!("Bild: ![Weg](pwmedia://{image})").as_bytes(),
        )
        .await
        .unwrap();
    let lost = documents
        .create("Verloren [1]", DocumentFormat::Md, b"x")
        .await
        .unwrap();
    fs::remove_file(root.join(DocumentFormat::Md.relative_path(lost.id))).unwrap();
    let mut media = vec![root.join("media")];
    while let Some(folder) = media.pop() {
        for entry in fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().path())
        {
            if entry.is_dir() {
                media.push(entry);
            } else {
                fs::remove_file(entry).unwrap();
            }
        }
    }

    let (outcome, folder) = export_library(&library, &dir.path().join("aus")).await;
    assert_eq!(outcome.documents, 1);
    assert_eq!(outcome.missing, ["Verloren [1]"]);
    assert!(
        fs::read_to_string(folder.join("Da.md"))
            .unwrap()
            .contains(&image.to_string())
    );
    let index = fs::read_to_string(folder.join("index.md")).unwrap();
    assert!(index.contains("- Verloren \\[1\\]\n"), "{index}");
    library.close().await;
}

/// A change to the entries of a ZIP (name and bytes).
type Change = dyn Fn(&mut Vec<(String, Vec<u8>)>);

fn rezip(path: &Path, out: &Path, change: impl Fn(&mut Vec<(String, Vec<u8>)>)) {
    use std::io::{Read, Write};
    let mut archive = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    let mut entries: Vec<(String, Vec<u8>)> = (0..archive.len())
        .map(|index| {
            let mut entry = archive.by_index(index).unwrap();
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            (entry.name().unwrap().into_owned(), data)
        })
        .collect();
    change(&mut entries);
    let mut writer = zip::ZipWriter::new(fs::File::create(out).unwrap());
    for (name, data) in &entries {
        writer
            .start_file(name.as_str(), zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(data).unwrap();
    }
    writer.finish().unwrap();
}

async fn counts(library: &Library) -> (i64, i64) {
    let pool = library.database().reader();
    let documents: i64 = sqlx::query_scalar("SELECT count(*) FROM documents")
        .fetch_one(pool)
        .await
        .unwrap();
    let media: i64 = sqlx::query_scalar("SELECT count(*) FROM media")
        .fetch_one(pool)
        .await
        .unwrap();
    (documents, media)
}

#[tokio::test]
async fn a_package_travels_with_its_media_and_a_changed_one_is_refused() {
    let dir = common::temp_dir("pw-export-");
    let source = create(&dir.path().join("quelle")).await;
    let image = import_svg(&source, "karte.svg").await;
    let mut file = pwrite::new_file(
        &Uuid::nil().to_string(),
        "Reisebericht",
        "2026-11-11T10:00:00.000Z",
        "de",
        serde_json::json!({"type": "doc", "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": "Mit Karte"}]},
            {"type": "image", "attrs": {"src": format!("pwmedia://{image}"), "alt": "Karte"}}
        ]}),
    );
    file.tags = vec!["Reise".to_owned(), "Süden".to_owned()];
    let bytes = pwrite::to_bytes(&file);
    let out = dir.path().join("pakete");
    fs::create_dir_all(&out).unwrap();
    let package = out.join("Reisebericht.pwritepack");
    assert_eq!(
        source
            .exports()
            .export_pack(&bytes, &package)
            .await
            .unwrap(),
        1
    );
    assert!(!out.join("Reisebericht.pwritepack.part").exists());
    source.close().await;

    let target = create(&dir.path().join("ziel")).await;
    let imported = pack::import_pack(
        &package,
        &target.media(),
        &target.documents(),
        &target.structure(),
    )
    .await
    .unwrap();
    assert_eq!((imported.imported, imported.reused), (1, 0));
    assert_eq!(imported.title, "Reisebericht");
    let new_id = Uuid::try_parse(&imported.document_id).unwrap();
    let media = target.media().list().await.unwrap();
    assert_eq!(media.len(), 1);
    let (_, content) = target.documents().read(new_id).await.unwrap();
    let text = String::from_utf8(content).unwrap();
    assert!(
        text.contains(&format!("pwmedia://{}", media[0].id)),
        "{text}"
    );
    assert!(!text.contains(&image.to_string()));
    // Again: the medium is used, a second document comes.
    let again = pack::import_pack(
        &package,
        &target.media(),
        &target.documents(),
        &target.structure(),
    )
    .await
    .unwrap();
    assert_eq!((again.imported, again.reused), (0, 1));
    assert_eq!(counts(&target).await, (2, 1));
    // Both documents carry the tags of the package, which exist once.
    let names: Vec<String> = target
        .structure()
        .tags()
        .await
        .unwrap()
        .into_iter()
        .map(|tag| tag.name)
        .collect();
    assert_eq!(names, ["Reise", "Süden"]);
    let tagged: i64 = sqlx::query_scalar("SELECT count(*) FROM document_tags")
        .fetch_one(target.database().reader())
        .await
        .unwrap();
    assert_eq!(tagged, 4);

    let medium_entry = format!("media/{image}.svg");
    let cases: Vec<(&str, Box<Change>)> = vec![
        (
            "changed medium",
            Box::new(|entries: &mut Vec<(String, Vec<u8>)>| {
                entries
                    .iter_mut()
                    .find(|(name, _)| name.starts_with("media/"))
                    .unwrap()
                    .1
                    .push(b' ');
            }),
        ),
        (
            "changed document",
            Box::new(|entries: &mut Vec<(String, Vec<u8>)>| {
                entries
                    .iter_mut()
                    .find(|(name, _)| name == "document.pwrite")
                    .unwrap()
                    .1
                    .push(b' ');
            }),
        ),
        (
            "extra entry",
            Box::new(|entries: &mut Vec<(String, Vec<u8>)>| {
                entries.push((format!("media/{}.png", Uuid::new_v4()), b"x".to_vec()));
            }),
        ),
        (
            "path out",
            Box::new(|entries: &mut Vec<(String, Vec<u8>)>| {
                entries.push(("../boese.pwrite".to_owned(), b"x".to_vec()));
            }),
        ),
        (
            "no manifest",
            Box::new(|entries: &mut Vec<(String, Vec<u8>)>| {
                entries.retain(|(name, _)| name != "manifest.json");
            }),
        ),
    ];
    for (index, (what, change)) in cases.iter().enumerate() {
        let changed = out.join(format!("fall-{index}.pwritepack"));
        rezip(&package, &changed, change);
        let result = pack::import_pack(
            &changed,
            &target.media(),
            &target.documents(),
            &target.structure(),
        )
        .await;
        assert!(result.is_err(), "{what} was imported");
        assert_eq!(counts(&target).await, (2, 1), "{what} left something");
    }
    // A program disguised as a picture, checksums matching: the type check
    // refuses it and nothing stays.
    let disguised = out.join("getarnt.pwritepack");
    rezip(&package, &disguised, |entries| {
        let program = b"MZ\x90\x00 kein Bild".to_vec();
        let sha = project_write_lib::services::documents::sha256_hex(&program);
        let size = program.len();
        entries
            .iter_mut()
            .find(|(name, _)| name.starts_with("media/"))
            .unwrap()
            .1 = program;
        let manifest = entries
            .iter_mut()
            .find(|(name, _)| name == "manifest.json")
            .unwrap();
        let mut json: serde_json::Value = serde_json::from_slice(&manifest.1).unwrap();
        json["media"][0]["sha256"] = serde_json::Value::from(sha);
        json["media"][0]["size"] = serde_json::Value::from(size);
        manifest.1 = serde_json::to_vec(&json).unwrap();
    });
    assert!(
        pack::import_pack(
            &disguised,
            &target.media(),
            &target.documents(),
            &target.structure()
        )
        .await
        .is_err()
    );
    assert_eq!(counts(&target).await, (2, 1));
    let _ = medium_entry;
    let tmp_left: Vec<_> = fs::read_dir(dir.path().join("ziel/tmp"))
        .map(|entries| entries.filter_map(Result::ok).collect())
        .unwrap_or_default();
    assert!(tmp_left.is_empty(), "{tmp_left:?}");
    target.close().await;
}

/// A package with one medium per entry of `media` (bytes put together from
/// a head and a tail), as [`pack::export_pack`] writes it. `deflated`: the
/// media are compressed, as nobody but a forger does.
fn write_pack(file: &Path, media: &[(Vec<u8>, Vec<u8>)], deflated: bool) {
    use std::io::Write as _;
    let document = pwrite::to_bytes(&pwrite::new_file(
        &Uuid::new_v4().to_string(),
        "Fotoalbum",
        "2026-12-25T10:00:00.000Z",
        "de-DE",
        pwrite::empty_content(),
    ));
    let sha = project_write_lib::services::documents::sha256_hex;
    let entries: Vec<(Uuid, Vec<u8>)> = media
        .iter()
        .map(|(head, tail)| (Uuid::new_v4(), [head.as_slice(), tail].concat()))
        .collect();
    let manifest = serde_json::json!({
        "format": "pwritepack", "formatVersion": 1, "appVersion": "0.1.0", "title": "Fotoalbum",
        "documentSha256": sha(&document),
        "media": entries.iter().map(|(id, data)| serde_json::json!({
            "id": id, "path": format!("media/{id}.png"), "size": data.len(), "sha256": sha(data),
            "originalName": "Foto.png", "mimeType": "image/png",
        })).collect::<Vec<_>>(),
    });
    let mut zip = zip::ZipWriter::new(fs::File::create(file).unwrap());
    let packed = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let stored = packed.compression_method(zip::CompressionMethod::Stored);
    zip.start_file("manifest.json", packed).unwrap();
    zip.write_all(manifest.to_string().as_bytes()).unwrap();
    zip.start_file("document.pwrite", packed).unwrap();
    zip.write_all(&document).unwrap();
    for (id, data) in &entries {
        zip.start_file(
            format!("media/{id}.png"),
            if deflated { packed } else { stored },
        )
        .unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap();
}

/// A picture of 2 × 2 pixels; bytes after its end belong to the file.
fn small_png() -> Vec<u8> {
    let mut png = Vec::new();
    image::RgbImage::new(2, 2)
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .unwrap();
    png
}

#[tokio::test]
async fn a_small_package_that_unpacks_to_a_gigabyte_is_refused() {
    let dir = common::temp_dir("pw-pack-");
    let library = create(&dir.path().join("lib")).await;
    let file = dir.path().join("bombe.pwritepack");
    // Each a valid picture of nearly 100 MiB, together 1 MB on disk.
    let media: Vec<_> = (0..10u8)
        .map(|index| (small_png(), vec![index; 99 * 1024 * 1024]))
        .collect();
    write_pack(&file, &media, true);
    drop(media);
    assert!(fs::metadata(&file).unwrap().len() < 2 * 1024 * 1024);
    let result = pack::import_pack(
        &file,
        &library.media(),
        &library.documents(),
        &library.structure(),
    )
    .await;
    assert!(
        matches!(result, Err(pack::PackError::Refused(_))),
        "{result:?}"
    );
    assert_eq!(library.media().list().await.unwrap().len(), 0);
    let left: Vec<_> = fs::read_dir(dir.path().join("lib/tmp"))
        .map(|entries| entries.filter_map(Result::ok).collect())
        .unwrap_or_default();
    assert!(left.is_empty(), "{left:?}");
    library.close().await;
}

#[tokio::test]
async fn a_package_with_many_large_photos_is_imported() {
    let dir = common::temp_dir("pw-pack-");
    let library = create(&dir.path().join("lib")).await;
    let file = dir.path().join("Fotoalbum.pwritepack");
    // 40 photos of 8 MiB that do not compress (xorshift).
    let mut state = 0x9e37_79b9_7f4a_7c15u64;
    let media: Vec<_> = (0..40)
        .map(|_| {
            let mut noise = Vec::with_capacity(8 * 1024 * 1024);
            while noise.len() < 8 * 1024 * 1024 {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                noise.extend_from_slice(&state.to_le_bytes());
            }
            (small_png(), noise)
        })
        .collect();
    write_pack(&file, &media, false);
    drop(media);
    let outcome = pack::import_pack(
        &file,
        &library.media(),
        &library.documents(),
        &library.structure(),
    )
    .await
    .unwrap();
    assert_eq!((outcome.imported, outcome.reused), (40, 0));

    // The backup of such a library passes its own check.
    let folder = dir.path().join("backups");
    fs::create_dir_all(&folder).unwrap();
    let outcome = library
        .backups()
        .create(&folder, Default::default(), |_| {})
        .await
        .unwrap();
    backup::check(&outcome.path, dir.path(), None, std::sync::Arc::new(|_| {}))
        .await
        .unwrap();
    library.close().await;
}

/// Review of phase 24 (R2-5): a picture whose file cannot be read is left out
/// of an export, and the outcome names it.
#[tokio::test]
async fn an_export_names_a_picture_it_leaves_out() {
    let dir = common::temp_dir("pw-export-");
    let root = dir.path().join("lib");
    let library = create(&root).await;
    let image = import_svg(&library, "Karte.svg").await;
    let text = format!("Bild: ![Karte](pwmedia://{image})\n");
    let meta = library
        .documents()
        .create("Reise", DocumentFormat::Md, text.as_bytes())
        .await
        .unwrap();
    let mut folders = vec![root.join("media")];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let entry = entry.unwrap().path();
            if entry.is_dir() {
                folders.push(entry);
            } else {
                fs::remove_file(entry).unwrap();
            }
        }
    }
    let out = dir.path().join("aus");
    fs::create_dir_all(&out).unwrap();
    let outcome = library
        .exports()
        .export_document(meta.id, &text, DocumentFormat::Md, &out.join("Reise.md"))
        .await;
    library.close().await;
    assert_eq!(outcome.unwrap().missing_media, ["Karte"]);
}
