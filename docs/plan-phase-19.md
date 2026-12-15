# Plan Phase 19 – Referenzbibliothek ergänzen

Stand: 15. Dezember 2026. Vom Auftraggeber nach der Freigabe von Phase 18 gewählt („Referenzbibliothek ergänzen“).

## Ziel

Die Referenzbibliothek (Abschnitt 6, ADR 0010) ist nach Generator-Version 2 in zwei Punkten unvollständig, die ADR 0010 offen benennt:

- Abschnitt 6 verlangt **30.000 bestätigte Verbindungen**. Die Bibliothek hat keine; das Mesh misst bisher 24.176 Linien aus Verweisen und Zugehörigkeiten (ADR 0029).
- **`.pwrite`-Dokumente** fehlen. Alle 10.000 Dokumente sind Markdown oder Reintext, obwohl Rich Text die Voreinstellung für neue Dokumente ist.

Dazu kommen **interne Links** zwischen Dokumenten (Phase 5): Die Bibliothek hat keine, die Verweise im Mesh stammen nur von Medien im Text.

Danach misst die Referenzbibliothek das, was Abschnitt 6 beschreibt. Entscheidungen in ADR 0039.

## Pakete

| Paket | Inhalt                                                                                                                                                                                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Plan und ADR 0039.                                                                                                                                                                                                                                                                                                                                |
| B     | Generator Version 3: ein Fünftel der Dokumente als `.pwrite` mit allen Knoten und Marks des Formats Version 4, interne Links in Markdown und `.pwrite`, 30.000 bestätigte Verbindungen über den Weg der App. Fingerabdruck mit Links und Verbindungen. Rust-Tests; eine Vitest-Prüfung, dass der erzeugte Rich Text zum Schema des Editors passt. |
| C     | Messung mit der vollen Bibliothek (Dauer, Größe, Linien im Mesh), E2E: Mesh, Kaltstart, Suche, Speicher, ein `.pwrite`-Dokument der Referenzbibliothek öffnen und darin tippen. Prüfungen, CI, Doku, Bericht, Stopp.                                                                                                                              |

## Abnahme

- Die Bibliothek bleibt reproduzierbar (`--check`, CI Linux volle Größe, Windows 1.000 Dokumente).
- Keine neue Abhängigkeit, keine Migration, keine Änderung an der App.
- Die E2E-Messungen mit der Referenzbibliothek laufen mit den neuen Linien. Verfehlt das Mesh dann das Ziel aus Abschnitt 6 (30 Bilder pro Sekunde), passe ich keine Grenze an, sondern berichte und halte an.
- Alle Prüfungen lokal und in CI grün, Bericht `docs/bericht-phase-19.md`, danach Stopp.
