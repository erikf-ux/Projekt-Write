# Bericht Phase 15 – Nachbesserungen aus dem ersten Test

Stand: 1. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** die Rückmeldung des Auftraggebers nach seinem ersten Test unter Windows (23. November 2026, `docs/plan-phase-15.md`).
- **Entscheidungen bei der Rückfrage:**
  - Mesh als ein Netz mit Physik;
  - die Seiten einer PDF wahlweise im Dokument zeigen;
  - die Unterstreichungen im PDF sind ein Fehler;
  - vier parallele Agenten.
- **Entwicklungsumgebung:** Cloud-Container, Ubuntu 24.04, 4 vCPU, keine GPU (Xvfb, WebKitGTK). Windows prüft nur CI.

**Arbeitsweise:** Vier Agenten arbeiteten gleichzeitig in getrennten Arbeitskopien: Mesh (M), Druck (P), Bilder und PDF (I) sowie Editor (E). Das Nutzungslimit hielt sie mehrmals an; nach jedem Neustart setzten sie mit ihrem gesicherten Stand fort. Ich habe die vier Zweige zusammengeführt, die Konflikte gelöst und die Gesamtprüfung gemacht. Zwei Fehler traten erst im Zusammenspiel auf; beide sind behoben (siehe „Behobene Fehler“).

## Was wurde implementiert?

| Rückmeldung                                         | Umsetzung                                                                                                                                                                                                                                                                                                                                                                     | ADR  |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Zoomsprung beim Klick auf ein Subnetz               | Kein Ansichtswechsel mehr: Ein Subnetz wird hervorgehoben, die Ansicht verschiebt sich höchstens sanft. Den Zoom ändern nur Mausrad, zwei Finger, `+`, `-`, `0` und die Knöpfe.                                                                                                                                                                                               | 0029 |
| Mesh „nicht wie ein Wissensgraph mit Linien“        | Ein Netz mit Physik auf einem eigenen Canvas-Zeichner. Dokumente und Medien sind Punkte in der Farbe ihres Subnetzes, Verweise und Verbindungen feine Linien; die Kräfte rechnet ein Web Worker. Hover hebt Nachbarn hervor und dämpft den Rest. Verbindungen, Vorschläge, Fixieren, Ablegen auf Subnetz, Kontextmenüs und Tastatur bleiben. React Flow und ELK.js entfallen. | 0029 |
| Zoomen mit zwei Fingern nur teilweise               | Ursache: React Flow vergrößerte die Schritte der Geste nur bei einem Mac-User-Agent, unter Windows zoomte sie ein Zehntel. Der neue Zeichner wertet `Strg + Mausrad` (Touchpad) und Zeiger-Ereignisse (Touchscreen) selbst aus; die Seite zoomt nie mit.                                                                                                                      | 0029 |
| Schreibbereich mit 72 Zeichen zu schmal             | Einstellbare Zeilenbreite 50 bis 200 Zeichen (Standard jetzt 90) oder volle Breite, mit Vorschau; reist in `.pwsettings` mit.                                                                                                                                                                                                                                                 | 0032 |
| „Link in neuem Tab öffnen“ funktioniert nicht       | Der Eintrag kam aus dem Menü von WebView2. Die App zeigt jetzt ihr eigenes Menü: „Link öffnen“, „In neuem Tab öffnen“, „Link bearbeiten …“, „Adresse kopieren“, „Link entfernen“. `Strg + Klick` und die mittlere Maustaste öffnen im neuen Tab; Weblinks gehen an den Systembrowser.                                                                                         | 0032 |
| Kein Formatieren per Rechtsklick                    | Eigenes Kontextmenü der Schreibfläche mit Ausschneiden, Kopieren, Einfügen (auch als reiner Text), Alles auswählen, Formatierungen als Untermenü, Links, Bild- und PDF-Befehlen und der Sprachprüfung. Tastatur nach ARIA-Muster. Das Webview-Menü erscheint nur noch in Textfeldern.                                                                                         | 0032 |
| Kopf- und Fußzeile statt `tauri.localhost`          | Eigene Kopf- und Fußzeile (links, Mitte, rechts) mit Platzhaltern wie `{Titel}`, `{Seite}`, `{Seiten}`, `{Datum}`, `{Bibliothek}`, `{Autor}`. Dazu Papier, Ränder und Schriftgröße.                                                                                                                                                                                           | 0030 |
| Vorlagen, Standard, zuletzt verwendete              | Druckvorlagen unter Einstellungen › Drucken, eine davon als Standard. Bei mehreren Vorlagen erscheint vor dem Drucken eine Schnellauswahl mit der zuletzt verwendeten; Enter druckt. Die Vorlagen reisen in `.pwsettings` mit.                                                                                                                                                | 0030 |
| Unterstreichungen der Sprachprüfung im PDF          | Die Druckkopie verliert alle Bildschirmzeichen (Prüfung, Suche, Auswahl, Fokus). Der Druck ist schwarz auf weiß, auch im dunklen Design; Links werden in Textfarbe gedruckt.                                                                                                                                                                                                  | 0030 |
| Bildgröße nicht veränderbar                         | Anfasser an den vier Ecken (Seitenverhältnis bleibt, ein Rückgängig-Schritt) und `Alt + Umschalt + ←/→`. Gespeichert als Anteil der Zeile, damit nie breiter als die Schreibfläche; der Druck nimmt denselben Anteil.                                                                                                                                                         | 0031 |
| PDF-Verweis nicht anklickbar, Seiten nicht sichtbar | Verweise sind Karten mit Dateiname und Seite; ein Klick öffnet die PDF dort. Wahlweise zeigt das Dokument die Seiten (alle oder eine Auswahl wie `1-3, 5`, in wählbarer Breite), gezeichnet mit PDF.js, nur was sichtbar ist. Im Druck stehen die Seiten im Dokument; der Verweis führt dorthin. `.pwrite` hat dafür Formatversion 3.                                         | 0031 |
| Tags erst nach den ersten Buchstaben                | Ein gemeinsames Tag-Feld zeigt beim Öffnen alle Tags mit Anzahl, sortiert nach Häufigkeit, und filtert beim Tippen. Es gilt im Dialog „Tags“, im Explorer-Filter und im Suchfilter.                                                                                                                                                                                           | 0032 |

**Technik des Drucks (ADR 0030):**

- **Windows (WebView2):** Die Kopf- und Fußzeilen stehen in den Randfeldern der Seite (`@page`-Margin-Boxes, in Chromium seit Version 131). Sobald eine Seite sie festlegt, lässt Chromium seine eigene Kopf- und Fußzeile mit `tauri.localhost` weg; geprüft in Chrome 153, der Windows-Lauf in CI prüft WebView2.
- **Linux (WebKitGTK):** WebKitGTK kennt diese Randfelder nicht. Die App setzt die Seiten deshalb selbst als Bögen mit Kopf- und Fußzeile und trennt nur zwischen Zeilen, Bildern und Tabellenzeilen.

## Welche Tests wurden durchgeführt?

| Art                      | Anzahl                                                                   | Ergebnis                                                                |
| ------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Vitest                   | 900 in 61 Dateien                                                        | bestanden                                                               |
| Rust (Unit, Integration) | alle, darunter 492 in der Bibliothek; rustfmt, Clippy mit und ohne `e2e` | bestanden                                                               |
| E2E (WebdriverIO)        | 24 Spec-Dateien, neu `editor-menu.e2e.ts`, viele erweitert               | bestanden, 24 von 24 (lokal, Linux; CI siehe unten)                     |
| Netzwerktest (Linux)     | ganze E2E-Suite unter `bpftrace`                                         | keine Verbindung (nur lokale Sockets, Netlink, Loopback), in jedem Lauf |
| Lizenzliste              | `THIRD-PARTY-LICENSES`, `THIRD-PARTY-NOTICES` neu erzeugt                | aktuell (React Flow, d3-Pakete und ELK.js entfallen)                    |

**Neue Tests, unter anderem:**

- Kräfte, Szene, Zoom mit zwei Fingern, Rückgängig nach „Neu anordnen“ mit Store, Szene und Physik (`layoutUndo.test.ts`);
- Platzhalter, Vorlagen, Seitensatz unter WebKitGTK, Bereinigung der Druckkopie (scheitert mit dem alten Code);
- Lesen und Schreiben von PDF-Verweisen samt alten Dateien, Seitenauswahl, Bildgrößen;
- Aufbau des Kontextmenüs je Lage, Öffnen von Links, Zeilenbreite samt Übernahme alter Einstellungen, Tag-Liste.

## Messwerte

Container, Debug-Build, letzter Gesamtlauf:

| Merkmal                                                       | Ziel                  | Wert                                                         | Stand              |
| ------------------------------------------------------------- | --------------------- | ------------------------------------------------------------ | ------------------ |
| Mesh, ganze Referenzbibliothek (15.500 Knoten, 24.176 Linien) | 95 % ≤ 33,3 ms        | Zoomen 24 ms, Zusammenziehen 25 ms, Verschieben 23 ms (95 %) | erfüllt (ohne GPU) |
| Tippen bei 50.000 Wörtern, Sprachprüfung an                   | 95 % ≤ 50 ms          | 49 ms (Median 24 ms); neben gezeigten PDF-Seiten 46 ms       | erfüllt, knapp     |
| Galerie, zweiter Durchgang                                    | 95 % ≤ 50 ms (Grenze) | 40 ms (erster Durchgang 53 ms)                               | erfüllt            |

**Einordnung:** Kaltstart und Tippen liegen über den Werten aus Phase 14 im Container. Mit Tabs dauert der Kaltstart jetzt 2,85 s statt 1,85–2,00 s, mit der Referenzbibliothek 2,52 s statt 1,78–1,90 s; Tippen braucht 49 ms statt 31 ms.

- **Rechner:** Auch der Start mit kleiner Bibliothek, an dem Phase 15 nichts ändert, liegt bei 0,94 s statt 0,57 s. Der Container lief nach mehreren Neustarts auf einem langsameren Rechner.
- **Störung:** Ein früherer Lauf war zusätzlich durch einen hängenden Hilfsprozess gestört; diese Werte sind verworfen.
- **Vergleich:** Vergleichbar ist CI gegen Lauf 127, siehe „CI-Vergleich“.
- **Vor Lauf 129:** Nach einem weiteren Neustart des Containers verfehlte die Referenzbibliothek lokal zwei Zeitgrenzen. Die Galerie lag im zweiten Durchgang bei 95 % 51–59 ms (Grenze 50 ms), der Explorer einmal bei 1,54 s (Grenze 1,5 s); dazu kam der bekannte langsame erste Start nach einem Neubau (36 s). Seit dem grünen Gesamtlauf änderten sich nur ein Dateiname und zwei Rust-Bibliotheken. Derselbe Galerietest lag in CI-Lauf 128 unter Linux bei 42 ms und im ruhigen Lauf vorher bei 40 ms; alle übrigen Prüfungen waren grün.
- **Arbeitsspeicher:** im Leerlauf 430 MB (kleine Bibliothek) und 559 MB (Referenzbibliothek, PSS), wie in Phase 14 mit der Referenzbibliothek über 500 MB.

### CI-Vergleich: Lauf 127 (Phase 14) und Lauf 129 (Phase 15)

CI-Werte zeigen nach Abschnitt 6 nur den Trend. Windows lief in Lauf 129 die Suite zweimal (E2E und Netzwerk-Stichprobe); angegeben sind beide Werte.

| Merkmal                                      | Ziel      | Linux 127                                        | Linux 129                      | Windows 127                | Windows 129                      |
| -------------------------------------------- | --------- | ------------------------------------------------ | ------------------------------ | -------------------------- | -------------------------------- |
| Kaltstart, kleine Bibliothek                 | ≤ 2 s     | 0,89 s                                           | 1,46 s                         | 0,85 s                     | 3,00 s / 0,89 s                  |
| Kaltstart, Tabs der Sitzung                  | ≤ 2 s     | 1,98 s                                           | 2,72 s                         | 2,40 s                     | 3,31 s / 3,28 s                  |
| Kaltstart, Referenzbibliothek                | ≤ 2 s     | 1,89 s                                           | 2,17 s                         | 3,16 s                     | 3,45 s / 3,57 s                  |
| Tippen, 95 %                                 | ≤ 50 ms   | 27 ms                                            | 29 ms (neben PDF-Seiten 50 ms) | 18,8 ms                    | 16,9 / 18,4 ms (PDF 20,5 / 22,9) |
| 50.000 Wörter öffnen                         | ≤ 500 ms  | 207–233 ms                                       | 245–289 ms                     | 186–206 ms                 | 223–268 ms                       |
| Recovery: verlorene Tippzeit                 | ≤ 2 s     | 873 ms                                           | 869 ms                         | 508 ms                     | 496 / 518 ms                     |
| Suche, erste Treffer                         | ≤ 300 ms  | 107–169 ms                                       | 113–204 ms                     | 107–170 ms                 | 105–186 ms                       |
| Arbeitsspeicher, kleine / Referenzbibliothek | ≤ 500 MB  | 441 / 536 MB                                     | 441 / 540 MB (PSS)             | 129 / 175 MB               | 127 / 176 MB (Private Bytes)     |
| Mesh, 95 % der Bilder                        | ≤ 33,3 ms | verfehlt (115 / 54 ms, 1.000 Knoten, React Flow) | erfüllt: 18 ms, 15.500 Knoten  | verfehlt (243,5 / 39,8 ms) | erfüllt: 16,5 ms, 15.500 Knoten  |
| Galerie, zweiter Durchgang, 95 %             | ≤ 50 ms   | 29 ms                                            | 34 ms                          | 16,6 ms                    | 16,9 / 17,1 ms                   |

**Einordnung:**

- **Mesh:** Das Ziel aus Abschnitt 6 ist jetzt auf beiden Systemen erreicht, mit dem ganzen Netz statt 1.000 Knoten.
- **Tippen, Öffnen, Suche, Speicher, Recovery:** im Rahmen von Lauf 127.
- **Kaltstart mit den Tabs der Sitzung:** auf beiden Systemen rund 0,7–0,9 s langsamer als in Lauf 127. Mit der Referenzbibliothek sind es rund 0,3–0,4 s.
- **Ausreißer:** Der erste Windows-Wert mit kleiner Bibliothek (3,00 s, die Seite lud erst nach 2,5 s) ist der erste Start von WebView2 auf dem frischen Runner; der zweite liegt bei 0,89 s wie in Lauf 127.
- **Ursache:** Ich habe sie nicht untersucht. In Frage kommen das Hauptfenster, das jetzt Rust erzeugt (ADR 0032), und die neuen Teile, die beim Start mit Tabs geladen werden (PDF-Verweise, Kontextmenü). Das ist ein offener Punkt für die nächste Runde (siehe unten).

## Was konnte nicht getestet werden und warum?

- **WebView2 unter Windows:** Kopf- und Fußzeile im echten Druckdialog, die Links im gedruckten PDF und das Zoomen mit zwei Fingern auf einem echten Touchpad. CI prüft den Druck über die Engine, nicht den Dialog; dafür ist ein Handtest nötig (`docs/handtests.md`).
- **Ursache der blauen Unterstreichungen unter Windows:** Hier nicht nachzustellen, denn der alte Code entfernte die Markierung der Prüfung schon. Die Druckkopie wird jetzt gründlicher bereinigt; ob die Unterstreichungen verschwunden sind, zeigt Ihr nächster Test.
- **Screenreader am Mesh:** Das Netz ist ein Canvas. Bedient wird es über Tastatur, Ansagen und die Liste der Nachbarn; ein Test mit NVDA oder Orca steht aus.
- **Referenzgerät mit GPU:** weiterhin nicht verfügbar.

## Offene Fehler

Keine bekannten Fehler. Offen ist eine Verschlechterung: Der Kaltstart mit den Tabs der letzten Sitzung ist in CI um 0,7–0,9 s langsamer als in Phase 14 (Linux 2,72 s, Windows 3,3 s; Ziel 2 s, CI zeigt nur den Trend). Das ist zu untersuchen.

## Behobene Fehler

- **F-60, Mesh:** Rückgängig nach „Neu anordnen“ stellte die Plätze her, danach zog die Physik einen Knoten zu einem fixierten Nachbarn und speicherte das über das Rückgängig. Nach einem Rückgängig startet die Physik jetzt ohne Anstoß.
- **Druck unter Linux mit PDF-Seiten:** Die Bögen des Seitensatzes kopieren den Inhalt, und eine kopierte Zeichenfläche ist leer; gezeichnete PDF-Seiten wären leer gedruckt worden. Die Bögen übernehmen die Zeichnung jetzt; der E2E-Test prüft gezeichnete Pixel statt nur der Größe.
- **Mesh-Suchfeld:** verwies per `aria-controls` auf eine Liste, die nur bei Eingabe existiert.
- **Windows, CI-Lauf 128:** Paket E legte die Menülogik als `editorMenu.ts` neben die Komponente `EditorMenu.tsx`. Linux unterscheidet Groß- und Kleinschreibung, Windows nicht: Dort fand `import './EditorMenu'` die falsche Datei, ESLint und der Build scheiterten. Die Logik heißt jetzt `editorMenuItems.ts`. Ein neuer Vitest-Fall verbietet Module, deren Namen sich nur in der Schreibweise unterscheiden; er scheitert mit dem alten Stand.
- **Sicherheitsmeldungen, CI-Lauf 128:** Seit Lauf 127 meldet `cargo audit` Lücken in `cookie` 0.18.2 (RUSTSEC-2026-0594, sich wiederholende Nonces nach `fork`) und `url` 2.5.8 (RUSTSEC-2026-0592, Stapelüberlauf bei verschachtelten `blob:`-Adressen). Angehoben auf 0.18.3 und 2.5.9; Lizenzliste neu erzeugt.
- **Markdown-Beispiel 71:** Ein vollständig fetter Link wird als `[**fett**](…)` geschrieben; das Testbeispiel nutzt jetzt diese gleichwertige Form.

## Gefundene Widersprüche und Abweichungen

1. **Zeilenbreite (Abschnitt 11):** Dort stehen höchstens 72 Zeichen. Auf Wunsch des Auftraggebers ist die Breite jetzt einstellbar, Standard 90 (ADR 0032).
2. **Mesh (Abschnitte 7 und 15):** Genannt waren React Flow, ELK.js und Ansichten je Subnetz. Ersetzt durch ein Netz mit Physik auf eigenem Canvas-Zeichner (ADR 0029), wie am 23. November entschieden. „Höchstens 1.000 Knoten“ wird zu 20.000, gemessen.
3. **`.pwrite` Formatversion 3:** Ältere App-Stände öffnen solche Dateien nur lesend.
4. **Hauptfenster aus Rust:** Damit „Einfügen“ im eigenen Menü die Zwischenablage lesen darf, erzeugt Rust das Hauptfenster selbst. Die Startschalter von WebView2 gegen Netzverkehr (Phase 14) gelten unverändert; der Netzwerktest bestätigt das unter Linux, CI prüft Windows (`docs/sicherheit.md`).
5. **Nutzungslimit:** Die Agenten wurden mehrmals angehalten und ohne Verlust fortgesetzt. Der Ablauf dauerte dadurch mehrere Tage.

## Entscheidungen (ADR)

- 0029 Mesh als ein Netz mit Physik: Canvas-Zeichner, Kräfte im Web Worker, Zoomen mit zwei Fingern; löst Teile von ADR 0022 ab.
- 0030 Druck: eigene Kopf- und Fußzeilen, Vorlagen, keine Bildschirmzeichen im Druck.
- 0031 Bildgröße durch Ziehen, PDF-Verweise als Karte, Seiten einer PDF im Dokument.
- 0032 Kontextmenü der Schreibfläche, Links in neuem Tab, einstellbare Zeilenbreite, Tags ohne Tippen.

## CI

| Lauf | Ergebnis | Inhalt                                                                                                                                                                                                                                                         |
| ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 128  | rot      | Linux grün (Prüfungen, E2E, Installer). Windows: ESLint und Build scheiterten, weil `editorMenu.ts` und `EditorMenu.tsx` sich nur in der Groß- und Kleinschreibung unterscheiden; `cargo audit` meldete neue Lücken in `cookie` 0.18.2 und `url` 2.5.8         |
| 129  | grün     | Alle acht Jobs grün: Prüfungen und E2E unter Linux und Windows, Netzwerktest Linux (nur lokale Sockets) und Windows (keine Verbindung nach außen, keine DNS-Anfrage), Audits, Release-Prüfung, Installer, Installation und Deinstallation auf frischen Runnern |

## Nächster Schritt

CI-Lauf 129 ist grün; Phase 15 ist abgeschlossen. Ich bitte den Auftraggeber um einen neuen Test unter Windows mit dem Installer aus Lauf 129 (Artefakt `installers-Windows`, sieben Tage verfügbar, Anleitung `docs/anleitung-windows.md`). Besonders zu prüfen sind:

- Mesh: Klick auf ein Subnetz ohne Zoomsprung, Linien und Physik, Zoomen mit zwei Fingern;
- Drucken und PDF mit eigener Vorlage: kein `tauri.localhost`, keine blauen Unterstreichungen;
- Rechtsklick auf markierten Text und auf Links, Link in neuem Tab;
- Zeilenbreite unter Einstellungen;
- Bildgröße durch Ziehen;
- PDF-Verweis mit gezeigten Seiten;
- Tag-Vorschläge.

Danach würde ich den langsameren Start mit Tabs untersuchen.
