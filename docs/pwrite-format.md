# Dateiformat `.pwrite`, Version 4

Das Rich-Text-Format von Project Write (Abschnitt 10). Eine `.pwrite`-Datei ist UTF-8-JSON ohne BOM. Medien werden referenziert, nicht eingebettet.

```json
{
  "format": "pwrite",
  "formatVersion": 4,
  "id": "0b8f8f4e-6d0e-4f3e-9a3c-2a1d3c4b5e6f",
  "title": "Kapitel 1",
  "createdAt": "2026-11-04T10:00:00Z",
  "updatedAt": "2026-11-04T10:05:00Z",
  "language": "de-DE",
  "tags": [],
  "content": {
    "type": "doc",
    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Hallo" }] }]
  },
  "media": []
}
```

## Hülle

| Feld            | Typ                | Regeln                                                                                   |
| --------------- | ------------------ | ---------------------------------------------------------------------------------------- |
| `format`        | Text               | genau `pwrite`                                                                           |
| `formatVersion` | ganze Zahl         | `4` (Versionen 1 bis 3 werden gelesen); höher: Datei öffnet schreibgeschützt mit Hinweis |
| `id`            | Text               | UUID in Kleinbuchstaben; in der Bibliothek die ID des Dokuments                          |
| `title`         | Text               | 1–300 Zeichen                                                                            |
| `createdAt`     | Text               | ISO 8601 UTC                                                                             |
| `updatedAt`     | Text               | ISO 8601 UTC                                                                             |
| `language`      | Text               | BCP-47-Sprachkennung, etwa `de-DE`                                                       |
| `tags`          | Liste von Texten   | ab Phase 7; bis dahin leer                                                               |
| `content`       | Objekt             | Dokument im Schema unten                                                                 |
| `media`         | Liste von Objekten | `id`, `sha256`, `originalName`, `mimeType`; ab Phase 8, bis dahin leer                   |

Unbekannte Felder bleiben beim Laden und Speichern erhalten, auf oberster Ebene und in Einträgen von `media`. In der Bibliothek sind Titel und Zeitstempel der Datenbank maßgeblich; Project Write schreibt sie beim Speichern in die Hülle.

## Schema von `content`, Version 4

Knoten haben `type`, wo nötig `attrs` und `content`; Text-Knoten haben `text` und optional `marks`. Fehlt ein Attribut, gilt der Standardwert.

| Knoten                     | Inhalt                           | Attribute (Standard)                                                                                                                                                                       |
| -------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `doc`                      | Block+                           | –                                                                                                                                                                                          |
| `paragraph`                | Inline\*                         | –                                                                                                                                                                                          |
| `heading`                  | Inline\*                         | `level` 1–6 (1)                                                                                                                                                                            |
| `blockquote`               | Block+                           | –                                                                                                                                                                                          |
| `bulletList`               | `listItem`+                      | –                                                                                                                                                                                          |
| `orderedList`              | `listItem`+                      | `start` (1), `type` (`null`; `a`, `A`, `i`, `I` für Buchstaben und römische Zahlen)                                                                                                        |
| `listItem`                 | `paragraph` Block\*              | –                                                                                                                                                                                          |
| `taskList`                 | `taskItem`+                      | –                                                                                                                                                                                          |
| `taskItem`                 | `paragraph` Block\*              | `checked` (`false`)                                                                                                                                                                        |
| `codeBlock`                | Text\* ohne Formatierung         | `language` (`null`)                                                                                                                                                                        |
| `horizontalRule`           | –                                | –                                                                                                                                                                                          |
| `table`                    | `tableRow`+                      | –                                                                                                                                                                                          |
| `tableRow`                 | (`tableHeader` \| `tableCell`)\* | –                                                                                                                                                                                          |
| `tableHeader`, `tableCell` | Block+                           | `colspan` (1), `rowspan` (1), `colwidth` (`null` oder Liste von Pixelbreiten), `align` (`null`, `left`, `center`, `right`)                                                                 |
| `image`                    | – (inline)                       | `src` (`""`), `alt` (`""`), `title`, `width`, `height`, `href`, `linkTitle`, `align` (je `null`; `align` ist `left` oder `right`)                                                          |
| `pdfReference`             | – (inline)                       | `href` (`""`; `pwmedia://<id>` oder `pwmedia://<id>#page=<n>`), `text` (`""`), `pages` (`null`, `all` oder Auswahl wie `1-3,5`), `width` (`null` für die ganze Zeile oder `10%` bis `99%`) |
| `rawBlock`                 | –                                | `raw` (`""`), `kind` (`html` oder `footnote`)                                                                                                                                              |
| `rawInline`                | – (inline)                       | `raw` (`""`), `kind` (`html`, `footnote` oder `autolink`)                                                                                                                                  |
| `hardBreak`                | – (inline)                       | –                                                                                                                                                                                          |
| `text`                     | –                                | `text`, `marks`                                                                                                                                                                            |

Marks: `bold`, `italic`, `underline`, `strike`, `code`, `link` mit `href` (`http`, `https`, `mailto`, relative Adressen und `pwrite://<id>` für interne Links) und `title`. Die Attribute `target`, `rel` und `class` des Links schreibt der Editor mit; sie haben keine Bedeutung.

Seit Version 2 (Phase 12) zusätzlich: `lang` mit `lang` (Sprach-Tag wie `en-GB`) für einen Textabschnitt in einer anderen Sprache (Abschnitt 14). In Markdown steht derselbe Abschnitt als `<span lang="en-GB">…</span>`.

Bilder werden nie geladen (Abschnitt 12); sie erscheinen als Hinweis mit Adresse, bis die Medien kommen (Phase 8).

Seit Version 3 (Phase 15, ADR 0031) zusätzlich: `pdfReference`, ein Verweis auf ein Medium der Bibliothek (ein PDF, wahlweise auf einer Seite, oder ein Anhang). Er erscheint als Karte und öffnet das Medium mit Klick oder Enter. `pages` zeigt Seiten des PDFs im Dokument, auch im Druck; `width` ist ihre Breite als Anteil der Zeile und gilt nur mit `pages`. In Markdown steht derselbe Verweis als Link, die Optionen im Fragment: `[Studie](pwmedia://<id>#page=2&pages=1-3,5&width=50)`, ohne Seiten unverändert `[Studie](pwmedia://<id>#page=2)`. Ein Link auf ein Medium, dessen Text keine weitere Formatierung und der keinen Titel hat, wird beim Lesen zum Verweis; einer mit Formatierung in seinem Text bleibt eine Linkmarke.

Seit Version 4 (Phase 16, ADR 0034) zusätzlich: das Attribut `align` von `image`. `left` lässt das Bild links stehen und den Text rechts daneben weiterlaufen, über die ganze Höhe des Bildes; `right` umgekehrt; ohne `align` steht das Bild in der Zeile. In Markdown steht dasselbe als `<img src="…" alt="…" align="left">` (das Attribut gehört seit Phase 16 zur erlaubten HTML-Teilmenge, nur mit `left` oder `right`).

Die Breite eines Bildes (`width`) schreibt Project Write seit Phase 15 als ganze Prozent der Zeile (`42%`); Pixelwerte älterer Dateien bleiben gültig.

## Versionen

Jede Änderung an Hülle oder Schema erhöht `formatVersion` und bringt eine Migration mit (Abschnitt 10). Eine Datei mit unbekannter höherer Version öffnet schreibgeschützt; Project Write schreibt sie nie.

| Version | Änderung                                | Migration                                                                                                                                                                                       |
| ------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | erste Fassung (Phase 5)                 | –                                                                                                                                                                                               |
| 2       | Mark `lang` (Phase 12)                  | keine: eine Datei der Version 1 ist eine gültige Datei der Version 2; beim nächsten Speichern steht `formatVersion: 2`                                                                          |
| 3       | Knoten `pdfReference` (Phase 15)        | beim Öffnen: Links auf Medien ohne weitere Formatierung und ohne Titel werden zu `pdfReference` (Text zusammengefasst, Seite aus `#page=<n>`); beim nächsten Speichern steht `formatVersion: 3` |
| 4       | Attribut `align` von `image` (Phase 16) | keine: eine Datei der Version 3 ist eine gültige Datei der Version 4; beim nächsten Speichern steht `formatVersion: 4`                                                                          |
