-- Migration 0012: the text of PDFs and Office files in the search index
-- (Phase 18, ADR 0038).
--
-- Shipped migrations are never changed. New schema changes get a new file.
--
-- A medium never changes after its import, so its text is read once per
-- version of the reader that reads it: PDF.js in the interface for PDFs,
-- Rust for DOCX, XLSX and PPTX. `media_texts` holds the outcome, its pages
-- the text. The search index takes the text after the description of the
-- medium: the views and media triggers of migration 0009 are replaced, and
-- Rust updates the index in the transaction that stores a text.

CREATE TABLE media_texts (
    media_id   TEXT NOT NULL PRIMARY KEY REFERENCES media (id) ON DELETE CASCADE,
    -- 'text': pages below; 'empty': read, without text (a scanned PDF);
    -- 'failed': not readable (encrypted, damaged), not tried again until
    -- the reader version rises.
    state      TEXT NOT NULL
               CHECK (state IN ('text', 'empty', 'failed')),
    reader     INTEGER NOT NULL
               CHECK (reader > 0),
    -- Text beyond the limit of the index was cut off.
    truncated  INTEGER NOT NULL DEFAULT 0
               CHECK (truncated IN (0, 1)),
    read_at    TEXT NOT NULL
               CHECK (read_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')
) STRICT, WITHOUT ROWID;

-- Text per page of a PDF, per slide of a presentation; one page for a
-- Word document and a workbook. Pages without text are left out.
CREATE TABLE media_text_pages (
    media_id TEXT NOT NULL REFERENCES media_texts (media_id) ON DELETE CASCADE,
    page     INTEGER NOT NULL
             CHECK (page BETWEEN 1 AND 100000),
    text     TEXT NOT NULL
             CHECK (length(text) BETWEEN 1 AND 1000000),
    PRIMARY KEY (media_id, page)
) STRICT, WITHOUT ROWID;

-- The body of a medium: its description, then its text page by page.
DROP VIEW search_media_fields;
CREATE VIEW search_media_fields AS
SELECT x.id AS id,
       x.title AS title,
       x.description
         || ifnull(char(10) || (SELECT group_concat(p.text, char(10) ORDER BY p.page)
                                  FROM media_text_pages AS p
                                 WHERE p.media_id = x.id), '') AS body,
       (SELECT ifnull(group_concat(t.name, ' '), '')
          FROM media_tags AS mt JOIN tags AS t ON t.id = mt.tag_id
         WHERE mt.media_id = x.id) AS tags,
       (SELECT ifnull(group_concat(s.name, ' '), '')
          FROM subnet_memberships AS m JOIN subnets AS s ON s.id = m.subnet_id
         WHERE m.media_id = x.id) AS subnets,
       trim(x.original_name || ' ' || ifnull(x.import_folder, '') || ' ' || x.extension) AS meta
  FROM media AS x;

-- Both media triggers wrote the description as the whole body.
DROP TRIGGER tr_search_media_insert;
CREATE TRIGGER tr_search_media_insert
AFTER INSERT ON media
BEGIN
    INSERT INTO search_entries (media_id) VALUES (NEW.id);
    INSERT INTO search_words (rowid, title, body, tags, subnets, meta)
    SELECT e.id, f.title, f.body, f.tags, f.subnets, f.meta
      FROM search_entries AS e JOIN search_media_fields AS f ON f.id = e.media_id
     WHERE e.media_id = NEW.id;
    INSERT INTO search_parts (rowid, title, body)
    SELECT e.id, f.title, f.body
      FROM search_entries AS e JOIN search_media_fields AS f ON f.id = e.media_id
     WHERE e.media_id = NEW.id;
END;

DROP TRIGGER tr_search_media_update;
CREATE TRIGGER tr_search_media_update
AFTER UPDATE OF title, description, original_name, import_folder, extension ON media
BEGIN
    UPDATE search_words
       SET title = NEW.title,
           body = (SELECT body FROM search_media_fields WHERE id = NEW.id),
           meta = (SELECT meta FROM search_media_fields WHERE id = NEW.id)
     WHERE rowid = (SELECT id FROM search_entries WHERE media_id = NEW.id);
    UPDATE search_parts
       SET title = NEW.title,
           body = (SELECT body FROM search_media_fields WHERE id = NEW.id)
     WHERE rowid = (SELECT id FROM search_entries WHERE media_id = NEW.id);
END;
