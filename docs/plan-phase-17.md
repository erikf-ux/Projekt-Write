# Plan Phase 17 – Offene Punkte aus dem Code

Stand: 5. Dezember 2026. Freigegeben vom Auftraggeber („Setze mit dem coden fort“), nach Phase 16 und dem schnelleren Start mit Tabs (ADR 0036).

## Auswahl

Aus `docs/status.md`, „Offene Aufgaben › Später“, die Punkte, die sich im Code umsetzen lassen. Die übrigen brauchen echte Geräte (Handtests, Referenzgerät) oder warten auf fremde Versionen (SQLx, TypeScript 7, WebdriverIO 10).

| Paket | Offener Punkt                                                                                                                                | Umsetzung                                                                                                                                                                                                                                                                                                                       |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A     | Scheitert die Prüfung der ganzen Datenbank im Hintergrund, steht das nur im Protokoll.                                                       | Befehl `library_database_check` mit dem Ergebnis. Die Oberfläche fragt nach der Prüfung (10 s nach dem Öffnen) und zeigt: bei einem Fehler einen Hinweis mit „Aus Backup wiederherstellen …“; wenn der Suchindex neu aufgebaut werden musste, einen Hinweis dazu.                                                                |
| B     | Galerie- und Medien-Tabs stellt die Sitzung nicht wieder her (ADR 0019).                                                                     | Die Sitzung speichert und öffnet auch Galerie, Mesh und Medien (mit Seite). Medien, die gelöscht sind, fallen weg. Wie Dokument-Tabs (ADR 0036) bauen diese Tabs ihren Inhalt erst beim ersten Anzeigen auf.                                                                                                                    |
| C     | Die Befehle der Phase 7 (Dokumente verwalten, Subnetze) und die Medienbefehle stehen nur in Befehlspalette und Kontextmenüs, nicht im nativen Menü. | Neues Menü „Bibliothek“: neues Rich-Text-Dokument, Umbenennen, Kopieren, Verschieben, Zuordnen, Tags, Favorit, Archivieren, Version speichern, Versionen, Löschen; neues Subnetz; Galerie, Medien importieren, Ordner importieren. Im Menü „Ansicht“: Mesh. Verfügbarkeit wie in der Befehlspalette. |

## Abnahme

- Vitest, Rust-Tests und E2E für jedes Paket; die ganze Suite mit Netzwerktest grün; CI auf Windows und Linux grün.
- Oberflächentexte auf Deutsch und Englisch.
- `.pwrite`, Markdown und `.pwsettings` bleiben unverändert. `settings.json` bekommt neue Tab-Arten in `session`; ältere App-Stände verwerfen eine Sitzung, die sie nicht lesen können (wie bisher bei ungültigen Sitzungen), und starten ohne Tabs.
- Bericht `docs/bericht-phase-17.md`, danach Stopp.
