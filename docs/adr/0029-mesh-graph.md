# ADR 0029 – Mesh als ein Netz mit Physik: Canvas-Zeichner, Kräftelayout, Zoomen mit zwei Fingern

- Status: angenommen
- Datum: 24. November 2026
- Phase: 15 (Paket M)
- Löst ab: ADR 0022, Entscheidungen 1, 4, 5, 6 und 9 (Renderer, Ansichten, Hüllen, ELK-Layout, d3-color). Verbindungen, Vorschläge und Lizenzen der übrigen Teile gelten weiter.

## Kontext

Rückmeldung des Auftraggebers nach dem ersten Test unter Windows (23. November 2026):

- Beim Klick auf ein Subnetz ändert sich der Zoom.
- Das Mesh wirkt nicht wie ein Wissensgraph mit Linien.
- Zoomen mit zwei Fingern funktioniert nur teilweise.

Entscheidung des Auftraggebers am selben Tag (`docs/plan-phase-15.md`): **ein einziges Netz mit Physik.** Alle Dokumente als Punkte, Verweise und Verbindungen als feine Linien, die Knoten ordnen sich selbst, Hover hebt die Nachbarn hervor, Subnetze erscheinen als Farben, kein Ansichtswechsel und damit kein Zoomsprung. ADR 0022 sah dafür einen neuen Zeichner hinter `renderer.ts` vor, weil React Flow den Zielwert aus Abschnitt 6 (30 Bilder pro Sekunde) mit 1.000 DOM-Knoten verfehlte.

### Warum der Zoom sprang

Ein Klick auf ein Subnetz öffnete die Subnet View. Jede neue Ansicht wurde mit `fitView` eingepasst (`MeshCanvas.tsx`, Phase 11). Der Zoom des Nutzers ging dabei verloren.

### Warum Zoomen mit zwei Fingern nur teilweise ging

WebView2 (Chromium) liefert ein Zusammenziehen auf dem Touchpad als `wheel`-Ereignisse mit `ctrlKey = true` und kleinen `deltaY`-Schritten. Der Maßstab der Geste ist dabei `exp(-deltaY / 100)`. Drei Ursachen kamen zusammen:

1. **Zu langsam außerhalb von macOS:** React Flow (`@xyflow/system` 0.0.83, `wheelDelta`) verzehnfacht die Schritte mit `ctrlKey` nur, wenn der User-Agent „Mac“ enthält. Unter Windows zoomte die Geste deshalb nur ein Zehntel so weit wie die Finger. Es wirkte, als greife sie kaum.
2. **An der Zoomgrenze zoomte die Seite:** d3-zoom (`wheeled`) bricht ab, ohne `preventDefault()` aufzurufen, wenn sich der Maßstab nicht mehr ändert. Bei `minZoom` und `maxZoom` ging das Ereignis deshalb an WebView2 zurück. Das Zusammenziehen dort ist eingeschaltet (`IsPinchZoomEnabled` ist in WebView2 standardmäßig an). Tauris `zoomHotkeysEnabled: false` schaltet nur `Strg + Mausrad` und die Tasten ab, nicht die Geste. Die ganze Oberfläche wurde dann vergrößert.
3. **Außerhalb der Zeichenfläche zoomte die Seite:** Begann die Geste über Werkzeugleiste, Minimap, Vorschlagsliste oder einem anderen Bereich, hat niemand das Ereignis abgefangen. Auch dann wurde die ganze Seite vergrößert.

Der Oberflächenzoom der App (`webview.set_zoom`, Abschnitt 11) war nicht die Ursache. Er ändert nur `devicePixelRatio`, und das berücksichtigt die Zeichenfläche jetzt.

## Optionen

### Zeichnen

| Option                             | Größe (min.)                         | Lizenz                           | Pflege | Leistung ohne GPU                                                                                               | CSP, eingefrorener Prototyp                                                         |
| ---------------------------------- | ------------------------------------ | -------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| React Flow behalten (DOM)          | ~180 KB mit d3                       | MIT, ISC, BSD-3                  | aktiv  | verfehlt: 1.000 Knoten 124–227 ms je Bild (ADR 0022)                                                            | braucht die Umschreibung von d3-color (ADR 0022, Punkt 9)                           |
| Sigma.js 3 + graphology            | ~150 KB                              | MIT                              | aktiv  | nur WebGL; ohne GPU Software-WebGL (SwiftShader unter Windows), unter WebKitGTK ohne GPU nicht sicher vorhanden | ForceAtlas2 im Worker startet aus einer Blob-URL; `worker-src 'self'` verbietet das |
| PixiJS 8                           | ~450 KB                              | MIT                              | aktiv  | WebGL oder WebGPU; den Canvas-Zeichner gibt es in Version 8 nicht mehr                                          | ohne Befund, aber groß für Punkte und Linien                                        |
| cosmos.gl (GPU-Kräfte)             | ~100 KB                              | MIT                              | aktiv  | braucht WebGL2 mit Fließkomma-Texturen                                                                          | ohne Befund                                                                         |
| **Eigener Zeichner auf Canvas 2D** | ~45 KB Quelltext, keine Abhängigkeit | eigener Code (MIT OR Apache-2.0) | wir    | Canvas 2D gibt es überall; Pfade je Farbe, nur Sichtbares, Detailstufen                                         | ohne `eval`, ohne Blob-URL, Worker aus `'self'`                                     |

### Physik

| Option                                            | Größe       | Lizenz       | Bemerkung                                                                                                                                |
| ------------------------------------------------- | ----------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| d3-force 3 (+ d3-quadtree, d3-dispatch, d3-timer) | ~15 KB      | ISC          | bewährt, aber Objekte je Knoten; seit 2021 ohne neue Version; der Zeitgeber müsste im Worker ersetzt werden                              |
| graphology-layout-forceatlas2                     | ~20 KB      | MIT          | Worker aus Blob-URL (CSP), setzt graphology voraus                                                                                       |
| **Eigene Kräfte nach dem Modell von d3-force**    | ~400 Zeilen | eigener Code | typisierte Arrays (in den Worker übertragbar), Barnes-Hut-Quadtree, gleiche Formeln wie d3-force; deterministisch und mit Vitest prüfbar |

## Entscheidungen

1. **Zeichner: eigener Canvas-2D-Zeichner** (`draw.ts`, `scene.ts`, `MeshCanvas.tsx`) hinter `renderer.ts`, registriert als Mesh-Renderer `canvas` (ADR 0027). WebGL scheidet aus: Die gemessenen Umgebungen (Container, CI unter Windows und Linux) haben keine GPU. Software-WebGL ist dort nicht verlässlich, und Sigma bräuchte für seinen Worker eine Lockerung der CSP. Canvas 2D läuft überall. Die Zugänglichkeit muss bei jedem Canvas ohnehin selbst gebaut werden (Punkt 8).
2. **Physik: eigene Kräfte im Web Worker** (`simulation.ts`, `simulationProtocol.ts`, `simulationWorker.ts`):
   - **Kräfte nach d3-force:** Abstoßung über einen Barnes-Hut-Quadtree (θ = 0,9, Reichweite 600), Federn auf allen Linien (Stärke 1/min(Grad), Ruhelänge je Art), ein schwacher Zug zur Mitte und Geschwindigkeitsdämpfung 0,4.
   - **Abkühlen:** `alpha` sinkt in etwa 300 Schritten unter 0,001. Dann ist das Netz ruhig und der Worker rechnet nicht mehr; im Leerlauf kostet das Mesh keine CPU.
   - **Takt:** Der Worker rechnet in Scheiben von 12 ms und schickt danach die Positionen als übertragene `Float32Array`. Ohne Worker (Vitest) läuft derselbe Treiber im Hauptthread.
   - **Ziehen:** Ein gezogener Knoten hält das Netz warm (`alphaTarget` 0,3); nach dem Loslassen kühlt es wieder ab.
   - **Determinismus:** Gleiche Eingaben ergeben dasselbe Layout; der Zufall für zusammenfallende Punkte ist ein fester linearer Kongruenzgenerator.
3. **Ein Netz statt Ansichten** (Rust `services/mesh/graph.rs`, `mesh_graph` ohne Parameter):
   - **Knoten:** jedes Dokument, jedes Medium und jedes Subnetz, ohne Hüllen und ohne Verdichtung. Subnetze sind größere Ringe.
   - **Kanten aus Rust:** Verweise (Links, Medien im Text, mit Pfeil) und bestätigte Verbindungen.
   - **Zugehörigkeiten:** Jedes Element bringt seine Subnetze mit, das primäre zuerst (`subnetIds`), ein Subnetz sein übergeordnetes. Die Oberfläche macht daraus Linien zum Subnetz (`network.ts`). Das spart je Zugehörigkeit eine Kante in der Antwort, und die Federn ziehen die Elemente eines Subnetzes zusammen.
   - **Grenze:** höchstens 20.000 Knoten (`MAX_NETWORK_NODES`). Zuerst die Subnetze, dann die Elemente mit den meisten Kanten. Der Rest wird mit Zahl gemeldet. Die Referenzbibliothek (15.500 Knoten) passt ganz hinein; die Messung steht unter „Leistung“.
   - **Entfernt:** Global, Subnet und Focus View, Breadcrumb, Cluster „Nicht zugeordnet“, Verdichtung und Aufklappen (Leertaste).
4. **Subnetze als Farben:**
   - **Farben:** Ein Element hat die Farbe seines primären Subnetzes. Medien ohne Subnetz sind orange, Dokumente ohne Subnetz grau-neutral (`text-muted`), Archiviertes grau (Abschnitt 15).
   - **Formen:** Kreis für ein Dokument, Quadrat für ein Medium, Ring für ein Subnetz. Die Farbe trägt also nie allein die Bedeutung (Abschnitt 11); das Feld „In: …“ der Auswahl nennt die Subnetze auch als Text.
   - **Hülle:** Eine weiche Hülle (konvexe Hülle mit runder Kante) erscheint für das hervorgehobene, überfahrene oder gewählte Subnetz. Für alle 500 Subnetze zugleich wäre sie zu teuer.
5. **Hervorheben statt Ansicht wechseln** (`highlight.ts`):
   - **Hover:** zeigt den Knoten, seine Nachbarn und ihre Linien; der Rest wird blass, die Beschriftungen der Nachbarn erscheinen.
   - **Fokus ohne Hover:** ein Knoten mit seinen Nachbarn, auf Wunsch zwei Stufen (`F`, Kontextmenü, Knopf in der Auswahl). Dazu ein Subnetz mit allem darunter (Auswahl in der Werkzeugleiste, Doppelklick oder Enter auf ein Subnetz) und ein Tag (wie bisher). Zusammen zeigen sie die Schnittmenge.
   - **Der Zoom bleibt:** Das Mesh verschiebt die Ansicht höchstens sanft (280 ms, mit `prefers-reduced-motion` sofort) und nur, wenn das Gewählte nicht im Bild ist. Den Zoom ändern nur Mausrad, Zusammenziehen, `+`, `-`, `0`, die Zoomknöpfe und einmal das erste Einpassen, solange der Nutzer noch nichts bewegt hat.
6. **Zoomen** (`viewport.ts`, `scene.ts`, `pageZoom.ts`):
   - **Mausrad und Touchpad:** Mausrad, `Strg + Mausrad` und das Zusammenziehen auf dem Touchpad zoomen um den Zeiger. Das Zusammenziehen folgt den Fingern (`exp(-deltaY / 100)`), ein Schritt des Mausrads vergrößert um etwa 20 %.
   - **Touchscreen:** Zwei Finger zoomen und verschieben über Pointer-Ereignisse, die Punkte unter den Fingern bleiben dort. Die Zeichenfläche hat `touch-action: none`.
   - **Die Seite zoomt nie:** Jedes Mausrad-Ereignis auf der Zeichenfläche wird abgefangen, auch an den Grenzen (Ursache 2). Ein Listener am Fenster fängt jedes `Strg + Mausrad` ab (Ursache 3). `html` hat `touch-action: pan-x pan-y`, damit auch der Touchscreen die Seite nicht vergrößert. Dafür hat die App ihren Oberflächenzoom (`Strg + Plus/Minus`).
7. **Bedienung:**
   - **Maus:**
     - Klick wählt, `Umschalt + Klick` wählt mehrere.
     - Doppelklick öffnet ein Dokument oder Medium; bei einem Subnetz hebt er es hervor.
     - Ziehen verschiebt einen Knoten und fixiert ihn, mit Rückgängig.
     - Ablegen auf einem Subnetz ordnet über die Struktur zu (Abschnitt 8), auch aus dem Explorer.
     - `Alt + Ziehen` von Knoten zu Knoten verbindet; das ersetzt den Griff am Knoten, den Punkte nicht haben.
     - Rechtsklick öffnet die Kontextmenüs für Knoten und Linien.
     - Ziehen der Fläche verschiebt die Ansicht.
   - **Kontextmenü eines Knotens:**
     - Öffnen bzw. „Subnetz hervorheben“, „Mit Nachbarn hervorheben“, „Verbinden mit …“.
     - „Hier fixieren“ oder „Lösen“.
     - „Aus „…“ entfernen“, einmal für jedes Subnetz des Elements.
   - **Kontextmenü einer Linie:** „Verbindung entfernen“ für Bestätigtes. Abgeleitete Linien führen zur Quelle: ein Verweis zum Dokument, eine Zugehörigkeit zu „Aus „…“ entfernen“.
   - **Tastatur** wie bisher, angepasst:
     - Pfeiltasten wählen den nächsten Knoten in der Richtung, Enter öffnet.
     - `F` hebt den Knoten mit seinen Nachbarn hervor, `P` fixiert oder löst ihn.
     - `C` verbindet, `E` wählt eine Linie, `Entf` entfernt eine bestätigte Verbindung, `Shift + F10` öffnet das Kontextmenü.
     - `+`, `-` und `0` zoomen, `L` und `Shift + L` ordnen neu an, `Strg + Z` macht rückgängig.
     - `Escape` bricht ab: erst das Verbinden, dann die Hervorhebung, dann die Auswahl. Die Leertaste (Aufklappen) und `Backspace` (Zurück) entfallen mit den Ansichten.
   - **Werkzeugleiste:**
     - „Knoten finden“ (Kombinationsfeld mit Liste).
     - Subnetz und Tag hervorheben.
     - Filter: Medien, Archivierte, „Linien zu Subnetzen“.
     - Vorschläge (unverändert) und „Automatisch anordnen“.
   - **Minimap** (Klicken und Ziehen verschiebt die Ansicht) und Zoomknöpfe bleiben.
8. **Zugänglichkeit eines Canvas:**
   - **Der Bereich:** Der Bereich um die Zeichenfläche (`role="application"`, Beschriftung, Hilfetext) nimmt den Fokus und alle Tasten.
   - **Sichtbarer Fokus:** Ein DOM-Ring liegt über dem gewählten Knoten und ist der sichtbare Tastaturfokus (`focus-visible`).
   - **Ansagen:** Eine Live-Region nennt den gewählten Knoten mit der Zahl seiner Nachbarn, das Hervorheben, das Verbinden und die Linie (Art, anderes Ende, abgeleitet oder nicht).
   - **Die Auswahl als Liste:** Neben dem Netz zeigt eine Spalte den gewählten Knoten. Dazu gehören Art, Subnetze, fixiert oder nicht, Knöpfe für Öffnen, Hervorheben, Verbinden und Fixieren sowie die Liste seiner Nachbarn als Knöpfe (höchstens 50, mit Zahl der übrigen). So ist das Netz ohne Maus und mit Bildschirmleser begehbar, zusätzlich zur Seitenleiste „Verbindungen“ (Abschnitt 11).
9. **Positionen und Daten:** Keine Migration.
   - **Speicherort:** Das Netz speichert in der Zeile der früheren Global View (`mesh_layouts`, `view = 'global'`), gekennzeichnet mit `algorithm = 'force'`.
   - **Was gespeichert wird:** Fixierte Knoten wie bisher mit `pinned = 1`. Dazu die Lage aller übrigen, sobald das Netz ruhig ist, ohne Rückgängig und in Teilen zu 5.000. So öffnet das Netz beim nächsten Mal so, wie man es verlassen hat, und rechnet nicht neu.
   - **Alte Positionen:** Die der Cluster-Ansichten (Hüllen, Elemente relativ zur Hülle) bedeuten im Netz nichts.
     - **Global View:** Ihre Positionen werden nicht gelesen. Sie fallen beim ersten Speichern im Netz in derselben Transaktion weg (Rust-Test).
     - **Subnet und Focus View:** Ihre Zeilen bleiben unberührt in der Datenbank. Sie werden nicht mehr gelesen und gehen wie bisher mit ihren Knoten.
     - **Datenschutz:** Nutzerdaten im Sinn von Abschnitt 2 sind das nicht. Verbindungen, Zuordnungen und Vorschläge bleiben unverändert, und das Backup vor jeder Migration ist nicht betroffen.
   - **Änderungen von außen:** Ändert sich eine gespeicherte Position außerhalb der Physik, gewinnt sie über die laufende Lage. Das betrifft Rückgängig, ein anderes Fenster und einen Test.
   - **Neu anordnen:** „Automatisch anordnen“ (`L`) legt alle nicht fixierten Knoten neu aus. „Alles neu anordnen“ (`Shift + L`) löst vorher alle fixierten. Beides lässt sich rückgängig machen; das stellt die gespeicherten Positionen wieder her.
10. **Abhängigkeiten:** `@xyflow/react` (mit `@xyflow/system`, `classcat`, einer zweiten `zustand`-Kopie und den d3-Paketen) und `elkjs` entfallen.
    - **Lizenz:** Damit fällt auch ELK.js unter EPL-2.0 weg, das vor jeder Weitergabe zu prüfen war (Abschnitt 7).
    - **Build:** Das Vite-Plugin für d3-color und den eingefrorenen Prototyp entfällt.
    - **Neu:** keine Abhängigkeit.
    - **Lizenzliste:** `THIRD-PARTY-LICENSES` und `THIRD-PARTY-NOTICES` sind neu erzeugt.

## Leistung

Gemessen in `reference.e2e.ts` mit der Referenzbibliothek. Die App zeichnet das ganze Netz, angegeben ist das 95. Perzentil der Bildzeiten. Ziel: 33,3 ms (30 Bilder pro Sekunde).

**Ablauf der Messung:**

- **Bildzeiten:** Gemessen werden je 120 Bilder Zoom mit dem Mausrad (ein Schritt je Bild), 120 Bilder Zusammenziehen (`Strg + Mausrad` in kleinen Schritten, wie WebView2 das Touchpad meldet) und 120 Bilder Verschieben (12 px je Bild).
- **Ansichten:** einmal mit dem ganzen Netz im Bild, einmal nah (Beschriftungen sichtbar).
- **Volles Bild:** Daneben steht die Zeit, die ein volles Bild mit allen Linien im Skript braucht.

**Umgebung:** Container mit 4 Kernen, WebKitGTK unter Xvfb ohne GPU, Debug-Build. Eine CI-Messung und eine Messung auf dem Referenzgerät stehen aus.

**Die Bibliothek:** 15.500 Knoten (10.000 Dokumente, 5.000 Medien, 500 Subnetze). Daraus ergeben sich 24.176 Linien: 1.193 Verweise und die Zugehörigkeiten. Die Referenzbibliothek enthält noch keine 30.000 bestätigten Verbindungen (Abschnitt 6, Generator Version 2); sie bleiben für den Generator offen. Seit Phase 19 (Generator Version 3, ADR 0039) enthält sie sie; das Netz hat dann 56.210 Linien, und die Bildzeiten bleiben im Ziel (`docs/bericht-phase-19.md`).

| Stand                                                                                    | Ganzes Netz: Zoom / Zusammenziehen / Verschieben (95 %) | Nah: Zoom / Verschieben (95 %)              | Volles Bild |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- | ----------- |
| React Flow, 1.000 Knoten (ADR 0022, Container)                                           | 147–227 ms / – / 83–204 ms                              | –                                           | –           |
| Canvas, jedes Bild voll                                                                  | 215 / 208 / 119 ms                                      | 183 / 141 ms (2.102 Knoten, 6.989 Linien)   | –           |
| Canvas, während der Geste nur Knoten                                                     | 75 / 80 / 64 ms                                         | 66 / 60 ms                                  | 37 ms       |
| **Canvas, während der Geste das letzte volle Bild verschoben und skaliert** (zwei Läufe) | **19–21 / 19–20 / 19 ms**                               | **19 / 19 ms** (2.102 Knoten, 6.989 Linien) | 30–33 ms    |

Ein leeres Bild braucht in derselben Umgebung 16–17 ms.

**Was kostet:**

- **Nicht das Skript:** Ein volles Bild mit 15.500 Knoten und 24.176 Linien braucht im Skript nur 30–37 ms. Das Raster der ganzen Fläche in Software durch WebKitGTK kommt bei jedem Bild hinzu, das neu gezeichnet wird.
- **Ohne Linien:** Selbst ohne Linien lagen die Knoten allein bei 64–80 ms.
- **Was hilft:** Ein Bild, das nur ein vorhandenes Bild verschiebt, kostet wenig.

**Entscheidung zur Darstellung während einer Geste:**

- **Während der Geste:** Solange gezoomt oder verschoben wird, zeigt die Zeichenfläche das letzte volle Bild, verschoben und skaliert. Das ist ein einziger Bildaufruf statt 15.000 Knoten.
- **Danach:** 150 ms nach dem letzten Schritt folgt das volle Bild, scharf und mit allen Linien und Beschriftungen.
- **Was man sieht:** Beim Vergrößern ist das Bild für diesen Moment unscharf. Beim Verschieben und Verkleinern sind die neu sichtbaren Ränder kurz leer.
- **Kein festes Bild:** Läuft die Physik noch, gibt es kein festes Bild. Dann werden während der Geste nur die Knoten gezeichnet, ohne Linien. Das ist dasselbe Vorgehen wie `hideEdgesOnMove` bei Sigma.js.
- **Kein Ausdünnen:** Weniger Knoten zu zeigen war nicht nötig; die Grenze von 20.000 Knoten ist nicht erreicht.

**Weitere Werte:**

- **Erstes Öffnen** der Referenzbibliothek ohne gespeicherte Positionen: erstes Bild nach 1,7 s. Die Physik ist nach 14,8 s ruhig und rechnet im Worker etwa 300 Schritte; die Oberfläche bleibt dabei bedienbar.
- **Nächstes Öffnen** mit gespeicherten Positionen: erstes Bild nach 1,5–1,6 s, keine Physik.
- **Leerlauf:** Ist das Netz ruhig, rechnet der Worker nicht und es wird kein Bild gezeichnet (Vitest: der Treiber schweigt nach dem Abkühlen).
- **Arbeitsspeicher:** nach Explorer, Galerie, Suche und dem ganzen Netz 1.426–1.731 MB PSS in vier Läufen. Davon entfallen auf den Webprozess 981–1.260 MB und auf die App 416–480 MB. Phase 14 maß mit 1.000 Knoten 1.531–1.538 MB, davon App 249–266 MB. Dass die App mehr braucht, liegt am ganzen Netz in Rust und an den 15.500 gespeicherten Positionen. Wie in Phase 14 dient das nur zur Einordnung; das Ziel von 500 MB gilt im Leerlauf nach dem Start.

**Ergebnis:** Der Zielwert aus Abschnitt 6 (95 % der Bilder ≤ 33,3 ms) ist im Container beim Zoomen, Zusammenziehen und Verschieben erreicht, mit dem ganzen Netz und nah. Gemessen ist das unter Linux ohne GPU; Windows (WebView2) misst die CI.

## Folgen

- **Abschnitte 7 und 15 der Vorgaben:**
  - **Abschnitt 7:** Er nannte React Flow und ELK.js, als Ausweichlösung Sigma.js. Diese ADR wählt einen eigenen Canvas-Zeichner (Begründung unter Entscheidung 1). Der Auftraggeber hat das Netz mit Physik und einen neuen Zeichner am 23. November 2026 freigegeben.
  - **Abschnitt 15:** Die Ansichten (Global, Subnet, Focus) und die Hüllen je primärem Subnetz ersetzt die Hervorhebung. „Höchstens 1.000 Knoten“ wird zu 20.000, gemessen. ELK.js im Web Worker ersetzt die Physik im Web Worker.
- **Tests:**
  - **Rust:** Netz, Grenze, Positionen, alte Layouts (`graph.rs`, `tests/mesh.rs`).
  - **Vitest:**
    - Netz und Nachbarn, Hervorhebung, Physik (setzt sich, fixierte Knoten bleiben, deterministisch, Quadtree, Treiber kühlt ab und schweigt dann).
    - Trefferprüfung, Pfeilnavigation, Zoom (Zeiger bleibt, Grenzen, Zusammenziehen, zwei Finger, Einpassen) und Zeichnen (nur Sichtbares, Beschriftungen ohne Überlappung, Hülle).
    - Szene mit Ereignissen (Mausrad an der Grenze abgefangen, zwei Finger, Klick, Umschalt-Klick, Verschieben der Fläche, Ziehen fixiert, Ablegen auf Subnetz, `Alt + Ziehen`, Hover, Neuladen, gespeichertes Layout), Store und Seitenzoom.
  - **Szene, Darstellung:** während einer Geste das verschobene letzte Bild, danach das volle.
  - **E2E:** `mesh.e2e.ts` neu für das Netz, `reference.e2e.ts` misst das ganze Netz.
- **Offen:**
  - Die Messung mit GPU auf dem Referenzgerät (Abschnitt 6) bleibt offen wie in ADR 0022.
  - Ein Zusammenziehen auf dem Touchscreen ist hier nicht prüfbar (kein Touchscreen); es ist mit Vitest über Pointer-Ereignisse getestet.
  - Ob WebView2 ein Zusammenziehen auf dem Touchscreen über einer scrollbaren Fläche trotz `touch-action` als Seitenzoom ausführt, zeigt erst der Handtest unter Windows.
