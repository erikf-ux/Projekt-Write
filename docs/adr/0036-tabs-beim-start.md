# ADR 0036 – Tabs der letzten Sitzung: Schreibfläche erst beim ersten Anzeigen

- Status: angenommen
- Datum: 5. Dezember 2026
- Ergänzt: ADR 0016 (Wiederherstellung, Stufe 1 „Sitzung“)

## Kontext

Phase 15 hat den Kaltstart mit den Tabs der letzten Sitzung in CI um 0,7–0,9 s verlangsamt (`docs/bericht-phase-15.md`; Ziel nach Abschnitt 6: ≤ 2 s bis zur Eingabemöglichkeit). Gemessen im Container, in der Sitzung der E2E-Tests mit 29 Tabs, darunter ein Manuskript mit 316.000 Zeichen:

- Kaltstart 2,28 s; davon 1,7 s in der Wiederherstellung der Tabs.
- Jeder Tab bekam beim Öffnen sofort seine Schreibfläche (Tiptap mit dem ganzen Text), auch hinter dem aktiven Tab. Jeder wurde dabei kurz aktiviert.
- Die Tabs wurden nacheinander gelesen, ein Aufruf an Rust nach dem anderen.

Mit jedem Spec, der Dokumente öffnet, wuchs die Sitzung der Tests, und mit ihr der Start. Ein Nutzer mit vielen offenen Tabs trifft dasselbe.

## Entscheidung

1. **Nur der aktive Tab wird aktiviert:** Die übrigen Tabs der Sitzung öffnen dahinter, in ihrer Reihenfolge (`openDocument` und `openExternal` mit `activate: false`). Nennt die Sitzung keinen aktiven Tab, steht wie bisher der letzte vorn. Öffnet der Nutzer während des Starts selbst einen Tab, bleibt dieser vorn.
2. **Schreibfläche beim ersten Anzeigen:** Ein Tab bekommt seine Schreibfläche, wenn er das erste Mal sichtbar wird. Danach behält er sie, mit Auswahl und Rückgängig-Verlauf, wie bisher. Die Auswahl der letzten Sitzung wartet bis dahin und wird beim Speichern der Sitzung unverändert mitgeschrieben.
3. **Paralleles Lesen:** Die Dateien der Tabs werden gleichzeitig gelesen. Jeder Tab nimmt seinen Platz beim Start seines Aufrufs ein, die Reihenfolge bleibt. Nur eine große externe Datei fragt vor dem Öffnen nach; vor ihr wird auf die vorherigen Tabs gewartet.

## Folgen

- Kaltstart mit den Tabs der Sitzung im Container: 2,28 s → 0,93 s. Die Wiederherstellung dauert 0,35 s statt 1,7 s. In CI (Lauf 134): Linux 1,28 s statt 2,43 s, Windows 1,24–1,28 s statt 2,42–2,52 s (Lauf 133).
- Der erste Wechsel auf einen Tab, der beim Start nicht vorn war, baut seine Schreibfläche auf. Bei großen Dokumenten dauert dieser erste Wechsel so lange wie das Öffnen des Dokuments; jeder weitere Wechsel ist sofort da.
- Weniger Arbeitsspeicher nach dem Start: Tabs, die nie angezeigt werden, halten nur ihren Text, keinen Editor.
- Befehle, die eine Schreibfläche brauchen (Suchen und Ersetzen, Bild bearbeiten, Export des aktiven Dokuments), wirken auf den sichtbaren Tab und finden ihn immer mit Schreibfläche vor.
