//! The words a dictionary lists one by one (ADR 0046).
//!
//! The German dictionary accepts every noun put together from its parts.
//! The check needs that, nobody can list all compounds. But it also accepts
//! `Fachrad` and `Bonputer`, words nobody means. What a typing error meant,
//! and which suggestion comes first, is therefore decided with the listed
//! words alone: the same entries without the rules for free compounds.
//!
//! The entries are kept apart by their first letter. Hunspell takes `Denken`
//! for a small word at the start of a sentence; here it must be clear
//! whether a word is a noun.

use std::collections::HashSet;

use spellbook::{Dictionary, ParseDictionaryError};

use super::dictionaries::base_language;

/// The lines of an affix file that allow free compounds.
const COMPOUNDING: [&str; 4] = [
    "COMPOUNDFLAG",
    "COMPOUNDBEGIN",
    "COMPOUNDMIDDLE",
    "COMPOUNDEND",
];

/// How a dictionary lists a word.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Listing {
    Word,
    /// A proper name or an abbreviation. It is right as it stands, but no
    /// typing error is corrected to it: `Matthias` and `Mathias` are two
    /// names.
    Name,
}

/// The additional words of a language (`dictionaries/additional/<language>.txt`):
/// right words the dictionaries of 2016 and 2020 do not know, and everyday
/// compounds they only accept as free ones.
#[derive(Debug, Default)]
pub struct AdditionalWords {
    pub words: Vec<String>,
    pub names: Vec<String>,
}

impl AdditionalWords {
    /// A line holds a word and its forms, separated by spaces. `[names]` and
    /// `[words]` start a part, `#` starts a comment. German names also get
    /// their genitive (`Mias`), except after an s sound (`Hans`).
    pub fn parse(text: &str, tag: &str) -> Self {
        let german = base_language(tag) == "de";
        let mut found = Self::default();
        let mut names = false;
        for line in text.lines().map(str::trim) {
            match line {
                "[names]" => names = true,
                "[words]" => names = false,
                _ if line.starts_with('#') => {}
                _ => {
                    for word in line.split_whitespace() {
                        // Swiss German has no ß.
                        let word = match tag {
                            "de-CH" => word.replace('ß', "ss"),
                            _ => word.to_owned(),
                        };
                        if !names {
                            found.words.push(word);
                            continue;
                        }
                        let genitive = (german && !word.ends_with(['s', 'ß', 'x', 'z']))
                            .then(|| format!("{word}s"));
                        found.names.push(word);
                        found.names.extend(genitive);
                    }
                }
            }
        }
        found
    }

    pub fn iter(&self) -> impl Iterator<Item = &str> {
        self.words.iter().chain(&self.names).map(String::as_str)
    }
}

pub struct ListedWords {
    /// Written small: verbs, adjectives, particles.
    small: Dictionary,
    /// Written with a capital, and no name.
    nouns: Dictionary,
    names: Dictionary,
    /// The letters of the language, small.
    letters: Vec<char>,
}

fn is_capital(word: &str) -> bool {
    word.starts_with(char::is_uppercase)
}

/// The small letters of a language from the `TRY` line of its affix file;
/// a–z without one.
fn letters_of(aff: &str) -> Vec<char> {
    let declared = aff
        .lines()
        .find_map(|line| line.strip_prefix("TRY "))
        .unwrap_or("abcdefghijklmnopqrstuvwxyz");
    let mut letters: Vec<char> = Vec::new();
    for letter in declared
        .chars()
        .filter(|c| c.is_alphabetic())
        .flat_map(char::to_lowercase)
    {
        if !letters.contains(&letter) {
            letters.push(letter);
        }
    }
    letters
}

impl ListedWords {
    pub fn new(
        tag: &str,
        aff: &str,
        dic: &str,
        additional: &AdditionalWords,
    ) -> Result<Self, ParseDictionaryError> {
        let german = base_language(tag) == "de";
        let entries: Vec<(&str, &str)> = dic
            .lines()
            .skip(1)
            .map(|line| line.split_once('/').unwrap_or((line, "")))
            .collect();
        // Entries with `h`, `o` or `d` are no words of their own in the
        // German dictionary: they need an ending, stand only in compounds or
        // are forbidden.
        let infinitives: HashSet<&str> = entries
            .iter()
            .filter(|(word, flags)| {
                german
                    && word.ends_with('n')
                    && !is_capital(word)
                    && !flags.contains(['h', 'o', 'd'])
            })
            .map(|(word, _)| *word)
            .collect();
        let mut parts: [Vec<String>; 3] = Default::default();
        for (word, flags) in entries {
            let part = if !is_capital(word) {
                0
            } else if german {
                // `das Schreiben` is the verb `schreiben`, no second word
                // with the same letters like `Wagen` beside `wagen`: that
                // one has compounds of its own (`i`, `j`). Its noun in -ung
                // (`J`) stays: `Regierung` stands only under `Regieren`.
                let verb = flags.chars().all(|flag| matches!(flag, 'S' | 'J' | 'm'))
                    && infinitives.contains(word.to_lowercase().as_str());
                if verb {
                    if flags.contains('J') {
                        parts[1].push(format!("{word}/Jh"));
                    }
                    continue;
                }
                // Names only have a genitive (`S`) or no form at all.
                if flags.chars().all(|flag| flag == 'S') {
                    2
                } else {
                    1
                }
            } else {
                // English writes names with a capital and little else; the
                // days, months and languages are in the additional words.
                2
            };
            parts[part].push(if flags.is_empty() {
                word.to_owned()
            } else {
                format!("{word}/{flags}")
            });
        }
        for word in &additional.words {
            parts[usize::from(is_capital(word))].push(word.clone());
        }
        parts[2].extend(additional.names.iter().cloned());
        let aff: String = aff
            .lines()
            .filter(|line| !COMPOUNDING.iter().any(|rule| line.starts_with(rule)))
            .flat_map(|line| [line, "\n"])
            .collect();
        let load = |part: &[String]| {
            Dictionary::new(&aff, &format!("{}\n{}\n", part.len(), part.join("\n")))
        };
        Ok(Self {
            small: load(&parts[0])?,
            nouns: load(&parts[1])?,
            names: load(&parts[2])?,
            letters: letters_of(&aff),
        })
    }

    /// How the word is listed exactly as it is written: `Denken` is no noun
    /// here, `denken` is a word.
    pub fn listing(&self, word: &str) -> Option<Listing> {
        if !is_capital(word) {
            self.small.check(word).then_some(Listing::Word)
        } else if self.nouns.check(word) {
            Some(Listing::Word)
        } else {
            self.names.check(word).then_some(Listing::Name)
        }
    }

    /// Whether the word is listed, also with a capital at the start of a
    /// sentence.
    pub fn knows(&self, word: &str) -> bool {
        self.small.check(word) || self.nouns.check(word) || self.names.check(word)
    }

    /// The small letters of the language.
    pub fn letters(&self) -> &[char] {
        &self.letters
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AFF: &str = "SET UTF-8\nTRY enßA\nCOMPOUNDBEGIN x\nCOMPOUNDEND z\nNEEDAFFIX h\nONLYINCOMPOUND o\nSFX S Y 1\nSFX S 0 s .\nSFX N Y 1\nSFX N 0 n .\nSFX J Y 1\nSFX J en ung en\n";
    const DIC: &str = "9\nschreiben/I\nSchreiben/SJm\nwagen/I\nWagen/Smij\nRad/Smx\nbau/oz\nLisa/S\nMaße/Nm\nzahl/oz\n";

    fn listed(tag: &str, additional: &str) -> ListedWords {
        ListedWords::new(tag, AFF, DIC, &AdditionalWords::parse(additional, tag)).unwrap()
    }

    #[test]
    fn free_compounds_are_not_listed() {
        let listed = listed("de-DE", "");
        let full = Dictionary::new(AFF, DIC).unwrap();
        assert!(full.check("Radbau"));
        assert_eq!(listed.listing("Radbau"), None);
        assert_eq!(listed.listing("Rads"), Some(Listing::Word));
        assert!(!listed.knows("Bau"));
    }

    #[test]
    fn names_and_words_written_small_are_told_apart() {
        let listed = listed("de-DE", "");
        assert_eq!(listed.listing("Lisas"), Some(Listing::Name));
        assert_eq!(listed.listing("lisa"), None);
        // `das Schreiben` is the verb, `der Wagen` another word than `wagen`.
        assert_eq!(listed.listing("schreiben"), Some(Listing::Word));
        assert_eq!(listed.listing("Schreiben"), None);
        assert!(listed.knows("Schreiben"));
        // Its noun is one (`Regierung` of `Regieren/SJm`).
        assert_eq!(listed.listing("Schreibung"), Some(Listing::Word));
        assert_eq!(listed.listing("Wagen"), Some(Listing::Word));
        assert_eq!(listed.letters(), ['e', 'n', 'ß', 'a']);
    }

    #[test]
    fn a_capital_means_a_name_in_other_languages() {
        let listed = listed("en-US", "[words]\nMonday\n");
        assert_eq!(listed.listing("Rad"), Some(Listing::Name));
        assert_eq!(listed.listing("Monday"), Some(Listing::Word));
    }

    #[test]
    fn additional_words_come_with_their_forms() {
        let text = "# Comment\n[names]\nAylin\n[words]\nPodcast Podcasts\n\nSoße\ngoogeln\n";
        let german = AdditionalWords::parse(text, "de-DE");
        assert_eq!(german.words, ["Podcast", "Podcasts", "Soße", "googeln"]);
        assert!(
            AdditionalWords::parse(text, "de-CH")
                .words
                .contains(&"Sosse".to_owned())
        );
        let listed = listed("de-DE", text);
        assert_eq!(listed.listing("Podcasts"), Some(Listing::Word));
        assert_eq!(listed.listing("googeln"), Some(Listing::Word));
        assert_eq!(listed.listing("Aylin"), Some(Listing::Name));
    }

    #[test]
    fn german_names_get_their_genitive() {
        let names = "[names]\nMia Hans Voß Max Fritz\n[words]\nJob\n";
        let german = AdditionalWords::parse(names, "de-AT");
        assert_eq!(german.names, ["Mia", "Mias", "Hans", "Voß", "Max", "Fritz"]);
        assert_eq!(german.words, ["Job"]);
        // English writes `Mia's`.
        let english = AdditionalWords::parse(names, "en-GB");
        assert_eq!(english.names, ["Mia", "Hans", "Voß", "Max", "Fritz"]);
    }
}
