# Bericht Phase 22 – Start unter Windows

Stand: 22. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Nach der Freigabe von Phase 21 hat der Auftraggeber „Windows-Start“ gewählt. Der Kaltstart mit der Referenzbibliothek dauerte unter Windows in CI-Lauf 145 3,17 s, Ziel sind höchstens 2 s (F-68). Plan in `docs/plan-phase-22.md`, Entscheidungen in ADR 0042.
- **Nachbesserung vor der Freigabe:** Nach dem ersten Bericht (CI-Lauf 147) hat der Auftraggeber „Erst nachbessern“ gewählt: Die Versionsregeln laufen jetzt erst 5 s nach dem Öffnen statt neben den Listen des Starts. In den CI-Läufen 148 und 149 dauerten sie dort unter Windows 56–98 statt 244–253 ms, unter Linux 31–72 statt 226 ms.
- **Während der Phase gemeldet:** F-71 (Wischen bewegt die ganze Seite) und F-72 (Autokorrektur bei kurzen Wörtern wie `baum`). Beide behoben, F-72 mit ADR 0043.
- **Arbeitsweise:** ohne parallele Agenten.
- **Keine neue Abhängigkeit, keine Migration.**

## Ergebnis in Kürze

- Unter Windows startet die App in CI mit der Referenzbibliothek jetzt in **1,64–1,82 s** (Läufe 148 und 149 mit dem fertigen Code; Lauf 146: 2,39 s, Lauf 145: 3,17 s). Unter Linux in **1,43–1,96 s** (Lauf 146: 1,73 s).
- Damit ist das Ziel von höchstens 2 s in allen CI-Läufen erreicht, unter Linux in Lauf 149 aber nur knapp. Die Läufe 148 und 149 haben denselben App-Code; der CI-Rechner von Lauf 149 war überall langsamer (siehe Messung). Maßgeblich bleibt laut Masterprompt das Referenzgerät mit dem fertigen Build; CI zeigt den Trend.
- Die größten Schritte: Die Bibliothek öffnet im Hintergrund, statt den Hauptthread zu blockieren. Die Listen des Starts lesen nebeneinander. Ihre Antworten sind zusammen 3,3 statt 7,4 MB groß.
- Die Autokorrektur korrigiert jetzt `baum` zu `Baum`, `haus` zu `Haus` und `uhr` zu `Uhr` (F-72). Beim Wischen bewegt sich nur noch der Bereich unter dem Finger (F-71).
- Unterwegs gefunden und behoben: drei Fehler der E2E-Tests aus den CI-Läufen 146 und 148 (F-73, F-74, F-75).

## Was wurde implementiert?

| Teil                                   | Inhalt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Öffnen im Hintergrund (ADR 0042, 1–4)  | Die Einrichtung von Tauri öffnet die Bibliothek nicht mehr selbst auf dem Hauptthread. Sie reserviert den Zugriff und öffnet in einer eigenen Aufgabe. Befehle, die die Bibliothek brauchen, warten darauf. Unter Windows konnte die Seite vorher ihre Skripte erst nach dem Öffnen laden, denn WebView2 bedient beides über denselben Thread.                                                                                                                                                                       |
| Lesen nebeneinander (ADR 0042, 3)      | Der Zugriff auf die Bibliothek ist eine Lese-Schreib-Sperre. Die Listen des Starts lesen gleichzeitig, ändernde Befehle bleiben exklusiv.                                                                                                                                                                                                                                                                                                                                                                            |
| Öffnen vor dem Fenster (ADR 0042, 6)   | Das Öffnen beginnt, bevor Rust das Fenster anlegt, und läuft parallel dazu. Eine neue Protokollzeile misst, wann das Fenster steht.                                                                                                                                                                                                                                                                                                                                                                                  |
| Kleinere Antworten (ADR 0042, 7 und 8) | `documents_list` und `media_list` kommen Feld für Feld statt als ein Objekt je Eintrag. `structure_state` nennt Subnetze und Tags je Element über ihre Stelle in den Listen derselben Antwort. Die Oberfläche baut daraus dieselben Objekte wie bisher.                                                                                                                                                                                                                                                              |
| Aufräumen in zwei Teilen (ADR 0042, 9) | Der Papierkorb wird vor den Listen geleert, denn sie zeigen ihn. Die Aufbewahrungsregeln der Versionen laufen 5 s nach dem Öffnen unter der Lesesperre; ändernde Befehle warten so lange wie bei jeder Änderung. Zuerst liefen sie direkt neben den Listen (Nachbesserung, siehe unten).                                                                                                                                                                                                                             |
| Listen früher abfragen (ADR 0042, 10)  | Die Oberfläche fragt die drei Listen ab, sobald Rust die Bibliothek als offen meldet, und nicht erst nach dem ersten Zeichnen der Werkbank. Die Werkbank übernimmt die Antworten einmal, nur für dieselbe Bibliothek und höchstens 10 s lang.                                                                                                                                                                                                                                                                        |
| Ladeanzeige (ADR 0042, 4)              | Bis Oberflächenzustand und Stand der Bibliothek da sind, steht „Project Write wird gestartet“. Sonst blitzte kurz der Startbildschirm auf.                                                                                                                                                                                                                                                                                                                                                                           |
| Zeitmarken (ADR 0042, 5)               | Neue Zeile „Start in detail“ im E2E-Test: Einrichtung, Fenster und Öffnen aus dem Protokoll der App, Laden von `index.html` und Skripten, Start des Skripts, Beginn und Ende der fünf Befehle des Starts.                                                                                                                                                                                                                                                                                                            |
| Autokorrektur (F-72, ADR 0043)         | Fehlt einem Wort nur der große Anfangsbuchstabe und ist die großgeschriebene Form richtig, gilt der Fall als eindeutig. Mindestlänge dafür 3 Zeichen, sonst weiter 4. `ei` bleibt unverändert, ebenso Wörter, die kleingeschrieben richtig sind (`laufen`, `weg`).                                                                                                                                                                                                                                                   |
| Wischen (F-71)                         | Die Seite selbst scrollt nicht mehr (`overflow: hidden` an `html` und `body`), und kein Bereich gibt das Wischen an den nächsten weiter (`overscroll-behavior: none`). Der Startbildschirm scrollt für sich.                                                                                                                                                                                                                                                                                                         |
| Testfehler (F-73 bis F-75)             | F-73: Die Such-Spec konnte die Treffer einer früheren Suche lesen; die Marke „Treffer angezeigt“ nennt jetzt ihren Suchtext. F-74: Die Speichermessung unter Windows zählte über wiederverwendete Prozess-IDs fremde Prozesse mit (141 Prozesse, 2 131 MB); als Kind zählt nur ein Prozess, der nach seinem Elternprozess startete. F-75: Der Test „Link öffnen“ las die Tabs, sobald das Linkziel aktiv war; es ersetzt den aktuellen Tab aber erst, wenn es gelesen ist. Der Test wartet jetzt auf den Endzustand. |

## Messung

Etappen des Kaltstarts mit der Referenzbibliothek in CI, Zeitpunkte ab Prozessstart:

| Lauf, System | Kaltstart   | Fenster steht | Bibliothek offen | Listen des Starts | Baum        |
| ------------ | ----------- | ------------- | ---------------- | ----------------- | ----------- |
| 145, Windows | 3,17 s      | –             | –                | –                 | 2,84–3,11 s |
| 146, Windows | 2,39 s      | vor 462 ms¹   | 1 284 ms         | 1 347–2 240 ms    | 2,34 s      |
| 147, Windows | 1,69–1,70 s | 552–567 ms    | 952–1 009 ms     | 959–1 558 ms      | 1,64–1,65 s |
| 148, Windows | 1,64–1,65 s | 505–535 ms    | 909–917 ms       | 915–1 514 ms      | 1,59–1,60 s |
| 149, Windows | 1,77–1,82 s | 537–557 ms    | 980–983 ms       | 985–1 665 ms      | 1,73–1,77 s |
| 146, Linux   | 1,73 s      | vor 132 ms¹   | 707 ms           | 776–1 535 ms      | 1,60 s      |
| 147, Linux   | 1,78 s      | 159 ms        | 675 ms           | 682–1 539 ms      | 1,64 s      |
| 148, Linux   | 1,43 s      | 156 ms        | 561 ms           | 568–1 223 ms      | 1,32 s      |
| 149, Linux   | 1,96 s      | 180 ms        | 794 ms           | 801–1 712 ms      | 1,84 s      |

¹ In Lauf 146 kam die erste Protokollzeile erst nach dem Fenster, und erst danach begann das Öffnen der Bibliothek.

- **Fenster:** WebView2 braucht unter Windows rund 0,53 s, bis das Fenster steht, WebKitGTK unter Linux rund 0,1 s. Das Öffnen beginnt jetzt schon nach 25 ms. Parallel zum Start von WebView2 dauert es etwas länger (0,89–0,95 statt 0,65 s), ist aber 0,3 s früher fertig.
- **Listen unter Windows:** In Lauf 147 Dokumente 517 statt 790 ms, Struktur 597 statt 892 ms, Medien 391 statt 584 ms; in Lauf 148 503–530, 592–593 und 320–354 ms, in Lauf 149 580–593, 657–676 und 431–437 ms. Sie beginnen im selben Moment, in dem die Bibliothek offen ist.
- **Listen unter Linux:** In Lauf 147 nicht schneller (Dokumente 738 statt 672 ms, Struktur 857 statt 759 ms). Dort liefen die Versionsregeln neben den Listen und dauerten 226 statt 87 ms (Windows 244–253 statt 119 ms), und der CI-Rechner war langsamer (Öffnen in Rust 591 statt 453 ms). Mit der Nachbesserung in Lauf 148: Dokumente 552 ms, Struktur 654 ms, Medien 423 ms. Der Rechner war in Lauf 148 etwa so schnell wie in Lauf 146 (Öffnen in Rust 413 ms); verglichen damit sind die Listen gut 100 ms schneller. Auf dem langsameren Rechner von Lauf 149: 768, 911 und 469 ms.
- **Versionsregeln nach dem Start (Nachbesserung):** in den Läufen 148 und 149 unter Windows 56–98 ms, unter Linux 31–72 ms, jeweils 5 s nach dem Öffnen. Neben den Listen waren es in Lauf 147 244–253 bzw. 226 ms.
- **Schwankung der CI-Rechner:** Lauf 149 hat denselben App-Code wie Lauf 148; geändert war nur der Test aus F-75. Trotzdem war unter Linux alles langsamer: Kaltstart mit der kleinen Bibliothek 0,93 statt 0,61 s, mit wiederhergestellten Tabs 1,73 statt 1,27 s, Öffnen der Referenzbibliothek in Rust 682 statt 413 ms, Suche 142–251 statt 110–197 ms. Unter Windows war der Unterschied kleiner (Öffnen 925 statt 854–861 ms).
- **Speicher im Leerlauf** (Referenzbibliothek): unter Windows 213–222 MB in 7 Prozessen (Läufe 147 bis 149), Ziel 500 MB; in Lauf 146 hatte die Messung fremde Prozesse mitgezählt (F-74). Unter Linux 587–613 MB (PSS, Debug-Build), wie seit Phase 14 über dem Ziel (`docs/leistung-und-barrierefreiheit.md`).
- **Übrige Werte in Lauf 148:** Explorer nach Neuladen 610–675 ms (Windows), 482–516 ms (Linux). Galerie, zweiter Durchgang (95 %): Windows 17–18 ms, Linux 29 ms. Tippen im großen Rich-Text-Dokument (95 %): Windows 21–23 ms, Linux 48 ms. Tippen, während PDFs gelesen werden (95 %): Windows 9–10 ms, Linux 24 ms. Suche bis zu den Treffern: Windows 110–174 ms, Linux 110–197 ms.

Größe der Antworten beim Start, Referenzbibliothek (Debug-Build, Serialisieren in Rust):

| Antwort           | vorher           | nachher          |
| ----------------- | ---------------- | ---------------- |
| `documents_list`  | 2,7 MB, 73–79 ms | 1,5 MB, 41–47 ms |
| `structure_state` | 2,8 MB, 62–66 ms | 0,8 MB, 34–47 ms |
| `media_list`      | 1,9 MB, 49 ms    | 1,0 MB, 22 ms    |

Aufräumen beim Start, lokal: 76–89 ms, davon 9–15 ms für den Papierkorb vor den Listen. Der Rest, die Versionsregeln, läuft seit der Nachbesserung 5 s nach dem Öffnen.

Im Container (Debug, Linux) schwankt der Kaltstart zwischen zwei Läufen desselben Stands um bis zu 0,2 s. Gemessen: 1,48–1,55 s mit dem Stand von Lauf 146, 1,31–1,54 s nachher. Die einzelnen Schritte sind dort nicht sauber zu trennen; maßgeblich sind die CI-Zahlen unter Windows.

## Welche Tests wurden durchgeführt?

- `npm run check`: Typprüfung, ESLint, Prettier, 1 011 Vitest-Tests. Neu unter anderem: Spalten von Dokumenten und Medien hin und zurück, Stellen der Struktur, frühe Listen (einmal, nur dieselbe Bibliothek, höchstens 10 s), die Marke der Suche mit ihrem Suchtext (schlägt ohne die Korrektur fehl), Autokorrektur mit 3 Zeichen.
- Rust: rustfmt, Clippy mit und ohne `--features e2e`, 708 Tests. Neu unter anderem:
  - `requests_wait_for_the_library_that_opens_in_the_background`: Anfragen warten auf das Öffnen; ein abgelaufener Papierkorb-Eintrag ist schon weg, wenn die erste Anfrage die Bibliothek bekommt. Alte Versionen sind dann noch da und verschwinden wenige Sekunden später. Laufen die Versionsregeln wieder vor der Freigabe, schlägt der Test fehl (geprüft).
  - `reads_of_the_library_run_side_by_side_and_changes_wait_for_them`.
  - `placements_name_subnets_and_tags_by_position_in_their_order`, `media_columns_keep_each_medium_at_the_same_index`.
  - `a_word_that_only_lacks_its_capital_is_corrected` und ein Korpustest: 691 kleingeschriebene Substantive werden korrigiert, kein Wort falsch.
- Lizenzliste neu erzeugt: unverändert.
- E2E lokal (Linux) mit frisch erzeugter Referenzbibliothek: 24 Specs mit Netzwerkaufzeichnung, keine Verbindung nach außen. Kaltstart mit der Referenzbibliothek 1,35 s. Dazu einzelne Wiederholungen der Referenz-Spec für die Messungen oben.
- Nach der Nachbesserung erneut alle Prüfungen: 1 011 Vitest-Tests, 708 Rust-Tests, 24 E2E-Specs, keine Verbindung nach außen. Der Kaltstart mit der Referenzbibliothek lag in diesem Lauf bei 2,93 s, denn die Prüfung beim Öffnen brauchte 1,89 statt 0,31 s. Die 670 MB große Datenbank war nach dem Rust-Build nicht mehr im Seitencache und wurde von der Platte gelesen. Ein zweiter Lauf der beiden Referenz-Specs: 1,37 s, Versionsregeln nach dem Start 124 ms.
- Nach der Korrektur von F-75 noch einmal alle Prüfungen, mit demselben Ergebnis: 1 011 Vitest-Tests, 708 Rust-Tests, 24 E2E-Specs, keine Verbindung nach außen. Wieder war die Datenbank nach dem Rust-Build nicht im Seitencache (Prüfung beim Öffnen 1,95 s, Kaltstart 2,89 s).
- CI-Lauf 147: alle acht Jobs grün, 24 Specs unter Linux und Windows, beide Netzwerktests sauber.
- CI-Lauf 148 (Nachbesserung): sieben Jobs grün, unter Linux ein Testfehler (F-75). CI-Lauf 149 mit der Korrektur: alle acht Jobs grün, 24 Specs unter Linux und Windows, beide Netzwerktests sauber.

## Was konnte nicht getestet werden und warum?

- macOS: weiterhin zurückgestellt.
- Das Ziel gilt laut Masterprompt auf dem Referenzgerät mit dem fertigen Build. CI misst einen Debug-Build auf geteilten Rechnern und zeigt nur den Trend. Ein Referenzgerät habe ich nicht.
- Den Gewinn der frühen Listen (Entscheidung 10) sehe ich im Container nicht: Die Lücke ist dort 65–80 ms, das Rauschen größer.

## Offene Fehler

- **Fenster unter Windows in einzelnen Starts langsam:** In jedem der Läufe 146 bis 149 brauchte WebView2 bei einem Start 2,3–2,9 s statt 0,5 s für das Fenster (Kaltstart mit der kleinen Bibliothek 2,67–3,30 s). Der Code der App läuft dabei nicht; vermutlich der erste Start von WebView2 auf dem frischen CI-Rechner. In Lauf 146 hatte ich das noch für einen langsamen Prozessstart gehalten; die neue Fenster-Zeile zeigt, wo die Zeit liegt.
- **Tippen im großen Rich-Text-Dokument unter Linux:** 95 % der Tasten lagen in CI bei 37, 76, 48 und 62 ms (Läufe 146 bis 149; Phase 21: 31 ms; Ziel 50 ms, geprüft wird nur die CI-Grenze). Am Editor hat sich seit Lauf 146 nichts geändert (F-72 war dort schon enthalten). Die Listen, deren Antworten sich geändert haben, lädt die Oberfläche beim Tippen nicht neu; nach einem gelesenen PDF frischt nur die Suche auf. Der Wert folgt der Geschwindigkeit des CI-Rechners und schwankt auch im Container stark (44–104 ms). Unter Windows lag er immer bei 21–26 ms. Ob das Ziel unter Linux hält, zeigt erst das Referenzgerät.
- **Kaltstart unter Linux in CI nahe am Ziel:** Mit einem langsamen CI-Rechner (Lauf 149) waren es 1,96 s. Die Listen des Starts brauchen dort im Debug-Build noch 0,5–0,9 s. Ein nächster Schritt wäre, `serde_json` und `sqlx` im Debug-Build von CI wie die übrigen schweren Bibliotheken zu optimieren; das änderte nur die Messung, nicht das Produkt. Ich habe das nicht umgesetzt.
- **Galerie und Tag-Filter lokal:** Im Container lag der zweite Galerie-Durchgang in mehreren Läufen bei 51–56 ms (Grenze 50 ms), der Tag-Filter des Explorers einmal bei 220 ms (Grenze 200 ms). In CI lagen beide deutlich darunter. Ich halte das wie in Phase 21 für die Last im Container.

## Gefundene Widersprüche und Abweichungen

- **F-72 ändert die Regeln der Autokorrektur aus dem Masterprompt** (Bedingungen 3 und 4: eindeutiger Vorschlag, mindestens 4 Zeichen). Ein fehlender großer Anfangsbuchstabe gilt jetzt als eindeutig, und dafür reichen 3 Zeichen. Das ist der Wunsch des Auftraggebers; ADR 0043 hält es fest.
- **Falsche Annahme korrigiert:** Im Commit `7096f8b` steht, das Anlegen des WebView2-Fensters habe unter Windows allein 0,4 s gedauert. Das hatte Lauf 146 nicht gezeigt: Die 462 ms bis zur ersten Protokollzeile enthalten auch den Start des Prozesses und von Tauri. ADR 0042 und der Plan sagen das jetzt richtig, und eine neue Protokollzeile misst das Fenster. Lauf 147 hat die Zeit inzwischen gemessen: 0,53 s. Die Annahme stimmte also ungefähr, belegt war sie beim Commit aber nicht.
- **Lokale Referenzbibliothek:** Die App schreibt die Texte gelesener PDFs in die zwischengespeicherte Referenzbibliothek. Nach rund zehn lokalen Läufen sind alle 1 020 PDFs gelesen, und der PDF-Test schlägt fehl. Vor dem abschließenden Lauf habe ich sie neu erzeugt.

## Entscheidungen (ADR)

- **ADR 0042:** Bibliothek beim Start im Hintergrund öffnen; Lesen nebeneinander; Öffnen vor dem Fenster; kleinere Antworten; Aufräumen in zwei Teilen (Versionsregeln 5 s nach dem Öffnen); Listen früher abfragen.
- **ADR 0043:** Autokorrektur bei fehlendem großem Anfangsbuchstaben.

## CI

| Lauf | Commit    | Ergebnis                                                                                                                                                                             |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 146  | `6b0ecd8` | sechs Jobs grün; beide Testjobs rot: Such-Spec unter Linux (F-73), Speichermessung unter Windows (F-74). Kaltstart Windows 2,39 s, Linux 1,73 s                                      |
| 147  | `8b258c7` | alle acht Jobs grün; Kaltstart Windows 1,69–1,70 s, Linux 1,78 s; Speicher im Leerlauf unter Windows 213–222 MB (F-74 behoben)                                                       |
| 148  | `05117fd` | sieben Jobs grün; Linux-Testjob rot: Der Test „Link öffnen“ las die Tabs zu früh (F-75). Kaltstart Windows 1,64–1,65 s, Linux 1,43 s; Versionsregeln nach dem Start 57–70 bzw. 31 ms |
| 149  | `dd87655` | alle acht Jobs grün (F-75 behoben); Kaltstart Windows 1,77–1,82 s, Linux 1,96 s (langsamerer CI-Rechner bei gleichem App-Code wie Lauf 148)                                          |

## Nächster Schritt

Phase 22 ist fertig. Ich warte auf die Freigabe.

Für Phase 23 hat der Auftraggeber am 22. Dezember 2026 entschieden. Beide Wünsche weichen von einer Regel des Masterprompts ab; je eine neue ADR hält die Ausnahme fest:

- **KI-Agenten (Claude, ChatGPT, Gemini): Opt-in mit eigenem API-Schlüssel.** Standardmäßig aus. Der Schlüssel liegt im Schlüsselbund des Systems. Jede Anfrage zeigt vorher, was gesendet wird, und braucht eine Bestätigung. Abweichung: Der Masterprompt erlaubt Netzverbindungen nur für Updateprüfung und Zusatzpakete; Cloud-KI sieht er für später vor, immer optional und mit Zustimmung je Aktion.
- **Code schreiben wie in VS Code: CodeMirror 6** (MIT-Lizenz) für Code-Dateien. Abweichung: Eine zweite Editor-Bibliothek ist laut Masterprompt nur erlaubt, wenn der Leistungstest sonst scheitert. Code ausführen bleibt ausgeschlossen.

Keiner der beiden Wünsche ist umgesetzt; ich beginne damit erst nach der Freigabe von Phase 22.
