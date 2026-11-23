# Plan Phase 15 – Nachbesserungen aus dem ersten Test

Stand: 23. November 2026. Freigegeben vom Auftraggeber nach seinem ersten Test unter Windows (Rückmeldung vom 23. November 2026).

## Rückmeldung des Auftraggebers

1. **Mesh:**
   - Beim Klick auf ein Subnetz ändert sich der Zoom.
   - Das Mesh wirkt nicht wie ein Wissensgraph mit Linien.
   - Zoomen mit zwei Fingern funktioniert nur teilweise.
2. **Schreibbereich:** Die Breite von 72 Zeichen ist zu klein und soll selbst einstellbar sein.
3. **Links:** „Link in neuem Tab öffnen“ funktioniert nicht.
4. **PDF-Export:**
   - Kopf- und Fußzeile sollen selbst einstellbar sein, statt `tauri.localhost`.
   - Einstellungen lassen sich als Vorlagen speichern; eine Vorlage ist der Standard.
   - Eine Schnellauswahl merkt sich die zuletzt verwendete Vorlage.
   - Unterstreichungen der Sprachprüfung (etwa blau) erscheinen im PDF.
5. **Bilder:** Die Größe lässt sich nicht durch Ziehen ändern.
6. **PDF-Verweise:**
   - Sie sind im PDF nicht anklickbar.
   - Es soll die Option geben, die Seiten einer PDF im Dokument zu zeigen.
7. **Kontextmenü:** Ein Rechtsklick auf markierten Text zeigt keine Formatierungen und Textoptionen.
8. **Tags:** Vorhandene Tags erscheinen erst, wenn man die ersten Buchstaben tippt.

## Entscheidungen (Rückfrage vom 23. November 2026)

- **Mesh:** ein einziges Netz mit Physik.
  - Alle Dokumente als Punkte, Verweise und Verbindungen als feine Linien.
  - Die Knoten ordnen sich selbst; Hover hebt die Nachbarn hervor.
  - Subnetze erscheinen als Farben.
  - Es gibt keinen Ansichtswechsel und damit keinen Zoomsprung.
  - Dafür braucht es einen neuen Zeichner (Canvas/WebGL, vorgesehen in ADR 0022).
- **PDF-Verweise:** wahlweise je Verweis die Seiten der PDF im Dokument zeigen (alle oder eine Auswahl), auch im Druck und PDF-Export.
- **Unterstreichungen im PDF:** ein Fehler; sie gehören nicht in den Druck.
- **Arbeitsweise:** vier parallele Agenten in getrennten Arbeitskopien, danach Zusammenführen, Gesamtprüfung, CI und Bericht.

## Pakete

| Paket | Inhalt                                                                                                                                                                                | ADR  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| M     | Mesh als Graph mit Physik, neuer Zeichner, Zoomen mit zwei Fingern und Touch, Bedienung per Tastatur bleibt                                                                           | 0029 |
| P     | Druck und PDF: eigene Kopf- und Fußzeilen mit Platzhaltern, Vorlagen, Standard, zuletzt verwendete Vorlage; keine Unterstreichungen im Druck                                          | 0030 |
| I     | Bildgröße durch Ziehen; PDF-Verweise anklickbar und wahlweise mit ihren Seiten im Dokument                                                                                            | 0031 |
| E     | Kontextmenü des Editors (Ausschneiden, Kopieren, Einfügen, Formatierungen, Links, Sprachprüfung); Links in neuem Tab; Zeilenbreite einstellbar; alle Tags beim Öffnen der Tag-Eingabe | 0032 |

Gemeinsame Dateien sind die Übersetzungen, die Einstellungen und die Befehlsliste. Jedes Paket ergänzt dort nur eigene Einträge; Konflikte löse ich beim Zusammenführen.

## Abnahme

- Jeder Punkt der Rückmeldung ist umgesetzt und mit Vitest- oder Rust-Tests belegt, wo möglich auch mit E2E.
- Alle bisherigen Tests bleiben grün: Vitest, Rust und die ganze E2E-Suite mit Netzwerk-Aufzeichnung.
- Die Mesh-Leistung ist mit der Referenzbibliothek gemessen (ADR 0022: 30 Bilder pro Sekunde).
- Der CI-Lauf ist grün; danach folgt der Bericht `docs/bericht-phase-15.md` mit Halt.
