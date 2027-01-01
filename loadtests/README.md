# Bio-Research OS — Staging Load Tests & SLO Verification

> **Safety Rule:** Never run these scripts against production (`bioresearch.ai.studio`). Both scripts abort immediately if pointed at `bioresearch.ai.studio`.

## Initial SLO Targets
| Service | Metric | Target |
| --- | --- | --- |
| Express REST API | Availability | >= 99.5% (`< 0.5%` error rate) |
| Express REST API | p95 latency (excluding async compute) | `< 300 ms` |
| Compute Queue (`BullMQ` -> `bio-engine`) | Queue start delay | `< 10 s` under concurrent submissions |
| Compute Queue backpressure | Saturation behavior | Clean HTTP `429` without process crash |

## 1. Grafana k6 — Express REST API
```bash
# Against staging
BASE_URL=https://staging.bio-research-os.internal \
  VUS=20 DURATION=1m \
  k6 run loadtests/api.k6.js

# Against local dev
BASE_URL=http://localhost:3000 VUS=10 DURATION=30s k6 run loadtests/api.k6.js
```

## 2. Locust — Async PyDESeq2 Queue & Direct `bio-engine`
```bash
# Queue mode (measures queue_start_wait_ms < 10s and HTTP 429 backpressure)
MODE=queue PROJECT_ID=PRJ-KRAS-01 \
  locust -f loadtests/bio_engine_locust.py \
  --host http://localhost:3000 --users 10 --spawn-rate 2 --run-time 1m --headless

# Direct FastAPI bio-engine mode (verifies raw-integer guard returns HTTP 400 on floats)
MODE=direct BIO_ENGINE_TOKEN=$BIO_ENGINE_TOKEN \
  locust -f loadtests/bio_engine_locust.py \
  --host http://127.0.0.1:8000 --users 8 --spawn-rate 2 --run-time 1m --headless
```

## 3. Prometheus Scrape Targets
- Express API: `GET /metrics` (set `METRICS_TOKEN` env var in staging/prod; scrape with `Authorization: Bearer <METRICS_TOKEN>`).
- FastAPI `bio-engine`: `GET /metrics` (same optional `METRICS_TOKEN` Bearer guard).
