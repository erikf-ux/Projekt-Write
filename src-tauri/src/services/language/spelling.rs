//! The spelling check with Hunspell dictionaries through `spellbook`
//! (ADR 0023) and the order of suggestions of section 14.

use std::sync::Arc;

use spellbook::Dictionary;

use super::autocorrect::edit_distance;
use super::dictionaries::{DictionaryStore, base_language};
use super::engine::{EngineError, FindingKind, LanguageEngine, OwnWords, RawFinding, normalize};
use super::listed::ListedWords;
use super::tokens;

/// Suggestions shown at most (section 14).
pub const MAX_SUGGESTIONS: usize = 5;
/// Own words further away than this are no suggestion.
const OWN_DISTANCE: usize = 2;

pub struct SpellingEngine {
    store: Arc<DictionaryStore>,
}

/// Whether a word is correct: in the own words or the dictionary; with a
/// following full stop also as an abbreviation (`usw.`); with hyphens if
/// every part of two letters or more is correct (`Max-Planck-Institut`);
/// with an apostrophe if the part before it is and an ending or another
/// correct word follows (`Peter's`, `Rock'n'Roll`, but not `does't`).
pub fn is_correct(dictionary: &Dictionary, own: &OwnWords, word: &str, dot: bool) -> bool {
    let word = normalize(word);
    let known = |w: &str| own.contains(w) || dictionary.check(w);
    if known(&word) || (dot && dictionary.check(&format!("{word}."))) {
        return true;
    }
    if word.contains(['-', '\u{2011}']) {
        let parts: Vec<&str> = word
            .split(['-', '\u{2011}'])
            .filter(|p| p.chars().count() > 1)
            .collect();
        if !parts.is_empty() && parts.iter().all(|part| known(part)) {
            return true;
        }
    }
    if let Some((head, rest)) = word.split_once('\'') {
        let long_and_known = |part: &str| part.chars().count() > 1 && known(part);
        return long_and_known(head)
            && rest
                .split('\'')
                .all(|part| AFTER_APOSTROPHE.contains(&part) || long_and_known(part));
    }
    false
}

/// What a language adds with an apostrophe: `geht's`, `so'n`, `we'll`. The
/// English words with `n't` are in the dictionary.
const AFTER_APOSTROPHE: [&str; 13] = [
    "s", "n", "ne", "nem", "nen", "ner", "nes", "m", "r", "d", "ll", "re", "ve",
];

/// Spellings with umlauts and ß, up to two changes (`Fruehstueck` →
/// `Frühstück`, `Grosse` → `Größe`).
fn umlaut_variants(word: &str) -> Vec<String> {
    const PAIRS: [(&str, &str); 10] = [
        ("ae", "ä"),
        ("oe", "ö"),
        ("ue", "ü"),
        ("Ae", "Ä"),
        ("Oe", "Ö"),
        ("Ue", "Ü"),
        ("ss", "ß"),
        ("a", "ä"),
        ("o", "ö"),
        ("u", "ü"),
    ];
    let mut level = vec![word.to_owned()];
    let mut all: Vec<String> = Vec::new();
    for _ in 0..2 {
        let mut next = Vec::new();
        for current in &level {
            for (from, to) in PAIRS {
                let mut start = 0;
                while let Some(found) = current[start..].find(from) {
                    let at = start + found;
                    let changed =
                        format!("{}{}{}", &current[..at], to, &current[at + from.len()..]);
                    if changed != word && !all.contains(&changed) {
                        all.push(changed.clone());
                        next.push(changed);
                    }
                    start = at + from.len();
                }
            }
        }
        level = next;
    }
    all
}

fn capitalised_like(word: &str, suggestion: &str) -> String {
    let starts_upper = word.chars().next().is_some_and(char::is_uppercase);
    let mut chars = suggestion.chars();
    match chars.next() {
        Some(first) if starts_upper && first.is_lowercase() => {
            first.to_uppercase().chain(chars).collect()
        }
        _ => suggestion.to_owned(),
    }
}

/// Section 14: umlaut and ß variants first, then own words, then listed
/// words, then free compounds (`Hofwarts`), then the rest with a space or a
/// hyphen. The list shown is cut to [`MAX_SUGGESTIONS`].
pub fn order_suggestions(
    word: &str,
    language: &str,
    dictionary: &Dictionary,
    listed: &ListedWords,
    own: &OwnWords,
    found: Vec<String>,
) -> Vec<String> {
    let mut ordered: Vec<String> = Vec::new();
    let push = |candidate: String, ordered: &mut Vec<String>| {
        if candidate != word && !ordered.contains(&candidate) {
            ordered.push(candidate);
        }
    };
    if base_language(language) == "de" {
        for variant in umlaut_variants(word) {
            if dictionary.check(&variant) {
                push(variant, &mut ordered);
            }
        }
    }
    let lower = word.to_lowercase();
    let mut close: Vec<(usize, &String)> = own
        .iter()
        .map(|entry| (edit_distance(&lower, &entry.to_lowercase()), entry))
        .filter(|&(distance, _)| distance > 0 && distance <= OWN_DISTANCE)
        .collect();
    close.sort();
    for (_, entry) in close {
        push(capitalised_like(word, entry), &mut ordered);
    }
    let (single, joined): (Vec<String>, Vec<String>) = found
        .into_iter()
        .partition(|s| !s.contains(char::is_whitespace) && !s.contains('-'));
    let (single, compounds): (Vec<String>, Vec<String>) =
        single.into_iter().partition(|s| listed.knows(s));
    for candidate in single.into_iter().chain(compounds).chain(joined) {
        push(candidate, &mut ordered);
    }
    ordered
}

impl SpellingEngine {
    pub fn new(store: Arc<DictionaryStore>) -> Self {
        Self { store }
    }

    pub fn store(&self) -> &Arc<DictionaryStore> {
        &self.store
    }

    fn dictionary(&self, language: &str) -> Result<(String, Arc<Dictionary>), EngineError> {
        let tag = self
            .store
            .resolve(language)
            .ok_or_else(|| EngineError::NoDictionary(language.to_owned()))?;
        let dictionary = self.store.get(&tag)?;
        Ok((tag, dictionary))
    }

    /// Whether a single word is correct in `language`; `dot`: a full stop
    /// follows.
    pub fn check_word(
        &self,
        word: &str,
        dot: bool,
        language: &str,
        own: &OwnWords,
    ) -> Result<bool, EngineError> {
        let (_, dictionary) = self.dictionary(language)?;
        Ok(is_correct(&dictionary, own, word, dot))
    }

    /// Suggestions for a word in the order of section 14. Takes up to
    /// about 350 ms: always off the input path.
    pub fn suggest(
        &self,
        word: &str,
        language: &str,
        own: &OwnWords,
    ) -> Result<Vec<String>, EngineError> {
        let (tag, dictionary) = self.dictionary(language)?;
        let word = normalize(word);
        let mut found = Vec::new();
        dictionary.suggest(&word, &mut found);
        let listed = self.store.listed(&tag)?;
        let mut ordered = order_suggestions(&word, &tag, &dictionary, &listed, own, found);
        ordered.truncate(MAX_SUGGESTIONS);
        Ok(ordered)
    }
}

impl LanguageEngine for SpellingEngine {
    fn name(&self) -> &'static str {
        "spellbook"
    }

    fn check(
        &self,
        text: &str,
        language: &str,
        own: &OwnWords,
    ) -> Result<Vec<RawFinding>, EngineError> {
        let (_, dictionary) = self.dictionary(language)?;
        Ok(tokens::words(text)
            .into_iter()
            .filter(|word| !is_correct(&dictionary, own, word.text, word.dot))
            .map(|word| RawFinding {
                start: word.start,
                end: word.end,
                kind: FindingKind::Spelling,
                rule: "spelling".to_owned(),
                message: None,
                replacements: Vec::new(),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn engine() -> SpellingEngine {
        let bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("dictionaries");
        SpellingEngine::new(Arc::new(DictionaryStore::new(
            Some(bundled),
            PathBuf::from("/nonexistent"),
        )))
    }

    fn flagged(engine: &SpellingEngine, text: &str, language: &str, own: &OwnWords) -> Vec<String> {
        engine
            .check(text, language, own)
            .unwrap()
            .into_iter()
            .map(|f| text[f.start..f.end].to_owned())
            .collect()
    }

    #[test]
    fn german_text_with_compounds_abbreviations_and_hyphens() {
        let engine = engine();
        let none = OwnWords::default();
        let text = "Die E-Mail-Adresse des Max-Planck-Instituts steht usw. im Wörterbuch, geht's?";
        assert_eq!(flagged(&engine, text, "de-DE", &none), Vec::<String>::new());
        assert_eq!(
            flagged(&engine, "Das Fesnter steht im Worterbuch.", "de-DE", &none),
            ["Fesnter", "Worterbuch"]
        );
    }

    #[test]
    fn swiss_german_writes_ss_and_english_has_its_own_dictionaries() {
        let engine = engine();
        let none = OwnWords::default();
        assert_eq!(
            flagged(&engine, "Die Strasse ist gross.", "de-CH", &none),
            Vec::<String>::new()
        );
        assert_eq!(
            flagged(&engine, "Die Strasse ist gross.", "de-DE", &none),
            ["Strasse", "gross"]
        );
        assert_eq!(
            flagged(&engine, "The colour of the centre.", "en-GB", &none),
            Vec::<String>::new()
        );
        assert_eq!(
            flagged(&engine, "The colour of the centre.", "en-US", &none),
            ["colour", "centre"]
        );
    }

    #[test]
    fn own_words_count_as_correct_and_come_first_after_umlauts() {
        let engine = engine();
        let own = OwnWords::new(["Flohmarktstand".to_owned(), "Tauri".to_owned()]);
        assert_eq!(
            flagged(&engine, "Am Flohmarktstand mit Tauri.", "de-DE", &own),
            Vec::<String>::new()
        );
        assert_eq!(
            flagged(&engine, "Am Flohmarktstand.", "de-DE", &OwnWords::default()),
            ["Flohmarktstand"]
        );
        let suggestions = engine.suggest("Flohmarkstand", "de-DE", &own).unwrap();
        assert_eq!(
            suggestions.first().map(String::as_str),
            Some("Flohmarktstand")
        );
    }

    #[test]
    fn umlaut_and_sharp_s_spellings_are_suggested_first() {
        let engine = engine();
        let none = OwnWords::default();
        for (word, expected) in [
            ("Fruehstueck", "Frühstück"),
            ("Gruesse", "Grüße"),
            ("Tur", "Tür"),
        ] {
            let suggestions = engine.suggest(word, "de-DE", &none).unwrap();
            assert_eq!(
                suggestions.first().map(String::as_str),
                Some(expected),
                "{word}: {suggestions:?}"
            );
            assert!(suggestions.len() <= MAX_SUGGESTIONS);
        }
    }

    #[test]
    fn listed_words_are_suggested_before_free_compounds() {
        let engine = engine();
        let none = OwnWords::default();
        let listed = engine.store.listed("de-DE").unwrap();
        for word in ["Fahrad", "Computr", "Hochwart", "Sontag"] {
            let suggestions = engine.suggest(word, "de-DE", &none).unwrap();
            let known: Vec<bool> = suggestions
                .iter()
                .filter(|s| !s.contains([' ', '-']))
                .map(|s| listed.knows(s))
                .collect();
            assert!(known.is_sorted_by(|a, b| a >= b), "{word}: {suggestions:?}");
        }
    }

    #[test]
    fn after_an_apostrophe_stands_an_ending_or_a_word() {
        let engine = engine();
        let none = OwnWords::default();
        let right =
            |word: &str, language: &str| engine.check_word(word, false, language, &none).unwrap();
        for word in ["geht’s", "Peter's", "so'n", "so'ne", "auf'm", "Rock'n'Roll"] {
            assert!(right(word, "de-DE"), "{word}");
        }
        for word in [
            "we'll",
            "doesn't",
            "you're",
            "I've",
            "teacher's",
            "he'd",
            "can’t",
        ] {
            assert!(right(word, "en-US"), "{word}");
        }
        for word in ["does't", "geht'x", "is'nt", "haus's"] {
            assert!(!right(word, "en-US") && !right(word, "de-DE"), "{word}");
        }
    }

    #[test]
    fn a_missing_dictionary_is_reported() {
        let engine = engine();
        assert!(matches!(
            engine.check("bonjour", "fr-FR", &OwnWords::default()),
            Err(EngineError::NoDictionary(_))
        ));
    }
}
