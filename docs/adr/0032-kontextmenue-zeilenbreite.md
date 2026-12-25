# ADR 0032 – Kontextmenü der Schreibfläche, Links in neuem Tab, einstellbare Zeilenbreite, Tags ohne Tippen

- Status: angenommen
- Datum: 24. November 2026
- Phase: 15 (Paket E)

## Kontext

Rückmeldung des Auftraggebers nach dem ersten Test unter Windows (`docs/plan-phase-15.md`, Punkte 2, 3, 7, 8):

- Ein Rechtsklick auf markierten Text zeigt keine Formatierungen und Textoptionen. Bis Phase 14 öffnete die Schreibfläche nur auf einem markierten Wort der Sprachprüfung ein eigenes Menü; sonst erschien das Menü von WebView2.
- „Link in neuem Tab öffnen“ funktioniert nicht. Der Eintrag stammt aus dem Menü von WebView2 und meint einen Browser-Tab, nicht einen Tab der App.
- Die Zeilenbreite von 72 Zeichen ist zu klein und soll einstellbar sein. Abschnitt 11 legt „Zeilenbreite höchstens 72 Zeichen (abschaltbar)“ fest.
- Vorhandene Tags erscheinen erst, wenn man die ersten Buchstaben tippt.

## Entscheidung

### 1. Eigenes Kontextmenü der Schreibfläche

- **Öffnen:** rechte Maustaste, Kontextmenü-Taste oder `Umschalt + F10`. In der Schreibfläche erscheint nur noch das Menü der App (`modules/editor/EditorMenu.tsx`); was es zeigt, entscheidet die reine Funktion `buildEditorMenu` (`editorMenuItems.ts`), mit Vitest je Lage geprüft.
- **Auswahl:** Ein Rechtsklick außerhalb der Markierung setzt zuerst den Cursor dorthin, auf einem Bild oder einem anderen Objekt wählt er es aus. Ein Rechtsklick in die Markierung lässt sie stehen, damit die Formatierung für sie gilt. So verhalten sich Textprogramme.
- **Reihenfolge der Gruppen**, durch Trennlinien getrennt; leere Gruppen entfallen:
  1. Sprachprüfung (Vorschläge, „Zum Wörterbuch hinzufügen“, „Ignorieren“), wenn der Klick auf einem markierten Wort liegt. Einträge und ihre IDs sind dieselben wie vorher (`language-check/checkMenu.ts`); die Vorschläge kommen weiterhin später nach.
  2. Link: „Link öffnen“, „In neuem Tab öffnen“ (nur für Dokumente), „Im Browser öffnen“ (Weblinks), „Link bearbeiten …“, „Linkadresse kopieren“, „Link entfernen“.
  3. Objekt: jeder registrierte Befehl mit `contextMenu: 'object'`, der gerade verfügbar ist, etwa „Bild bearbeiten …“. Weitere Befehle (etwa „PDF-Verweis bearbeiten …“ aus Paket I) erscheinen allein durch dieses Feld in ihrer Definition.
  4. Zwischenablage: Ausschneiden, Kopieren, Einfügen, Als reinen Text einfügen, Alles auswählen.
  5. Formatierung: bei markiertem Text Fett, Kursiv, Unterstrichen, Durchgestrichen, Inline-Code, „Link …“; dazu das Untermenü „Absatzformat“ mit Normaler Text, Überschrift 1 bis 3, Aufzählung, Nummerierung, Aufgabenliste, Zitat, Codeblock.
  6. In einer Tabelle das Untermenü „Tabelle“: Zeile darüber und darunter, Spalte links und rechts einfügen, erste Zeile als Kopfzeile (nur in `.pwrite`), Zeile, Spalte und Tabelle löschen. Dieselben Befehle (`table.*`) stehen im Menü „Format“ und in der Palette, dort ebenfalls nur mit dem Cursor in einer Tabelle.
- **Nur, was passt:** Formatierungen sind Befehle aus dem Befehlsregister (ADR 0012). Titel, Tastenkürzel und Verfügbarkeit kommen von dort; zusätzlich muss Tiptap sie an der Markierung ausführen können (`editor.can()`). Was gerade gilt, ist als `menuitemcheckbox` mit Haken markiert. In Reintext und in der Markdown-Quelltextansicht gibt es keine Formatierung.
- **Schreibgeschützt:** nur Kopieren und Alles auswählen. Links lassen sich weiter öffnen und ihre Adresse kopieren, denn das ändert nichts. Die Sprachprüfung entfällt, weil ihre Vorschläge den Text ändern.
- **Tastatur:** ARIA-Menümuster. Pfeiltasten, Pos1 und Ende bewegen, Trennlinien werden übersprungen. Enter oder Leertaste wählt. Pfeil rechts öffnet das Untermenü, Pfeil links und Escape führen zurück, Escape im Hauptmenü schließt. Danach liegt der Fokus wieder in der Schreibfläche. `components/ContextMenu.tsx` kann dafür Trennlinien, Untermenüs und Haken; die bisherigen Menüs (Tabs, Explorer, Mesh) bleiben unverändert.
- **Zwischenablage:** Kopieren und Ausschneiden laufen über `document.execCommand`, also über denselben Weg wie `Strg + C` mit Rich Text und Reintext. Die Funktion ist veraltet, aber nur so lässt sich dieser Weg aus einem Menü starten. Einfügen liest die Zwischenablage (`navigator.clipboard.read`) und gibt den Inhalt als `paste`-Ereignis an den Editor: Schema, Markdown-Erkennung und Medienimport wirken wie bei `Strg + V`. „Als reinen Text einfügen“ fügt nur den Text ein.
- **Lesezugriff auf die Zwischenablage:** Den erlaubt ein Webview nur der Seite, die er ausdrücklich freigibt. Rust erzeugt das Hauptfenster deshalb selbst (`"create": false` in `tauri.conf.json`, `create_main_window` in `lib.rs`) mit `enable_clipboard_access()`. WebView2 erlaubt dann das Lesen ohne eigene Rückfrage, WebKitGTK lässt die Seite lesen, macOS erlaubt es ohnehin. Im Fenster läuft nur der eigene Code der App (CSP, Abschnitt 20), und gelesen wird nur auf ausdrücklichen Klick. Verweigert ein Webview das Lesen trotzdem, nennt ein Hinweis `Strg + V`.

### 2. Das Menü des Webviews anderswo

- **Unterdrückt** wird es überall, wo die App kein eigenes Menü hat (`components/NativeMenuGuard.tsx`). Es bietet dort „Zurück“, „Neu laden“, „Link in neuem Tab öffnen“ oder „Untersuchen“: Das tut in der App nichts Sinnvolles oder schadet.
- **Erhalten** bleibt es in einfachen Textfeldern (`<input>` mit Text-, Such- oder Zahlentyp, `<textarea>`). Dort bietet es, was ein Feld braucht: Ausschneiden, Kopieren, Einfügen und die Rechtschreibung des Systems. Ein eigenes Menü für jedes Feld brächte nichts Zusätzliches.
- **Markierter Text** außerhalb von Feldern, etwa in einem Dialog oder in der Textebene einer PDF, bekommt ein kleines Menü der App mit „Kopieren“.

### 3. Links öffnen

- **Dokumente der Bibliothek:** Gemeint sind interne Links (`pwrite://<ID>`, mit `[[` eingefügt) und relative Links (`kapitel-2.md`), wie importiertes Markdown sie hat.
  - Ein relativer Link öffnet das Dokument, dessen Dateiname beim Import gleich lautet. Sonst gilt das Dokument mit gleichem Titel, mit oder ohne `.md`, `.txt` oder `.pwrite`.
  - Es zählt nur ein eindeutiger Treffer, nie ein Dokument im Papierkorb.
  - Bisher öffneten relative Links nichts (Kommentar in `LinkDialog.tsx`).
- **Neuer Tab:** `Strg + Klick` (wie bisher), Klick mit der mittleren Maustaste und „In neuem Tab öffnen“. Ist das Dokument schon offen, wird sein Tab gezeigt.
- **Aktueller Tab:** „Link öffnen“ zeigt das Dokument an der Stelle des aktuellen Tabs. Das geschieht nur, wenn dieser Tab danach gespeichert ist. Sonst öffnet sich das Dokument in einem neuen Tab, und nichts geht verloren. Der ersetzte Tab wird geschlossen wie mit `Strg + W`, auch sein Undo-Verlauf endet.
- **Einfacher Klick:** Er setzt weiterhin nur den Cursor. Die Schreibfläche ist zum Schreiben da, ein versehentlicher Sprung wäre lästig.
- **Medien** (`pwmedia://`) öffnen in ihrem Tab, eine PDF auf ihrer Seite.
- **Weblinks** (`http`, `https`, `mailto`) gehen wie bisher über `link_open` an den Systembrowser. Rust prüft die Adresse erneut, die App selbst lädt nichts (Abschnitt 2). Einen Eintrag „In neuem Tab“ haben sie nicht.
- **Anker** (`#teil`) öffnen nichts.

### 4. Zeilenbreite als Einstellung (Abweichung von Abschnitt 11)

- **Einstellung:** `UiSettings` erhält `lineWidth`, Zeichen pro Zeile, ganzzahlig von 50 bis 200. Rust prüft den Wert beim Ändern, beim Laden und beim Import. `limitLineWidth` bleibt als Schalter: aus bedeutet volle Breite.
- **Standard 90 Zeichen:** Der Auftraggeber fand 72 zu schmal. Das ist eine bewusste Abweichung von Abschnitt 11 („Zeilenbreite höchstens 72 Zeichen“). 90 Zeichen liegen noch im üblichen Bereich gut lesbarer Zeilen und nutzen breitere Fenster besser. Wer 72 möchte, stellt es ein.
- **Verträglich mit alten Dateien:** Eine `settings.json` oder `.pwsettings` aus der Zeit vor Phase 15 kennt nur `limitLineWidth`.
  - Sie lädt unverändert. `false` bleibt die volle Breite.
  - Bei `true` gilt die neue Standardbreite von 90 Zeichen. Eine Migration ist nicht nötig.
  - Ein ungültiger Wert wird wie bei den anderen Einstellungen durch den Standard ersetzt und protokolliert.
  - Fehlt `lineWidth` in einem Import, bleibt die bisherige Breite.
  - Neue Schlüssel brauchen keine neue `formatVersion` (`docs/settings-format.md`). Ältere Versionen der App übergehen `lineWidth` und nennen ihn.
- **Darstellung:** Die Schreibfläche setzt `--pw-line-width` und rechnet den Innenabstand aus `var(--pw-line-width) * 1ch` (`editor.css`). Die Druck-CSS bleibt unverändert, sie gehört zu Paket P.
- **Bedienung:**
  - In den Einstellungen unter „Allgemein → Schreibfläche“ gibt es den Schalter, einen Schieberegler und ein Zahlenfeld.
  - Die Schreibfläche hinter dem Dialog folgt jedem Schritt sofort. Gespeichert wird nach einer kurzen Pause oder beim Verlassen des Felds.
  - In der Command Palette gibt es „Zeilen breiter (+10 Zeichen)“, „Zeilen schmaler (−10 Zeichen)“ und „Zeilenbreite einstellen …“. Breiter und schmaler schalten die Begrenzung wieder ein.
- **Mitnahme:** `lineWidth` steht im `app`-Teil von `.pwsettings` (ADR 0027) und wird beim Zurücksetzen auf 90 gesetzt.

### 5. Tags ohne Tippen

- **Ein Feld für alle Stellen:** Die Tag-Eingabe ist ein ARIA-Combobox-Feld (`structure/TagCombobox.tsx`). Es gilt im Dialog „Tags“ eines Dokuments, im Tag-Filter des Explorers und im Tag-Filter der Suche.
- **Liste:** Sobald das Feld den Fokus hat, zeigt es alle vorhandenen Tags samt Anzahl.
  - Die Reihenfolge: zuerst die meistverwendeten, dann nach Name.
  - Beim Tippen wird gefiltert; Namen, die mit dem Getippten beginnen, stehen vorn.
  - Bereits gewählte Tags fehlen.
- **Tastatur:** Pfeiltasten markieren, Enter übernimmt; ohne Markierung legt Enter im Dialog ein neues Tag an. Escape schließt zuerst die Liste und erst danach den Dialog.
- **Viele Tags:**
  - Gezeigt werden höchstens 100, darunter steht, wie viele weitere es gibt.
  - Das Zählen und Ordnen von 1.000 Tags über 15.000 Elemente prüft ein Vitest-Test.
  - „Zuletzt verwendet“ kennt die Datenbank je Tag nicht. Die Häufigkeit ersetzt es, ohne neue Spalte und Migration.

## Folgen

- Die Schreibfläche hat dieselben Formatierungen im Menü wie in Menüleiste und Palette, auch mit der Tastatur. Neue Objektbefehle erscheinen dort ohne Änderung am Menü.
- Das Hauptfenster entsteht in Rust statt aus der Konfiguration. Ein Test in `security_config.rs` hält `"create": false` fest. Alle übrigen Fenstereinstellungen, auch die Startargumente von WebView2, kommen weiter aus `tauri.conf.json`.
- Abschnitt 11 gilt für die Zeilenbreite in der Fassung dieser ADR: begrenzt, einstellbar von 50 bis 200 Zeichen, Standard 90, abschaltbar.
- Offen: Ob WebView2 unter Windows das Lesen der Zwischenablage ohne Rückfrage erlaubt, lässt sich nur dort prüfen; die E2E-Tests laufen unter Linux. Das gehört in den Handtest.
