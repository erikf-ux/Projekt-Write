# ADR 0042 – Bibliothek beim Start im Hintergrund öffnen

- Status: angenommen
- Datum: 22. Dezember 2026
- Ergänzt: ADR 0040 (Zeitmarken beim Öffnen)

## Kontext

Unter Windows brauchte der Kaltstart mit der Referenzbibliothek in CI-Lauf 145 rund 3,17 s, Ziel sind höchstens 2 s (F-68). Zwischen dem Laden der Seite und dem ersten Befehl der Oberfläche lagen 1,15 s, unter Linux 0,28 s.

Die Ursache lag im Start von Tauri:

- Die Einrichtung öffnete die Bibliothek mit `block_on` auf dem Hauptthread. Unter Windows dauerte das rund 0,6 s, dazu kamen 0,12 bis 0,14 s Aufräumen.
- WebView2 bearbeitet die Anfragen nach den Dateien der Oberfläche und die Befehle auf demselben Thread. Solange die Einrichtung blockierte, konnte die Seite ihre Skripte nicht laden.
- Unter Linux beginnt die Navigation offenbar erst nach der Einrichtung. Dort fiel die Wartezeit deshalb kaum auf.

Danach liefen die drei Listen für den Baum nacheinander: Dokumente, Struktur und Medien. Der Zugriff auf die geöffnete Bibliothek lief über einen exklusiven `Mutex`, obwohl alle drei nur lesen. Lokal (Debug, Linux) dauerte das zusammen 0,87 s.

## Entscheidungen

1. **Die Einrichtung öffnet die Bibliothek nicht mehr selbst.** `AppState::without_library` baut alles außer der Bibliothek. Die Einrichtung endet danach sofort, und die Seite lädt.
2. **Reservieren, dann im Hintergrund öffnen.** Vor `app.manage` holt sich die Einrichtung den Zugriff auf die Bibliothek exklusiv (`reserve_configured_opening`). Eine Aufgabe auf der asynchronen Laufzeit öffnet die Bibliothek dann (`open_reserved`) und gibt den Zugriff am Ende frei.
   - Jeder Befehl, der die Bibliothek braucht, wartet so, bis sie offen ist. Auch `library_status` wartet.
   - Kein Befehl sieht kurz eine geschlossene Bibliothek. „Bibliothek anlegen“ oder „öffnen“ können nicht dazwischenkommen.
   - Scheitert das Öffnen, ist die Bibliothek danach geschlossen und der Startbildschirm zeigt den Fehler, wie bisher.
3. **Lesen nebeneinander, Ändern exklusiv.** Der Zugriff wird eine Lese-Schreib-Sperre (`tokio::sync::RwLock`).
   - Ändernde Befehle nehmen die Schreibsperre und bleiben exklusiv wie bisher.
   - Die Listen des Starts nehmen die Lesesperre und laufen gleichzeitig. Das sind Dokumente, Papierkorb, Struktur, Medien und Medien-Papierkorb. Der Lesepool hat 4 Verbindungen.
   - Die Sperre von Tokio ist fair: Ein wartender Schreiber hält neue Leser auf. Ändernde Befehle verhungern also nicht.
4. **Ladeanzeige bis zum Stand der Bibliothek.** Die Oberfläche zeigt „Project Write wird gestartet“, bis Oberflächenzustand und Stand der Bibliothek da sind. Sonst blitzte kurz der Startbildschirm auf.
5. **Feinere Zeitmarken im E2E-Test.** Eine neue Zeile „Start in detail“ nennt:
   - den Beginn der Einrichtung und das Ende des Öffnens, beides aus dem Protokoll der App;
   - das Laden von `index.html` und der Skripte und den Start des Skripts;
   - Beginn und Ende der fünf Befehle des Starts.

## Messung

Lokal, Debug, Linux, Referenzbibliothek, je drei Läufe:

| Stand                             | Kaltstart      | Listen für den Baum                                          |
| --------------------------------- | -------------- | ------------------------------------------------------------ |
| Hintergrund, Listen nacheinander  | 1 880 ms       | Dokumente 809–1 143, Struktur 810–1 479, Medien 810–1 682 ms |
| Hintergrund, Listen nebeneinander | 1 480–1 554 ms | Dokumente 685–1 211, Struktur 686–1 344, Medien 686–1 050 ms |

Die Windows-Zahlen kommen aus dem CI-Lauf der Phase und stehen im Bericht.

## Nachtrag nach CI-Lauf 146

Unter Windows sank der Kaltstart auf 2,39 s. Die neue Zeile „Start in detail“ zeigte die nächste Etappe:

- Die erste Zeile im Protokoll kam unter Windows erst 462 ms nach dem Prozessstart, unter Linux nach 132 ms.
- Davor lagen der Start von Tauri und das Anlegen des Fensters, bei dem WebView2 seine Prozesse startet. Wie viel davon auf das Fenster entfällt, zeigte der Lauf nicht.
- Erst danach begann das Öffnen der Bibliothek, rund 0,8 s.

**Entscheidung 6:** Die Einrichtung startet das Öffnen jetzt vor dem Fenster. Reihenfolge: Protokoll, Zustand ohne Bibliothek, Reservierung, `app.manage`, Öffnen im Hintergrund, dann Fenster und Menü. Das Öffnen läuft so parallel zum Anlegen des Fensters. Befehle der Seite können ohnehin erst nach der Einrichtung kommen. Das Fenster legt Rust seit ADR 0032 selbst an; dass es zuerst kam, hatte keinen eigenen Grund. Eine neue Protokollzeile „main window created“ zeigt in der Messung, wann das Fenster steht.

## Verworfen

- **Öffnen in einem eigenen Thread ohne Reservierung:** Befehle sähen kurz eine geschlossene Bibliothek, und der Startbildschirm blitzte auf. „Bibliothek anlegen“ könnte mit dem Öffnen um die Bibliothek konkurrieren.
- **Ein eigener Zustand „wird geöffnet“ mit Abfrage durch die Oberfläche:** mehr Zustände und mehr Code in der Oberfläche, ohne Vorteil gegenüber dem Warten.
- **Beim exklusiven Zugriff bleiben:** Die Listen des Starts liefen weiter nacheinander, lokal rund 0,4 s länger.
