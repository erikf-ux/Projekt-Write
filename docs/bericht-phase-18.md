# Bericht Phase 18 – Text in PDFs und Office-Dateien durchsuchen

Stand: 11. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Nach der Freigabe von Phase 17 hat der Auftraggeber „Suche in PDFs/Office“ gewählt. Plan in `docs/plan-phase-18.md`, Entscheidungen in ADR 0038.
- **Abweichung vom Master-Prompt:** Abschnitt 5 führt die Volltextsuche in PDFs unter „Später“. Abschnitt 17 sagt zu Office-Dateien: „Project Write liest, konvertiert und startet nichts aus ihr“. Der Auftraggeber hat die Abweichung am 11. Dezember 2026 bestätigt („PDF und Office“). Gelesen wird nur Text; nichts wird konvertiert, ausgeführt oder geöffnet.
- **Arbeitsweise:** ohne parallele Agenten, in vier Paketen nacheinander.
- **Keine neue Abhängigkeit:** PDF.js war schon in der Oberfläche, `zip` schon in Rust. Den XML-Text liest ein kleiner eigener Leser ohne DTD und ohne eigene Entitäten.

## Was wurde implementiert?

| Paket | Inhalt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Migration 0012: Tabellen `media_texts` (Zustand, Version des Lesers, abgeschnitten) und `media_text_pages` (Text je Seite). Der Suchindex nimmt nach der Beschreibung den Text des Mediums auf, in Wörtern und Wortteilen, höchstens 1 000 000 Zeichen je Medium. Rust liest Word (`word/document.xml`), PowerPoint (eine Folie je Seite) und Excel (gemeinsame und eingebettete Zeichenketten) im Hintergrund nach dem Öffnen und nach jedem Import. Drei neue Befehle: offene PDFs nennen, Text einer PDF speichern, Seiten eines Mediums lesen. |
| B     | Die Oberfläche liest offene PDFs mit PDF.js, wenn die Bibliothek Eingaben annimmt: eine PDF und eine Seite nach der anderen, mit Pausen. Solange getippt, gescrollt oder der Zeiger bewegt wird, wartet sie, bis 400 ms ohne Eingabe vergangen sind. Alle PDFs eines Laufs teilen sich einen PDF.js-Worker. Neu importierte PDFs wecken die Warteschlange. Eine PDF, die PDF.js nicht lesen kann, wird nicht erneut versucht. Die Seitenleiste „Suche“ zeigt, wie viele PDFs noch offen sind.                                                      |
| C     | Medientreffer zeigen ihren Ausschnitt mit dem markierten Wort aus dem Text. Ein PDF-Treffer öffnet die PDF auf der ersten Seite, die das markierte Wort enthält (ohne Groß-/Kleinschreibung und Akzente); ohne solche Seite öffnet sie wie bisher.                                                                                                                                                                                                                                                                                                 |
| D     | Prüfungen, Messung mit der Referenzbibliothek, E2E, Doku, dieser Bericht.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Messung mit der Referenzbibliothek

Release-Build im Container, 10 000 Dokumente, 5 000 Medien (Rust-Test `measure_the_text_of_the_reference_library`, von Hand gestartet):

| Was                                      | Ergebnis                           |
| ---------------------------------------- | ---------------------------------- |
| 437 Office-Dateien lesen (ab dem Öffnen) | 0,7 s (Öffnen selbst 0,4 s)        |
| Text aller 997 PDFs speichern (nur Rust) | 3,0 s für 20 679 Seiten            |
| Text insgesamt                           | 8,4 Mio. Zeichen auf 21 116 Seiten |
| Datenbank ohne / mit dem Text der Medien | 455 MB / 508 MB (+12 %)            |
| Suche nach „Kapitel“ mit allem Text      | 50 Treffer in 38 ms                |

In der App (E2E, Debug-Build, Container) liest die Oberfläche die PDFs nur in den Pausen zwischen Eingaben. Während der Lasttests der Referenzbibliothek kamen so 59 bis 143 von 1 020 PDFs in rund 90 s zusammen. Ohne Eingaben dauert die ganze Bibliothek geschätzt etwa 10 Minuten; das ist einmalig, danach liest die App nur neue PDFs.

**Einfluss auf die Bedienung:** Die erste Fassung las alle 16 ms eine Seite, auch während der Nutzer scrollte. Das Scrollen der Galerie wurde dadurch langsamer (zweiter Durchgang 95 % 55 ms statt 49 ms in einem Vergleichslauf ohne Warteschlange im selben Container). Seit die Warteschlange bei Eingaben wartet, liegt der Wert mit 51 ms im Rauschen des Containers. Tippen, während PDFs gelesen werden: 95 % 27–38 ms in vier Läufen (Ziel 50 ms).

## Welche Tests wurden durchgeführt?

| Art                  | Anzahl                                   | Ergebnis                       |
| -------------------- | ---------------------------------------- | ------------------------------ |
| Vitest               | 939 in 66 Dateien                        | bestanden                      |
| Rust                 | alle; rustfmt, Clippy mit und ohne `e2e` | bestanden                      |
| E2E (WebdriverIO)    | 24 Spec-Dateien                          | bestanden                      |
| Netzwerktest (Linux) | ganze E2E-Suite unter `bpftrace`         | bestanden (nur lokale Sockets) |

**Neue Tests:**

- **A:**
  - Rust, Einheitstests des Lesers: Absätze, Tabulatoren und Umbrüche in Word; keine DTD und keine eigenen Entitäten; spitze Klammern in Attributen; Excel ohne Lesehilfen und Zahlen; nur nummerierte Folien; Seiten bereinigt, nummeriert und begrenzt.
  - Rust, `tests/media_text.rs`: Eine importierte Word-Datei ist über ihren Text zu finden, auch über Wortteile und ohne Umlaute. Der Text bleibt nach einer neuen Beschreibung, nach „Suchindex neu aufbauen“ und nach dem erneuten Öffnen. PDF-Text kommt Seite für Seite, leere Seiten fallen weg, die Seitenzahlen bleiben. Neu gelesener Text ersetzt den alten im Index. Eine nicht lesbare PDF wird nicht erneut angefragt. Nur PDFs nehmen Text an. Endgültiges Löschen entfernt den Text, der Papierkorb nicht.
  - Rust, Migration 0012: Testzeile ab jeder früheren Version, Prüfsumme festgeschrieben.
  - Rust, IPC: Die drei Befehle brauchen eine offene Bibliothek und lehnen ungültige Eingaben ab (Grenzen, IDs, Typen, zusätzliche Felder, 8 MiB).
- **B:** Vitest `pdfText.test.ts`: Text einer Seite mit Zeilenumbrüchen; alle offenen PDFs werden gelesen, nicht lesbare gemeldet, nicht ausgelieferte später erneut versucht; Grenze von 1 000 000 Zeichen; Abbruch beim Schließen der Bibliothek; Warten bei Eingaben; eine später importierte PDF wird gelesen.
- **C:**
  - Vitest `openHit.test.ts`: erste Seite mit dem Wort, ohne Groß-/Kleinschreibung und Akzente; keine Anfrage für Bilder oder Treffer ohne markiertes Wort; der Tab öffnet auf dieser Seite.
  - E2E `search.e2e.ts`: Die Suche findet ein Wort, das nur auf Seite 3 der „Studie“-PDF steht, und eines aus einer Word-Datei. `Enter` öffnet die PDF auf Seite 3.
- **D:** E2E `reference.e2e.ts`: Tippen, während PDFs gelesen werden; wie viele PDFs nach den Lasttests gelesen sind.

## Was konnte nicht getestet werden und warum?

- **PDFs aus dem echten Leben:** Die Test-PDFs haben eine einfache Textebene. Gescannte PDFs ohne Textebene liefern keinen Text (keine Texterkennung, ADR 0038). PDFs mit ungewöhnlichen Schriftkodierungen liefern so viel Text, wie PDF.js herausholt. Ein Handtest mit eigenen PDFs ist sinnvoll.
- **PowerPoint und Excel in der App:** In Rust getestet; die E2E-Tests importieren nur eine Word-Datei.
- **Dauer auf dem Referenzgerät:** Die Messungen stammen aus dem Container.

## Offene Fehler

Keine bekannten. In CI-Lauf 137 fielen auf:

- **F-63:** Die volle Referenzbibliothek war nicht mehr reproduzierbar. Der neue Hintergrundleser nahm Zeiten aus der Uhr des Generators, die mit jedem Aufruf weiterläuft, je nach Zeitplan an anderer Stelle. Der Generator hält den Leser jetzt gleich nach dem Anlegen an.
- **F-64:** In CI-Lauf 139 fragte `msedgewebview2.exe` während der E2E-Suite 4-mal per DNS nach `mobile.events.data.microsoft.com`, dem Ziel der Diagnosedaten von Microsoft Edge und WebView2. Die App selbst verband nur über Loopback. In Lauf 138 mit demselben Runner-Image und demselben App-Code trat es nicht auf, in keinem früheren Lauf. Die Schalter aus Phase 14 (`additionalBrowserArgs`) verhindern es nicht; einen dokumentierten Schalter dagegen konnte ich nicht prüfen (die Microsoft-Dokumentation ist aus dem Container nicht erreichbar). Der Auftraggeber entschied am 14. Dezember 2026 für eine bekannte Ausnahme: Der Windows-Netzwerktest lässt nur diese DNS-Anfrage von `msedgewebview2.exe` zu und führt sie getrennt auf; jede andere DNS-Anfrage und jede entfernte Verbindung, auch zu diesem Dienst, lässt ihn weiter scheitern (`docs/sicherheit.md`).
- **`cargo audit`:** `serde_json` 1.0.154 hat seit dem 6. Dezember 2026 drei Meldungen (RUSTSEC-2026-0649, -0650, -0659); jetzt 1.0.157. Nicht durch diese Phase verursacht.

## Gefundene Widersprüche und Abweichungen

1. **Master-Prompt, Abschnitte 5 und 17:** siehe oben; vom Auftraggeber bestätigt, in ADR 0038 begründet.
2. **Pause bei Eingaben:** Der Plan sah nur eine Pause vor jeder Seite vor. Die Messung zeigte, dass das beim Scrollen nicht reicht. Nachtrag in ADR 0038.
3. **Migration mit Backup:** Wer eine Bibliothek aus Phase 17 öffnet, bekommt wie bei jeder Migration vorher ein vollständiges Backup. Bei der Referenzbibliothek dauerte der erste Start deshalb im Container 86 s statt 2 s. Das ist seit Phase 10 so (ADR 0021), fällt aber bei großen Bibliotheken auf.

## Entscheidungen (ADR)

- 0038 Text in PDFs und Office-Dateien durchsuchen (mit Nachtrag zur Pause bei Eingaben).

## CI

Kaltstart im Container (E2E, Linux): kleine Bibliothek 0,54 s, mit den Tabs der letzten Sitzung 1,03 s, Referenzbibliothek 1,9–2,3 s (frisch erzeugt, ohne Migration). Galerie der Referenzbibliothek, zweiter Durchgang 95 % 45 ms; Tippen im langen Dokument 95 % 49 ms.

| Lauf | Ergebnis                                                                                                                                                                                                                                                                                | Inhalt                                          |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| 137  | rot: `cargo audit` (`serde_json` 1.0.154, drei neue Meldungen) und Linux „Reference library is reproducible“ (F-63); Windows, Installer, Installieren/Deinstallieren grün                                                                                                               | Abschluss Phase 18                              |
| 138  | rot: `cargo deny` (`serde` 1.0.229 zurückgezogen). Prüfungen, Tests und E2E unter Linux und Windows, Reproduzierbarkeit, Netzwerktest, Installer, Installieren/Deinstallieren grün                                                                                                      | F-63 behoben, `serde_json` 1.0.157              |
| 139  | rot: nur der Netzwerktest unter Windows (F-64). Alle Prüfungen, Tests und 24 E2E-Spec-Dateien unter Linux und Windows, Audit, Reproduzierbarkeit, Netzwerktest Linux, Installer, Installieren/Deinstallieren grün                                                                       | `serde` 1.0.230                                 |
| 140  | grün: alle Prüfungen, Tests und 24 E2E-Spec-Dateien unter Linux und Windows, Audit, Reproduzierbarkeit, Netzwerktest Linux und Windows (385 Stichproben, keine Verbindung, keine DNS-Anfrage; die Ausnahme für F-64 griff in diesem Lauf nicht), Installer, Installieren/Deinstallieren | F-64: bekannte Ausnahme im Windows-Netzwerktest |

Vor Lauf 140 lokal geprüft: `npm run check` (939 Tests), Netzwerktest-Auswertung (18 Tests), rustfmt, Clippy mit und ohne `e2e`, `cargo test`, Lizenzliste unverändert, Netzwerktest Linux bestanden. Die volle E2E-Suite bestand 23 von 24 Spec-Dateien. `reference.e2e.ts` scheiterte einmal am Kaltstart der Referenzbibliothek (27,6 s, davon 26,5 s bis die Seite lud, mit mehreren Neustarts des WebDrivers). Bei der Wiederholung dieser Spec-Dateien lag der Kaltstart bei 1,8 s. Der App-Code ist seit Lauf 139 unverändert, die Ursache war die Umgebung.

## Nächster Schritt

Vom Auftraggeber am 15. Dezember 2026 freigegeben.

Freigabe durch den Auftraggeber. Beim nächsten Test unter Windows lohnt ein Blick auf:

- die Suche nach Wörtern, die nur in einer eigenen PDF oder Word-Datei stehen;
- den ersten Start mit einer bestehenden Bibliothek (Migration mit Backup);
- die Anzeige „Text aus PDFs wird … gelesen“ in der Seitenleiste „Suche“.
