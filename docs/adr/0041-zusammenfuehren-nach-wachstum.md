# ADR 0041 – Suchindex nur nach Wachstum zusammenführen

- Status: angenommen
- Datum: 22. Dezember 2026
- Ändert: ADR 0040, Entscheidung 2

## Kontext

ADR 0040 führt den Suchindex 30 s nach dem Öffnen und danach alle 10 Minuten zusammen, bis kein Schritt mehr etwas schreibt. FTS5 `merge` mit negativer Seitenzahl führt aber alle Segmente zu einem einzigen zusammen. Gibt es neben dem großen Segment auch nur ein kleines neues, schreibt der Befehl den ganzen Index neu.

In Phase 20 fiel das nicht auf: Gemessen wurde an einer Bibliothek mit 7 601 Bearbeitungen, wo sich das Neuschreiben lohnt. In Phase 21 zeigte das Protokoll das Problem:

- Nach dem ersten Öffnen der frischen Referenzbibliothek kamen nur die Texte von 387 Office-Dateien dazu, trotzdem waren es 114 Schritte (2,2 s Release).
- Im Debug-Build waren es 191 Schritte in 4,3 s, mitten in den Lasttests.
- Weil die App die Texte der PDFs nach und nach liest, wiederholt sich das alle 10 Minuten, jedes Mal mit rund 240 MB Schreiblast (F-69).

## Entscheidungen

1. **Zusammenführen nach Wachstum.** Nach jedem Zusammenführen merkt sich die App, wie viele Bytes die Datenbank ohne freie Seiten belegt. Gespeichert wird das in `application_settings` unter `search.usedBytesAfterMerge`, als interner Zustand: nicht in den Einstellungen sichtbar und nicht in der Übertragung der Einstellungen.
2. **Prüfung im Hintergrund.** Der Hintergrundauftrag prüft weiter 30 s nach dem Öffnen und dann alle 10 Minuten. Zusammengeführt wird nur, wenn die belegte Größe seitdem um ein Zehntel gewachsen ist, mindestens um 8 MiB.
   - Die Größe kommt aus dem Kopf der Datenbank (`page_count`, `freelist_count`, `page_size`). Die Prüfung kostet also nichts.
   - In der Referenzbibliothek wächst die Datenbank um etwa 23 KB je Bearbeitung. Zusammengeführt wird damit etwa alle 2 800 Bearbeitungen statt nach jeder.
   - Auch neue Dokumente, Versionen oder Texte von Medien lassen die Datenbank wachsen. Dann wird gelegentlich ohne Not zusammengeführt; das ist harmlos.
3. **Ohne gemerkte Größe** (Bibliotheken vor Phase 21) wird einmal zusammengeführt und die Größe gemerkt. Eine stark gewachsene ältere Bibliothek gibt so ihren Platz frei.
4. **Generator Version 5.** Der Generator hält das Zusammenführen im Hintergrund an, führt am Ende über denselben Weg wie die App zusammen und merkt sich die Größe. Das erste Öffnen schreibt den Index deshalb nicht noch einmal neu. Der Fingerabdruck lässt den Schlüssel `search.usedBytesAfterMerge` aus; er bleibt gleich.

## Verworfen

- **`merge` mit positiver Seitenzahl:** Er führt nur Segmente derselben Ebene zusammen und erreicht das große Segment mit den Löschmarken selten. Das Wachstum aus F-66 bliebe.
- **Größe des Index selbst messen** (`sum(length(block))`): Das liest jedes Segment, bei der Referenzbibliothek 240 MB alle 10 Minuten.
