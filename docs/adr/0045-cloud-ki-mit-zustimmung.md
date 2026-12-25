# ADR 0045 – KI-Assistent mit Cloud-Anbietern: Opt-in mit eigenem Schlüssel

- Status: angenommen
- Datum: 22. Dezember 2026
- Phase: 23
- Ändert: Abschnitt 2 des Masterprompts (Grundregel „Lokal und privat“: dritter Fall einer Netzverbindung); zieht „KI-Integrationen“ aus Abschnitt 5 vor; ergänzt ADR 0028, Entscheidung 3 (Netzwerktest)

## Kontext

Der Auftraggeber wünschte am 22. Dezember 2026: „Füge in der nächsten phase hinzu, dass KI Agenten Verwendet werden können für fragen ua also claude ChatGPT und Gemini“.

Abschnitt 2 des Masterprompts sagt:

> „Kein Dokumentinhalt, keine Metadaten und keine Nutzungsdaten verlassen das Gerät. Keine Telemetrie, keine Konten, keine Schriften oder Skripte aus dem Netz. Die App baut nur in zwei Fällen eine Netzverbindung auf, jeweils erst nach ausdrücklicher Bestätigung: Updateprüfung und Download optionaler Zusatzpakete. Beide übertragen keine Inhalte.“

Abschnitt 5 sagt unter „Später“:

> „KI-Integrationen. Cloud-KI bleibt immer optional und braucht je Aktion eine Zustimmung.“

Auf Rückfrage entschied der Auftraggeber am selben Tag für Weg (1), „Opt-in mit API-Schlüssel“:

- Die Funktion ist standardmäßig aus.
- Der Nutzer bringt seinen eigenen Schlüssel mit; er liegt im Schlüsselbund des Systems.
- Jede Anfrage zeigt vorher, was gesendet wird, und braucht eine Bestätigung.

## Entscheidungen

1. **Standardmäßig aus.**
   - Der Schalter „Cloud-KI erlauben“ steht in „Einstellungen › KI-Assistent“.
   - Solange er aus ist, gibt es keinen KI-Befehl, keinen Menüeintrag und keinen Seitenbereich.
   - Rust lehnt jeden KI-Befehl mit dem Fehlercode `AI_DISABLED` ab (Meldung `error.aiDisabled`), auch wenn ihn die Oberfläche doch schickt. Ausgenommen sind nur das Lesen und Setzen des Schalters selbst (`ai_settings_get`, `ai_settings_set`). (Paket D: Der Entwurf schrieb `ai.disabled`; Fehlercodes heißen in der App durchgehend so wie `AI_DISABLED`.)
2. **Drei Anbieter mit festen Adressen.** Nur HTTPS, keine Weiterleitungen, kein anderer Host:

   | Anbieter           | Antwort                                                                                 | Modellliste                                                                 |
   | ------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
   | Claude (Anthropic) | `POST https://api.anthropic.com/v1/messages`                                            | `GET https://api.anthropic.com/v1/models?limit=1000`                        |
   | ChatGPT (OpenAI)   | `POST https://api.openai.com/v1/chat/completions`                                       | `GET https://api.openai.com/v1/models`                                      |
   | Gemini (Google)    | `POST https://generativelanguage.googleapis.com/v1beta/models/{Modell}:generateContent` | `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000` |

3. **Der eigene Schlüssel liegt im Schlüsselbund des Systems.**
   - Windows: Anmeldeinformationsverwaltung. Linux: Secret Service, etwa der GNOME-Schlüsselbund oder KWallet.
   - Rust liest den Schlüssel nur zum Senden. Er geht nie an die Oberfläche zurück; diese erfährt nur, ob einer gespeichert ist.
   - Der Schlüssel steht nicht in `settings.json`, nicht im Export der Einstellungen und nicht im Protokoll.
   - Gibt es keinen Schlüsselbund, lässt sich der Assistent nicht nutzen. Eine Ablage im Klartext als Ausweg gibt es nicht.
4. **Zustimmung je Anfrage, und genau das Gezeigte wird gesendet.**
   - Rust baut die Anfrage vollständig: Adresse, Kopfzeilen und Inhalt als JSON. Es merkt sie sich unter einem zufälligen Einmal-Token und gibt eine Vorschau zurück.
   - Die Oberfläche zeigt die Vorschau: Anbieter, Adresse und Modell, alle Nachrichten, technische Ansicht mit Kopfzeilen (Schlüssel verdeckt) und dem JSON.
   - Erst „Senden“ in der Vorschau schickt genau diese Bytes.
   - Ein Token gilt einmal und höchstens 10 Minuten. Das gilt auch für das Laden der Modellliste, die nur den Schlüssel überträgt.
5. **Was gesendet wird.**
   - Die Frage.
   - Die bisherigen Fragen und Antworten dieser Unterhaltung, als Text.
   - Nur wenn der Nutzer es für diese Frage wählt: der markierte Text oder das aktive Dokument als Text.

   Nicht gesendet werden:

   - Angaben zur Bibliothek, Dateinamen und Pfade.
   - Angaben zu Gerät und Programm: kein `User-Agent` mit Version, keine Plattform-Kopfzeilen.
   - Eine eigene Systemanweisung der App.

6. **Nichts wird gespeichert.**
   - Die Unterhaltung liegt nur im Arbeitsspeicher. Sie endet mit „Neue Unterhaltung“ oder dem Programmende.
   - Bei OpenAI steht `"store": false` im Inhalt.
   - Eine Antwort kommt nur auf ausdrücklichen Wunsch ins Dokument („Einfügen“).
7. **Rohe HTTP-Anfragen statt SDK.**
   - Das offizielle Rust-SDK von Anthropic (`anthropic` 0.4.0, Beta) schickt mit jeder Anfrage Betriebssystem, Architektur und SDK-Version in eigenen Kopfzeilen. Es liest Schlüssel auch aus Umgebungsvariablen und Profildateien. Die Vorschau könnte die Anfrage also nicht vollständig zeigen.
   - Für OpenAI und Google gibt es keine offiziellen Rust-SDKs.
   - Die App nutzt deshalb `reqwest` mit `rustls` und `ring`. (Korrektur in Paket D: Tauri bringt `reqwest` nur für Android und iOS mit; im Desktop-Build ist es neu, samt `hyper` und `tower`.)
   - Zertifikate prüft das System (`rustls-platform-verifier`). Der Proxy des Systems wird beachtet.
8. **Keine Wiederholung ohne den Nutzer.** Scheitert eine Anfrage, zeigt die App den Fehler. Erneutes Senden braucht eine neue Vorschau und Bestätigung.
9. **Modelle.**
   - Für Claude ist `claude-opus-5-6` voreingestellt. Für die Modelle, die es können, bittet die Anfrage um die Ausweichmodelle des Anbieters, falls das Modell ablehnt (`"fallbacks": "default"`, Kopfzeile `anthropic-beta: server-side-fallback-2026-07-01`). Auch das steht in der Vorschau.
   - Für ChatGPT und Gemini gibt es keine Voreinstellung. Der Nutzer lädt die Modellliste beim Anbieter oder gibt einen Modellnamen ein. Die Namen ändern sich oft; eine veraltete Voreinstellung würde nur zu Fehlern führen.
   - Die Liste lässt nur Modelle weg, die sicher keine Textfrage beantworten (bekannte Familien: Einbettungen, Sprache, Bilder, Musik, Video, Moderation; bei OpenAI auch Modelle, die es nur in der Responses-Schnittstelle gibt). Ein unbekannter Name bleibt stehen, er kann das neueste Modell sein. Die neuesten stehen oben, wenn der Anbieter ein Datum nennt (Claude, OpenAI). Ein Name lässt sich weiter von Hand eingeben. (Phase 24)
   - Frühere Antworten gehen ohne Denkblöcke zurück, nur als Text. Die Vorschau bleibt so lesbar, und ein Anbieterwechsel innerhalb einer Unterhaltung ist möglich.
10. **Protokoll.**
    - Es enthält nur Anbieter, Art der Anfrage (Antwort oder Modellliste), HTTP-Status und Dauer.
    - Nicht protokolliert werden Inhalte, Schlüssel, Antworten und Fehlermeldungen des Anbieters.
11. **Netzwerktest.**
    - Im Normalbetrieb ohne eingeschalteten Assistenten baut die App weiter keine Verbindung auf.
    - Die E2E-Tests schicken KI-Anfragen an einen Testserver auf 127.0.0.1. Die Umleitung wirkt nur in Debug-Builds mit dem Feature `e2e`; ebenso der Schlüsselbund im Arbeitsspeicher, den die Tests nutzen.
    - Der Netzwerktest bleibt streng: keine Verbindung nach außen, keine DNS-Anfrage.
12. **Abbrechen und Grenzen.**
    - Eine laufende Anfrage lässt sich abbrechen.
    - Zeitlimits: Verbindung 15 s, Antwort 5 Minuten.
    - Größen: Frage höchstens 20 000 Zeichen, mitgesendeter Text höchstens 200 000 Zeichen, Antwort höchstens 4 MB.
13. **Kosten und Bedingungen.** Die Einstellungen sagen es deutlich:
    - Anfragen laufen über das Konto des Nutzers beim Anbieter und kosten dort Geld.
    - Es gelten dessen Bedingungen, etwa ob Inhalte je nach Tarif zum Training genutzt werden.

## Verworfene Alternativen

- **Über den Browser** (Weg 2): Die App bereitet die Frage nur vor. Das war sicherer, aber ohne Antwort in der App; der Auftraggeber wählte Weg 1.
- **Nur lokale Modelle** (Weg 3): ohne Claude, ChatGPT und Gemini, also nicht der Wunsch.
- **Schlüssel verschlüsselt in der Bibliothek oder in `settings.json`:** Der Schlüssel zum Entschlüsseln müsste ebenfalls auf der Platte liegen. Der Schlüsselbund des Systems schützt besser.
- **Bestätigung einmal je Unterhaltung:** Das ist bequemer, widerspricht aber „je Aktion eine Zustimmung“ (Abschnitt 5) und der Entscheidung des Auftraggebers.

## Folgen

- Neue Rust-Abhängigkeiten: `keyring`, `reqwest` und `rustls` mit `ring`; im Release-Build 53 neue Crates unter Linux und 29 unter Windows, alle unter MIT, Apache-2.0, ISC oder BSD-3-Clause. Die Liste mit Lizenzen steht in `docs/dependencies.md`.
- Kein Post-Quanten-Schlüsselaustausch: `rustls` markiert den Anbieter `ring` seit 0.23.48 als veraltet, weil er keinen Post-Quanten-Austausch kann. Die App nutzt ihn bewusst weiter, denn `aws-lc-rs` bräuchte einen C-Build mit CMake. Folge und Nachfolgeaufgabe: `docs/sicherheit.md`, Abschnitt 7, Punkt 8.
- `docs/sicherheit.md` nennt den dritten Fall einer Netzverbindung und die Grenzen des Netzwerktests.
- `docs/settings-format.md` beschreibt den Schlüssel `ai` in `settings.json`.
- Eine spätere Ausführung von Werkzeugen durch die KI („Agenten“, die Dateien ändern) braucht eine eigene Entscheidung.
