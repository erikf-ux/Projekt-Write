# Project Write

Lokale, plattformübergreifende Schreib- und Wissensmanagement-Anwendung für Windows, macOS und Linux. Keine Cloud, keine Konten, keine Telemetrie.

> Stand: **Phase 24 – Qualitätsdurchgang**. macOS ist vorerst zurückgestellt; Installer gibt es für Windows und Linux. Der vollständige Auftrag steht in [`docs/master-prompt.md`](docs/master-prompt.md), der aktuelle Stand in [`docs/status.md`](docs/status.md).

## Installation

Installer für Windows (NSIS, MSI) und Linux (`.deb`, AppImage) entstehen in CI im Job „Installers“. Sie sind vorerst nicht signiert; Hinweise zu SmartScreen, Smart App Control und zur Deinstallation in [`docs/installation.md`](docs/installation.md); Schritt für Schritt für Windows in [`docs/anleitung-windows.md`](docs/anleitung-windows.md). Die App baut im Normalbetrieb keine Netzverbindung auf und hat keine Update-Funktion; einzige Ausnahme ist der KI-Assistent, wenn Sie ihn erlauben (siehe Datenschutz).

## Voraussetzungen

- Rust (stable, ≥ 1.89), Node.js 22
- Linux: `libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev` (für E2E zusätzlich `xvfb` und `dbus`)
- Windows: WebView2 (in Windows 10/11 enthalten), Visual Studio Build Tools
- macOS: Xcode Command Line Tools

## Befehle

| Zweck                                          | Befehl                                                                                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Abhängigkeiten installieren                    | `npm ci`                                                                                                                                                                  |
| App im Entwicklungsmodus                       | `npm run tauri dev`                                                                                                                                                       |
| Alle Frontend-Prüfungen                        | `npm run check` (Prettier, ESLint, TypeScript, Vitest)                                                                                                                    |
| Rust-Tests (erzeugt auch die TypeScript-Typen) | `cargo test --manifest-path src-tauri/Cargo.toml`                                                                                                                         |
| Debug-Build für E2E                            | `npm run build:e2e`                                                                                                                                                       |
| E2E-Tests                                      | `npm run test:e2e` (Linux ohne Bildschirm: `dbus-run-session -- xvfb-run -a npm run test:e2e`)                                                                            |
| Echten Ordnerdialog prüfen (manuell)           | `npx wdio run tests/e2e/manual/wdio.manual.conf.ts` (unter Linux mit `xvfb-run`; speichert ein Bildschirmfoto)                                                            |
| Referenzbibliothek erzeugen                    | `node scripts/reference-library.mjs` (Standard: 10.000 Dokumente und 5.000 Medien in `src-tauri/target/reference-library`; `--seed`, `--documents`, `--force`, `--check`) |
| Lizenzliste aktualisieren                      | `node scripts/third-party-licenses.mjs`                                                                                                                                   |
| Installer bauen                                | `npx tauri build --bundles nsis,msi` (Windows) bzw. `--bundles deb,appimage` (Linux)                                                                                      |
| Release-Binary                                 | `npx tauri build --no-bundle`                                                                                                                                             |
| App-Icons neu erzeugen                         | `node scripts/app-icons.mjs` (Quelle `src-tauri/icons/app-icon.png`, 256 × 256 px)                                                                                        |

## Dokumentation

- [Architektur](docs/architecture.md)
- [Datenbank](docs/database.md)
- [Abhängigkeiten](docs/dependencies.md)
- [Architekturentscheidungen](docs/adr/README.md)
- [Changelog](CHANGELOG.md)
- [Installation](docs/installation.md)
- [Anleitung Windows: herunterladen oder selbst bauen, installieren, testen](docs/anleitung-windows.md)
- [Handtests](docs/handtests.md)
- [Sicherheit](docs/sicherheit.md)
- [Leistung und Barrierefreiheit](docs/leistung-und-barrierefreiheit.md)
- [Lizenzen Dritter](THIRD-PARTY-LICENSES) und ihre [Lizenztexte](THIRD-PARTY-NOTICES)

## Die Bibliothek

Project Write speichert Dokumente in einer **Bibliothek**: einem Ordner mit Datenbank und Dateien (Standard `Dokumente/ProjectWrite`). Eine Bibliothek ist immer nur in einer Instanz geöffnet. Liegt sie in einem Sync-Ordner (OneDrive, Dropbox, iCloud Drive, Google Drive) oder auf einem Netzlaufwerk, warnt die App und arbeitet dort im Rollback-Modus der Datenbank; empfohlen ist ein lokaler Ort. Ein Umzug kopiert, prüft und schaltet erst dann um; der alte Ordner bleibt, bis Sie ihn entfernen.

## Bedienung

Beim ersten Start wählen Sie den Ort der Bibliothek und die Sprache; danach öffnet sich ein leeres Dokument. Dokumente der Bibliothek speichern von selbst (1 s nach der letzten Eingabe, beim Tab-Wechsel und beim Schließen); die Statusleiste zeigt „Gespeichert“. Text- und Markdown-Dateien, die Sie auf das Fenster ziehen, werden als Dokumente in die Bibliothek importiert, alle anderen Dateien als Medien; das Original bleibt unverändert.

Markdown-Dokumente bearbeiten Sie als Rich Text; Markdown-Kürzel wie `# ` oder `**fett**` wirken beim Tippen, `Strg + /` zeigt den Markdown-Quelltext. Tabellen fügen Sie über das Menü „Format“ ein; Zeilen und Spalten ändern Sie dort oder im Kontextmenü. Gespeichert wird immer Markdown. Was Markdown nicht verlustfrei halten kann, meldet der Editor vor dem Speichern; ein Dokument, das er nicht verlustfrei darstellen kann, öffnet in der Quelltextansicht und nennt den Grund. Die Statusleiste zeigt die Wörter und die Lesezeit, ein Klick darauf die ganze Statistik. Bilder aus der Bibliothek erscheinen im Text mit Unterschrift und Anzeigegröße; Bilder mit Webadresse bleiben ein Hinweis mit Adresse und werden nie geladen. Weblinks öffnen Sie mit `Strg + Klick` im Systembrowser.

Neben Text (`.txt`) und Markdown (`.md`) gibt es Rich-Text-Dokumente im Format `.pwrite`; Dokumente lassen sich kopieren, als Favorit markieren und zwischen den Formaten umwandeln (die App nennt vorher, was verloren ginge). `[[` verlinkt ein anderes Dokument der Bibliothek; die Seitenleiste „Verbindungen“ zeigt, welche Dokumente auf das aktuelle verweisen.

Ordnung ist freiwillig: **Subnetze** gliedern die Bibliothek als Baum (Explorer › „Neues Subnetz“, Kontextmenü „Neues Untersubnetz …“), jedes mit Name, Beschreibung und Farbe. Ein Dokument kann in mehreren Subnetzen liegen und bleibt doch ein Dokument; eines davon ist primär, die Breadcrumbs über der Schreibfläche zeigen seinen Weg. „Verschieben nach …“ wechselt das primäre Subnetz, „Zuordnen zu …“ fügt eines hinzu; schneller geht es per Drag & Drop im Explorer (mit `Strg` zuordnen statt verschieben). Ein Subnetz löschen löscht nie ein Dokument. **Tags** vergeben Sie über „Tags …“ (Kontextmenü, Breadcrumbs oder Befehlspalette), verwalten sie unter „Tags verwalten …“ und filtern den Explorer damit (Filter-Symbol). Jede solche Änderung lässt sich mit `Strg + Z` im Explorer oder „Rückgängig“ im Hinweis zurücknehmen; das Rückgängig des Editors bleibt davon getrennt.

**Medien** – Bilder (PNG, JPEG, GIF, WebP, SVG), PDFs und Office-Dateien als Anhang – importieren Sie über die Galerie (Befehlspalette › „Medien-Galerie öffnen“ oder „Medien importieren …“) einzeln oder als ganzen Ordner, auf Wunsch mit Subnetzen aus der Ordnerstruktur. Der Dialog nennt, was übernommen wird und was nicht (mit Grund), und fragt bei gleichem Inhalt, ob das vorhandene Medium genügt. Die Originale bleiben unverändert; ein abgebrochener Import hinterlässt nichts. PDFs lesen Sie in der App (Seiten, Zoom, Text markieren); Anhänge öffnen als schreibgeschützte Kopie im Standardprogramm. Im Text fügen Sie Medien mit „Bild einfügen …“ und „PDF-Verweis einfügen …“ (Menü „Format“) ein oder einfach durch Einfügen und Ablegen einer Bilddatei; ein Doppelklick auf ein Bild ändert Unterschrift und Größe, `Strg + Klick` auf einen PDF-Verweis öffnet das PDF auf der Seite. Medien lassen sich wie Dokumente Subnetzen zuordnen, taggen, archivieren und löschen; die Medienansicht zeigt, welche Dokumente ein Medium verwenden.

**Suche** – `Strg + Umschalt + F` öffnet die Suche in der Seitenleiste. Sie durchsucht Titel, Inhalte, Tags, Medien und Subnetze; `Mueller` findet auch `Müller`, `Strasse` auch `Straße`, `haus` auch `Krankenhaus`. Filter grenzen nach Typ, Tags, Subnetz, Datum und Favoriten ein und nehmen Archiv und Papierkorb dazu. Enter oder ein Klick öffnet den Treffer an der Fundstelle. Fehlen Treffer, baut „Suchindex neu aufbauen“ (Einstellungen › Bibliothek) den Index neu auf.

**Export und Backup** – Ein Dokument exportieren Sie als TXT oder Markdown (mit seinen Medien im Ordner daneben) oder als Paket `.pwritepack`, das Sie in eine andere Bibliothek importieren können; „Bibliothek exportieren …“ legt alles als Markdown-Ordner ab, der auch ohne die App lesbar ist. `Strg + P` druckt, „Als PDF exportieren …“ öffnet den Druckdialog für ein PDF. Einstellungen › Bibliothek › Backup: Ziel wählen (die App warnt, wenn es auf demselben Datenträger liegt), tägliches Backup beim Start, Anzahl, „Backup erstellen“, „Backup prüfen …“ und „Aus Backup wiederherstellen (Stufe 5) …“ – die Wiederherstellung entsteht in einem neuen Ordner, die bisherige Bibliothek bleibt.

**Mesh** – `Strg + Umschalt + M` zeigt das Wissensnetz als ein Netz mit Physik: Dokumente und Medien als Punkte in der Farbe ihres Subnetzes, Verweise und Ihre eigenen Verbindungen als feine Linien. Die Knoten ordnen sich selbst; wer mit der Maus darüber fährt, sieht die Nachbarn hervorgehoben. Gezoomt wird mit Mausrad, zwei Fingern oder `+`/`-`, und der Zoom bleibt, wo Sie ihn hinstellen. Ziehen verschiebt nur die gezogene Datei (oder alle ausgewählten); `Strg` + Ziehen auf eine andere Datei verbindet die beiden. `F` zeigt einen Knoten mit seinen Nachbarn, ein Griff am Knoten (oder `C`) verbindet zwei Elemente. „Vorschläge“ sucht nach Ähnlichem und schlägt nur vor – Sie entscheiden. Alles geht auch mit der Tastatur.

**Sprachprüfung** – Unbekannte Wörter werden rot gewellt unterstrichen, Regelverstöße (doppeltes Wort, doppeltes Leerzeichen, Satzanfang klein) blau gestrichelt; Rechtsklick oder `Umschalt + F10` zeigt Vorschläge, „Zum Wörterbuch hinzufügen“ und „Ignorieren“. Wörterbücher für Deutsch (Deutschland, Österreich, Schweiz) und Englisch (USA, Großbritannien) sind dabei, weitere Hunspell-Wörterbücher und eigene Wörterbücher richten Sie unter Einstellungen › Sprachprüfung ein. Die Autokorrektur ist aus, bis Sie sie einschalten; sie korrigiert nur eindeutige Tippfehler und ergänzt den großen Anfangsbuchstaben klar erkennbarer Substantive (`baum` zu `Baum`), und `Strg + Z` direkt danach nimmt die Korrektur zurück und merkt sich das. „Sprache des Dokuments …“ legt eine oder mehrere Sprachen fest, „Sprache des Abschnitts …“ markiert ein Zitat in einer anderen Sprache; Absätze in einer anderen Sprache erkennt die App ab etwa 40 Buchstaben selbst. Grammatik und Zeichensetzung prüft auf Wunsch eine vorhandene LanguageTool-Installation (Java 17); sie läuft nur auf Ihrem Rechner.

**Einstellungen mitnehmen** – Einstellungen › Erweitert exportiert die Einstellungen als Datei `.pwsettings` und importiert sie auf einem anderen Rechner; vor dem Übernehmen zeigt die App, was sich ändert. „Zurücksetzen“ stellt die Standardwerte der App oder der Bibliothek wieder her. Vor jedem Import und Zurücksetzen sichert die App den bisherigen Stand im Konfigurationsordner. Dort stehen auch die Speicherorte und die eingebauten Erweiterungen; Erweiterungen von Dritten lassen sich in dieser Version nicht installieren.

Nichts geht verloren, ohne dass Sie es wollen. Die Wiederherstellung hat fünf Stufen – Sitzung, Absturz, Papierkorb, Versionen und Backup (siehe oben): Beim nächsten Start sind die Tabs der letzten Sitzung wieder offen, mit Ansicht und Auswahl. Nach einem Absturz bietet die App an, was seit dem letzten Speichern getippt wurde (es fehlen höchstens die letzten ein bis zwei Sekunden). Gelöschte Dokumente liegen im Papierkorb des Explorers, bis Sie ihn leeren oder 30 Tage um sind; „Wiederherstellen“ bringt sie mit allen Verbindungen zurück. Ältere Stände eines Dokuments zeigt „Versionen …“ in der Befehlspalette, neben dem aktuellen Stand; „Version speichern …“ legt einen benannten Stand an, der bleibt. Vor jeder Wiederherstellung sichert die App den aktuellen Stand als Version. Dokumente, die Sie gerade nicht brauchen, legen Sie ins Archiv. Wie lange Papierkorb und Versionen aufbewahrt werden, stellen Sie unter Einstellungen › Bibliothek ein.

**Code-Dateien** (etwa `.py`, `.ts`, `.rs`, `.json`) öffnen in einem eigenen Code-Editor mit Syntaxfarben, Einrückung, mehreren Cursorn (`Alt` + Klick, `Strg + D`), Kommentar umschalten (`Strg + /`), „Gehe zu Zeile“ (`Strg + G`) und Zeilenumbruch (`Alt + Z`). „Datei › Neue Code-Datei …“ legt eine neue an.

**KI-Assistent** – standardmäßig aus. Unter Einstellungen › KI-Assistent erlauben Sie ihn und wählen Claude (Anthropic), ChatGPT (OpenAI) oder Gemini (Google) mit Ihrem eigenen Schlüssel. `Strg + Umschalt + A` öffnet die Seitenleiste; auf Wunsch geht der markierte Text oder das aktive Dokument mit. Vor jedem Senden zeigt eine Vorschau genau, was an den Anbieter geht.

Dateien außerhalb der Bibliothek öffnen Sie mit `Strg + O` (oder per Doppelklick auf eine `.pwrite`-Datei). Kodierung und Zeilenenden bleiben, wie sie sind; gespeichert wird mit `Strg + S` (automatisch nur, wenn Sie es unter Einstellungen › Allgemein einschalten). Ändert ein anderes Programm die Datei, fragt die App, welche Fassung gelten soll.

| Aktion                                 | Kürzel (macOS: `Cmd` statt `Strg`)             |
| -------------------------------------- | ---------------------------------------------- |
| Befehlspalette                         | `Strg + Umschalt + P`                          |
| Neues Dokument, Speichern              | `Strg + N`, `Strg + S`                         |
| Datei öffnen, Speichern unter          | `Strg + O`, `Strg + Umschalt + S`              |
| Dokument verlinken                     | `[[` tippen                                    |
| Tab schließen, nächster/vorheriger     | `Strg + W`, `Strg + Bild ab/auf`               |
| Dokument umbenennen                    | `F2`                                           |
| Dokument in den Papierkorb             | `Entf` im Explorer                             |
| Struktur rückgängig, wiederholen       | `Strg + Z`, `Strg + Y` im Explorer             |
| Explorer, Seitenleiste ein/aus         | `Strg + Umschalt + E`, `Strg + Umschalt + B`   |
| Fokusmodus                             | `F11` (Esc beendet ihn)                        |
| Quelltextansicht ein/aus               | `Strg + /`                                     |
| Suchen, Ersetzen                       | `Strg + F`, `Strg + H`                         |
| Nächster, vorheriger Treffer           | `F3`, `Umschalt + F3`                          |
| Fett, Kursiv, Unterstrichen, Code      | `Strg + B`, `Strg + I`, `Strg + U`, `Strg + E` |
| Link setzen                            | `Strg + K`                                     |
| Rückgängig, Wiederholen                | `Strg + Z`, `Strg + Y`                         |
| Als reinen Text einfügen               | `Strg + Umschalt + V`                          |
| Vergrößern, Verkleinern, Originalgröße | `Strg + +`, `Strg + -`, `Strg + 0`             |
| Suche in der Bibliothek, Mesh          | `Strg + Umschalt + F`, `Strg + Umschalt + M`   |
| Drucken                                | `Strg + P`                                     |
| Einstellungen                          | `Strg + ,`                                     |
| KI-Assistent (wenn erlaubt)            | `Strg + Umschalt + A`                          |

Alle Kürzel außer denen der Texteingabe (Rückgängig, Wiederholen, Einfügen) lassen sich unter Einstellungen › Tastenkürzel ändern; Konflikte werden gemeldet. Eigene Designs (JSON-Dateien mit allen Farben, Kontrast mindestens 4,5:1) importieren Sie unter Einstellungen › Allgemein.

## Datenschutz

Project Write arbeitet vollständig lokal. Einzige Ausnahme ist der KI-Assistent, und nur, wenn Sie ihn unter Einstellungen › KI-Assistent erlauben: Dann geht eine Frage erst nach Ihrer Bestätigung in der Vorschau an den gewählten Anbieter, über Ihr Konto und zu dessen Bedingungen und Kosten. Ihr Schlüssel liegt im Schlüsselbund des Systems; die Unterhaltung bleibt nur im Arbeitsspeicher. Die Bibliothek ist in Version 1.0 nicht verschlüsselt; empfohlen wird die Datenträgerverschlüsselung des Betriebssystems (BitLocker, FileVault, LUKS).

## Lizenz

Project Write steht nach Wahl unter der [MIT-Lizenz](LICENSE-MIT) oder der [Apache-Lizenz 2.0](LICENSE-APACHE) (ADR 0028). Die mitgelieferten Wörterbücher tragen eigene Lizenzen (`dictionaries/<Sprache>/LICENSE`).
