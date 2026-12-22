# ADR 0040 – Start messen und den Suchindex zusammenführen

- Status: angenommen; Entscheidung 2 geändert durch ADR 0041
- Datum: 18. Dezember 2026
- Ergänzt: ADR 0020 (Suche), ADR 0039 (Referenzbibliothek)

## Kontext

Phase 19 hat zwei Befunde hinterlassen (`docs/plan-phase-20.md`):

- F-67: Der Kaltstart mit der Referenzbibliothek ist unter Windows in CI von 2,7 auf 4,2 s gestiegen. Unter Linux in CI sind es 2,07 s. Das Protokoll der App sagt nicht, welcher Schritt beim Öffnen wie lange dauert.
- F-66: FTS5 schreibt bei jeder Änderung eines Dokuments ein neues Segment mit Löschmarken. Freigegeben wird der Platz erst, wenn Segmente zusammengeführt werden. Das automatische Zusammenführen (`automerge`) erreicht die ältesten Segmente selten, deshalb bleiben die Löschmarken liegen. Nach 7 601 Bearbeitungen hat der Index der Referenzbibliothek 421 statt 243 MB.

## Entscheidungen

1. **Zeitmarken beim Öffnen.** `Library::open` schreibt eine Zeile ins Protokoll mit der Gesamtzeit und den Schritten: Ordner, Datenbank, Prüfung und Migration, Medien, Dokumente, Suchindex. Das Aufräumen beim Start (`housekeeping`) bekommt eine eigene Zeile. Der E2E-Test der Referenzbibliothek liest beide aus dem Protokoll und gibt sie mit den Messwerten aus, unter Linux und Windows.
2. **Zusammenführen im Hintergrund.** Ein Hintergrundauftrag der Bibliothek führt beide FTS5-Tabellen zusammen, erst 30 s nach dem Öffnen und danach alle 10 Minuten:
   - Ein Schritt ist der FTS5-Befehl `merge` mit −500: Er schreibt höchstens etwa 500 Seiten und führt dabei auch Segmente verschiedener Ebenen zusammen, bis nur eines übrig ist.
   - Jeder Schritt hält die Schreibsperre des Suchindex, damit er sich mit dem Speichern abwechselt. Ein Speichern wartet höchstens einen Schritt ab (im Container meist 21 ms, einmal 390 ms).
   - Der Auftrag hört auf, sobald ein Schritt nichts mehr schreibt: `total_changes()` steigt dann um weniger als 2. Das ist das Kennzeichen, das die FTS5-Dokumentation dafür nennt.
   - Schließen bricht den Auftrag ab wie die Prüfung im Hintergrund. Ein abgebrochener Schritt ist eine eigene Transaktion und bleibt ganz oder gar nicht.
3. **Verworfen:** `secure-delete` entfernt Einträge sofort. Das macht aber jedes Speichern 85-mal langsamer (Median 68 statt 0,8 ms). `optimize` am Stück hält die Schreibsperre 2,2 s. `VACUUM` bräuchte noch einmal den Platz der ganzen Datenbank und sperrt sie. Die Datei schrumpft deshalb nicht: Die frei gewordenen Seiten bleiben in der Freiliste und nehmen späteres Wachstum auf.
4. **Generator Version 4.** Der Generator führt den Index am Ende zusammen, wie es die App über die Zeit im Hintergrund täte. Die Zusammenfassung nennt die Größe des Index vorher und nachher. Der Fingerabdruck enthält den Suchindex nicht und bleibt gleich; `GENERATOR_VERSION` steigt trotzdem, damit die E2E-Tests eine zusammengeführte Bibliothek bekommen.
5. **Prüfung beim Start ohne Suchtabellen** (Änderung an ADR 0020, Punkt 14; vom Auftraggeber am 20. Dezember 2026 gewählt). CI-Lauf 142 hat gezeigt: Unter Windows dauert die Prüfung je Tabelle 1,04–1,20 s von 1,3–1,4 s für das Öffnen der Referenzbibliothek, unter Linux 0,47 s. Zwei Drittel davon entfallen auf die Schattentabellen von FTS5. Diese halten nur Daten, die aus den anderen Tabellen und den Dateien abgeleitet sind.
   - Die Prüfung beim Start nimmt jetzt nur gewöhnliche Tabellen (`pragma_table_list` mit dem Typ `table`). FTS5-Tabellen und ihre Schattentabellen fehlen.
   - Die Prüfung der ganzen Datenbank 10 s nach dem Öffnen deckt sie weiter ab und baut den Suchindex neu auf, wenn sie scheitert (ADR 0020, Punkt 14).
   - Folge: Ist der Suchindex beschädigt, kann die Suche in den ersten 10 s nach dem Öffnen scheitern. Dokumente, Medien und alle anderen Tabellen sind geprüft, bevor die App etwas schreibt.
   - Im Container: Prüfung 260 statt 470 ms, Öffnen der Referenzbibliothek 360 statt 580 ms (Release).
