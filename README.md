# Bio-Research OS

An **Epistemic Research OS** for computational biology powered by a **Living Causal Evidence Graph** — linking every dataset SHA-256 digest, pipeline parameter, container version, Python notebook cell, negative result, and typed scientific claim so upstream changes automatically flag downstream claims as `VALID`, `STALE`, or `INVALIDATED`.

## Architecture

```text
+----------------------------------------------------------------------+
|  React 19 + Vite + Tailwind UI (src/App.tsx, src/components/*)       |
|  Overview · Pipelines (+Biowasm / nf-core) · Living Graph            |
|  Pyodide Notebook (WASM) · Multiverse Visuals · AI Co-Pilot          |
+----------------------------------------------------------------------+
         |  Client-side WebWorkers (Zero Cloud Upload)
         +--> src/workers/biowasmWorker.ts (@biowasm/aioli: seqtk/samtools)
         +--> src/workers/pyodideWorker.ts (Pyodide v0.27.3 CPython WASM)
         |
         |  REST + Header-Authenticated Fetch SSE (Authorization: Bearer)
         v
+----------------------------------------------------------------------+
|  Express API Server (server.ts)                                      |
|  - scrypt password hashing + HMAC-SHA256 JWT                         |
|  - Ephemeral CSPRNG SESSION_SECRET fallback if unset (warns in prod) |
|  - PostgreSQL 16 (pg.Pool) / SQLite WAL (src/server/repository.ts)   |
|  - Immutable provenance guards (HTTP 403 on result/task delete)      |
|  - PII/PHI scrubbing prior to external LLM requests                  |
|  - 3-tier LlmRouter (Gemini Interactions API / server-side proxy)    |
+----------------------------------------------------------------------+
         |
         v
+----------------------------------------------------------------------+
|  Companion Production Backend (services/bio-engine/)                 |
|  - FastAPI + Pydantic + PyDESeq2 (negative-binomial GLM) / SciPy     |
|  - Dockerfile + docker-compose.yml (PostgreSQL 16 + bio-engine)      |
+----------------------------------------------------------------------+
```

## Key Scientific & Engineering Capabilities

- **Living Causal Evidence Graph (`src/lib/invalidationEngine.ts`)**: Claims carry typed assertions (`ClaimAssertion`: gene/metric/operator/threshold/maxPadj). Changing `min_phred`, switching statistical lenses, or excluding outlier replicates traverses downstream DAG edges and automatically updates `RES-*` and `CLM-*` nodes to `VALID` (teal), `STALE` (amber), or `INVALIDATED` (red) with before/after metric deltas.
- **Method-Robustness "Multiverse" Toggle**: Side-by-side Welch t-test on `log2(CPM+1)` vs. exact nonparametric Mann-Whitney U (Wilcoxon rank-sum) test across a 120-gene fixture matrix, explicitly flagging each gene as `Robust` or `Method-Sensitive`. Outlier replicate exclusion (`ctrl_1..3`, `trt_1..3`) recalculates DEGs and propagates invalidation live.
- **Negative-Result & Discarded-Branch Ledger**: Permanently records `failed_qc`, `null_hypothesis`, and `rejected_branch` entries alongside rationale, parameters, and linked evidence IDs to eliminate publication bias.
- **Local Biowasm WebWorker (`src/workers/biowasmWorker.ts`)**: Runs real `seqtk fqchk` (FASTQ/FASTA) and `samtools flagstat` (BAM) binaries locally inside the browser with zero cloud upload, recording tool version, exact command, exit code, input SHA-256, and stdout SHA-256.
- **Real Pyodide CPython WASM Notebook (`src/workers/pyodideWorker.ts`)**: Executes genuine Python (`numpy`, `pandas`, `matplotlib`, `scipy`) with `bio_os.get_dataset()`, `bio_os.get_deg_table()`, `bio_os.emit_table()`, `bio_os.emit_figure()`, `bio_os.log_result()`, and `bio_os.create_claim()`. No regex DSL simulation.
- **One-Click RO-Crate 1.3 Export (`src/lib/roCrateExport.ts`)**: Bundles `ro-crate-metadata.json` (RO-Crate 1.3 JSON-LD, `https://w3id.org/ro/crate/1.3`, canonical `https://bioschemas.org/terms/*` workflow/parameter terms, Schema.org v30.0, `MINSEQE 1.0`, SHA-256 digests, Negative-Result Ledger entries, RUO disclaimer), `pipeline/workflow.yaml`, `pipeline/nextflow.config` (`nf-core/rnaseq`), `pipeline/samplesheet.csv`, `manifest/sha256_manifest.txt`, `notebook/analysis.py`, `audit/claims_and_negative_results.json`, `audit/drift_report.json`, `living_manuscript.html`, and `container/*` into a single `.zip`. Pre-export validation runs before zipping. Note: `datasets/*` entries are recorded as metadata/SHA-256 references in `hasPart`; raw dataset blobs are not embedded in the `.zip`.
- **Honest Demo Fixtures**: Seeded data displays an unmistakable `SYNTHETIC DEMO FIXTURE` badge, Salmon honestly documents `quant.sf` output (not BAM), and AI Co-Pilot tags grounded fixture responses as `Demo-Fixture` rather than claiming clinical confidence.

## Quick Start

```bash
npm install
cp .env.example .env
# Set GEMINI_API_KEY and an explicit GEMINI_MODEL to enable the AI Co-Pilot
npm run dev
```

Open `http://localhost:3000`.

### Production Run

```bash
export NODE_ENV=production
export SESSION_SECRET="$(openssl rand -hex 32)"
export GEMINI_API_KEY="your-key"
export GEMINI_MODEL="your-supported-gemini-model"
npm run build
npm start
```

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server on port 3000 |
| `npm run lint` | TypeScript check (`tsc --noEmit`) |
| `npm test` | Run unit tests (`tsx --test src/lib/bioOs.test.ts`) |
| `npm run build` | Build frontend (`dist/`) and server (`dist/server.mjs`) |
| `npm start` | Run production server (`node dist/server.mjs`) |
| `npm run clean` | Remove `dist/` and `.data/` |

## Environment Variables

- `GEMINI_API_KEY` — Server-side API key for Gemini AI Co-Pilot (never exposed to browser).
- `GEMINI_MODEL` — Optional model override for the 3-tier `LlmRouter` (see `.env.example`).
- `SESSION_SECRET` — Recommended (`>= 16` chars) in production for persistent sessions across restarts/instances. If unset, `server.ts` logs a warning and generates an ephemeral CSPRNG secret per boot.
- `DATABASE_URL` — `postgres://` / `postgresql://` (wired to `PostgresRepository` via `pg.Pool`) or SQLite path (`file:./.data/bio_research_os.sqlite`).
- `REDIS_URL` — Optional `redis://` / `rediss://` URL for BullMQ (`src/server/jobQueue.ts`). If unset in `server.ts`, production logs `job_queue.redis_unset_prod_fallback` and falls back to a single-instance in-memory queue.
- `R2_ACCOUNT_ID` / `R2_BUCKET` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` (or `S3_*`) — Optional Cloudflare R2 / S3 / GCS presigned upload configuration.
- `APP_URL` — Public service URL.

## Infrastructure Integration Status

| Component | Status | Verified Truth & Caveats |
| --- | --- | --- |
| **RO-Crate 1.3** (`src/lib/roCrateExport.ts`) | **FULLY WIRED** | Emits `https://w3id.org/ro/crate/1.3`, canonical `https://bioschemas.org/terms/*` URIs, `MINSEQE 1.0`, SHA-256 digests, Negative-Result Ledger (`NR-*`), RUO disclaimer, and pre-export validation. Caveat: `datasets/*` entries are referenced in `hasPart` as metadata/SHA-256 only — raw dataset blobs are not zipped. |
| **PostgreSQL** (`src/server/repository.ts`) | **FULLY WIRED** | `createAsyncRepository()` routes `postgres://` / `postgresql://` to `PostgresRepository` (`pg.Pool`, PgBouncer `transaction`-mode safe, idempotent SQL migrations `001`/`002`, parameterized SQL, `healthCheck()`, pool wait metrics). Caveats: `ApiKeyStore`, `ImmutableAuditLogStore`, and `ShareSnapshotStore` remain SQLite WAL-only; unit tests use a mock `PgPoolLike` (not yet verified against a live PostgreSQL 16 instance). |
| **Cloudflare R2 / S3** (`src/server/objectStorage.ts`) | **PARTIAL** | Pure-crypto AWS SigV4 presigner (`PUT`/`GET`/`HEAD`), policy guards, and server routes (`/api/projects/:id/storage/presign-upload`, `confirm-upload` with live `HEAD` checksum verification, `presign-download`) are wired. Caveats: zero frontend calls exist in `src/` yet; not verified against a live bucket. |
| **BullMQ / Redis** (`src/server/jobQueue.ts`) | **PARTIAL** | Real `bullmq` `Queue`/`Worker` + `ioredis` wired when `REDIS_URL` is set, with idempotency, backoff, timeouts, SSE progress, and W3C `traceparent` propagation. Caveats: `jobs`, `payloads`, and `idempotencyIndex` are in-memory `Map`s (not durable across API restarts or shared with separate worker processes); `server.ts` falls back to in-memory in production if `REDIS_URL` is unset; not verified against a live Redis server. |

## Hybrid Companion Backend (`services/bio-engine/`)

For full negative-binomial GLM differential expression (`PyDESeq2`) and PostgreSQL persistence:

```bash
cd services/bio-engine
export POSTGRES_PASSWORD="choose-a-strong-password"
docker compose up --build
```

Exposes `GET /health` and `POST /v1/deg/analyze` (`method: "pydeseq2" | "welch_scipy"`).

## License

Licensed under the [Apache License 2.0](./LICENSE).
