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
|  - Strict SESSION_SECRET enforcement when NODE_ENV=production        |
|  - ACID SQLite WAL persistence (src/server/repository.ts)            |
|  - Immutable provenance guards (HTTP 403 on result/task delete)      |
|  - PII/PHI scrubbing prior to external LLM requests                  |
|  - Gemini Interactions API (explicit process.env.GEMINI_MODEL)       |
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
- **One-Click RO-Crate 1.1 Export (`src/lib/roCrateExport.ts`)**: Bundles `ro-crate-metadata.json` (JSON-LD 1.1 mapped to W3C PROV-O), `pipeline/workflow.yaml`, `pipeline/nextflow.config` (`nf-core/rnaseq`), `manifest/sha256_manifest.txt`, `notebook/analysis.py`, and `audit/claims_and_negative_results.json` into a single downloadable `.zip`.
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
- `GEMINI_MODEL` — **Required** for AI Co-Pilot requests (explicit GA Gemini model ID; no hidden default).
- `SESSION_SECRET` — **Required** (`>= 16` chars) when `NODE_ENV=production`.
- `DATABASE_URL` — Optional SQLite path (`file:./.data/bio_research_os.sqlite`). Passing `postgres://` fails loudly until wired to the external PostgreSQL adapter.
- `APP_URL` — Public service URL.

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
