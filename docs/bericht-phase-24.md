# Bericht Phase 24 – Qualitätsdurchgang

Stand: 25. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Freigabe des Auftraggebers vom 24. Dezember 2026: „Setze fort, Verbrenne meine tokens verwende mehrere agenten ua mache es perfekt“.
- **Plan:** `docs/plan-phase-24.md`.
- **Arbeitsweise:** mehrere Prüfer nebeneinander, jeder mit eigener Arbeitskopie. Jeder Befund brauchte einen Beleg, bevor er zählte. Andere Prüfer haben die Änderungen danach unabhängig gegengelesen.
- **Neue Abhängigkeiten:** keine. SQLx steigt von 0.9.0 auf 0.9.1, die gepatchte Kopie von `sqlx-sqlite` ist gelöscht (ADR 0018); SQLite bleibt bei 3.54.1. `windows-sys` nutzt drei weitere Teile derselben Fassung.
- **Migration der Bibliothek:** keine. PDF- und Office-Dateien liest die App nach dem Update einmal neu für die Suche.

## Ergebnis in Kürze

- **238 belegte Befunde, alle behoben.** 30 davon betrafen Datenverlust, Sicherheit oder Absturz, 70 Funktionen, die nicht taten, was sie anbieten, 138 Sonderfälle und kleine Mängel. Die Liste steht in `docs/befunde-phase-24.md`.
- **Text geht auf keinem bekannten Weg mehr verloren.** Das betraf vor allem Tippen während des Speicherns, Schließens oder Beendens, Abstürze mit externen Dateien, `.pwrite`-Dateien, die sich nicht anzeigen lassen, und Tabellen in Markdown.
- **Die Autokorrektur verändert keine richtigen Wörter mehr:** 0 von 4.669 im Prüfkorpus, vorher 166. Sie verbessert 252 statt 125 von 440 deutschen Tippfehlern und macht dabei keine falsche Korrektur mehr (vorher 32).
- **Tests:** 1.589 Vitest-Tests (vorher 1.070), 883 Rust-Tests (vorher 766), 25 E2E-Specs.
- **CI:** Lauf 167, 168 und 169 auf Linux und Windows grün, der letzte mit allen Behebungen.

## Was wurde implementiert?

| Bereich                         | Befunde | Die wichtigsten Behebungen                                                                                                                                                                                                    |
| ------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dokumente und Wiederherstellung | 29      | Eingaben während Speichern, Schließen und Beenden bleiben erhalten; Entwürfe auch für externe Dateien; die Historie enthält den Stand vor der ersten Änderung                                                                 |
| Schreibfläche                   | 25      | Einfügen aus Word und Excel, Tabellen ändern, Aufgabenlisten, Suchen und Ersetzen ab dem Cursor, `Tab` in Textdateien                                                                                                         |
| Markdown, Formate, Export       | 19      | Kein Textverlust bei Tabellen, Kommentaren und Link-Definitionen; der Export der Bibliothek zeigt Fortschritt, nennt Verluste und lässt sich abbrechen                                                                        |
| Code-Editor und externe Dateien | 24      | Änderungen von außen werden sicher erkannt; „Speichern unter“ fragt vor dem Ersetzen; Tasten wie in VS Code auch auf deutscher Tastatur                                                                                       |
| Bibliothek und Backup           | 15      | Die Aufbewahrung löscht nur eigene tägliche Backups; Wiederherstellen mischt keinen Text aus der alten Bibliothek ein                                                                                                         |
| Struktur, Explorer, Suche       | 23      | Umlaute und ß in jeder Schreibweise, getrennte Wörter in PDFs; Rückgängig nimmt Kopien keine Subnetze und Tags mehr                                                                                                           |
| Medien und Mesh                 | 20      | Import mit problematischen Dateien, PDF-Ansicht, gemeinsames Kontextmenü in Explorer und Galerie; Mesh-Vorschläge finden Texte mit gleichem Thema                                                                             |
| Sprachprüfung und Autokorrektur | 14      | Eindeutigkeit statt Raten (ADR 0046), Absätze nach ihrer Sprache                                                                                                                                                              |
| KI-Assistent und Sicherheit     | 16      | Verständliche Meldungen, Kürzungen nur mit Hinweis, sicheres Abbrechen; hineingezogene Links ersetzen die App nicht mehr                                                                                                      |
| App-Hülle, Bedienung, Aussehen  | 31      | Tastenkürzel wirken nicht hinter Dialogen, der Fokus bleibt, wo er hingehört, Platz auch bei 200 % Zoom, Kontrastmodus von Windows                                                                                            |
| Gegenlesen der Behebungen       | 21      | Zwei Prüfer fanden Fehler in den Behebungen selbst, zwei davon der Stufe 1: Fremdtext ohne Version überschrieben, letztes vollständiges Backup verdrängt; der E2E-Lauf zeigte dazu ein stockendes Tippen mit verborgenem Mesh |
| Lieferung                       | 1       | Nach einem kurz vollen Datenträger ging alles Weitere beim Neustart verloren, obwohl die App es als gespeichert meldete (LIE-1); behoben mit SQLx 0.9.1                                                                       |

Die Wünsche aus den Phasen 15 bis 23 wurden mitgeprüft. Beim Wischen (F-71) bewegte sich im Einstellungsdialog bei 50, 100, 150 und 200 % nur der Inhalt; Seite, Baum und Text dahinter blieben stehen.

## Messung

Lokal (Container ohne Grafikkarte, Debug-Build, Linux, letzter vollständiger Lauf):

| Messung                                               | Wert                     | Ziel                     |
| ----------------------------------------------------- | ------------------------ | ------------------------ |
| Kaltstart mit der Referenzbibliothek                  | 1,57 s                   | ≤ 2 s                    |
| Kaltstart, kleine Bibliothek                          | 0,67 s                   | ≤ 2 s                    |
| Kaltstart, Tabs der letzten Sitzung                   | 1,38 s                   | ≤ 2 s                    |
| Tippen, 50.000 Wörter, Sprachprüfung an               | Median 28 ms, 95 % 55 ms | 95 % ≤ 50 ms             |
| Tippen in der Code-Datei mit 10.001 Zeilen            | Median 26 ms, 95 % 46 ms | 95 % ≤ 50 ms             |
| Tippen, während PDFs gelesen werden                   | Median 20 ms, 95 % 32 ms | 95 % ≤ 50 ms             |
| Galerie, zweiter Durchgang                            | Median 38 ms, 95 % 45 ms | Testgrenze 50 ms         |
| Arbeitsspeicher im Leerlauf, Referenzbibliothek (PSS) | 605 MB                   | ≤ 500 MB (Referenzgerät) |
| Netzwerk                                              | keine Verbindung         | keine Verbindung         |

- **Galerie:** Der Wert liegt in diesem Container nahe an der Testgrenze und schwankt mit dem Rechner: Der Stand vor Phase 24 kam an einem Tag auf 40 bis 45 und auf 47 bis 56 ms (95 %). Den Anteil, der an der App lag, behebt REV-20. Danach bestand der neue Stand den Test im Wechsel mit dem alten zweimal (47 und 48 ms), der alte kam auf 50 und 54 ms.
- **Galerie, erster Durchgang** (Vorschaubilder werden erst geladen): 68 bis 90 ms gegenüber 66 bis 73 ms vor Phase 24 (95 %, Testgrenze 150 ms). Die Bereiche überlappen sich; eine Ursache in der App haben wir nicht gefunden. Unter Windows gibt es keinen Unterschied.

## Welche Tests wurden durchgeführt?

- **`npm run check`:** Prettier, ESLint, Typprüfung, 1.589 Vitest-Tests.
- **Rust:** rustfmt, Clippy mit und ohne `--features e2e`, 883 Tests, Lizenzliste ohne Abweichung.
- **E2E lokal (Linux):** 25 von 25 Specs mit Netzwerkaufzeichnung bestanden, keine Verbindung nach außen. In zwei Läufen davor scheiterte je einmal nur die Zeitgrenze der Galerie (51 und 52 statt 50 ms, siehe Messung).
- **Neue Prüfungen der Phase:**
  - Zufällige Befehlsfolgen: 3.000 Abläufe aus Speichern, Schließen, Umwandeln, Wiederherstellen, Änderungen von außen und Beenden, ohne Hänger und ohne Textverlust.
  - Autokorrektur gegen einen Korpus richtiger Wörter und Tippfehler; ein zweiter Korpus mit 210 richtigen Wörtern blieb unverändert.
  - Bildschirmfotos aller Ansichten in hell und dunkel, Deutsch und Englisch, in mehreren Fenstergrößen und mit 150 und 200 % Zoom.
- **Geänderte Tests:** Einige alte Tests hielten fehlerhaftes Verhalten fest, zum Beispiel den Abbruch des ganzen Exports bei einer nicht lesbaren Datei. Sie prüfen jetzt das richtige Verhalten. Abgeschwächt wurde kein Test.
- **CI:** Lauf 169 auf Linux und Windows grün (siehe unten).

## Was konnte nicht getestet werden und warum?

- **Windows von Hand:** Der Container ist ein Linux-System. Nur gelesen oder nur von CI geprüft sind: das sichere Beenden von LanguageTool nach einem Absturz der App, der Kontrastmodus in WebView2, die Tasten „Zurück“ und „Aktualisieren“ mancher Tastaturen und das erneute Öffnen einer Datei, die noch in Word offen ist.
- **Echte Zwischenablage von Word und Excel, Druckdialog, echte KI-Anbieter:** Dafür braucht es die Programme oder einen Schlüssel. Die Schritte stehen in `docs/handtests.md`.
- **Screenreader:** nicht benutzt. Geprüft sind ARIA-Regeln, Kontraste und die Bedienung per Tastatur.
- **macOS:** weiterhin zurückgestellt.

## Offene Fehler

Kein bekannter Fehler der Stufen 1 und 2 ist offen. Bekannte Grenzen:

- **Autokorrektur:** 162 von 801 geprüften Substantiven bleiben klein, wenn es dasselbe Wort auch klein geschrieben gibt, zum Beispiel „essen“. Das ist Absicht: Die App rät nicht.
- **Tippen direkt nach dem Öffnen** eines längeren Dokuments liegt unter Linux meist knapp über dem Ziel von 50 ms (95 %), siehe „CI“. Das war schon vor Phase 24 so.
- **Speicher im Leerlauf** mit der Referenzbibliothek: rund 600 MB im Debug-Build, wie in Phase 23. Das Ziel von 500 MB gilt für das Referenzgerät und ist dort noch zu messen.
- **Fotos aus früheren Importen** behalten gedrehte Maße in den Angaben; das Bild selbst wird richtig gezeigt.
- **Mesh:** Werden mehrere Elemente auf einmal auf ein Subnetz gezogen, braucht Rückgängig einen Schritt je Element.
- **Code:** Die Einrückung lässt sich in der Statusleiste nicht umstellen.

## Gefundene Widersprüche und Abweichungen

- **Autokorrektur weicht vom Master-Prompt ab (ADR 0046):** Bedingung 3 in Abschnitt 14 lässt eine Korrektur zu, wenn es genau einen Vorschlag mit einem Schritt Abstand gibt. Das hat auch richtige Wörter ersetzt, die den Wörterbüchern von 2016 fehlen, zum Beispiel `gescannt` durch `gespannt`. Jetzt ändert die App nur noch Ausrutscher der Finger, und im Zweifel nichts.
  - Der Preis: Von 180 englischen Tippfehlern korrigiert sie 86 statt 98 richtig, dafür keinen falsch (vorher 2).
- **Zwei alte Annahmen in ADRs korrigiert:** ADR 0014 (Link-Definitionen in Markdown) und ADR 0021 (eine nicht lesbare Datei brach den ganzen Export ab).

## Entscheidungen (ADR)

- **ADR 0046** (neu): Die Autokorrektur ändert ein Wort nur, wenn die Korrektur eindeutig ist.
- Ergänzt: ADR 0012 (hinter Dialogen wirken nur Zoom und Beenden), 0014 und 0021 (Markdown und Export), 0015 und 0016 (externe Dateien, Entwürfe), 0017, 0020 und 0038 (Struktur und Suche), 0025, 0026, 0032, 0043, 0044 und 0045.

## CI

| Lauf | Linux                                                                                                                                                     | Windows                                                                                         |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 164  | Sperre einer eben geschlossenen Bibliothek (REV-16)                                                                                                       | Clippy: Vergleich, der nur unter Windows immer wahr ist                                         |
| 165  | Fußzeile der Startseite (REV-18); ein Test, der schon bei der Zwischenmeldung einer Wiederherstellung weiterging; Galerie einmal 54 statt höchstens 50 ms | Anfrage an eine fremde Adresse (REV-17); Fußzeile (REV-18); Import einer Textdatei ohne Meldung |
| 166  | grün, 25 von 25 E2E-Specs                                                                                                                                 | Derselbe Test zum Import; sonst grün                                                            |
| 167  | grün, 25 von 25 E2E-Specs                                                                                                                                 | grün, beide Durchläufe, keine Verbindung nach außen gesehen                                     |
| 168  | grün, 25 von 25 E2E-Specs                                                                                                                                 | grün, beide Durchläufe, keine Verbindung nach außen gesehen                                     |
| 169  | grün, 25 von 25 E2E-Specs                                                                                                                                 | grün, beide Durchläufe, keine Verbindung nach außen gesehen                                     |

- Behoben sind die Befunde und der Test, der zu früh weiterging. Clippy läuft seit Lauf 164 auch im Container für Windows, bevor ein Stand in die CI geht.
- **Beim Vergleich der Messwerte von Lauf 165** fiel auf, dass große Dokumente unter Linux 4 s zum Öffnen brauchten (REV-19). Das ist behoben.
- **Galerie:** Zuerst hielten wir die höheren Werte für Schwankung des Rechners. Der Vergleich im Wechsel zeigte danach eine echte Ursache: Der Fokusrahmen um die Galerie lag außerhalb seines Bereichs und kostete beim Scrollen 3 bis 4 ms je Bild (REV-20). Er liegt jetzt innen und ist dadurch auch am Fensterrand zu sehen. Die Grenze von 50 ms bleibt.
- **Mesh:** Beim Vergleich der Messwerte von Lauf 168 fiel auf, dass das Mesh der Referenzbibliothek unter Windows erst nach 4,3 s erschien (Lauf 163: 2,6 s). Es wurde beim Öffnen zweimal gelesen (REV-21). Im Wechsel gemessen, erstes Bild in diesem Container: vor Phase 24 2,3 und 2,7 s, ohne Behebung 3,6 s, mit Behebung 2,6 und 2,8 s, im vollen E2E-Lauf danach 2,5 s.
- **Import ohne Meldung:** Die App hat richtig gearbeitet (Lauf 166). Seit dieser Phase bleiben Fehlermeldungen stehen, bis man sie schließt; die Meldung zum Import verdeckt eine frühere nur kurz. Der Test fragte unter Windows weiter das alte, schon entfernte Element ab und sucht jetzt gezielt die neue Meldung.

Messwerte der CI im Vergleich (Lauf 163 war der Abschluss von Phase 23; die Rechner der CI sind von Lauf zu Lauf unterschiedlich schnell):

| Messung                          | Linux 163        | Linux 168        | Linux 169        | Windows 163      | Windows 168      | Windows 169      |
| -------------------------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- | ---------------- |
| Kaltstart mit 10.000 Dokumenten  | 1.820 ms         | 1.530 ms         | 1.218 ms         | 1.784 ms         | 1.833 ms         | 1.057 ms         |
| 50.000 Wörter öffnen (drei Mal)  | 385, 298, 329 ms | 352, 305, 304 ms | 267, 241, 284 ms | 262, 235, 244 ms | 272, 248, 250 ms | 147, 136, 150 ms |
| Tippen in 50.000 Wörtern, 95 %   | 42 ms            | 42 ms            | 33 ms            | 20,6 ms          | 18,8 ms          | 16,9 ms          |
| Galerie, zweiter Durchgang, 95 % | 39 ms            | 39 ms            | 34 ms            | 18,8 ms          | 17,1 ms          | 16,7 ms          |
| Mesh, Zoom, 95 %                 | 21 ms            | 18 ms            | 19 ms            | 16,7 ms          | 16,9 ms          | 16,5 ms          |
| Arbeitsspeicher nach allem       | 1.964 MB         | 1.840 MB         | 1.944 MB         | 379 MB           | 336 MB           | 319 MB           |
| Mesh, erstes Bild (REV-21)       | 3.227 ms         | 3.813 ms         | 2.251 ms         | 2.557 ms         | 4.252 ms         | 1.752 ms         |

Lauf 168 traf langsame Rechner, ähnlich wie Lauf 163; Lauf 167 und 169 trafen schnelle. Vergleichen lassen sich deshalb vor allem 163 und 168. Bis auf das erste Bild des Mesh sind die Werte dort etwa gleich oder besser. Das Mesh hat REV-21 behoben: Unter Windows erscheint es in Lauf 169 nach 1,8 s, in Lauf 167 auf ähnlich schnellen Rechnern nach 2,7 bis 3,1 s.

**Nicht am Ziel:** Tippen direkt nach dem Öffnen eines Dokuments mit 251 Absätzen unter Linux. In Lauf 169 waren es 54 ms statt höchstens 50 ms (95 %); die Mitte liegt bei 17 ms, der langsamste Anschlag bei 262 ms. Das war schon vorher so: Fünf grüne Läufe vor Phase 24 lagen zwischen 39 und 77 ms (Lauf 163: 77 ms), die Läufe 165 bis 169 zwischen 31 und 68 ms. Unter Windows sind es 14 bis 21 ms. Der Test bricht erst ab 500 ms ab; er soll nur grobe Fehler finden, weil die Rechner der CI schwanken.

## Nächster Schritt

Phase 24 ist abgeschlossen. Die Arbeit ruht bis zur Freigabe.

Vorschläge für danach:

1. **Handtests unter Windows** mit dem Installer aus diesem CI-Lauf (`docs/handtests.md`).
2. **Autokorrektur mit dem Wort davor:** „das zimmer“ würde zu „das Zimmer“, „zimmer“ allein bliebe stehen. Das schließt die größte verbliebene Lücke und braucht eine Entscheidung, weil die Regel mehr ändert als heute.
3. **Eigener Durchgang für die Leistung:** Der Prüflauf dazu brach in dieser Phase ab. Beginnen würde er mit den ersten Anschlägen nach dem Öffnen und dem Speicher im Leerlauf.
