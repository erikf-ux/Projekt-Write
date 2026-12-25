# ADR 0043 – Autokorrektur: klein geschriebene Substantive

- Status: angenommen; ergänzt durch ADR 0046
- Datum: 22. Dezember 2026
- Ändert: ADR 0025, Entscheidung 4; Abschnitt 14 des Masterprompts, Bedingungen 3 und 4 der Eindeutigkeitsregel

## Kontext

Der Auftraggeber meldete am 22. Dezember 2026: „wenn ich z.B. baum oder haus oder ähnliche kurze wörter schreibe werden diese nicht korrigiert“ (F-72).

Die Ursache liegt in Bedingung 3 der Eindeutigkeitsregel. Sie verlangt genau einen Kandidaten mit Abstand 1. Für `baum` gibt es aber mehrere: `Baum`, `Raum`, `Saum`, `Bau` und weitere. Die Regel hält das Wort deshalb für mehrdeutig und ändert nichts. Gemeint ist trotzdem klar `Baum`: Das Wort ist richtig, ihm fehlt nur der große Anfangsbuchstabe.

Drei Buchstaben lange Substantive wie `uhr`, `tür` oder `zug` scheitern schon vorher an Bedingung 4 (mindestens 4 Zeichen). Auch sie fallen unter die „ähnlichen kurzen Wörter“ der Meldung.

## Entscheidungen

1. **Fehlt nur der große Anfangsbuchstabe, ist der Fall eindeutig.** Steht ein Wort klein geschrieben in keinem Wörterbuch und ist es mit großem Anfangsbuchstaben richtig, ersetzt die Autokorrektur es durch diese Form. Andere Kandidaten mit Abstand 1 spielen dann keine Rolle. Diese Prüfung kommt vor der Suche nach Kandidaten.
2. **Mindestlänge 3 für diesen Fall.** Für alle anderen Fehler bleibt es bei 4 Zeichen. Zwei Buchstaben bleiben unverändert: Das sind oft Einheiten, Abkürzungen oder Teile von Namen.
3. **Die übrigen Bedingungen gelten unverändert.**
   - Ein klein geschriebenes Wort, das so richtig ist, bleibt stehen, etwa `schule` („ich schule“), `essen`, `weg` oder `aus`.
   - Code, Links, Zitate und anders ausgezeichnete Sprachabschnitte bleiben unberührt.
   - Wer die Korrektur mit `Ctrl + Z` zurücknimmt, lehnt sie ab; sie kommt dann nicht wieder.
   - Die Autokorrektur bleibt standardmäßig aus (D5).
4. **Die Oberfläche fragt ab 3 Zeichen.** Sie schickt jedes fertige Wort mit mindestens 3 Zeichen an Rust. Rust entscheidet. Ein richtiges Wort kostet nur die Nachschlage im Wörterbuch.

## Prüfung

- Alle 106 automatischen Korrekturen des Korpus aus Phase 12 bleiben gleich. Kein richtiges Wort aus `de-richtig.txt` wird geändert.
- Neuer Korpustest: Die 730 Substantive aus `de-richtig.txt` werden klein geschrieben geprüft. 691 werden zum Substantiv korrigiert. Die übrigen sind auch klein geschrieben richtig und bleiben stehen. Keines wird zu einem anderen Wort.
- Einzeltests für `baum`, `haus`, `uhr`, `tür`, `zug`, `tisch`, `stuhl`, `fenster` und `auto`, außerdem für Wörter, die klein richtig sind, und für `ei` (zu kurz).
- Der E2E-Test tippt `baum` und `uhr` und erwartet `Baum` und `Uhr`.

## Verworfen

- **Mindestlänge für alle Fälle auf 3 senken:** Für Tippfehler in kurzen Wörtern gibt es fast immer mehrere Kandidaten. Das bringt nichts und erhöht das Risiko falscher Korrekturen.
- **Den ersten Vorschlag von `spellbook` nehmen:** Die Vorschläge sind nicht reproduzierbar (ADR 0025).
- **Satzanfang groß schreiben:** Das ist eine eigene Regel der Sprachprüfung. Sie wird blau markiert, nicht automatisch geändert.
