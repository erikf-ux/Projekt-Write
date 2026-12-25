//! The text of PDFs and Office files for the search (Phase 18, ADR 0038).
//!
//! * DOCX, XLSX and PPTX are read here: from the ZIP archive only the XML
//!   parts that hold text, each up to [`MAX_PART_BYTES`], and from the XML
//!   only the text elements. The reader knows the five predefined entities
//!   and character references, no DTD and no external entity, and runs
//!   nothing (master prompt, section 17; deviation confirmed in ADR 0038).
//! * PDFs are read by the interface with PDF.js, which parses them for the
//!   PDF view anyway; it sends the text of each page, checked here.
//! * Media never change, so each is read once per reader version.

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

use super::{MAX_PAGES, MediaError, MediaKind, MediaLibrary, MediaType, relative_path};
use crate::database::media_text::{self as rows, TextState};
use crate::services::search::query::is_invisible;

/// Version of the Office reader; a higher one reads every Office file again.
pub const OFFICE_READER: i64 = 2;
/// Version of the PDF reader (PDF.js in the interface, `pdfText.ts`).
pub const PDF_READER: i64 = 2;
/// Characters of one medium in the search index at most.
pub const MAX_TEXT_CHARS: usize = 1_000_000;
/// Uncompressed bytes of one XML part at most.
pub const MAX_PART_BYTES: u64 = 64 * 1024 * 1024;
/// Uncompressed bytes of all parts of one file at most.
const MAX_FILE_PARTS_BYTES: u64 = 256 * 1024 * 1024;
/// Office files read before their text is stored.
const OFFICE_BATCH: i64 = 20;
/// PDFs named per request of the interface at most.
pub const MAX_PENDING: u32 = 100;

/// PDFs whose text the interface still has to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PendingPdfs {
    /// The first of them, oldest import first.
    pub ids: Vec<String>,
    /// All of them.
    pub total: u32,
}

/// One page of the text of a medium.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaTextPage {
    pub page: u32,
    pub text: String,
}

/// Why an Office file gave no text.
#[derive(Debug, thiserror::Error)]
pub enum OfficeTextError {
    #[error("file: {0}")]
    Io(#[from] io::Error),
    #[error("archive: {0}")]
    Archive(#[from] zip::result::ZipError),
    #[error("part {0} is larger than the limit")]
    TooLarge(String),
    #[error("part {0} is not UTF-8")]
    NotUtf8(String),
}

/// How the text of one kind of XML part is found.
struct Rules {
    /// Local names of elements whose content is text.
    text: &'static [&'static str],
    /// Local names of elements that end a line.
    lines: &'static [&'static str],
    /// Local names of empty elements that stand for a line break.
    breaks: &'static [&'static str],
    /// Local names of empty elements that stand for a tab.
    tabs: &'static [&'static str],
    /// Local names of elements whose content is ignored.
    skip: &'static [&'static str],
    /// If set, text counts only inside elements of this local name.
    within: Option<&'static str>,
}

const WORD: Rules = Rules {
    text: &["t"],
    lines: &["p"],
    breaks: &["br", "cr"],
    tabs: &["tab"],
    skip: &[],
    within: None,
};
const SLIDE: Rules = Rules {
    text: &["t"],
    lines: &["p"],
    breaks: &["br"],
    tabs: &[],
    skip: &[],
    within: None,
};
const SHARED_STRINGS: Rules = Rules {
    text: &["t"],
    lines: &["si"],
    breaks: &[],
    tabs: &[],
    // Phonetic readings of East Asian text.
    skip: &["rPh"],
    within: None,
};
const SHEET: Rules = Rules {
    text: &["t"],
    lines: &["is"],
    breaks: &[],
    tabs: &[],
    skip: &["rPh"],
    within: Some("is"),
};

/// Text of an Office file, page by page (one page for DOCX and XLSX, one
/// per slide for PPTX). Pages may be empty.
pub fn read_office(path: &Path, media_type: MediaType) -> Result<Vec<String>, OfficeTextError> {
    let mut archive = zip::ZipArchive::new(File::open(path)?)?;
    let names: Vec<String> = archive
        .file_names()
        .filter_map(|name| name.ok().map(|name| name.into_owned()))
        .collect();
    let mut budget = MAX_FILE_PARTS_BYTES;
    let mut part = |name: &str, rules: &Rules| -> Result<String, OfficeTextError> {
        let entry = archive.by_name(name)?;
        let limit = MAX_PART_BYTES.min(budget);
        let mut bytes = Vec::new();
        entry.take(limit + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > limit {
            return Err(OfficeTextError::TooLarge(name.to_owned()));
        }
        budget -= bytes.len() as u64;
        let xml =
            std::str::from_utf8(&bytes).map_err(|_| OfficeTextError::NotUtf8(name.to_owned()))?;
        Ok(xml_text(xml, rules))
    };
    match media_type {
        MediaType::Docx => Ok(vec![part("word/document.xml", &WORD)?]),
        MediaType::Pptx => {
            let mut slides: Vec<(u32, &String)> = names
                .iter()
                .filter_map(|name| numbered(name, "ppt/slides/slide", ".xml").map(|n| (n, name)))
                .collect();
            slides.sort_unstable();
            slides.truncate(usize::try_from(MAX_PAGES).unwrap_or(usize::MAX));
            slides
                .into_iter()
                .map(|(_, name)| part(name, &SLIDE))
                .collect()
        }
        MediaType::Xlsx => {
            let mut text = String::new();
            if names.iter().any(|name| name == "xl/sharedStrings.xml") {
                text.push_str(&part("xl/sharedStrings.xml", &SHARED_STRINGS)?);
            }
            let mut sheets: Vec<(u32, &String)> = names
                .iter()
                .filter_map(|name| numbered(name, "xl/worksheets/sheet", ".xml").map(|n| (n, name)))
                .collect();
            sheets.sort_unstable();
            for (_, name) in sheets {
                let inline = part(name, &SHEET)?;
                if !inline.is_empty() {
                    if !text.is_empty() {
                        text.push('\n');
                    }
                    text.push_str(&inline);
                }
            }
            Ok(vec![text])
        }
        _ => Ok(Vec::new()),
    }
}

/// The number in `<prefix><n><suffix>`.
fn numbered(name: &str, prefix: &str, suffix: &str) -> Option<u32> {
    let digits = name.strip_prefix(prefix)?.strip_suffix(suffix)?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// The local name of a qualified XML name (`w:t` → `t`).
fn local(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, local)| local)
}

/// The text of an XML part by `rules`. Markup that is not an element
/// (comments, processing instructions, a DOCTYPE) is passed over without
/// being interpreted.
fn xml_text(xml: &str, rules: &Rules) -> String {
    let mut out = String::new();
    let mut text_depth = 0usize;
    let mut skip_depth = 0usize;
    let mut within_depth = 0usize;
    let counts = |text_depth: usize, skip_depth: usize, within_depth: usize| {
        text_depth > 0 && skip_depth == 0 && (rules.within.is_none() || within_depth > 0)
    };
    let mut rest = xml;
    while let Some(start) = rest.find('<') {
        if counts(text_depth, skip_depth, within_depth) {
            decode_into(&rest[..start], &mut out);
        }
        rest = &rest[start..];
        if let Some(after) = rest.strip_prefix("<!--") {
            rest = after.find("-->").map_or("", |end| &after[end + 3..]);
            continue;
        }
        if let Some(after) = rest.strip_prefix("<![CDATA[") {
            let end = after.find("]]>").unwrap_or(after.len());
            if counts(text_depth, skip_depth, within_depth) {
                out.push_str(&after[..end]);
            }
            rest = after.get(end + 3..).unwrap_or("");
            continue;
        }
        if rest.starts_with("<?") || rest.starts_with("<!") {
            rest = rest.find('>').map_or("", |end| &rest[end + 1..]);
            continue;
        }
        // An element tag; quoted attribute values may hold '>'.
        let Some(end) = tag_end(rest) else { break };
        let tag = &rest[1..end];
        rest = &rest[end + 1..];
        let closing = tag.starts_with('/');
        let empty = tag.ends_with('/');
        let body = tag.trim_start_matches('/').trim_end_matches('/');
        let name = local(body.split(|c: char| c.is_whitespace()).next().unwrap_or(""));
        if closing {
            if rules.text.contains(&name) {
                text_depth = text_depth.saturating_sub(1);
            }
            if rules.skip.contains(&name) {
                skip_depth = skip_depth.saturating_sub(1);
            }
            if rules.within == Some(name) {
                within_depth = within_depth.saturating_sub(1);
            }
            if rules.lines.contains(&name) && !out.is_empty() && !out.ends_with('\n') {
                out.push('\n');
            }
        } else if empty {
            if skip_depth == 0 && (rules.within.is_none() || within_depth > 0) {
                if rules.breaks.contains(&name) {
                    out.push('\n');
                } else if rules.tabs.contains(&name) {
                    out.push('\t');
                } else if name == "noBreakHyphen" {
                    // Word keeps "E-Mail" together with an element of its own.
                    out.push('-');
                }
            }
        } else {
            if rules.text.contains(&name) {
                text_depth += 1;
            }
            if rules.skip.contains(&name) {
                skip_depth += 1;
            }
            if rules.within == Some(name) {
                within_depth += 1;
            }
        }
    }
    out.trim_end().to_owned()
}

/// Index of the '>' that ends the tag at the start of `rest`.
fn tag_end(rest: &str) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (index, byte) in rest.bytes().enumerate() {
        match (quote, byte) {
            (Some(q), b) if b == q => quote = None,
            (Some(_), _) => {}
            (None, b'"' | b'\'') => quote = Some(byte),
            (None, b'>') => return Some(index),
            _ => {}
        }
    }
    None
}

/// Appends `text` with the predefined entities and character references
/// replaced; anything else stays as written.
fn decode_into(text: &str, out: &mut String) {
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        // No further than a reference is long: searching the whole rest for
        // each `&` of a text without `;` takes minutes for a few megabytes.
        let end = rest.bytes().take(13).position(|byte| byte == b';');
        let decoded = end.and_then(|end| {
            let entity = &rest[1..end];
            let character = match entity {
                "lt" => Some('<'),
                "gt" => Some('>'),
                "amp" => Some('&'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                _ => entity
                    .strip_prefix("#x")
                    .or_else(|| entity.strip_prefix("#X"))
                    .map(|hex| u32::from_str_radix(hex, 16))
                    .or_else(|| entity.strip_prefix('#').map(str::parse::<u32>))
                    .and_then(Result::ok)
                    .and_then(char::from_u32),
            };
            character.map(|c| (c, end))
        });
        match decoded {
            Some((character, end)) => {
                out.push(character);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
}

/// Pages ready to store: control characters other than line breaks and
/// tabs and characters without width (soft hyphens) removed, blank pages left out, at most [`MAX_TEXT_CHARS`] in all.
/// Returns the pages (numbered from 1), whether text was cut off, and the
/// state.
pub fn prepare_pages(pages: &[String]) -> (Vec<(i64, String)>, bool, TextState) {
    let mut kept = Vec::new();
    let mut remaining = MAX_TEXT_CHARS;
    let mut truncated = false;
    for (index, page) in pages.iter().enumerate() {
        let clean: String = page
            .chars()
            .filter(|c| (!c.is_control() || *c == '\n' || *c == '\t') && !is_invisible(*c))
            .collect();
        let clean = clean.trim();
        if clean.is_empty() {
            continue;
        }
        if remaining == 0 {
            truncated = true;
            break;
        }
        let count = clean.chars().count();
        let text: String = if count > remaining {
            truncated = true;
            clean.chars().take(remaining).collect()
        } else {
            clean.to_owned()
        };
        remaining -= text.chars().count();
        let number = i64::try_from(index + 1).unwrap_or(i64::MAX);
        kept.push((number, text));
    }
    let state = if kept.is_empty() {
        TextState::Empty
    } else {
        TextState::Text
    };
    (kept, truncated, state)
}

impl MediaLibrary {
    /// Reads the text of every Office file that lacks it, in groups; the
    /// write lock is held only while a group is stored. Returns how many
    /// files were read.
    pub async fn read_office_texts(&self) -> Result<usize, MediaError> {
        let mut read = 0;
        loop {
            let pending = rows::pending(
                self.database.reader(),
                MediaKind::Attachment.as_str(),
                OFFICE_READER,
                OFFICE_BATCH,
            )
            .await?;
            if pending.is_empty() {
                return Ok(read);
            }
            let mut outcomes = Vec::with_capacity(pending.len());
            for medium in pending {
                let outcome = match MediaType::from_mime_type(&medium.mime_type) {
                    Some(media_type) => {
                        let path = self.root.resolve_file(&relative_path(
                            MediaKind::Attachment,
                            &medium.id,
                            &medium.extension,
                        ));
                        match path {
                            Ok(path) => {
                                tokio::task::spawn_blocking(move || read_office(&path, media_type))
                                    .await
                                    .unwrap_or_else(|error| {
                                        Err(OfficeTextError::Io(io::Error::other(error)))
                                    })
                            }
                            Err(error) => Err(OfficeTextError::Io(io::Error::other(error))),
                        }
                    }
                    None => Ok(Vec::new()),
                };
                if let Err(error) = &outcome {
                    log::warn!("text of medium {} not read: {error}", medium.id);
                }
                outcomes.push((medium.id, outcome.ok()));
            }
            let read_at = self.generators.now().to_iso();
            let _guard = self.write_lock.lock().await;
            let mut transaction = self.database.writer().begin().await?;
            for (id, pages) in &outcomes {
                let (pages, truncated, state) = match pages {
                    Some(pages) => prepare_pages(pages),
                    None => (Vec::new(), false, TextState::Failed),
                };
                rows::store(
                    &mut transaction,
                    id,
                    state,
                    OFFICE_READER,
                    truncated,
                    &pages,
                    &read_at,
                )
                .await?;
            }
            transaction.commit().await?;
            read += outcomes.len();
        }
    }

    /// PDFs whose text the interface still has to read.
    pub async fn pending_pdf_texts(&self, limit: u32) -> Result<PendingPdfs, MediaError> {
        let kind = MediaKind::Pdf.as_str();
        let reader = self.database.reader();
        let pending = rows::pending(
            reader,
            kind,
            PDF_READER,
            i64::from(limit.clamp(1, MAX_PENDING)),
        )
        .await?;
        let total = rows::count_pending(reader, kind, PDF_READER).await?;
        Ok(PendingPdfs {
            ids: pending.into_iter().map(|medium| medium.id).collect(),
            total: u32::try_from(total).unwrap_or(u32::MAX),
        })
    }

    /// Stores the text the interface read from a PDF, page by page; `None`
    /// if PDF.js could not read it.
    pub async fn store_pdf_text(
        &self,
        id: Uuid,
        pages: Option<Vec<String>>,
    ) -> Result<(), MediaError> {
        if pages
            .as_ref()
            .is_some_and(|pages| usize::try_from(MAX_PAGES).is_ok_and(|max| pages.len() > max))
        {
            return Err(MediaError::InvalidValue("page count"));
        }
        let (pages, truncated, state) = match &pages {
            Some(pages) => prepare_pages(pages),
            None => (Vec::new(), false, TextState::Failed),
        };
        let read_at = self.generators.now().to_iso();
        let _guard = self.write_lock.lock().await;
        let row = self.row(id).await?;
        if row.kind != MediaKind::Pdf.as_str() {
            return Err(MediaError::InvalidValue("not a PDF"));
        }
        let mut transaction = self.database.writer().begin().await?;
        rows::store(
            &mut transaction,
            &row.id,
            state,
            PDF_READER,
            truncated,
            &pages,
            &read_at,
        )
        .await?;
        transaction.commit().await?;
        Ok(())
    }

    /// The pages of a medium that have text.
    pub async fn text_pages(&self, id: Uuid) -> Result<Vec<MediaTextPage>, MediaError> {
        let row = self.row(id).await?;
        Ok(rows::pages(self.database.reader(), &row.id)
            .await?
            .into_iter()
            .map(|(page, text)| MediaTextPage {
                page: u32::try_from(page).unwrap_or(0),
                text,
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn word_text_keeps_paragraphs_tabs_and_breaks() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="x"><w:body>
<w:p><w:r><w:t>Sehr geehrter</w:t></w:r><w:r><w:t xml:space="preserve"> Herr Müller,</w:t></w:r></w:p>
<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C &amp; D &lt;E&gt; &#x263A; &#65;</w:t></w:r></w:p>
<w:p><w:r><w:instrText>PAGE</w:instrText><w:delText>alt</w:delText></w:r></w:p>
</w:body></w:document>"#;
        assert_eq!(
            xml_text(xml, &WORD),
            "Sehr geehrter Herr Müller,\nA\tB\nC & D <E> ☺ A"
        );
    }

    #[test]
    fn word_keeps_hyphens_that_do_not_break() {
        let xml = "<w:p><w:r><w:t>E</w:t><w:noBreakHyphen/><w:t>Mail</w:t></w:r></w:p>";
        assert_eq!(xml_text(xml, &WORD), "E-Mail");
    }

    #[test]
    fn no_dtd_and_no_entity_of_its_own() {
        let xml = r#"<?xml version="1.0"?><!DOCTYPE w [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]>
<w:document><!-- <w:t>Kommentar</w:t> --><w:p><w:t>x &b; y &unknown z</w:t></w:p>
<w:p><w:t><![CDATA[<roh>]]></w:t></w:p></w:document>"#;
        assert_eq!(xml_text(xml, &WORD), "x &b; y &unknown z\n<roh>");
    }

    #[test]
    fn attribute_values_may_hold_angle_brackets() {
        let xml = r#"<a:p><a:r><a:rPr alt="a > b"/><a:t>Folie</a:t></a:r><a:br/><a:r><a:t>zwei</a:t></a:r></a:p>"#;
        assert_eq!(xml_text(xml, &SLIDE), "Folie\nzwei");
    }

    #[test]
    fn workbook_strings_skip_phonetic_readings_and_numbers() {
        let shared = r#"<sst><si><t>Umsatz</t></si><si><r><t>Q</t></r><r><t>1</t></r><rPh><t>きゅー</t></rPh></si></sst>"#;
        assert_eq!(xml_text(shared, &SHARED_STRINGS), "Umsatz\nQ1");
        let sheet = r#"<worksheet><sheetData><row><c><v>42</v></c><c t="inlineStr"><is><t>Notiz</t></is></c></row></sheetData></worksheet>"#;
        assert_eq!(xml_text(sheet, &SHEET), "Notiz");
    }

    #[test]
    fn numbered_parts_only() {
        assert_eq!(
            numbered("ppt/slides/slide12.xml", "ppt/slides/slide", ".xml"),
            Some(12)
        );
        assert_eq!(
            numbered("ppt/slides/slideLayout1.xml", "ppt/slides/slide", ".xml"),
            None
        );
        assert_eq!(
            numbered(
                "ppt/slides/_rels/slide1.xml.rels",
                "ppt/slides/slide",
                ".xml"
            ),
            None
        );
    }

    #[test]
    fn pages_are_cleaned_numbered_and_limited() {
        let pages = vec![
            "  Seite\u{0}\u{ad}eins  ".to_owned(),
            "   ".to_owned(),
            "drei\r\nund\tmehr".to_owned(),
        ];
        let (kept, truncated, state) = prepare_pages(&pages);
        assert_eq!(
            kept,
            [
                (1, "Seiteeins".to_owned()),
                (3, "drei\nund\tmehr".to_owned())
            ]
        );
        assert!(!truncated);
        assert_eq!(state, TextState::Text);

        let long = vec![
            "a".repeat(MAX_TEXT_CHARS - 2),
            "bcd".to_owned(),
            "e".to_owned(),
        ];
        let (kept, truncated, _) = prepare_pages(&long);
        assert!(truncated);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[1], (2, "bc".to_owned()));

        let (kept, _, state) = prepare_pages(&["".to_owned()]);
        assert!(kept.is_empty());
        assert_eq!(state, TextState::Empty);
    }

    #[test]
    fn references_are_decoded_and_the_rest_stays() {
        let decode = |text: &str| {
            let mut out = String::new();
            decode_into(text, &mut out);
            out
        };
        assert_eq!(
            decode("a &lt;b&gt; &amp;&#228;&#xE4; & ä; &nbsp; &äöüäöüäöü;"),
            "a <b> &ää & ä; &nbsp; &äöüäöüäöü;"
        );
    }

    #[test]
    fn many_ampersands_are_read_in_linear_time() {
        let started = std::time::Instant::now();
        let mut out = String::new();
        decode_into(&"&".repeat(2_000_000), &mut out);
        assert_eq!(out.len(), 2_000_000);
        // Well under a second; a search of the whole rest took 95 seconds.
        assert!(started.elapsed().as_secs() < 10, "{:?}", started.elapsed());
    }
}
