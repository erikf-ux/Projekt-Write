# ADR 0038 – Text in PDFs und Office-Dateien durchsuchen

- Status: angenommen
- Datum: 10. Dezember 2026
- Ergänzt: ADR 0019 (Medien), ADR 0020 (Suche)
- Weicht ab von: Master-Prompt, Abschnitt 5 („Volltextsuche in PDF-Inhalten“ erst nach Version 1.0) und Abschnitt 17 (Office-Dateien: „Project Write liest, konvertiert und startet nichts aus ihr“). Vom Auftraggeber am 11. Dezember 2026 bestätigt.

## Kontext

Die Suche findet Medien nur über Titel, Beschreibung, Tags, Subnetze und Dateinamen (Migration 0009). `docs/status.md` führt „Text in PDFs und Office-Dateien durchsuchen“ als offenen Punkt. Der Auftraggeber hat ihn nach Phase 17 als nächsten Schritt gewählt.

Rahmen:

- Medien sind Kopien in der Bibliothek, ihr Inhalt ändert sich nie (Prüfsumme beim Import).
- PDF.js (ADR 0019) liegt der App schon bei und zeigt PDFs an, mit eigenem Worker-Thread.
- `zip` ist schon Abhängigkeit (Prüfung von Office-Dateien beim Import, Pakete, Backups).
- Ziel aus Abschnitt 6: Tippen 95 % ≤ 50 ms, auch während Arbeit im Hintergrund läuft.
- Die Referenzbibliothek hat 1.000 PDFs mit 1 bis 40 Seiten und 400 DOCX.

## Abweichung vom Master-Prompt

- **Abschnitt 5** stellt die Volltextsuche in PDF-Inhalten zurück. Der Auftraggeber hat sie nach Phase 17 gewählt. Für PDFs entsteht kein neues Risiko: PDF.js zerlegt jede PDF schon zur Anzeige und für die Vorschaubilder, mit denselben Einstellungen (keine Skripte, kein XFA, kein WebAssembly).
- **Abschnitt 17** schützt vor unsicheren Office-Dateien: Project Write soll aus ihnen nichts lesen. Neu liest Rust aus ihnen nur Text. Der Leser führt nichts aus und startet kein Programm; er wertet weder DTDs noch externe Verweise, Makros, eingebettete Objekte oder Bilder aus. Er entpackt nur die genannten XML-Teile, jeden höchstens bis 64 MB, und hält sich an die Zeichengrenze des Index. Dateien mit Makros lehnt der Import weiter ab. Konvertierung und Vorschau bleiben ausgeschlossen.

## Entscheidung

1. **Was gelesen wird:**
   - PDFs: die Textebene. Eingescannte Seiten ohne Text bleiben ohne Text, es gibt keine Texterkennung (OCR).
   - `.docx`: der Text des Dokuments (`word/document.xml`).
   - `.pptx`: der Text der Folien, eine Folie je Seite.
   - `.xlsx`: der Text der Zellen (`xl/sharedStrings.xml` und Zellen mit eigenem Text).
   - Bilder: kein Text.
2. **Wo gelesen wird:**
   - PDFs liest die Oberfläche mit PDF.js. So findet die Suche genau den Text, den die PDF-Ansicht zeigt. Das Zerlegen der PDF läuft im Worker von PDF.js, nicht im Thread der Eingabe.
   - Office-Dateien liest Rust. Ein kleiner Leser nimmt aus dem XML nur die Textelemente. Er kennt nur die fünf vordefinierten Entitäten und Zeichenreferenzen, keine DTD und keine externen Entitäten. Damit sind XXE und „Billion Laughs“ ausgeschlossen. Jeder Eintrag des Archivs wird höchstens bis 64 MB entpackt.
   - Es kommt keine neue Abhängigkeit dazu.
3. **Speicher:** Migration 0012 legt zwei Tabellen an:
   - `media_texts`: Stand je Medium (Text, leer oder nicht lesbar), Version des Lesers, Zeitpunkt;
   - `media_text_pages`: Text je Seite.

   Weil sich Medien nie ändern, wird jedes Medium einmal je Version des Lesers gelesen. Eine neue Version liest nur die Medien der älteren Version noch einmal. Ein Medium, das sich nicht lesen ließ (verschlüsselt, beschädigt), wird nicht erneut versucht, bis die Version des Lesers steigt. Version 2 beider Leser (Phase 24): Am Zeilenende getrennte Wörter einer PDF werden verbunden (`Kran-` + `kenhaus`; nicht vor Großbuchstaben, Ziffern und Wörtern wie „und“), geschützte Trennstriche aus Word bleiben als `-`, Zeichen ohne Breite entfallen.

4. **Index:** Der Text eines Mediums steht nach seiner Beschreibung im Feld `body`, in den Tabellen für Wörter und für Wortteile, wie der Text eines Dokuments. Höchstens 1.000.000 Zeichen je Medium kommen in den Index; was darüber liegt, wird abgeschnitten. „Suchindex neu aufbauen“ nimmt den Text mit, ohne die Medien neu zu lesen.
5. **Ablauf im Hintergrund:**
   - Office-Dateien liest Rust nach dem Öffnen der Bibliothek und nach jedem Import, in Gruppen, mit der Schreibsperre nur fürs Speichern. Schließen bricht ab.
   - PDFs liest die Oberfläche nach dem Start: erst, wenn die Bibliothek Eingaben annimmt; dann eine PDF nach der anderen, Seite für Seite, mit einer Pause vor jeder Seite für die Eingabe des Moments. Solange getippt, gescrollt oder der Zeiger bewegt wird, wartet die Warteschlange, bis 400 ms ohne Eingabe vergangen sind (Nachtrag nach der Messung: ohne diese Pause wurde das Scrollen der Galerie mit der Referenzbibliothek langsamer, 95 % 33 → 55 ms). Neu importierte PDFs wecken die Warteschlange. Rust nennt die offenen PDFs und prüft beim Speichern Art, Seitenzahl und Länge.
   - Die Suche zeigt, wie viele PDFs noch zu lesen sind.
6. **Treffer:** Der Ausschnitt eines Medientreffers kommt aus seinem Text. Eine PDF öffnet auf der ersten Seite, deren Text den markierten Begriff enthält; ohne passende Seite auf Seite 1.

## Folgen

- Der Index wächst um den Text der Medien. Mit der Referenzbibliothek gemessen (Bericht Phase 18); `docs/status.md` führt die Größe des Index schon als Punkt für das Referenzgerät.
- Nach dem ersten Start mit Phase 18 liest die App alle PDFs der Bibliothek einmal im Hintergrund. Bis dahin findet die Suche den Text noch nicht gelesener PDFs nicht. Die Suche zeigt das an.
- Ältere App-Stände öffnen eine Bibliothek mit Migration 0012 nicht (neueres Schema), wie bei jeder Migration; vor der Migration legt die App eine geprüfte Kopie der Datenbank an (`backups/pre-migration/`, `docs/database.md`).
- Text in Bildern und eingescannten PDFs bleibt unsichtbar für die Suche. Texterkennung wäre eine eigene Entscheidung, mit großen Abhängigkeiten.
