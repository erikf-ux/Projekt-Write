# Plan Phase 22 – Start unter Windows (F-68)

Stand: 22. Dezember 2026. Vom Auftraggeber nach der Freigabe von Phase 21 gewählt („Windows-Start“).

## Ziel

Der Kaltstart mit der Referenzbibliothek dauert unter Windows in CI-Lauf 145 rund 3,17 s. Ziel sind höchstens 2 s.

## Befunde aus CI-Lauf 145

| Etappe (ab Prozessstart)                | Linux    | Windows        |
| --------------------------------------- | -------- | -------------- |
| Seite lädt                              | 520 ms   | 411–452 ms     |
| Öffnen der Bibliothek in der Oberfläche | 803 ms   | 1 567–1 642 ms |
| Baum geladen                            | 1 484 ms | 2 838–3 110 ms |
| Eingabe möglich (Kaltstart)             | 1 702 ms | 3 168–3 173 ms |
| Öffnen in Rust                          | 268 ms   | 567–595 ms     |

- **Zwischen Seite und erstem Befehl** liegen unter Windows 1,15 s, unter Linux 0,28 s. Die Einrichtung von Tauri öffnete die Bibliothek auf dem Hauptthread. WebView2 lädt die Dateien der Oberfläche über denselben Thread, die Seite wartete also auf das Öffnen.
- **Das Laden des Baums** dauert unter Windows 1,2–1,5 s. Es laufen drei Listen nacheinander: Dokumente, Struktur und Medien. Ihre Antworten sind zusammen rund 5,5 MB JSON.

## Pakete

| Paket | Inhalt                                                                                                                                                                                                            |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Plan, Status. Feinere Zeitmarken im E2E-Test: Einrichtung und Öffnen aus dem Protokoll, Laden von `index.html` und Skripten, Start des Skripts und die fünf Befehle des Starts.                                   |
| B     | Die Bibliothek öffnet im Hintergrund, Befehle warten auf sie. Die Listen des Starts lesen nebeneinander statt nacheinander. Die Oberfläche zeigt die Ladeanzeige, bis der Stand der Bibliothek da ist (ADR 0042). |
| C     | Kleinere Antworten beim Laden des Baums, falls CI unter Windows sie nach B noch als größte Etappe zeigt.                                                                                                          |
| D     | Prüfungen, E2E, CI, Doku, Bericht, Stopp.                                                                                                                                                                         |

## Während der Phase gemeldet

- **F-71:** Beim Wischen auf dem Touchpad oder dem Bildschirm bewegt sich die ganze Seite mit Seitenleisten, ebenso bei Dialogen. Die Seite selbst scrollt und federt nicht mehr; jeder Bereich scrollt für sich und gibt das Wischen nicht weiter.
- **F-72:** Die Autokorrektur korrigiert `baum` oder `haus` nicht. Fehlt einem Wort nur der große Anfangsbuchstabe, gilt der Fall jetzt als eindeutig, ab 3 Zeichen (ADR 0043).

## Stand nach CI-Lauf 146

- Kaltstart unter Windows 2,39 s statt 3,17 s, unter Linux 1,73 s.
- Unter Windows kam die erste Protokollzeile erst nach 462 ms (Linux 132 ms); davor lag auch das Anlegen des Fensters, und erst danach begann das Öffnen der Bibliothek. Es beginnt jetzt vor dem Fenster und läuft parallel dazu (ADR 0042, Nachtrag). Eine neue Protokollzeile misst die Zeit des Fensters.
- Nach dem Öffnen brauchten die Listen für den Baum unter Windows bis zu 0,9 s. Paket C setzt das jetzt um: Dokument- und Medienliste Feld für Feld, Struktur mit Stellen statt Kennungen, Versionsregeln neben den Listen (ADR 0042, Entscheidungen 7 bis 9).
- Zwei Testfehler ohne Bezug zum Code dieser Phase: F-73 (Such-Spec las alte Treffer) und F-74 (Speichermessung unter Windows zählte fremde Prozesse). Beide behoben.

## Stand nach CI-Lauf 147

CI-Lauf 147 (Commit `8b258c7`): alle acht Jobs grün. Kaltstart mit der Referenzbibliothek unter Windows 1,69–1,70 s, unter Linux 1,78 s. Ziel ≤ 2 s in CI unter beiden Systemen erreicht. Bericht: `docs/bericht-phase-22.md`.

Die Versionsregeln neben den Listen dauerten gut doppelt so lange wie vorher, und unter Linux wurden die Listen nicht schneller. Der Auftraggeber hat deshalb vor der Freigabe eine Nachbesserung gewählt („Erst nachbessern“): Die Versionsregeln laufen jetzt 5 s nach dem Öffnen (ADR 0042, Entscheidung 9). CI-Lauf 148 prüft das.

## Stand nach CI-Lauf 148

CI-Lauf 148 (Commit `05117fd`): Kaltstart mit der Referenzbibliothek unter Windows 1,64–1,65 s, unter Linux 1,43 s. Die Versionsregeln dauerten 5 s nach dem Öffnen 57–70 ms (Windows) bzw. 31 ms (Linux). Unter Linux sind die Listen des Starts jetzt gut 100 ms schneller als in Lauf 146. Rot war nur der Linux-Testjob: Der Test „Link öffnen“ las die Tabs zu früh (F-75, behoben). CI-Lauf 149 prüft die Korrektur.

## Ergebnis

CI-Lauf 149 (Commit `dd87655`): alle acht Jobs grün. Mit demselben App-Code wie Lauf 148, aber einem langsameren CI-Rechner: Kaltstart unter Windows 1,77–1,82 s, unter Linux 1,96 s. Das Ziel ≤ 2 s in CI ist in allen Läufen der Phase nach den Entscheidungen 6 bis 10 erreicht (Windows 1,64–1,82 s, Linux 1,43–1,96 s), unter Linux bei einem langsamen Rechner nur knapp. Bericht: `docs/bericht-phase-22.md`.

## Abnahme

- Keine neue Abhängigkeit, keine Migration.
- Alle Prüfungen lokal und in CI grün, Bericht `docs/bericht-phase-22.md`, danach Stopp.
- Die Wünsche für Phase 23 (KI-Assistenten, Code schreiben) widersprechen dem Masterprompt. Sie werden mit der Freigabe zur Entscheidung vorgelegt und vorher nicht umgesetzt.
