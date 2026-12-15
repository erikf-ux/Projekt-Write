# ADR 0039 – Referenzbibliothek: Verbindungen, Rich Text und Links

- Status: angenommen
- Datum: 15. Dezember 2026
- Ergänzt: ADR 0010 (Referenzbibliothek)

## Kontext

Abschnitt 6 beschreibt die Referenzbibliothek mit „10.000 Dokumenten, 5.000 Medien, 500 Subnetzen, 1.000 Tags und 30.000 bestätigten Verbindungen“. ADR 0010 hat die Verbindungen und die `.pwrite`-Dokumente auf spätere Phasen verschoben. Das Mesh (Phase 11) und das Format (Phase 4/5, heute Version 4) stehen seit Langem; der Generator (Version 2) erzeugt beides noch nicht. Die Messungen des Mesh (ADR 0029) laufen deshalb mit 24.176 statt mit über 50.000 Linien, und kein Lasttest öffnet ein Rich-Text-Dokument der Referenzbibliothek.

## Entscheidungen

1. **Generator-Version 3.** `GENERATOR_VERSION` steigt auf 3, damit eine zwischengespeicherte Bibliothek der E2E-Tests neu entsteht. Alles bleibt aus dem Startwert (`--seed`) reproduzierbar.
2. **Anteile der Formate.** Ein Fünftel der Dokumente ist `.pwrite`, 45 % Markdown, 35 % Reintext. Das Dokument mit 50.000 Wörtern bleibt Markdown, damit die Zielwerte dafür wie bisher gelten.
3. **`.pwrite` über den Weg der App.** Ein Rich-Text-Dokument entsteht wie „Neues Rich-Text-Dokument“ und das erste Speichern: `create_pwrite` mit leerem Inhalt, dann `save_pwrite` mit dem Inhalt. Damit schreibt Rust die Medien in die Hülle, wie bei einem Dokument der App.
4. **Inhalt der `.pwrite`-Dokumente.** Er nutzt alle Knoten und Marks des Formats Version 4 (`docs/pwrite-format.md`), in ähnlichen Anteilen wie das Markdown des Generators:
   - Überschriften, Absätze, Listen (auch mit Buchstaben und römischen Zahlen), Aufgabenlisten, Zitate, Codeblöcke, Trennlinien, Zeilenumbrüche;
   - etwa jedes zwanzigste Dokument mit einer Tabelle mit Kopfzeile;
   - Marks: fett, kursiv, unterstrichen, durchgestrichen, Code, Weblink (`https`) und `lang` (`en-GB`);
   - Medien wie im Markdown: etwa jedes achte Dokument zeigt ein Bild, mit Breite und teils links oder rechts umflossen; etwa jedes zehnte verweist auf eine PDF-Seite (`pdfReference`), teils mit gezeigten Seiten.
5. **Schema geprüft.** Ein Rust-Test schreibt den Inhalt von 40 erzeugten Dokumenten in `tests/fixtures/reference-pwrite.json` und vergleicht ihn bei jedem Lauf. Eine Vitest-Prüfung lädt diese Datei durch dieselbe Prüfung wie die App beim Öffnen (`pwriteContent`, Schema des Editors). So fällt auf, wenn der Generator Rich Text erzeugt, den der Editor ablehnen würde.
6. **Interne Links (Phase 5).** Etwa jedes siebte Markdown- und `.pwrite`-Dokument verlinkt ein bis drei frühere Dokumente (`pwrite://<id>`). Rust leitet daraus beim Speichern die Zeilen von `document_links` ab; im Mesh werden sie zu Verweisen.
7. **30.000 bestätigte Verbindungen** (bei kleineren Bibliotheken drei je Dokument). Sie entstehen über `Mesh::connect`, denselben Weg wie eine im Mesh gezogene Verbindung, also mit der Art `manual`. Verteilung:
   - Die Enden sind Dokumente, Medien und Subnetze, wie sie ein Mensch verbindet: meist Dokument mit Dokument, dann Dokument mit Medium, selten mit einem Subnetz.
   - Ein Teil der Verbindungen bleibt in der Nähe: Das zweite Ende liegt in der Erstellungsreihenfolge nahe am ersten. So entstehen Gruppen statt eines gleichmäßigen Rauschens.
   - Etwa jede zehnte Verbindung trägt eine Notiz.
   - Kein Paar doppelt, kein Knoten mit sich selbst.
8. **Ähnlichkeitsverbindungen nicht erzeugt.** Verbindungen der Art `similarity` entstehen in der App nur aus angenommenen Vorschlägen der Gruppierungsanalyse. Der Generator ruft die Analyse nicht auf, weil sie eine eigene Messung ist und ihr Ergebnis von der Rechenzeit abhängen darf. Abschnitt 6 nennt nur „bestätigte Verbindungen“; die Art ist für Mesh, Speicher und Zeichnen gleich.
9. **Fingerabdruck.** Er enthält zusätzlich alle Zeilen von `document_links` und `mesh_connections`.

## Folgen

- Das Mesh der Referenzbibliothek zeichnet mehr als doppelt so viele Linien. Die Messung in `reference.e2e.ts` gilt unverändert; ihre Grenzen werden nicht angepasst.
- Die Bibliothek wird etwas größer, und ihr Erzeugen dauert länger (gemessen in `docs/bericht-phase-19.md`).
- Rich-Text-Dokumente der Referenzbibliothek gehen durch Suche, Explorer und Mesh wie die übrigen Dokumente. Ein E2E-Test öffnet eines und tippt darin.
