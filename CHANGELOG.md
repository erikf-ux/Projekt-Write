# Changelog

Alle wesentlichen Änderungen an Project Write. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [Semantic Versioning](https://semver.org/lang/de/).

## [Unreleased]

### Phase 24 – Qualitätsdurchgang

Alle Befunde mit ihrem Stand stehen in `docs/befunde-phase-24.md`.

#### Schreiben

- Beim Einfügen in Textdateien und in die Quelltextansicht bleiben leere Zeilen erhalten.
- „Als reinen Text einfügen“ übernimmt jedes Zeichen, auch `*` und `_`, und macht aus Adressen keine Links.
- Listen aus Word kommen als richtige Listen an, mit Ebenen und Nummern; Zellen aus Excel werden als Tabelle eingefügt, nicht als Bild. Ein in der App kopiertes Bild behält Unterschrift, Größe und Link.
- Tabellen lassen sich ändern: Zeilen und Spalten einfügen und löschen, erste Zeile als Kopfzeile (in `.pwrite`), Tabelle löschen – im Kontextmenü, im Menü „Format“ und in der Palette. Mehrere markierte Zellen gelten zusammen: in der Statusleiste, für die KI und im Kontextmenü.
- Aufgaben stehen neben ihrem Kästchen, auch im Druck; der Haken ist auch ohne Hintergrundgrafiken zu sehen.
- Nach einer Fußnote, einem Bild oder einem PDF-Verweis am Zeilenende steht keine leere Zeile mehr. Neben einem Bild links sind Nummern, Aufzählungszeichen und der Strich von Zitaten zu sehen.
- Fett, Kursiv oder ein Link über Zeilenumbrüche, Bilder, PDF-Verweise und Fußnoten hinweg hält das Speichern nicht mehr an; unter einem neuen Bild lässt sich mit `Umschalt + Enter` weiterschreiben. Text aus Word mit leeren Zeilen oder Fußnoten lässt sich ohne Rückfrage als Markdown speichern.
- `Strg + /` fragt zuerst nach, wenn Markdown Inhalte nicht halten kann, statt sie still zu vereinfachen.
- Beim Tippen macht `- [ ] ` eine Aufgabe, auch mitten in einer Liste, und `[Text](Adresse)` einen Link. Rechnungen wie `5 * 3 * 2` bleiben stehen.
- Adressen vor einem Satzzeichen oder in Klammern werden zu Links. Der Link-Dialog ergänzt www- und E-Mail-Adressen und kennt Links auf Bildern; beim Weiterschreiben bleibt der verlinkte Text stehen.
- In Textdateien, in der Quelltextansicht und in Codeblöcken rückt `Tab` ein, `Umschalt + Tab` nimmt es zurück; `Esc` und danach `Tab` verlässt den Text. Auch viele markierte Zeilen rückt es ohne Verzögerung ein.
- In schreibgeschützten Dokumenten ändern Formatbefehle und „Rückgängig“ nichts mehr; der Tab lässt sich schließen.

#### Speichern und Wiederherstellen

- Was getippt wird, während ein Dokument gespeichert, geschlossen, umgewandelt oder die App beendet wird, geht nicht mehr verloren.
- Nach einem Absturz bietet die App auch ungespeicherte Änderungen externer Dateien an. „Später“ behält den Text, auch wenn man weiterschreibt oder die Bibliothek wechselt. Gespeicherte oder verworfene Texte erscheinen nicht mehr als Absturz.
- Versionen und gesicherte Texte lassen sich auch wiederherstellen, wenn die Datei fehlt, beschädigt ist oder das Dokument inzwischen umgewandelt wurde. Die Wiederherstellung sagt, wenn danach noch etwas geändert wurde.
- „Gespeichert“ erscheint nach einem fehlgeschlagenen Speichern erst wieder, wenn die Datei den gezeigten Text hat.
- Jeder Tab lässt sich schließen, auch wenn seine Datei nicht gespeichert werden kann; „Abbrechen“ beendet auch „Alle schließen“. Wartet eine Warnung über dem Text auf Antwort, sagen Schließen, Löschen, Kopieren und „Version speichern“ das jetzt. Beim Beenden nennt die App die nicht gespeicherten Dokumente und sagt, was mit ihrem Text geschieht.
- Die Sitzung merkt sich bis zu 500 Tabs.
- „Rückgängig“ und „Wiederholen“ speichern und schließen ein offenes Dokument, bevor es in den Papierkorb kommt.
- Die Historie enthält auch den Stand vor der ersten Änderung, etwa den eines importierten Dokuments, und läuft nach dem Zurückstellen der Uhr weiter.
- Der Versionsvergleich klappt gleiche Abschnitte ein und springt mit „Vorherige Änderung“ und „Nächste Änderung“ weiter.
- Text, den ein anderes Programm in eine Datei der Bibliothek geschrieben hat, wird immer zu einer Version, bevor ihn das Speichern ersetzt.
- Stehen zwei Tabs für dieselbe Datei, sichert die App den ungespeicherten Text beider.
- Tippen in langen externen Dateien ist so schnell wie in Dokumenten der Bibliothek.

#### Suchen und Ersetzen

- Suchen beginnt am Cursor, `Enter` zeigt zuerst den ersten Treffer, und „Ersetzen“ ändert genau den angezeigten.
- Bei regulären Ausdrücken setzen `$1` und `$&` Teile des Treffers ein, in Code auch `\n` und `\t`. `^` und `$` gelten in Code für jede Zeile.

#### Externe Dateien und Code

- Ändert ein anderes Programm eine offene Datei während des Tippens, beantwortet keine Taste mehr aus Versehen die Frage. Ungespeicherter Text geht so nicht mehr verloren.
- „Speichern unter“ fragt auch dann vor dem Ersetzen, wenn Project Write die Endung ergänzt. Auf eine Verknüpfung erhält es die Verknüpfung. Dateien mit sehr langen oder alten Namen lassen sich speichern.
- Ein Tab bleibt benutzbar, wenn seine Datei aus einem anderen Tab überschrieben wird. Eine große Datei, die zweimal geöffnet wird, fragt einmal und bekommt einen Tab.
- Eine Datei der Bibliothek öffnet über „Datei öffnen …“ als ihr Dokument, nicht als zweite Kopie.
- Auch eine gleich große Datei mit gleicher Zeitangabe, die ein anderes Programm geschrieben hat, wird vor dem Speichern erkannt.
- „Neu laden“ behält den Cursor. In Code holt `Strg + Z` die eigene Fassung zurück.
- Ist eine verschwundene Datei wieder da, endet die Frage von selbst. „Weiter bearbeiten“ fragt nicht mehr alle zwei Sekunden. Alte Mac-Zeilenenden werden vor dem Speichern gemeldet.
- Code: `Tab` übernimmt Vorschläge und springt zum Tabstopp; in Kommentaren und Zeichenketten stören keine Vorschläge mehr. Rückgängig und Wiederholen im Menü wirken auch in Code.
- Code: neue Tasten wie in VS Code, auch auf deutscher Tastatur (`Strg + L`, `Strg + Umschalt + L`, Falten, zur Klammer springen), Falten in elf weiteren Sprachen, die Kommentartaste für INI, JSON und Diff und Schlüsselwörter für neun weitere Sprachen.

#### Backup und Bibliothek

- Die Aufbewahrung entfernt nur noch die eigenen täglichen Backups, nie selbst benannte Kopien und nie das eben erstellte. Eine zeitweise falsch gestellte Uhr hält die täglichen Backups nicht mehr auf.
- Beim Wiederherstellen eines Backups gelangt kein Text der bisherigen Bibliothek mehr in die wiederhergestellte. Vor einem Backup werden offene Änderungen gespeichert.
- „Abbrechen“ wirkt auch bei „Backup prüfen“ und beim Wiederherstellen.
- Fehlt die Datei eines Dokuments, entsteht das Backup trotzdem und nennt das Dokument; auch nach einem Update öffnet sich die Bibliothek.
- Eine geleerte Datenbank wird als beschädigt gemeldet und nicht mehr durch eine leere ersetzt.
- Auch während eines langen Backups werden Entwürfe für die Wiederherstellung gesichert.
- Ist das gewählte Backup-Ziel nicht erreichbar, sagen es die Einstellungen und die Meldung. Ein fehlgeschlagenes tägliches Backup wird gemeldet.
- Backups lassen sich nicht mehr in eine Bibliothek hinein wiederherstellen. Eine trotz Hinweis geöffnete alte Kopie öffnet sich beim nächsten Start ohne erneute Rückfrage.
- Backups und Pakete, die entpackt ungewöhnlich groß wären, werden abgelehnt.
- Temporäre Dateien, die ein anderes Programm noch benutzt, verhindern das Öffnen der Bibliothek nicht mehr. Lässt sich die Datenbank nicht ins Backup kopieren, spricht die Meldung nicht mehr von einer Aktualisierung.
- Fehlt eine Datei, bleibt das neueste Backup erhalten, das sie noch enthält, auch über die eingestellte Zahl hinaus.
- Die App meldet nicht mehr fälschlich, die Datenbank sei beschädigt.

#### Autokorrektur und Sprachprüfung

- Die Autokorrektur macht aus richtigen Wörtern wie „Elena“, „Coach“ oder „gescannt“ keine anderen Wörter mehr (ADR 0046).
- Tippfehler in klein geschriebenen Substantiven werden korrigiert, zum Beispiel `wohnugn` zu `Wohnung`. Unklare Fälle bleiben stehen und werden markiert.
- Adressen, Dateinamen, Inline-Code, Abkürzungen wie „max.“ und englische Formen wie „doesn’t“ bleiben beim Tippen unverändert.
- Ein englischer Absatz in einem deutschen Dokument wird nach englischen Regeln korrigiert.
- `Strg + Z` merkt sich jede zurückgenommene Korrektur, nicht nur die letzte.
- Die Prüfung kennt viele Namen, Orte und neue Wörter und schlägt gebräuchliche Wörter zuerst vor.
- „Kennen Sie sie?“ gilt nicht mehr als doppeltes Wort. Nach der Briefanrede, in Listen und Tabellen wird kein fehlender Großbuchstabe mehr gemeldet.
- Ein kurzer Titel wird in der Sprache des Textes darunter geprüft.
- Bei Texten mit mehr als 40.000 verschiedenen Zeilen kommt die Prüfung zum Ende, statt dauerhaft weiterzulaufen.

#### KI-Assistent

- Bricht ein Modell ohne Text ab, bleibt die Frage stehen, und die Unterhaltung geht weiter.
- „In das Dokument einfügen“ übernimmt in Codedateien nur den Code der Antwort.
- Fehlendes Guthaben, ein erreichtes Ausgabenlimit, ein ungeeigneter Schlüssel und zu lange Anfragen haben eigene, verständliche Meldungen.
- Die Modellliste ist länger, zeigt nur Modelle, die antworten können, und bei Claude und ChatGPT die neuesten zuerst.
- Eine zu lange Frage wird nicht mehr still gekürzt; ein Hinweis nennt, wie viele Zeichen zu viel sind.
- Nach dem Senden, nach der Antwort und nach „Abbrechen“ steht der Cursor wieder im Fragefeld.
- Formatierte Dokumente gehen mit Überschriften, Listen, Tabellen und Codeblöcken mit.
- Eine abgebrochene Anfrage wird auch dann nicht gesendet, wenn das System noch nach dem Schlüssel fragt.

#### Sicherheit

- Ein Link, der aus einem anderen Programm ins Fenster gezogen wird, ersetzt die App nicht mehr durch eine Webseite.
- Große Pakete brauchen beim Import viel weniger Arbeitsspeicher.
- LanguageTool endet immer mit der App, auch wenn es gerade startet oder die App abstürzt.
- Word-, Excel- und PowerPoint-Dateien mit sehr vielen „&“ halten das Lesen der Medien nicht mehr auf.

#### Struktur und Suche

- Die Suche findet Wörter mit Umlaut und ß in jeder Schreibweise („Steuerpruefung“, „Wasserstrasse“), Wörter in Anführungszeichen, Klammern oder vor einem Komma und Wörter mit Zeichen in Tags und Dateinamen („Sci-Fi“).
- In PDFs findet die Suche auch Wörter, die am Zeilenende getrennt sind. PDF- und Office-Dateien werden dafür einmal neu gelesen.
- Der Explorer behält beim Öffnen, Löschen und Verschieben seine Stelle und springt beim Tippen zum passenden Eintrag.
- Tags werden erst nach einem Klick auf „Zusammenführen“ zusammengeführt, nicht schon beim Blättern in der Liste.
- Rückgängig nimmt Kopien und importierten Elementen keine Subnetze und Tags mehr.
- Die Trefferliste folgt Änderungen: Gelöschte und umbenannte Elemente verschwinden oder zeigen ihren neuen Namen.
- Weiche Trennzeichen in Titeln, Tags und Texten stören die Suche nicht mehr.

#### Oberfläche

- Tastenkürzel und Menüleiste wirken nicht mehr hinter einem offenen Dialog. Dialoge setzen die Schreibmarke in ihr Eingabefeld, und lange Dialoge scrollen nur in ihrem Inhalt.
- `F2` im Explorer benennt die gewählte Zeile um. Umbenennen, Filtern und die Pfadzeile holen den Explorer nach vorn.
- Der aktive Tab bleibt auch bei vielen Tabs sichtbar. Kleine Fenster mit starker Vergrößerung behalten Platz zum Schreiben.
- Bei vielen Tabs bleibt von jedem Titel mehr zu lesen. Die Meldung zu einem unbekannten Dateityp nennt auch Code-Dateien.
- Fehlermeldungen bleiben stehen, bis sie gelesen sind. Mit erzwungenen Farben (hoher Kontrast) bleiben Auswahl und Häkchen sichtbar.
- Mengenangaben stehen in der richtigen Form, zum Beispiel „1 Seite“ und „1 Dokument“.
- In der Auswahl für Bilder und PDF-Verweise zeigen PDFs ohne Vorschau ihr Symbol statt eines defekten Bildes.
- Beschriftungen im Mesh haben einen Rand in der Farbe der Fläche und bleiben vor Linien lesbar.
- Im Versionsvergleich laufen lange Zeilen unter ihrem Text weiter, nicht unter der Zeilennummer.
- Ein begonnenes Umbenennen endet mit dem Wechsel des Tabs.

#### Markdown und Export

- Ein importiertes Paket bringt die Tags seines Dokuments mit.
- Link-Adressen in Aufgabenlisten, Kommentare und ungenutzte Link-Definitionen bleiben beim Speichern einer Markdown-Datei erhalten.
- Tabellen mit überzähligen Zellen oder unpassender Trennzeile verlieren keinen Text mehr; der Hinweis nennt, was verloren ginge.
- Fett und Kursiv dürfen sich überschneiden, ohne dass das Speichern anhält. Aufgabenlisten mit Leerzeilen und mehrzeilige Fußnoten bleiben zusammen.
- Mehr Markdown-Dateien öffnen gleich als Rich Text (eingerückte Codeblöcke, leere Zitate, Code mit `\` am Ende).
- `.pwrite`-Dateien, die sich nicht anzeigen lassen, sind schreibgeschützt und werden nicht mehr mit einer leeren Seite überschrieben.
- Beim Export der Bibliothek bricht eine fehlende Datei nicht mehr alles ab. Die Meldung nennt fehlende und vereinfachte Dokumente; der Export zeigt seinen Fortschritt und lässt sich abbrechen.
- Dokumente und Subnetze mit Namen wie „index“, „Archiv“ oder „Medien“ werden beim Export nicht mehr überschrieben oder vermischt.
- Der Export als TXT behält PDF-Verweise, Bildbeschreibungen und Fußnoten. Der Markdown-Export fragt, bevor etwas verloren geht.
- Pakete enthalten die Tags des Dokuments.
- Aus der Quelltextansicht wird formatierter Text gedruckt.
- Der Export nennt Bilder und Dateien, die er weglassen musste.

#### Medien und Mesh

- Titel und Beschreibung eines Mediums werden auch beim Schließen des Tabs gespeichert.
- Ein Verweis auf eine PDF-Seite springt jedes Mal dorthin; ein PDF behält beim Tabwechsel seine Stelle; sehr große Seiten bleiben nicht mehr leer; Bild auf/ab blättert erst am Seitenende.
- Dateien, die zu groß oder nicht lesbar sind, halten den Import der übrigen nicht mehr auf.
- Die Suchfelder von Galerie, Explorer, Auswahldialogen, Tags und Mesh finden Wörter in jeder Reihenfolge und ohne Rücksicht auf Akzente; die Galerie sucht auch in Beschreibung und Dateiname.
- Die Galerie hat dasselbe Kontextmenü wie der Explorer; `Entf` legt ein Medium in den Papierkorb.
- Die Vorschläge im Mesh finden auch Texte, die nur ihr Thema gemeinsam haben.
- Das Mesh zeigt nach einem Tabwechsel denselben Ausschnitt; nach einem Wechsel der Bibliothek gilt kein altes Rückgängig mehr; ein Zug während des Anordnens verwirft die übrigen Plätze nicht mehr.

### Phase 23 – Code-Editor und KI-Assistent

#### Hinzugefügt

- Code-Dateien öffnen in einem eigenen Editor (CodeMirror 6, ADR 0044): Syntaxfarben je Dateiendung, Zeilennummern, Einrückung, schließende Klammern, Kommentar umschalten (`Strg + /`), mehrere Cursor (`Alt` + Klick, `Strg + D`), Zeilen verschieben und kopieren, Falten, „Gehe zu Zeile“ (`Strg + G`), Zeilenumbruch (`Alt + Z`) und Vervollständigung. Suchen und Ersetzen über die Suchleiste der App, Statusleiste mit Sprache, Position, Einrückung, Kodierung und Zeilenende. „Datei › Neue Code-Datei …“ legt eine Datei an. Gespeichert wird wie bei jeder externen Datei; Rechtschreibprüfung und Autokorrektur bleiben in Code aus.
- KI-Assistent mit Claude (Anthropic), ChatGPT (OpenAI) und Gemini (Google), standardmäßig aus (ADR 0045). Er wird in „Einstellungen › KI-Assistent“ erlaubt, mit eigenem Schlüssel im Schlüsselbund des Systems und einem Modell (für Claude voreingestellt, sonst aus der Liste des Anbieters oder eingegeben). Die Seitenleiste (`Strg + Umschalt + A`) stellt Fragen, auf Wunsch mit dem markierten Text oder dem aktiven Dokument. Jede Anfrage zeigt vorher eine Vorschau mit Adresse, Modell, allen Nachrichten und dem genauen Inhalt; erst „Senden“ schickt sie. Antworten lassen sich kopieren oder am Cursor einfügen, laufende Anfragen abbrechen. Die Unterhaltung bleibt nur im Arbeitsspeicher; Schlüssel, Fragen und Antworten stehen in keiner Datei und nicht im Protokoll.

#### Sicherheit

- Der KI-Assistent ist der dritte erlaubte Fall einer Netzverbindung (nach Opt-in und Zustimmung je Anfrage). Ohne ihn baut die App weiter keine Verbindung auf; der Netzwerktest bleibt streng und prüft den Assistenten gegen einen Ersatz der Anbieter auf `127.0.0.1`. TLS über `rustls` mit `ring`, ohne Post-Quanten-Schlüsselaustausch (`docs/sicherheit.md`, Abschnitt 7).

### Phase 22 – Start unter Windows

#### Geändert

- Die Bibliothek öffnet beim Start im Hintergrund, schon während das Fenster entsteht. Die Oberfläche lädt dadurch sofort; Befehle, die die Bibliothek brauchen, warten auf sie, und bis dahin steht die Ladeanzeige (F-68, ADR 0042).
- Die Listen beim Start (Dokumente, Struktur, Medien und beide Papierkörbe) lesen die Bibliothek gleichzeitig statt nacheinander. Ändernde Befehle bleiben exklusiv (ADR 0042).
- Die Antworten beim Start sind kleiner: Dokument- und Medienliste kommen Feld für Feld (in der Referenzbibliothek 1,5 statt 2,7 MB und 1,0 statt 1,9 MB), die Struktur nennt Subnetze und Tags über ihre Stelle (0,8 statt 2,8 MB; ADR 0042).
- Das Aufräumen beim Start leert den Papierkorb vor den Listen; die Aufbewahrungsregeln der Versionen laufen erst 5 s nach dem Öffnen (ADR 0042).
- Die Oberfläche fragt die Listen des Starts ab, sobald die Bibliothek offen ist, und nicht erst nach dem ersten Zeichnen der Werkbank (ADR 0042).
- Die E2E-Messung des Kaltstarts hat eine neue Zeile „Start in detail“: Einrichtung und Öffnen in Rust, Laden von `index.html` und Skripten, Start des Skripts und die Befehle des Starts.
- Die Autokorrektur korrigiert jetzt auch Wörter, denen nur der große Anfangsbuchstabe fehlt, etwa `baum` zu `Baum` oder `uhr` zu `Uhr`, ab 3 Zeichen (F-72, ADR 0043).

#### Behoben

- Beim Wischen auf dem Touchpad oder dem Bildschirm bewegte sich die ganze Seite mit den Seitenleisten, auch bei Dialogen (F-71). Jetzt scrollt nur noch der Bereich unter dem Finger, und nichts federt nach.
- Drei Fehler der E2E-Tests: Die Such-Spec konnte Treffer einer früheren Suche lesen (F-73), die Speichermessung unter Windows zählte über wiederverwendete Prozess-IDs fremde Prozesse mit (F-74), und der Test „Link öffnen“ las die Tabs, bevor das Linkziel den aktuellen Tab ersetzt hatte (F-75).

### Phase 21 – Start unter Linux

#### Behoben

- Das Zusammenführen im Hintergrund schrieb den ganzen Suchindex neu, sobald sich etwas geändert hatte (F-69). Es wartet jetzt, bis die Datenbank seit dem letzten Zusammenführen um ein Zehntel gewachsen ist, mindestens um 8 MiB (ADR 0041).
- Die Suche zeigte kurz Treffer des alten Suchtexts unter einem neuen, wenn während des Tippens eine Auffrischung lief (F-70).

#### Geändert

- Der Baum liest Subnetze und Tags aller Elemente beim Start gruppiert aus der Datenbank; das Laden des Baums dauert in der Referenzbibliothek deutlich kürzer (F-68).
- Die E2E-Messung des Kaltstarts nennt die Etappen der Oberfläche: Baum geladen, Explorer steht, Tabs zurück.
- Die Referenzbibliothek (Generator-Version 5) merkt sich die Größe nach dem Zusammenführen.

### Phase 20 – Start und Suchindex

#### Behoben

- Der Suchindex wuchs mit jeder Bearbeitung, weil gelöschte Einträge erst beim Zusammenführen frei werden (F-66). Die App führt ihn jetzt im Hintergrund in kurzen Schritten zusammen; Speichern bleibt so schnell wie vorher (ADR 0040).

#### Geändert

- Das Protokoll nennt beim Öffnen einer Bibliothek die Dauer jedes Schritts (F-67).
- Die Prüfung beim Start lässt die Suchtabellen aus; die Prüfung im Hintergrund deckt sie ab. Unter Windows startet die App mit einer großen Bibliothek dadurch deutlich schneller (F-67, ADR 0040).
- Die Referenzbibliothek (Generator-Version 4) hat einen zusammengeführten Suchindex.

### Phase 19 – Referenzbibliothek ergänzen

#### Geändert

- Die Referenzbibliothek (Generator-Version 3) enthält jetzt Rich-Text-Dokumente (`.pwrite`), interne Links, 30 000 bestätigte Verbindungen und eine Versionshistorie (ADR 0039).

#### Behoben

- Das Öffnen einer Bibliothek mit vielen Dokumenten mit Versionen dauerte länger, weil die Aufbewahrungsregeln für jedes Dokument einzeln angewandt wurden (F-65). Jetzt geschieht das in einem Durchgang.

### Phase 18 – Text in PDFs und Office-Dateien durchsuchen

#### Hinzugefügt

- Die globale Suche findet den Text in PDFs (Textebene, ohne Texterkennung) und in Word-, PowerPoint- und Excel-Dateien (`.docx`, `.pptx`, `.xlsx`), mit Ausschnitt und markiertem Wort wie bei Dokumenten (ADR 0038). Weicht bewusst von Abschnitt 5 und 17 des Master-Prompts ab; bestätigt am 11.12.2026.
- Ein PDF-Treffer öffnet die PDF auf der ersten Seite mit dem gefundenen Wort.
- Die Seitenleiste „Suche“ zeigt, wie viele PDFs noch gelesen werden.

#### Geändert

- Datenbankschema Version 12 (Migration 0012: Tabellen `media_texts` und `media_text_pages`). Vor der Migration entsteht wie immer ein Backup; ältere App-Stände öffnen die Bibliothek danach nicht mehr.
- Office-Dateien liest die App im Hintergrund nach dem Öffnen der Bibliothek und nach jedem Import, PDFs nach dem Start und nach dem Import neuer PDFs Seite für Seite mit Pausen, damit Eingaben Vorrang haben. Höchstens 1 000 000 Zeichen je Medium kommen in den Index.

#### Sicherheit

- Der Netzwerktest unter Windows lässt die DNS-Anfrage der WebView2-Laufzeit nach ihrem Diagnosedaten-Host `mobile.events.data.microsoft.com` als einzige bekannte Ausnahme zu (F-64, `docs/sicherheit.md`). Jede andere Anfrage und jede entfernte Verbindung lässt ihn weiter scheitern.

### Phase 17 – Offene Punkte aus dem Code

#### Hinzugefügt

- Hinweis, wenn die Prüfung der ganzen Datenbank im Hintergrund scheitert, mit „Aus Backup wiederherstellen …“; ein Hinweis auch, wenn dafür der Suchindex neu aufgebaut werden musste (ADR 0037).
- Menü „Bibliothek“ in der Menüleiste: neues Rich-Text-Dokument, Umbenennen, Kopieren, Verschieben, Zuordnen, Tags, Favorit, Archivieren, Aus dem Archiv holen, Version speichern, Versionen, In den Papierkorb, neues Subnetz, Galerie, Medien importieren, Ordner importieren. „Mesh öffnen“ im Menü „Ansicht“.

#### Geändert

- Die Sitzung stellt auch Galerie, Mesh und Medien-Tabs wieder her, PDFs auf der zuletzt gezeigten Seite. Gelöschte Medien fallen weg. Ältere App-Stände starten mit einer solchen Sitzung ohne Tabs.

### Nach Phase 16

#### Geändert

- Schnellerer Start mit vielen Tabs: Die Tabs der letzten Sitzung werden gleichzeitig gelesen; nur der aktive Tab bekommt beim Start seine Schreibfläche, die übrigen beim ersten Anzeigen (ADR 0036). Im Container mit 29 Tabs 2,28 s → 0,93 s bis zur Eingabe.

### Phase 16 – Verbesserungen nach dem Test von Phase 15

#### Hinzugefügt

- Textumfluss um Bilder: Ein Bild steht links oder rechts, der Text läuft daneben über die ganze Bildhöhe weiter. Neue Bilder fließen links; „Bild links, Text rechts daneben“, „Bild rechts, Text links daneben“ und „Bild in der Zeile“ im Kontextmenü, in der Befehlspalette und im Dialog „Bild bearbeiten“. In Markdown `<img … align="left">`, `.pwrite` Formatversion 4.
- Die Schreibfläche als Blatt: eigene Farbe mit Umrandung (Standard), nur eigene Farbe, nur Umrandung oder wie bisher; die Farbe ist frei wählbar und bleibt gespeichert, der Text bleibt auf jeder Farbe lesbar (Einstellungen › Allgemein).
- Mesh: Verbinden mit `Strg` + Ziehen von einer Datei auf eine andere; „Verbinden“ in der Seitenleiste bleibt.
- Zoomstärke von Mausrad und Touchpad einstellbar (Mesh und PDF-Ansicht).

#### Geändert

- Mesh: Beim Ziehen bewegen sich nur die gezogene Datei oder alle ausgewählten; nichts anderes rückt nach. Neue Verbindungen und Zuordnungen erscheinen, ohne dass sich das Netz bewegt.
- Mesh: Abgelegt auf einem Subnetz wird es das primäre Subnetz der Datei, ihre Farbe ändert sich sofort.
- Zusammenziehen mit zwei Fingern zoomt dreimal so stark wie die Finger, Wischen mit zwei Fingern dreimal so stark wie bisher, auch über Minikarte und Zoomknöpfen, immer um den Zeiger.
- PDF-Ansicht: Zusammenziehen und `Strg` + Mausrad zoomen stufenlos und flüssig um den Zeiger statt in Sprüngen.

### Phase 15 – Nachbesserungen aus dem ersten Test

#### Hinzugefügt

- Eigene Kopf- und Fußzeilen beim Drucken und im PDF-Export, je links, Mitte und rechts mit Platzhaltern (`{Titel}`, `{Seite}`, `{Seiten}`, `{Datum}`, `{Bibliothek}`, `{Autor}` …); Druckvorlagen mit Papier, Rändern und Schriftgröße, eine davon als Standard; eine Schnellauswahl vor dem Drucken merkt sich die zuletzt verwendete Vorlage (Einstellungen › Drucken).
- Bildgröße durch Ziehen an den Ecken (Seitenverhältnis bleibt, ein Rückgängig-Schritt) oder mit `Alt + Umschalt + ←/→`.
- PDF-Verweise als sichtbare Karte mit Dateiname und Seite; ein Klick öffnet die PDF dort. Wahlweise zeigt das Dokument die Seiten der PDF (alle oder eine Auswahl wie `1-3, 5`), auch im Druck; im PDF führt der Verweis zu seiner Seite.
- Eigenes Kontextmenü der Schreibfläche: Ausschneiden, Kopieren, Einfügen (auch als reiner Text), Alles auswählen, Formatierungen, Links (Öffnen, In neuem Tab öffnen, Bearbeiten, Adresse kopieren, Entfernen) und die Sprachprüfung.
- Einstellbare Zeilenbreite (50 bis 200 Zeichen, Standard 90) oder volle Breite.

#### Geändert

- Das Mesh ist ein einziges Netz mit Physik auf einem eigenen Canvas-Zeichner: Punkte und feine Linien, Hervorheben der Nachbarn, Subnetze als Farben, kein Ansichtswechsel und kein Zoomsprung mehr. React Flow und ELK.js entfallen.
- Zoomen mit zwei Fingern auf dem Touchpad zoomt das Mesh im vollen Maß und nie die ganze Seite.
- Tag-Felder zeigen alle vorhandenen Tags schon beim Öffnen, mit Anzahl, und filtern beim Tippen.
- Links öffnen mit `Strg + Klick` oder der mittleren Maustaste in einem neuen Tab; das Menü des Webviews („Link in neuem Tab öffnen“, „Neu laden“ …) erscheint nicht mehr.
- `.pwrite` hat Formatversion 3 (PDF-Verweise); ältere Dateien werden beim Öffnen umgewandelt.

#### Behoben

- Unterstreichungen der Sprachprüfung, Markierungen und andere Bildschirmzeichen gelangten in den Druck und ins PDF; der Druck ist jetzt schwarz auf weiß, auch im dunklen Design.
- Statt eigener Angaben zeigte der Druck unter Windows `tauri.localhost`, Datum und Titel des Browsers.

### Phase 14 – Qualitätssicherung und Auslieferung

#### Hinzugefügt

- Installer für Windows (NSIS für den Nutzer, MSI) und Linux (`.deb`, AppImage), vorerst unsigniert; Installation und Deinstallation in CI auf frischen Runnern geprüft, die Bibliothek bleibt dabei unangetastet. Hinweise zu SmartScreen und Smart App Control in `docs/installation.md`.
- Lizenz MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`); `THIRD-PARTY-NOTICES` mit den vollständigen Lizenztexten und Copyright-Hinweisen aller ausgelieferten Fremdkomponenten, in jedem Installer enthalten.
- Netzwerktest: Unter Linux zeichnet `bpftrace` während der ganzen E2E-Suite jede Verbindung der App auf, unter Windows prüft eine Stichprobe jede Sekunde; erlaubt sind nur lokale Verbindungen.
- Sicherheitsprüfung (`docs/sicherheit.md`), Prüfung der Barrierefreiheit (Tastatur, Fokus, ARIA, gezeichneter Kontrast) und Bericht über alle Zielwerte aus Abschnitt 6 (`docs/leistung-und-barrierefreiheit.md`) mit neuen Messungen für Kaltstart und Arbeitsspeicher.

#### Geändert

- WebView2 startet ohne Hintergrund-Netzverkehr, Komponenten-Updates und Proxy-Suche.

#### Behoben

- Kontrast von Checkboxen und Optionsfeldern im hellen Design; Fokusrückgabe von Befehlspalette und Dialogen; Schließen-Schaltfläche und Kontextmenü in der Tab-Liste; `aria-controls` auf fehlende Bereiche.
- F-59: Die Befehlspalette konnte den Fokus an den Editor verlieren; `Enter` fügte dann eine Zeile ein, statt den Befehl auszuführen.

### Phase 13 – Erweiterungen

#### Hinzugefügt

- Einstellungen › Erweitert: Einstellungen als `.pwsettings` exportieren, mit Vorschau der Änderungen importieren und getrennt für App und Bibliothek zurücksetzen; vorher legt die App eine Sicherung an (die fünf neuesten). Speicherorte von Konfiguration, Protokoll und Bibliothek mit „Ordner öffnen“. Liste der eingebauten Erweiterungen.
- Interne Register für Editorfunktionen, Dateiformate, Prüfwerke, Exporter und Mesh-Renderer; die eigenen Module nutzen sie. Erweiterungen von Dritten sind nicht möglich, die App lädt keinen fremden Code (Konzept für später in `docs/plugin-concept.md`).

### Phase 12 – Sprachprüfung

#### Hinzugefügt

- Rechtschreibprüfung beim Tippen mit mitgelieferten Wörterbüchern für Deutsch (`de-DE`, `de-AT`, `de-CH`) und Englisch (`en-US`, `en-GB`); weitere Hunspell-Wörterbücher lassen sich als Sprache hinzufügen.
- Rote, wellige Unterstreichung für Rechtschreibung, blaue, gestrichelte für Regeln (doppeltes Wort, doppeltes Leerzeichen, Großschreibung am Satzanfang); Code und Links werden nicht geprüft; im Druck unsichtbar.
- Kontextmenü (Rechtsklick, Kontextmenütaste, `Shift + F10`) mit höchstens fünf Vorschlägen, „Zum Wörterbuch hinzufügen“ und „Ignorieren“.
- Eigene Wörterbücher je Bibliothek: Wörter mit Kategorie, Zuordnung zu Dokumenten, Subnetzen (mit Unter-Subnetzen) oder der ganzen Bibliothek, Import und Export als Textdatei.
- Autokorrektur nur bei eindeutigen Fehlern (sieben Bedingungen aus Abschnitt 14), als eigener Rückgängig-Schritt; eine rückgängig gemachte Korrektur wird nicht wiederholt. Aus, bis der Nutzer sie einschaltet (Startbildschirm oder Einstellungen).
- Sprachprofil je Dokument (eine oder mehrere Sprachen, Autokorrektur aus), markierte Abschnitte in einer anderen Sprache (in Markdown `<span lang>`, `.pwrite` Formatversion 2) und Spracherkennung je Absatz.
- LanguageTool als Zusatzpaket über eine vorhandene Installation: Grammatik, Zeichensetzung und Kontextfehler, Server nur auf `127.0.0.1`, Zustand in Einstellungen und Statusleiste.

### Phase 11 – Mesh

#### Hinzugefügt

- Das Mesh als eigener Tab (`Strg + Umschalt + M`, Aktivitätsleiste): Dokumente, Medien und Subnetze als Knoten, Subnetze als farbige Hüllen, Medien orange, Archiviertes grau, Symbole je Art.
- Ansichten: Gesamtnetz mit eingeklappten Clustern (auch „Nicht zugeordnet“), Subnetzansicht, Fokusansicht (eine oder zwei Stufen); Breadcrumb und Minimap; höchstens 1.000 Knoten auf einmal, der Rest wird gemeldet.
- Verbindungen: von Hand ziehen (Griff oder `C`), entfernen mit `Entf`, rückgängig mit `Strg + Z`; Verweise (Links, Medien im Text) und weitere Subnetze werden abgeleitet angezeigt und führen über das Kontextmenü zu ihrer Quelle; Tags heben hervor, statt Kanten zu bilden.
- Ziehen verschiebt und fixiert einen Knoten; Ablegen auf einem Subnetz (auch aus dem Explorer) ordnet zu, mit Rückgängig; Kontextmenü für Knoten und Kanten (`Shift + F10`).
- „Automatisch anordnen“ (`L`) mit ELK.js im Hintergrund, fixierte Knoten bleiben stehen; „Alles neu anordnen“ (`Shift + L`); Positionen je Ansicht.
- Vorschläge: Die Analyse vergleicht Tags, Titel, Inhalte, Links, Importordner und Subnetze, nennt ihre Gründe und übernimmt nichts von selbst; Annehmen, Ablehnen (kommt nicht wieder), Später; Schwellenwert einstellbar.
- Bedienung vollständig per Tastatur (Pfeiltasten, Enter, Leertaste, `F`, `C`, `E`, `Entf`, Escape, `+`/`-`/`0`).

#### Behoben

- F-54: Der Rekorder für Tastenkürzel nahm den Fokus nicht immer.

### Phase 10 – Export und Backup

#### Hinzugefügt

- Export eines Dokuments als TXT (mit Warnung, wenn Formatierung verloren geht) und als Markdown; die Medien landen bitgleich in einem Ordner daneben, Links zeigen relativ darauf.
- „Bibliothek exportieren …“: ein Ordner mit allen Dokumenten als Markdown bzw. TXT in der Ordnerstruktur der Subnetze, Archiv in `Archiv/`, Medien in `Medien/`, interne Links als relative Pfade und `index.md` – nutzbar ohne die App. Ein Abbruch hinterlässt nichts.
- Pakete `.pwritepack` (Dokument mit seinen Medien): exportieren und importieren. Der Import prüft das Archiv, die Prüfsummen und jedes Medium wie der Medienimport; vorhandene Medien werden verwendet.
- Drucken (`Ctrl + P`) und „Als PDF exportieren …“ über den Systemdruckdialog; gedruckt wird nur die Schreibfläche mit Titel.
- Vollständige Backups `.pwbackup`: Datenbank (`VACUUM INTO`, `integrity_check`), Dokumente und Medien mit Prüfsummen und Manifest, als ZIP unter temporärem Namen, vor dem Umbenennen vollständig gelesen und geprüft. Keine früheren Backups, keine Entwürfe, Vorschaubilder oder Exporte darin.
- Ziel frei wählbar, mit Warnung bei gleichem Datenträger; tägliches automatisches Backup beim Start (abschaltbar), 7 bleiben (einstellbar); vor jeder Datenbankmigration ein vollständiges Backup.
- „Backup prüfen …“ und „Aus Backup wiederherstellen (Stufe 5) …“: Prüfung von Manifest, Prüfsummen, ZIP-Sicherheit und Schemaversion vor jedem Schreiben, Wiederherstellung in einen neuen Ordner; die bisherige Bibliothek bleibt.

### Phase 9 – Suche

#### Hinzugefügt

- Globale Suche (`Ctrl + Shift + F`, Activity Bar, Menü „Bearbeiten“) als Seitenleiste neben dem Explorer: Titel, Inhalte, Tags, Medien (Titel, Beschreibung, Dateiname), Subnetze und Metadaten.
- `Muller` und `Mueller` finden `Müller`, `Strasse` findet `Straße` (Schreibvarianten `ß`/`ss`, `ä`/`ae`, `ö`/`oe`, `ü`/`ue`), `haus` findet `Krankenhaus` (Teilwörter ab drei Zeichen). Ganze Wörter und Wortanfänge stehen vor Teilwörtern; Titel zählen mehr als Tags, Subnetze, Metadaten und Inhalt. Eingaben wie `C++` oder ein einzelnes `"` sind kein Fehler.
- Filter: Typ, Tags (alle müssen zutreffen), Subnetz mit Untersubnetzen, Änderungsdatum, nur Favoriten, Archiv und Papierkorb einbeziehen. Archivierte und gelöschte Elemente erscheinen nur über den Filter.
- Trefferliste mit Textausschnitt und markiertem Suchwort, Pfeiltasten, Bild auf/ab und Enter; ein Dokument öffnet an der Fundstelle (Suchleiste mit dem Wort), ein Medium in seiner Ansicht, Subnetze und Elemente im Papierkorb im Explorer.
- „Suchindex neu aufbauen“ in den Einstellungen der Bibliothek und in der Befehlspalette.
- Migration 0009 (`search_entries`, `search_words`, `search_parts`): Der Index wird in derselben Transaktion wie die Daten aktualisiert; das erste Öffnen nach der Aktualisierung trägt den Text der Dokumente nach.

#### Geändert

- Beim Öffnen einer Bibliothek auf einem lokalen Datenträger prüft `quick_check` jede Tabelle einzeln; die ganze Datenbank prüft die App 10 s später im Hintergrund und baut bei einem Fehler den Suchindex neu auf (ADR 0020, Punkt 14). In Sync-Ordnern und auf Netzlaufwerken bleibt die vollständige Prüfung beim Öffnen.

### Phase 8 – Medien

#### Hinzugefügt

- Medien in der Bibliothek: Bilder (PNG, JPEG, GIF, WebP, SVG), PDF und Office-Dateien als Anhang (DOCX, XLSX, PPTX). Der Typ wird am Inhalt erkannt (Positivliste); eine falsche Endung, Makro-Dateien und alles andere werden mit Grund abgelehnt.
- Import einzelner Dateien und ganzer Ordner (rekursiv, ohne symbolische Links und versteckte Einträge), auf Wunsch mit Subnetzen aus der Ordnerstruktur. Der Dialog zeigt Fortschritt, die übernommenen und die übersprungenen Dateien mit Grund und fragt bei Duplikaten (gleiche SHA-256-Prüfsumme): vorhandenes verwenden, trotzdem importieren oder auslassen, je Datei oder für alle.
- Originale bleiben bytegleich; die Bibliothek erhält Kopien. Ein abgebrochener Import – auch ein Absturz mitten im Abschließen – hinterlässt weder Dateien noch Datenbankzeilen (Journal, Wiederaufnahme beim nächsten Öffnen).
- Galerie (virtualisiert, mit Vorschaubildern, Filter nach Art und Titel, Tastatur), Medienansicht mit Details, Beschreibung und „Verwendet in“; Bilder eingepasst oder in Originalgröße; Anhänge öffnen als schreibgeschützte Kopie mit dem Standardprogramm.
- PDF-Ansicht mit PDF.js 6.5: Seiten, Zoom, Textebene zum Markieren und Kopieren, interne Links springen zur Seite, Weblinks erst nach Rückfrage. PDF-eigene Skripte laufen nie.
- Medien-Handler `pwmedia://`: Das Frontend sieht keine Pfade; jede Antwort trägt eine Sandbox-CSP und `nosniff`. Ein SVG ist nur Bildquelle, nie Teil der Seite.
- Explorer: „Medien“ und Medien in ihren Subnetzen; Zuordnungen, primäres Subnetz, Verschieben, Tags, Favoriten, Archiv, Papierkorb und Struktur-Undo gelten auch für Medien. Ein Medium, das ein Dokument verwendet, lässt sich nicht endgültig löschen.
- Editor: „Bild einfügen …“ und „PDF-Verweis einfügen …“ (Auswahl aus der Bibliothek oder neu importieren), Bilder mit Unterschrift und Anzeigegröße („Bild bearbeiten …“), PDF-Verweise auf eine Seite öffnen mit `Strg + Klick`, „Medium fehlt“ für fehlende Medien. Eingefügte und abgelegte Bilddateien werden importiert und eingefügt; ein Duplikat verwendet das vorhandene Medium.
- Ablegen auf das Fenster: Textdokumente wie bisher als Dokument, alle anderen Dateien in den Medienimport.
- Referenzbibliothek mit 5.000 Medien (alle Bildformate, PDFs, Anhänge), Verwendungen in Dokumenten, Zuordnungen und Tags; E2E-Messung der Galerie damit.
- Migration 0008 (`media`, `document_media`, `media_tags`; `subnet_memberships` mit `media_id`).

#### Geändert

- `connect-src` der CSP erlaubt `'self'`: PDF.js lädt Schriftdaten und CMaps aus dem eigenen Build.

### Phase 7 – Subnetze und Tags

#### Hinzugefügt

- Subnetze als Baum mit Name, Beschreibung und Farbe (fünf Cluster-Farben des Designs oder eine eigene Farbe mit mindestens 3:1 Kontrast in beiden Designs). Zyklen lehnen Rust und ein Datenbank-Trigger ab; Geschwister heißen nie gleich.
- Mehrfachzuordnung: Ein Dokument kann in mehreren Subnetzen liegen und bleibt ein Datensatz und eine Datei; genau ein Subnetz ist primär. „Verschieben nach …“ wechselt das primäre Subnetz, „Zuordnen zu …“ fügt eines hinzu, „Aus „X“ entfernen“ und „Als primär festlegen“ im Kontextmenü; dazu Drag & Drop im Explorer (mit `Strg` zuordnen).
- Ein Subnetz löschen löscht kein Dokument: Untersubnetze rücken eine Ebene hoch oder werden mitgelöscht; Dokumente ohne Subnetz stehen unter „Nicht zugeordnet“.
- Explorer: Favoriten, Zuletzt verwendet, die Subnetze als Baum, Nicht zugeordnet, Archiv, Papierkorb (statt „Alle Dokumente“); weitere Zuordnungen sind markiert; der Weg zum aktiven Dokument klappt auf.
- Breadcrumbs über der Schreibfläche mit dem Weg des primären Subnetzes, weiteren Subnetzen und den Tags; ein Klick zeigt das Subnetz im Explorer.
- Tags: vergeben (ein neuer Name legt ein Tag an), entfernen, umbenennen, zusammenführen, löschen; Groß- und Kleinschreibung zählen nicht. `.pwrite` trägt die Tags in der Hülle; ein importiertes `.pwrite` bringt sie mit.
- Filter im Explorer nach Tags und Titel.
- Struktur-Undo: Jede Strukturaktion (auch Löschen und Archivieren) lässt sich mit `Strg + Z` im Explorer, in der Befehlspalette oder über „Rückgängig“ im Hinweis zurücknehmen und wiederholen.
- Kopien behalten Subnetze und Tags.
- Beispiel-Subnetze „Projekte“, „Wissen“, „Ideen“ als Wahl beim ersten Start.
- Referenzbibliothek mit 500 Subnetzen, 1.000 Tags und Zuordnungen; E2E-Messung des Explorers damit.
- Migration 0007 (`subnets`, `subnet_memberships`, `tags`, `document_tags`).

#### Geändert

- „Alle Dokumente“ im Explorer entfällt; der Subnetz-Baum und „Nicht zugeordnet“ zeigen zusammen jedes Dokument.

#### Sicherheit

- Gebündeltes SQLite 3.54.1 statt 3.51.3 (RUSTSEC-2026-0459, CVE-2026-119375: alter Speicher bei einer präparierten `-wal`-Datei). Bis SQLx die neue Version zulässt, über eine gepatchte Kopie von `sqlx-sqlite` (ADR 0018).

### Phase 6 – Wiederherstellung

#### Hinzugefügt

- Stufe 1, Sitzung: Offene Tabs, aktiver Tab, Ansicht und Auswahl jedes Tabs werden 2 s nach einer Änderung und beim Beenden gesichert und beim nächsten Start mit derselben Bibliothek wieder geöffnet; gelöschte Dokumente und verschwundene Dateien fallen weg.
- Stufe 2, Absturz: Höchstens 1 s nach einer ungespeicherten Eingabe liegt der Text als Entwurf in `recovery/` der Bibliothek, auch während weiter getippt wird und auch für externe Dateien. Nach einem Absturz bietet der nächste Start „Wiederherstellen“, „Verwerfen“ oder „Später“ an; der jetzige Stand eines Dokuments wird vorher als Version gesichert.
- Stufe 3, Papierkorb: „Löschen“ (`Entf` im Explorer, Kontextmenü, Befehl) verschiebt ein Dokument in den Papierkorb; Datei, Versionen und Verbindungen bleiben, „Wiederherstellen“ bringt alles zurück. „Endgültig löschen“ und „Papierkorb leeren“ fragen nach; nach 30 Tagen (einstellbar) entfernt die App Dokumente im Papierkorb beim Öffnen der Bibliothek.
- Archiv: Archivierte Dokumente stehen nur in der Gruppe „Archiv“, nicht in Favoriten, Zuletzt verwendet, Alle Dokumente und der Linkauswahl.
- Stufe 4, Dokumenthistorie: Versionen beim Bearbeiten (alle 10 Minuten), beim Schließen, vor dem Umwandeln, vor jeder Wiederherstellung und benannt („Version speichern …“), komprimiert und ohne Doppel. Aufbewahrung: alles der letzten 24 Stunden, danach eine Version je Tag bis 30 Tage und je Woche bis 365 Tage; benannte Versionen bleiben. Werte in den Bibliothekseinstellungen.
- Dialog „Versionen“: zwei Stände nebeneinander mit markierten Zeilen und Zählung; „Diese Version wiederherstellen“ sichert den aktuellen Stand zuerst.
- Migration 0006 (`document_history`).
- E2E-Tests: harter Abbruch beim Tippen (höchstens 2 s Verlust, Angebot beim nächsten Start), Papierkorb mit Verbindungen, Historie, Sitzung über einen Neustart.

### Phase 5 – Dokumente und externe Dateien

#### Hinzugefügt

- Rich-Text-Dokumente im eigenen Format `.pwrite` (Version 1, `docs/pwrite-format.md`): unbekannte Felder bleiben beim Speichern erhalten, Dateien einer neueren Formatversion öffnen schreibgeschützt mit Hinweis.
- Explorer als Baum mit „Favoriten“, „Zuletzt verwendet“ (auch externe Dateien) und „Alle Dokumente“; Dokumente kopieren („… (Kopie)“), als Favorit markieren.
- Externe Dateien öffnen (`Strg + O`), bearbeiten und speichern (`Strg + S`, „Speichern unter …“ mit `Strg + Umschalt + S`): Kodierung (UTF-8 mit und ohne BOM, UTF-16 LE/BE, Windows-1252) und Zeilenenden (LF, CRLF) bleiben erhalten und lassen sich in der Statusleiste umstellen; eine unveränderte Datei wird nie geschrieben. Änderungspunkt im Tab, Rückfrage beim Schließen und Beenden („Speichern, Verwerfen, Abbrechen“), Rückfrage ab 10 MB, Binärdateien werden abgelehnt, schreibgeschützte oder verschwundene Dateien bieten „Speichern unter“. Autosave für externe Dateien ist einstellbar (Standard aus).
- Änderungen von außen: Die App vergleicht offene Dateien alle 2 s und beim Fokus mit der Platte und fragt „Neu laden“, „Meine Fassung behalten“ oder „Als Kopie speichern“.
- „In Bibliothek aufnehmen“ legt eine Kopie einer externen Datei in der Bibliothek an; der Tab zeigt danach das Bibliotheksdokument.
- Umwandeln zwischen TXT, Markdown und `.pwrite` mit Warnung vor Verlusten; die Verlustwarnung beim Speichern von Markdown bietet „Als `.pwrite` speichern“.
- Dateizuordnung für `.pwrite`; eine Datei als Startargument oder bei einem zweiten Start öffnet in der laufenden App, eine Datei aus dem Dokumentordner der Bibliothek als Bibliotheksdokument.
- Interne Links: `[[` öffnet eine Dokumentauswahl, der Link zeigt auf `pwrite://<id>` und überlebt das Umbenennen; `Strg + Klick` öffnet das Dokument. Die Seitenleiste „Verbindungen“ zeigt die Rückverweise.
- Migrationen 0004 (Favoriten, zuletzt geöffnet) und 0005 (`document_links`).

#### Geändert

- Der Import per Drag & Drop erkennt dieselben Kodierungen wie externe Dateien und nimmt `.pwrite` an.

### Phase 4 – Editor

#### Hinzugefügt

- Schreibfläche mit Tiptap 3: Rich Text für Markdown (Überschriften, Fett, Kursiv, Unterstrichen, Durchgestrichen, Inline-Code, Links, Listen, Nummerierungen, Aufgabenlisten, Zitate, Codeblöcke, Trennlinien, Tabellen) mit Markdown-Kürzeln beim Tippen; Reintext für `.txt`; Quelltextansicht für Markdown (`Strg + /`). Bilder erscheinen als Hinweis mit Adresse und werden nie geladen.
- Markdown-Adapter mit lesbarem Escaping, erlaubter HTML-Teilmenge, YAML-Kopf, Fußnoten und Rohblöcken; 69 Round-Trip-Fälle in `tests/fixtures/markdown/`, 15 abschließend dokumentierte Normalisierungen (ADR 0014).
- Verlustschutz: Was der Editor nicht verlustfrei halten kann, öffnet in der Quelltextansicht mit Begründung; vor dem Speichern prüft der Editor geänderte Blöcke und warnt mit „Trotzdem speichern“ und „Abbrechen“.
- Schreibstatistik in der Statusleiste und als Dialog: Wörter nach Unicode-Regeln, Zeichen, Zeichen ohne Leerzeichen, Absätze, Lesezeit (Wörter pro Minute einstellbar); für die Markierung. Gezählt wird nach dem ersten Bild, damit lange Dokumente schneller erscheinen.
- Suchen und Ersetzen im Dokument (`Strg + F`, `Strg + H`, `F3`, `Umschalt + F3`): Groß-/Kleinschreibung, ganze Wörter, reguläre Ausdrücke (RE2), Treffer einzeln oder alle ersetzen.
- Einfügen: HTML durch das Editor-Schema, Markdown-Text als Markdown, `Strg + Umschalt + V` als reiner Text.
- Menüs Bearbeiten und Format, Formatierungsbefehle mit Kürzeln (`Strg + B/I/U/E/K` …), Link-Dialog (nur `http`, `https`, `mailto` und relative Adressen).
- Weblinks öffnen mit `Strg + Klick` im Systembrowser: Rust prüft die Adresse (`link_open`) und übergibt sie dem System als ein Argument, nie durch eine Shell. Beim Tippen werden nur Adressen mit `http://`, `https://`, `mailto:` oder `www.` und E-Mail-Adressen von selbst zu Links; ein fehlendes Leerzeichen nach einem Punkt („im.Am“) bleibt Text.
- E2E-Tests des Editors (`tests/e2e/specs/editor.e2e.ts`): getippte Webadressen werden Links und als Markdown gespeichert, `Strg + Klick` erreicht `link_open` (ein einfacher Klick nicht), `Strg + B` formatiert und speichert.
- Leistungsmessung im echten Programm (`tests/e2e/specs/performance.e2e.ts`): Ein Manuskript mit 50.000 Wörtern öffnet unter Linux in höchstens 469 ms, 95 % der Anschläge erscheinen nach höchstens 38 ms (Rich Text) bzw. 37 ms (Quelltext).

#### Geändert

- Die Schreibfläche der Phase 3 (Textfeld) ist durch Tiptap ersetzt; Rückgängig und Wiederholen sind Befehle des Editors.
- Escape beendet den Fokusmodus auch, wenn der Fokus in der Schreibfläche liegt.

#### Behoben

- Unter Linux (WebKitGTK) dauerte das Öffnen langer Markdown-Dokumente quadratisch lange (50.000 Wörter: 16 s): JavaScriptCore kompiliert einige Ausdrücke von marked nicht, und drei Tokenizer durchsuchten den ganzen Resttext. Der Adapter liest jetzt in linearer Zeit, mit denselben Tokens.
- Die Wortzählung war unter Linux niedriger als unter Windows (Zahlen zählten nicht als Wörter); sie ist jetzt auf allen Systemen gleich.

### Phase 3 – Oberfläche

#### Hinzugefügt

- Hauptlayout nach Abschnitt 11: natives Menü (Datei, Ansicht), Toolbar, Activity Bar (Explorer, Schreibfläche), Seitenleiste mit Explorer (Breite ändern, ein- und ausblenden), Dokument-Tabs, Statusleiste.
- Befehlsregister: Menü, Toolbar, Befehlspalette (`Strg + Umschalt + P`, nur funktionierende Befehle), Tastenkürzel und Kontextmenüs führen dieselben Befehle aus.
- Konfigurierbare Tastenkürzel mit Konflikterkennung: belegte Kürzel werden vor dem Zuweisen gemeldet, Konflikte in `settings.json` in Statusleiste und Einstellungen angezeigt; ein Kürzel mit Konflikt führt nichts aus.
- Explorer mit virtualisierter Liste (Tastatur, Umbenennen mit `F2`, Kontextmenü); Tabs mit Tastatur, Kontextmenü, Verschieben per Tastatur und Drag & Drop.
- Schreibfläche der Phase 3 für Text und Markdown-Quelltext mit Autosave nach Abschnitt 9 und Zeilenbreite höchstens 72 Zeichen (abschaltbar).
- Drag & Drop: abgelegte Text- und Markdown-Dateien werden importiert (Positivliste, Inhaltsprüfung, UTF-8, Duplikat-Rückfrage, Originalname gespeichert).
- Designs: hell, dunkel, wie das System; importierbare Design-Dateien mit Kontrastprüfung in Rust.
- Erster Start: Bibliotheksort und Sprache, danach ein leeres Dokument. Sprache, Design, Zoom, Seitenleiste, Zeilenbreite, Tastenkürzel und Fensterzustand in `settings.json`.
- Fokusmodus (`F11`: Vollbild, nur die Schreibfläche), Oberflächenzoom (50–200 %).
- Beenden speichert zuerst alles; scheitert das, entscheidet der Nutzer.
- Migration 0003 (`documents.original_name`); Befehle für Oberfläche, Dokumente und Designs mit Tests für gültige und ungültige Eingaben.

#### Geändert

- Die Sprache bestimmt jetzt Rust (Einstellung oder Systemsprache), für Menü und Webview gleich.
- Die Bibliotheksansicht liegt nach dem ersten Start in den Einstellungen.
- E2E: Der Rauchtest von Phase 1 läuft zuerst (Startbildschirm); Pixel-Hilfen in `tests/e2e/pixels.ts`.

### Phase 2 – Speicherkern

#### Hinzugefügt

- Bibliothek nach Abschnitt 9: anlegen (Standard `Dokumente/ProjectWrite`, nur in leeren Ordnern, sonst im Unterordner `ProjectWrite`), öffnen, schließen, umziehen (kopieren, prüfen, umschalten; der alte Ordner bleibt und ist als umgezogen markiert).
- `library.json` mit ID und Formatversion; neuere Formate werden abgelehnt, unbekannte Felder bleiben erhalten.
- `library.lock` mit Betriebssystem-Dateisperre: eine zweite Instanz kann dieselbe Bibliothek nicht öffnen; nach einem Absturz bleibt keine veraltete Sperre. `tauri-plugin-single-instance`: ein zweiter Programmstart übergibt an die laufende Instanz.
- Erkennung von Sync-Ordnern (Cloud Files API unter Windows, Anbieter-Konfiguration, Ordnernamen) und Netzlaufwerken; Warnung mit Bestätigung, dort Rollback-Journal statt WAL.
- Atomares Speichern (Temporärdatei, `fsync`, Umbenennen; unter Windows `MoveFileExW` mit Write-Through).
- Pfadprüfung: kein `..`, keine absoluten Pfade, keine reservierten Namen, keine symbolischen Links oder Junctions innerhalb der Bibliothek.
- Beim Öffnen: `tmp/` leeren, `quick_check`, neuere Schemata ablehnen, Sicherung (`VACUUM INTO` + `integrity_check`) vor jeder Migration, Dateien ohne Datenbankeintrag melden statt löschen.
- Migration 0002: Tabelle `documents`. Vollständiges geplantes Schema in `docs/database.md`.
- Dokument-Repository: anlegen, lesen, speichern (unveränderter Inhalt wird nicht neu geschrieben), umbenennen, in den Papierkorb legen.
- App-Einstellungen in `settings.json` im Konfigurationsordner des Systems (Bibliothekspfad); Bibliothekseinstellungen typisiert in `application_settings`.
- Lokaler, rotierender Log ohne Dokumentinhalte.
- Neun Bibliotheksbefehle; Ordnerwahl im nativen Dialog aus Rust, das Frontend erhält nur Tokens und Anzeigetexte.
- Bibliotheksansicht auf dem Startbildschirm (Deutsch und Englisch): anlegen, öffnen, umziehen mit Fortschritt und Abbruch, Warnungen, Hinweise aus dem letzten Öffnen.
- Skript für die reproduzierbare Referenzbibliothek (`scripts/reference-library.mjs`, 10.000 Dokumente in Phase 2).
- Tests: 100 harte Prozessabbrüche während des Speicherns, zweiter Prozess, Pfadangriffe mit echten Links, Migrationen ab jeder früheren Version, E2E für Anlegen, Umzug, Neustart und zweite Instanz.

#### Geändert

- Befehlsanfragen müssen JSON-Objekte sein (vorher nahm serde für Strukturen auch Arrays an).
- Rust ≥ 1.89; CI ohne macOS (Entscheidung des Auftraggebers), Linux-E2E in einer D-Bus-Sitzung.
- Debug-Builds: Abhängigkeiten ohne Debug-Informationen, SHA-256 und SQLite optimiert.

### Phase 1 – Grundgerüst

#### Hinzugefügt

- Tauri-2-Anwendung mit React 19, TypeScript 6 (strict), Vite 8, Tailwind CSS 4 und Zustand.
- Startbildschirm im Project-Write-Design mit Systemprüfung (Datenspeicher, Datenbankschema, Datenverknüpfungen, Volltextsuche), Dark und Light passend zum System, Deutsch und Englisch.
- Design-Tokens aus Abschnitt 11 als einzige Farbquelle, Kontrastprüfung aller verwendeten Paare. Themes werden über das Attribut `data-theme` und daraus erzeugte CSS-Regeln umgeschaltet.
- Sichere Kommunikationsschnittstelle: `Input<T>` mit Pflicht-Validierung, einheitliches Fehlerformat `{ code, messageKey, details? }`, aus Rust erzeugte TypeScript-Typen (`ts-rs`), App-Manifest und eine Capability mit genau den eigenen Befehlen.
- Befehl `system_check`.
- SQLite-Anbindung über SQLx 0.9 (mitgebaut): Schreibverbindung und Lese-Pool, `foreign_keys`, `synchronous=FULL`, `busy_timeout`, WAL oder Rollback-Journal, Migrationen mit Ablehnung neuerer Schemata.
- Migration 0001: Tabelle `application_settings`.
- FTS5-Probe mit den Tabellendefinitionen aus Abschnitt 19 und Quoting von Suchbegriffen.
- Strikte CSP nach Abschnitt 20, `withGlobalTauri: false`, `freezePrototype: true`, Asset-Protokoll aus, `dragDropEnabled: false`.
- Tests: Rust-Unit- und Integrationstests, Vitest, WebdriverIO-Rauchtest mit eingebettetem WebDriver (nur Debug-Build, Feature `e2e`).
- CI auf Windows, macOS und Linux; Prüfung des Release-Builds auf Testplugins; `cargo audit`, `cargo deny`, `npm audit`.
- Dokumentation: Architektur, Datenbank, Abhängigkeiten, ADRs 0001–0005, Lizenzliste.
- Windows: Common-Controls-v6-Manifest wird auch in Test-Executables gelinkt.
- App-Icon (Schreibmaschine) nach Vorlage des Auftraggebers, größte Größe 256 × 256 px; Windows-Logo aus der Vorlage entfernt. Neu erzeugen mit `node scripts/app-icons.mjs`.
- Bundle-Kennung `app.projectwrite.desktop` bestätigt.

#### Behoben

- E2E-Farbmessungen unter macOS und Windows lieferten veraltete Werte, weil die CI-Fenster nicht von selbst rendern. Die Tests messen Farben jetzt an Screenshot-Pixeln (F-1, F-2 in `docs/status.md`).
- `cargo test --manifest-path src-tauri/Cargo.toml` schrieb die TypeScript-Typen nach `src-tauri/bindings/` statt nach `src/types/generated/`; die CI-Prüfung auf aktuelle Typen war dadurch wirkungslos (F-3 in `docs/status.md`).
