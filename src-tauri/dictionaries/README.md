# Wörterbücher

Mitgelieferte Hunspell-Wörterbücher der Rechtschreibprüfung von Project Write. Es sind Datenpakete, kein Programmcode: Die App liest sie zur Laufzeit. Jeder Ordner enthält die Affix- und die Wortdatei sowie `LICENSE` mit Herkunft und Lizenztext. Herkunft und Entscheidung: `docs/adr/0024-woerterbuecher.md`.

| Ordner  | Quelle                                             | Lizenz                                     |
| ------- | -------------------------------------------------- | ------------------------------------------ |
| `de-DE` | igerman98 20161207 (Ubuntu-Paket `hunspell-de-de`) | GPL-2.0-or-later                           |
| `de-AT` | igerman98 20161207 (Ubuntu-Paket `hunspell-de-at`) | GPL-2.0-or-later                           |
| `de-CH` | igerman98 20161207 (Ubuntu-Paket `hunspell-de-ch`) | GPL-2.0-or-later                           |
| `en-US` | SCOWL 2020.12.07 (Ubuntu-Paket `hunspell-en-us`)   | SCOWL-Lizenz                               |
| `en-GB` | libreoffice-dictionaries 24.2.1 (`hunspell-en-gb`) | SCOWL-Lizenz laut Debian, LGPL laut README |

`sources/` enthält den Quelltext von igerman98, aus dem die deutschen Wörterbücher erzeugt sind (GPL). `SHA256SUMS` hält die Prüfsummen aller übernommenen Dateien; `tests/language.rs` vergleicht sie.

Die übernommenen Dateien werden nicht von Hand geändert. Eine neue Fassung kommt als Ganzes, mit neuen Prüfsummen und einem neuen Lauf des Korpus (`cargo test --test language`).

## Zusätzliche Wörter

`additional/de.txt` und `additional/en.txt` enthalten richtige Wörter, die den Wörterbüchern oben fehlen: Namen, Orte, neue Wörter, Abkürzungen und Zusammensetzungen aus dem Alltag. Die Listen sind für Project Write von Hand zusammengestellt, ohne fremde Wortlisten, und gehören zur App. Sie gelten für alle Wörterbücher ihrer Sprache, auch für ein vom Nutzer hinzugefügtes. Entscheidung: `docs/adr/0046-autokorrektur-eindeutigkeit.md`.

Ein fehlendes Wort kommt mit seinen Formen in eine eigene Zeile; der Aufbau steht am Anfang von `de.txt`. Danach läuft der Korpus. `[words]` ist für Wörter, zu denen ein Tippfehler korrigiert werden darf, `[names]` für Namen: Sie sind richtig, aber kein Ziel.
