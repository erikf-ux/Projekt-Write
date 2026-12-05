# ADR 0037 – Ansichts-Tabs in der Sitzung, Menü „Bibliothek“, Hinweis zur Datenbankprüfung

- Status: angenommen
- Datum: 5. Dezember 2026
- Ändert: ADR 0019 (Nachtrag „Ansichts-Tabs“), ADR 0020 (Entscheidung 14, Hintergrundprüfung)
- Ergänzt: ADR 0016 (Stufe 1 „Sitzung“), ADR 0036 (Tabs beim Start)

## Kontext

Drei offene Punkte aus `docs/status.md` (Phase 17, `docs/plan-phase-17.md`):

- Scheitert die Prüfung der ganzen Datenbank im Hintergrund auch nach dem Neuaufbau des Suchindex, steht das nur im Protokoll (ADR 0020, Entscheidung 14). Der Nutzer erfährt nichts davon.
- Die Sitzung stellt Galerie, Mesh und Medien-Tabs nicht wieder her (ADR 0019, Nachträge). Wer mit einer PDF neben dem Manuskript arbeitet, öffnet sie nach jedem Start neu.
- Die Befehle der Phase 7 (Dokumente verwalten, Subnetze) und die Medienbefehle stehen nur in Befehlspalette und Kontextmenüs, nicht in der Menüleiste.

## Entscheidung

1. **Ergebnis der Prüfung abfragbar:** Der neue Befehl `library_database_check` nennt den Stand der Hintergrundprüfung (`pending`, `passed`, `repairedSearchIndex`, `failed`). Die Oberfläche fragt 12 s nach dem Öffnen der Bibliothek, danach alle 5 s, höchstens 10 Minuten lang.
   - `failed`: Fehlerhinweis mit der Schaltfläche „Aus Backup wiederherstellen …“ (der bestehende Ablauf aus ADR 0021).
   - `repairedSearchIndex`: Hinweis, dass der Suchindex neu aufgebaut wurde.
   - `passed`: kein Hinweis.
2. **Ansichts-Tabs in der Sitzung:** `settings.json` speichert in `session` neben Dokumenten und externen Dateien auch die Arten `gallery`, `mesh` und `media` (mit der ID des Mediums und, bei PDFs, der angezeigten Seite). Beim Start fallen Medien weg, die gelöscht oder unbekannt sind. Eine Medien-ID muss eine UUID sein; Seite 0 oder mehr Seiten als erlaubt sind ungültig.
3. **Aufbau beim ersten Anzeigen:** Wie Dokument-Tabs (ADR 0036) bauen Galerie, Mesh und Medien ihren Inhalt erst, wenn der Tab das erste Mal sichtbar wird. Eine PDF springt dann auf die gespeicherte Seite.
4. **Menü „Bibliothek“** hinter „Ansicht“:
   - Neues Rich-Text-Dokument;
   - Umbenennen, Kopieren, Verschieben, Zuordnen, Tags, Favorit, Archivieren, Aus dem Archiv holen;
   - Version speichern, Versionen;
   - In den Papierkorb;
   - Neues Subnetz;
   - Galerie, Medien importieren, Ordner importieren.

   „Mesh öffnen“ steht im Menü „Ansicht“. Die Texte sind die der Befehlspalette. Ein Eintrag ist genau dann aktiv, wenn die Befehlspalette den Befehl anbietet. „Aus dem Archiv holen“ ist dazugekommen, damit ein archiviertes Dokument im Menü nicht ohne Gegenstück bleibt.

5. **Menüzustand:** Die Oberfläche meldet den Zustand der Einträge, sobald sich ein Store ändert, von dem ein Befehl abhängt. Neu dabei sind Medien (Import läuft), Backup (läuft) und Struktur (Zuordnen braucht ein Subnetz).

## Folgen

- Ältere App-Stände können eine Sitzung mit den neuen Tab-Arten nicht lesen. Sie verwerfen sie, wie jede ungültige Sitzung, und starten ohne Tabs. `.pwrite`, Markdown und `.pwsettings` bleiben unverändert.
- Ein Hinweis zur Datenbankprüfung erscheint frühestens 12 s nach dem Öffnen. Endet die Prüfung nicht binnen 10 Minuten, fragt die Oberfläche nicht weiter; das Protokoll hält das Ergebnis wie bisher fest.
- Native Menüklicks sind in CI nicht bedienbar. Geprüft sind die Einträge und ihre Texte (Rust), der Weg Menü → Befehl (Rust) und welche Einträge die Oberfläche aktiv meldet (Vitest).
