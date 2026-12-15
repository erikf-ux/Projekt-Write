//! Rich text of the reference library (Phase 19, ADR 0039): the content of
//! a `.pwrite` document, an editor document of format version 4
//! (`docs/pwrite-format.md`). It uses every node and mark of the format in
//! about the shares of the generated Markdown, the media of the library and
//! internal links to earlier documents.
//!
//! The content is a pure function of the generator's state, so a fixture
//! (`tests/fixtures/reference-pwrite.json`) can pin it and Vitest can check
//! it against the editor's schema.

use std::collections::BTreeSet;

use serde_json::{Value, json};
use uuid::Uuid;

use super::{Rng, paragraph, sentence};

/// A medium or document the text can refer to.
#[derive(Debug, Clone)]
pub struct Target {
    pub id: Uuid,
    pub title: String,
    /// Pages of a PDF; 0 for anything else.
    pub pages: usize,
}

/// What a generated text refers to: media uses as `document_media` stores
/// them (id, page; 0 for the whole medium) and linked documents.
#[derive(Debug, Default)]
pub struct Refers {
    pub media: BTreeSet<(Uuid, usize)>,
    pub links: BTreeSet<Uuid>,
}

/// English phrases for the mark `lang` (section 14).
const ENGLISH: &[&str] = &[
    "for example",
    "work in progress",
    "see also",
    "the library",
    "draft only",
    "as soon as possible",
];

const MARKS: &[&str] = &["bold", "italic", "underline", "strike", "code"];

fn text(value: &str) -> Value {
    json!({ "type": "text", "text": value })
}

fn marked(value: &str, marks: Value) -> Value {
    json!({ "type": "text", "text": value, "marks": marks })
}

fn para(inline: Vec<Value>) -> Value {
    if inline.is_empty() {
        json!({ "type": "paragraph" })
    } else {
        json!({ "type": "paragraph", "content": inline })
    }
}

/// Inline content of one paragraph of prose: plain text with now and then
/// a marked word, a web link, an English phrase or a line break.
fn inline(rng: &mut Rng, prose: &str) -> Vec<Value> {
    let words: Vec<&str> = prose.split(' ').filter(|w| !w.is_empty()).collect();
    if words.len() < 3 {
        return vec![text(prose)];
    }
    let mut out = Vec::new();
    let mut plain = String::new();
    let flush = |plain: &mut String, out: &mut Vec<Value>| {
        if !plain.is_empty() {
            out.push(text(plain));
            plain.clear();
        }
    };
    // At most one special word, never the first (it starts the sentence).
    let special = rng.chance(55).then(|| rng.range(1, words.len()));
    for (i, word) in words.iter().enumerate() {
        if i > 0 {
            plain.push(' ');
        }
        if Some(i) != special {
            plain.push_str(word);
            continue;
        }
        flush(&mut plain, &mut out);
        match rng.range(0, 10) {
            0..6 => {
                let mark = rng.pick(MARKS);
                out.push(marked(word, json!([{ "type": mark }])));
            }
            6 | 7 => out.push(marked(
                word,
                json!([{ "type": "link", "attrs": {
                    "href": format!("https://example.org/{}", rng.range(1, 1000)),
                    "title": null
                } }]),
            )),
            8 => {
                out.push(marked(
                    rng.pick(ENGLISH),
                    json!([{ "type": "lang", "attrs": { "lang": "en-GB" } }]),
                ));
                plain.push(' ');
                plain.push_str(word);
            }
            _ => {
                plain.push_str(word);
                flush(&mut plain, &mut out);
                out.push(json!({ "type": "hardBreak" }));
            }
        }
    }
    flush(&mut plain, &mut out);
    out
}

fn item(kind: &str, content: Value) -> Value {
    json!({ "type": kind, "content": [content] })
}

fn table(rng: &mut Rng, words: &mut usize) -> Value {
    let cell =
        |kind: &str, value: String| json!({ "type": kind, "content": [para(vec![text(&value)])] });
    let header: Vec<Value> = ["Begriff", "Quelle", "Stand"]
        .iter()
        .map(|h| cell("tableHeader", (*h).to_owned()))
        .collect();
    let mut rows = vec![json!({ "type": "tableRow", "content": header })];
    for _ in 0..rng.range(2, 5) {
        let cells: Vec<Value> = (0..3)
            .map(|_| {
                let s = sentence(rng);
                *words += s.split_whitespace().count();
                cell("tableCell", s)
            })
            .collect();
        rows.push(json!({ "type": "tableRow", "content": cells }));
    }
    json!({ "type": "table", "content": rows })
}

/// One block of the body.
fn block(rng: &mut Rng, words: &mut usize) -> Value {
    match rng.range(0, 14) {
        0 => {
            let heading = sentence(rng);
            json!({
                "type": "heading",
                "attrs": { "level": rng.range(2, 4) },
                "content": [text(heading.trim_end_matches(['.', '?', '!']))]
            })
        }
        1 => {
            let items: Vec<Value> = (0..rng.range(2, 6))
                .map(|_| {
                    let s = sentence(rng);
                    *words += s.split_whitespace().count();
                    item("listItem", para(inline(rng, &s)))
                })
                .collect();
            json!({ "type": "bulletList", "content": items })
        }
        2 => {
            let kind = match rng.range(0, 10) {
                0 => json!("a"),
                1 => json!("i"),
                _ => Value::Null,
            };
            let items: Vec<Value> = (0..rng.range(2, 5))
                .map(|_| {
                    let s = sentence(rng);
                    *words += s.split_whitespace().count();
                    item("listItem", para(inline(rng, &s)))
                })
                .collect();
            json!({ "type": "orderedList", "attrs": { "start": 1, "type": kind }, "content": items })
        }
        3 => {
            let items: Vec<Value> = (0..rng.range(2, 4))
                .map(|_| {
                    let s = sentence(rng);
                    *words += s.split_whitespace().count();
                    json!({
                        "type": "taskItem",
                        "attrs": { "checked": rng.chance(50) },
                        "content": [para(vec![text(&s)])]
                    })
                })
                .collect();
            json!({ "type": "taskList", "content": items })
        }
        4 => {
            let quote = paragraph(rng, words);
            json!({ "type": "blockquote", "content": [para(inline(rng, &quote))] })
        }
        5 => json!({
            "type": "codeBlock",
            "attrs": { "language": "text" },
            "content": [text(&sentence(rng))]
        }),
        6 => json!({ "type": "horizontalRule" }),
        _ => {
            let prose = paragraph(rng, words);
            para(inline(rng, &prose))
        }
    }
}

/// A picture of the library in the text: one in eight documents, as in
/// the generated Markdown; some flow beside the text (format version 4).
fn picture(rng: &mut Rng, images: &[Target], refers: &mut Refers) -> Option<Value> {
    if images.is_empty() || !rng.chance(12) {
        return None;
    }
    let image = &images[rng.range(0, images.len())];
    refers.media.insert((image.id, 0));
    let align = match rng.range(0, 3) {
        0 => json!("left"),
        1 => json!("right"),
        _ => Value::Null,
    };
    let caption = if rng.chance(50) {
        json!(image.title)
    } else {
        Value::Null
    };
    let mut inline = vec![json!({
        "type": "image",
        "attrs": {
            "src": format!("pwmedia://{}", image.id.hyphenated()),
            "alt": format!("Abbildung: {}", image.title),
            "title": caption,
            "width": format!("{}%", rng.range(20, 61)),
            "align": align,
        }
    })];
    inline.push(text(&format!(" {}", sentence(rng))));
    Some(para(inline))
}

/// A reference to a PDF page: one in ten documents; some show pages.
fn pdf_reference(rng: &mut Rng, pdfs: &[Target], refers: &mut Refers) -> Option<Value> {
    if pdfs.is_empty() || !rng.chance(10) {
        return None;
    }
    let pdf = &pdfs[rng.range(0, pdfs.len())];
    let page = rng.range(1, pdf.pages.max(1) + 1);
    refers.media.insert((pdf.id, page));
    let (pages, width) = if rng.chance(30) {
        let shown = if page < pdf.pages {
            format!("{page}-{}", page + 1)
        } else {
            page.to_string()
        };
        (json!(shown), json!(format!("{}%", rng.range(40, 100))))
    } else {
        (Value::Null, Value::Null)
    };
    Some(para(vec![
        text("Siehe "),
        json!({
            "type": "pdfReference",
            "attrs": {
                "href": format!("pwmedia://{}#page={page}", pdf.id.hyphenated()),
                "text": format!("{}, Seite {page}", pdf.title),
                "pages": pages,
                "width": width,
            }
        }),
        text("."),
    ]))
}

/// Links to one to three earlier documents (`pwrite://<id>`), one document
/// in seven. Returns the chosen documents, also for Markdown.
pub fn pick_links<'a>(rng: &mut Rng, documents: &'a [Target]) -> Vec<&'a Target> {
    if documents.is_empty() || !rng.chance(14) {
        return Vec::new();
    }
    let mut chosen: Vec<&Target> = Vec::new();
    for _ in 0..rng.range(1, 4) {
        let target = &documents[rng.range(0, documents.len())];
        if !chosen.iter().any(|t| t.id == target.id) {
            chosen.push(target);
        }
    }
    chosen
}

fn see_also(targets: &[&Target]) -> Value {
    let mut inline = vec![text("Siehe auch ")];
    for (i, target) in targets.iter().enumerate() {
        if i > 0 {
            inline.push(text(", "));
        }
        inline.push(marked(
            &target.title,
            json!([{ "type": "link", "attrs": {
                "href": format!("pwrite://{}", target.id.hyphenated()),
                "title": null
            } }]),
        ));
    }
    inline.push(text("."));
    para(inline)
}

/// What a text can show or link: the media and the earlier documents.
pub struct Sources<'a> {
    pub images: &'a [Target],
    pub pdfs: &'a [Target],
    pub documents: &'a [Target],
}

/// The editor document of a `.pwrite` document of about `target` words.
pub fn content(
    rng: &mut Rng,
    references: &mut Rng,
    title: &str,
    target: usize,
    sources: &Sources<'_>,
    refers: &mut Refers,
) -> Value {
    let mut words = 0;
    let mut blocks = vec![json!({
        "type": "heading",
        "attrs": { "level": 1 },
        "content": [text(title)]
    })];
    if let Some(picture) = picture(references, sources.images, refers) {
        blocks.push(picture);
    }
    if rng.chance(5) {
        blocks.push(table(rng, &mut words));
    }
    while words < target {
        blocks.push(block(rng, &mut words));
    }
    if let Some(reference) = pdf_reference(references, sources.pdfs, refers) {
        blocks.push(reference);
    }
    let links = pick_links(references, sources.documents);
    if !links.is_empty() {
        refers.links.extend(links.iter().map(|t| t.id));
        blocks.push(see_also(&links));
    }
    json!({ "type": "doc", "content": blocks })
}
