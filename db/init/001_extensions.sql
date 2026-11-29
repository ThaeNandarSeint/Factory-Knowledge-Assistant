-- 001: extensions
CREATE EXTENSION IF NOT EXISTS vector;   -- pgvector: embeddings + cosine distance
CREATE EXTENSION IF NOT EXISTS pg_trgm;  -- trigram similarity (fuzzy title/code lookup)

CREATE SCHEMA IF NOT EXISTS knowledge;
CREATE SCHEMA IF NOT EXISTS factory;

COMMENT ON SCHEMA knowledge IS 'Unstructured documents and retrieval chunks (RAG).';
COMMENT ON SCHEMA factory IS 'Synthetic production / traceability data. LLM sees only v_* views.';
