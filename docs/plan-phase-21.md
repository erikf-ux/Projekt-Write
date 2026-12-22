# Plan Phase 21 – Start unter Linux (F-68)

Stand: 22. Dezember 2026. Vom Auftraggeber nach der Freigabe von Phase 20 gewählt („Linux start (F-68)“).

## Ziel

Herausfinden, warum der Kaltstart mit der Referenzbibliothek unter Linux in CI seit Lauf 142 länger dauert (3,0–3,5 statt 1,8–2,4 s), und die Ursache beheben, soweit sie in der App liegt.

## Erste Befunde

Werte aus CI unter Linux (Kaltstart mit der Referenzbibliothek; „Oberfläche“ = vom Beginn des Öffnens in der Oberfläche bis zur Eingabe):

| Lauf          | Kaltstart   | davon Oberfläche | Explorer nach Neuladen |
| ------------- | ----------- | ---------------- | ---------------------- |
| 133, 134, 136 | 1,79–1,84 s | 0,97–0,99 s      | –                      |
| 140           | 2,37 s      | 1,27 s           | 623–778 ms             |
| 141           | 2,07 s      | 0,97 s           | 639–771 ms             |
| 142           | 3,50 s      | 1,69 s           | 875–956 ms             |
| 143           | 3,00 s      | 1,68 s           | 832–1 143 ms           |

- Runner-Image und WebKitGTK sind in allen Läufen gleich (Image 20261111.635, WebKitGTK 2.52.6). Unter Windows gibt es keinen solchen Sprung.
- Rust braucht für das Öffnen in CI 0,42–0,70 s. Der Zuwachs liegt in der Oberfläche, und das Neuladen des Explorers und die Galerie sind ebenfalls langsamer. Es arbeitet also etwas mit.
- **F-69 (neu, aus Phase 20):** Das Zusammenführen im Hintergrund schreibt den ganzen Suchindex neu, sobald sich irgendetwas geändert hat. FTS5 `merge` mit negativer Seitenzahl führt alle Segmente zu einem zusammen. Nach dem ersten Öffnen der frischen Referenzbibliothek waren das 114 Schritte (2,2 s Release), im Debug-Build 191 Schritte in 4,3 s, mitten in den Lasttests. Weil die App die Texte der PDFs nach und nach liest, wiederholt sich das alle 10 Minuten. Das kostet Rechenzeit, schreibt jedes Mal rund 240 MB und erklärt die langsamere Galerie (lokal einmal 53 ms über der Grenze von 50 ms).
- Beim gemessenen Kaltstart läuft das Zusammenführen noch nicht (erst 30 s nach dem Öffnen). Was die Oberfläche beim Start aufhält, ist damit noch nicht geklärt.

## Pakete

| Paket | Inhalt                                                                                                                                                                                                                                                                   |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A     | Zeitmarken der Oberfläche beim Öffnen: Baum geladen, Explorer steht, Tabs zurück. Der E2E-Test gibt sie mit dem Kaltstart aus, damit CI zeigt, welche Etappe wächst.                                                                                                     |
| B     | F-69: Zusammenführen nur nach Wachstum. Die App merkt sich die belegte Größe der Datenbank nach dem letzten Zusammenführen und führt erst wieder zusammen, wenn sie um ein Zehntel (mindestens 8 MiB) gewachsen ist. Generator Version 5 hält die Größe fest (ADR 0041). |
| C     | CI-Lauf mit A und B; je nach Ergebnis die Ursache beim Start beheben oder sie mit Messwerten berichten.                                                                                                                                                                  |
| D     | Prüfungen, E2E, CI, Doku, Bericht, Stopp.                                                                                                                                                                                                                                |

## Abnahme

- Keine neue Abhängigkeit, keine Migration.
- Das Zusammenführen schreibt den Index nicht mehr nach jeder Änderung neu.
- Alle Prüfungen lokal und in CI grün, Bericht `docs/bericht-phase-21.md`, danach Stopp.

## Stand nach CI-Lauf 144

- Die neuen Zeitmarken zeigen unter Linux und Windows dieselbe größte Etappe: das Laden des Baums (Dokumente, Subnetze, Tags), unter Linux 1,25 s, unter Windows 1,4–1,7 s. Rust öffnet die Bibliothek in 0,36–0,57 s.
- Zwischen Lauf 141 und 142 hat sich am Code der Oberfläche nichts geändert. Die Kaltstarts unter Windows schwanken zwischen den Läufen 142, 143 und 144 um bis zu 1,5 s, ohne passende Codeänderung. Ein großer Teil von F-68 ist damit Schwankung der CI-Rechner.
- Unabhängig davon ist das Laden des Baums schneller geworden: Die Datenbank fasst Subnetze und Tags aller Elemente zusammen. Statt 47 000 werden 15 000 Zeilen gelesen; der Befehl braucht in Rust 150–190 statt rund 400 ms. Lokal dauert die Etappe jetzt 0,64–0,82 statt 1,0 s.
- Lauf 144 schlug unter Linux im E2E-Test der Suche fehl: Treffer des alten Suchtexts erschienen unter dem neuen (F-70). Behoben.
