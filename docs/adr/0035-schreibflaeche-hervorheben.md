# ADR 0035 – Schreibfläche als Blatt mit wählbarer Farbe

- Status: angenommen
- Datum: 4. Dezember 2026
- Phase: 16

## Kontext

Rückmeldung des Auftraggebers: Der Schreibbereich soll sich optisch klar abheben, zum Beispiel durch eine Umrandung oder eine eigene Hintergrundfarbe. Die Farbe soll frei wählbar sein und gespeichert bleiben.

Bisher hatte die Schreibfläche die Farbe des Fensters. Wo der Text beginnt und endet, war nur am Text selbst zu sehen.

## Entscheidung

1. **Die Schreibfläche als Blatt:**
   - Vier Arten unter Einstellungen › Allgemein:
     - „Eigene Farbe mit Umrandung“ (Standard);
     - „Eigene Farbe“;
     - „Nur Umrandung“;
     - „Nicht hervorheben“ (wie bisher).
   - Um das Blatt herum steht die Farbe der Seitenleiste, das Blatt hat abgerundete Ecken und bei eigener Farbe einen leichten Schatten.
   - Mit begrenzter Zeilenbreite (ADR 0032) ist das Blatt so breit wie die Zeile plus Rand, sonst so breit wie das Fenster abzüglich eines Randes.
2. **Farbe:**
   - Frei wählbar (`<input type="color">`, `#rrggbb`). Ohne eigene Farbe gilt die Farbe des Designs (hell und dunkel, auch bei eigenen Designs).
   - „Farbe des Designs“ setzt sie zurück. Bei „Nur Umrandung“ ist die gewählte Farbe die Farbe des Rahmens.
3. **Lesbarkeit (Abschnitt 6):**
   - Auf einer eigenen Farbe bleiben Text, gedämpfter Text und Links in den Farben des Designs, wenn sie 4,5:1 erreichen. Sonst stehen sie in Schwarz oder Weiß, je nachdem, was besser lesbar ist.
   - Die Einstellung sagt dann, dass der Text angepasst wurde.
   - Der Rahmen ist ein dunklerer (auf dunklen Farben hellerer) Ton der Fläche, mit 3:1, soweit das geht.
4. **Speicherung:**
   - Einstellung `surface` mit `style` und `color` in `settings.json`; Rust prüft beides (`#rrggbb`).
   - Ältere Einstellungsdateien bekommen den Standard. `surface` reist in `.pwsettings` mit (`docs/settings-format.md`).
5. **Druck:** Das Blatt gilt nur am Bildschirm; der Druck bleibt schwarz auf weiß (ADR 0030).

## Folgen

- Der Standard ändert das Aussehen für alle: Die Schreibfläche ist jetzt ein Blatt mit Rahmen. Wer das nicht möchte, wählt „Nicht hervorheben“.
- Die Farbe ist eine für beide Designs. Wer zwischen hell und dunkel wechselt, behält sie. Der Text bleibt auf jeder Farbe lesbar.
