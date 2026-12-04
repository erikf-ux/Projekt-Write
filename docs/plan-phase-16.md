# Plan Phase 16 – Verbesserungen nach dem Test von Phase 15

Stand: 4. Dezember 2026. Freigegeben vom Auftraggeber mit seiner Rückmeldung vom 4. Dezember 2026 („Das bisherige Ergebnis funktioniert schon gut. Bitte setze noch folgende Verbesserungen um“).

## Wünsche des Auftraggebers

1. **Schreiben rund um Bilder:** Neben einem Bild ist nur eine Zeile Text möglich. Gewünscht ist Textumfluss über die ganze Bildhöhe.
2. **Verschieben im Mesh:**
   - Beim Ziehen bewegen sich umliegende Knoten mit. Nur der gezogene Knoten (oder die ausgewählten) soll sich bewegen.
   - Wird eine Datei an ein Subnetz geheftet, soll ihre Farbe sofort passen.
3. **Verbinden mit `Strg` + Ziehen** auf einen anderen Knoten; „Verbinden“ in der Seitenleiste bleibt.
4. **Schreibbereich hervorheben:** Umrandung oder eigene Hintergrundfarbe, Farbe frei wählbar und gespeichert.
5. **Zwei-Finger-Zoom:** Die Geste wird oft nicht erkannt und zoomt zu wenig. Gewünscht: zuverlässig, flüssig, deutlich stärker, zentriert auf die Finger.

## Ursachen im Code

| Wunsch       | Ursache                                                                                                                                                                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1            | Bilder sind Teil der Zeile (`display: inline-flex`); die Zeile wird so hoch wie das Bild, daneben bleibt Platz für genau eine Zeile.                                                                                                                                                       |
| 2, Mitziehen | Jedes Ziehen heizt die Physik auf (`alphaTarget 0.3`), wie in d3-force üblich. Die Federn ziehen die Nachbarn mit.                                                                                                                                                                         |
| 2, Farbe     | Ablegen auf einem Subnetz fügt eine Zuordnung hinzu. Die Farbe kommt vom _primären_ Subnetz; war die Datei schon in einem anderen, bleibt dessen Farbe.                                                                                                                                    |
| 3            | Verbinden durch Ziehen gibt es nur mit `Alt`; unter Linux nehmen viele Fenstermanager `Alt + Ziehen` selbst.                                                                                                                                                                               |
| 5            | Ein Zusammenziehen auf dem Touchpad zoomt im Maß der Finger (`exp(-deltaY/100)`), ein Wischen mit zwei Fingern zoomt nur schwach (`0,002`). Erkennt Windows die Geste als Wischen statt als Zusammenziehen, zoomt das Mesh kaum. Die PDF-Ansicht springt je Ereignis eine ganze Zoomstufe. |

## Vorgehen

Diesmal ohne parallele Agenten (der Auftraggeber hat keine verlangt; die fünf Punkte berühren Mesh, Editor und Einstellungen, sie greifen ineinander).

| Paket | Inhalt                                                                                                                                                                                                                                            | ADR  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| A     | Mesh: Ziehen ohne Physik (nur gezogene oder ausgewählte Knoten, danach fixiert), Ablegen auf Subnetz macht es zum primären Subnetz, `Strg` + Ziehen verbindet, Zwei-Finger-Zoom stärker, flüssig und am Zeiger verankert, auch in der PDF-Ansicht | 0033 |
| B     | Bilder mit Textumfluss (links, rechts, in der Zeile), neue Bilder standardmäßig links mit Umfluss; Markdown `align`, `.pwrite` Formatversion 4; Druck unter Windows und Linux                                                                     | 0034 |
| C     | Schreibfläche hervorheben: Fläche, Umrandung oder beides, Farbe frei wählbar, Textfarbe mit ausreichendem Kontrast, gespeichert und mit `.pwsettings` übertragbar                                                                                 | 0035 |

## Abnahme

- Jeder Wunsch ist umgesetzt und mit Vitest- oder Rust-Tests belegt, wo möglich auch mit E2E.
- Alle bisherigen Tests bleiben grün, die ganze E2E-Suite mit Netzwerk-Aufzeichnung inklusive.
- CI ist grün; danach folgen der Bericht `docs/bericht-phase-16.md` und ein Halt.
- Das Zusammenziehen auf einem echten Touchpad kann nur der Auftraggeber prüfen. Damit die Stärke ohne neue Version passt, ist sie einstellbar.
