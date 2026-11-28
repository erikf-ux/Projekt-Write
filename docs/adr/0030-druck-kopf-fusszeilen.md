# ADR 0030 – Druck: eigene Kopf- und Fußzeilen, Vorlagen, keine Markierungen im Druck

- Status: angenommen
- Datum: 24. November 2026
- Phase: 15 (Paket P)
- Ergänzt: ADR 0021, Punkt 6 (Drucken und PDF)

## Kontext

Rückmeldung des Auftraggebers nach dem ersten Test unter Windows (Plan Phase 15, Punkt 4):

- Der Druckdialog von WebView2 setzt eigene Kopf- und Fußzeilen ein: Datum, Titel, die Adresse `tauri.localhost` und Seitenzahlen. Kopf- und Fußzeile sollen selbst einstellbar sein.
- Die Einstellungen sollen sich als Vorlagen speichern lassen; eine Vorlage ist der Standard; eine Schnellauswahl merkt sich die zuletzt verwendete Vorlage.
- Unterstreichungen der Sprachprüfung (etwa blau) erscheinen im PDF. Entscheidung vom 23. November 2026: ein Fehler, sie gehören nicht in den Druck.

Gedruckt wird weiter über Druck-CSS und `window.print`, also den Systemdialog (Abschnitt 21, ADR 0021). Die beiden Engines unterscheiden sich:

|                                                    | WebView2 (Windows)                  | WebKitGTK (Linux)                                     |
| -------------------------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| Engine                                             | Chromium (zur Zeit Version 14x–15x) | WebKitGTK 2.52 (im Container geprüft)                 |
| eigene Kopf-/Fußzeile des Browsers                 | ja, im Dialog abschaltbar           | nein (GTK-Dialog hat keine)                           |
| `@page`-Randfelder (`@top-center` …)               | ja, seit Chromium 131               | nein: der Parser verwirft sie                         |
| `counter(page)`, `counter(pages)`                  | in Randfeldern                      | nein                                                  |
| feste Elemente (`position: fixed`) auf jeder Seite | ja                                  | nein: nur auf der ersten bzw. letzten Seite (geprüft) |
| Tabellenkopf (`thead`) auf jeder Seite             | ja                                  | nein (geprüft)                                        |

## Optionen

1. **Native Druckeinstellungen von WebView2** (`CoreWebView2PrintSettings`: `ShouldPrintHeaderAndFooter`, `HeaderTitle`, `FooterUri`). Abgelehnt: Die Einstellungen gelten nur für `Print`/`PrintToPdf` ohne Dialog oder mit eigener Oberfläche. `ShowPrintUI` (Browser- oder Systemdialog) nimmt keine Einstellungen entgegen. Ein Export ohne Dialog widerspräche Abschnitt 21 (Systemdruckdialog), und auch dann ließen sich nur Titel und Adresse setzen, kein freier Text und keine Felder links/Mitte/rechts. Unter Linux gäbe es nichts Vergleichbares.
2. **Trick `@page { margin: 0 }`**: Ohne Seitenrand hat der Browser keinen Platz für seine Kopf- und Fußzeile. Allein gibt es dann aber auch keinen Platz für eigene, und Seitenzahlen fehlen.
3. **`@page`-Randfelder** (CSS Paged Media): echte Kopf- und Fußzeilen mit Seitenzahlen, vom Browser selbst umbrochen. Chromium unterdrückt seine eigene Kopf- bzw. Fußzeile an einer Kante, sobald die Seite dort ein Randfeld festlegt (Intent to Ship „@page margin boxes“). WebKitGTK kennt sie nicht.
4. **Seiten selbst setzen** (Bogen je Seite mit Kopf, Fußzeile und Ausschnitt des Textes) für Engines ohne Randfelder.
5. **Eigener Seitenumbruch für alle Engines** (wie 4, auch unter Windows). Abgelehnt für Chromium: Der Umbruch des Browsers ist genauer (Zeilen, Tabellen, Bilder, Witwen und Waisen) und bleibt richtig, wenn der Nutzer im Dialog Ränder oder Papier ändert.

## Entscheidung

### Technik je Engine

- **Erkennung** zur Laufzeit statt nach Betriebssystem: Ein `CSSStyleSheet` mit `@page { @top-center { … } }` behält in Chromium die Regel des Randfelds (`CSSPageRule.cssRules`), WebKitGTK verwirft sie (`printTemplate.ts`, `supportsMarginBoxes`).
- **Mit Randfeldern (WebView2):** Die App schreibt beim Drucken ein `<style id="pw-print-page">` mit `@page { size; margin; @top-left … @bottom-right }`. Alle sechs Felder oben und unten werden immer festgelegt, leere als `content: ""`. Damit unterdrückt Chromium seine eigene Kopf- und Fußzeile an beiden Kanten, auch wenn im Dialog „Kopf- und Fußzeilen“ angehakt ist. Seitenzahlen sind `counter(page)` und `counter(pages)`, die übrigen Platzhalter werden als Text eingesetzt. „Nicht auf der ersten Seite“ ist `@page :first` mit leeren Feldern. Die Linie unter der Kopfzeile bzw. über der Fußzeile ist ein Rand der drei Felder.
  - Geprüft mit Chrome 153 (headless, `--print-to-pdf`, das die Kopf- und Fußzeile des Browsers standardmäßig druckt): ohne Randfelder stehen Datum, Titel, Adresse und `1/5` im PDF; mit Randfeldern (auch nur leeren) nichts davon, dafür die eigenen Texte mit `Seite 1 von 5`. Die durchgehende Linie über drei Felder ist im gerenderten PDF sichtbar.
- **Ohne Randfelder (WebKitGTK):** Die App setzt die Seiten selbst (`printLayout.ts`):
  1. Die Druckkopie wird unsichtbar außerhalb des Bildschirms in der Breite des Textbereichs der Seite gesetzt. Die Regeln der Druckkopie gelten dafür auch auf dem Bildschirm, damit das Gemessene dem Gedruckten entspricht; jeder Block ist ein eigener Formatierungskontext wie später auf dem Bogen.
  2. Gemessen werden die Zeilen (`Range.getClientRects` je Textknoten), Bilder und Tabellenzeilen. Geschnitten wird nur zwischen ihnen, nie durch eine Zeile; eine Überschrift wandert mit dem folgenden Text auf die nächste Seite. Nur ein einzelnes Element, das höher als eine Seite ist, wird durchgeschnitten.
  3. Jede Seite wird ein Bogen in Papiergröße mit Kopf- und Fußzeile (Seitenzahlen sind jetzt bekannt) und einem Fenster auf die Kopie: die Blöcke der obersten Ebene, die hineinreichen, an ihrer gemessenen Stelle, am Schnitt abgeschnitten. Ein Block über zwei Seiten steht auf beiden, je zur Hälfte sichtbar.
  4. `@page { size; margin: 0 }`; die Ränder bringen die Bögen mit. Ein Bogen ist 12 mm kürzer als das Papier: Der GTK-Dialog legt die Ränder des Druckers dazu und verkleinert die Seite auf die bedruckbare Breite; mit gleichen Rändern passt der Bogen dann auf eine Seite (geprüft: 5 Bögen ergeben 5 Seiten mit 6,35 mm Rand des GTK-Standards; im E2E-Test mit 20 mm Rand ergibt die Druckprobe 5 Seiten A4, keine Zeile durchgeschnitten, Kopf- und Fußzeile mit „Seite n von 5“ auf jeder Seite).
  - Grenzen: Wählt der Nutzer im GTK-Dialog ein anderes Papier als die Vorlage oder einen Druckerrand oben/unten von mehr als etwa 8 mm über dem seitlichen, kann ein Bogen auf zwei Seiten laufen; die Einstellungen weisen darauf hin. Links innerhalb des Dokuments und die Textauswahl im PDF bleiben erhalten; WebKitGTK druckt ohnehin keine Linkflächen (ADR 0021).

### Platzhalter

Namen in geschweiften Klammern, deutsch oder englisch, Groß- und Kleinschreibung egal: `{Titel}`/`{title}`, `{Seite}`/`{page}`, `{Seiten}`/`{pages}`, `{Datum}`/`{date}`, `{Uhrzeit}`/`{time}`, `{Bibliothek}`/`{library}`, `{Subnetz}`/`{subnet}` (primäres Subnetz des Dokuments), `{Autor}`/`{author}` (ein Name, der in den Einstellungen für alle Vorlagen eingetragen wird; die Bibliothek kennt keine Autoren). Alles andere in Klammern bleibt stehen, wie es getippt ist. Datum und Uhrzeit des Drucks in der Sprache der Oberfläche. Die Einstellungen zeigen die Platzhalter in der Sprache der Oberfläche und fügen sie per Klick an der Schreibmarke ein; gespeichert wird, was im Feld steht.

### Vorlagen und Speicherort

- Eine Vorlage: Name, Kopf- und Fußzeile mit je drei Feldern (links, Mitte, rechts) und einer Linie, Schriftgröße (6–20 pt), „auch auf der ersten Seite“, Papier (A4, A5, Letter, Legal) und Seitenränder (5–60 mm). Felder höchstens 200 Zeichen, ohne Steuerzeichen (das Druck-CSS schreibt sie in eine Zeile).
- Die Vorlagen gehören dem Nutzer, nicht der Bibliothek: App-Einstellungen `settings.json`, Schlüssel `print` als Teil der Oberflächeneinstellungen (`UiSettings.print`, `src-tauri/src/services/settings/print.rs`): `templates` (1–20, eindeutige IDs), `defaultTemplate`, `lastUsed`, `author`.
- Standard ohne Datei oder ohne `print` (ältere Dateien): eine Vorlage „Standard“ mit `{title}` links und `{date}` rechts oben, Linie darunter, `{page} / {pages}` unten in der Mitte, A4, 20 mm Ränder.
- **Migration** beim Laden, nachsichtig wie bei den übrigen Oberflächenwerten: Eine ungültige Vorlage fällt allein weg, ein verwaister Standard zeigt auf die erste Vorlage, eine verwaiste zuletzt verwendete wird vergessen, ohne gültige Vorlage gilt der Standard. Änderungen aus der Oberfläche und importierte Dateien werden streng geprüft. `settings.json` bleibt bei `formatVersion` 1: Ein neuer Schlüssel braucht keine neue Version, ältere Versionen behalten unbekannte Schlüssel beim Schreiben.

### Schnellauswahl

„Drucken …“ und „Als PDF exportieren …“ fragen vor dem Systemdialog nach der Vorlage, wenn es mehr als eine gibt: Optionsfelder, die zuletzt verwendete (sonst die Standardvorlage) vorgewählt und im Fokus, Enter druckt. „Vorlagen verwalten …“ führt zu Einstellungen › Drucken. Mit nur einer Vorlage entfällt die Frage. Die gewählte Vorlage wird als `lastUsed` gespeichert, ohne den Druck aufzuhalten. Einstellungen › Drucken: Neu, Duplizieren, Löschen (nach Bestätigung, nie die letzte), Als Standard festlegen; Umbenennen über das Namensfeld; Vorschau der Zeilen für „Seite 2 von 3“.

### `.pwsettings`

Die Vorlagen reisen mit der Einstellungsdatei als `app.print` (ganzes Objekt, geprüft mit `PrintSettings::validate`; ein ungültiger Wert lehnt die Datei ab). `formatVersion` bleibt 1, wie `docs/settings-format.md` es für neue Schlüssel vorsieht: Ältere Versionen übergehen `app.print` und nennen ihn in der Vorschau, Dateien ohne `app.print` lassen die Vorlagen unverändert. „Oberfläche zurücksetzen“ setzt auch die Vorlagen zurück (vorher entsteht wie immer eine Sicherung).

### Keine Markierungen im Druck

Die Druckkopie war schon in Phase 10 von Markierungen befreit (F-52), aber nur von bekannten Klassen, und eine Markierung auf einem Element des Dokuments entfernte das Element mit. Jetzt (`stripScreenMarks`):

- Hüllen von Dekorationen (`span` nur mit Klassen `pw-check*` bzw. `find-and-replace-result*`) werden aufgelöst; sitzt eine solche Klasse auf einem Element des Dokuments (etwa einem Bild), geht nur die Klasse.
- Entfernt werden außerdem: ausgewählter Knoten und ausgewählte Tabellenzellen, Lückencursor, Fokus- und Auswahlzustand des Editors, die Tönung von Sprachabschnitten (das `lang`-Attribut bleibt), `data-check-rule`, `contenteditable`, `spellcheck`, `draggable`, `tabindex`, die Rolle als Textfeld.
- Das Druck-CSS setzt innerhalb von `#pw-print` die Farbtokens auf Schwarz auf Weiß (die Kopie sah im dunklen Design sonst hellen Text) und neutralisiert jede verbliebene Markierung (`[class*='pw-check']` u. a.) ohne Unterstreichung, Hintergrund und Rahmen.
- Die Ursache unter Windows ließ sich hier nicht nachstellen (die Kopie war schon von `pw-check` befreit, das Druck-CSS strich Unterstreichungen). Der neue Test schlägt mit dem alten Code fehl (Bild mit Markierung verschwindet, ausgewählte Zelle und Sprachabschnitt behalten ihre Markierung); der E2E-Test prüft, dass auf dem Bildschirm Markierungen der Sprachprüfung stehen und in der Druckkopie keine, und dass dort nur Links unterstrichen sind.

## Folgen

- Keine neue Abhängigkeit.
- Geändert: `src/modules/export/` (`exportActions.ts`, neu `printTemplate.ts`, `printLayout.ts`, `printChoice.ts`, `PrintChoiceDialog.tsx`), `src/modules/settings/PrintPreferences.tsx`, Druck-CSS in `src/index.css`, Rust `services/settings/print.rs` und `ui.rs`.
- Tests: Rust (Standard, Prüfung, nachsichtiges Laden, Migration alter `settings.json`, `.pwsettings` hin und zurück, Datei ohne `print`, IPC); Vitest (Platzhalter, Seiten-CSS, Vorlagen, Seitenschnitt, Bögen, Druckkopie, Schnellauswahl, Einstellungen); E2E `export-backup.e2e.ts` (eigene Vorlage über die Einstellungen, Schnellauswahl, Kopf- und Fußzeile mit Seitenzahlen auf jeder Seite des PDFs der Engine, keine Adresse, keine Markierung in der Druckkopie, gemerkte Vorlage).
- Nur unter Linux ausgeführt: WebKitGTK mit den selbst gesetzten Bögen (Vitest, E2E) und Chrome 153 headless für die Randfelder. WebView2 mit Randfeldern prüft erst die CI unter Windows; den Druckdialog von WebView2 selbst (Haken „Kopf- und Fußzeilen“) kann kein automatischer Test bedienen: Handtest.
