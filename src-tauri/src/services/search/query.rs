//! Turns what the user typed into FTS5 queries (section 19, ADR 0020).
//!
//! * Rust builds every query itself: each word is quoted (`"` doubled), so
//!   `C++` or a lone `"` never reach FTS5 as syntax.
//! * Signs around a word are dropped (`"rote Katze"`, `(Haus)`, `Haus,`),
//!   except `+` and `#` at its end (`C++`, `C#`). Characters without width
//!   (soft hyphen) are dropped everywhere, as in the indexed text.
//! * Each word is widened by its spellings: `ß`/`ss`, `ä`/`ae`, `ö`/`oe`,
//!   `ü`/`ue`, each place on its own. `Strasse` becomes
//!   `"strasse"* OR "straße"*`.
//! * Words query (`search_words`): every word must match, as a word or the
//!   beginning of one. A word that ends in a sign (`C++`) must match as a
//!   whole word: its beginning alone (`c`) would match nearly everything.
//!   So must a single character (`e`): as a beginning it matches almost
//!   every text, and the prefix index of section 19 starts at two.
//! * A sign inside a word (`E-Mail`, `geht's`, `Bericht.pdf`) makes the
//!   words index look for its pieces side by side, whatever stands between
//!   them, in every column.
//! * The words index loses a sign at the end (`C++` becomes `c`). With three
//!   or more characters such a word must also occur as typed (`exact`);
//!   otherwise `C++` would find every text with a lone `C`.
//! * Parts query (`search_parts`, trigram): every word of three or more
//!   characters must occur inside a word; shorter words must still match
//!   in the words index (FTS5's trigram cannot look for them).

use crate::database::fts::quote_term;

/// More words than this are ignored.
pub const MAX_TERMS: usize = 16;
/// Characters of one word; longer words are cut.
pub const MAX_TERM_CHARS: usize = 100;
/// Spellings of one word at most (the word itself included).
pub const MAX_SPELLINGS: usize = 16;
/// The trigram tokenizer needs three characters.
const MIN_PART_CHARS: usize = 3;

const SPELLINGS: [(&str, &str); 4] = [("ß", "ss"), ("ä", "ae"), ("ö", "oe"), ("ü", "ue")];

/// The FTS5 expressions of one search. `None` means the index has nothing
/// to look for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Expressions {
    /// For `search_words`.
    pub words: Option<String>,
    /// For `search_parts`.
    pub parts: Option<String>,
    /// Words below three characters, for `search_words`, that parts hits
    /// must match as well.
    pub short_words: Option<String>,
    /// Words that end in a sign, for `search_parts`, that words hits must
    /// contain as typed.
    pub exact: Option<String>,
    /// The same words one by one.
    pub exact_terms: Vec<ExactTerm>,
}

/// A word that ends in a sign: words hits must contain it as typed, each such
/// word wherever it stands.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ExactTerm {
    /// For `search_parts`.
    pub parts: String,
    /// Its spellings, for the columns `search_parts` does not hold (tags,
    /// subnets, metadata).
    pub typed: Vec<String>,
}

impl Expressions {
    pub fn is_empty(&self) -> bool {
        self.words.is_none()
    }
}

/// Characters without width: they split a word for FTS5, but nobody sees
/// them. Texts copied from web pages carry soft hyphens.
pub(crate) fn is_invisible(ch: char) -> bool {
    matches!(
        ch,
        '\u{ad}' | '\u{200b}'..='\u{200d}' | '\u{2060}' | '\u{feff}'
    )
}

/// A letter, a digit or a combining mark (`ü` typed as `u` and U+0308).
fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '\u{300}'..='\u{36f}')
}

/// A sign that belongs to the word before it: `C++`, `C#`.
fn is_ending_sign(ch: char) -> bool {
    matches!(ch, '+' | '#')
}

/// One typed word as it is looked up: lower case, umlauts as one character,
/// without invisible characters and without the signs around it.
fn normalized(raw: &str) -> String {
    let mut term = String::with_capacity(raw.len());
    for ch in raw.to_lowercase().chars().filter(|ch| !is_invisible(*ch)) {
        let umlaut = match (ch, term.chars().last()) {
            ('\u{308}', Some('a')) => 'ä',
            ('\u{308}', Some('o')) => 'ö',
            ('\u{308}', Some('u')) => 'ü',
            _ => {
                term.push(ch);
                continue;
            }
        };
        term.pop();
        term.push(umlaut);
    }
    term.trim_start_matches(|ch| !is_word_char(ch))
        .trim_end_matches(|ch| !is_word_char(ch) && !is_ending_sign(ch))
        .chars()
        .take(MAX_TERM_CHARS)
        .collect()
}

/// The words of a search: split at white space, without repeats, and only
/// words with a letter or digit.
pub fn terms(input: &str) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    for raw in input.split_whitespace() {
        let term = normalized(raw);
        if term.chars().any(char::is_alphanumeric) && !terms.contains(&term) {
            terms.push(term);
        }
        if terms.len() == MAX_TERMS {
            break;
        }
    }
    terms
}

/// A piece of a word: fixed text, or a place with a second spelling.
enum Piece<'a> {
    Fixed(&'a str),
    Either {
        typed: &'a str,
        other: &'a str,
        /// The other spelling is the likely one. `ue` after a vowel or `q`
        /// is mostly no umlaut (`Steuer`, `Mauer`, `Quelle`).
        likely: bool,
    },
}

fn pieces(term: &str) -> Vec<Piece<'_>> {
    let mut pieces = Vec::new();
    let mut fixed = 0;
    let mut at = 0;
    while let Some(ch) = term[at..].chars().next() {
        let pair = SPELLINGS.iter().find_map(|(special, plain)| {
            if term[at..].starts_with(special) {
                Some((*special, *plain))
            } else if term[at..].starts_with(plain) {
                Some((*plain, *special))
            } else {
                None
            }
        });
        let Some((typed, other)) = pair else {
            at += ch.len_utf8();
            continue;
        };
        if fixed < at {
            pieces.push(Piece::Fixed(&term[fixed..at]));
        }
        let likely = typed != "ue" || !term[..at].ends_with(['a', 'e', 'o', 'q']);
        pieces.push(Piece::Either {
            typed,
            other,
            likely,
        });
        at += typed.len();
        fixed = at;
    }
    if fixed < term.len() {
        pieces.push(Piece::Fixed(&term[fixed..]));
    }
    pieces
}

/// The spellings of a word (in lower case), the word itself first. Every
/// place varies on its own: `Steuerpruefung` must reach `Steuerprüfung`,
/// not only `Steürprüfung`. A word with more places than
/// [`MAX_SPELLINGS`] allows gets its likely spellings.
pub fn spellings(term: &str) -> Vec<String> {
    let pieces = pieces(term);
    let likely: Vec<bool> = pieces
        .iter()
        .filter_map(|piece| match piece {
            Piece::Either { likely, .. } => Some(*likely),
            Piece::Fixed(_) => None,
        })
        .collect();
    let write = |changed: &dyn Fn(usize) -> bool| {
        let mut place = 0;
        let mut spelling = String::with_capacity(term.len());
        for piece in &pieces {
            match piece {
                Piece::Fixed(text) => spelling.push_str(text),
                Piece::Either { typed, other, .. } => {
                    spelling.push_str(if changed(place) { other } else { typed });
                    place += 1;
                }
            }
        }
        spelling
    };
    let mut found = vec![term.to_owned()];
    let mut add = |spelling: String| {
        if found.len() < MAX_SPELLINGS && !found.contains(&spelling) {
            found.push(spelling);
        }
    };
    if 1_usize << likely.len().min(16) <= MAX_SPELLINGS {
        for combination in 1..1_usize << likely.len() {
            add(write(&|place| combination >> place & 1 == 1));
        }
    } else {
        // The likely spelling, everything changed, then one place apart
        // from the likely one.
        add(write(&|place| likely[place]));
        add(write(&|_| true));
        for other in 0..likely.len() {
            add(write(&|place| likely[place] != (place == other)));
        }
    }
    found
}

fn word_group(term: &str) -> String {
    // A word that ends in a sign, and a single character, match as whole
    // words only.
    let prefix = term.chars().count() > 1 && term.chars().last().is_some_and(is_word_char);
    let alternatives: Vec<String> = spellings(term)
        .iter()
        .map(|spelling| {
            let quoted = quote_term(spelling);
            if prefix { format!("{quoted}*") } else { quoted }
        })
        .collect();
    format!("({})", alternatives.join(" OR "))
}

fn part_group(term: &str) -> String {
    let alternatives: Vec<String> = spellings(term)
        .iter()
        .filter(|spelling| spelling.chars().count() >= MIN_PART_CHARS)
        .map(|spelling| quote_term(spelling))
        .collect();
    format!("({})", alternatives.join(" OR "))
}

fn join(groups: Vec<String>) -> Option<String> {
    (!groups.is_empty()).then(|| groups.join(" AND "))
}

/// The expressions for what the user typed.
pub fn expressions(input: &str) -> Expressions {
    let terms = terms(input);
    let (long, short): (Vec<&String>, Vec<&String>) = terms
        .iter()
        .partition(|term| term.chars().count() >= MIN_PART_CHARS);
    let parts = join(long.iter().map(|term| part_group(term)).collect());
    let signed: Vec<&&String> = long
        .iter()
        .filter(|term| term.ends_with(is_ending_sign))
        .collect();
    Expressions {
        exact: join(signed.iter().map(|term| part_group(term)).collect()),
        exact_terms: signed
            .iter()
            .map(|term| ExactTerm {
                parts: part_group(term),
                typed: spellings(term),
            })
            .collect(),
        words: join(terms.iter().map(|term| word_group(term)).collect()),
        short_words: parts
            .as_ref()
            .and(join(short.iter().map(|term| word_group(term)).collect())),
        parts,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spellings_cover_sharp_s_and_umlauts_both_ways() {
        assert_eq!(spellings("strasse"), ["strasse", "straße"]);
        assert_eq!(spellings("straße"), ["straße", "strasse"]);
        assert_eq!(spellings("mueller"), ["mueller", "müller"]);
        assert_eq!(spellings("müller"), ["müller", "mueller"]);
        assert_eq!(spellings("haus"), ["haus"]);
        let both = spellings("muellerstrasse");
        assert!(both.contains(&"müllerstraße".to_owned()), "{both:?}");
        assert!(both.len() <= MAX_SPELLINGS);
    }

    #[test]
    fn many_umlauts_stay_below_the_limit() {
        let many = spellings("äöüßaeoeuessaeoeuessaeoeuess");
        assert_eq!(many.len(), MAX_SPELLINGS);
    }

    #[test]
    fn every_place_of_a_word_varies_on_its_own() {
        for (typed, meant) in [
            ("steuerpruefung", "steuerprüfung"),
            ("wasserstrasse", "wasserstraße"),
            ("feuertuer", "feuertür"),
            ("messstrasse", "messstraße"),
            ("maeuse", "mäuse"),
            // Five places: more than all combinations fit.
            (
                "strassenmaeusefuettergeraetemesse",
                "straßenmäusefüttergerätemesse",
            ),
        ] {
            assert!(spellings(typed).contains(&meant.to_owned()), "{typed}");
        }
    }

    #[test]
    fn signs_around_a_word_and_invisible_characters_are_dropped() {
        assert_eq!(
            terms("\"rote Katze\" (Haus), ste* Hund?"),
            ["rote", "katze", "haus", "ste", "hund"]
        );
        assert_eq!(
            terms("C++, (C#) „E-Mail“ 24.12."),
            ["c++", "c#", "e-mail", "24.12"]
        );
        assert_eq!(
            terms("Kranken\u{ad}haus Mu\u{308}ller"),
            ["krankenhaus", "müller"]
        );
    }

    #[test]
    fn terms_are_lower_case_without_repeats_and_signs_only() {
        assert_eq!(
            terms("  Haus  HAUS \" ++ C++ Straße "),
            ["haus", "c++", "straße"]
        );
        assert!(terms("\"").is_empty());
        assert_eq!(terms(&"a ".repeat(40)).len(), 1);
        let many: String = (0..40).map(|i| format!("w{i} ")).collect();
        assert_eq!(terms(&many).len(), MAX_TERMS);
        assert_eq!(terms(&"x".repeat(500))[0].chars().count(), MAX_TERM_CHARS);
    }

    #[test]
    fn words_are_quoted_and_widened() {
        let built = expressions("Strasse C++");
        assert_eq!(
            built.words.as_deref(),
            Some(r#"("strasse"* OR "straße"*) AND ("c++")"#)
        );
        assert_eq!(
            built.parts.as_deref(),
            Some(r#"("strasse" OR "straße") AND ("c++")"#)
        );
        assert_eq!(built.short_words, None);
        assert_eq!(built.exact.as_deref(), Some(r#"("c++")"#));
        assert_eq!(built.exact_terms.len(), 1);
        assert_eq!(built.exact_terms[0].parts, r#"("c++")"#);
        assert_eq!(built.exact_terms[0].typed, ["c++"]);
        assert_eq!(
            expressions("Übung++").exact_terms[0].typed,
            ["übung++", "uebung++"]
        );
        assert_eq!(expressions("haus c#").exact, None);
        assert_eq!(expressions("E-Mail").exact, None);
    }

    #[test]
    fn a_quote_is_doubled() {
        let built = expressions("a\"b");
        assert_eq!(built.words.as_deref(), Some(r#"("a""b"*)"#));
        assert_eq!(built.parts.as_deref(), Some(r#"("a""b")"#));
    }

    #[test]
    fn short_words_only_search_words() {
        let built = expressions("ab");
        assert_eq!(built.words.as_deref(), Some(r#"("ab"*)"#));
        assert_eq!(expressions("e").words.as_deref(), Some(r#"("e")"#));
        assert_eq!(built.parts, None);
        assert_eq!(built.short_words, None);

        let mixed = expressions("ab haus");
        assert_eq!(mixed.parts.as_deref(), Some(r#"("haus")"#));
        assert_eq!(mixed.short_words.as_deref(), Some(r#"("ab"*)"#));
    }

    #[test]
    fn nothing_to_look_for() {
        assert!(expressions("").is_empty());
        assert!(expressions("\"").is_empty());
        assert!(expressions(" + - * ").is_empty());
    }
}
