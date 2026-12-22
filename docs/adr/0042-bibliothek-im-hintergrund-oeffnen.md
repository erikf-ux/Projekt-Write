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

In CI unter Windows (Referenzbibliothek): Lauf 145 3,17 s, Lauf 146 2,39 s (Entscheidungen 1 bis 5), Lauf 147 1,69–1,70 s (mit den Entscheidungen 6 bis 10), nach der Nachbesserung von Entscheidung 9 in den Läufen 148 und 149 1,64–1,82 s. Unter Linux 1,70 s, 1,73 s und 1,78 s, danach 1,43–1,96 s; Lauf 149 lief bei gleichem Code auf einem langsameren Rechner. Einzelheiten im Bericht der Phase.

## Nachtrag nach CI-Lauf 146

Unter Windows sank der Kaltstart auf 2,39 s. Die neue Zeile „Start in detail“ zeigte die nächste Etappe:

- Die erste Zeile im Protokoll kam unter Windows erst 462 ms nach dem Prozessstart, unter Linux nach 132 ms.
- Davor lagen der Start von Tauri und das Anlegen des Fensters, bei dem WebView2 seine Prozesse startet. Wie viel davon auf das Fenster entfällt, zeigte der Lauf nicht.
- Erst danach begann das Öffnen der Bibliothek, rund 0,8 s.

- Nach dem Öffnen brauchten die Listen für den Baum unter Windows bis zu 0,9 s. Dokumente und Struktur waren je rund 2,8 MB JSON. Rust schreibt sie, die Seite liest sie, und beides auf dem Hauptthread der Seite hält die jeweils andere Antwort auf.

**Entscheidung 6:** Die Einrichtung startet das Öffnen jetzt vor dem Fenster. Reihenfolge: Protokoll, Zustand ohne Bibliothek, Reservierung, `app.manage`, Öffnen im Hintergrund, dann Fenster und Menü. Das Öffnen läuft so parallel zum Anlegen des Fensters. Befehle der Seite können ohnehin erst nach der Einrichtung kommen. Das Fenster legt Rust seit ADR 0032 selbst an; dass es zuerst kam, hatte keinen eigenen Grund. Eine neue Protokollzeile „main window created“ zeigt in der Messung, wann das Fenster steht. Lauf 147 bestätigt die Annahme: Unter Windows steht das Fenster 0,53 s nach Beginn der Einrichtung, unter Linux nach 0,1 s. Das Öffnen beginnt jetzt nach 25 ms statt nach rund 0,5 s. Es dauert parallel zum Start von WebView2 etwas länger (0,89–0,95 statt 0,65 s), ist aber trotzdem 0,3 s früher fertig.

**Entscheidung 7: Die Struktur nennt Subnetze und Tags beim Start über ihre Stelle.** `structure_state` liefert je Element die Stellen in den Listen `subnets` und `tags` derselben Antwort statt der Kennungen (`ElementPlacements`). Die Reihenfolge bleibt: zuerst das primäre Subnetz. In der Referenzbibliothek wird die Antwort damit von 2,8 auf 0,8 MB kleiner. Die ändernden Befehle der Struktur antworten weiter mit Kennungen; sie betreffen wenige Elemente.

**Entscheidung 8: Dokument- und Medienliste kommen Feld für Feld.** `documents_list` und `media_list` liefern je Feld eine Liste (`DocumentColumns`, `MediaColumns`), Eintrag `i` jeder Liste gehört zum selben Eintrag. Jeder Feldname steht so einmal statt einmal je Eintrag. In der Referenzbibliothek wird die Dokumentliste von 2,7 auf 1,5 MB kleiner, die Medienliste von 1,9 auf 1,0 MB. Die Medienliste hält den Baum zwar nicht auf, belegt aber denselben Hauptthread der Seite. Die Oberfläche baut daraus wie bisher ein Objekt je Eintrag. Die übrigen Befehle antworten weiter mit Objekten.

**Entscheidung 9: Das Aufräumen beim Start läuft in zwei Teilen.** Der Papierkorb wird geleert, bevor eine Anfrage die Bibliothek bekommt, denn die Listen des Starts zeigen ihn. Die Aufbewahrungsregeln der Versionen laufen 5 s nach dem Öffnen (`HISTORY_RETENTION_DELAY`), unter der Lesesperre: Lesende Befehle laufen weiter, ändernde warten wie bei jeder Änderung. Keine Liste des Starts zeigt Versionen. Ist bis dahin eine andere Bibliothek offen, entfällt dieser Teil; endet die App vorher, holt ihn der nächste Start nach. Lokal entfielen von 76 ms Aufräumen 66 ms auf die Versionen. In der ersten Fassung liefen die Versionsregeln direkt nach dem Öffnen neben den Listen. In CI-Lauf 147 teilten sie sich dort die Rechenzeit mit den Listen und dauerten gut doppelt so lange (Linux 226 statt 87 ms, Windows 244–253 statt 119 ms); unter Linux wurden die Listen nicht schneller. Deshalb laufen sie seit der Nachbesserung erst nach dem Start.

**Entscheidung 10: Die Oberfläche fragt die Listen des Starts früher ab.** Sobald Rust die Bibliothek als offen meldet, fragt die Oberfläche Dokumente, Struktur und Medien ab (`askStartListsEarly`). Bisher geschah das erst, nachdem die Werkbank zum ersten Mal gezeichnet war; dazwischen lagen lokal 65 bis 80 ms, unter Windows 46 ms. Die Werkbank übernimmt die Antworten genau einmal und nur für dieselbe Bibliothek (`takeStartLists`). Sind sie älter als 10 s, fragt sie neu. So kann keine veraltete Liste übernommen werden.

## Verworfen

- **Öffnen in einem eigenen Thread ohne Reservierung:** Befehle sähen kurz eine geschlossene Bibliothek, und der Startbildschirm blitzte auf. „Bibliothek anlegen“ könnte mit dem Öffnen um die Bibliothek konkurrieren.
- **Ein eigener Zustand „wird geöffnet“ mit Abfrage durch die Oberfläche:** mehr Zustände und mehr Code in der Oberfläche, ohne Vorteil gegenüber dem Warten.
- **Beim exklusiven Zugriff bleiben:** Die Listen des Starts liefen weiter nacheinander, lokal rund 0,4 s länger.
- **Ein binäres Format statt JSON für die Listen:** noch kleiner, aber eine eigene Kodierung auf beiden Seiten. Die Spalten und Stellen bleiben lesbares JSON und brauchen keine Abhängigkeit.
- **Das ganze Aufräumen nach den Listen:** Die Listen zeigten dann Dokumente im Papierkorb, die kurz danach endgültig gelöscht werden.
