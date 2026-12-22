# Plan Phase 23 – Code-Editor und KI-Assistent

Stand: 22. Dezember 2026. Vom Auftraggeber nach der Freigabe von Phase 22 freigegeben („Ja, freigeben“).

## Ziel

Zwei Wünsche des Auftraggebers vom 22. Dezember 2026:

1. „Es soll ebenfalls auch möglich sein code zu schreiben wie in vs code“. Entschieden: **CodeMirror 6** für Code-Dateien (ADR 0044).
2. „dass KI Agenten Verwendet werden können für fragen ua also claude ChatGPT und Gemini“. Entschieden: **Opt-in mit eigenem API-Schlüssel** (ADR 0045).

Beides weicht vom Master-Prompt ab:

- Abschnitt 7 und 12 erlauben eine zweite Editor-Bibliothek nur, wenn sonst der Leistungstest scheitert.
- Abschnitt 2 erlaubt Netzverbindungen nur für Updateprüfung und Zusatzpakete.

Die beiden ADRs halten die Ausnahmen fest.

## Pakete

| Paket | Inhalt                                                                                                                                                                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A     | Plan, ADR 0044 (CodeMirror 6), ADR 0045 (Cloud-KI), Status, Begründung der Abhängigkeiten.                                                                                                                                                 |
| B     | Code-Dateien als externe Dateien in CodeMirror 6: Sprachen nach Dateiendung (Liste in Rust), Editor mit den Funktionen aus ADR 0044, Suchleiste der App, Statusleiste, „Neue Code-Datei …“. Tests: Vitest, Rust, E2E mit Tippmessung.      |
| C     | KI-Assistent: Einstellungen › KI-Assistent (Schalter, Anbieter, Schlüssel im Schlüsselbund, Modell), Seitenbereich mit Frage und Antwort, Vorschau mit Zustimmung je Anfrage, Abbrechen. Tests mit lokalem Testserver (Rust, Vitest, E2E). |
| D     | Prüfungen, E2E mit Netzwerktest, CI, Doku (Architektur, Sicherheit, Einstellungsformat, CHANGELOG, Status), Bericht, Stopp.                                                                                                                |

## Abnahme Paket B (Code-Editor)

- **Öffnen:** „Datei › Öffnen“ zeigt den Filter „Code“ mit allen Endungen aus ADR 0044. Eine Datei wie `main.py`, `app.ts` oder `lib.rs` öffnet in einem Tab mit Zeilennummern und Syntaxfarben. Ebenso über „Öffnen mit“, die Befehlszeile, „Zuletzt verwendet“ und die Sitzung.
- **Speichern wie bei externen Dateien (Abschnitt 9):**
  - `Ctrl + S` speichert.
  - Kodierung und Zeilenenden bleiben erhalten.
  - Änderungen von außen werden erkannt.
  - Ein Recovery-Entwurf entsteht spätestens 2 s nach der letzten Eingabe.
  - Ist die Datei schreibgeschützt, bietet die App „Speichern unter“ an (Abschnitt 9), wie bei Textdateien.
- **Bearbeiten:**
  - Einrücken mit `Tab` und `Shift + Tab`, automatische Einrückung bei `Enter`.
  - Klammern und Anführungszeichen schließen sich selbst, zusammengehörige Klammern werden hervorgehoben.
  - Kommentar umschalten mit `Ctrl + /`.
  - Mehrere Cursor mit `Alt` + Klick und `Ctrl + D`.
  - Zeilen verschieben (`Alt + ↑/↓`), kopieren (`Shift + Alt + ↑/↓`) und löschen (`Ctrl + Shift + K`).
  - Bereiche falten.
  - Gehe zu Zeile mit `Ctrl + G`.
  - Zeilenumbruch umschalten mit `Alt + Z`.
  - Vervollständigung mit `Ctrl + Leertaste`.
- **Suchen und Ersetzen:** über die Suchleiste der App (`Ctrl + F`, `Ctrl + H`), mit Groß- und Kleinschreibung, ganzem Wort und regulärem Ausdruck.
- **Statusleiste:** Sprache, Zeile und Spalte, Einrückung, Kodierung und Zeilenende.
- **Keine Sprachprüfung:** In Code-Dateien laufen weder Rechtschreibprüfung noch Autokorrektur.
- **Neue Code-Datei:** „Datei › Neue Code-Datei …“ fragt im Speichern-Dialog nach Ort und Namen, legt die leere Datei an und öffnet sie.
- **Leistung:**
  - Der Kaltstart bleibt unverändert, weil CodeMirror erst mit dem ersten Code-Tab geladen wird.
  - Tippen in einer Code-Datei mit 10 000 Zeilen: 95 % der Eingaben ≤ 50 ms (Abschnitt 6).
- **Barrierefreiheit:**
  - Die Tastatur bleibt nicht gefangen: `Esc`, dann `Tab` verlässt den Editor.
  - Der Editor hat eine Bezeichnung für Screenreader.
  - Kontrast der Syntaxfarben ≥ 4,5 : 1 in hellem und dunklem Design.

## Abnahme Paket C (KI-Assistent)

- **Standardmäßig aus:** kein Befehl, kein Menüeintrag, kein Seitenbereich. Rust lehnt jeden KI-Befehl mit `AI_DISABLED` ab (außer Lesen und Setzen des Schalters).
- **Einstellungen › KI-Assistent:**
  - Schalter „Cloud-KI erlauben“ mit Erklärung: Was geht wohin? Wer trägt die Kosten? Wessen Bedingungen gelten?
  - Anbieter: Claude (Anthropic), ChatGPT (OpenAI), Gemini (Google).
  - Schlüssel speichern und entfernen; der Schlüssel liegt im Schlüsselbund des Systems.
  - Modell: Liste beim Anbieter laden (mit Zustimmung) oder eingeben.
- **Seitenbereich** (`Ctrl + Shift + A`):
  - Eine Frage stellen.
  - Wahlweise den markierten Text oder das aktive Dokument mitsenden.
- **Vorschau mit Zustimmung:** „Senden“ öffnet eine Vorschau. Sie zeigt:
  - Anbieter, Adresse und Modell;
  - alle Nachrichten, die übertragen werden;
  - eine technische Ansicht mit Kopfzeilen (Schlüssel verdeckt) und dem JSON.

  Erst „Senden“ in der Vorschau schickt genau diese Bytes. Ein Rust-Test prüft das am Testserver.

- **Antwort:**
  - Die Antwort erscheint im Seitenbereich und lässt sich kopieren oder am Cursor einfügen.
  - Eine laufende Anfrage lässt sich abbrechen.
  - Fehler werden verständlich gemeldet: Schlüssel ungültig, Limit erreicht, Modell unbekannt, keine Verbindung, Anfrage abgelehnt, Antwort abgeschnitten.
- **Nichts wird gespeichert:** Die Unterhaltung liegt nur im Arbeitsspeicher. „Neue Unterhaltung“ und das Programmende löschen sie.
- **Der Schlüssel bleibt verborgen:** Er steht nie in der Oberfläche, im Protokoll, in `settings.json` oder im Export der Einstellungen.
- **Netzwerktest:**
  - Er bleibt streng. Die E2E-Tests schicken KI-Anfragen an einen Testserver auf 127.0.0.1.
  - Release-Builds kennen keine Umleitung.

## Abnahme der Phase

- Neue Abhängigkeiten in `docs/dependencies.md` mit Zweck, Version und Lizenz. `THIRD-PARTY-LICENSES` ist neu erzeugt.
- Keine Migration der Bibliothek.
- Alle Prüfungen lokal und in CI grün.
- Bericht `docs/bericht-phase-23.md`, danach Stopp.
