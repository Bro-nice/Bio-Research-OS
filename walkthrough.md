# Security Summary

## Reviewed Files
- `/server.ts`
- `/src/server/logger.ts`
- `/src/server/middleware.ts`
- `/src/server/repository.ts`
- `/src/server/migrations/001_initial.sql`
- `/src/server/objectStorage.ts`
- `/src/server/jobQueue.ts`
- `/src/lib/provenance.ts`
- `/src/lib/apiKeys.ts`
- `/src/lib/auditLog.ts`
- `/src/lib/e2ee.ts`
- `/src/lib/semanticExport.ts`
- `/src/lib/publicationBundle.ts`
- `/src/workers/pyodideWorker.ts`
- `/src/workers/biowasmWorker.ts`
- `/services/bio-engine/main.py`
- `/services/bio-engine/Dockerfile`
- `/docker-compose.yml`
- `/firebase-applet-config.json`

## Issues Resolved
| Severity | File | Issue | Resolution |
| --- | --- | --- | --- |
| Critical | `/services/bio-engine/main.py` | Arbitrary `h5ad_path` passed directly into `sc.read_h5ad()` allowed filesystem path traversal. | Confined paths to `ALLOWED_DATA_DIR` using `os.path.realpath`, strict prefix boundary check, null-byte rejection, and `.h5ad` extension enforcement. |
| High | `/server.ts` | JWT verification did not check header `alg === 'HS256'` or require a finite numeric `exp` claim. | Enforced `header.alg === 'HS256'`, finite future numeric `exp`, and non-empty `id` inside `verifyToken()`. |
| High | `/server.ts`, `/src/server/middleware.ts` | Missing strict origin validation, rate limiting, and schema validation on mutation endpoints. | Added strict CORS/CSRF origin middleware (no wildcard `*`), sliding-window rate limiters (general API, auth, AI Co-Pilot), and Zod validation schemas across mutation routes. |
| High | `/src/lib/provenance.ts` | Outbound PII/PHI scrubbing omitted patient names, dates of birth, street addresses, clinical/encounter IDs, and IPv4 addresses. | Expanded deterministic `stripPiiForExternalApi()` coverage while preserving scientific gene symbols (`EGFR`, `DUSP6`, `TP53`). |
| High | `/src/lib/provenance.ts` | `canDeleteNode()` did not explicitly block deletion of root `project` nodes. | Updated `canDeleteNode()` to reject `project`, `task`, `result`, and `immutable: true` nodes (HTTP 403). |
| High | `/src/workers/pyodideWorker.ts`, `/src/workers/biowasmWorker.ts`, `/src/components/NotebookView.tsx`, `/src/components/PipelineView.tsx` | Missing hard execution timeouts, input/output size caps, and outbound network isolation for browser compute workers. | Added 30s worker limits, 45s caller watchdogs with `worker.terminate()`, input/stdout caps, filename traversal stripping, fetch/XHR/WebSocket allowlist, and Python `urllib`/`socket` lockdown. |
| Medium | `/services/bio-engine/main.py`, `/services/bio-engine/Dockerfile` | Container ran as root without optional service-to-service token verification or wildcard-free CORS. | Added non-root `appuser`, `/data` ownership, `HEALTHCHECK`, optional constant-time `BIO_ENGINE_TOKEN` bearer auth, and explicit `ALLOWED_ORIGINS` CORS filtering. |
| Medium | `/server.ts`, `/src/server/objectStorage.ts` | Leading-dot filenames were not stripped on upload and object keys lacked namespace enforcement. | Stripped leading dots, allowlisted genomic extensions, and confined signed S3/GCS URLs to `projects/<projectId>/`. |
| Low | `/src/lib/bioOs.test.ts` | Audit trigger test queried non-existent table `audit_entries` instead of `audit_logs`. | Updated test to verify `UPDATE`/`DELETE` trigger rejection directly against `audit_logs`. |

## Safeguards Verified
| Area | Status | Notes |
| --- | --- | --- |
| Password & API key storage | Verified | `scrypt` + per-user random salt + `timingSafeEqual`; API keys SHA-256 hashed at rest with owner scoping. |
| SQL parameterization | Verified | All SQLite WAL and PostgreSQL 16 (`pg`) queries use positional placeholders (`?` / `$1..$n`). |
| XSS & HTML escaping | Verified | Zero `dangerouslySetInnerHTML`/`innerHTML`/`outerHTML`/`document.write` usage; `publicationBundle.ts` escapes HTML and script-embedded JSON (`<`, `>`, `&`, `\u2028`, `\u2029`). |
| Dependency audit (`bun audit`) | Verified (info) | Zero critical/high advisories; 3 moderate transitive advisories limited to build-time `vite-plugin-pwa > workbox-build > glob/minimatch` dev tooling. |
| Firebase & Google OAuth | Verified | `firebase-applet-config.json` contains only standard public Web client identifiers; Drive OAuth token stays strictly in JS memory. |
| E2EE helper | Verified | AES-256-GCM with PBKDF2-SHA256 (100k iterations) and fresh random salt/IV. |

## PoC Verification
- **Path Traversal (`/v1/scrna/qc`)**: A request supplying `h5ad_path: "../../etc/passwd"` or a non-`.h5ad` path is rejected by `_confine_data_path` before reaching `scanpy.read_h5ad`.
- **Tampered / `alg: none` JWT**: A token lacking `header.alg === "HS256"` or omitting a valid future numeric `exp` claim is rejected by `verifyToken()`, returning HTTP 401.
- **Cross-Origin Mutation & Flooding**: State-changing `/api/*` requests from unrecognized `Origin` headers receive HTTP 403; exceeding sliding-window limits returns HTTP 429 with `Retry-After`.
- **Immutable Provenance Guard**: Attempting `DELETE /api/projects/:id/graph/nodes/:nodeId` on any `project`, `task`, `result`, or immutable node returns HTTP 403.
- **PII Scrubbing Before LLM Call**: Both user prompt and serialized project context pass through `stripPiiForExternalApi()` prior to `ai.interactions.create()`, redacting emails, SSNs, MRNs, encounter IDs, DOBs, names, addresses, phones, and IPv4 addresses while preserving gene symbols (covered by unit test).
- **Worker Isolation**: Pyodide worker blocks arbitrary `fetch`, `WebSocket`, `XMLHttpRequest`, `EventSource`, `urllib`, and `socket` connections; hung workers are terminated by the 45s caller watchdog.
