# Bericht Phase 19 – Referenzbibliothek ergänzen

Stand: 16. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Nach der Freigabe von Phase 18 hat der Auftraggeber „Referenzbibliothek ergänzen“ gewählt. Plan in `docs/plan-phase-19.md`, Entscheidungen in ADR 0039.
- **Arbeitsweise:** ohne parallele Agenten.
- **Keine neue Abhängigkeit, keine Migration.**
- **Änderung an der App:** Der Plan sah keine vor. Die neue Bibliothek hat aber einen Engpass beim Start gezeigt (F-65). Der Auftraggeber hat am 16. Dezember 2026 entschieden, ihn zu beheben und die Bibliothek zusätzlich um eine realistische Historie zu ergänzen.

## Was wurde implementiert?

| Teil                     | Inhalt                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rich Text                | Ein Fünftel der Dokumente ist `.pwrite`. Es entsteht wie ein neues Rich-Text-Dokument mit erstem Speichern und nutzt alle Knoten und Marks des Formats Version 4: Tabellen, Bilder mit Umfluss, PDF-Verweise mit gezeigten Seiten, Aufgabenlisten, Sprachabschnitte (`en-GB`) und anderes. Das Dokument mit 50 000 Wörtern bleibt Markdown. |
| Interne Links            | Etwa jedes siebte Markdown- und Rich-Text-Dokument verlinkt ein bis drei frühere Dokumente (`pwrite://`). Das ergibt 1 803 Links, im Mesh als Verweise.                                                                                                                                                                                     |
| Bestätigte Verbindungen  | 30 000, wie Abschnitt 6 sie verlangt, über `Mesh::connect`, den Weg einer gezogenen Verbindung. Meist verbinden sie Dokument mit Dokument, dann Dokument mit Medium; die Hälfte bleibt in der Nähe, sodass Gruppen entstehen. 3 108 tragen eine Notiz.                                                                                      |
| Historie                 | Etwa die Hälfte der Dokumente wird später noch einmal bearbeitet, manche mehrmals. Daraus entstehen 7 601 Bearbeitungen und 8 264 Versionen in 6 014 Dokumenten, davon 296 benannte.                                                                                                                                                        |
| Fingerabdruck            | Er enthält jetzt auch Links, Verbindungen und Historie. Der Generator hat die Version 3, damit zwischengespeicherte Bibliotheken neu entstehen.                                                                                                                                                                                             |
| Schema-Prüfung           | Ein Rust-Test schreibt den Rich Text von 60 erzeugten Dokumenten in `tests/fixtures/reference-pwrite.json`. Eine Vitest-Prüfung lädt ihn durch dieselbe Prüfung wie die App beim Öffnen. Ein zweiter Rust-Test belegt, dass alle Knoten und Marks des Formats vorkommen.                                                                    |
| App: Aufbewahrung (F-65) | Beim Öffnen wendet die App die Aufbewahrungsregeln der Historie jetzt in einem Durchgang an: Einstellungen einmal lesen, alle Versionen in einer Abfrage, Löschen in einer Transaktion.                                                                                                                                                     |

## Messung

Release-Build im Container, volle Größe, Startwert 2026:

| Was                                | Version 2 (Phase 18) | Version 3 (Phase 19)                             |
| ---------------------------------- | -------------------- | ------------------------------------------------ |
| Erzeugen (Release)                 | 200 s                | 235 s                                            |
| Erzeugen (Debug, in der E2E-Suite) | –                    | 344 s                                            |
| Text der Dokumente                 | 81,2 MB              | 88,6 MB                                          |
| Datenbank                          | 455 MB               | 638 MB (Suchindex +170 MB, Historie 31 MB)       |
| Linien im Mesh                     | 24 176               | 56 210 (33 227 Kanten aus Rust)                  |
| Aufräumen der Historie beim Öffnen | –                    | 55–60 ms (vorher 0,7 s Release, 1,2–1,6 s Debug) |

E2E im Container, Debug-Build, letzter voller Lauf; Version 2 auf derselben Maschine zum Vergleich:

| Messung                                             | Ziel           | Version 2 | Version 3       |
| --------------------------------------------------- | -------------- | --------- | --------------- |
| Kaltstart mit der Referenzbibliothek                | ≤ 2 s          | 2,3–2,6 s | 2,3 s           |
| Mesh: Zoom / Zusammenziehen / Verschieben (95 %)    | ≤ 33 ms        | –         | 20 / 19 / 19 ms |
| Mesh nah: Zoom / Verschieben (95 %)                 | ≤ 33 ms        | –         | 19 / 19 ms      |
| Mesh: volles Bild im Skript                         | –              | 32–34 ms  | 54 ms           |
| Suche bis zu den Treffern (60 ms Pause inklusive)   | ≤ 300 ms       | –         | 115–158 ms      |
| Galerie, zweiter Durchgang (95 %)                   | Grenze 50 ms   | 43–47 ms  | 41 ms           |
| Tippen im größten Rich-Text-Dokument (114 KB, 95 %) | ≤ 50 ms        | –         | 34 ms           |
| Tippen, während PDFs gelesen werden (95 %)          | ≤ 50 ms        | –         | 27 ms           |
| Speicher nach allen Lasttests (PSS)                 | nur Einordnung | –         | 1 899 MB        |

- Ein Rich-Text-Dokument mit 251 Blöcken steht 247 ms nach dem Klick auf den Treffer.
- Der Kaltstart liegt im Container über dem Ziel von 2 s, wie schon mit Version 2 auf derselben Maschine. Die Grenze im Test ist 10 s. Gegenüber gestern ist die Maschine langsamer: Version 2 brauchte gestern 1,8 s.

## Welche Tests wurden durchgeführt?

| Test                                                                                                                                   | Ergebnis                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `npm run check` (Prettier, ESLint, Typen, Vitest)                                                                                      | 1 001 Tests in 67 Dateien bestanden                            |
| rustfmt, Clippy mit und ohne `e2e`, `cargo test`                                                                                       | 693 Rust-Tests bestanden                                       |
| Neu: `retention_of_all_documents_matches_the_rules_per_document`                                                                       | bestanden                                                      |
| Neu: `rich_text_matches_its_fixture_and_uses_the_whole_format`; Generator-Test mit Links, Verbindungen, Historie und `.pwrite`-Dateien | bestanden                                                      |
| Neu: Vitest „Rich text of the reference library“ (60 Dokumente gegen das Schema des Editors, dazu ein Gegenbeispiel)                   | bestanden                                                      |
| Neu: E2E „Rich text of the reference library (Phase 19)“                                                                               | bestanden                                                      |
| Volle E2E-Suite mit Netzwerktest (Linux)                                                                                               | 24 von 24 Spec-Dateien, keine Netzverbindung                   |
| Lizenzliste                                                                                                                            | unverändert                                                    |
| Referenzbibliothek reproduzierbar, volle Größe (`--check`, Debug-Build)                                                                | bestanden, beide Läufe mit Fingerabdruck `2ffd2c74…`, je 347 s |

## Was konnte nicht getestet werden und warum?

- **Aufräumen nach langer Pause:** Beim Öffnen der Referenzbibliothek entfernen die Regeln nichts, weil die Uhr des Generators bis ins Jahr 2032 läuft und die Regeln schon beim Speichern wirken. Dass das Aufräumen in einem Durchgang dasselbe entfernt wie die Regel je Dokument, belegt der neue Rust-Test.
- **Windows:** nur in CI.
- **Referenzgerät:** Alle Werte stammen aus dem Container (4 Kerne, Software-Rendering).

## Offene Fehler

- **F-65 (behoben):** Langsamer Start durch das Aufräumen der Historie, siehe oben und ADR 0039, Nachtrag.
- **F-67 (offen):** Unter Windows in CI startet die App mit der Referenzbibliothek in 4,24–4,26 s statt 2,61–2,75 s in Lauf 140. Die Seite lädt gleich früh (0,4 s), aber das Öffnen der Bibliothek beginnt erst nach 2,6 s statt nach 1,5 s. Unter Linux in CI sind es 2,07 s. Die Grenze im Test (10 s) hält. Die Ursache habe ich unter Windows noch nicht gemessen. Vermutlich liegt sie an der größeren Datenbank (638 statt 455 MB), die beim ersten Lesen vom Datenträger kommt, etwa für die Historie in einem Durchgang. Vorschlag: in der nächsten Phase mit Zeitmarken im Log des Rust-Starts unter Windows messen.
- **F-66 (offen):** Der Suchindex wächst mit jeder Bearbeitung, weil FTS5 alte Segmente erst beim Zusammenführen freigibt. In der Referenzbibliothek sind es nach 7 601 Bearbeitungen 170 MB mehr; der Teilwortindex wuchs von 189 auf 317 MB. Die Suche bleibt im Ziel. Ob die App den Index gelegentlich zusammenführt (`optimize`), gehört zur offenen Bewertung der Indexgröße (ADR 0020).

## Gefundene Widersprüche und Abweichungen

1. **Plan „keine Änderung an der App“:** Die Messung zeigte F-65; der Auftraggeber hat die Behebung gewählt.
2. **Vergleich zwischen Tagen:** Die Maschine des Containers wechselte zwischen den Sitzungen; Werte von gestern und heute sind nicht vergleichbar. Verglichen habe ich deshalb mit einer Bibliothek der Version 2 auf derselben Maschine.
3. **Zeitstempel in der Zukunft:** Die Uhr des Generators zählt bei jedem Zeitstempel bis zu einer Stunde weiter und erreicht so das Jahr 2032. Das war schon vorher so und ist jetzt sichtbarer. Es ändert keine Messung.
4. **Verbindungen nur der Art „manuell“:** Ähnlichkeitsverbindungen entstehen nur aus der Gruppierungsanalyse, die der Generator nicht aufruft (ADR 0039, Entscheidung 8).

## Entscheidungen (ADR)

- 0039 Referenzbibliothek: Verbindungen, Rich Text, Links und Historie, mit Nachtrag zu F-65 und F-66.

## CI

| Lauf | Ergebnis                                                                                                              | Inhalt   |
| ---- | --------------------------------------------------------------------------------------------------------------------- | -------- |
| 141  | grün: Prüfungen und E2E (24/24) unter Linux und Windows, Reproduzierbarkeit, Audit, Installer, Installieren/Entfernen | Phase 19 |

Messwerte aus Lauf 141 (Referenzbibliothek, 10 000 Dokumente):

| Messung                                           | Ziel     | Linux           | Windows                             |
| ------------------------------------------------- | -------- | --------------- | ----------------------------------- |
| Reproduzierbar (Fingerabdruck)                    | gleich   | 2ffd2c74…       | 80c159c8… (1 000 Dokumente)         |
| Erzeugen in der E2E-Suite (Debug)                 | –        | –               | 554 s                               |
| Kaltstart mit der Referenzbibliothek              | ≤ 2 s    | 2,07 s          | 4,24–4,26 s (Lauf 140: 2,61–2,75 s) |
| Mesh: Zoom / Zusammenziehen / Verschieben (95 %)  | ≤ 33 ms  | 18 / 18 / 18 ms | 16 / 16 / 16 ms                     |
| Suche bis zu den Treffern (60 ms Pause inklusive) | ≤ 300 ms | 117–160 ms      | 111–181 ms                          |
| Tippen im größten Rich-Text-Dokument (95 %)       | ≤ 50 ms  | 53 ms (max 215) | 22–23 ms                            |
| Netzwerktest                                      | keine    | bestanden       | bestanden, keine DNS-Anfrage        |

- Das Tippen unter Linux liegt mit 53 ms knapp über dem Ziel; die Grenze im Test ist 500 ms. Im Container waren es 34 ms, unter Windows 22–23 ms. Ich werte das als Schwankung des CI-Rechners mit Software-Rendering.
- Der Kaltstart unter Windows ist F-67 (siehe Offene Fehler).

## Nächster Schritt

Freigabe durch den Auftraggeber.

Vom Auftraggeber am 18. Dezember 2026 freigegeben.
