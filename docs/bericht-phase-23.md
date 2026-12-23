# Bericht Phase 23 – Code-Editor und KI-Assistent

Stand: 23. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Zwei Wünsche des Auftraggebers vom 22. Dezember 2026, freigegeben mit Phase 22 („Ja, freigeben“):
  - „Es soll ebenfalls auch möglich sein code zu schreiben wie in vs code“. Entschieden: CodeMirror 6 (ADR 0044).
  - „dass KI Agenten Verwendet werden können für fragen ua also claude ChatGPT und Gemini“. Entschieden: Opt-in mit eigenem API-Schlüssel (ADR 0045).
- **Plan:** `docs/plan-phase-23.md`, Pakete A bis D.
- **Arbeitsweise:** ohne parallele Agenten.
- **Neue Abhängigkeiten:**
  - npm: die Pakete von CodeMirror 6 und Lezer (MIT).
  - Rust: `keyring` 4.2.0, `reqwest` 0.13.5 und `rustls` 0.23.49 mit `ring`.
  - Alle stehen in `docs/dependencies.md`; `THIRD-PARTY-LICENSES` ist neu erzeugt.
- **Keine Migration der Bibliothek.**

## Ergebnis in Kürze

- **Code-Editor:** Code-Dateien (etwa `.py`, `.ts`, `.rs`, `.json`, `.sh`) öffnen als externe Dateien in einem eigenen Editor. Er bietet Syntaxfarben, Zeilennummern, Einrückung, Klammern, mehrere Cursor, Falten, „Gehe zu Zeile“, Zeilenumbruch, Vervollständigung und die Suchleiste der App. Gespeichert wird wie bei jeder externen Datei: Kodierung und Zeilenenden bleiben erhalten.
- **Tippen** in einer Code-Datei mit 10 001 Zeilen, Ziel 95 % ≤ 50 ms: in CI-Lauf 162 unter Windows 18,6 ms, unter Linux 48 ms. CodeMirror wird erst mit dem ersten Code-Tab geladen; der Kaltstart bleibt unverändert.
- **KI-Assistent** mit Claude, ChatGPT und Gemini, standardmäßig aus:
  - Der Schlüssel liegt im Schlüsselbund des Systems.
  - Jede Anfrage zeigt vorher eine Vorschau, und genau die gezeigten Bytes gehen hinaus.
  - Die Unterhaltung bleibt nur im Arbeitsspeicher. Schlüssel, Fragen und Antworten stehen in keiner Datei und nicht im Protokoll.
- **Netzwerktest:** bleibt streng. Ohne den Assistenten baut die App keine Verbindung auf. Den Assistenten prüft der E2E-Test gegen einen Ersatz der drei Anbieter auf `127.0.0.1`.
- **Echte Anbieter:** Verbindungen zu Anthropic, OpenAI und Google habe ich nicht getestet; dafür gibt es jetzt den Handtest 6.
- **F-78 gefunden und behoben:** Unter Windows hing die Seite beim Tippen in Zeile 5001 der großen Code-Datei. Ursache war eine Endlosschleife in `@codemirror/view` 6.44.4, das am 22. Dezember erschien; sie füllte den Speicher, bis der Renderer von WebView2 abstürzte. Die App nutzt jetzt 6.44.3. Die Suche brauchte zwölf CI-Läufe (151 bis 162), siehe „Offene Fehler“.
- **CI:** In Lauf 162 sind Prüfungen und E2E unter Linux und Windows grün, unter Windows zweimal 25 von 25 Specs, ohne Verbindung nach außen. Nur die Linux-Installation brach ab, weil `apt-get` auf dem Runner hing. Lauf 163 mit dem robusteren Installer-Skript ist vollständig grün, die Linux-Installation eingeschlossen.

## Was wurde implementiert?

**Paket A – Plan und Entscheidungen**

- `docs/plan-phase-23.md`.
- ADR 0044: CodeMirror 6 für Code-Dateien.
- ADR 0045: Cloud-KI mit Zustimmung je Anfrage.
- Beide halten die Abweichung vom Masterprompt fest (siehe unten).

**Paket B – Code-Editor (ADR 0044)**

- **Rust:**
  - Code-Dateien sind externe Textdateien mit einer Sprache. Die Liste der Endungen steht in Rust.
  - Der Öffnen-Dialog hat einen Filter „Code“.
  - „Speichern unter“ behält die Endung.
  - Die Bibliothek nimmt keine Code-Dateien auf.
  - Neuer Befehl: „Neue Code-Datei …“ legt über den Speichern-Dialog eine leere Datei an.
- **Oberfläche:**
  - Der Editor wird erst beim ersten Code-Tab geladen.
  - Die Syntaxfarben kommen aus den Farben des Designs, mit Kontrast ≥ 4,5 : 1 hell und dunkel.
  - Tastenkürzel:
    - `Strg + /`: Kommentar umschalten
    - `Alt` + Klick, `Strg + D`: mehrere Cursor
    - `Alt + ↑/↓`: Zeilen verschieben
    - `Umschalt + Alt + ↑/↓`: Zeilen kopieren
    - `Strg + Umschalt + K`: Zeile löschen
    - `Strg + G`: Gehe zu Zeile
    - `Alt + Z`: Zeilenumbruch
    - `Strg + Leertaste`: Vervollständigung
  - Suchen und Ersetzen über die Suchleiste der App, mit Groß- und Kleinschreibung, ganzem Wort und regulärem Ausdruck.
  - Statusleiste: Sprache, Zeile und Spalte, Auswahl, Einrückung, Kodierung, Zeilenende.
  - Code-Dateien drucken vollständig, Zeile für Zeile.
  - Rechtschreibprüfung und Autokorrektur bleiben in Code aus.
  - Das native Menü bietet „Neue Code-Datei …“, „Gehe zu Zeile …“ und „Zeilenumbruch“.

**Paket C – KI-Assistent (ADR 0045)**

- **Rust (`services/ai`, `commands/ai.rs`):**
  - **Schalter:** Solange er aus ist, lehnt Rust jeden KI-Befehl mit `AI_DISABLED` ab. Ausgenommen sind nur Lesen und Setzen des Schalters.
  - **Schlüssel:** Er liegt im Schlüsselbund des Systems: Anmeldeinformationsverwaltung unter Windows, Secret Service unter Linux, verschlüsselt übertragen.
  - **Vorschau:**
    - Rust baut die Anfrage, legt sie unter einem Einmal-Token ab (10 Minuten gültig) und gibt eine Vorschau zurück.
    - `ai_send` sendet genau diese Bytes.
    - Feste HTTPS-Adressen je Anbieter, keine Weiterleitungen.
    - `reqwest` setzt keine eigenen Kopfzeilen.
  - **Antworten:**
    - Höchstens 4 MB.
    - Abbrechen jederzeit.
    - Fehler werden zu verständlichen Codes: Schlüssel ungültig, Limit erreicht, Modell unbekannt, keine Verbindung, Anfrage abgelehnt, Antwort abgeschnitten.
  - **Protokoll:** nur Anbieter, Status und Dauer.
  - **Modelle:**
    - Für Claude ist `claude-opus-5-6` voreingestellt. Für die Modelle, die es unterstützen, bittet die Anfrage um die Ausweichmodelle des Anbieters; auch das steht in der Vorschau.
    - Für ChatGPT und Gemini lädt der Nutzer die Modellliste beim Anbieter oder gibt einen Namen ein.
- **Oberfläche:**
  - „Einstellungen › KI-Assistent“: Schalter mit Erklärung (Was geht wohin? Wer trägt die Kosten? Wessen Bedingungen gelten?), Anbieter, Schlüssel speichern und entfernen, Modell.
  - Seitenleiste mit `Strg + Umschalt + A`: Frage stellen, wahlweise mit dem markierten Text oder dem aktiven Dokument.
  - Vorschau mit Adresse, Modell, allen Nachrichten und einer technischen Ansicht. Dort sind Kopfzeilen und JSON zu sehen, der Schlüssel ist verdeckt.
  - Antwort kopieren oder am Cursor einfügen.
  - „Neue Unterhaltung“.
- **Umleitung für Tests:**
  - `PW_E2E_AI_ENDPOINT` (nur `http://127.0.0.1:…`) und `PW_E2E_KEY_STORE`.
  - Beide gibt es nur mit der Funktion `e2e`. In einem Release-Build verhindert `compile_error!` das Übersetzen.

**Paket D – Prüfungen und Doku**

- Doku nachgezogen:
  - `docs/sicherheit.md`: der dritte Fall einer Netzverbindung, Abschnitt „Cloud-KI“, Lücken 8 bis 10.
  - `docs/settings-format.md`: der Schlüssel `ai`.
  - `docs/architecture.md`.
  - `docs/handtests.md`: Abschnitt 6, echte Anbieter.
  - README und CHANGELOG.
- `cargo deny`: Lizenzausnahme für ein Crate, das nur unter WebAssembly gebaut wird (siehe unten).
- E2E-Spec `ai.e2e.ts` mit dem Ersatz der Anbieter (`tests/e2e/aiServer.ts`).

## Messung

CI-Lauf 162 (Debug-Build, GitHub-Runner):

| Messung                                               | Linux            | Windows                                 | Ziel         |
| ----------------------------------------------------- | ---------------- | --------------------------------------- | ------------ |
| Code-Datei mit 10 001 Zeilen öffnen bis Sprache       | 199 ms           | 140 / 154 ms                            | –            |
| Tippen in dieser Datei, 147 Anschläge, 95 %           | 48 ms            | 18,7 / 18,6 ms                          | 95 % ≤ 50 ms |
| Tippen, 50 000 Wörter, Sprachprüfung an, 95 %         | 48 ms            | 20,2 / 19,7 ms                          | 95 % ≤ 50 ms |
| Kaltstart mit der Referenzbibliothek                  | 1,92 s           | 1,83 / 1,99 s                           | ≤ 2 s        |
| Kaltstart, kleine Bibliothek                          | 0,89 s           | 2,98 / 0,94 s                           | ≤ 2 s        |
| Kaltstart, Tabs der letzten Sitzung                   | 1,68 s           | 1,22 / 1,28 s                           | ≤ 2 s        |
| Arbeitsspeicher im Leerlauf, Referenzbibliothek (PSS) | 593 MB           | –                                       | –            |
| Netzwerk                                              | keine Verbindung | keine Verbindung, kein DNS (Stichprobe) | keine        |

Windows führt die Suite zweimal aus (der zweite Lauf mit der Netzwerk-Stichprobe), daher zwei Werte. Der Kaltstart mit der kleinen Bibliothek brauchte im ersten Windows-Lauf 2,98 s; davon entfielen 2,57 s auf das Laden der Seite, im zweiten Lauf waren es 0,94 s. Das ist der schon in Phase 22 beschriebene erste Start von WebView2 auf dem frischen CI-Rechner (Läufe 151 bis 161: 2,5–3,7 s). In Lauf 163 dauerte dieser erste Start 7,86 s, davon 7,44 s bis die Seite lud; der zweite Durchlauf brauchte 0,89 s. Der Code der App läuft in dieser Zeit noch nicht. Die Referenzbibliothek liegt mit 1,92 s (Linux) und 1,99 s (Windows) knapp unter dem Ziel; lokal 1,0 bis 1,5 s.

Lokal (Container, Debug-Build, Linux, letzter vollständiger Lauf):

| Messung                                               | Wert                                            | Ziel             |
| ----------------------------------------------------- | ----------------------------------------------- | ---------------- |
| Code-Datei mit 10 001 Zeilen öffnen bis Farbe         | 191 ms                                          | –                |
| Tippen in dieser Datei, 147 Anschläge                 | Median 32 ms, 95 % 59 ms (Läufe davor 41–48 ms) | 95 % ≤ 50 ms     |
| Kaltstart mit der Referenzbibliothek                  | 1,47 s (Läufe davor 1,00–1,46 s)                | ≤ 2 s            |
| Kaltstart, kleine Bibliothek                          | 0,64 s                                          | ≤ 2 s            |
| Arbeitsspeicher im Leerlauf, Referenzbibliothek (PSS) | 583 MB                                          | –                |
| Netzwerk                                              | nur Loopback zum Ersatz der Anbieter            | keine Verbindung |

Das Tippen in der Code-Datei schwankt im Container stark: Im letzten Lauf lagen 95 % bei 59 ms, in den Läufen davor bei 41 bis 48 ms. Der Container teilt sich die CPU mit dem Build; CI misst 48 ms (Linux) und 18,6 ms (Windows). Der Test bricht erst bei 100 ms ab.

Größe des Release-Builds: Mit `keyring`, `reqwest` und `rustls` kommen unter Linux 53 und unter Windows 29 Crates hinzu (`cargo tree` vorher und nachher). Unter Linux waren es vorher 354, unter Windows 284.

## Welche Tests wurden durchgeführt?

- **`npm run check`:** Typprüfung, ESLint, Prettier, 1 070 Vitest-Tests (Phase 22: 1 011).
  - Code-Editor: Sprachen, Statusleiste, „Gehe zu Zeile“, Suche.
  - KI: `ai.test.tsx` mit 11 Tests, darunter:
    - Einstellungen mit Schlüssel und ohne Schlüsselbund;
    - Modellliste über die Vorschau;
    - Seitenleiste mit Frage, Vorschau, Senden, Verlauf und neuer Unterhaltung;
    - Fehler und Abbrechen.
- **Rust:** rustfmt, Clippy mit und ohne `--features e2e`, 766 Tests (Phase 22: 708). Gegen einen Testserver in Rust laufen unter anderem:
  - `sends_exactly_the_previewed_bytes`: Was hinausgeht, ist Byte für Byte die Vorschau.
  - `everything_is_refused_while_switched_off`;
  - `a_token_works_once_and_only_in_time`;
  - `provider_errors_become_understandable_codes`;
  - `answers_over_the_size_limit_are_refused`;
  - `a_running_request_can_be_cancelled`;
  - `settings_live_in_settings_json_without_the_key`;
  - je Anbieter Aufbau der Anfrage und Lesen der Antwort.
- **`cargo deny`:** lokal (0.20.2) Lizenzen, Verbote, Quellen und Sicherheitsmeldungen grün. Ohne die neue Ausnahme scheitert die Lizenzprüfung (geprüft).
- **E2E lokal (Linux):** 25 Specs mit Netzwerkaufzeichnung, keine Verbindung nach außen.
  - **Neu: `ai.e2e.ts` mit 11 Tests:**
    1. Der Assistent ist aus, bis er erlaubt wird.
    2. Der Schlüssel steht nicht in `settings.json`.
    3. Die Modellliste kommt erst nach der Vorschau.
    4. Eine Frage mit Markierung über `Strg + Umschalt + A`; die gesendeten Kopfzeilen und der Inhalt gleichen der Vorschau.
    5. Die Antwort lässt sich am Cursor einfügen.
    6. Der Verlauf geht mit der nächsten Frage mit.
    7. Eine laufende Anfrage lässt sich abbrechen.
    8. 401, 429, 404 und ein Verbindungsabbruch werden zu verständlichen Meldungen, ebenso eine abgeschnittene Antwort.
    9. Neue Unterhaltung über die Befehlspalette.
    10. ChatGPT und Gemini.
    11. Nach dem Ausschalten bleiben keine Spuren: kein Befehl und keine Seitenleiste; Schlüssel, Frage und Antwort stehen weder in `settings.json` noch im Protokoll.
  - **Erweitert: `external.e2e.ts`** öffnet eine Python-Datei im Code-Editor und prüft:
    - Farben, Zeilennummern, Statusleiste und ARIA;
    - Kommentar, „Gehe zu Zeile“, Zeilenumbruch, Suchen und Ersetzen;
    - Speichern mit Kodierung und Zeilenenden;
    - eine neue Shell-Datei;
    - die Tippmessung in Zeile 5001 der großen Datei;
    - neu für F-78: die Vervollständigung in einer kurzen Datei („rechne“, „con“) und in der großen Datei in Zeile 1 und Zeile 5001.
  - **Diagnose unter Windows (bleibt in den E2E-Tests):** Beim Tippen in Code-Dateien beobachtet eine Überwachung über DevTools (`127.0.0.1`, nur in E2E-Builds) den Speicher der Seite und nimmt den JavaScript-Stack, wenn ein Skript 1 s nicht antwortet. Hängt die Seite trotzdem, liest die Diagnose die nativen Stacks von App, Browser-, GPU- und Renderer-Prozess mit `cdb`, die Absturzberichte und das Protokoll von WebView2.
- **Fehlschläge lokal, alle behoben bzw. erklärt:**
  - **Barrierefreiheit:** Der Test erwartete eine feste Liste der Einstellungsbereiche, und der neue Bereich „KI-Assistent“ fehlte darin. Der Test ist angepasst.
  - **Referenzbibliothek:** In einem Lauf dauerte der Kaltstart 26,9 s; allein die Prüfung beim Öffnen brauchte 25,8 s. Der Container war kurz vorher neu gestartet, und die große Datenbank kam vom kalten Datenträger. Im nächsten Lauf mit demselben Code: 1,60 s, Prüfung 0,30 s.
  - **Tippen während PDFs gelesen werden:** Der Test fand keine ungelesenen PDFs mehr. Die Referenzbibliothek liegt lokal zwischen den Läufen im Cache, und die App speichert die gelesenen Texte in ihr; nach etwa 15 Läufen waren alle 1 020 PDFs gelesen. Jeder Lauf öffnet jetzt eine frische Kopie. Damit das Zurückschreiben der Kopie nicht in die Startmessung fällt, wird sie vorher auf den Datenträger geschrieben (in CI-Lauf 154 kostete das sonst 3,1 s beim Öffnen der Datenbank).
  - **Galerie der Referenzbibliothek:** In einem Lauf lag das zweite Scrollen bei 95 % 64 ms (Grenze 50 ms); auch andere Messungen dieses Laufs waren langsamer als sonst. Die Galerie ist in Phase 23 unverändert. Die Wiederholung der ganzen Suite war grün (25 von 25, Kaltstart mit der Referenzbibliothek 1,14 s).
  - **Ein eigener Fehler im Wächter der Tippmessung** (Variable vor ihrer Anlage benutzt) ließ in einem Lauf jede Tippmessung scheitern; behoben, bevor er in CI kam.
- **CI-Lauf 162:**
  - Linux: 1 070 Vitest-Tests, 766 Rust-Tests, 25 von 25 Specs, Netzwerkaufzeichnung ohne Verbindung.
  - Windows: dieselben Tests, 25 von 25 Specs in beiden Durchläufen; in 461 Stichproben keine Verbindung nach außen und keine DNS-Anfrage.
  - Installer unter Windows (NSIS, MSI) installiert, geprüft und entfernt; unter Linux hing `apt-get install` (siehe „Offene Fehler“).
  - **CI-Lauf 163:** alle Jobs grün. Linux 25 von 25 Specs, Windows zweimal 25 von 25, keine Verbindung nach außen. Das .deb-Paket wurde im ersten Versuch installiert, geprüft und entfernt.

## Was konnte nicht getestet werden und warum?

- **Echte Verbindungen zu Anthropic, OpenAI und Google:** Ich habe keinen Schlüssel, und der Container darf die Anbieter nicht erreichen. Abgedeckt sind Aufbau und Lesen nach den Unterlagen der Anbieter und die Abläufe gegen den Ersatz. Ob die echten Dienste die Anfragen so annehmen, zeigt erst Handtest 6 (`docs/handtests.md`) mit einem eigenen Schlüssel.
- **Echter Schlüsselbund:** Rust-Tests und E2E nutzen einen Speicher im Arbeitsspeicher. Ob der Schlüssel unter Windows in der Anmeldeinformationsverwaltung und unter Linux im GNOME-Schlüsselbund oder in KWallet landet, prüft ebenfalls Handtest 6.
- **Proxy mit eigener Zertifizierungsstelle** (Firmennetz): nicht getestet. Die App vertraut den Zertifikaten des Systems (`docs/sicherheit.md`).
- **macOS:** weiterhin zurückgestellt.
- **Referenzgerät:** Die Leistungsziele gelten dort mit dem fertigen Build; CI und Container messen einen Debug-Build.

## Offene Fehler

- **F-76 (behoben):** Clippy 1.100 meldete in CI-Lauf 150 `needless_bool` in der Prüfung auf den Testserver der KI (nur mit `--features e2e`). Lokal lief noch Rust 1.97; lokal ist jetzt wie in CI 1.100.1 installiert.
- **F-77 (behoben):** `ai.e2e.ts` las das Schlüsselfeld, bevor es nach dem Speichern geleert war (CI-Lauf 151, Linux). Der Test wartet jetzt darauf.
- **Papierkorb-Test (behoben):** `documents.e2e.ts` drückte `Ende`, bevor die aufgeklappte Gruppe ihre Zeilen hatte (CI-Lauf 153, Linux).
- **F-78 (behoben):** Unter Windows hing die Seite, sobald beim Tippen in Zeile 5001 der Code-Datei mit 10 001 Zeilen die Vervollständigung aufging. Weil sich die Spec-Dateien eine App teilen, scheiterten danach alle weiteren. Die Suche, Lauf für Lauf:
  - **151 bis 153:** Kein Frame mehr nach der dritten Taste, dann reagierte die Seite gar nicht mehr. Ein Wächter im Testrunner holt seitdem nach 75 s den Zustand von außen.
  - **154 bis 156:** DevTools in E2E-Builds geöffnet. Es lief kein JavaScript, der Hauptthread der App wartete untätig.
  - **157 und 158:** Die Vervollständigung in einer kurzen Datei und in Zeile 1 der großen Datei funktionierte. Der Hauptthread des Renderers war untätig.
  - **159:** Die Vermutung, die Zeichen 🔑, 𝐶 und 𝑥 bräuchten eine Ersatzschrift, war falsch: Auch mit Buchstaben hing die Seite. Diesmal gab es keinen Renderer mehr.
  - **160:** Der Absturzbericht (Ausnahme `e0000008`) und das Protokoll von WebView2 („V8 javascript OOM“) zeigten, dass der Renderer an Speichermangel starb. Zeile 1 mit „con“ ging, Zeile 5001 mit „rechne“ nicht: Es liegt an der Stelle.
  - **161:** Die Speicherüberwachung nahm dreimal denselben Stack, in `DOMReader.isAtDocEnd`. Diese Funktion ist neu in `@codemirror/view` 6.44.4. Ihre Schleife rückt nie vom Startknoten weiter und hängt dasselbe Widget an eine Liste, bis der Speicher voll ist.
  - **162:** Mit `@codemirror/view` 6.44.3 sind unter Windows alle 25 Specs grün, beide Durchläufe. Die Buchstaben-Symbole habe ich zurückgenommen.
  - Unter Linux trat der Fehler nicht auf, vermutlich weil WebKitGTK die Seite an dieser Stelle anders aufbaut.
  - Eine neuere Version als 6.44.4 gibt es noch nicht. Beim nächsten Update von CodeMirror ist zu prüfen, ob die Schleife behoben ist; der E2E-Test in Zeile 5001 fängt den Fehler unter Windows.
- **Linux-Installation in CI-Lauf 162 (Runner):** `apt-get install` des .deb-Pakets hing 29 Minuten ohne Ausgabe, bis der Job abbrach. Im Lauf davor dauerte derselbe Schritt eine Minute. Das Installer-Skript zeigt die Ausgabe von `apt` jetzt live, wartet höchstens 5 Minuten auf die Sperre von `dpkg` und versucht es nach 10 Minuten ein zweites Mal.

Offene Punkte zur Sicherheit, in `docs/sicherheit.md` als Lücken 8 bis 10 festgehalten:

- **Kein Post-Quanten-Schlüsselaustausch:** `rustls` mit `ring` bietet ihn nicht. Der Anbieter `ring` gilt ab `rustls` 0.23.48 als veraltet. Ein Wechsel zu `aws-lc-rs` brächte den Schlüsselaustausch, braucht unter Windows aber zusätzliche Build-Werkzeuge (CMake, NASM). Das wäre eine eigene Entscheidung.
- **Echte Anbieter** sind nur von Hand geprüft (siehe oben).
- **Schlüsselbund:** Der Schlüssel ist nur so sicher wie die Anmeldung am System. Ein Programm, das unter demselben Nutzer läuft, kann ihn lesen.

## Gefundene Widersprüche und Abweichungen

- **Zwei Abweichungen vom Masterprompt, vom Auftraggeber gewünscht:**
  - ADR 0044: eine zweite Editor-Bibliothek. Laut Abschnitt 7 und 12 ist sie nur erlaubt, wenn sonst der Leistungstest scheitert.
  - ADR 0045: eine dritte Art Netzverbindung. Abschnitt 2 erlaubt nur Updateprüfung und Zusatzpakete; Abschnitt 5 sieht Cloud-KI für später vor, „immer optional“ und mit „je Aktion eine Zustimmung“. Genau so ist sie umgesetzt.
- **Falsche Annahme korrigiert:** In Paket A stand, `reqwest` und `hyper` kämen ohnehin mit Tauri. Das stimmt nur für Android und iOS. Auf dem Desktop sind sie neu.
  - Ebenso falsch war die erste Zählung mit 29 bzw. 14 Crates; sie stammte aus `Cargo.lock`. Mit `cargo tree` vorher und nachher sind es 53 bzw. 29 Crates.
  - ADR 0045, `docs/dependencies.md` und `docs/sicherheit.md` sind korrigiert.
- **Neue Lizenz in der Liste:** `THIRD-PARTY-LICENSES` zählt alle Zielplattformen und nennt deshalb `webpki-root-certs` unter CDLA-Permissive-2.0 (die Wurzelzertifikate von Mozilla als Daten).
  - `rustls-platform-verifier` braucht das Crate nur unter WebAssembly; kein Desktop-Build enthält es.
  - `cargo deny` erlaubt die Lizenz nur für dieses Crate (`src-tauri/deny.toml`). Ohne die Ausnahme wäre der Audit-Job in CI gescheitert.

## Entscheidungen (ADR)

- **ADR 0044:** CodeMirror 6 für Code-Dateien als externe Dateien. Code ausführen bleibt ausgeschlossen.
- **ADR 0045:** Cloud-KI:
  - standardmäßig aus;
  - drei Anbieter mit festen Adressen;
  - Schlüssel im Schlüsselbund;
  - Zustimmung je Anfrage, und genau das Gezeigte wird gesendet;
  - nichts wird gespeichert;
  - rohe HTTP-Anfragen statt SDKs;
  - keine Wiederholung ohne den Nutzer;
  - strenger Netzwerktest mit Ersatz auf `127.0.0.1`.

## CI

| Lauf | Linux                                                   | Windows                                     |
| ---- | ------------------------------------------------------- | ------------------------------------------- |
| 150  | Clippy 1.100 (F-76)                                     | Clippy 1.100 (F-76)                         |
| 151  | 24/25, F-77                                             | F-78, alle folgenden Specs                  |
| 152  | grün                                                    | F-78: kein Frame nach Taste 3               |
| 153  | 24/25, Papierkorb-Test                                  | F-78: Hauptthread blockiert                 |
| 154  | grün; Kaltstart Referenz 4,2 s wegen der frischen Kopie | F-78: DevTools-Port zu                      |
| 155  | 24/25, Export (Schreibfläche noch nicht sichtbar)       | F-78: kein JavaScript läuft                 |
| 156  | grün                                                    | F-78: App untätig, Renderer antwortet nicht |
| 157  | grün                                                    | F-78: kurze Datei in Ordnung                |
| 158  | grün                                                    | F-78: Zeile 1 in Ordnung, Renderer untätig  |
| 159  | grün                                                    | F-78: kein Renderer mehr                    |
| 160  | grün                                                    | F-78: V8-Speicherüberlauf (Absturzbericht)  |
| 161  | grün                                                    | F-78: Stack in `isAtDocEnd`; 23/25          |
| 162  | grün; Installation des .deb hing (Runner)               | grün, 25/25 zweimal, keine Verbindung       |
| 163  | grün, Installation des .deb in Ordnung                  | grün, 25/25 zweimal, keine Verbindung       |

## Nächster Schritt

Phase 23 ist fertig. Ich warte auf die Freigabe.

Vorschläge für danach, nicht begonnen:

- Handtest 6 mit einem eigenen Schlüssel bei mindestens einem Anbieter.
- Entscheidung zum Post-Quanten-Schlüsselaustausch (`aws-lc-rs`).
