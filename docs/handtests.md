# Handtests – Project Write

Freigegeben vom Auftraggeber am 19. November 2026 (ADR 0028, Nachtrag).

Diese Tests brauchen ein echtes Gerät und eine Person davor. CI und der Entwicklungscontainer können sie nicht ausführen:

- Der eingebettete WebDriver sendet nur synthetische Tasten und Ereignisse (ADR 0003).
- Native Dialoge, SmartScreen und Screenreader lassen sich dort nicht bedienen.
- Die Runner haben keine GPU.

Jeder Test nennt, was zu tun ist, und was als bestanden gilt. Ergebnisse bitte in die Tabelle am Ende eintragen. Ein Befund bekommt eine F-Nummer in `docs/status.md`.

## Vorbereitung

- **Installer:** aus dem letzten grünen CI-Lauf, Artefakte `installers-Windows` und `installers-Linux` (sieben Tage aufbewahrt). Alternativ selbst bauen: `npx tauri build --bundles nsis,msi` unter Windows, `npx tauri build --bundles deb,appimage` unter Linux.
- **Testbibliothek:** Eine Bibliothek mit ein paar Dokumenten, Bildern und einer PDF genügt. Für die Messungen die Referenzbibliothek: `node scripts/reference-library.mjs` (10.000 Dokumente, 5.000 Medien).
- **Vorher sichern:** Wer eine echte Bibliothek hat, legt vorher ein Backup an (Befehl „Backup erstellen“ in der Befehlspalette).

## 1. Installation unter Windows (echter Rechner)

1. Den NSIS-Installer `Project Write_<Version>_x64-setup.exe` aus dem Browser herunterladen und starten.
   - **Erwartet:** SmartScreen warnt („Der Computer wurde durch Windows geschützt“). Über „Weitere Informationen“ → „Trotzdem ausführen“ geht es weiter.
   - Mit Smart App Control (Windows 11) blockiert Windows die Installation ganz; das ist bekannt und dokumentiert (`docs/installation.md`). Bitte notieren, ob Smart App Control aktiv war.
2. Installieren. Die Lizenzseite zeigt die Wahl zwischen MIT und Apache-2.0.
3. Über das Startmenü starten, Bibliothek wählen, ein Dokument schreiben, schließen und wieder öffnen.
   - **Einfügen aus Word und Excel:** eine Seite mit nummerierter und verschachtelter Liste, Leerzeilen und einer Fußnote, danach einige Zellen (`Strg + V`).
   - **Erwartet:** richtige Listen mit ihren Ebenen und Nummern, die Zellen als Tabelle (kein Bild), und Speichern ohne Rückfrage.
4. **Dateizuordnung:**
   - Eine `.pwrite`-Datei im Explorer doppelklicken: Sie öffnet sich in Project Write, auch wenn die App schon läuft.
   - Bei einer `.md`-Datei „Öffnen mit“ → Project Write wählen.
5. **Ordnerdialog:** Beim ersten Start „Ordner wählen“ öffnet den echten Windows-Dialog; die gewählte Bibliothek wird angelegt.
6. **Drucken:** Datei › Drucken öffnet den Systemdialog; „Microsoft Print to PDF“ ergibt eine PDF mit Bild und Seitenumbrüchen. Auch ohne Hintergrundgrafiken ist der Haken einer erledigten Aufgabe zu sehen.
7. **Link auf das Fenster ziehen:** aus dem Browser einen Link auf den Explorer und auf die Schreibfläche ziehen.
   - **Erwartet:** Project Write bleibt stehen; nie erscheint die Webseite im Fenster.
8. **Speichern unter (Code):** eine `.py`-Datei öffnen, „Speichern unter …“, als Namen nur `helfer` eingeben.
   - **Erwartet:** Die Datei heißt `helfer.py`. Gibt es sie schon, fragt Windows oder die App vor dem Ersetzen.
9. Über „Apps & Features“ deinstallieren.
   - **Erwartet:** Programm und Startmenüeintrag sind weg; der Bibliotheksordner ist unverändert da.
10. Dasselbe mit dem MSI-Paket (`msiexec` oder Doppelklick), Schritte 2, 3 und 9.

**Bestanden:** alle Schritte wie erwartet, die Bibliothek ist nach der Deinstallation vollständig.

## 2. Installation unter Linux (echter Desktop)

1. `.deb` installieren: `sudo apt install "./Project Write_<Version>_amd64.deb"`.
   - **Erwartet:** apt holt WebKitGTK und GTK selbst.
2. Aus dem Anwendungsmenü starten. Dann wie Windows 1.3 bis 1.6; Drucken über den GTK-Dialog, „In Datei drucken“.
3. **Dateizuordnung:** `.pwrite` doppelklicken und „Öffnen mit“ im Dateimanager.
4. **Ablegen aus dem Dateimanager:** ein Bild in die Schreibfläche ziehen und eine Datei in den Explorer ziehen. Außerdem ein echtes Bildschirmfoto einfügen (`Strg + V`).
5. Deinstallieren mit `sudo apt purge project-write`.
   - **Erwartet:** Die Bibliothek bleibt.
6. **AppImage:** `chmod +x` setzen, starten, schließen, die Datei löschen. Unter Ubuntu 24.04 ist `libfuse2t64` nötig.

## 3. Tastatur (Windows und Linux)

Ohne Maus, nur mit `Tab`, `Umschalt + Tab`, Pfeiltasten, `Enter`, `Escape`, `Umschalt + F10` und der Kontextmenütaste:

1. Durch die ganze Arbeitsfläche wandern: Aktivitätsleiste, Explorer, Tabs, Schreibfläche, Statusleiste.
   - **Erwartet:** Der Fokus ist immer sichtbar und die Reihenfolge logisch; man kommt aus keinem Bereich nicht mehr heraus (außer aus Dialogen, siehe 2). In Textdateien, in der Quelltextansicht und in Code rückt `Tab` ein; dort führt `Escape` und danach `Tab` weiter.
2. Jeden Dialog öffnen, zum Beispiel Einstellungen, Umbenennen, Papierkorb leeren, Export und Backup.
   - **Erwartet:** `Tab` bleibt im Dialog, `Escape` schließt ihn, danach steht der Fokus wieder dort, wo er vorher war.
3. **Befehlspalette** (`Strg + Umschalt + P`): einen Befehl suchen und mit `Enter` ausführen. Auch Befehle, die den Fokus selbst setzen, etwa „Umbenennen“ (F-59).
4. **Mesh:** mit den Pfeiltasten Knoten wählen, mit `Enter` öffnen, mit `C` verbinden, mit `Entf` entfernen.
5. **Eingabe mit Komposition:** Tottasten (`^` + `e`) und unter Linux eine IME. Außerdem `Strg + Umschalt + V` aus einem echten Programm.

## 4. Screenreader

NVDA unter Windows, Orca unter Linux:

1. Die Befehlspalette ansagen lassen: Titel, die aktive Option beim Blättern und die Zahl der Treffer.
2. Dialoge: Der Titel wird beim Öffnen angesagt; Schaltflächen haben verständliche Namen.
3. Den Explorer-Baum ansagen lassen: Ebene, auf- und zugeklappt, Name.
4. Statusmeldungen wie „Gespeichert“, „Keine Treffer“ oder ein Exportergebnis werden angesagt, ohne den Fokus zu verschieben.
5. Unterstreichungen der Sprachprüfung: Das Kontextmenü mit den Vorschlägen ist per Tastatur erreichbar und wird angesagt.

**Bestanden:** Alles ist ohne Bildschirm bedienbar und verständlich. Bitte jede Stelle notieren, an der der Screenreader schweigt oder Unverständliches sagt.

## 5. Messung auf dem Referenzgerät

Referenzgerät nach Abschnitt 6: ein vier Jahre alter Mittelklasse-Laptop, 8 GB RAM, SSD, mit GPU.

1. **Automatisch** (braucht die Entwicklungsumgebung aus `README.md`):
   1. `npm ci`
   2. `npm run build:e2e`
   3. `npm run test:e2e` (Linux: `dbus-run-session -- xvfb-run -a npm run test:e2e`, besser direkt am Bildschirm ohne `xvfb-run`)

   Die Werte stehen am Ende im Abschnitt „Measurements“: Kaltstart, Arbeitsspeicher, Tippen, Öffnen, Suche, Mesh, Galerie und Explorer. Das ist ein Debug-Build; die Werte sind eher zu hoch.

2. **Von Hand mit dem Release-Build** (installiert aus 1 oder 2):
   - Kaltstart direkt nach einem Neustart des Geräts (leerer Datei-Cache), mit kleiner Bibliothek und mit der Referenzbibliothek. Gemessen wird vom Klick bis zum ersten möglichen Tastendruck; Stoppuhr oder Bildschirmaufnahme genügt.
   - Arbeitsspeicher 10 s nach dem Start ohne Eingabe:
     - Windows: Task-Manager › Details, „Arbeitssatz (privat)“ von `project-write.exe` und allen `msedgewebview2.exe` der App;
     - Linux: zum Beispiel `smem -P 'project-write|WebKit'` (Paket `smem`), Spalte PSS.
   - **Mesh mit 1.000 Knoten:** Zoomen und Verschieben fühlen sich flüssig an. Genaue Bildzeiten liefert die automatische Messung aus Schritt 1.
3. **LanguageTool:** mit einer echten Installation (Java 17, LanguageTool 6.x) einschalten, einen Absatz prüfen und dabei beobachten, ob Verbindungen nach außen entstehen (Windows: `Get-NetTCPConnection`; Linux: `ss -tnp`). Danach die App im Task-Manager beenden: Auch `java.exe` endet.

Zielwerte: `docs/leistung-und-barrierefreiheit.md`.

## 6. KI-Assistent mit echtem Anbieter (Phase 23)

Die E2E-Tests sprechen nur mit einem Ersatz auf `127.0.0.1` (ADR 0045, Entscheidung 11). Echte Verbindungen prüft nur dieser Test, mit einem eigenen Schlüssel bei mindestens einem Anbieter. Die Anfragen kosten beim Anbieter etwas Geld.

1. **Schlüsselbund:** „Einstellungen › KI-Assistent“, „Cloud-KI erlauben“ einschalten, Schlüssel speichern. Windows: Er steht danach in der Anmeldeinformationsverwaltung unter `app.projectwrite.desktop`. Linux (GNOME-Schlüsselbund oder KWallet): Er steht im Schlüsselbund, etwa in „Passwörter und Schlüssel“ (Seahorse). Ohne laufenden Schlüsselbund meldet die App, dass keiner gefunden wurde, und bietet kein Feld an.
2. **Modellliste:** „Modellliste laden …“, Vorschau prüfen (nur `GET`, kein Inhalt), senden. Die Liste erscheint; ein Modell wählen.
3. **Frage mit markiertem Text:** in einem Dokument Text markieren, `Strg + Umschalt + A`, Frage stellen, „Markierten Text“ wählen, „Senden …“. Die Vorschau nennt Adresse und Modell und zeigt Frage und Text; in der technischen Ansicht ist der Schlüssel verdeckt. „Senden“: Die Antwort erscheint, „Am Cursor einfügen“ fügt sie ins Dokument ein.
4. **Abbrechen:** eine lange Antwort anfordern und während „Warte auf die Antwort …“ abbrechen.
5. **Falscher Schlüssel:** einen ungültigen Schlüssel speichern und fragen: Meldung „Der Anbieter lehnt den Schlüssel ab“.
6. **Ohne Netz:** Netzwerk trennen und fragen: Meldung „Keine Verbindung zum Anbieter“.
7. **Spuren:** Im Protokoll (`logs/project-write.log` im Datenordner) stehen nur Zeilen wie `ai claude answer: status 200 in … ms`, keine Frage, keine Antwort, kein Schlüssel. In `settings.json` steht kein Schlüssel.
8. **Ausschalten:** „Cloud-KI erlauben“ aus: Seitenleiste, Befehl und Menüeintrag „KI-Assistent“ verschwinden; der Schlüssel bleibt im Schlüsselbund und lässt sich vorher mit „Schlüssel entfernen“ löschen.

## Protokoll

| Test                              | Gerät, System, Version                                                                                                      | Datum      | Ergebnis                                                                                                    | Befunde        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------- | -------------- |
| 1. Installation Windows           | Rechner des Auftraggebers, Windows (Version nicht genannt), Installer aus CI-Lauf 127 bzw. nach `docs/anleitung-windows.md` | 23.11.2026 | bestanden laut Rückmeldung („Alles hat geklappt und wurde erkannt“): Installation, Kurztest, Dateizuordnung | keine          |
| 1. Installation Windows, Phase 15 | Rechner des Auftraggebers, Installer aus CI-Lauf 129                                                                        | 04.12.2026 | bestanden laut Rückmeldung („Hat alles geklappt“); eine ausführlichere Rückmeldung folgt                    | keine gemeldet |
| 2. Installation Linux             |                                                                                                                             |            |                                                                                                             |                |
| 3. Tastatur                       |                                                                                                                             |            |                                                                                                             |                |
| 4. Screenreader                   |                                                                                                                             |            |                                                                                                             |                |
| 5. Referenzgerät                  |                                                                                                                             |            |                                                                                                             |                |
| 6. KI-Assistent                   |                                                                                                                             |            |                                                                                                             |                |
