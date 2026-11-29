-- 002: knowledge schema (documents + chunks for hybrid retrieval)

CREATE TABLE IF NOT EXISTS knowledge.documents (
  doc_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_path   text        NOT NULL UNIQUE,          -- path relative to data/docs, the idempotency key
  title         text        NOT NULL,
  doc_type      text        NOT NULL
                CHECK (doc_type IN ('sop', 'work_instruction', 'defect_report', 'manual')),
  station_code  text,                                  -- e.g. 'ST3'; NULL = applies to all stations
  mime_type     text        NOT NULL
                CHECK (mime_type IN ('application/pdf', 'text/markdown')),
  content_hash  text        NOT NULL,                  -- sha256 of file bytes; unchanged hash => skip re-ingest
  page_count    integer     CHECK (page_count IS NULL OR page_count > 0),
  ingested_at   timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Added in milestone 3: re-embed when the embedding model changes even if the file did not.
ALTER TABLE knowledge.documents ADD COLUMN IF NOT EXISTS embedding_model text;

CREATE INDEX IF NOT EXISTS documents_doc_type_idx ON knowledge.documents (doc_type);
CREATE INDEX IF NOT EXISTS documents_station_idx  ON knowledge.documents (station_code);
CREATE INDEX IF NOT EXISTS documents_title_trgm   ON knowledge.documents USING gin (title gin_trgm_ops);

-- Embedding dimension is fixed at 1536 (OpenAI text-embedding-3-small).
-- Changing EMBEDDING_DIM requires altering this column and re-ingesting.
CREATE TABLE IF NOT EXISTS knowledge.chunks (
  chunk_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doc_id          uuid    NOT NULL REFERENCES knowledge.documents (doc_id) ON DELETE CASCADE,
  chunk_index     integer NOT NULL CHECK (chunk_index >= 0),
  -- Denormalised from documents so metadata filters don't need a join in the hot path.
  doc_type        text    NOT NULL,
  station_code    text,
  section_heading text,
  page_start      integer NOT NULL CHECK (page_start >= 1),
  page_end        integer NOT NULL CHECK (page_end >= page_start),
  content         text    NOT NULL,
  token_count     integer NOT NULL CHECK (token_count > 0),
  embedding       vector(1536),
  tsv             tsvector GENERATED ALWAYS AS (
                    setweight(to_tsvector('english', coalesce(section_heading, '')), 'A') ||
                    setweight(to_tsvector('english', content), 'B')
                  ) STORED,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (doc_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS chunks_doc_idx       ON knowledge.chunks (doc_id);
CREATE INDEX IF NOT EXISTS chunks_filter_idx    ON knowledge.chunks (doc_type, station_code);
CREATE INDEX IF NOT EXISTS chunks_tsv_idx       ON knowledge.chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON knowledge.chunks
  USING hnsw (embedding vector_cosine_ops);
