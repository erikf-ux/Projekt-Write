# ADR 0031 – Bildgröße durch Ziehen, PDF-Verweise als Karte, Seiten eines PDFs im Dokument

- Status: angenommen
- Datum: 24. November 2026
- Phase: 15 (Paket I)

## Kontext

Rückmeldung des Auftraggebers nach dem ersten Test unter Windows (`docs/plan-phase-15.md`, Punkte 5 und 6):

- Die Größe eines eingefügten Bildes lässt sich nicht durch Ziehen ändern.
- Ein PDF-Verweis ist nicht anklickbar, im Dokument kaum zu sehen und im PDF-Export kein Link.
- Es soll die Option geben, die Seiten einer PDF im Dokument zu zeigen.

Entscheidung des Auftraggebers vom 23. November 2026: **je Verweis wahlweise die Seiten der PDF im Dokument zeigen (alle oder eine Auswahl), auch im Druck und PDF-Export.**

Bisher (ADR 0019, Punkt 10) war ein PDF-Verweis eine Linkmarke `[Text](pwmedia://<id>#page=12)`, die nur `Strg + Klick` öffnete. Eine Marke hat keine eigene Darstellung, kein Enter und keinen Platz für Seiten. Die Bildgröße stand schon in der erlaubten HTML-Teilmenge (`<img … width="50%">`) und war nur über „Bild bearbeiten …“ in festen Stufen einstellbar.

## Optionen

1. **Linkmarke behalten**, Karte per CSS, Seiten als Widget-Dekorationen hinter dem Link, Optionen im Fragment der Adresse. Kein neuer Knoten, aber ein Klick setzt weiter den Cursor in den Linktext (Text bearbeiten und Öffnen schließen sich aus), und Seiten außerhalb des Dokuments lassen sich weder auswählen noch rückgängig machen.
2. **Eigener Inline-Knoten `pdfReference`** (Atom) mit Karte, Klick und Enter; die Optionen als Knotenattribute. Braucht eine neue Formatversion von `.pwrite` und eine Regel, welche Links in Markdown ein Verweis sind.
3. **Eigener Blockknoten.** Ein Verweis stünde nie mehr im Satz („siehe Studie, Seite 12“); bestehende Verweise mitten im Text ließen sich nicht übernehmen.

Gewählt: **Option 2.**

## Entscheidungen

### 1. Bildgröße durch Ziehen

- Ein Bild der Bibliothek (`pwmedia://`) zeigt an jeder Ecke einen Griff, solange es ausgewählt ist oder der Zeiger darüber steht; in schreibgeschützten Dokumenten nicht.
- Ziehen ändert die Breite sofort sichtbar (nur die Anzeige); erst das Loslassen schreibt sie ins Dokument, als **ein** Schritt im Verlauf (`closeHistory`, auch nicht mit Tippen davor verschmolzen). `Esc` oder ein abgebrochener Zeiger stellen die alte Größe wieder her.
- Die Höhe folgt dem Bild, das Seitenverhältnis bleibt also bei jedem Griff. Rechte Griffe wachsen nach rechts, linke nach links, untere nach unten; es zählt die größere der beiden Bewegungen.
- **Gespeichert wird ein Anteil der Zeile in ganzen Prozent** (`width="42%"`, 5 bis 100 %), nicht Pixel. Gründe: Die Breite kann nie über die Schreibfläche hinaus wachsen, sie passt sich einer anderen Zeilenbreite an (Paket E macht sie einstellbar), und der Druck zeigt das Bild mit demselben Anteil der Druckbreite. Markdown schreibt das wie bisher in der erlaubten HTML-Teilmenge; ältere Größen in Pixeln (`width="320"`) werden weiter gelesen und erst beim nächsten Ziehen zu Prozent. Die Höhe entfällt dann, wie schon bei „Bild bearbeiten …“.
- **Tastatur:** `Alt + Umschalt + Pfeil links/rechts` macht das ausgewählte Bild (oder das direkt neben dem leeren Cursor, wie bei „Bild bearbeiten …“) um 5 Prozentpunkte schmaler oder breiter, jeweils als eigener Schritt. `Alt + Pfeil` allein ist reserviert (Abschnitt 11, Wortnavigation). „Bild bearbeiten …“ bleibt und zeigt eine gezogene Größe als „eigene Größe“ an.
- Bilder mit Webadresse bleiben Hinweise und werden nie geladen (Abschnitt 12); sie haben keine Griffe.

### 2. PDF-Verweis als Karte

- Neuer Inline-Knoten **`pdfReference`** (Atom, auswählbar) mit den Attributen `href` (`pwmedia://<id>` oder `pwmedia://<id>#page=<n>`), `text`, `pages` und `width`.
- **Im Editor eine Karte:** Symbol, Text, Dateiname und Seitenzahl („Studie.pdf · Seite 2 von 12“ oder „· 12 Seiten“); fehlt das Medium, „Medium fehlt“ mit gestricheltem Rahmen.
- **Öffnen:** ein **einfacher Klick** oder **Enter** auf die ausgewählte Karte öffnet das Medium in der PDF-Ansicht der App, auf der Seite des Verweises (`Strg + Klick` geht weiterhin). Ein Klick auf eine gezeigte Seite öffnet das PDF auf dieser Seite. Ein Rechtsklick wählt die Karte aus, damit das Kontextmenü (Paket E) mit ihr arbeitet. Die Karte ist ein echtes `<a href="pwmedia://…">`; die Webansicht folgt ihm nie selbst.
- **Auswählen per Tastatur:** Pfeiltasten wählen die Karte wie jedes Atom aus; „PDF-Verweis bearbeiten …“ gilt auch für die Karte direkt neben dem leeren Cursor.
- Anhänge (DOCX und andere), die als Link eingefügt wurden, erscheinen als dieselbe Karte mit Büroklammer; Seiten zeigen nur PDFs.

### 3. Seiten im Dokument

- Option „Seiten im Dokument zeigen“: **Keine**, **Alle Seiten** oder **Auswahl** (Seitenzahlen und Bereiche, `1-3, 5`; gespeichert kanonisch als `1-3,5`), dazu die **Breite** der Seiten (ganze Zeile, 75, 50, 33 oder 25 %). In der Reihenfolge der Auswahl, jede Seite einmal, Seiten jenseits des Endes entfallen, höchstens 500 Seiten je Verweis.
- Einstellbar beim Einfügen („PDF-Verweis einfügen …“) und später mit dem Befehl **`format.pdfReferenceEdit` „PDF-Verweis bearbeiten …“** (Text, Zielseite, Seiten, Breite; eine Änderung ist ein Schritt im Verlauf). Das Kontextmenü baut Paket E; es findet den Befehl im Register.
- Eine Karte mit Seiten nimmt die ganze Zeile ein, darunter je Seite ein Blatt mit Beschriftung („Studie.pdf – Seite 3 von 12“).
- **Zeichnen** mit PDF.js (ADR 0019, unter derselben CSP), in `src/modules/media/pdfPages.ts`:
  - **träge und virtualisiert:** jedes Blatt hat von Anfang an seine Größe (A4, bis die Seite bekannt ist); gezeichnet werden nur Blätter bis etwa eine Bildschirmhöhe über und unter dem sichtbaren Teil (`IntersectionObserver` am scrollenden Bereich). Weit entfernte Blätter geben ihre Leinwand wieder frei; ausgeblendete Tabs zeichnen nichts.
  - **nie im Weg einer Eingabe:** immer nur eine Seite, nach einer Pause von 16 ms; PDF.js zeichnet selbst in Scheiben weniger Millisekunden. Abgebrochene Anfragen kosten nichts. Die Kartenansicht ignoriert ihre eigenen DOM-Änderungen; Tippen daneben baut sie nicht neu.
  - **Zwischenspeicher:** höchstens 4 offene PDFs und gezeichnete Seiten bis 40 Mio. Pixel, die am längsten unbenutzten gehen zuerst. PDF.js wird erst mit der ersten Seite geladen.
  - Gezeichnet wird auf `<canvas>`; die CSP bleibt unverändert (kein `blob:` oder `data:` in `img-src`).

### 4. Druck und PDF-Export

- Die Druckkopie (`printActive`) ruft vor dem Druck `preparePrintCopy` auf (einzige Änderung dort): jede gezeigte Seite wird in Druckauflösung (1.280 Pixel für die ganze Zeile, sonst anteilig) in ihre Leinwand der Kopie gezeichnet; während das dauert, nennt ein Hinweis den Grund.
- **Seiten im Druck:** auf ihren Anteil der Druckbreite skaliert, nie über eine Druckseite getrennt (`break-inside: avoid`) und höchstens 23 cm hoch. Bei ganzer Breite ergibt das ungefähr eine PDF-Seite je Druckseite, kleinere Breiten teilen sich eine Druckseite. Jede Seite trägt ihre Beschriftung.
- **Link im Druck:** Der Verweis bleibt ein `<a>` mit sichtbarer Beschriftung (Symbol, Text, Dateiname, Seite).
  - Zeigt er Seiten, führt der Link **innerhalb des gedruckten Dokuments** zu seiner Seite (`#pw-print-pdf-<n>-<seite>`, die genannte Seite oder die erste gezeigte). WebView2 (Windows) übernimmt solche Links in die PDF-Datei; WebKitGTK schreibt keine Linkflächen in ein PDF (bericht-phase-10.md), dort bleibt es bei der Beschriftung.
  - Zeigt er keine Seiten, hat der Link **keine Adresse**: `pwmedia://` kennt außerhalb der App niemand, und ein `file:`-Pfad verriete den Speicherort der Bibliothek (Benutzername, Ordner) und führte auf einen UUID-Dateinamen, den der Empfänger nicht hat. Das Frontend kennt ohnehin keine Pfade (ADR 0019, Punkt 8).
- Die Griffe der Bilder erscheinen nicht im Druck; die Auswahl wird wie bisher aus der Kopie entfernt.

### 5. Formate

- **`.pwrite` Version 3:** neuer Knoten `pdfReference` (`docs/pwrite-format.md`). Rust liest Version 1 bis 3 als aktuell und schreibt Version 3; Version 4 öffnet schreibgeschützt. Rust findet die Medien des Knotens mit Seite (`document_media`, „Verwendet in“, Pakete) und nimmt seinen Text in den Suchindex auf.
- **Migration:** Beim Öffnen einer älteren Datei wird jeder Link auf ein Medium, dessen Text keine andere Formatierung trägt und der keinen Titel hat, zu einem Verweis (der Text mehrerer Textknoten desselben Links wird einer). Ein Link mit Formatierung in einem Teil seines Textes bleibt eine Linkmarke und öffnet weiter mit `Strg + Klick`. Gespeichert wird danach Version 3.
- **Markdown:** weiterhin ein normaler Link; die Optionen stehen im Fragment der Adresse:
  `[Studie](pwmedia://<id>#page=2&pages=1-3,5&width=50)`, ohne Zielseite `#pages=all`. Ohne Seiten bleibt der Link genau wie bisher. Andere Editoren zeigen den Linktext; der Fragment-Teil bedeutet ihnen nichts. Gelesen wird streng (bekannte Namen, je einmal, kanonische Werte), sonst bleibt es ein Link. Dieselbe Regel wie bei `.pwrite` entscheidet, welcher Link ein Verweis ist; das Rundreise-Beispiel `tests/fixtures/markdown/71-medien-verweise.md` belegt beides.
- **Markdown-Export** (Rust): `pwmedia://<id>` wird wie bisher zum relativen Pfad, das Fragment bleibt; PDF-Betrachter lesen `#page=2` und übergehen den Rest.
- **Suche** in Markdown: das ganze Fragment eines Medienverweises zählt nicht als Text.

## Folgen

- Neue Dateien: `schema/pdfReference.ts`, `schema/pdfReferenceView.ts`, `schema/pageSelection.ts`, `PdfReferenceDialog.tsx`, `media/pdfPages.ts`.
- Gemeinsam geändert (klein): Schema-Liste (`imageExtensions`), Befehlsliste (`format.pdfReferenceEdit`), `Workbench.tsx` (Dialog), `printActive` (ein Aufruf), Übersetzungen unter `editor.image.` und `editor.pdf.`.
- Keine neue Abhängigkeit.
- Eine Datei der Version 3 öffnet in einer älteren Version von Project Write schreibgeschützt.
- Tests: Vitest (Seitenauswahl, Fragment, Migration, Karte, Enter, Einfügen, Bearbeiten, Druckkopie, Ziehen, Tastatur, ein Schritt im Verlauf), Rust (Version 3, Medien und Suchtext des Knotens), E2E (`media.e2e.ts`: Ziehen und Tastatur, Klick auf die Karte, Seiten im Dokument, Bearbeiten, Tippverzögerung neben gezeigten Seiten bei 50.000 Wörtern; `export-backup.e2e.ts`: Seiten und Link im gedruckten PDF).
