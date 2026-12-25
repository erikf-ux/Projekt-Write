//! Uniqueness rule of the autocorrect (section 14, "Eindeutigkeitsregel").
//!
//! A misspelt word is corrected automatically only if all seven conditions
//! hold:
//!
//! 1. The autocorrect is on for this document.
//! 2. The word is in no active dictionary and correct in no active
//!    language of the section, also not as an abbreviation when a full stop
//!    follows (`bzw.`).
//! 3. It is certain which word was meant (ADR 0046). There are three ways:
//!    - Only the capital is missing: `baum` for `Baum`. The word meant is
//!      clear although `Raum`, `Saum` and `Bau` are as close (F-72, wish of
//!      the client of 22 December 2026, ADR 0043).
//!    - Umlauts and ß are written out (`fuer`, `Strasse`), or ß is written
//!      by the rules before 1996 (`Schluß`), and there is one such word.
//!    - There is exactly one listed word one step away, whatever the step
//!      and its capital, and the step is a slip of the fingers: two
//!      neighbouring letters swapped, a letter doubled or a double letter
//!      typed once, the letter of a neighbouring key instead of the right
//!      one or beside it, the dots of an umlaut missing, or in a long word
//!      a letter left out. Never at the first letter, except for a swap.
//!      Against swapped and doubled letters a second word does not count if
//!      nobody gets to it by accident (`Fester` for `Fesnter`).
//!
//!    A proper name is never put in the place of another word. Two words
//!    written together (`zuviel`, `inder`) and words that are right in another
//!    language the app knows (`Shirts`, `theatre`) stay as they are.
//! 4. The word has at least 4 characters; one that only lacks its capital
//!    or has an old ß at least 3 (`uhr` for `Uhr`, `daß` for `dass`).
//! 5. It contains no digits, no capital inside the word and none of `@`,
//!    `/`, `_` or `.`, and it is not all capitals.
//! 6. It is not in code, a link, a quotation or a section marked with
//!    another language.
//! 7. The user has not rejected this correction before.
//!
//! The rule only decides; the caller runs it after the word is finished,
//! asynchronously, and drops the result when the word has changed since.
//! In doubt it leaves the word alone: a word that is right must never
//! change, and an error must never become another word.

use std::collections::BTreeMap;

use super::dictionaries::base_language;
use super::listed::Listing;

/// Where the word stands (condition 6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Span {
    Text,
    Code,
    Link,
    Quote,
    OtherLanguage,
}

/// The dictionaries and languages that apply to the section of the word:
/// in the app the engines behind `LanguageEngine` and the user's
/// dictionaries.
pub trait Lexicon {
    /// Condition 2: whether the word is correct in any of them; `dot`: a full
    /// stop follows.
    fn is_correct(&self, word: &str, dot: bool) -> bool;
    /// Whether the language of the section accepts the word, free compounds
    /// included.
    fn accepts(&self, word: &str) -> bool;
    /// Whether the word is right in another language the app brings along:
    /// `Shirts` in a German text is no error for `Shorts`, nor `theatre` in
    /// an American one for `theater`.
    fn is_foreign(&self, word: &str) -> bool;
    /// How the language of the section lists the word exactly as written; the
    /// user's own words are listed too.
    fn listing(&self, word: &str) -> Option<Listing>;
    /// The small letters of the language of the section.
    fn letters(&self) -> &[char];
    /// The language of the section, `de-CH`.
    fn language(&self) -> &str;
}

fn is_german(lexicon: &dyn Lexicon) -> bool {
    base_language(lexicon.language()) == "de"
}

/// The word and what the editor knows about it.
#[derive(Debug, Clone, Copy)]
pub struct Candidate<'a> {
    pub word: &'a str,
    /// A single full stop follows the word.
    pub dot: bool,
    /// Condition 1: the autocorrect is on globally and for the document.
    pub enabled: bool,
    pub span: Span,
}

/// Why a word is not corrected automatically. `condition()` gives the
/// number from section 14. The cheap conditions are checked first, so with
/// several failing the one reported is not always the lowest number.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Blocked {
    /// 1
    Disabled,
    /// 2
    Correct,
    /// 3: no word, more than one, or not a slip of the fingers.
    NotUnique,
    /// 4
    TooShort,
    /// 5
    WordShape,
    /// 6
    MarkedSpan,
    /// 7
    Rejected,
}

impl Blocked {
    pub fn condition(self) -> u8 {
        match self {
            Blocked::Disabled => 1,
            Blocked::Correct => 2,
            Blocked::NotUnique => 3,
            Blocked::TooShort => 4,
            Blocked::WordShape => 5,
            Blocked::MarkedSpan => 6,
            Blocked::Rejected => 7,
        }
    }
}

pub const MIN_LENGTH: usize = 4;

/// Condition 4 for a word that only lacks its capital (F-72): it has one
/// meaning, so the shorter `uhr` and `tür` are corrected too. Two letters
/// stay alone: units, abbreviations and parts of names.
pub const MIN_LENGTH_CAPITAL: usize = 3;

/// A letter left out counts as a slip from this length of the typed word on
/// (`Geburstag`, `Regirung`). With a letter less, short words are too close
/// to words and names nobody lists.
pub const MIN_LENGTH_LEFT_OUT: usize = 7;

/// Returns the correction, or the first condition that blocks it. The
/// cheap conditions are checked before the dictionaries are asked;
/// `rejected(word, correction)` answers condition 7.
pub fn correction(
    candidate: Candidate<'_>,
    lexicon: &dyn Lexicon,
    rejected: &dyn Fn(&str, &str) -> bool,
) -> Result<String, Blocked> {
    let word = candidate.word;
    if !candidate.enabled {
        return Err(Blocked::Disabled);
    }
    if word.chars().count() < MIN_LENGTH_CAPITAL {
        return Err(Blocked::TooShort);
    }
    if !plain_word(word) {
        return Err(Blocked::WordShape);
    }
    if candidate.span != Span::Text {
        return Err(Blocked::MarkedSpan);
    }
    if lexicon.is_correct(word, candidate.dot) {
        return Err(Blocked::Correct);
    }
    let correction = meant(word, lexicon)?;
    if rejected(word, &correction) {
        return Err(Blocked::Rejected);
    }
    Ok(correction)
}

/// Condition 3 and 4: the word that was meant, if that is certain.
fn meant(word: &str, lexicon: &dyn Lexicon) -> Result<String, Blocked> {
    let capital = capitalized(word).filter(|capital| lexicon.accepts(capital));
    let listing = capital.as_deref().and_then(|word| lexicon.listing(word));
    if let Some(capital) = &capital
        && listing == Some(Listing::Word)
    {
        // `inder` may be `Inder` or `in der`.
        return if written_together(word, lexicon, SHORT_SECOND) {
            Err(Blocked::NotUnique)
        } else {
            Ok(capital.clone())
        };
    }
    if is_german(lexicon) {
        if let Some(found) = before_1996(word, lexicon) {
            return Ok(found);
        }
        match written_out(word, lexicon) {
            Some(Found::Word(found)) if !written_together(word, lexicon, &[]) => return Ok(found),
            Some(_) => return Err(Blocked::NotUnique),
            None => {}
        }
    }
    let mut one_step = one_step_away(word, lexicon);
    if let Some(capital) = capital {
        // A name, or a compound that is not listed: right with a capital,
        // but `fahrrat` is closer to `Fahrrad` than to a `Fahrrat`.
        let certain = match listing {
            Some(_) => one_step.values().all(|(_, step)| *step < Step::Slip),
            None => one_step.is_empty() && !word.contains('-'),
        };
        return if certain {
            Ok(capital)
        } else {
            Err(Blocked::NotUnique)
        };
    }
    if word.chars().count() < MIN_LENGTH {
        return Err(Blocked::TooShort);
    }
    if written_together(word, lexicon, &[]) {
        return Err(Blocked::NotUnique);
    }
    if one_step
        .values()
        .any(|(_, step)| *step == Step::SameLetters)
    {
        one_step.retain(|_, (_, step)| *step != Step::Unlikely);
    }
    let mut found = one_step.into_values();
    match (found.next(), found.next()) {
        (Some((Found::Word(correction), step)), None)
            if step >= Step::Slip && !lexicon.is_foreign(word) =>
        {
            Ok(correction)
        }
        _ => Err(Blocked::NotUnique),
    }
}

/// How one gets from the word that was meant to the typed one. When there
/// are several ways, the last of these counts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
enum Step {
    /// Nobody does it by accident: a letter out of nowhere, or a first letter
    /// that is not beside the right key.
    #[default]
    Unlikely,
    /// It happens, but which word was meant is a guess: another letter, a
    /// letter left out, an ending.
    Possible,
    /// A slip of the fingers: the key beside the right one, the dots of an
    /// umlaut, a letter left out in a long word.
    Slip,
    /// The typed word has the right letters: two are swapped, one is doubled
    /// or a double one is typed once. An unlikely step to another word does
    /// not count against it (`Fesnter`: `Fenster`, not `Fester`).
    SameLetters,
}

/// What the letters of a word can mean.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Found {
    /// One word, written like this.
    Word(String),
    /// A name, or two words that only differ in their capital (`wagen` and
    /// `Wagen`): no word to correct to.
    Unclear,
}

/// Looks up small `letters` in both spellings. A typed capital stays; a word
/// typed small can also be a noun (`wohnugn`).
fn look_up(letters: &str, typed_capital: bool, lexicon: &dyn Lexicon) -> Option<Found> {
    let small = lexicon.listing(letters).is_some();
    let capital = capitalized(letters);
    let noun = capital.as_deref().and_then(|word| lexicon.listing(word));
    match (small, noun) {
        (false, None) => None,
        (false, Some(Listing::Name)) => Some(Found::Unclear),
        (true, Some(Listing::Word)) if !typed_capital => Some(Found::Unclear),
        (true, _) if !typed_capital => Some(Found::Word(letters.to_owned())),
        _ => Some(capital.map_or(Found::Unclear, Found::Word)),
    }
}

/// The rows of the keyboard, German and English.
const KEYBOARDS: [[&str; 3]; 2] = [
    ["qwertzuiopü", "asdfghjklöä", "yxcvbnm"],
    ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
];

/// Whether two keys touch each other. Each row is shifted against the one
/// above it: by a quarter of a key, then by half a key.
fn neighbours(a: char, b: char) -> bool {
    KEYBOARDS.iter().any(|rows| {
        let place = |letter: char| {
            rows.iter()
                .zip([0, 1, 3])
                .enumerate()
                .find_map(|(row, (keys, shift))| {
                    let column = keys.chars().position(|key| key == letter)?;
                    Some((row, 4 * column + shift))
                })
        };
        match (place(a), place(b)) {
            (Some((row, x)), Some((other, y))) if row == other => x.abs_diff(y) == 4,
            (Some((row, x)), Some((other, y))) => row.abs_diff(other) == 1 && x.abs_diff(y) <= 3,
            _ => false,
        }
    })
}

/// The letter of a neighbouring key, `y` and `z` on the other keyboard, or an
/// umlaut without its dots.
fn mistyped(typed: char, meant: char) -> bool {
    neighbours(typed, meant)
        || matches!(
            (typed, meant),
            ('y', 'z') | ('z', 'y') | ('a', 'ä') | ('o', 'ö') | ('u', 'ü')
        )
}

/// Whether `letter` beside `next` only doubles it: `ll`, in German also `ck`
/// and `tz`.
fn doubles(letter: char, next: Option<&char>, german: bool) -> bool {
    match next {
        Some('k') if german && letter == 'c' => true,
        Some('z') if german && letter == 't' => true,
        next => next == Some(&letter),
    }
}

/// The listed words one step away from the typed one, by their small
/// letters. Every step counts, so that a second word one step away makes the
/// case unclear.
fn one_step_away(word: &str, lexicon: &dyn Lexicon) -> BTreeMap<String, (Found, Step)> {
    let german = is_german(lexicon);
    let typed_capital = word.starts_with(char::is_uppercase);
    let typed: Vec<char> = word.chars().flat_map(char::to_lowercase).collect();
    let long = typed.len() >= MIN_LENGTH_LEFT_OUT;
    let mut steps: BTreeMap<String, Step> = BTreeMap::new();
    let mut add = |letters: Vec<char>, step: Step| {
        let known = steps.entry(letters.into_iter().collect()).or_default();
        *known = step.max(*known);
    };
    for (at, &letter) in typed.iter().enumerate() {
        let before = at.checked_sub(1).map(|at| &typed[at]);
        let after = typed.get(at + 1);
        let mut shorter = typed.clone();
        shorter.remove(at);
        let beside = [before, after]
            .into_iter()
            .flatten()
            .any(|&key| neighbours(letter, key));
        add(
            shorter,
            if before == Some(&letter) || before.is_some() && doubles(letter, after, german) {
                Step::SameLetters
            } else if before.is_none()
                // An `s` or `n` too many at the end is an ending the
                // dictionary does not know (`Upgrades`), no slip.
                || after.is_none() && matches!(letter, 'e' | 'n' | 'r' | 's' | 't')
            {
                Step::Possible
            } else if beside {
                Step::Slip
            } else {
                Step::Unlikely
            },
        );
        if after.is_some_and(|after| *after != letter) {
            let mut swapped = typed.clone();
            swapped.swap(at, at + 1);
            // `parents'` is right for several, no swapped `parent's`.
            let quoted = after == Some(&'\'') && at + 2 == typed.len();
            add(
                swapped,
                if quoted {
                    Step::Possible
                } else {
                    Step::SameLetters
                },
            );
        }
        for &meant in lexicon.letters().iter().filter(|meant| **meant != letter) {
            let mut replaced = typed.clone();
            replaced[at] = meant;
            add(
                replaced,
                match (before, mistyped(letter, meant)) {
                    (Some(_), true) => Step::Slip,
                    (None, false) => Step::Unlikely,
                    _ => Step::Possible,
                },
            );
        }
    }
    for at in 0..=typed.len() {
        let before = at.checked_sub(1).map(|at| &typed[at]);
        let after = typed.get(at);
        // `isnt` is no `inst`.
        for &meant in lexicon.letters().iter().chain(&['\'']) {
            let mut longer = typed.clone();
            longer.insert(at, meant);
            let inside = before.is_some() && after.is_some();
            add(
                longer,
                if before == Some(&meant) || before.is_some() && doubles(meant, after, german) {
                    Step::SameLetters
                } else if inside && long {
                    Step::Slip
                } else {
                    Step::Possible
                },
            );
        }
    }
    let typed: String = typed.into_iter().collect();
    steps
        .into_iter()
        .filter(|(letters, _)| *letters != typed)
        .filter_map(|(letters, step)| {
            look_up(&letters, typed_capital, lexicon).map(|found| (letters, (found, step)))
        })
        .collect()
}

/// Umlauts and ß written out.
const WRITTEN_OUT: [(&str, char); 4] = [("ae", 'ä'), ("oe", 'ö'), ("ue", 'ü'), ("ss", 'ß')];
/// No word has more of them. Each one doubles the spellings to look up.
const MAX_WRITTEN_OUT: usize = 5;

/// The word with umlauts or ß for `ae`, `oe`, `ue` and `ss`: `fuer`,
/// `Fruehstuecke`. `None`: there is none.
fn written_out(word: &str, lexicon: &dyn Lexicon) -> Option<Found> {
    let typed_capital = word.starts_with(char::is_uppercase);
    let typed = word.to_lowercase();
    let mut places: Vec<(usize, char)> = WRITTEN_OUT
        .iter()
        .flat_map(|&(letters, letter)| {
            typed
                .match_indices(letters)
                .map(move |(at, _)| (at, letter))
        })
        .collect();
    if typed.chars().count() < MIN_LENGTH || places.len() > MAX_WRITTEN_OUT {
        return None;
    }
    // From the end, so that the places before stay where they are.
    places.sort_by(|a, b| b.cmp(a));
    let spellings: Vec<String> = (1..1_usize << places.len())
        .map(|chosen| {
            let mut spelling = typed.clone();
            for (index, &(at, letter)) in places.iter().enumerate() {
                if chosen & (1 << index) != 0 {
                    spelling.replace_range(at..at + 2, letter.encode_utf8(&mut [0; 4]));
                }
            }
            spelling
        })
        .collect();
    let mut found = spellings
        .iter()
        .filter_map(|letters| look_up(letters, typed_capital, lexicon));
    let first = found.next()?;
    if found.next().is_some()
        || spellings
            .iter()
            .any(|letters| lacks_dots_too(letters, typed_capital, lexicon))
    {
        return Some(Found::Unclear);
    }
    Some(first)
}

/// `Grosse` may be `Große`, but also `Größe`: beside the ß the dots of an
/// umlaut can be missing.
fn lacks_dots_too(letters: &str, typed_capital: bool, lexicon: &dyn Lexicon) -> bool {
    letters.char_indices().any(|(at, letter)| {
        let dots = match letter {
            'a' => 'ä',
            'o' => 'ö',
            'u' => 'ü',
            _ => return false,
        };
        let other = format!("{}{dots}{}", &letters[..at], &letters[at + 1..]);
        let other = if typed_capital {
            capitalized(&other).unwrap_or(other)
        } else {
            other
        };
        lexicon.listing(&other) == Some(Listing::Word)
    })
}

/// Before 1996 `ss` was written `ß` at the end of a syllable: `Schluß`,
/// `mußte`. Before a vowel ß never was the old spelling. Swiss German has no
/// ß at all.
fn before_1996(word: &str, lexicon: &dyn Lexicon) -> Option<String> {
    if !word.contains('ß') || lexicon.language() == "de-CH" {
        return None;
    }
    let typed: Vec<char> = word.to_lowercase().chars().collect();
    let mut today = String::new();
    for (at, &letter) in typed.iter().enumerate() {
        let vowel = typed
            .get(at + 1)
            .is_some_and(|next| "aeiouyäöü".contains(*next));
        if letter == 'ß' && !vowel {
            today.push_str("ss");
        } else {
            today.push(letter);
        }
    }
    let typed_capital = word.starts_with(char::is_uppercase);
    if !typed_capital && lexicon.listing(&today).is_some() {
        return Some(today);
    }
    match look_up(&today, typed_capital, lexicon) {
        Some(Found::Word(found)) if found.to_lowercase() != word.to_lowercase() => Some(found),
        _ => None,
    }
}

/// Small words that are often written together with the next one.
const FIRST_GERMAN: [&str; 34] = [
    "ab", "all", "am", "an", "auf", "aus", "bei", "da", "das", "den", "der", "des", "die", "ein",
    "er", "es", "gar", "im", "in", "mit", "nicht", "noch", "ob", "so", "um", "unter", "vom", "von",
    "vor", "wie", "wo", "zu", "zum", "zur",
];
const FIRST_ENGLISH: [&str; 27] = [
    "all", "an", "and", "any", "as", "at", "be", "by", "each", "even", "every", "for", "if", "in",
    "is", "it", "never", "no", "not", "of", "on", "or", "so", "that", "the", "to", "with",
];
/// Second words that are more likely than a noun: `inder` for `in der`, but
/// `vorsicht` for `Vorsicht`.
const SHORT_SECOND: &[&str] = &[
    "das", "dem", "den", "der", "des", "die", "dir", "ein", "eine", "einem", "einen", "einer",
    "es", "euch", "hause", "ihm", "ihn", "ihr", "mir", "ort", "sein", "sich", "sie", "uns",
];

/// Whether the word is two words written together (`zuviel`, `inder`): a
/// small word and one of `second`, or any listed word when that is empty.
fn written_together(word: &str, lexicon: &dyn Lexicon, second: &[&str]) -> bool {
    let word = word.to_lowercase();
    let first: &[&str] = if is_german(lexicon) {
        &FIRST_GERMAN
    } else {
        &FIRST_ENGLISH
    };
    first
        .iter()
        .filter_map(|first| word.strip_prefix(first))
        .any(|rest| {
            if second.is_empty() {
                rest.chars().count() >= MIN_LENGTH_CAPITAL
                    && look_up(rest, false, lexicon).is_some()
            } else {
                second.contains(&rest)
            }
        })
}

/// The word with a capital first letter, if it starts with a small one
/// (condition 3, F-72): `baum` gives `Baum`.
pub fn capitalized(word: &str) -> Option<String> {
    let mut chars = word.chars();
    let first = chars.next()?;
    let mut upper = first.to_uppercase();
    // `ß` has no single capital (`SS`): no such word starts with it.
    let capital = upper.next()?;
    if !first.is_lowercase() || upper.next().is_some() {
        return None;
    }
    Some(std::iter::once(capital).chain(chars).collect())
}

/// Condition 5.
pub fn plain_word(word: &str) -> bool {
    if word
        .chars()
        .any(|c| c.is_numeric() || matches!(c, '@' | '/' | '_' | '.'))
    {
        return false;
    }
    let letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
    if !letters.is_empty() && letters.iter().all(|c| c.is_uppercase()) {
        return false;
    }
    // A capital after the first letter: `iPhone`, `PostgreSQL`, `McDonald`.
    !word.chars().skip(1).any(char::is_uppercase)
}

/// Edit distance over characters with swaps of neighbours as one step
/// (optimal string alignment).
pub fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut rows = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in rows.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in rows[0].iter_mut().enumerate() {
        *cell = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut best = (rows[i - 1][j] + 1)
                .min(rows[i][j - 1] + 1)
                .min(rows[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                best = best.min(rows[i - 2][j - 2] + 1);
            }
            rows[i][j] = best;
        }
    }
    rows[a.len()][b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A small dictionary standing in for the engines.
    struct Words {
        language: &'static str,
        listed: &'static [&'static str],
        names: &'static [&'static str],
        /// Free compounds: accepted, but not listed.
        compounds: &'static [&'static str],
        letters: Vec<char>,
    }

    impl Lexicon for Words {
        fn is_correct(&self, word: &str, dot: bool) -> bool {
            self.accepts(word) || dot && self.listed.contains(&format!("{word}.").as_str())
        }
        fn accepts(&self, word: &str) -> bool {
            [self.listed, self.names, self.compounds]
                .iter()
                .any(|words| words.contains(&word))
        }
        fn is_foreign(&self, word: &str) -> bool {
            word == "Shirts"
        }
        fn listing(&self, word: &str) -> Option<Listing> {
            if self.listed.contains(&word) {
                Some(Listing::Word)
            } else {
                self.names.contains(&word).then_some(Listing::Name)
            }
        }
        fn letters(&self) -> &[char] {
            &self.letters
        }
        fn language(&self) -> &str {
            self.language
        }
    }

    fn words(language: &'static str, listed: &'static [&'static str]) -> Words {
        Words {
            language,
            listed,
            names: &[],
            compounds: &[],
            letters: "abcdefghijklmnopqrstuvwxyzäöüß".chars().collect(),
        }
    }

    fn german() -> Words {
        Words {
            names: &["Matthias", "Lisa"],
            compounds: &["Fahrrat", "Hauptstadt"],
            ..words(
                "de-DE",
                &[
                    "Haus",
                    "Mutter",
                    "Ritter",
                    "Mütter",
                    "Fenster",
                    "Fester",
                    "Sonntag",
                    "Montag",
                    "Baum",
                    "Raum",
                    "laufen",
                    "Uhr",
                    "Straße",
                    "Größe",
                    "große",
                    "groß",
                    "für",
                    "Schluss",
                    "muss",
                    "Arbeit",
                    "abriet",
                    "Fahrrad",
                    "in",
                    "der",
                    "Inder",
                    "viel",
                    "zufiel",
                    "Geburtstag",
                    "Garage",
                    "schreiben",
                    "schreibe",
                    "wagen",
                    "Wagen",
                    "Zucker",
                    "Katze",
                    "Post",
                    "und",
                    "abzgl.",
                    "jetzt",
                    "Upgrade",
                    "hissen",
                ],
            )
        }
    }

    fn never(_: &str, _: &str) -> bool {
        false
    }

    fn text(word: &str) -> Candidate<'_> {
        Candidate {
            word,
            dot: false,
            enabled: true,
            span: Span::Text,
        }
    }

    fn check(candidate: Candidate<'_>) -> Result<String, Blocked> {
        correction(candidate, &german(), &never)
    }

    fn becomes(typed: &str, right: &str) {
        assert_eq!(check(text(typed)).as_deref(), Ok(right), "{typed}");
    }

    fn unclear(typed: &str) {
        assert_eq!(check(text(typed)), Err(Blocked::NotUnique), "{typed}");
    }

    #[test]
    fn a_slip_of_the_fingers_with_one_word_beside_it_is_corrected() {
        // Two letters swapped, also the first two.
        becomes("Fesnter", "Fenster");
        becomes("Ahus", "Haus");
        // A letter doubled, a double letter typed once, `ck` and `tz`.
        becomes("Fennster", "Fenster");
        becomes("Fahrad", "Fahrrad");
        becomes("Zuker", "Zucker");
        becomes("Kaze", "Katze");
        // A neighbouring key instead of the right one or beside it.
        becomes("Fensrer", "Fenster");
        becomes("Fenstzer", "Fenster");
        // `y` and `z` on the other keyboard.
        becomes("jetyt", "jetzt");
        // The dots of an umlaut, a letter left out in a long word.
        becomes("Mutzer", "Mutter");
        becomes("Geburstag", "Geburtstag");
    }

    #[test]
    fn a_step_nobody_makes_by_accident_does_not_count_against_swapped_or_doubled_letters() {
        // `Fester` would need an `n` out of nowhere, `Montag` an `S` for `M`.
        becomes("Fesnter", "Fenster");
        becomes("fesnter", "Fenster");
        becomes("Sontag", "Sonntag");
        // A neighbouring key is less certain: `Mutter`, but `Ritter` too.
        unclear("Mitter");
        // `schreibe` with an `n` typed beside the `b` is as likely.
        unclear("schreibne");
    }

    #[test]
    fn a_word_typed_small_can_be_a_noun() {
        becomes("fesnter", "Fenster");
        becomes("fahrad", "Fahrrad");
        // `arbiet` is one step from `Arbeit` and from `abriet`.
        unclear("arbiet");
        // The same letters with and without a capital are two words.
        unclear("wgaen");
        becomes("shcreiben", "schreiben");
        becomes("Shcreiben", "Schreiben");
    }

    #[test]
    fn a_word_that_only_lacks_its_capital_is_unique() {
        becomes("baum", "Baum");
        becomes("haus", "Haus");
        // Three letters are enough here, two are not.
        becomes("uhr", "Uhr");
        let with_ei = words("de-DE", &["Ei"]);
        assert_eq!(
            correction(text("ei"), &with_ei, &never),
            Err(Blocked::TooShort)
        );
        // Correct in small letters, or three letters without a capital
        // form: unchanged.
        assert_eq!(check(text("laufen")), Err(Blocked::Correct));
        assert_eq!(check(text("bau")), Err(Blocked::TooShort));
        becomes("lisa", "Lisa");
        // A compound that is not listed, only without a listed word beside it.
        becomes("hauptstadt", "Hauptstadt");
        unclear("fahrrat");
        assert_eq!(capitalized("über").as_deref(), Some("Über"));
        assert_eq!(capitalized("Baum"), None);
        assert_eq!(capitalized("ßa"), None);
    }

    #[test]
    fn umlauts_and_sharp_s_written_out_are_understood() {
        becomes("fuer", "für");
        becomes("strasse", "Straße");
        becomes("Strasse", "Straße");
        becomes("Muetter", "Mütter");
        becomes("gross", "groß");
        // `Größe` may be meant as well.
        unclear("Grosse");
        // No more than a few of them in one word: each doubles the search.
        assert_eq!(check(text(&"ae".repeat(40))), Err(Blocked::NotUnique));
        // English has no umlauts.
        let english = words("en-US", &["für"]);
        assert_eq!(
            correction(text("fuer"), &english, &never),
            Err(Blocked::NotUnique)
        );
    }

    #[test]
    fn sharp_s_by_the_rules_before_1996_becomes_ss() {
        becomes("Schluß", "Schluss");
        becomes("schluß", "Schluss");
        becomes("muß", "muss");
        // Before a vowel this never was the old spelling.
        unclear("hißen");
        let swiss = words("de-CH", &["Schluss"]);
        assert_eq!(
            correction(text("Schluß"), &swiss, &never),
            Err(Blocked::NotUnique)
        );
    }

    #[test]
    fn two_words_written_together_never_become_another_word() {
        // `Inder` and `zufiel` are words, but `in der` and `zu viel` are meant.
        unclear("inder");
        unclear("zuviel");
    }

    #[test]
    fn condition_1_the_autocorrect_is_off_for_the_document() {
        let off = Candidate {
            enabled: false,
            ..text("Fesnter")
        };
        assert_eq!(check(off), Err(Blocked::Disabled));
        assert_eq!(Blocked::Disabled.condition(), 1);
    }

    #[test]
    fn condition_2_a_correct_word_is_never_changed() {
        for word in ["Haus", "laufen", "Lisa", "Hauptstadt"] {
            assert_eq!(check(text(word)), Err(Blocked::Correct));
        }
        // An abbreviation is right with its full stop only.
        let abbreviation = Candidate {
            dot: true,
            ..text("abzgl")
        };
        assert_eq!(check(abbreviation), Err(Blocked::Correct));
        assert_eq!(check(text("abzgl")), Err(Blocked::NotUnique));
        assert_eq!(Blocked::Correct.condition(), 2);
    }

    #[test]
    fn condition_3_needs_exactly_one_word_one_step_away() {
        // Mutter and Ritter: even the first letter counts for that.
        unclear("Mitter");
        // No word at all.
        unclear("Qwertz");
        assert_eq!(Blocked::NotUnique.condition(), 3);
    }

    #[test]
    fn condition_3_takes_no_step_that_is_no_slip() {
        // Another letter than a neighbouring key, at the first letter, a
        // letter left out in a short word, an ending the dictionary does not
        // know, a name.
        for typed in ["Fenspter", "Gaus", "Garge", "Upgrades", "Mathias"] {
            unclear(typed);
        }
    }

    #[test]
    fn an_apostrophe_left_out_counts_like_a_letter() {
        let english = words(
            "en-GB",
            &["inst", "isn't", "wouldn't", "parents", "parent's"],
        );
        let check = |word| correction(text(word), &english, &never);
        // Not `inst`.
        assert_eq!(check("isnt"), Err(Blocked::NotUnique));
        assert_eq!(check("wouldnt").as_deref(), Ok("wouldn't"));
        assert_eq!(check("would'nt").as_deref(), Ok("wouldn't"));
        // The right form for several parents, not swapped letters.
        assert_eq!(check("parents'"), Err(Blocked::NotUnique));
    }

    #[test]
    fn a_word_of_another_language_is_no_slip() {
        let shorts = words("de-DE", &["Shorts"]);
        assert_eq!(
            correction(text("Shorta"), &shorts, &never).as_deref(),
            Ok("Shorts")
        );
        assert_eq!(
            correction(text("Shirts"), &shorts, &never),
            Err(Blocked::NotUnique)
        );
    }

    #[test]
    fn condition_4_short_words_are_left_alone() {
        assert_eq!(check(text("Hsu")), Err(Blocked::TooShort));
        assert_eq!(check(text("äöü")), Err(Blocked::TooShort));
        assert_eq!(Blocked::TooShort.condition(), 4);
    }

    #[test]
    fn condition_5_digits_inner_capitals_symbols_and_capitals_only() {
        for word in [
            "Fenst3r", "iFenster", "FensTer", "Fen@ster", "Fen/ster", "Fen_ster", "Fen.ster",
            "FENSTR", "ABCD",
        ] {
            assert_eq!(check(text(word)), Err(Blocked::WordShape), "{word}");
        }
        assert!(plain_word("Straße"));
        assert!(plain_word("Fesnter"));
        assert_eq!(Blocked::WordShape.condition(), 5);
    }

    #[test]
    fn condition_6_code_links_quotations_and_other_languages() {
        for span in [Span::Code, Span::Link, Span::Quote, Span::OtherLanguage] {
            let candidate = Candidate {
                span,
                ..text("Fesnter")
            };
            assert_eq!(check(candidate), Err(Blocked::MarkedSpan), "{span:?}");
        }
        assert_eq!(Blocked::MarkedSpan.condition(), 6);
    }

    #[test]
    fn condition_7_a_rejected_correction_is_not_made_again() {
        let rejected = |word: &str, correction: &str| word == "Fesnter" && correction == "Fenster";
        assert_eq!(
            correction(text("Fesnter"), &german(), &rejected),
            Err(Blocked::Rejected)
        );
        assert_eq!(
            correction(text("Ahus"), &german(), &rejected).as_deref(),
            Ok("Haus")
        );
        assert_eq!(Blocked::Rejected.condition(), 7);
    }

    #[test]
    fn keys_that_touch_each_other_are_neighbours() {
        for (a, b) in [
            ('e', 'r'),
            ('e', 'd'),
            ('e', 's'),
            ('g', 'v'),
            ('l', 'ö'),
            ('p', 'ü'),
        ] {
            assert!(neighbours(a, b) && neighbours(b, a), "{a} {b}");
        }
        for (a, b) in [
            ('e', 'e'),
            ('e', 't'),
            ('q', 'y'),
            ('a', 'p'),
            ('ß', 's'),
            ('e', 'v'),
        ] {
            assert!(!neighbours(a, b) && !neighbours(b, a), "{a} {b}");
        }
    }

    #[test]
    fn the_edit_distance_counts_a_swap_as_one_step() {
        assert_eq!(edit_distance("Fesnter", "Fenster"), 1);
        assert_eq!(edit_distance("Fenstr", "Fenster"), 1);
        assert_eq!(edit_distance("Fensster", "Fenster"), 1);
        assert_eq!(edit_distance("Fanster", "Fenster"), 1);
        assert_eq!(edit_distance("Strasse", "Straße"), 2);
        assert_eq!(edit_distance("Tür", "Tur"), 1);
        assert_eq!(edit_distance("", "abc"), 3);
        assert_eq!(edit_distance("gleich", "gleich"), 0);
    }
}
