# Bericht Phase 20 – Start und Suchindex

Stand: 20. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Nach der Freigabe von Phase 19 hat der Auftraggeber „Start and index“ gewählt: die beiden offenen Befunde F-67 (Kaltstart unter Windows) und F-66 (Suchindex wächst). Plan in `docs/plan-phase-20.md`, Entscheidungen in ADR 0040.
- **Arbeitsweise:** ohne parallele Agenten.
- **Keine neue Abhängigkeit, keine Migration.**
- **Entscheidung des Auftraggebers (20. Dezember 2026):** Die Prüfung beim Start lässt die Suchtabellen aus. Das ändert ADR 0020, Punkt 14.

## Was wurde implementiert?

| Teil                            | Inhalt                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zeitmarken beim Öffnen          | `Library::open` schreibt die Dauer jedes Schritts ins Protokoll: Ordner, Datenbank, Prüfung und Migration, Medien, Dokumente, Suchindex. Das Aufräumen danach bekommt eine eigene Zeile. Der E2E-Test gibt beides bei jedem gemessenen Kaltstart aus („Opening the library in Rust …“).              |
| Prüfung beim Start (F-67)       | Im WAL-Modus prüft die App beim Start jede gewöhnliche Tabelle einzeln, aber nicht mehr die FTS5-Tabellen und ihre Schattentabellen. Die halten nur abgeleitete Daten. Die Prüfung der ganzen Datenbank 10 s nach dem Öffnen deckt sie weiter ab und baut den Suchindex neu auf, wenn sie scheitert. |
| Suchindex zusammenführen (F-66) | Ein Hintergrundauftrag führt beide FTS5-Tabellen in Schritten von höchstens 500 Seiten zusammen: 30 s nach dem Öffnen, danach alle 10 Minuten. Jeder Schritt hält die Schreibsperre allein, Speichern wechselt sich mit ihm ab. Ist nichts zu tun, kostet das einen kurzen Schritt.                  |
| Generator Version 4             | Der Generator führt den Index am Ende zusammen, wie die App es über die Zeit im Hintergrund täte, und nennt die Größe vorher und nachher. Der Fingerabdruck bleibt gleich (er enthält den Suchindex nicht).                                                                                          |

## Messung

Erste Messung im Container (Release, Kopie der Referenzbibliothek): Die Prüfung je Tabelle kostete 530–580 von 630–680 ms für das Öffnen, zwei Drittel davon die Schattentabellen von FTS5.

Wege gegen das Wachstum des Index, an einer Kopie mit 3 000 Bearbeitungen:

| Weg                                 | Speichern (Median / 95 %) | Index danach | Aufwand                                 |
| ----------------------------------- | ------------------------- | ------------ | --------------------------------------- |
| nichts (bisher)                     | 0,8 / 8,9 ms              | +46 MB       | –                                       |
| `secure-delete`                     | 68 / 132 ms               | +7 MB        | jedes Speichern 85-mal langsamer        |
| `merge` in Schritten von 500 Seiten | 0,8 / 8,3 ms              | +0,5 MB      | 116 Schritte von ~21 ms, zusammen 1,8 s |
| `optimize` am Stück                 | –                         | wie `merge`  | 2,2 s Schreibsperre am Stück            |

Referenzbibliothek (volle Größe): Suchindex nach den Bearbeitungen 417 MB, zusammengeführt 239 MB. Die Datei schrumpft nicht; die frei gewordenen Seiten nehmen späteres Wachstum auf.

Öffnen der Referenzbibliothek in Rust, aus dem Protokoll:

| Wo                     | Phase 19 (Lauf 142)                          | Phase 20                             |
| ---------------------- | -------------------------------------------- | ------------------------------------ |
| Container (E2E, Debug) | 584 ms, davon Prüfung 462 ms                 | 327 ms, davon Prüfung 185 ms         |
| Container (Release)    | 580 ms, davon Prüfung 470 ms                 | 360 ms, davon Prüfung 260 ms         |
| CI Linux               | 695 ms, davon Prüfung 465 ms                 | 422 ms, davon Prüfung 257 ms         |
| CI Windows             | 1 284–1 428 ms, davon Prüfung 1 036–1 197 ms | 461–472 ms, davon Prüfung 319–328 ms |

Kaltstart bis zur Eingabe mit der Referenzbibliothek (Ziel ≤ 2 s, Grenze im Test 10 s):

| Wo              | Lauf 140 (Phase 18) | Lauf 141 (Phase 19) | Lauf 142    | Phase 20    |
| --------------- | ------------------- | ------------------- | ----------- | ----------- |
| Container (E2E) | –                   | 2,28 s              | 2,26 s      | 1,82 s      |
| CI Linux        | –                   | 2,07 s              | 3,50 s      | 3,00 s      |
| CI Windows      | 2,61–2,75 s         | 4,24–4,26 s         | 3,76–3,97 s | 2,40–2,54 s |

## Welche Tests wurden durchgeführt?

| Test                                                     | Ergebnis                                     |
| -------------------------------------------------------- | -------------------------------------------- |
| `npm run check` (Prettier, ESLint, Typen, Vitest)        | 1 001 Tests in 67 Dateien bestanden          |
| rustfmt, Clippy mit und ohne `e2e`, `cargo test`         | 696 Rust-Tests bestanden                     |
| Neu: `merging_gives_back_the_space_of_edits`             | bestanden                                    |
| Neu: `the_start_check_leaves_out_only_the_search_tables` | bestanden                                    |
| Neu: Zeitmarken (`summary_names_every_step_in_order`)    | bestanden                                    |
| Generator-Test: Index nach dem Zusammenführen kleiner    | bestanden                                    |
| Volle E2E-Suite mit Netzwerktest (Linux), zweimal        | 24 von 24 Spec-Dateien, keine Netzverbindung |
| Lizenzliste                                              | unverändert                                  |

## Was konnte nicht getestet werden und warum?

- **Beschädigter Suchindex beim Start:** Ein beschädigter Index fällt jetzt erst der Prüfung im Hintergrund auf. Dass sie ihn findet und neu aufbaut, belegt der bestehende Test `a_damaged_search_index_is_found_and_rebuilt`. Wie sich die Suche in den 10 s davor verhält, hängt von der Art des Schadens ab und ist nicht getestet.
- **Windows:** nur in CI.
- **Referenzgerät:** Alle Werte stammen aus dem Container und aus CI.

## Offene Fehler

- **F-66 (behoben):** siehe oben.
- **F-67 (behoben):** Unter Windows in CI startet die App mit der Referenzbibliothek jetzt in 2,40–2,54 s, schneller als vor Phase 19 (2,61–2,75 s). Das Öffnen in Rust dauert 0,46–0,47 s statt 1,28–1,43 s. Das Ziel von 2 s verfehlt der CI-Rechner weiter, wie schon vor Phase 19; die Grenze im Test ist 10 s, das Ziel gilt für das Referenzgerät.
- **F-68 (offen, Beobachtung):** Unter Linux in CI dauerte der Kaltstart mit der Referenzbibliothek in den Läufen 142 und 143 3,0–3,5 s, in Lauf 141 2,07 s. Rust braucht davon nur 0,42 s (Lauf 143). Der Rest entfällt auf die Oberfläche: vom Beginn des Öffnens bis zur Eingabe 1,7 s statt 1,0 s in Lauf 141. Im Container sind es 1,82 s insgesamt; dort lässt sich das nicht nachstellen. Phase 20 ändert an der Oberfläche nichts. Ich beobachte den Wert in den nächsten Läufen.

## Gefundene Widersprüche und Abweichungen

1. **ADR 0020, Punkt 14:** Die Suchtabellen fallen aus der Prüfung beim Start. Der Auftraggeber hat das am 20. Dezember 2026 gewählt.
2. **Tippen im großen Rich-Text-Dokument:** Im Container lag der Wert für 95 % der Tasten bei 55–56 ms, knapp über dem Ziel von 50 ms (Grenze 500 ms), wie in CI-Lauf 141 unter Linux (53 ms). Das Zusammenführen im Hintergrund lief laut Protokoll 30 s nach dem Öffnen und war Minuten vor dem Tipptest fertig. Ich werte das als Schwankung des Containers mit Software-Rendering.

Weitere Werte aus Lauf 143:

| Messung                                          | Ziel    | Linux           | Windows           |
| ------------------------------------------------ | ------- | --------------- | ----------------- |
| Mesh: Zoom / Zusammenziehen / Verschieben (95 %) | ≤ 33 ms | 19 / 19 / 19 ms | 16 / 16 / 16 ms   |
| Tippen im größten Rich-Text-Dokument (95 %)      | ≤ 50 ms | 39 ms           | 17–19 ms          |
| Reproduzierbar (Fingerabdruck)                   | gleich  | f6df99e9…       | 73a8b6ea… (1 000) |

## Entscheidungen (ADR)

- 0040 Start messen und den Suchindex zusammenführen; Prüfung beim Start ohne Suchtabellen.
- 0020 Nachtrag: Punkt 14 geändert.

## CI

| Lauf | Ergebnis                                                                                                                                        | Inhalt                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 142  | grün: Prüfungen und E2E (24/24) unter Linux und Windows, Reproduzierbarkeit, Audit, Installer, Installieren/Entfernen                           | Zeitmarken, Zusammenführen im Hintergrund, Generator Version 4 |
| 143  | grün: Prüfungen und E2E (24/24) unter Linux und Windows, Reproduzierbarkeit, Audit, Installer, Installieren/Entfernen; Netzwerktest ohne Befund | Prüfung beim Start ohne Suchtabellen                           |

## Nächster Schritt

Freigabe durch den Auftraggeber.

Vom Auftraggeber am 21. Dezember 2026 freigegeben.
