# Befunde der Phase 24

Stand: 25. Dezember 2026. Liste aller belegten Befunde des Qualitätsdurchgangs (Plan: `docs/plan-phase-24.md`). Zu jedem Befund gibt es einen fehlschlagenden Test, einen Lauf der echten App oder eine genaue Ableitung im Code.

**Stufen:** 1 = Datenverlust, Sicherheit, Absturz. 2 = eine Funktion tut nicht, was sie anbietet. 3 = Sonderfall, fehlende Rückmeldung, Barrierefreiheit. 4 = kleiner sichtbarer Mangel.

**Stand:** offen, in Arbeit, behoben, verworfen (mit Begründung im Bericht).

## Dokumente, Speichern, Wiederherstellung

| Nr.    | Stufe | Befund                                                                                                                                                                                              | Stand   |
| ------ | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| DOC-1  | 1     | Nach einem Absturz wird ungespeicherter Text einer externen Datei nicht angeboten; die nächste Eingabe überschreibt ihn                                                                             | behoben |
| DOC-2  | 1     | Ein Entwurf wird gelöscht, wenn sein Dokument gerade nicht lesbar ist                                                                                                                               | behoben |
| DOC-3  | 2     | In der Historie eines importierten oder kopierten Dokuments fehlt der ursprüngliche Stand                                                                                                           | behoben |
| DOC-4  | 1     | Text, der beim Schließen eines Tabs, beim Beenden oder beim Umwandeln getippt wird, geht verloren                                                                                                   | behoben |
| DOC-5  | 1     | „Später“ bewahrt den Text eines Absturzes nicht: Ein weiteres Wort im Dokument löscht ihn                                                                                                           | behoben |
| DOC-6  | 3     | Entwürfe bleiben nach einem normalen Ende liegen und werden beim nächsten Start als „Absturz“ angeboten                                                                                             | behoben |
| DOC-7  | 2     | Ein Entwurf, der vor dem Umwandeln entstand, schreibt rohen Dateiinhalt ins Dokument oder lässt sich nicht wiederherstellen                                                                         | behoben |
| DOC-8  | 1     | „Speichern unter“ ersetzt eine Datei ohne Rückfrage, wenn die Endung erst danach ergänzt wird                                                                                                       | behoben |
| DOC-9  | 2     | „Speichern unter“ über eine in einem anderen Tab offene Datei macht diesen Tab unspeicherbar                                                                                                        | behoben |
| DOC-10 | 3     | Eine Datei der Bibliothek, die über „Datei öffnen“ geöffnet wird, ist eine zweite, unabhängige Kopie des Dokuments                                                                                  | behoben |
| DOC-11 | 3     | Externe Dateien mit langen Namen lassen sich bearbeiten, aber nie speichern                                                                                                                         | behoben |
| DOC-12 | 2     | „Rückgängig“ und „Wiederholen“ der Struktur legen ein offenes Dokument in den Papierkorb; sein Tab lässt sich weder speichern noch schließen                                                        | behoben |
| DOC-13 | 3     | Nach dem Zurückstellen der Uhr entstehen keine Versionen mehr oder immer dieselben                                                                                                                  | behoben |
| DOC-14 | 2     | Solange die Verlustwarnung offen ist, meldet „Version speichern“ fälschlich Erfolg; Schließen, Löschen und Kopieren tun ohne Hinweis nichts                                                         | behoben |
| DOC-15 | 3     | Der Versionsvergleich zeigt Änderungen in langen Texten nicht                                                                                                                                       | behoben |
| DOC-16 | 3     | Beim Beenden heißt es, eine Datei sei nicht gespeichert, obwohl sie gerade gespeichert oder verworfen wurde                                                                                         | behoben |
| DOC-17 | 3     | Mit mehr als 100 Tabs wird die Sitzung gar nicht gespeichert                                                                                                                                        | behoben |
| DOC-18 | 2     | Ein Dokument mit fehlender oder beschädigter Datei lässt sich nicht aus seiner eigenen Historie wiederherstellen                                                                                    | behoben |
| DOC-19 | 3     | Das Wiederherstellen eines Entwurfs ersetzt einen neueren Text einer externen Datei ohne Hinweis                                                                                                    | behoben |
| DOC-20 | 3     | Entwürfe externer Dateien hängen an der Bibliothek und schützen nach einem Wechsel nichts mehr                                                                                                      | behoben |
| DOC-22 | 2     | Tippen in langen externen Dateien ist spürbar langsamer als in Dokumenten der Bibliothek                                                                                                            | behoben |
| DOC-23 | 3     | Beim Schließen einer externen Datei bleibt ihr Entwurf manchmal liegen (etwa einmal von 100)                                                                                                        | behoben |
| DOC-24 | 1     | Speichern zwei Stellen denselben Tab gleichzeitig, wartet jede endlos auf die andere, und das Fenster steht still (Folge einer Korrektur dieser Phase, im Gesamttest gefunden)                      | behoben |
| DOC-25 | 2     | Beim Beenden schließt die App ohne Frage, wenn in einer externen Datei getippt wird, während eine andere gespeichert wird; in einem Dokument der Bibliothek heißt es dann, es sei nicht speicherbar | behoben |
| DOC-26 | 3     | Zweimal „Beenden“ fragt zweimal, und verworfener Text wird beim nächsten Start angeboten                                                                                                            | behoben |
| DOC-27 | 3     | Zweimal „Neu laden“ nimmt Eingaben an, die gleich darauf verschwinden                                                                                                                               | behoben |
| DOC-28 | 3     | Lässt sich ein wiederhergestellter Text nicht zurücklesen, überschreibt ihn der nächste Tastendruck mit dem alten                                                                                   | behoben |
| DOC-29 | 2     | Text, den ein anderes Programm in eine Bibliotheksdatei geschrieben hat, geht beim nächsten Speichern verloren                                                                                      | behoben |
| DOC-30 | 2     | Zwei Tabs derselben Datei teilen sich einen Entwurf; Speichern im einen löscht den des anderen                                                                                                      | behoben |

## Bibliothek und Backup

| Nr.    | Stufe | Befund                                                                                                                                     | Stand   |
| ------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| LIB-1  | 2     | Eine einzige fehlende Datei verhindert jedes Backup; nach einem Update öffnet sich die Bibliothek nicht mehr                               | behoben |
| LIB-2  | 1     | Ging die Uhr vor, löscht die Aufbewahrung das eben erstellte Backup                                                                        | behoben |
| LIB-3  | 1     | Die Aufbewahrung löscht Backups, die der Nutzer kopiert oder umbenannt hat                                                                 | behoben |
| LIB-4  | 2     | Ein Backup lässt sich in die offene Bibliothek hinein wiederherstellen                                                                     | behoben |
| LIB-5  | 2     | „Alte Kopie trotzdem öffnen“ gilt nur bis zum nächsten Start                                                                               | behoben |
| LIB-6  | 2     | Eine geleerte Datenbank öffnet sich als neue, leere Bibliothek                                                                             | behoben |
| LIB-7  | 1     | Wer beim Wiederherstellen eines Backups weiterschreibt, überschreibt das wiederhergestellte Dokument                                       | behoben |
| LIB-8  | 3     | „Backup erstellen“ speichert offene Änderungen nicht vorher                                                                                | behoben |
| LIB-9  | 2     | „Abbrechen“ beim Prüfen und Wiederherstellen eines Backups wirkt nicht                                                                     | behoben |
| LIB-10 | 2     | Während der Momentaufnahme eines Backups entstehen keine Entwürfe und es öffnet sich kein Dokument                                         | behoben |
| LIB-11 | 3     | Nach einem halb gescheiterten Speichern meldet die Statusleiste beim Zurücknehmen „Gespeichert“, obwohl die Datei den anderen Text enthält | behoben |
| LIB-12 | 2     | Fehlt der gewählte Backup-Ordner, landet das Backup still auf dem Laufwerk der Bibliothek                                                  | behoben |
| LIB-13 | 3     | Eine kleine, präparierte Backup-Datei kann das Laufwerk füllen                                                                             | behoben |
| LIB-14 | 3     | Eine temporäre Datei, die ein anderes Programm noch benutzt, verhindert das Öffnen der Bibliothek                                          | behoben |
| LIB-15 | 4     | Scheitert die Kopie der Datenbank ins Backup, spricht die Meldung von einer Aktualisierung                                                 | behoben |

## KI-Assistent und Sicherheit

| Nr.    | Stufe | Befund                                                                                                      | Stand   |
| ------ | ----- | ----------------------------------------------------------------------------------------------------------- | ------- |
| SEC-1  | 2     | Eine Antwort, die nur aus Überlegungen besteht, gilt als leere Antwort; jede Folgefrage wird dann abgelehnt | behoben |
| SEC-2  | 2     | Häufige Ablehnungen (etwa ein Konto ohne Guthaben) zeigen nur „HTTP 400“                                    | behoben |
| SEC-3  | 2     | Markierte Zeilen mit einfachem Umbruch gehen zusammengeklebt an die KI                                      | behoben |
| SEC-4  | 3     | Nach „Senden“ und nach jeder Antwort ist der Tastaturfokus weg                                              | behoben |
| SEC-5  | 2     | Die Modellliste von ChatGPT bietet überwiegend Modelle an, die nicht antworten können                       | behoben |
| SEC-6  | 3     | Die Modelllisten von Claude und Gemini enden nach der ersten Seite                                          | behoben |
| SEC-7  | 3     | Eine eingefügte Frage über 20.000 Zeichen wird ohne Hinweis abgeschnitten                                   | behoben |
| SEC-8  | 1     | Einfügen in Klartext oder Markdown-Quelltext entfernt alle Leerzeilen (siehe ED-20)                         | behoben |
| SEC-9  | 2     | „Am Cursor einfügen“ schreibt die ganze Antwort samt Erklärtext in eine Code-Datei                          | behoben |
| SEC-10 | 3     | „Aktives Dokument“ geht bei formatiertem Text ohne seine Gliederung an die KI                               | behoben |
| SEC-11 | 1     | Ein auf das Fenster gezogener Weblink ersetzt die ganze App durch diese Webseite                            | behoben |
| SEC-12 | 2     | Ein kleines, präpariertes Paket füllt den Arbeitsspeicher                                                   | behoben |
| SEC-13 | 3     | Eine präparierte Office-Datei beschäftigt einen Prozessorkern über Stunden                                  | behoben |
| SEC-14 | 3     | LanguageTool läuft weiter, wenn die App beim Starten des Dienstes geschlossen wird oder abstürzt            | behoben |
| SEC-15 | 3     | „Abbrechen“ hält eine Anfrage nicht sicher auf, solange der Schlüssel gelesen wird                          | behoben |
| SEC-16 | 3     | Nach „Neue Unterhaltung“ kann die Vorschau der alten noch aufgehen                                          | behoben |

## Sprachprüfung und Autokorrektur

| Nr.     | Stufe | Befund                                                                                                                   | Stand   |
| ------- | ----- | ------------------------------------------------------------------------------------------------------------------------ | ------- |
| LANG-1  | 1     | Richtige Wörter, die das Wörterbuch nicht kennt, werden ersetzt (Leon → Neon, Coach → Couch)                             | behoben |
| LANG-2  | 1     | Tippfehler werden zu einem falschen Wort „korrigiert“ (Schluß → Schlug)                                                  | behoben |
| LANG-3  | 2     | Abkürzungen vor ihrem Punkt werden großgeschrieben (max. → Max.)                                                         | behoben |
| LANG-4  | 3     | „Kennen Sie sie noch?“ gilt als doppeltes Wort                                                                           | behoben |
| LANG-5  | 3     | Falscher Hinweis auf Großschreibung nach manchen Abkürzungen und nach der Anrede eines Briefs                            | behoben |
| LANG-6  | 1     | Englische Kurzformen werden beim Tippen zerstört (doesn’t → does’t)                                                      | behoben |
| LANG-7  | 1     | Webadressen, E-Mail-Adressen und Dateinamen werden beim Tippen verändert                                                 | behoben |
| LANG-8  | 1     | Ein klein getipptes Substantiv mit Tippfehler wird nie zum Substantiv, aber in jedem sechsten Fall zu einem anderen Wort | behoben |
| LANG-9  | 2     | Code im Fließtext wird verändert, während er getippt wird                                                                | behoben |
| LANG-10 | 3     | Nur die letzte zurückgenommene Korrektur wird gemerkt                                                                    | behoben |
| LANG-11 | 1     | Ein englischer Absatz in einem deutschen Dokument wird nach deutschen Regeln korrigiert                                  | behoben |
| LANG-12 | 3     | Erfundene Zusammensetzungen stehen in den Vorschlägen vor gebräuchlichen Wörtern                                         | behoben |
| LANG-13 | 3     | Bei mehr als 40.000 verschiedenen Zeilen prüft die Sprachprüfung ohne Ende weiter                                        | behoben |
| LANG-14 | 3     | Ein kurzer Titel wird in der Standardsprache geprüft, obwohl der Text darunter eine andere hat                           | behoben |

## Code-Editor und externe Dateien

| Nr.     | Stufe | Befund                                                                                                                                    | Stand   |
| ------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| CODE-1  | 1     | Wie DOC-1                                                                                                                                 | behoben |
| CODE-2  | 1     | Die Frage nach einer Änderung von außen nimmt beim Tippen die Tastatur; die nächste Leertaste drückt „Neu laden“ und verwirft den Text    | behoben |
| CODE-3  | 1     | Wie DOC-8                                                                                                                                 | behoben |
| CODE-4  | 2     | Mit Autosave für externe Dateien lässt sich ein Tab, dessen Datei nicht schreibbar ist, nicht mehr schließen                              | behoben |
| CODE-5  | 2     | Die Suche beginnt nicht am Cursor und überspringt den ersten Treffer                                                                      | behoben |
| CODE-6  | 2     | `^` und `$` gelten in Code nur für Anfang und Ende der ganzen Datei                                                                       | behoben |
| CODE-7  | 2     | „Ersetzen“ ändert dieselbe Stelle immer wieder, wenn der neue Text den alten enthält                                                      | behoben |
| CODE-8  | 2     | Beim Tippen des Ersatztexts springt die Suche zurück; „Ersetzen“ trifft dann eine andere Stelle                                           | behoben |
| CODE-9  | 2     | Wie DOC-9                                                                                                                                 | behoben |
| CODE-10 | 3     | „Abbrechen“ beendet „Alle schließen“ nicht                                                                                                | behoben |
| CODE-11 | 3     | „Verwerfen“ beim Beenden lässt den Entwurf liegen                                                                                         | behoben |
| CODE-12 | 3     | Eine große Datei, die zweimal geöffnet wird, bekommt zwei Tabs mit derselben Kennung                                                      | behoben |
| CODE-13 | 3     | „Speichern unter“ auf eine symbolische Verknüpfung ersetzt die Verknüpfung                                                                | behoben |
| CODE-14 | 3     | Alte Mac-Zeilenenden werden ohne den versprochenen Hinweis geändert                                                                       | behoben |
| CODE-15 | 3     | Wie DOC-11, dazu Dateinamen, die nicht UTF-8 sind                                                                                         | behoben |
| CODE-16 | 3     | Eine kurz verschwundene Datei gilt dauerhaft als „nicht mehr vorhanden“                                                                   | behoben |
| CODE-17 | 3     | Beim Ersetzen mit regulären Ausdrücken stehen `$1`, `\n` und `\t` wörtlich im Text                                                        | behoben |
| CODE-18 | 3     | „Neu laden“ verliert Cursor, Bildlauf, Faltung und Rückgängig-Schritte                                                                    | behoben |
| CODE-19 | 3     | Der Entwurf der alten Datei überlebt „Speichern unter“                                                                                    | behoben |
| CODE-20 | 3     | „Rückgängig“ und „Wiederholen“ im Menü sind bei Code-Dateien gesperrt                                                                     | behoben |
| CODE-21 | 4     | Die Prüfung auf Änderungen öffnet externe Dateien alle zwei Sekunden zum Schreiben                                                        | behoben |
| CODE-22 | 4     | Nach „Speichern unter“ nennt der Code-Editor Screenreadern den alten Namen; bei schreibgeschützter Bibliothek bleibt er beschreibbar      | behoben |
| CODE-23 | 4     | „Statistik“ tut in einem Code-Tab nichts und öffnet sich später von selbst                                                                | behoben |
| CODE-24 | 1     | Ersetzt ein anderes Programm eine offene Datei durch eine gleich große mit gleicher Zeitangabe, überschreibt sie das Speichern ohne Frage | behoben |

## Schreibfläche

| Nr.   | Stufe | Befund                                                                                                                       | Stand   |
| ----- | ----- | ---------------------------------------------------------------------------------------------------------------------------- | ------- |
| ED-1  | 2     | „Ersetzen“ ändert einen anderen Treffer als den gewählten; der erste Treffer wird übersprungen                               | behoben |
| ED-2  | 3     | Nach „Neu laden“ sucht die offene Suchleiste im alten Text                                                                   | behoben |
| ED-3  | 3     | Ein schreibgeschütztes Dokument lässt sich über Befehle verändern, danach lässt sich sein Tab nicht schließen                | behoben |
| ED-4  | 3     | Gruppen eines regulären Ausdrucks lassen sich beim Ersetzen nicht verwenden                                                  | behoben |
| ED-5  | 2     | Ein kopiertes Bild bekommt seine interne Adresse als Titel und verliert seinen Link                                          | behoben |
| ED-6  | 2     | „Als reinen Text einfügen“ fügt keinen reinen Text ein                                                                       | behoben |
| ED-7  | 2     | Listen aus Word kommen als Absätze mit Zeichen an                                                                            | behoben |
| ED-8  | 2     | Word-Text mit einer Leerzeile verhindert das Speichern eines Markdown-Dokuments                                              | behoben |
| ED-9  | 2     | Zellen aus Excel werden als Bild statt als Tabelle eingefügt                                                                 | behoben |
| ED-10 | 2     | Fett oder kursiv über einen Zeilenumbruch oder ein Bild hinweg verhindert das Speichern eines Markdown-Dokuments             | behoben |
| ED-11 | 2     | Tabellen lassen sich einfügen, aber nicht ändern: keine Zeile oder Spalte hinzufügen oder löschen                            | behoben |
| ED-12 | 3     | Aus „5 \* 3 \* 2 = 30“ wird „5 3 2 = 30“                                                                                     | behoben |
| ED-13 | 3     | `- [ ] Milch` ergibt keinen Aufgabenpunkt                                                                                    | behoben |
| ED-14 | 4     | Ein getippter Markdown-Link bleibt Text                                                                                      | behoben |
| ED-15 | 3     | „www.…“ im Link-Dialog ergibt einen toten Link; nach dem Ändern eines Links löscht der nächste Buchstabe den verlinkten Text | behoben |
| ED-16 | 3     | Eine Adresse vor Komma oder Punkt wird nie zum Link                                                                          | behoben |
| ED-17 | 2     | Ein Blick in die Quelltextansicht umgeht die Verlustwarnung                                                                  | behoben |
| ED-18 | 3     | Mehrere markierte Tabellenzellen zählen als eine                                                                             | behoben |
| ED-19 | 3     | Tab schreibt in Klartext, Quelltext und Codeblock nichts und verlässt den Text                                               | behoben |
| ED-20 | 1     | Einfügen in Klartext oder Markdown-Quelltext entfernt alle Leerzeilen, auch beim Verschieben im selben Dokument              | behoben |
| ED-21 | 2     | Das Kästchen einer Aufgabe steht in einer eigenen Zeile über dem Text                                                        | behoben |
| ED-22 | 2     | Erledigte Aufgaben sehen im Druck unter Windows wie offene aus                                                               | behoben |
| ED-23 | 3     | Unter einem Absatz, der mit einem Bild endet, steht eine zusätzliche Leerzeile                                               | behoben |
| ED-24 | 3     | Neben einem Bild links verschwinden Aufzählungszeichen und Zitatbalken hinter dem Bild                                       | behoben |
| ED-25 | 3     | Tab bei tausenden markierten Zeilen friert das Fenster für Sekunden ein                                                      | behoben |

## Markdown, Formate, Export

| Nr.   | Stufe | Befund                                                                                                                                                             | Stand   |
| ----- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| MD-1  | 1     | Verweis-Links in Aufgabenlisten verlieren beim Speichern ihre Adresse                                                                                              | behoben |
| MD-2  | 1     | Überzählige Zellen einer Tabelle verschwinden ohne Hinweis                                                                                                         | behoben |
| MD-3  | 1     | Eine Tabelle mit unpassender Trennzeile zerfällt in einzelne Buchstaben                                                                                            | behoben |
| MD-4  | 2     | Kommentare und ungenutzte Link-Definitionen werden gelöscht                                                                                                        | behoben |
| MD-5  | 3     | Eine Aufgabenliste mit Leerzeilen zerfällt in viele Listen                                                                                                         | behoben |
| MD-6  | 2     | Überschneiden sich Fett und Kursiv, hält das automatische Speichern an                                                                                             | behoben |
| MD-7  | 3     | Die zweite Zeile einer Fußnote wird abgetrennt                                                                                                                     | behoben |
| MD-8  | 2     | Fett und Kursiv nach Code mit `\` am Ende bleiben Sternchen                                                                                                        | behoben |
| MD-9  | 3     | Eingerückte Codeblöcke, leere Zitate und Ähnliches sperren die ganze Datei in die Quelltextansicht                                                                 | behoben |
| MD-10 | 2     | Bibliothek exportieren: „index“, „Archiv“ und „Medien“ werden überschrieben oder vermischt; zu lange Namen brechen ab                                              | behoben |
| MD-11 | 2     | Bibliothek exportieren: Eine nicht lesbare Datei bricht den ganzen Export ab                                                                                       | behoben |
| MD-12 | 3     | Links auf nicht exportierte Dokumente beschädigen Bilder und Klammern                                                                                              | behoben |
| MD-13 | 1     | Eine nicht lesbare `.pwrite`-Datei öffnet leer; Speichern ersetzt ihren Text                                                                                       | behoben |
| MD-14 | 2     | `.pwrite` nach TXT verliert PDF-Verweise, Bildbeschreibungen und Fußnoten                                                                                          | behoben |
| MD-15 | 3     | Der Export der Bibliothek nennt Verluste nicht, zeigt keinen Fortschritt und lässt sich nicht abbrechen                                                            | behoben |
| MD-16 | 2     | Der Markdown-Export fragt vor einem Verlust nicht nach                                                                                                             | behoben |
| MD-17 | 3     | Pakete tragen die falsche Sprache und keine Tags                                                                                                                   | behoben |
| MD-18 | 3     | Aus der Quelltextansicht wird der Quelltext gedruckt                                                                                                               | behoben |
| MD-19 | 2     | Ein Paket enthält die Tags des Dokuments, beim Importieren gingen sie verloren. Jetzt übernimmt der Import sie wie bei einer einzelnen `.pwrite`-Datei (ADR 0017). | behoben |

## Medien

| Nr.    | Stufe | Befund                                                                                                                                                 | Stand   |
| ------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| MED-1  | 2     | Beschreibung und Titel gehen verloren, wenn der Tab per Tastatur geschlossen wird                                                                      | behoben |
| MED-2  | 2     | Ein PDF-Verweis oder Suchtreffer auf dieselbe Seite springt beim zweiten Klick nicht mehr                                                              | behoben |
| MED-3  | 2     | Eine große Datei, ins Fenster gezogen, wird erst ganz in den Speicher gelesen und dann abgelehnt; eine nicht lesbare bricht den Import ohne Meldung ab | behoben |
| MED-4  | 3     | Ein PDF im Hintergrund wird mit 25 % neu gezeichnet und verliert seine Stelle                                                                          | behoben |
| MED-5  | 3     | Sehr große PDF-Seiten bleiben in hoher Vergrößerung leer                                                                                               | behoben |
| MED-6  | 3     | Bild ab überspringt den unteren Teil einer vergrößerten Seite                                                                                          | behoben |
| MED-7  | 4     | Text und Links der alten Seite liegen kurz über der neuen; eine Seite hinter dem Ende zeigt nichts                                                     | behoben |
| MED-8  | 3     | Wird von zwei gleichen Dateien eines Imports die erste ausgelassen, verschwindet auch die zweite                                                       | behoben |
| MED-9  | 4     | Hochkant aufgenommene Fotos stehen mit vertauschter Breite und Höhe in den Angaben (neu importierte Fotos)                                             | behoben |
| MED-10 | 3     | Ein Medium, das unter Windows noch in einem Programm offen ist, lässt sich nicht noch einmal öffnen                                                    | behoben |
| MED-11 | 3     | Esc während der Übernahme eines Imports schließt den Dialog, importiert aber weiter                                                                    | behoben |
| MED-12 | 3     | Das Suchfeld der Galerie zeigt den Tastaturfokus nicht; die Filter gehen nicht mit Pfeiltasten                                                         | behoben |
| MED-13 | 3     | Galerie, Auswahldialoge und Mesh finden „Müller“ nicht mit „muller“; die Galerie sucht nur im Titel                                                    | behoben |

## Mesh

| Nr.    | Stufe | Befund                                                                                                                                 | Stand   |
| ------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| MESH-1 | 2     | Nach dem Wechsel der Bibliothek gelten Rückgängig-Schritte, Auswahl und Vorschläge der alten weiter                                    | behoben |
| MESH-2 | 3     | Nach einem Tabwechsel ist der gezeigte Ausschnitt um ein halbes Fenster verschoben                                                     | behoben |
| MESH-3 | 3     | Wird das Netz während des Ziehens neu gelesen, springt der Zug auf einen anderen Knoten                                                | behoben |
| MESH-4 | 3     | Ein Zug während des Anordnens verwirft die Plätze der übrigen Knoten beim nächsten Öffnen                                              | behoben |
| MESH-5 | 3     | Gerade gespeicherte Plätze können beim Neuladen kurz auf die alten zurückspringen                                                      | behoben |
| MESH-6 | 4     | Ein gescheitertes Rückgängig bleibt ohne Meldung; „nichts gefunden“ steht als Eintrag in der Trefferliste; Werte mit Punkt statt Komma | behoben |
| MESH-7 | 2     | Vorschläge: Zwei Texte zum selben Thema werden nicht verglichen, weil die zuerst gelesenen statt der wichtigsten Wörter zählen         | behoben |

## Struktur, Explorer, Suche

| Nr.   | Stufe | Befund                                                                                                                     | Stand   |
| ----- | ----- | -------------------------------------------------------------------------------------------------------------------------- | ------- |
| ST-1  | 2     | „Steuerpruefung“ findet „Steuerprüfung“ nicht, „Wasserstrasse“ nicht „Wasserstraße“                                        | behoben |
| ST-2  | 2     | Wörter in Anführungszeichen, Klammern oder vor einem Komma finden nichts                                                   | behoben |
| ST-3  | 2     | Wörter mit Zeichen („Sci-Fi“, „scan_001-neu.svg“) werden in Tags und Dateinamen nie gefunden                               | behoben |
| ST-4  | 3     | Weiche Trennzeichen zerteilen Wörter im Text und in der Suche                                                              | behoben |
| ST-5  | 3     | Der Treffer für „C++“ springt zum ersten „c“                                                                               | behoben |
| ST-6  | 2     | Öffnen eines Mediums, der Galerie oder des Mesh verliert die Stelle im Explorer                                            | behoben |
| ST-7  | 3     | Nach Löschen oder Verschieben beginnen die Pfeiltasten wieder oben                                                         | behoben |
| ST-8  | 2     | Nach einem gescheiterten Umbenennen reagiert der Explorer auf keine Taste mehr                                             | behoben |
| ST-9  | 3     | Ein gelöschtes Tag oder Subnetz bleibt im Filter, und nichts passt mehr                                                    | behoben |
| ST-10 | 3     | Explorer: keine Sprungsuche durch Tippen; Art eines Eintrags nur als Symbol; lange Titel ohne Tooltip                      | behoben |
| ST-11 | 3     | „Neues Dokument hier“ legt gleichnamige Dokumente an und lässt die Tastatur im Baum                                        | behoben |
| ST-12 | 2     | Tags werden schon beim Blättern in der Liste zusammengeführt                                                               | behoben |
| ST-13 | 3     | Subnetz-Auswahl: Auswahl verlässt die Ansicht, gekürzte Liste ohne Hinweis                                                 | behoben |
| ST-14 | 4     | Tags sind nach Zeichencode sortiert (Übung nach Zitat)                                                                     | behoben |
| ST-15 | 3     | Schnelles `Enter` öffnet einen Treffer der vorigen Suche                                                                   | behoben |
| ST-16 | 3     | „50 Treffer“, obwohl es mehr gibt                                                                                          | behoben |
| ST-17 | 3     | Lässt sich die Struktur nicht lesen, erscheint ohne Meldung alles als „Nicht zugeordnet“                                   | behoben |
| ST-18 | 3     | Gelöschte, archivierte oder umbenannte Elemente bleiben in der Trefferliste                                                | behoben |
| ST-19 | 3     | Treffer in Titel oder Tag öffnen eine leere Suchleiste                                                                     | behoben |
| ST-20 | 2     | Rückgängig nimmt Kopien und importierten Elementen Subnetze und Tags für immer                                             | behoben |
| ST-21 | 2     | Am Zeilenende getrennte Wörter in PDFs („Kran-/kenhaus“) werden nicht gefunden; Words geschützter Bindestrich verschwindet | behoben |
| ST-22 | 3     | Subnetz- und Tag-Auswahl sowie der Filter des Explorers finden „Café“ nicht mit „cafe“; die Galerie hat kein Kontextmenü   | behoben |
| ST-23 | 1     | Nach Suchen und Speichern meldet die App fälschlich, die Datenbank sei beschädigt, und rät, ein Backup wiederherzustellen  | behoben |

## App-Hülle, Einstellungen, Bedienung

| Nr.      | Stufe | Befund                                                                                                                       | Stand   |
| -------- | ----- | ---------------------------------------------------------------------------------------------------------------------------- | ------- |
| SHELL-1  | 2     | Tastenkürzel und Menüleiste wirken hinter einem offenen Dialog (`Strg + W` schließt den Tab hinter den Einstellungen)        | behoben |
| SHELL-2  | 3     | Im Fokusmodus beendet `Esc` den Fokusmodus, statt den Dialog zu schließen                                                    | behoben |
| SHELL-3  | 2     | `F2` im Explorer benennt das aktive Dokument um, nicht die gewählte Zeile                                                    | behoben |
| SHELL-4  | 2     | Umbenennen, Filtern und die Pfadzeile tun nichts Sichtbares, solange Suche oder Assistent offen ist                          | behoben |
| SHELL-5  | 3     | Die Tastatur verliert nach dem Schließen von Tabs, dem Öffnen von Mesh oder Galerie und dem Umwandeln ihren Platz            | behoben |
| SHELL-6  | 3     | Der aktive Tab liegt bei vielen Tabs außerhalb des sichtbaren Bereichs                                                       | behoben |
| SHELL-7  | 3     | Zwei schnelle Änderungen an den Einstellungen überschreiben sich                                                             | behoben |
| SHELL-8  | 3     | Kleines Fenster mit starker Vergrößerung: kein Platz zum Schreiben, Menüs nicht scrollbar                                    | behoben |
| SHELL-9  | 3     | Einträge der Menüleiste für Format und Code bleiben nach dem Öffnen grau                                                     | behoben |
| SHELL-10 | 3     | Tastenkürzel ändern: Fokus geht verloren, `Esc` wirkt nicht, Zurücksetzen erzeugt einen Konflikt                             | behoben |
| SHELL-11 | 3     | Fehlermeldungen werden ungelesen durch Hinweise ersetzt, nicht vorgelesen und von Dialogen verdeckt                          | behoben |
| SHELL-12 | 3     | Das Kontextmenü bleibt offen, wenn es den Fokus verliert                                                                     | behoben |
| SHELL-13 | 2     | Dialoge setzen die Schreibmarke nicht in ihr Eingabefeld (Link, Version speichern)                                           | behoben |
| SHELL-14 | 3     | Lange Dialoge scrollen als Ganzes; Reiter der Einstellungen sind abgeschnitten                                               | behoben |
| SHELL-15 | 3     | `Tab` in Auswahlgruppen, Fokus der nächsten Rückfrage, `Esc` während einer Zeicheneingabe                                    | behoben |
| SHELL-16 | 4     | Auslassungspunkte sind uneinheitlich geschrieben                                                                             | behoben |
| SHELL-17 | 4     | Spalten der Tabelle in den Spracheinstellungen berühren sich                                                                 | behoben |
| SHELL-18 | 3     | Mit erzwungenen Farben (hoher Kontrast) sind Auswahl und Häkchen unsichtbar                                                  | behoben |
| SHELL-19 | 4     | Die Vorschau beim Einlesen von Einstellungen zeigt interne Namen                                                             | behoben |
| SHELL-20 | 4     | Der erste Start erklärt die Autokorrektur nur im Tooltip                                                                     | behoben |
| SHELL-21 | 4     | Zeitpunkt des letzten Backups steht im Format des Systems statt der Oberfläche; die Pfadzeile bricht in schmalen Fenstern um | behoben |

## Aussehen

| Nr.    | Stufe | Befund                                                                                                                  | Stand   |
| ------ | ----- | ----------------------------------------------------------------------------------------------------------------------- | ------- |
| VIS-1  | 3     | Mengenangaben mit 1 stehen in der Mehrzahl („1 Seiten“)                                                                 | behoben |
| VIS-2  | 3     | PDFs ohne Vorschau zeigen im Auswahldialog ein defektes Bild                                                            | behoben |
| VIS-3  | 4     | Linien streichen die Beschriftungen im Mesh durch                                                                       | behoben |
| VIS-4  | 4     | Lange Zeilen im Versionsvergleich laufen unter der Zeilennummer weiter                                                  | behoben |
| VIS-5  | 4     | „Automatisch anordnen“ rutscht im Mesh allein in eine zweite Zeile                                                      | behoben |
| VIS-6  | 4     | Zwischen „Nicht zugeordnet“ und dem Titel fehlt das Trennzeichen im Pfad                                                | behoben |
| VIS-7  | 4     | „nächste Cluster-Farbe“ im Subnetz-Dialog ist unverständlich                                                            | behoben |
| VIS-8  | 4     | Bei vielen Tabs sind die Titel auf wenige Buchstaben gekürzt                                                            | behoben |
| VIS-9  | 4     | Bei starker Vergrößerung ist „Neues Dokument“ im Explorer abgeschnitten und der Titel in der Pfadzeile verschwindet     | behoben |
| VIS-10 | 3     | Die Meldung zu einem unbekannten Dateityp verschweigt Code-Dateien; „Neue Code-Datei“ sagt nicht, dass die Endung fehlt | behoben |

## Gegenlesen der Änderungen

Andere Prüfer haben die Behebungen am Ende noch einmal unabhängig gelesen. Diese Befunde betreffen die Behebungen selbst, außer REV-7, REV-14 und REV-16, die es schon vorher gab.

| Nr.    | Stufe | Befund                                                                                                                                                                                                                                            | Stand   |
| ------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| REV-1  | 1     | Text eines anderen Programms in einem formatierten Dokument wird ohne Version überschrieben, wenn kurz zuvor gespeichert wurde                                                                                                                    | behoben |
| REV-2  | 1     | Backups, denen eine verlorene Datei fehlt, verdrängen das letzte Backup, das sie noch enthält                                                                                                                                                     | behoben |
| REV-3  | 3     | „Notepad++ C++“ findet nichts, wenn ein Wort im Titel und eines im Tag steht; „Übung++“ findet den Tag nicht                                                                                                                                      | behoben |
| REV-4  | 3     | Titel, Tags und vor dem Update gelesene Dokumente mit weichen Trennzeichen werden nicht gefunden                                                                                                                                                  | behoben |
| REV-5  | 3     | Der Export lässt nicht lesbare Bilder weg, ohne sie zu nennen                                                                                                                                                                                     | behoben |
| REV-6  | 3     | Unter Windows verliert die Kopie eines Mediums den Schreibschutz, wenn sie noch in einem Programm offen ist (Ableitung im Code)                                                                                                                   | behoben |
| REV-7  | 3     | Rückgängig bricht ab und leert seine Liste, wenn eine Kopie einen Tag mit dem Namen eines gelöschten trägt                                                                                                                                        | behoben |
| REV-8  | 3     | Übliche Markdown-Dateien öffnen nur im Quelltext, wenn ein Verweis vor einem Doppelpunkt steht oder eine Nummer zweimal definiert ist                                                                                                             | behoben |
| REV-9  | 3     | Ein Link, dessen Text seine eigene Adresse ist, sperrt die Datei in den Quelltext                                                                                                                                                                 | behoben |
| REV-10 | 3     | Getippte Klammern wie `[Ticket]` werden nach dem Speichern zum Link, wenn die Datei `[Ticket]:` definiert                                                                                                                                         | behoben |
| REV-11 | 3     | Nach dem Öffnen eines Treffers, der nur im Titel steht, geht Getipptes ins Leere                                                                                                                                                                  | behoben |
| REV-12 | 3     | Markdown-Dateien mit Tausenden Kommentaren halten das Fenster an (3.000 Kommentare: 31 s, jetzt 0,05 s)                                                                                                                                           | behoben |
| REV-13 | 3     | „Abbrechen“ bleibt beim Export sichtbar, wenn es nichts mehr bewirkt                                                                                                                                                                              | behoben |
| REV-14 | 3     | Das Feld zum Umbenennen erscheint nach einem Tabwechsel wieder und nimmt dem Text die Schreibmarke                                                                                                                                                | behoben |
| REV-15 | 2     | Mit einem Mesh-Tab im Hintergrund stockt das Tippen in großen Bibliotheken (0,27 s statt 0,02 s je Taste), weil der verborgene Mesh weiter zeichnet; aufgefallen im E2E-Lauf                                                                      | behoben |
| REV-16 | 3     | Eine eben geschlossene Bibliothek gilt als „in einer anderen Instanz geöffnet“, wenn im selben Moment ein Programm startet (CI-Lauf 164, Linux)                                                                                                   | behoben |
| REV-17 | 2     | Unter Windows geht beim verhinderten Wechsel zu einer fremden Seite trotzdem eine Anfrage an deren Adresse hinaus (CI-Lauf 165); die Seite selbst wurde nie gezeigt                                                                               | behoben |
| REV-18 | 4     | Auf Bildschirmen mit 768 Pixeln Höhe liegt die Fußzeile der Startseite unter dem Rand, weil der neue Hinweis zur Autokorrektur Platz braucht (CI-Lauf 165)                                                                                        | behoben |
| REV-19 | 2     | Unter Linux dauert das Öffnen eines Dokuments mit 50.000 Wörtern 3 bis 4 s statt 0,3 s: WebKit sucht die neue Regel für Fußnoten bei jedem Absatz im ganzen restlichen Text (CI-Lauf 165). Der Test ließ bis 5 s zu; seine Grenze ist jetzt 1,5 s | behoben |
| REV-20 | 3     | Der Fokusrahmen um Galerie, Mesh und Medien liegt außerhalb seines Bereichs: Er ragt in Tableiste und Explorer, ist am Fensterrand abgeschnitten und kostet beim Scrollen der Galerie unter Linux 3 bis 4 ms je Bild                              | behoben |
| REV-21 | 3     | Das Mesh wird beim Öffnen zweimal gelesen, auch wenn sich nichts geändert hat, und erscheint deshalb in einer großen Bibliothek etwa eine Sekunde später als vor Phase 24                                                                         | behoben |

## Lieferung

| Nr.   | Stufe | Befund                                                                                                                                                                                                                                                                                                       | Stand   |
| ----- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| LIE-1 | 1     | War der Datenträger einmal kurz voll, meldet die App alles Weitere als gespeichert, nach dem Neustart fehlt es: SQLite nimmt die Schreibaktion selbst zurück, SQLx 0.9.0 merkt das nicht und schließt danach keine Transaktion mehr ab. Behoben mit SQLx 0.9.1; belegt auf einem wirklich vollen Datenträger | behoben |

Der Prüflauf zur Lieferung wurde am 24. Dezember vom Nutzungslimit abgebrochen, sein Zwischenergebnis erst am 25. Dezember beim Aufräumen ausgewertet. Er hatte Abhängigkeiten, Sicherheitsmeldungen, CI und Installer-Test gelesen; außer LIE-1 stand nichts Offenes darin.

## Noch nicht geprüft

Leistung nur mit den vorhandenen Messungen, nicht in einem eigenen Durchgang. Der Rest der Lieferung (Testlücken, Installer von Hand) ebenso.
