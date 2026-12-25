//! The simple rules that work without the add-on (section 14): repeated
//! words, double spaces and a capital letter at the start of a sentence.
//!
//! - **Repeated word:** the same word twice, only white space between.
//!   Not flagged where the repetition is good grammar: German relative
//!   clauses (`die die Kinder`, `der der Frau`, `das das Kind`), `sie sie`;
//!   English `had had`, `that that`. With and without a capital these are
//!   two words (`Kennen Sie sie?`, `I think Will will come`), unless the
//!   first has its capital from the start of a sentence. There `Die die`
//!   can be right or wrong: only a hint, nothing is offered for removal.
//! - **Double space:** two or more spaces between words.
//! - **Sentence start:** the first word of a sentence (sentence
//!   segmentation with exceptions, `sentences.rs`) starts with a small
//!   letter. Not flagged: words with a capital inside (`iPhone`, `eBay`),
//!   sentences that start with masked text, a digit or a symbol, `a)`, and
//!   the start of a text that need not start a sentence (`TextStart`).

use std::ops::Range;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::dictionaries::base_language;
use super::engine::{FindingKind, RawFinding};
use super::sentences::{OPENERS, sentences};
use super::tokens::MASK;

/// What stands before a text that need not start with a capital.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TextStart {
    /// A paragraph that ends with a comma: after the salutation a German
    /// letter goes on with a small letter, an English one does not.
    Comma,
    /// The text goes on or is no sentence: after a colon, in a list or a
    /// table, in the middle of a paragraph.
    Fragment,
}

const GERMAN_REPEATABLE: &[&str] = &[
    "der", "die", "das", "den", "dem", "des", "sie", "ihr", "wir", "es",
];
const ENGLISH_REPEATABLE: &[&str] = &["had", "that", "is"];
/// Names that are verbs too: `Will will come`.
const ENGLISH_NAMES: &[&str] = &["will", "may"];

fn repeatable(language: &str) -> &'static [&'static str] {
    match base_language(language) {
        "de" => GERMAN_REPEATABLE,
        "en" => ENGLISH_REPEATABLE,
        _ => &[],
    }
}

/// Words with their byte ranges: runs of letters and digits.
fn plain_words(text: &str) -> Vec<(usize, usize)> {
    let mut words = Vec::new();
    let mut start = None;
    for (offset, c) in text
        .char_indices()
        .chain(std::iter::once((text.len(), ' ')))
    {
        let inside = c.is_alphanumeric() || c == '\'' || c == '’';
        match (start, inside) {
            (None, true) => start = Some(offset),
            (Some(s), false) => {
                words.push((s, offset));
                start = None;
            }
            _ => {}
        }
    }
    words
}

/// Whether the word at `at` may have its capital from its place: at the
/// start of a sentence or a quotation, after a colon.
fn opens_sentence(text: &str, at: usize, sentences: &[Range<usize>]) -> bool {
    let before = text[..at].trim_end();
    before.ends_with(':')
        || before.ends_with(OPENERS)
        || sentences.iter().any(|sentence| sentence.start == at)
}

fn repeated_words(
    text: &str,
    language: &str,
    sentences: &[Range<usize>],
    out: &mut Vec<RawFinding>,
) {
    let allowed = repeatable(language);
    let words = plain_words(text);
    for pair in words.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let gap = &text[a.1..b.0];
        if gap.is_empty() || !gap.chars().all(|c| c == ' ' || c == '\u{a0}') {
            continue;
        }
        let first = &text[a.0..a.1];
        let second = &text[b.0..b.1];
        let small = second.to_lowercase();
        if first.to_lowercase() != small || first.chars().any(|c| c.is_numeric()) {
            continue;
        }
        let same = first == second;
        // `die die Kinder` is grammar; `Das Das` at a sentence start is not.
        if same && allowed.contains(&second) || !same && !opens_sentence(text, a.0, sentences) {
            continue;
        }
        let either = !same
            && (allowed.contains(&small.as_str())
                || base_language(language) == "en" && ENGLISH_NAMES.contains(&small.as_str()));
        let (rule, replacements) = if either {
            ("doubleWordHint", Vec::new())
        } else {
            ("doubleWord", vec![String::new()])
        };
        out.push(RawFinding {
            start: a.1,
            end: b.1,
            kind: FindingKind::Grammar,
            rule: rule.to_owned(),
            message: None,
            replacements,
        });
    }
}

fn double_spaces(text: &str, out: &mut Vec<RawFinding>) {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b' ' {
            i += 1;
            continue;
        }
        let start = i;
        while i < bytes.len() && bytes[i] == b' ' {
            i += 1;
        }
        let between_words = start > 0 && i < bytes.len() && !text[..start].ends_with(['\n', '\t']);
        if i - start >= 2 && between_words {
            out.push(RawFinding {
                start,
                end: i,
                kind: FindingKind::Punctuation,
                rule: "doubleSpace".to_owned(),
                message: None,
                replacements: vec![" ".to_owned()],
            });
        }
    }
}

fn sentence_starts(text: &str, sentences: &[Range<usize>], out: &mut Vec<RawFinding>) {
    for range in sentences {
        let sentence = &text[range.clone()];
        let Some((offset, first)) = sentence.char_indices().find(|(_, c)| !OPENERS.contains(c))
        else {
            continue;
        };
        if first == MASK || !first.is_lowercase() {
            continue;
        }
        let word_end = sentence[offset..]
            .char_indices()
            .find(|&(_, c)| !c.is_alphabetic())
            .map_or(sentence.len(), |(o, _)| offset + o);
        let word = &sentence[offset..word_end];
        let rest = &sentence[word_end..];
        // `iPhone`, `eBay`; words running into a web address or code; `a)`.
        if word.chars().skip(1).any(char::is_uppercase)
            || rest.starts_with([MASK, '.', '@', '/', ':', '_'])
            || rest.chars().next().is_some_and(char::is_numeric)
            || rest.starts_with(')') && word.chars().count() == 1
        {
            continue;
        }
        let start = range.start + offset;
        let end = range.start + word_end;
        let mut chars = word.chars();
        let capital: String = chars
            .next()
            .map(|c| c.to_uppercase().chain(chars).collect())
            .unwrap_or_default();
        out.push(RawFinding {
            start,
            end,
            kind: FindingKind::Grammar,
            rule: "sentenceStart".to_owned(),
            message: None,
            replacements: vec![capital],
        });
    }
}

/// The findings of the simple rules, sorted by position. `start`: what
/// stands before a text that need not start a sentence.
pub fn check(text: &str, language: &str, start: Option<TextStart>) -> Vec<RawFinding> {
    let mut out = Vec::new();
    let sentences = sentences(text, language);
    repeated_words(text, language, &sentences, &mut out);
    double_spaces(text, &mut out);
    let goes_on = match start {
        None => false,
        Some(TextStart::Comma) => base_language(language) == "de",
        Some(TextStart::Fragment) => true,
    };
    let starts = sentences.get(usize::from(goes_on)..).unwrap_or_default();
    sentence_starts(text, starts, &mut out);
    out.sort_by_key(|f| (f.start, f.end));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(text: &str, language: &str) -> Vec<(String, String, Vec<String>)> {
        found_after(None, text, language)
    }

    fn found_after(
        start: Option<TextStart>,
        text: &str,
        language: &str,
    ) -> Vec<(String, String, Vec<String>)> {
        check(text, language, start)
            .into_iter()
            .map(|f| (f.rule, text[f.start..f.end].to_owned(), f.replacements))
            .collect()
    }

    #[test]
    fn a_repeated_word_is_flagged_and_its_repetition_offered_for_removal() {
        assert_eq!(
            found("Das ist ist gut.", "de-DE"),
            [(
                "doubleWord".to_owned(),
                " ist".to_owned(),
                vec![String::new()]
            )]
        );
        assert_eq!(found("Er sagte: Das Das war gut.", "de-DE").len(), 1);
    }

    #[test]
    fn grammatical_repetitions_stay() {
        for text in [
            "Die Frauen, die die Kinder betreuen, kommen.",
            "Der Mann, der der Frau hilft, geht.",
            "Ob sie sie kennt?",
            "Das Kind will, dass es es selbst versucht.",
            "Er sagte, ist, ist.",
            "Seite 12 12 Mal.",
        ] {
            assert!(found(text, "de-DE").is_empty(), "{text}");
        }
        assert!(found("She had had enough.", "en-GB").is_empty());
    }

    #[test]
    fn a_word_with_and_without_a_capital_is_no_repetition() {
        for (text, language) in [
            ("Kennen Sie sie noch?", "de-DE"),
            ("Ich weiß, dass sie Sie kennt.", "de-DE"),
            ("Habt Ihr ihr geholfen?", "de-DE"),
            ("Geh deinen Weg weg von hier.", "de-DE"),
            ("I know that Will will come.", "en-GB"),
        ] {
            assert!(
                found(text, language).is_empty(),
                "{text}: {:?}",
                found(text, language)
            );
        }
        // The same word with the same capital is one word too many.
        assert_eq!(found("Kennen Sie Sie noch?", "de-DE")[0].0, "doubleWord");
    }

    #[test]
    fn at_the_start_of_a_sentence_a_repetition_that_can_be_right_is_only_a_hint() {
        let hint = |word: &str| vec![("doubleWordHint".to_owned(), format!(" {word}"), Vec::new())];
        for (text, language, word) in [
            ("Die die Kinder betreuende Frau kommt.", "de-DE", "die"),
            ("Er kommt. Das das Haus umgebende Land.", "de-DE", "das"),
            (
                "Er schreibt: „Sie sie kennenlernen zu lassen, half.“",
                "de-DE",
                "sie",
            ),
            (
                "Er schreibt: Der der Firma gehörende Wagen.",
                "de-DE",
                "der",
            ),
            ("Will will come tomorrow.", "en-US", "will"),
        ] {
            assert_eq!(found(text, language), hint(word), "{text}");
        }
        assert_eq!(
            found("Und und so weiter.", "de-DE"),
            [(
                "doubleWord".to_owned(),
                " und".to_owned(),
                vec![String::new()]
            )]
        );
    }

    #[test]
    fn double_spaces_between_words_only() {
        assert_eq!(
            found("Ein  Satz mit   Lücken.", "de-DE"),
            [
                (
                    "doubleSpace".to_owned(),
                    "  ".to_owned(),
                    vec![" ".to_owned()]
                ),
                (
                    "doubleSpace".to_owned(),
                    "   ".to_owned(),
                    vec![" ".to_owned()]
                ),
            ]
        );
        assert!(found("  Eingerückt.", "de-DE").is_empty());
        assert!(found("Ende.  ", "de-DE").is_empty());
    }

    #[test]
    fn a_sentence_starts_with_a_capital() {
        assert_eq!(
            found("Das ist gut. dann ging er. „wohin?“, fragte sie.", "de-DE"),
            [
                (
                    "sentenceStart".to_owned(),
                    "dann".to_owned(),
                    vec!["Dann".to_owned()]
                ),
                (
                    "sentenceStart".to_owned(),
                    "wohin".to_owned(),
                    vec!["Wohin".to_owned()]
                ),
            ]
        );
        assert_eq!(found("über alles.", "de-DE")[0].2, ["Über"]);
    }

    #[test]
    fn sentence_starts_that_stay_small() {
        for text in [
            "iPhone und eBay sind Namen.",
            "Das gilt z. B. hier. Und dort.",
            "\u{FFFC}\u{FFFC}\u{FFFC} ist ein Befehl.",
            "3 Äpfel. 4 Birnen.",
            "www.example.org ist eine Seite.",
            "Am 1. Mai ist frei.",
            "a) erster Punkt",
        ] {
            assert!(
                found(text, "de-DE").is_empty(),
                "{text}: {:?}",
                found(text, "de-DE")
            );
        }
    }

    #[test]
    fn a_text_that_goes_on_may_start_with_a_small_letter() {
        let words = |start, text, language| -> Vec<String> {
            let found = found_after(start, text, language);
            found.into_iter().map(|(_, word, _)| word).collect()
        };
        let german = "vielen Dank für Ihr Schreiben. wir melden uns.";
        assert_eq!(words(None, german, "de-AT"), ["vielen", "wir"]);
        // `Sehr geehrte Frau Berger,`
        assert_eq!(words(Some(TextStart::Comma), german, "de-AT"), ["wir"]);
        assert_eq!(words(Some(TextStart::Fragment), german, "de-AT"), ["wir"]);
        // `Dear Mrs Baker,`: an English letter starts with a capital.
        let english = "thank you for your letter.";
        assert_eq!(words(Some(TextStart::Comma), english, "en-GB"), ["thank"]);
        assert!(words(Some(TextStart::Fragment), "", "de-DE").is_empty());
    }

    #[test]
    fn a_small_letter_after_an_abbreviation_starts_no_sentence() {
        for abbreviation in [
            "abzgl", "Abk", "Anz", "bes", "bez", "Bsp", "cf", "dto", "einschl", "elektr", "entspr",
            "exkl", "ext", "franz", "griech", "incl", "insbes", "insges", "ital", "Jg", "jmdm",
            "jmdn", "lfd", "mind", "MwSt", "Pers", "phil", "resp", "sek", "span", "Stck", "vergl",
            "vorl", "vorm", "vs", "wg", "zus",
        ] {
            let text = format!("Das sind {abbreviation}. zwei davon.");
            assert!(found(&text, "de-DE").is_empty(), "{text}");
        }
        for abbreviation in [
            "al", "avg", "esp", "excl", "hrs", "incl", "lbs", "max", "min", "mins", "resp", "secs",
        ] {
            let text = format!("There are {abbreviation}. two of them.");
            assert!(found(&text, "en-GB").is_empty(), "{text}");
        }
    }
}
