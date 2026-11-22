# Anleitung: Project Write unter Windows ausprobieren

Für Windows 10 und 11 (64 Bit). Es gibt zwei Wege:

- **Weg A (empfohlen, ca. 5 Minuten):** den fertigen Installer aus GitHub herunterladen.
- **Weg B (ca. 30 bis 60 Minuten):** den Installer auf Ihrem Rechner selbst kompilieren.

Danach folgen die Installation und ein kurzer Test.

## Weg A: Fertigen Installer herunterladen

CI baut bei jedem Lauf ohne `[skip ci]` die Windows-Installer; zuletzt war das Lauf 127 vom 19. November 2026. GitHub bewahrt sie **sieben Tage** auf, für Lauf 127 also bis etwa 26. November 2026.

1. Im Browser bei GitHub anmelden und das Repository `erikf-ux/Projekt-Write` öffnen.
2. Oben auf **Actions** klicken und links den Workflow **CI** wählen.
3. Den obersten grünen Lauf auf dem Zweig `claude/project-write-phase-1-6sh7n2` öffnen. Lauf 127 heißt „Make the CI package installs retry a broken apt index“.
4. Ganz unten unter **Artifacts** auf **installers-Windows** klicken. Es wird eine ZIP-Datei mit rund 18 MB heruntergeladen.
5. Die ZIP-Datei mit Rechtsklick › „Alle extrahieren …“ entpacken. Darin liegen:
   - `nsis\Project Write_0.1.0_x64-setup.exe`: der Installer, **diesen nehmen**;
   - `msi\Project Write_0.1.0_x64_en-US.msi`: das MSI-Paket, für Firmenverteilung.

Ist das Artefakt abgelaufen, sagen Sie Bescheid. Dann entsteht mit dem nächsten Commit ohne `[skip ci]` ein neuer Lauf. Sie können auch Weg B gehen.

## Weg B: Selbst kompilieren

### 1. Werkzeuge installieren (einmalig)

**PowerShell als normaler Benutzer** öffnen (Startmenü › „PowerShell“) und nacheinander ausführen:

```powershell
winget install --id Git.Git -e
winget install --id Rustlang.Rustup -e
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

**Node.js 22** installieren:

- von <https://nodejs.org/en/download> die Version 22 als „Windows Installer (.msi)“ herunterladen und mit den Standardeinstellungen installieren;
- oder per `winget install --id OpenJS.NodeJS.22 -e`, falls winget das Paket kennt.

Danach **PowerShell schließen und neu öffnen**, damit die neuen Programme gefunden werden. Prüfen:

```powershell
git --version
node --version     # v22.x
rustc --version    # 1.89 oder neuer
```

Zeigt `rustc` nichts an, einmal `rustup default stable` ausführen.

Die WebView2-Laufzeit ist in Windows 10 und 11 enthalten.

### 2. Quelltext holen

```powershell
cd $HOME\Documents
git clone https://github.com/erikf-ux/Projekt-Write.git
cd Projekt-Write
git checkout claude/project-write-phase-1-6sh7n2
```

Ist das Repository privat, fragt Git nach der Anmeldung bei GitHub. Es öffnet sich ein Browserfenster.

### 3. Bauen

```powershell
npm ci
npx tauri build --bundles nsis
```

- **Dauer:** Der erste Bauvorgang dauert 10 bis 30 Minuten, weil Rust alle Bibliotheken übersetzt; spätere Bauvorgänge gehen schneller.
- **Downloads:** Tauri lädt beim ersten Mal das NSIS-Werkzeug von GitHub. Das gehört zum Bauen; die App selbst baut keine Netzverbindung auf.
- **Ergebnis:**

  ```
  src-tauri\target\release\bundle\nsis\Project Write_0.1.0_x64-setup.exe
  ```

- **MSI zusätzlich (optional):** `npx tauri build --bundles nsis,msi`. Das MSI braucht unter Windows die optionale Funktion „VBSCRIPT“; fehlt sie, scheitert nur das MSI.

### Häufige Fehler

| Meldung                                   | Abhilfe                                                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `linker 'link.exe' not found`             | Die Build Tools fehlen oder ohne „Desktopentwicklung mit C++“. Den `winget`-Befehl für die Build Tools erneut ausführen, PowerShell neu öffnen. |
| `npm` oder `cargo` wird nicht erkannt     | PowerShell schließen und neu öffnen; notfalls Windows neu anmelden.                                                                             |
| `npm ci` meldet eine falsche Node-Version | Node.js 22 installieren (siehe oben).                                                                                                           |
| Bauen bricht mit „Zugriff verweigert“ ab  | Project Write läuft noch; schließen und erneut bauen.                                                                                           |

## Installieren

1. `Project Write_0.1.0_x64-setup.exe` doppelklicken.
2. **SmartScreen** meldet „Der Computer wurde durch Windows geschützt“, weil der Installer nicht signiert ist (ADR 0028). Auf **Weitere Informationen** und dann auf **Trotzdem ausführen** klicken.
   - Erscheint stattdessen eine Meldung von **Smart App Control** ohne Schaltfläche zum Fortfahren, blockiert Windows 11 unsignierte Programme ganz. Dann bitte nicht weiter installieren und mir Bescheid geben. Smart App Control lässt sich nach dem Ausschalten nur mit einer Neuinstallation von Windows wieder einschalten.
3. Die Lizenzseite bestätigen (MIT oder Apache-2.0) und installieren.
   - Es sind keine Administratorrechte nötig.
   - Das Programm landet in `%LOCALAPPDATA%\Project Write`.
   - Im Startmenü erscheint der Eintrag „Project Write“.

## Kurzer Test (etwa 10 Minuten)

1. **Erster Start:** Ort der Bibliothek wählen, zum Beispiel den Vorschlag `Dokumente\ProjectWrite`, und die Sprache wählen. Ein leeres Dokument öffnet sich.
2. **Schreiben:** ein paar Sätze tippen, auch mit einem Tippfehler. Der Fehler wird rot unterstrichen; ein Rechtsklick darauf zeigt Vorschläge.
3. **Speichern:** Die Statusleiste zeigt nach etwa einer Sekunde „Gespeichert“. App schließen und neu starten: Der Tab ist wieder da.
4. **Befehlspalette:** `Strg + Umschalt + P` drücken, „Neues Dokument“ tippen und `Enter` drücken.
5. **Suche:** Mit `Strg + Umschalt + F` ein Wort aus dem Text suchen.
6. **Mesh:** `Strg + Umschalt + M` zeigt das Wissensnetz.
7. **Drucken:** Den Befehl „Drucken …“ in der Befehlspalette wählen, Drucker „Microsoft Print to PDF“. Die PDF sollte den Text ohne Bedienelemente zeigen.
8. **Dateizuordnung:** Mit dem Befehl „Speichern unter …“ eine Kopie als „Rich Text (.pwrite)“ auf dem Desktop speichern, App schließen und die Datei doppelklicken. Sie öffnet sich in Project Write.

Die ausführlichen Prüfungen stehen in `docs/handtests.md`, Abschnitte 1, 3 und 4. Das Protokoll am Ende der Datei hilft beim Notieren.

## Deinstallieren

„Einstellungen“ › „Apps“ › „Installierte Apps“ › „Project Write“ › „Deinstallieren“.

- Das Programm wird entfernt.
- Die **Bibliothek** in `Dokumente\ProjectWrite` bleibt erhalten.
- Einstellungen und Protokolle löscht der Deinstaller nur, wenn Sie den Haken dafür setzen.

## Rückmeldung

Fehler bitte mit diesen Angaben schicken:

- Windows-Version (`winver`);
- was Sie getan haben;
- was passiert ist;
- wenn möglich ein Bildschirmfoto;
- das Protokoll der App aus `%LOCALAPPDATA%\app.projectwrite.desktop\logs`. Der genaue Ort steht in der App unter Einstellungen › Erweitert.
