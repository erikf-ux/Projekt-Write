# ADR 0044 – Code-Dateien in CodeMirror 6

- Status: angenommen
- Datum: 22. Dezember 2026
- Phase: 23
- Ändert: Abschnitt 7 und 12 des Masterprompts („Eine zweite Editor-Bibliothek kommt nur infrage, wenn der Leistungstest aus Abschnitt 6 sonst scheitert.“); zieht aus Abschnitt 5 („Audio, Video und weitere Dateiformate“) Code-Dateien vor

## Kontext

Der Auftraggeber wünschte am 22. Dezember 2026: „Es soll ebenfalls auch möglich sein code zu schreiben wie in vs code“. Er entschied sich auf Rückfrage am selben Tag für **CodeMirror 6** („CodeMirror 6 (Empfohlen)“).

Das widerspricht zwei Stellen des Masterprompts:

- Abschnitt 7 nennt Tiptap 3 als einzigen Texteditor. Abschnitt 12 erlaubt eine zweite Editor-Bibliothek nur, wenn der Leistungstest sonst scheitert.
- Code-Dateien gehören zu den „weiteren Dateiformaten“, die Abschnitt 5 auf später verschiebt.

Tiptap kann Code nur als Block ohne Zeilennummern, Faltung, mehrere Cursor und Syntaxbaum zeigen. Das reicht nicht für „wie in VS Code“.

## Entscheidungen

1. **CodeMirror 6 für Code-Dateien.** `.pwrite`, `.md` und `.txt` bleiben bei Tiptap, ebenso die Quelltextansicht von Markdown.
   - CodeMirror 6 steht unter der MIT-Lizenz.
   - Es zeichnet nur den sichtbaren Teil und arbeitet auf einem Syntaxbaum (Lezer).
2. **Code-Dateien sind externe Dateien (Abschnitt 9, ADR 0015).**
   - Für sie gilt alles, was der Abschnitt verlangt: Öffnen über Dialog, „Öffnen mit“ und Befehlszeile; `Ctrl + S`; Kodierung und Zeilenenden bleiben erhalten; Änderungen von außen werden erkannt; Recovery-Entwürfe; „Zuletzt verwendet“ und die Sitzung.
   - Rust behandelt sie wie Textdateien (Format `txt`) mit zusätzlicher Sprache.
   - In der Bibliothek gibt es in dieser Phase keine Code-Dokumente. „In Bibliothek aufnehmen“ wird für Code-Dateien nicht angeboten.
3. **Die Sprache folgt der Dateiendung.**
   - Die Liste steht in Rust (`CodeLanguage`, an TypeScript über ts-rs). Rust entscheidet, welche Dateien sich öffnen lassen, und liefert den Filter des Dialogs.
   - Die Oberfläche lädt das passende Sprachpaket erst bei Bedarf.
   - Sprachen und Endungen:

     | Sprache    | Endungen                               |
     | ---------- | -------------------------------------- |
     | JavaScript | `js`, `mjs`, `cjs`, `jsx`              |
     | TypeScript | `ts`, `mts`, `cts`, `tsx`              |
     | Python     | `py`, `pyw`, `pyi`                     |
     | HTML       | `html`, `htm`                          |
     | CSS        | `css`                                  |
     | SCSS       | `scss`                                 |
     | JSON       | `json`                                 |
     | XML        | `xml`, `svg`, `xsd`, `xsl`, `xslt`     |
     | YAML       | `yaml`, `yml`                          |
     | TOML       | `toml`                                 |
     | Rust       | `rs`                                   |
     | Go         | `go`                                   |
     | C          | `c`, `h`                               |
     | C++        | `cpp`, `cc`, `cxx`, `hpp`, `hh`, `hxx` |
     | C#         | `cs`                                   |
     | Java       | `java`                                 |
     | Kotlin     | `kt`, `kts`                            |
     | Swift      | `swift`                                |
     | PHP        | `php`                                  |
     | Ruby       | `rb`                                   |
     | Lua        | `lua`                                  |
     | SQL        | `sql`                                  |
     | Shell      | `sh`, `bash`, `zsh`                    |
     | PowerShell | `ps1`, `psm1`                          |
     | INI        | `ini`, `cfg`, `conf`, `properties`     |
     | Diff       | `diff`, `patch`                        |

   - Sprachen ohne eigenes Paket kommen aus `@codemirror/legacy-modes`: TOML, C#, Kotlin, Swift, Ruby, Lua, Shell, PowerShell, INI und Diff.
4. **Funktionen:**
   - Zeilennummern, aktuelle Zeile hervorgehoben, Syntaxfarben.
   - Klammern: Paare hervorheben und selbst schließen.
   - Einrücken: automatisch bei `Enter`, mit `Tab` und `Shift + Tab`. Die Einrückung der Datei wird erkannt (Tabulator oder 2/4 Leerzeichen).
   - Falten von Bereichen.
   - Mehrere Cursor: `Alt` + Klick, `Ctrl + D`, Rechteckauswahl mit `Alt` + Ziehen.
   - Zeilen verschieben, kopieren und löschen.
   - Kommentar umschalten (`Ctrl + /`).
   - Gehe zu Zeile (`Ctrl + G`).
   - Zeilenumbruch umschalten (`Alt + Z`). Standard ist aus, wie in VS Code.
   - Vervollständigung aus der Sprache und aus Wörtern der Datei, in Kommentaren und Zeichenketten nur auf Wunsch (`Ctrl + Leertaste`). `Enter` oder `Tab` übernimmt.
   - Tasten wie in VS Code (Phase 24, `code/keys.ts`): `Tab` ohne Auswahl bis zum nächsten Tabstopp, `Ctrl + L` wählt die Zeile, `Ctrl + Shift + L` alle Vorkommen, `Ctrl + U` nimmt den letzten Cursor zurück, `Ctrl + Shift + Enter` fügt darüber eine Zeile ein, `Ctrl + Shift + ß` und `Ctrl + Shift + ´` falten, `Ctrl + Shift + ^` springt zur passenden Klammer.
   - Was die Sprachpakete auslassen (Falten nach Einrückung, Kommentarzeichen, Schlüsselwörter), ergänzt `code/languageExtras.ts` (Phase 24).
5. **Suchen und Ersetzen über die Suchleiste der App.**
   - Dieselben Optionen wie in anderen Dokumenten: Groß/klein, ganzes Wort, regulärer Ausdruck.
   - Die eigene Suchleiste von CodeMirror wird nicht gezeigt.
6. **Kein Code wird ausgeführt.**
   - Kein Terminal, kein Debugger, keine Sprachserver und keine Prüfprogramme von außen.
   - Das bleibt so, solange der Auftraggeber es nicht ausdrücklich will (Abschnitt 2: nichts aus Dateien starten, kein Code von Dritten).
7. **Keine Sprachprüfung in Code.** Rechtschreibprüfung, Regeln und Autokorrektur laufen in Code-Dateien nicht. Auch die Rechtschreibprüfung des Webviews ist aus.
8. **Erst laden, wenn gebraucht.** CodeMirror und die Sprachpakete sind eigene Teile des Bundles. Sie werden beim ersten Code-Tab geladen; Kaltstart und Tiptap-Dokumente bleiben unberührt.
9. **Farben aus dem Design.**
   - Editor und Syntaxfarben nutzen CSS-Variablen. Helles, dunkles und eigene Designs wirken also auch hier.
   - Die Syntaxfarben haben in beiden Grunddesigns einen Kontrast von mindestens 4,5 : 1.
10. **Neue Code-Datei.**
    - „Datei › Neue Code-Datei …“ öffnet den Speichern-Dialog mit dem Filter „Code“.
    - Rust legt die leere Datei atomar an. Bestätigt der Nutzer im Dialog das Ersetzen einer vorhandenen Datei, wird sie ersetzt.
    - Danach öffnet die Datei wie jede externe Datei.
11. **Barrierefreiheit.**
    - `Tab` rückt im Editor ein. `Esc` und danach `Tab` verlässt ihn; so bleibt die Tastatur nicht gefangen. In der Schreibfläche gilt dasselbe (ADR 0014, Punkt 10); die Einstellungen nennen es bei den Tastenkürzeln.
    - Der Editor trägt eine Bezeichnung mit dem Dateinamen.

## Verworfene Alternativen

- **Monaco** (Editor von VS Code, MIT): am nächsten an VS Code. Es ist aber mehrere MB groß, braucht Web Worker (die CSP müsste `worker-src blob:` erlauben) und bringt ein eigenes Design- und Tastatursystem mit.
- **Tiptap mit Code-Block:** keine Zeilennummern, kein Falten, keine mehreren Cursor, langsam bei langen Dateien. Das ist nicht „wie in VS Code“.
- **Ace** (BSD): älter, ohne Syntaxbaum, schwächere Unterstützung für Screenreader.

## Folgen

- Neue npm-Abhängigkeiten (alle MIT): `@codemirror/*` und `@lezer/highlight`, Liste in `docs/dependencies.md`.
- Das Bundle wächst um einen nachgeladenen Teil; der Teil für den Start bleibt gleich.
- Code-Dokumente in der Bibliothek (mit Historie, Suche, Mesh) wären ein weiterer Schritt mit eigener Entscheidung.
