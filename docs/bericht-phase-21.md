# Bericht Phase 21 – Start unter Linux

Stand: 22. Dezember 2026. Zweig `claude/project-write-phase-1-6sh7n2`.

- **Anlass:** Nach der Freigabe von Phase 20 hat der Auftraggeber „Linux start (F-68)“ gewählt. Der Kaltstart mit der Referenzbibliothek dauerte unter Linux in CI seit Lauf 142 3,0–3,5 s statt rund 2 s. Plan in `docs/plan-phase-21.md`, Entscheidung in ADR 0041.
- **Arbeitsweise:** ohne parallele Agenten.
- **Keine neue Abhängigkeit, keine Migration.**

## Ergebnis in Kürze

- Unter Linux startet die App in CI mit der Referenzbibliothek jetzt in **1,70 s** (Ziel ≤ 2 s; Lauf 144: 2,71 s, Lauf 142: 3,50 s).
- Eine einzelne Ursache für den Sprung ab Lauf 142 gibt es nicht. Zwischen Lauf 141 und 142 hat sich am Code der Oberfläche nichts geändert. Die Kaltstarts schwanken zwischen CI-Läufen ohne passende Codeänderung stark, unter Windows um bis zu 1,5 s.
- Die neuen Zeitmarken zeigen, wo die Zeit liegt: Am längsten dauert das Laden des Baums. Diese Etappe ist jetzt schneller.
- Unterwegs gefunden und behoben: **F-69** (das Zusammenführen aus Phase 20 schrieb den ganzen Suchindex nach jeder Änderung neu) und **F-70** (veraltete Suchtreffer; Ursache des roten Linux-Laufs 144).

## Was wurde implementiert?

| Teil                                | Inhalt                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zeitmarken der Oberfläche           | Die Oberfläche setzt beim Start zwei weitere Marken: Baum geladen und Tabs zurück. Der E2E-Test gibt sie mit dem Kaltstart aus, zusammen mit der Marke für den Explorer: „tree from …, Explorer from …, tabs from …“.                                                                                                                                                            |
| Baum schneller laden (F-68)         | `structure_state` liest Subnetze und Tags aller Elemente gruppiert aus der Datenbank (`group_concat` mit Reihenfolge): in der Referenzbibliothek 14 300 statt 47 200 Zeilen. Die Reihenfolge bleibt dieselbe: das primäre Subnetz zuerst, dann die übrigen nach Alter; Tags in der Reihenfolge, in der sie vergeben wurden. Der Befehl braucht in Rust 150–190 statt 390–450 ms. |
| Zusammenführen nach Wachstum (F-69) | Nach jedem Zusammenführen merkt sich die App die belegte Größe der Datenbank (`search.usedBytesAfterMerge`, interner Zustand). Der Hintergrundauftrag führt erst wieder zusammen, wenn sie um ein Zehntel gewachsen ist, mindestens um 8 MiB. Die Prüfung liest nur den Kopf der Datenbank (ADR 0041).                                                                           |
| Generator Version 5                 | Der Generator hält das Zusammenführen im Hintergrund an, führt am Ende über denselben Weg wie die App zusammen und merkt sich die Größe. Das erste Öffnen schreibt den Index nicht noch einmal neu. Der Fingerabdruck lässt den neuen Schlüssel aus.                                                                                                                             |
| Veraltete Suchtreffer (F-70)        | Lief eine Auffrischung der Suche (etwa nachdem der Text eines PDFs gelesen war), während der Nutzer schon einen neuen Text tippte, erschienen kurz die Treffer des alten Texts. Antworten zu einem alten Suchtext werden jetzt verworfen, sobald sich der Text ändert.                                                                                                           |

## Messung

Etappen des Kaltstarts mit der Referenzbibliothek in CI. Zeitpunkte ab Prozessstart; „Baum“ = vom Beginn des Öffnens in der Oberfläche bis zum geladenen Baum.

| Lauf, System | Kaltstart   | Seite lädt  | Öffnen in der Oberfläche | Baum        | Tabs zurück | Rust öffnet |
| ------------ | ----------- | ----------- | ------------------------ | ----------- | ----------- | ----------- |
| 144, Linux   | 2,71 s      | 0,71 s      | 1,13 s                   | 1,25 s      | 2,66 s      | 356 ms      |
| 145, Linux   | **1,70 s**  | 0,52 s      | 0,80 s                   | **0,68 s**  | 1,64 s      | 268 ms      |
| 144, Windows | 3,26–3,40 s | 0,42 s      | 1,55–1,60 s              | 1,40–1,74 s | 3,23–3,37 s | 542–573 ms  |
| 145, Windows | 3,17 s      | 0,41–0,45 s | 1,57–1,64 s              | 1,20–1,54 s | 3,14 s      | 567–595 ms  |

Explorer nach Neuladen: Linux 493–660 ms (Lauf 144: 841–1 105 ms), Windows 815–1 226 ms. Galerie, zweiter Durchgang (95 %): Linux 30 ms, Windows 17 ms. Tippen im großen Dokument (95 %): Linux 31 ms, Windows 20–21 ms. Alle Ziele des Netzes erreicht.

Im Container (Debug-Build wie in E2E, Referenzbibliothek):

| Messung                               | vorher     | nachher     |
| ------------------------------------- | ---------- | ----------- |
| `structure_state` in Rust (ohne JSON) | 390–450 ms | 145–190 ms  |
| `documents_list` in Rust (ohne JSON)  | 175–230 ms | unverändert |
| Etappe „Baum“ im E2E-Kaltstart        | 1,0 s      | 0,64–0,82 s |
| Kaltstart                             | 2,31 s     | 1,75–2,25 s |

F-69, Zusammenführen nach dem ersten Öffnen der frischen Referenzbibliothek: vorher 114 Schritte (2,2 s Release; 191 Schritte, 4,3 s im Debug-Build, mitten in den Lasttests), nachher keiner. Es kamen nur die Texte von 387 Office-Dateien dazu; die Datenbank wächst dadurch nicht um ein Zehntel.

## Welche Tests wurden durchgeführt?

- `npm run check`: Typprüfung, ESLint, Prettier, 1 002 Vitest-Tests (neu: Antwort einer Auffrischung wird verworfen, wenn sich der Text ändert; der Test schlägt ohne die Korrektur fehl).
- Rust: rustfmt, Clippy mit und ohne `--features e2e`, 698 Tests. Neu:
  - `the_background_merge_waits_for_growth`: Schwellen von `merge_due`, Größe gemerkt, kein Zusammenführen nach wenigen Bearbeitungen, wieder eines ohne gemerkte Größe.
  - `all_elements_match_each_element`: Die gruppierte Abfrage stimmt mit der Abfrage je Element überein (mehrere Subnetze, primäres nicht das älteste, Tags in Vergabereihenfolge).
- Referenzbibliothek: Generator-Test (3 Tests) mit Version 5.
- Lizenzliste neu erzeugt: unverändert.
- E2E lokal (Linux): 24 Specs mit Netzwerkaufzeichnung, keine Verbindung nach außen. Einzelne Wiederholungen der Referenz- und Such-Specs.
- CI-Lauf 145: alle acht Jobs grün, beide Netzwerktests sauber.

## Was konnte nicht getestet werden und warum?

- macOS: weiterhin zurückgestellt.
- Den Sprung ab Lauf 142 kann ich nicht einer Änderung zuordnen: Die alten Läufe hatten die neuen Zeitmarken noch nicht, und die CI-Rechner schwanken stark.

## Offene Fehler

- **F-68 (Windows):** Unter Linux ist das Ziel erreicht, unter Windows nicht (3,17 s). Zwei Etappen fallen auf:
  - Vom Laden der Seite bis zum Beginn des Öffnens in der Oberfläche vergehen unter Windows 1,15 s, unter Linux 0,28 s. Dieselbe Oberfläche braucht unter WebView2 also deutlich länger bis zum ersten Befehl.
  - Das Laden des Baums dauert 1,2–1,5 s. Hier bleiben `documents_list` (10 000 Zeilen mit 12 Spalten) und das Übertragen von rund 5,5 MB JSON.

  Ein Vorschlag für eine Folgephase.

- **Galerie lokal:** Im Container lag der zweite Galerie-Durchgang in fünf Läufen bei 48–57 ms (Grenze 50 ms), in CI bei 30 ms (Linux) und 17 ms (Windows). Die Prüfung der Datenbank im Hintergrund überschneidet sich nicht mit der Messung (mit Zeitstempeln geprüft). Ich halte das für die Last im Container; schon vor dieser Phase lag der Wert dort genau auf 50 ms.

## Gefundene Widersprüche und Abweichungen

- **ADR 0040, Entscheidung 2, war fehlerhaft:** FTS5 `merge` mit negativer Seitenzahl führt alle Segmente zu einem zusammen, also schreibt er den ganzen Index neu, sobald es ein neues Segment gibt. Ich hatte das in Phase 20 nur an einer stark bearbeiteten Bibliothek gemessen, wo sich das lohnt. ADR 0041 ändert die Entscheidung.
- **Fingerabdruck des Generators:** Er öffnet die Datenbank im Rollback-Modus und hinterlässt sie im Journal-Modus `delete`. Die App stellt beim ersten Öffnen auf WAL um. In CI kostet das 5–9 ms, im Container nach einer frischen Kopie bis zu 1 s (kalter Seitencache). Ich habe es nicht geändert.

## Entscheidungen (ADR)

- **ADR 0041:** Suchindex nur nach Wachstum der Datenbank zusammenführen; Generator Version 5. Ändert ADR 0040, Entscheidung 2.

## CI

| Lauf | Commit    | Ergebnis                                                                                   |
| ---- | --------- | ------------------------------------------------------------------------------------------ |
| 144  | `bb99e23` | Linux rot: E2E-Test der Suche (F-70); Windows und alle übrigen Jobs grün; erste Zeitmarken |
| 145  | `89cb4c3` | alle acht Jobs grün; Kaltstart Linux 1,70 s, Windows 3,17 s                                |

## Nächster Schritt

Phase 21 ist fertig. Ich warte auf die Freigabe. Vorschlag für danach: den Start unter Windows angehen (F-68, Windows), zuerst die 1,15 s zwischen Laden der Seite und erstem Befehl, dann `documents_list` und die Größe der Antworten beim Laden des Baums.

Vom Auftraggeber am 22. Dezember 2026 freigegeben.
