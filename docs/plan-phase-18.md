# Plan Phase 18 – Text in PDFs und Office-Dateien durchsuchen

Stand: 10. Dezember 2026. Freigegeben vom Auftraggeber nach Phase 17 („Suche in PDFs/Office“).

## Ziel

Die globale Suche (Phase 9, ADR 0020) findet Medien bisher nur über Titel, Beschreibung, Tags, Subnetze und Dateinamen. Künftig findet sie auch den Text in PDFs und in Word-, Excel- und PowerPoint-Dateien (`.docx`, `.xlsx`, `.pptx`). Ein Treffer in einer PDF öffnet sie auf der Seite mit dem Treffer. Entscheidungen in ADR 0038.

## Pakete

| Paket | Inhalt                                                                                                                                                                                                                                                                                                                  |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Rust: Migration 0012 mit dem Text der Medien je Seite; der Text steht im Suchindex wie der Text eines Dokuments. Text aus Office-Dateien liest Rust selbst, im Hintergrund nach dem Öffnen der Bibliothek und nach einem Import. Befehle zum Abholen offener PDFs, zum Speichern ihres Textes und zum Lesen der Seiten. |
| B     | Oberfläche: liest den Text offener PDFs mit PDF.js im Hintergrund, eine PDF und eine Seite nach der anderen, mit Pausen für die Eingabe. Die Suche zeigt, wie viele PDFs noch gelesen werden.                                                                                                                           |
| C     | Treffer: Ausschnitt aus dem Text des Mediums; ein PDF-Treffer öffnet die Seite mit dem Treffer.                                                                                                                                                                                                                         |
| D     | Prüfungen, Messung mit der Referenzbibliothek (Dauer, Größe des Index), E2E, Doku, Bericht, Stopp.                                                                                                                                                                                                                      |

## Abnahme

- Vitest, Rust-Tests und E2E für jedes Paket; die ganze Suite mit Netzwerktest grün; CI auf Windows und Linux grün.
- Keine neue Abhängigkeit.
- Tippen bleibt im Ziel (95 % ≤ 50 ms), während PDFs im Hintergrund gelesen werden.
- Oberflächentexte auf Deutsch und Englisch.
- `.pwrite`, Markdown und `.pwsettings` bleiben unverändert. Die Bibliothek bekommt Migration 0012; ältere App-Stände behandeln sie wie jede neuere Bibliothek.
- Bericht `docs/bericht-phase-18.md`, danach Stopp.
