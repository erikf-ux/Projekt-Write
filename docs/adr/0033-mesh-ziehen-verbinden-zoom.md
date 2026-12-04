# ADR 0033 – Mesh: Ziehen ohne Physik, Verbinden mit Strg, Zwei-Finger-Zoom

- Status: angenommen
- Datum: 4. Dezember 2026
- Phase: 16
- Ergänzt: ADR 0029 (Mesh als ein Netz mit Physik)

## Kontext

Rückmeldung des Auftraggebers nach dem Test von Phase 15 (`docs/plan-phase-16.md`):

- Beim Verschieben bewegen sich umliegende Dateien mit. Nur die gezogene Datei (oder die ausgewählten) soll sich bewegen.
- Wird eine Datei an ein Subnetz geheftet, soll ihre Farbe sofort passen.
- Eine Datei soll sich mit `Strg` und Ziehen auf eine andere Datei verbinden lassen; „Verbinden“ in der Seitenleiste bleibt.
- Das Zusammenziehen mit zwei Fingern wird oft nicht erkannt und zoomt zu wenig. Gewünscht: zuverlässig, flüssig, deutlich stärker, auf die Finger zentriert.

Ursachen im Stand von Phase 15:

- **Mitziehen:** Ziehen heizte die Physik auf (`alphaTarget 0.3`, wie d3-force). Die Federn zogen die Nachbarn mit.
- **Neue Linien:** Eine neue Verbindung oder Zuordnung heizte die Physik ebenfalls auf (`alpha 0.3`), und das ganze Netz bewegte sich.
- **Farbe:** Ablegen auf einem Subnetz fügte eine Zuordnung hinzu. Die Farbe kommt aber vom primären Subnetz; war die Datei schon in einem anderen, blieb dessen Farbe.
- **Verbinden:** Verbinden durch Ziehen ging nur mit `Alt`. Unter Linux nehmen viele Fenstermanager `Alt + Ziehen` für sich.
- **Zoom:**
  - Ein Zusammenziehen auf dem Touchpad zoomte genau im Maß der Finger (`exp(-deltaY/100)`).
  - Ein Wischen mit zwei Fingern zoomte nur schwach (`0,002` je Pixel). Erkennt Windows eine Geste als Wischen statt als Zusammenziehen, zoomte das Mesh kaum.
  - Über der Minikarte und den Zoomknöpfen zoomte nichts.
  - Die PDF-Ansicht sprang je Ereignis eine ganze Zoomstufe.

## Entscheidung

1. **Ziehen ohne Physik:**
   - Beginnt ein Ziehen, hält die Physik an (Nachricht `hold`); sonst bewegt sich nichts.
   - Gehört der gezogene Knoten zu einer Auswahl von mehreren, bewegen sich alle ausgewählten gleich weit.
   - Losgelassen bleiben sie fixiert, wo sie liegen. Ein Schritt in Rückgängig stellt alle zurück.
   - Positionen, die die Physik vor dem Anhalten noch schickt, überschreiben die gezogenen Knoten nicht.
2. **Neue Linien ohne Bewegung:** Eine neue Verbindung, Zuordnung oder ein neuer Verweis erscheint als Linie zwischen den Knoten, wo sie stehen (`alpha 0`). „Neu anordnen“ (`L`) ordnet wie bisher neu.
3. **Ablegen auf einem Subnetz:**
   - Die Datei wird Mitglied des Subnetzes, und es wird ihr primäres Subnetz; die anderen Zuordnungen bleiben.
   - Die Farbe des Subnetzes übernimmt sie sofort, noch vor dem Neuladen.
   - Sie liegt danach neben dem Subnetz, nicht darauf, und ist dort fixiert.
4. **Verbinden durch Ziehen:** mit `Strg` (unter macOS `Cmd`); `Alt` und „Verbinden“ in der Seitenleiste bleiben. Beim Ziehen zeigt eine Linie zum Zeiger, wohin verbunden wird. Keiner der beiden Knoten bewegt sich.
5. **Zoom mit Mausrad und Touchpad:**
   - **Zusammenziehen** (`Strg`-Rad mit kleinen Schritten): dreimal so stark wie die Finger.
   - **Wischen mit zwei Fingern:** dreimal so stark wie in Phase 15.
   - **Rastung eines Mausrads** (ab 50 px), auch mit `Strg`: wie bisher etwa 22 % je Rastung.
   - **Grenze:** höchstens eine Verdopplung je Ereignis.
   - **Anker:** Gezoomt wird um den Zeiger, auf der ganzen Fläche des Mesh, auch über Minikarte und Knöpfen.
6. **Zoomstärke einstellbar:**
   - Das Zusammenziehen auf einem echten Windows-Touchpad lässt sich hier nicht messen. Damit die Stärke ohne neue Version passt, gibt es die Einstellung `zoomSpeed` (0,25 bis 4, Standard 1) unter Einstellungen › Allgemein.
   - Sie gilt für Mesh und PDF-Ansicht und reist in `.pwsettings` mit.
7. **PDF-Ansicht:**
   - Zusammenziehen und `Strg`-Rad zoomen stufenlos zwischen 25 % und 400 %, nicht mehr in festen Stufen.
   - Während der Geste skaliert CSS die Seite um den Zeiger. 160 ms nach dem letzten Schritt zeichnet PDF.js sie in der neuen Größe, und der Punkt unter dem Zeiger bleibt, wo er war.

## Folgen

- Das Netz bewegt sich nur noch bei „Neu anordnen“, beim ersten Aufbau und wenn Knoten hinzukommen oder wegfallen.
- Für E2E-Tests gibt die Zeichenfläche neben dem Zoom (`data-zoom`) jetzt auch die Verschiebung der Ansicht aus (`data-view-x`, `data-view-y`).
- Ob das Zusammenziehen auf dem Touchpad des Auftraggebers jetzt zuverlässig und stark genug ist, zeigt erst sein Test. Die Zoomstärke lässt sich ohne neue Version anpassen.
