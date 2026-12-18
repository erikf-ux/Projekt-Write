# Plan Phase 20 – Start und Suchindex

Stand: 18. Dezember 2026. Vom Auftraggeber nach der Freigabe von Phase 19 gewählt („Start and index“).

## Ziel

Zwei offene Befunde aus Phase 19:

- **F-67:** Unter Windows in CI startet die App mit der Referenzbibliothek in 4,2 s statt 2,7 s (Lauf 140). Die Ursache ist nicht gemessen.
- **F-66:** Der Suchindex wächst mit jeder Bearbeitung, weil FTS5 gelöschte Einträge erst beim Zusammenführen der Segmente freigibt. In der Referenzbibliothek sind es nach 7 601 Bearbeitungen 178 MB mehr (421 statt 243 MB).

Entscheidungen in ADR 0040.

## Erste Messung (Container, Release, Kopie der Referenzbibliothek)

| Schritt beim Öffnen              | Zeit       |
| -------------------------------- | ---------- |
| Ordner, Sperre, `tmp/`           | 0 ms       |
| Datenbank öffnen                 | 2–3 ms     |
| Prüfung je Tabelle und Migration | 530–580 ms |
| Medienordner vergleichen         | 44–50 ms   |
| Dokumentordner vergleichen       | 32–39 ms   |
| Fehlende Texte im Suchindex      | 15–17 ms   |
| Aufräumen (Papierkorb, Historie) | 70–85 ms   |

Die Prüfung je Tabelle dominiert. Zwei Drittel davon entfallen auf die Schattentabellen von FTS5 (Python: 265 von 416 ms). Nach dem Zusammenführen des Index sind es 187 von 337 ms.

Gegen das Wachstum habe ich drei Wege an einer Kopie verglichen (3 000 Bearbeitungen):

| Weg                                 | Speichern (Median / 95 %) | Index danach | Aufwand                                 |
| ----------------------------------- | ------------------------- | ------------ | --------------------------------------- |
| nichts (heute)                      | 0,8 / 8,9 ms              | +46 MB       | –                                       |
| `secure-delete`                     | 68 / 132 ms               | +7 MB        | jedes Speichern 85-mal langsamer        |
| `merge` in Schritten von 500 Seiten | 0,8 / 8,3 ms              | +0,5 MB      | 116 Schritte von ~21 ms, zusammen 1,8 s |
| `optimize` am Stück                 | –                         | wie `merge`  | 2,2 s Schreibsperre am Stück            |

## Pakete

| Paket | Inhalt                                                                                                                                                                                                                                    |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Plan und ADR 0040.                                                                                                                                                                                                                        |
| B     | F-67: Zeitmarken der Schritte beim Öffnen im Protokoll; der E2E-Test der Referenzbibliothek gibt sie mit den Messwerten aus, damit CI unter Windows zeigt, welcher Schritt die Zeit kostet.                                               |
| C     | F-66: Die App führt den Suchindex im Hintergrund in kurzen Schritten zusammen (30 s nach dem Öffnen, danach alle 10 Minuten). Der Generator (Version 4) führt am Ende ebenso zusammen und nennt die Größe vorher und nachher. Rust-Tests. |
| D     | Prüfungen, E2E, CI, Doku, Bericht, Stopp. Zeigt CI unter Windows, dass die Prüfung der Schattentabellen die Zeit kostet, lege ich dem Auftraggeber vor, sie aus der Prüfung beim Start zu nehmen (Änderung an ADR 0020, Punkt 14).        |

## Abnahme

- Keine neue Abhängigkeit, keine Migration.
- Speichern bleibt so schnell wie vorher; ein Schritt des Zusammenführens hält ein Speichern höchstens kurz auf.
- Die Bibliothek bleibt reproduzierbar (der Fingerabdruck enthält den Suchindex nicht).
- Alle Prüfungen lokal und in CI grün, Bericht `docs/bericht-phase-20.md`, danach Stopp.
