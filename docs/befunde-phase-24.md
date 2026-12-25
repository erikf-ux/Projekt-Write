# Befunde der Phase 24

Stand: 25. Dezember 2026. Liste aller belegten Befunde des Qualitätsdurchgangs (Plan: `docs/plan-phase-24.md`). Zu jedem Befund gibt es einen fehlschlagenden Test, einen Lauf der echten App oder eine genaue Ableitung im Code.

**Stufen:** 1 = Datenverlust, Sicherheit, Absturz. 2 = eine Funktion tut nicht, was sie anbietet. 3 = Sonderfall, fehlende Rückmeldung, Barrierefreiheit. 4 = kleiner sichtbarer Mangel.

**Stand:** offen, in Arbeit, behoben, verworfen (mit Begründung im Bericht).

## Dokumente, Speichern, Wiederherstellung

| Nr.    | Stufe | Befund                                                                                                                                       | Stand     |
| ------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| DOC-1  | 1     | Nach einem Absturz wird ungespeicherter Text einer externen Datei nicht angeboten; die nächste Eingabe überschreibt ihn                      | in Arbeit |
| DOC-2  | 1     | Ein Entwurf wird gelöscht, wenn sein Dokument gerade nicht lesbar ist                                                                        | in Arbeit |
| DOC-3  | 2     | In der Historie eines importierten oder kopierten Dokuments fehlt der ursprüngliche Stand                                                    | in Arbeit |
| DOC-4  | 1     | Text, der beim Schließen eines Tabs, beim Beenden oder beim Umwandeln getippt wird, geht verloren                                            | in Arbeit |
| DOC-5  | 1     | „Später“ bewahrt den Text eines Absturzes nicht: Ein weiteres Wort im Dokument löscht ihn                                                    | in Arbeit |
| DOC-6  | 3     | Entwürfe bleiben nach einem normalen Ende liegen und werden beim nächsten Start als „Absturz“ angeboten                                      | in Arbeit |
| DOC-7  | 2     | Ein Entwurf, der vor dem Umwandeln entstand, schreibt rohen Dateiinhalt ins Dokument oder lässt sich nicht wiederherstellen                  | in Arbeit |
| DOC-8  | 1     | „Speichern unter“ ersetzt eine Datei ohne Rückfrage, wenn die Endung erst danach ergänzt wird                                                | offen     |
| DOC-9  | 2     | „Speichern unter“ über eine in einem anderen Tab offene Datei macht diesen Tab unspeicherbar                                                 | offen     |
| DOC-10 | 3     | Eine Datei der Bibliothek, die über „Datei öffnen“ geöffnet wird, ist eine zweite, unabhängige Kopie des Dokuments                           | offen     |
| DOC-11 | 3     | Externe Dateien mit langen Namen lassen sich bearbeiten, aber nie speichern                                                                  | offen     |
| DOC-12 | 2     | „Rückgängig“ und „Wiederholen“ der Struktur legen ein offenes Dokument in den Papierkorb; sein Tab lässt sich weder speichern noch schließen | in Arbeit |
| DOC-13 | 3     | Nach dem Zurückstellen der Uhr entstehen keine Versionen mehr oder immer dieselben                                                           | in Arbeit |
| DOC-14 | 2     | Solange die Verlustwarnung offen ist, meldet „Version speichern“ fälschlich Erfolg; Schließen, Löschen und Kopieren tun ohne Hinweis nichts  | in Arbeit |
| DOC-15 | 3     | Der Versionsvergleich zeigt Änderungen in langen Texten nicht                                                                                | in Arbeit |
| DOC-16 | 3     | Beim Beenden heißt es, eine Datei sei nicht gespeichert, obwohl sie gerade gespeichert oder verworfen wurde                                  | in Arbeit |
| DOC-17 | 3     | Mit mehr als 100 Tabs wird die Sitzung gar nicht gespeichert                                                                                 | in Arbeit |
| DOC-18 | 2     | Ein Dokument mit fehlender oder beschädigter Datei lässt sich nicht aus seiner eigenen Historie wiederherstellen                             | in Arbeit |
| DOC-19 | 3     | Das Wiederherstellen eines Entwurfs ersetzt einen neueren Text einer externen Datei ohne Hinweis                                             | in Arbeit |
| DOC-20 | 3     | Entwürfe externer Dateien hängen an der Bibliothek und schützen nach einem Wechsel nichts mehr                                               | in Arbeit |

## Bibliothek und Backup

| Nr.    | Stufe | Befund                                                                                                                                     | Stand     |
| ------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| LIB-1  | 2     | Eine einzige fehlende Datei verhindert jedes Backup; nach einem Update öffnet sich die Bibliothek nicht mehr                               | offen     |
| LIB-2  | 1     | Ging die Uhr vor, löscht die Aufbewahrung das eben erstellte Backup                                                                        | offen     |
| LIB-3  | 1     | Die Aufbewahrung löscht Backups, die der Nutzer kopiert oder umbenannt hat                                                                 | offen     |
| LIB-4  | 2     | Ein Backup lässt sich in die offene Bibliothek hinein wiederherstellen                                                                     | offen     |
| LIB-5  | 2     | „Alte Kopie trotzdem öffnen“ gilt nur bis zum nächsten Start                                                                               | offen     |
| LIB-6  | 2     | Eine geleerte Datenbank öffnet sich als neue, leere Bibliothek                                                                             | offen     |
| LIB-7  | 1     | Wer beim Wiederherstellen eines Backups weiterschreibt, überschreibt das wiederhergestellte Dokument                                       | offen     |
| LIB-8  | 3     | „Backup erstellen“ speichert offene Änderungen nicht vorher                                                                                | offen     |
| LIB-9  | 2     | „Abbrechen“ beim Prüfen und Wiederherstellen eines Backups wirkt nicht                                                                     | offen     |
| LIB-10 | 2     | Während der Momentaufnahme eines Backups entstehen keine Entwürfe und es öffnet sich kein Dokument                                         | offen     |
| LIB-11 | 3     | Nach einem halb gescheiterten Speichern meldet die Statusleiste beim Zurücknehmen „Gespeichert“, obwohl die Datei den anderen Text enthält | in Arbeit |
| LIB-12 | 2     | Fehlt der gewählte Backup-Ordner, landet das Backup still auf dem Laufwerk der Bibliothek                                                  | offen     |
| LIB-13 | 3     | Eine kleine, präparierte Backup-Datei kann das Laufwerk füllen                                                                             | offen     |

## KI-Assistent und Sicherheit

| Nr.    | Stufe | Befund                                                                                                      | Stand     |
| ------ | ----- | ----------------------------------------------------------------------------------------------------------- | --------- |
| SEC-1  | 2     | Eine Antwort, die nur aus Überlegungen besteht, gilt als leere Antwort; jede Folgefrage wird dann abgelehnt | offen     |
| SEC-2  | 2     | Häufige Ablehnungen (etwa ein Konto ohne Guthaben) zeigen nur „HTTP 400“                                    | offen     |
| SEC-3  | 2     | Markierte Zeilen mit einfachem Umbruch gehen zusammengeklebt an die KI                                      | offen     |
| SEC-4  | 3     | Nach „Senden“ und nach jeder Antwort ist der Tastaturfokus weg                                              | offen     |
| SEC-5  | 2     | Die Modellliste von ChatGPT bietet überwiegend Modelle an, die nicht antworten können                       | offen     |
| SEC-6  | 3     | Die Modelllisten von Claude und Gemini enden nach der ersten Seite                                          | offen     |
| SEC-7  | 3     | Eine eingefügte Frage über 20.000 Zeichen wird ohne Hinweis abgeschnitten                                   | offen     |
| SEC-8  | 1     | Einfügen in Klartext oder Markdown-Quelltext entfernt alle Leerzeilen (siehe ED-20)                         | in Arbeit |
| SEC-9  | 2     | „Am Cursor einfügen“ schreibt die ganze Antwort samt Erklärtext in eine Code-Datei                          | offen     |
| SEC-10 | 3     | „Aktives Dokument“ geht bei formatiertem Text ohne seine Gliederung an die KI                               | offen     |
| SEC-11 | 1     | Ein auf das Fenster gezogener Weblink ersetzt die ganze App durch diese Webseite                            | offen     |
| SEC-12 | 2     | Ein kleines, präpariertes Paket füllt den Arbeitsspeicher                                                   | offen     |
| SEC-13 | 3     | Eine präparierte Office-Datei beschäftigt einen Prozessorkern über Stunden                                  | offen     |
| SEC-14 | 3     | LanguageTool läuft weiter, wenn die App beim Starten des Dienstes geschlossen wird oder abstürzt            | offen     |

## Sprachprüfung und Autokorrektur

| Nr.     | Stufe | Befund                                                                                                                   | Stand     |
| ------- | ----- | ------------------------------------------------------------------------------------------------------------------------ | --------- |
| LANG-1  | 1     | Richtige Wörter, die das Wörterbuch nicht kennt, werden ersetzt (Leon → Neon, Coach → Couch)                             | in Arbeit |
| LANG-2  | 1     | Tippfehler werden zu einem falschen Wort „korrigiert“ (Schluß → Schlug)                                                  | in Arbeit |
| LANG-3  | 2     | Abkürzungen vor ihrem Punkt werden großgeschrieben (max. → Max.)                                                         | in Arbeit |
| LANG-4  | 3     | „Kennen Sie sie noch?“ gilt als doppeltes Wort                                                                           | in Arbeit |
| LANG-5  | 3     | Falscher Hinweis auf Großschreibung nach manchen Abkürzungen und nach der Anrede eines Briefs                            | in Arbeit |
| LANG-6  | 1     | Englische Kurzformen werden beim Tippen zerstört (doesn’t → does’t)                                                      | in Arbeit |
| LANG-7  | 1     | Webadressen, E-Mail-Adressen und Dateinamen werden beim Tippen verändert                                                 | in Arbeit |
| LANG-8  | 1     | Ein klein getipptes Substantiv mit Tippfehler wird nie zum Substantiv, aber in jedem sechsten Fall zu einem anderen Wort | in Arbeit |
| LANG-9  | 2     | Code im Fließtext wird verändert, während er getippt wird                                                                | in Arbeit |
| LANG-10 | 3     | Nur die letzte zurückgenommene Korrektur wird gemerkt                                                                    | in Arbeit |

## Code-Editor und externe Dateien

| Nr.     | Stufe | Befund                                                                                                                                 | Stand     |
| ------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| CODE-1  | 1     | Wie DOC-1                                                                                                                              | in Arbeit |
| CODE-2  | 1     | Die Frage nach einer Änderung von außen nimmt beim Tippen die Tastatur; die nächste Leertaste drückt „Neu laden“ und verwirft den Text | offen     |
| CODE-3  | 1     | Wie DOC-8                                                                                                                              | offen     |
| CODE-4  | 2     | Mit Autosave für externe Dateien lässt sich ein Tab, dessen Datei nicht schreibbar ist, nicht mehr schließen                           | in Arbeit |
| CODE-5  | 2     | Die Suche beginnt nicht am Cursor und überspringt den ersten Treffer                                                                   | offen     |
| CODE-6  | 2     | `^` und `$` gelten in Code nur für Anfang und Ende der ganzen Datei                                                                    | offen     |
| CODE-7  | 2     | „Ersetzen“ ändert dieselbe Stelle immer wieder, wenn der neue Text den alten enthält                                                   | offen     |
| CODE-8  | 2     | Beim Tippen des Ersatztexts springt die Suche zurück; „Ersetzen“ trifft dann eine andere Stelle                                        | offen     |
| CODE-9  | 2     | Wie DOC-9                                                                                                                              | offen     |
| CODE-10 | 3     | „Abbrechen“ beendet „Alle schließen“ nicht                                                                                             | in Arbeit |
| CODE-11 | 3     | „Verwerfen“ beim Beenden lässt den Entwurf liegen                                                                                      | in Arbeit |
| CODE-12 | 3     | Eine große Datei, die zweimal geöffnet wird, bekommt zwei Tabs mit derselben Kennung                                                   | offen     |
| CODE-13 | 3     | „Speichern unter“ auf eine symbolische Verknüpfung ersetzt die Verknüpfung                                                             | offen     |
| CODE-14 | 3     | Alte Mac-Zeilenenden werden ohne den versprochenen Hinweis geändert                                                                    | offen     |
| CODE-15 | 3     | Wie DOC-11, dazu Dateinamen, die nicht UTF-8 sind                                                                                      | offen     |
| CODE-16 | 3     | Eine kurz verschwundene Datei gilt dauerhaft als „nicht mehr vorhanden“                                                                | offen     |
| CODE-17 | 3     | Beim Ersetzen mit regulären Ausdrücken stehen `$1`, `\n` und `\t` wörtlich im Text                                                     | offen     |
| CODE-18 | 3     | „Neu laden“ verliert Cursor, Bildlauf, Faltung und Rückgängig-Schritte                                                                 | offen     |
| CODE-19 | 3     | Der Entwurf der alten Datei überlebt „Speichern unter“                                                                                 | in Arbeit |
| CODE-20 | 3     | „Rückgängig“ und „Wiederholen“ im Menü sind bei Code-Dateien gesperrt                                                                  | offen     |
| CODE-21 | 4     | Die Prüfung auf Änderungen öffnet externe Dateien alle zwei Sekunden zum Schreiben                                                     | offen     |
| CODE-22 | 4     | Nach „Speichern unter“ nennt der Code-Editor Screenreadern den alten Namen; bei schreibgeschützter Bibliothek bleibt er beschreibbar   | offen     |
| CODE-23 | 4     | „Statistik“ tut in einem Code-Tab nichts und öffnet sich später von selbst                                                             | offen     |

## Schreibfläche

| Nr.   | Stufe | Befund                                                                                                                       | Stand     |
| ----- | ----- | ---------------------------------------------------------------------------------------------------------------------------- | --------- |
| ED-1  | 2     | „Ersetzen“ ändert einen anderen Treffer als den gewählten; der erste Treffer wird übersprungen                               | offen     |
| ED-2  | 3     | Nach „Neu laden“ sucht die offene Suchleiste im alten Text                                                                   | offen     |
| ED-3  | 3     | Ein schreibgeschütztes Dokument lässt sich über Befehle verändern, danach lässt sich sein Tab nicht schließen                | in Arbeit |
| ED-4  | 3     | Gruppen eines regulären Ausdrucks lassen sich beim Ersetzen nicht verwenden                                                  | offen     |
| ED-5  | 2     | Ein kopiertes Bild bekommt seine interne Adresse als Titel und verliert seinen Link                                          | in Arbeit |
| ED-6  | 2     | „Als reinen Text einfügen“ fügt keinen reinen Text ein                                                                       | in Arbeit |
| ED-7  | 2     | Listen aus Word kommen als Absätze mit Zeichen an                                                                            | in Arbeit |
| ED-8  | 2     | Word-Text mit einer Leerzeile verhindert das Speichern eines Markdown-Dokuments                                              | in Arbeit |
| ED-9  | 2     | Zellen aus Excel werden als Bild statt als Tabelle eingefügt                                                                 | in Arbeit |
| ED-10 | 2     | Fett oder kursiv über einen Zeilenumbruch oder ein Bild hinweg verhindert das Speichern eines Markdown-Dokuments             | in Arbeit |
| ED-11 | 2     | Tabellen lassen sich einfügen, aber nicht ändern: keine Zeile oder Spalte hinzufügen oder löschen                            | in Arbeit |
| ED-12 | 3     | Aus „5 \* 3 \* 2 = 30“ wird „5 3 2 = 30“                                                                                     | in Arbeit |
| ED-13 | 3     | `- [ ] Milch` ergibt keinen Aufgabenpunkt                                                                                    | in Arbeit |
| ED-14 | 4     | Ein getippter Markdown-Link bleibt Text                                                                                      | in Arbeit |
| ED-15 | 3     | „www.…“ im Link-Dialog ergibt einen toten Link; nach dem Ändern eines Links löscht der nächste Buchstabe den verlinkten Text | in Arbeit |
| ED-16 | 3     | Eine Adresse vor Komma oder Punkt wird nie zum Link                                                                          | in Arbeit |
| ED-17 | 2     | Ein Blick in die Quelltextansicht umgeht die Verlustwarnung                                                                  | in Arbeit |
| ED-18 | 3     | Mehrere markierte Tabellenzellen zählen als eine                                                                             | in Arbeit |
| ED-19 | 3     | Tab schreibt in Klartext, Quelltext und Codeblock nichts und verlässt den Text                                               | in Arbeit |
| ED-20 | 1     | Einfügen in Klartext oder Markdown-Quelltext entfernt alle Leerzeilen, auch beim Verschieben im selben Dokument              | in Arbeit |
| ED-21 | 2     | Das Kästchen einer Aufgabe steht in einer eigenen Zeile über dem Text                                                        | in Arbeit |
| ED-22 | 2     | Erledigte Aufgaben sehen im Druck unter Windows wie offene aus                                                               | in Arbeit |
| ED-23 | 3     | Unter einem Absatz, der mit einem Bild endet, steht eine zusätzliche Leerzeile                                               | in Arbeit |
| ED-24 | 3     | Neben einem Bild links verschwinden Aufzählungszeichen und Zitatbalken hinter dem Bild                                       | in Arbeit |

## Noch nicht geprüft

Markdown und Export, Struktur und Suche, Medien, Mesh, Rahmen (Menüs, Tastatur, Einstellungen), Aussehen, Texte und Dokumentation, Lieferung (CI, Installer, Abhängigkeiten), Leistung.
