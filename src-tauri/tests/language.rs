//! Acceptance of phase 12 with the German corpus (ADR 0023):
//!
//! - at most 3 % of the correct words are flagged, at least 95 % of the
//!   errors are found;
//! - the autocorrect changes no correct word and corrects no error wrongly;
//! - the shipped dictionaries are the files named in `SHA256SUMS`.
//!
//! The corpora of ADR 0046 ask the same of the autocorrect with everyday
//! nouns, names, new words, whole sentences and typing errors.

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use project_write_lib::services::language::autocorrect::{Blocked, Candidate, Span};
use project_write_lib::services::language::dictionaries::DictionaryStore;
use project_write_lib::services::language::engine::{FindingKind, OwnWords};
use project_write_lib::services::language::engines::AddOns;
use project_write_lib::services::language::{CheckParts, LanguageService};
use sha2::{Digest, Sha256};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn service() -> LanguageService {
    LanguageService::new(Arc::new(DictionaryStore::new(
        Some(root().join("dictionaries")),
        root().join("target/no-added-dictionaries"),
    )))
}

fn lines(name: &str) -> Vec<String> {
    fs::read_to_string(root().join("tests/data/language").join(name))
        .unwrap()
        .lines()
        .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
        .map(str::to_owned)
        .collect()
}

fn errors() -> Vec<(String, String)> {
    lines("de-fehler.txt")
        .into_iter()
        .map(|line| {
            let mut parts = line.split('\t');
            (
                parts.next().unwrap().to_owned(),
                parts.next().unwrap().to_owned(),
            )
        })
        .collect()
}

const SPELLING: CheckParts = CheckParts {
    spelling: true,
    rules: false,
    start: None,
};

fn flagged(service: &LanguageService, word: &str) -> bool {
    service
        .check(
            word,
            "de-DE",
            &[],
            &OwnWords::default(),
            SPELLING,
            &AddOns::none(),
        )
        .findings
        .iter()
        .any(|f| f.kind == FindingKind::Spelling)
}

#[test]
fn the_corpus_meets_the_acceptance_of_phase_12() {
    let service = service();
    let correct = lines("de-richtig.txt");
    let wrongly_flagged: Vec<&String> = correct.iter().filter(|w| flagged(&service, w)).collect();
    let errors = errors();
    let missed: Vec<&String> = errors
        .iter()
        .map(|(error, _)| error)
        .filter(|error| !flagged(&service, error))
        .collect();
    let flagged_share = wrongly_flagged.len() as f64 / correct.len() as f64;
    let found_share = 1.0 - missed.len() as f64 / errors.len() as f64;
    println!(
        "correct words flagged: {} of {} ({:.1} %) {wrongly_flagged:?}",
        wrongly_flagged.len(),
        correct.len(),
        flagged_share * 100.0
    );
    println!(
        "errors found: {} of {} ({:.1} %), missed {missed:?}",
        errors.len() - missed.len(),
        errors.len(),
        found_share * 100.0
    );
    assert!(correct.len() >= 1000 && errors.len() >= 200);
    assert!(flagged_share <= 0.03);
    assert!(found_share >= 0.95);
}

fn autocorrect(service: &LanguageService, word: &str) -> Result<String, Blocked> {
    let candidate = Candidate {
        word,
        dot: false,
        enabled: true,
        span: Span::Text,
    };
    service.autocorrect(
        candidate,
        &["de-DE".to_owned()],
        &OwnWords::default(),
        &|_, _| false,
    )
}

#[test]
fn the_autocorrect_changes_no_correct_word_and_corrects_no_error_wrongly() {
    let service = service();
    for word in lines("de-richtig.txt") {
        assert!(autocorrect(&service, &word).is_err(), "{word} was changed");
    }
    let mut corrected = Vec::new();
    let mut wrong = Vec::new();
    for (error, right) in errors() {
        if let Ok(correction) = autocorrect(&service, &error) {
            if correction == right {
                corrected.push(error);
            } else {
                wrong.push(format!("{error} -> {correction} (right: {right})"));
            }
        }
    }
    println!("corrected automatically: {} {corrected:?}", corrected.len());
    assert!(wrong.is_empty(), "corrected wrongly: {wrong:?}");
    assert!(!corrected.is_empty());
}

#[test]
fn the_shipped_dictionaries_match_their_checksums() {
    let folder = root().join("dictionaries");
    let sums = fs::read_to_string(folder.join("SHA256SUMS")).unwrap();
    let mut checked = 0;
    for line in sums.lines() {
        let (sum, path) = line.split_once("  ").unwrap();
        let data = fs::read(folder.join(path.trim_start_matches("./"))).unwrap();
        let actual: String = Sha256::digest(&data)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(actual, sum, "{path}");
        checked += 1;
    }
    assert!(checked >= 15);
}

#[test]
fn every_shipped_dictionary_loads() {
    let store = DictionaryStore::new(
        Some(root().join("dictionaries")),
        root().join("target/no-added-dictionaries"),
    );
    for language in store.languages() {
        let start = std::time::Instant::now();
        let dictionary = store.get(&language.tag).unwrap();
        println!("{} loaded in {:?}", language.tag, start.elapsed());
        assert!(dictionary.check(if language.tag.starts_with("de") {
            "Haus"
        } else {
            "house"
        }));
    }
}

/// Runs `check` on all items, several at a time: finding out which word was
/// meant takes some milliseconds.
fn each<T: Sync, R: Send>(items: &[T], check: impl Fn(&T) -> Option<R> + Sync) -> Vec<R> {
    let threads = std::thread::available_parallelism().map_or(4, usize::from);
    std::thread::scope(|scope| {
        let running: Vec<_> = items
            .chunks(items.len().div_ceil(threads).max(1))
            .map(|part| scope.spawn(|| part.iter().filter_map(&check).collect::<Vec<R>>()))
            .collect();
        running
            .into_iter()
            .flat_map(|thread| thread.join().unwrap())
            .collect()
    })
}

/// The autocorrect in a text of this language.
fn corrected(service: &LanguageService, language: &str, word: &str, dot: bool) -> Option<String> {
    let candidate = Candidate {
        word,
        dot,
        enabled: true,
        span: Span::Text,
    };
    service
        .autocorrect(
            candidate,
            &[language.to_owned()],
            &OwnWords::default(),
            &|_, _| false,
        )
        .ok()
}

/// ADR 0046: nouns, names, places, new words, contractions, inflected forms.
#[test]
fn the_autocorrect_changes_no_right_word() {
    let service = service();
    for (file, languages) in [
        ("de-richtig.txt", &["de-DE", "de-AT"][..]),
        ("de-substantive.txt", &["de-DE", "de-AT"]),
        ("de-klein.txt", &["de-DE", "de-AT"]),
        ("de-namen.txt", &["de-DE"]),
        ("de-neu.txt", &["de-DE"]),
        ("en-richtig.txt", &["en-US", "en-GB"]),
        ("zweitprobe-en-richtig.txt", &["en-US", "en-GB"]),
        ("zweitprobe-de-richtig.txt", &["de-DE", "de-AT", "de-CH"]),
    ] {
        for language in languages {
            let changed = each(&lines(file), |word| {
                corrected(&service, language, word, false).map(|to| format!("{word} -> {to}"))
            });
            assert!(changed.is_empty(), "{file}, {language}: {changed:?}");
        }
    }
}

/// The words of a sentence as the editor asks about them: without the signs
/// around them, and whether a single full stop follows.
fn words_of(sentence: &str) -> Vec<(&str, bool)> {
    sentence
        .split_whitespace()
        .map(|part| {
            let start = part.trim_start_matches(|c: char| !c.is_alphanumeric());
            let word = start.trim_end_matches(|c: char| !c.is_alphanumeric());
            (word, &start[word.len()..] == ".")
        })
        .filter(|(word, _)| !word.is_empty())
        .collect()
}

/// ADR 0046: also with abbreviations, addresses, file names and words of
/// other languages.
#[test]
fn the_autocorrect_changes_no_right_sentence() {
    let service = service();
    let changed = each(&lines("saetze.txt"), |line| {
        let (language, sentence) = line.split_once('\t').unwrap();
        let changed: Vec<String> = words_of(sentence)
            .into_iter()
            .filter_map(|(word, dot)| {
                corrected(&service, language, word, dot).map(|to| format!("{word} -> {to}"))
            })
            .collect();
        (!changed.is_empty()).then(|| format!("{sentence}: {changed:?}"))
    });
    assert!(changed.is_empty(), "{changed:#?}");
}

/// ADR 0046: at least 95 % of the everyday nouns that are no other word when
/// written small.
#[test]
fn everyday_nouns_written_small_get_their_capital() {
    let service = service();
    let outcomes = each(&lines("de-substantive.txt"), |noun| {
        let small = noun.to_lowercase();
        Some((autocorrect(&service, &small), noun.clone()))
    });
    let mut capital = 0;
    let mut left = Vec::new();
    let mut wrong = Vec::new();
    for (outcome, noun) in outcomes {
        match outcome {
            Ok(to) if to == noun => capital += 1,
            Ok(to) => wrong.push(format!("{noun} -> {to}")),
            Err(Blocked::Correct) => {}
            Err(_) => left.push(noun),
        }
    }
    println!("nouns that got their capital: {capital}, left alone: {left:?}");
    assert!(wrong.is_empty(), "{wrong:?}");
    assert!(
        capital * 100 >= 95 * (capital + left.len()),
        "{capital}, {left:?}"
    );
}

/// ADR 0046: an error becomes the word that was meant or stays as it is.
/// `at_least`: how many are corrected; a change of the rule must not lose
/// them unnoticed.
#[test]
fn typing_errors_become_the_word_that_was_meant_or_stay() {
    let service = service();
    for (file, language, at_least) in [
        ("de-fehler.txt", "de-DE", 142),
        ("de-tippfehler.txt", "de-DE", 250),
        ("en-fehler.txt", "en-US", 85),
        ("en-fehler.txt", "en-GB", 85),
        ("zweitprobe-en-fehler.txt", "en-GB", 19),
        ("zweitprobe-de-fehler.txt", "de-DE", 67),
    ] {
        let errors: Vec<(String, String)> = lines(file)
            .iter()
            .map(|line| {
                let mut parts = line.split('\t').map(str::to_owned);
                (parts.next().unwrap(), parts.next().unwrap())
            })
            .collect();
        let outcomes = each(&errors, |(error, right)| {
            let outcome = corrected(&service, language, error, false);
            Some((outcome, error.clone(), right.clone()))
        });
        let mut meant = 0;
        let mut left = Vec::new();
        let mut wrong = Vec::new();
        for (outcome, error, right) in outcomes {
            match outcome {
                Some(to) if to == right => meant += 1,
                Some(to) => wrong.push(format!("{error} -> {to} ({right})")),
                None => left.push(error),
            }
        }
        println!("{file}, {language}: {meant} corrected, left alone: {left:?}");
        assert!(wrong.is_empty(), "{file}, {language}: {wrong:?}");
        assert!(meant >= at_least, "{file}, {language}: {meant}, {left:?}");
    }
}

/// F-72 (reported 22 December 2026): a word written small that is correct
/// only with a capital, like `baum` for `Baum`, is corrected, although other
/// words are as close (`Raum`, `Saum`, `Bau`). From three letters on.
#[test]
fn a_word_that_only_lacks_its_capital_is_corrected() {
    let service = service();
    for (typed, right) in [
        ("baum", "Baum"),
        ("haus", "Haus"),
        ("uhr", "Uhr"),
        ("tür", "Tür"),
        ("zug", "Zug"),
        ("auto", "Auto"),
        ("tisch", "Tisch"),
        ("stuhl", "Stuhl"),
        ("fenster", "Fenster"),
    ] {
        assert_eq!(
            autocorrect(&service, typed).as_deref(),
            Ok(right),
            "{typed}"
        );
    }
    // Correct in small letters (`schule`: ich schule), unchanged.
    for word in [
        "laufen", "schnell", "ihnen", "unter", "schule", "weg", "aus",
    ] {
        assert_eq!(autocorrect(&service, word), Err(Blocked::Correct), "{word}");
    }
    // Two letters stay alone.
    assert_eq!(autocorrect(&service, "ei"), Err(Blocked::TooShort));
}

/// F-72 on the corpus: each noun of the correct words written small is
/// either correct as it stands (`essen`) or becomes that noun, never another
/// word.
#[test]
fn the_nouns_of_the_corpus_written_small_become_the_noun() {
    let service = service();
    let mut corrected = 0;
    let mut wrong = Vec::new();
    for noun in lines("de-richtig.txt") {
        let mut chars = noun.chars();
        let Some(first) = chars.next() else { continue };
        if !first.is_uppercase()
            || noun.chars().count() < 3
            || !noun.chars().all(char::is_alphabetic)
            || noun.chars().skip(1).any(char::is_uppercase)
        {
            continue;
        }
        let small: String = first.to_lowercase().chain(chars).collect();
        match autocorrect(&service, &small) {
            Ok(correction) if correction == noun => corrected += 1,
            Ok(correction) => wrong.push(format!("{small} -> {correction}")),
            Err(Blocked::Correct) => {}
            Err(other) => wrong.push(format!("{small}: {other:?}")),
        }
    }
    println!("nouns written small and corrected: {corrected}");
    assert!(wrong.is_empty(), "{wrong:?}");
    assert!(corrected >= 650, "{corrected}");
}

/// ADR 0046: at most 2 % of the right sentences are marked (street names cut
/// short, foreign words, the end of a file name).
#[test]
fn right_sentences_are_not_marked() {
    let service = service();
    let sentences = lines("saetze.txt");
    let parts = CheckParts {
        spelling: true,
        rules: true,
        start: None,
    };
    let marked = each(&sentences, |line| {
        let (language, sentence) = line.split_once('\t').unwrap();
        let checked = service.check(
            sentence,
            language,
            &[],
            &OwnWords::default(),
            parts,
            &AddOns::none(),
        );
        let units: Vec<u16> = sentence.encode_utf16().collect();
        let found: Vec<String> = checked
            .findings
            .iter()
            .map(|f| String::from_utf16_lossy(&units[f.start as usize..f.end as usize]))
            .collect();
        (!found.is_empty()).then(|| format!("{sentence}: {found:?}"))
    });
    println!("right sentences with a mark: {marked:#?}");
    assert!(marked.len() * 100 <= 2 * sentences.len(), "{marked:#?}");
}
