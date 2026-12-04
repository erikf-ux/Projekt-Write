# Bericht Phase 16 – Verbesserungen nach dem Test von Phase 15

Stand: 4. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** die Rückmeldung des Auftraggebers vom 4. Dezember 2026 mit fünf Wünschen (`docs/plan-phase-16.md`).
- **Arbeitsweise:** ohne parallele Agenten; die Wünsche betreffen Mesh, Editor und Einstellungen und greifen ineinander.
- **Umgebung:** Der Cloud-Container war neu, Systembibliotheken (WebKitGTK, `bpftrace`) wurden wie in CI nachinstalliert. Ubuntu 24.04, 4 vCPU, keine GPU; Windows prüft nur CI.

## Was wurde implementiert?

| Wunsch                                                    | Ursache                                                                                                                                                                                    | Umsetzung                                                                                                                                                                                                                                                                                                                                              | ADR  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1. Text mehrzeilig neben einem Bild                       | Bilder standen in der Zeile; daneben passte genau eine Zeile.                                                                                                                              | Bilder können links oder rechts stehen, der Text läuft über die ganze Bildhöhe daneben weiter, auch über mehrere Absätze. Neue Bilder fließen links. Umschalten per Rechtsklick, Befehlspalette oder „Bild bearbeiten“. Ohne eigene Breite nimmt ein umflossenes Bild höchstens die halbe Zeile. Markdown `<img … align="left">`; `.pwrite` Version 4. | 0034 |
| 2. Beim Verschieben rücken andere Dateien mit             | Ziehen heizte die Physik auf; die Federn zogen die Nachbarn mit. Neue Linien setzten das ganze Netz in Bewegung.                                                                           | Ziehen hält die Physik an: Nur die gezogene Datei bewegt sich, oder alle ausgewählten gemeinsam, und bleibt danach fixiert. Neue Verbindungen und Zuordnungen erscheinen, ohne dass sich etwas bewegt.                                                                                                                                                 | 0033 |
| 2. Farbe beim Anheften an ein Netz                        | Ablegen auf einem Subnetz fügte nur eine Zuordnung hinzu; die Farbe kommt aber vom primären Subnetz.                                                                                       | Das Subnetz, auf dem die Datei abgelegt wird, wird ihr primäres Subnetz; die Farbe wechselt sofort, noch vor dem Neuladen. Die Datei liegt danach neben dem Subnetz statt darauf.                                                                                                                                                                      | 0033 |
| 3. Verbinden mit `Strg` + Ziehen                          | Verbinden durch Ziehen ging nur mit `Alt` (unter Linux oft vom Fenstermanager belegt).                                                                                                     | `Strg` (macOS `Cmd`) + Ziehen von einer Datei auf eine andere verbindet sie; eine Linie zeigt das Ziel, keine der beiden bewegt sich. `Alt` und „Verbinden“ in der Seitenleiste bleiben.                                                                                                                                                               | 0033 |
| 4. Schreibbereich hervorheben, Farbe frei und gespeichert | Die Schreibfläche hatte die Farbe des Fensters.                                                                                                                                            | Die Schreibfläche ist ein Blatt: eigene Farbe mit Umrandung (Standard), nur eigene Farbe, nur Umrandung oder wie bisher. Die Farbe ist frei wählbar und gespeichert (auch in `.pwsettings`). Reicht der Kontrast der Designfarben auf ihr nicht für 4,5:1, steht der Text in Schwarz oder Weiß.                                                        | 0035 |
| 5. Zwei-Finger-Zoom unzuverlässig und zu schwach          | Ein Zusammenziehen zoomte genau im Maß der Finger, ein Wischen mit zwei Fingern kaum (`0,002`); über Minikarte und Knöpfen gar nicht. Die PDF-Ansicht sprang je Ereignis eine ganze Stufe. | Zusammenziehen zoomt dreimal so stark wie die Finger, Wischen mit zwei Fingern dreimal so stark wie bisher, auf der ganzen Fläche des Mesh, immer um den Zeiger. Die Stärke ist einstellbar (0,25- bis 4-fach). Die PDF-Ansicht zoomt stufenlos und flüssig um den Zeiger.                                                                             | 0033 |

## Welche Tests wurden durchgeführt?

| Art                  | Anzahl                                   | Ergebnis                                     |
| -------------------- | ---------------------------------------- | -------------------------------------------- |
| Vitest               | 920 in 63 Dateien                        | bestanden                                    |
| Rust                 | alle; rustfmt, Clippy mit und ohne `e2e` | bestanden                                    |
| E2E (WebdriverIO)    | 24 Spec-Dateien                          | bestanden                                    |
| Netzwerktest (Linux) | ganze E2E-Suite unter `bpftrace`         | bestanden (7 App-Starts, nur lokale Sockets) |

**Neue Tests, unter anderem:**

- **Mesh:**
  - Ziehen hält die Physik an, die Nachbarn bleiben (Vitest und E2E).
  - Mehrere ausgewählte Knoten ziehen gemeinsam.
  - `Strg` + Ziehen verbindet, ohne dass sich etwas bewegt (E2E).
  - Ablegen auf einem anderen Subnetz macht es primär (E2E) und färbt sofort um (Vitest).
  - Zusammenziehen über den Zoomknöpfen und mit der eingestellten Stärke; das E2E-Zusammenziehen erwartet jetzt mindestens das Fünffache statt das 1,5-Fache.
- **Bilder:**
  - `align` in Markdown und `.pwrite`; andere Ausrichtungen bleiben roh.
  - Je ein Rückgängig-Schritt.
  - E2E: Zeilen neben dem Bild liegen rechts davon, nach „Bild rechts“ links davon; gespeichert und rückgängig.
  - Seitensatz unter Linux mit umflossenen Bildern.
- **Blatt:**
  - Lesbare Textfarbe auf jeder Farbe (Vitest).
  - E2E: Standard-Blatt, eigene dunkle Farbe mit weißem Text, gespeichert, nur Rahmen, aus und zurück.
  - Rust: Einstellung `surface` und `zoomSpeed` mit Prüfung und Übernahme alter Dateien.

## Was konnte nicht getestet werden und warum?

- **Zusammenziehen auf einem echten Windows-Touchpad:** Die Tests senden die Ereignisse, die WebView2 für ein Zusammenziehen liefert (`Strg`-Rad in kleinen Schritten). Wie oft Windows eine Geste als Zusammenziehen statt als Wischen erkennt, hängt vom Touchpad ab. Deshalb zoomt jetzt auch das Wischen kräftig, und die Stärke ist einstellbar.
- **Druck unter Windows mit umflossenen Bildern:** CI prüft den Druck über die Engine; der Umfluss im echten Druckdialog ist ein Handtest.

## Offene Fehler

Keine bekannten.

## Gefundene Widersprüche und Abweichungen

1. **„Ans Netz geheftet“:** Verstanden als Ablegen auf einem Subnetz (so heißen die „Netze“ im Mesh). Die Farbe einer Datei ist die ihres primären Subnetzes. Deshalb macht das Ablegen das Subnetz jetzt zum primären; die übrigen Zuordnungen bleiben.
2. **Neue Bilder fließen links:** Der Wunsch war, neben Bildern schreiben zu können. Statt jedes Mal umzuschalten, ist das jetzt der Standard; vorhandene Bilder bleiben, wie sie sind.
3. **Blatt als Standard:** Die Schreibfläche sieht für alle anders aus als bisher (Blatt mit Rahmen). „Nicht hervorheben“ stellt den alten Zustand her.
4. **`.pwrite` Formatversion 4:** Ältere App-Stände öffnen solche Dateien nur lesend.

## Entscheidungen (ADR)

- 0033 Mesh: Ziehen ohne Physik, Verbinden mit `Strg`, Zwei-Finger-Zoom stärker und einstellbar.
- 0034 Textumfluss um Bilder, `.pwrite` Formatversion 4.
- 0035 Schreibfläche als Blatt mit wählbarer Farbe und lesbarem Text.

## CI

| Lauf | Ergebnis                                                                                                                                                                                                                       | Inhalt                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| 130  | rot: `cargo deny` (`pin-project-lite` 0.2.17 inzwischen zurückgezogen); E2E Linux: eine Suche ohne den erwarteten Treffer (Suche unverändert, lokal und in Lauf 129 grün); alles andere grün, Windows komplett grün            | Abschluss Phase 16                          |
| 131  | rot: Lizenzliste nannte noch `pin-project-lite` 0.2.17; Prüfungen und E2E danach übersprungen. Audit, Installer, Installieren/Deinstallieren grün                                                                              | `pin-project-lite` 0.2.19                   |
| 132  | rot: Windows-E2E, Tippen neben PDF-Seiten: Das Öffnen des Suchtreffers markierte das gefundene Wort erst nach dem Setzen des Cursors, der erste Anschlag ersetzte es (Wettlauf im Test). Drei Folgefehler. Linux komplett grün | Lizenzliste nachgezogen                     |
| 133  | grün (alle Jobs: Prüfungen, Tests und E2E unter Linux und Windows, Netzwerktest, Audit, Installer, Installieren/Deinstallieren)                                                                                                | Test wartet auf die Markierung des Treffers |

## Nächster Schritt

Ein Test durch den Auftraggeber unter Windows mit dem Installer aus CI-Lauf 133 (Artefakt `installers-Windows`, Anleitung `docs/anleitung-windows.md`). Besonders zu prüfen sind:

- Schreiben neben Bildern;
- Ziehen und Verbinden im Mesh;
- das Blatt mit eigener Farbe;
- das Zusammenziehen auf dem Touchpad; passt die Stärke nicht, lässt sie sich unter Einstellungen › Allgemein anpassen.
