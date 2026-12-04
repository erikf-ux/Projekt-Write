# ADR 0034 – Textumfluss um Bilder

- Status: angenommen
- Datum: 4. Dezember 2026
- Phase: 16
- Ergänzt: ADR 0019 (Medien), ADR 0031 (Bildgröße)

## Kontext

Rückmeldung des Auftraggebers: Neben einem eingefügten Bild ist nur eine Zeile Text möglich. Der Text soll mehrzeilig über die ganze Bildhöhe neben dem Bild stehen können.

Bilder stehen in der Zeile (`display: inline-flex`); die Zeile wird so hoch wie das Bild, daneben bleibt Platz für genau eine Zeile.

## Entscheidung

1. **Attribut `align`** am Bild: `left`, `right` oder keins.
   - Mit `left` steht das Bild links am Rand, der Text läuft rechts daneben weiter, über die ganze Höhe des Bildes und auch über mehrere Absätze; danach wieder über die volle Breite (CSS `float`).
   - `right` umgekehrt. Ohne `align` steht das Bild wie bisher in der Zeile.
2. **Neue Bilder fließen links** (Einfügen, Einfügen aus der Zwischenablage, Ablegen). Vorhandene Bilder bleiben, wie sie sind.
3. **Breite:** Ein umflossenes Bild ohne eigene Breite nimmt höchstens die Hälfte der Zeile, damit neben ihm Platz für Text bleibt. Mit eigener Breite (Ziehen an den Ecken, ADR 0031) gilt diese.
4. **Bedienung:**
   - Befehle „Bild links, Text rechts daneben“, „Bild rechts, Text links daneben“ und „Bild in der Zeile“: im Kontextmenü eines Bildes und in der Befehlspalette, je ein Rückgängig-Schritt.
   - Dazu die Auswahl „Textumfluss“ im Dialog „Bild bearbeiten“.
5. **Markdown:**
   - `<img src="…" alt="…" align="left">`. `align` gehört jetzt zur erlaubten HTML-Teilmenge, nur mit `left` oder `right`. Andere Werte (`center`, `top`) lassen das Bild als Rohtext stehen, damit nichts verloren geht.
   - Ein Bild ohne Größe und ohne `align` bleibt `![alt](src)`.
   - GitHub und viele Markdown-Ansichten zeigen `align` ebenso als Umfluss.
6. **`.pwrite` Formatversion 4:**
   - Neu ist das Attribut `align` von `image`. Jede Änderung am Schema erhöht die Version (`docs/pwrite-format.md`).
   - Eine Datei der Version 3 ist eine gültige Datei der Version 4; eine Migration ist nicht nötig. Ältere App-Stände öffnen Dateien der Version 4 schreibgeschützt.
7. **Druck:**
   - **Windows (Chromium):** Der Umfluss geht unverändert in den Druck.
   - **Linux (WebKitGTK):** Hier setzt die App die Seiten selbst (ADR 0030) und legt jeden Block einzeln auf die Bögen. Blöcke, die neben einem umflossenen Bild beginnen, fasst sie mit dem Block des Bildes zu einem zusammen; so bleibt der Umfluss erhalten.

## Folgen

- Bilder haben neben Größe und Beschriftung eine Lage.
- Wer Bilder wie bisher als eigene Zeile möchte, wählt „Bild in der Zeile“. Ein Bild über die volle Breite lässt neben sich ohnehin keinen Platz für Text.
