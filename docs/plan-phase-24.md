# Plan Phase 24 – Qualitätsdurchgang

Stand: 24. Dezember 2026. Vom Auftraggeber nach dem Bericht zu Phase 23 freigegeben: „Setze fort, Verbrenne meine tokens verwende mehrere agenten ua mache es perfekt“.

## Ziel

Alle Phasen des Master-Prompts und die Wünsche des Auftraggebers aus den Phasen 15 bis 23 sind umgesetzt. Diese Phase fügt keinen neuen großen Baustein hinzu. Sie prüft die ganze App noch einmal von Grund auf, gegen den Master-Prompt und gegen die Wünsche des Auftraggebers, und behebt, was dabei als falsch oder lückenhaft belegt wird.

„Perfekt“ heißt hier prüfbar:

1. Kein bekannter Weg, auf dem Text verloren geht oder still überschrieben wird.
2. Was die Oberfläche anbietet, tut sie auch, in beiden Sprachen, beiden Designs, mit Maus und mit Tastatur.
3. Jeder belegte Befund ist behoben und durch einen Test abgesichert, oder er steht mit Begründung im Bericht.

## Arbeitsweise

Mehrere parallele Agenten, wie vom Auftraggeber gewünscht, jeder in einer eigenen Arbeitskopie:

1. **Prüfen:** 14 Prüfer lesen je einen Bereich vollständig, prüfen ihn gegen die zugehörigen Abschnitte des Master-Prompts und die ADRs und bedienen die echte App. Sie ändern nichts am Projekt. Ein Befund zählt nur mit Beleg: ein fehlschlagender Test, ein Lauf der echten App oder eine genaue Ableitung im Code.
2. **Beheben:** Jeder Befund wird zuerst durch einen fehlschlagenden Test nachgestellt, dann behoben. Lässt er sich nicht nachstellen, wird er verworfen.
3. **Gegenlesen:** Andere Agenten lesen die gesamte Änderung noch einmal unabhängig, bevor sie in CI geht.
4. **Zusammenführen, Prüfungen, CI, Bericht** in einer Hand.

| Bereich    | Inhalt                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------- |
| Markdown   | Round-Trip, Verlustschutz, `.pwrite`, Umwandeln, Export, Druck                           |
| Editor     | Schreibfläche, Tabellen, Listen, Einfügen, Suchen und Ersetzen, Statistik, Kontextmenü   |
| Code       | Code-Editor im Vergleich mit VS Code, externe Dateien, Kodierung, Änderungen von außen   |
| Dokumente  | Autosave, Entwürfe, Wiederherstellung, Historie, Papierkorb, Sitzung                     |
| Bibliothek | Datenbank, Migrationen, Backup und Wiederherstellung, Umzug, Sperre                      |
| Struktur   | Subnetze, Tags, Explorer, globale Suche                                                  |
| Medien     | Import, Galerie, Bilder, PDF, Office-Anhänge, Medien-Handler                             |
| Mesh       | Bedienung, Physik, Vorschläge, Tastatur, Last                                            |
| Sprache    | Rechtschreibung, Autokorrektur (kurze Wörter), Regeln, Wörterbücher, LanguageTool        |
| Sicherheit | KI-Assistent gegen die Unterlagen der Anbieter, CSP, Rechte, Eingaben, Protokoll         |
| Rahmen     | Menüs, Kürzel, Dialoge, Einstellungen, Themes, Wischen und Scrollen, Tastatur, ARIA      |
| Aussehen   | Bildschirmfotos aller Ansichten in hell und dunkel, Deutsch und Englisch, mehrere Größen |
| Texte      | Alle Texte der Oberfläche in beiden Sprachen, Dokumentation gegen den Stand des Codes    |
| Lieferung  | Abhängigkeiten, Lizenzen, Installer, CI, Testlücken                                      |

## Pakete

| Paket | Inhalt                                                                      |
| ----- | --------------------------------------------------------------------------- |
| A     | Plan, Prüfwerkzeug, Bestandsaufnahme durch die 14 Prüfer, Liste der Befunde |
| B     | Behebungen in Rust, jede mit einem Test, der vorher scheitert               |
| C     | Behebungen in der Oberfläche, jede mit einem Test, der vorher scheitert     |
| D     | Sichtprüfung und Feinschliff des Aussehens                                  |
| E     | Unabhängiges Gegenlesen, alle Prüfungen, E2E, CI, Doku, Bericht, Stopp      |

## Grenzen

- Funktionen, die Abschnitt 5 als „später“ nennt, kommen nicht hinzu, solange der Auftraggeber sie nicht verlangt hat.
- Funktionierende Module ändern sich nur mit nachvollziehbarem Grund (Abschnitt 24).
- Entscheidungen aus ADRs bleiben, solange kein Befund sie widerlegt. Ändert sich eine, bekommt sie eine neue ADR.
- Keine neue Abhängigkeit ohne Begründung in `docs/dependencies.md`.
- macOS bleibt zurückgestellt.

## Abnahme

- Alle belegten Befunde der Stufen 1 (Datenverlust, Sicherheit, Absturz) und 2 (Funktion tut nicht, was sie anbietet) sind behoben und durch Tests abgesichert.
- Befunde der Stufen 3 und 4 sind behoben oder stehen mit Begründung im Bericht.
- Alle Tests früherer Phasen bleiben grün. Kein Test ist abgeschwächt.
- Die Zielwerte aus Abschnitt 6 sind nicht schlechter als in CI-Lauf 163.
- `npm run check`, rustfmt, Clippy (mit und ohne `--features e2e`), `cargo test`, Lizenzliste und E2E mit Netzwerkaufzeichnung sind lokal grün, danach CI unter Windows und Linux.
- Bericht `docs/bericht-phase-24.md`, danach Stopp.
