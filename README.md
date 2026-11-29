# Factory Knowledge Assistant

An assistant for operators on a (synthetic) optical transceiver assembly line. It answers from two
very different sources and can combine them in one answer:

- **Controlled documents** (SOPs, work instructions, defect reports, manuals) through hybrid
  retrieval, with every claim cited to a page.
- **Production / traceability data** through a text-to-SQL tool that the LLM cannot misuse: it
  sees four curated views, and its SQL passes an AST guard, a read-only transaction and a
  read-only database role.

An agent decides which tools to use. The UI streams the answer, shows clickable citations that
open the PDF at the cited page, the SQL that produced every number, and a trace of each tool call.

> All data is synthetic: generated documents and 60 days of simulated production. No real
> company data is used anywhere.

| Question                                                                           | What happens                                                                                                                             |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| _What's the rework procedure for a failed fiber alignment at station 3?_           | `search_docs` → steps from WI-ST3-002 / SOP-ST3-001, each cited                                                                          |
| _What was FPY at station 2 yesterday?_                                             | `get_db_schema` → `query_factory_db` on `v_fpy_daily` → one number, with its SQL shown                                                   |
| _Station 4 had many SPEC_FAIL defects this week — what does the SOP say to check?_ | SQL shows the spike (and that it sits on fixture TF-04B); the docs give SOP-ST4-001 §8's checklist and the similar past case DR-2026-019 |

## Architecture

```mermaid
flowchart LR
  subgraph Web["apps/web · React + Mantine"]
    UI[Chat · citations · tool trace · SQL tables<br/>Documents list + upload]
  end

  subgraph API["apps/api · Fastify"]
    CHAT["POST /chat (SSE)"]
    DOCS["/documents"]
    AGENT["Agent loop<br/>≤ 6 tool steps"]
    LLM{{"LLM provider<br/>Anthropic · OpenAI · demo"}}
    SD[search_docs]
    GS[get_db_schema]
    QD[query_factory_db]
    HYB["Hybrid search<br/>vector ∥ full-text → RRF → rerank"]
    GUARD["SQL guard<br/>AST allowlist · LIMIT 200"]
    EXEC["Executor<br/>READ ONLY · 5 s timeout"]
    CITE[Citation verification]
    ING["Ingestion<br/>parse → chunk → embed"]
  end

  subgraph PG["Postgres 16 + pgvector"]
    K[("knowledge.documents / chunks<br/>vector(1536) + tsvector")]
    F[("factory base tables")]
    V[("factory.v_* views")]
  end

  FILES[/"data/docs<br/>PDF + Markdown"/]

  UI -- fetch + SSE --> CHAT
  UI --> DOCS
  CHAT --> AGENT
  AGENT <--> LLM
  AGENT --> SD & GS & QD
  AGENT --> CITE
  SD --> HYB --> K
  QD --> GUARD --> EXEC -- "role assistant_ro" --> V
  V -. "owner rights" .-> F
  DOCS --> ING --> K
  FILES --> ING
  DOCS -- "serve PDF #page=N" --> FILES
```

A mixed question, step by step:

```mermaid
sequenceDiagram
  participant U as UI
  participant A as Agent
  participant M as LLM
  participant T as Tools
  U->>A: POST /chat {messages}
  A->>M: system prompt + tools
  M-->>A: get_db_schema, query_factory_db(sql)
  A->>T: guard → read-only execute
  T-->>A: rows (or error → one retry)
  A-->>U: event: tool_result (SQL + rows)
  M-->>A: search_docs("SPEC_FAIL what to check", ST4)
  A->>T: hybrid search
  T-->>A: passages + ready-made citations
  M-->>A: streamed answer with [Title, p. N]
  A-->>U: event: text … event: done (verified citations, usage)
```

## Quick start

Requirements: Docker, Node 22, pnpm (via `corepack enable`).

```bash
cp .env.example .env            # add ANTHROPIC_API_KEY or OPENAI_API_KEY (see below)
pnpm install
docker compose up -d --build    # postgres (migrations run on first boot), api, web
pnpm seed                       # 60 days of production data ending now
pnpm ingest ./data/docs         # chunk + embed the 20 generated documents
open http://localhost:5173
```

The generated documents are committed (`data/docs`); `pnpm gen:docs` rebuilds them byte-for-byte.
Run `pnpm seed` again before a demo: the data is anchored to the moment it was seeded, so
"yesterday" and "this week" keep their meaning.

### Configuration

| Variable                   | Values                            | Notes                                                                                                            |
| -------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `LLM_PROVIDER`             | `anthropic` · `openai` · `demo`   | `demo` is a rule-based planner that needs no key: it drives the real tools and UI, but its answers are templated |
| `LLM_MODEL`                | optional                          | defaults: `claude-opus-5-5` (Anthropic), `gpt-4.1-mini` (OpenAI)                                                 |
| `LLM_EFFORT`               | `low` … `max` (default `medium`)  | Anthropic only                                                                                                   |
| `EMBEDDING_PROVIDER`       | `openai` · `fake`                 | `fake` = deterministic hashed bag-of-words; offline/CI only                                                      |
| `EMBEDDING_MODEL` / `_DIM` | `text-embedding-3-small` / `1536` | the dimension must match `vector(1536)` in `002_knowledge_schema.sql`                                            |
| `ASSISTANT_RO_PASSWORD`    |                                   | password of the read-only SQL role, set when the database is first created                                       |

Without the key a provider needs, the API still starts: `/health` works and `/chat` answers 503
with the reason. Changing `EMBEDDING_PROVIDER` re-embeds everything on the next `pnpm ingest`.

## Evaluation

```bash
pnpm eval                       # retrieval + agent, with the configured LLM and embedder
pnpm eval --retrieval-only      # no LLM needed
pnpm eval --category mixed      # or --ids docs-01,sql-03, --limit 5
pnpm eval --min-hit5 0.9        # exit 1 below a threshold (used in CI)
```

[`eval/golden.jsonl`](eval/golden.jsonl) has 42 questions: 16 docs-only, 12 SQL-only, 8 mixed
and 6 unanswerable. Docs questions list the documents (and optionally pages) that count as
relevant. SQL questions carry a ground-truth query, which is run at eval time as the read-only
role (so relative dates stay correct), plus the columns whose values the answer must contain.
Each run writes a Markdown and a JSON report to `eval/reports/`, including a **Misses** section
with the answers that failed.

| Metric                   | Definition                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| hit@5 / MRR@10           | an expected document in the top 5 / mean 1 ÷ rank of the first one (retrieval only, no LLM) |
| page hit@5               | the top 5 includes the labelled page                                                        |
| expected source cited    | the answer cites at least one expected document                                             |
| citation precision       | share of the answer's citations that point to an expected document                          |
| unverified citation rate | citations that match nothing retrieved in that run (hallucinated sources)                   |
| SQL query result correct | the agent's own query returned the ground-truth values                                      |
| SQL answer correct       | the answer states the ground-truth values **and** its own query returned them               |
| refusal / false refusal  | declines the unanswerable questions / declines answerable ones                              |

### Results

| Run                                               |                       hit@5 | MRR@10 | source cited | citation precision | unverified cites | SQL result | SQL answer | refusal (unans.) | false refusal |
| ------------------------------------------------- | --------------------------: | -----: | -----------: | -----------------: | ---------------: | ---------: | ---------: | ---------------: | ------------: |
| `demo` planner + `fake` embeddings (keyless, CI)  |                       100 % |  0.938 |       83.3 % |             60.0 % |              0 % |     40.0 % |     40.0 % |           16.7 % |           0 % |
| `anthropic:claude-opus-5-5` + `openai` embeddings | _run `pnpm eval` with keys_ |        |              |                    |                  |            |            |                  |               |

The first row is a **smoke test, not a quality measurement**. The demo planner only knows a
handful of question shapes and never recognises an unanswerable question, which the harness
correctly scores as failures. Retrieval is genuinely measured even in that row: full-text search
does the heavy lifting with hashed embeddings, helped by questions that use the documents' own
vocabulary. Paraphrased questions are where real embeddings should pull ahead.

## Text-to-SQL safety

```bash
pnpm sql --schema               # the schema description the LLM gets
pnpm sql "SELECT station_code, fpy FROM v_fpy_daily WHERE day = current_date - 1"
pnpm test:integration           # guard + role checks against the real DB (needs pnpm seed)
```

LLM-written SQL passes through independent layers, and each one alone blocks the classic attacks:

| Layer                                     | What it enforces                                                                                                                                                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `guard.ts` (AST, node-sql-parser)         | one statement; SELECT only; no write node anywhere (incl. CTEs); no `SELECT INTO`; relations limited to the four `factory.v_*` views; ~90-function allowlist (no `pg_sleep`, `pg_read_file`, `set_config`, …); `LIMIT ≤ 200` |
| Re-generated SQL                          | the query that runs is printed from the checked AST, so comments or unparsed text never reach Postgres                                                                                                                       |
| `executor.ts`                             | `READ ONLY` transaction, `SET LOCAL statement_timeout = 5s`, pinned `search_path`, extended protocol (one statement per call), always rolled back                                                                            |
| `assistant_ro` role (`005_readonly_role`) | `SELECT` on the four views only; no access to base tables or `knowledge`; `pg_sleep` revoked; role-level timeout and read-only default                                                                                       |

The guard tests cover DROP, stacked statements, writes hidden in CTEs, `pg_sleep` in every
clause, `SELECT INTO`, catalog and `knowledge` access, and CTE names shadowing views. The
integration tests then **bypass the guard** and show the role and transaction still refuse each
attack. Errors come back to the agent as data, and it may fix its query and retry once.

## Synthetic data

The line: ST1 PCBA Inspection → ST2 Laser Die Attach → ST3 Fiber Alignment → ST4 Optical Spec
Test → ST5 Burn-in → ST6 Final QC & Pack. Station names, defect codes and models live in one
file ([`scripts/lib/domain.ts`](scripts/lib/domain.ts)) that both the seed and the document
generator import, so the PDFs never disagree with the database. Built-in patterns:

| Pattern                                                                            | Where it shows                     | Documents that explain it   |
| ---------------------------------------------------------------------------------- | ---------------------------------- | --------------------------- |
| ST4 SPEC_FAIL spike in the last 7 days, ~85 % on fixture TF-04B, worst on 400G-DR4 | `v_defects` (notes), `v_fpy_daily` | SOP-ST4-001 §8, DR-2026-019 |
| ST3 FIBER_MISALIGN ~1.5× higher on night shift C                                   | `v_unit_history`                   | DR-2026-044                 |
| ST3 new hire OP-2307 reworks ~4× more than their certified peer                    | `v_unit_history`                   | DR-2026-044 §6, SOP-ST3-001 |
| ST2 VOID_DIE_ATTACH excursion three weeks ago (epoxy lot EPX-2291)                 | `v_fpy_daily`, `v_defects`         | SOP-ST2-001 §7, DR-2026-031 |

## Design decisions and trade-offs

- **One Postgres for everything.** Vectors (pgvector HNSW), full-text (`tsvector`) and the
  production data live in one database with separate schemas. That means one backup, one
  connection story and transactional re-ingest, at the cost of not using a dedicated vector store
  (unnecessary at this scale).
- **Hybrid retrieval with RRF.** Operators type defect codes and part numbers (`SPEC_FAIL`,
  `TF-04B`) that embeddings blur, while their paraphrases need semantics. Reciprocal rank fusion
  combines the two rankings without calibrating cosine against `ts_rank`. The question's words
  are OR-ed, because AND-ing all of them in `websearch_to_tsquery` misses on natural-language
  questions. The reranker is an interface with a no-op default, ready for a cross-encoder.
- **Heading-aware chunks of 500–800 tokens.** Sections stay whole, and only oversized sections
  are split, with 15 % overlap. With these short documents that often gives citations like
  "pp. 1–2". Smaller chunks would give sharper page citations but less context per passage.
- **Citations are checked, not trusted.** The agent copies a ready-made `citation` string from
  each search result. After the answer, every bracketed reference is matched against what was
  actually retrieved in that run; matches become clickable cards, and the rest are flagged as
  unverified in the UI and counted in the eval.
- **Numbers only from SQL, and the SQL is visible.** The prompt forbids estimated figures, the
  UI shows every query with its rows, and the eval counts a number as correct only if the
  agent's own query returned it.
- **Defence in depth for text-to-SQL.** No single layer is trusted: the guard (AST allowlists,
  regenerated SQL), the executor (read-only transaction, timeout, single statement) and the
  database role (views only) each stop the known attacks alone. The LLM sees curated views with
  described columns, never base tables, and never operator names.
- **A hand-written agent loop over a provider interface**, not an SDK tool runner. It drives
  OpenAI, Anthropic and the keyless demo planner through the same SSE events, caps tool steps,
  never runs tools from a refused or truncated turn, and on Anthropic replays each turn's native
  content (thinking blocks included) unchanged. Anthropic requests use server-side refusal
  fallback and stream tool inputs eagerly, and every input is validated with zod.
- **Dependencies kept small.** Uploads are raw request bodies (no multipart plugin), routing is
  a hash router, answer Markdown is a ~100-line renderer, and chunk token counts are estimated
  at 4 characters per token. Each of these trades a little polish for fewer moving parts.
- **Deterministic synthetic data.** A seeded PRNG drives the simulation and the PDFs are
  byte-stable, so tests can assert that the patterns exist and CI can run the eval on the same
  data every time.

### Known limitations

- Eval questions reuse the documents' wording; a paraphrase set would test semantic retrieval harder.
- The `fake` embedder and `demo` planner exist for offline work only; numbers from them are not quality claims.
- Day boundaries are UTC; a real plant would bucket by local shift calendar.
- Web types mirror the API by hand (`apps/web/src/api/types.ts`); a shared package would remove the drift risk.

## Development

```bash
pnpm dev:api          # API with reload on :3000 (needs pnpm db:up)
pnpm dev:web          # Vite on :5173, proxies /api → :3000
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
pnpm test:integration # guard + role against the live DB
pnpm search "…"       # try retrieval: --station ST4 --type sop --k 8 --full
pnpm db:migrate       # re-apply the idempotent SQL in db/init to an existing volume
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, format, typecheck and the
unit tests (~220). A second job starts pgvector, applies the migrations, seeds, runs the
integration tests, ingests, and runs the keyless eval with a hit@5 ≥ 0.9 gate, uploading the
report as an artifact.

```
apps/api      Fastify API: agent, tools, retrieval, ingestion, SQL guard/executor, routes
apps/web      React + Vite + Mantine UI
db/init       idempotent migrations (schemas, views, read-only role)
scripts       synthetic data seed + document generator (Markdown → PDF)
data/docs     generated corpus + manifest.json (uploads/ is git-ignored)
eval          golden.jsonl, run-eval.ts, metrics, reports/
```
