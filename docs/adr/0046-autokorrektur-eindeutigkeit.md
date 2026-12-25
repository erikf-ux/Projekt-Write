# ADR 0046 – Autokorrektur: im Zweifel nichts ändern, eigene Wortliste

- Status: angenommen
- Datum: 25. Dezember 2026
- Ändert: ADR 0025, Entscheidung 4, und ADR 0043, Entscheidung 3 (Tippfehler in Substantiven, Ablehnen); Abschnitt 14 des Masterprompts, Bedingung 3 der Eindeutigkeitsregel
- Ergänzt: ADR 0024 um eine eigene Wortliste

## Kontext

Der Auftraggeber wünscht, dass die Autokorrektur mehr Fälle korrigiert, vor allem kurze Substantive, die klein getippt sind, und dabei nichts falsch macht. Die Prüfung der Phase 24 mit eigenen Wortlisten und in der laufenden App zeigte beides als Problem:

- **Richtige Wörter wurden zu anderen Wörtern.** Die Wörterbücher sind von 2016. Was sie nicht kennen, galt als Fehler: `Elena` wurde `Elend`, `gescannt` wurde `gespannt`, `Coach` wurde `Couch`.
- **Tippfehler wurden zu anderen Wörtern.** Die Suche kannte nur die getippte Schreibung. Für `arbiet` fand sie deshalb `abriet`, aber nicht `Arbeit`. Von 1.964 Tippfehlern in klein getippten Substantiven wurde keiner richtig korrigiert, 336 wurden zu einem anderen Wort.
- **Teile von etwas Längerem wurden geändert:** Adressen (`https://` verlor sein `s`), Dateinamen, `doesn't` (wurde `does't`), Abkürzungen vor ihrem Punkt (`max.`) und Code, der noch getippt wird.

## Entscheidungen

1. **Ein richtiges Wort wird nie falsch, ein Tippfehler nie zu einem anderen Wort.** Im Zweifel bleibt das Wort stehen und wird nur markiert. Innerhalb dieser Grenze soll die Autokorrektur so viel wie möglich korrigieren.
2. **Gesucht wird in beiden Schreibungen.** `wohnugn` findet `Wohnung`. `arbiet` hat zwei Treffer (`Arbeit`, `abriet`) und bleibt stehen.
3. **Korrigiert werden nur Ausrutscher der Finger:**
   - zwei benachbarte Buchstaben vertauscht;
   - ein Buchstabe doppelt oder ein doppelter nur einmal getippt (auch `ck` und `tz`);
   - die Nachbartaste statt der richtigen oder zusätzlich, auf deutschen und englischen Tastaturen (`y` und `z` vertauscht);
   - ein Umlaut ohne Punkte, ausgeschriebene Umlaute und `ß`;
   - in Wörtern ab 7 getippten Buchstaben ein ausgelassener Buchstabe im Wortinneren.

   Am ersten Buchstaben zählen nur die Vertauschung und der fehlende große Anfangsbuchstabe.

4. **Es darf nur ein Wort in Frage kommen.** Dabei zählt jeder Abstand von einem Schritt, auch wenn er kein Ausrutscher ist. Eine Ausnahme: Bei vertauschten und doppelten Buchstaben stört ein zweites Wort nicht, das niemand aus Versehen so tippt (`Fesnter` ist `Fenster`, nicht `Fester`).
5. **Ziel ist nur ein Wort, das im Wörterbuch steht.** Frei gebildete Zusammensetzungen (`Raddresse`) und Eigennamen sind richtig, aber nie das Ziel eines Tippfehlers. Ist das Wort in einer anderen mitgelieferten Sprache richtig (`Shirts`, `theatre`), gilt es nicht als Fehler.
6. **Eine eigene Wortliste ergänzt die Wörterbücher:** `src-tauri/dictionaries/additional/de.txt` und `en.txt`. Sie enthält Namen, Orte, neue Wörter mit ihren Formen, Abkürzungen und Zusammensetzungen aus dem Alltag, zusammen etwa 6.000 deutsche und 1.100 englische Einträge. Sie ist eigene Arbeit ohne fremde Daten und gilt für Prüfung, Vorschläge und Autokorrektur. Die übernommenen Wörterbücher bleiben unverändert.
7. **Alte Schreibung:** `Schluß` wird `Schluss`, wo nur das `ß` alt ist. Zusammengeschriebenes (`inder`, `soviele`) wird nie zu einem anderen Wort.
8. **Der Editor fragt nur nach ganzen Wörtern.** Adressen, Pfade, Dateinamen, Wörter mit Ziffern oder Apostroph am Ende und offener Inline-Code werden nicht gefragt. Nach einem Punkt am Textende wartet er 0,8 Sekunden, denn aus `haus.` kann `haus.de` werden. Er sagt mit, ob ein Punkt folgt: `max.` ist eine Abkürzung.
9. **Die Sprache ist dieselbe wie bei der Prüfung.** Der Editor schickt den Absatz mit, bei einem kurzen Absatz den letzten längeren davor. In einem englischen Absatz bleibt `winter` klein.
10. **`Ctrl + Z` gilt für jede Korrektur,** nicht nur für die letzte. Als abgelehnt gilt sie, wenn das getippte Wort stehen bleibt: sobald der Text weitergeht oder nach einer Sekunde. Wer einen ganzen Abschnitt zurücknimmt, lehnt damit nichts ab.
11. **Weniger falsche Markierungen durch die einfachen Regeln:**
    - `Sie sie` und `Weg weg` sind zwei Wörter. Am Satzanfang gibt es zu `Die die` nur einen Hinweis, nichts zum Löschen.
    - Kein fehlender Großbuchstabe wird gemeldet nach der Anrede eines deutschen Briefs, nach einem Doppelpunkt, in Listen und Tabellen, nach `a)` und nach weiteren Abkürzungen (`mind.`, `einschl.`).
12. **Vorschläge:** Wörter aus dem Wörterbuch stehen vor frei gebildeten Zusammensetzungen.

## Prüfung

Alle Listen sind selbst geschrieben und liegen in `src-tauri/tests/data/language`. `tests/language.rs` prüft sie. „Vorher“ ist die alte Regel ohne die eigene Wortliste, gemessen mit denselben Dateien.

| Probe                                                | vorher                 | nachher               |
| ---------------------------------------------------- | ---------------------- | --------------------- |
| 4.669 richtige Wörter: geändert                      | 166                    | 0                     |
| 252 richtige Sätze: geänderte Wörter                 | 16                     | 0                     |
| 252 richtige Sätze: mit falscher Markierung          | 50                     | 3                     |
| Alltagssubstantive klein getippt: richtig korrigiert | 638 von 641            | 637 von 639           |
| 440 Tippfehler aus dem Alltag                        | 125 richtig, 32 falsch | 252 richtig, 0 falsch |
| 212 Fehler aus Phase 12                              | 106 richtig, 0 falsch  | 143 richtig, 0 falsch |
| 180 englische Fehler                                 | 98 richtig, 2 falsch   | 86 richtig, 0 falsch  |
| Gegenprobe, 210 richtige Wörter: geändert            | 12                     | 0                     |
| Gegenprobe, 99 deutsche Fehler                       | 48 richtig, 2 falsch   | 68 richtig, 0 falsch  |
| Gegenprobe, 30 englische Fehler                      | 18 richtig, 0 falsch   | 19 richtig, 0 falsch  |

- Substantive, die auch klein geschrieben richtig sind (`essen`, `weg`), zählen in der vierten Zeile nicht mit; sie bleiben stehen.
- Im Englischen sind es bei den 180 Fehlern weniger, weil ein anderer Buchstabe nur noch zählt, wenn seine Taste daneben liegt. `seperate` wird jetzt markiert, nicht geändert.
- **Gegenprobe:** Damit die Regel nicht nur zu ihren eigenen Listen passt, entstand sie nach dem Abschluss der Regel aus dem Kopf (`zweitprobe-*.txt`). Sie lief einmal, und die Regel blieb danach unverändert.

## Verworfen

- **Unwahrscheinliche zweite Wörter immer übergehen:** In einer Nachbildung der Regel mit 7.973 erzeugten Fehlern stiegen die richtigen Korrekturen von 2.308 auf 3.081, die falschen aber von 15 auf 133, und 41 weitere richtige Wörter wurden geändert.
- **Eine Häufigkeitsliste entscheiden lassen:** Sie wäre fremdes Datenmaterial, und auch das häufigere Wort ist oft nicht das gemeinte.
- **Den Umlaut am ersten Buchstaben ergänzen** (`uber`): `Uber` ist ein Name. Ausgeschrieben (`ueber`) ist der Fall klar.

## Grenzen

- Ein Substantiv, das klein geschrieben auch ein anderes Wort ist, bleibt klein: `zimmer` (von „zimmern“), `essen`, `stunden`. Es wird auch nicht markiert.
- Die ersten Wörter eines Dokuments sind zu kurz, um ihre Sprache zu erkennen. Sie werden in der Sprache des Dokuments korrigiert.
- Ein seltener Name, den keine Liste kennt, kann einem Wort so ähnlich sein, dass er geändert wird. `Ctrl + Z` stellt ihn wieder her, und er bleibt danach stehen.
