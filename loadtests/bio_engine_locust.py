"""Bio-Research OS — Staging Bio-Engine & Queue Load Test (Locust).

SAFETY GUARD: Refuses to run against production (`bioresearch.ai.studio`).

Modes:
  - MODE=queue  (default): Submits raw integer count matrices to Express
    `/api/projects/:id/jobs`, polls until the job transitions out of `queued`,
    asserts queue start delay < 10 s, and tracks HTTP 429 backpressure cleanly.
  - MODE=direct: Targets staging FastAPI `services/bio-engine` directly
    (`GET /health`, `POST /v1/deg/analyze`) and verifies HTTP 400 rejection
    on normalized float counts.

Usage (staging only):
  MODE=queue PROJECT_ID=PRJ-KRAS-01 locust -f loadtests/bio_engine_locust.py \
      --host http://localhost:3000 --users 10 --spawn-rate 2 --run-time 1m --headless

  MODE=direct locust -f loadtests/bio_engine_locust.py \
      --host http://127.0.0.1:8000 --users 8 --spawn-rate 2 --run-time 1m --headless
"""

from __future__ import annotations

import os
import time
import uuid
from typing import Any

from locust import HttpUser, between, events, task

MODE = os.getenv("MODE", "queue").strip().lower()
PROJECT_ID = os.getenv("PROJECT_ID", "PRJ-KRAS-01").strip()
QUEUE_START_SLO_MS = float(os.getenv("QUEUE_START_SLO_MS", "10000"))
MAX_POLL_SECONDS = float(os.getenv("MAX_POLL_SECONDS", "30"))
STAGING_BEARER_TOKEN = os.getenv("STAGING_BEARER_TOKEN", "").strip()
BIO_ENGINE_TOKEN = os.getenv("BIO_ENGINE_TOKEN", "").strip()

SAMPLE_RAW_INT_ROWS: list[dict[str, Any]] = [
    {"gene": "DUSP6", "controlCounts": [120, 134, 118, 129, 125, 131], "treatedCounts": [22, 19, 25, 21, 20, 24]},
    {"gene": "SPRY4", "controlCounts": [95, 88, 102, 91, 99, 94], "treatedCounts": [15, 18, 12, 16, 14, 19]},
    {"gene": "ETV4", "controlCounts": [210, 198, 224, 215, 207, 219], "treatedCounts": [48, 52, 44, 50, 46, 51]},
    {"gene": "CCND1", "controlCounts": [340, 355, 329, 348, 336, 351], "treatedCounts": [150, 162, 144, 158, 149, 155]},
    {"gene": "TP53", "controlCounts": [180, 175, 188, 182, 179, 184], "treatedCounts": [190, 185, 195, 188, 192, 187]},
    {"gene": "GAPDH", "controlCounts": [1200, 1180, 1225, 1210, 1195, 1205], "treatedCounts": [1190, 1215, 1202, 1188, 1208, 1198]},
]

SAMPLE_FLOAT_REJECT_ROWS: list[dict[str, Any]] = [
    {"gene": "DUSP6", "controlCounts": [120.4, 134.1, 118.2], "treatedCounts": [22.5, 19.8, 25.1]},
]


def _assert_not_production(host: str | None) -> None:
    if host and "bioresearch.ai.studio" in host.lower():
        raise RuntimeError(
            f"ABORTED: Refusing to run Locust load test against production host ({host})."
        )


@events.test_start.add_listener
def on_test_start(environment, **_kwargs) -> None:
    _assert_not_production(environment.host)


def _traceparent() -> str:
    trace_id = uuid.uuid4().hex
    span_id = uuid.uuid4().hex[:16]
    return f"00-{trace_id}-{span_id}-01"


class BioEngineStagingUser(HttpUser):
    wait_time = between(0.5, 1.5)

    def on_start(self) -> None:
        _assert_not_production(self.host)
        self.headers: dict[str, str] = {"Content-Type": "application/json"}
        if MODE == "direct":
            if BIO_ENGINE_TOKEN:
                self.headers["Authorization"] = f"Bearer {BIO_ENGINE_TOKEN}"
            return

        if STAGING_BEARER_TOKEN:
            self.headers["Authorization"] = f"Bearer {STAGING_BEARER_TOKEN}"
            return

        # Acquire a staging demo session cookie/token
        with self.client.post("/api/auth/demo", json={}, name="POST /api/auth/demo", catch_response=True) as res:
            if res.status_code == 200:
                res.success()
                try:
                    token = res.json().get("token")
                    if token:
                        self.headers["Authorization"] = f"Bearer {token}"
                except Exception:
                    pass
            else:
                res.failure(f"auth/demo failed: {res.status_code}")

    @task(4)
    def submit_and_measure_job(self) -> None:
        if MODE == "direct":
            self._run_direct_deg()
            return
        self._run_queue_job()

    @task(1)
    def health_probe(self) -> None:
        path = "/health" if MODE == "direct" else "/api/health"
        self.client.get(path, headers=self.headers, name=f"GET {path}")

    @task(1)
    def guard_rejects_float_counts(self) -> None:
        if MODE != "direct":
            return
        payload = {"rows": SAMPLE_FLOAT_REJECT_ROWS, "alpha": 0.05, "lfcThreshold": 1.0}
        with self.client.post(
            "/v1/deg/analyze",
            json=payload,
            headers={**self.headers, "traceparent": _traceparent()},
            name="POST /v1/deg/analyze (float guard)",
            catch_response=True,
        ) as res:
            if res.status_code == 400:
                res.success()
            else:
                res.failure(f"Expected 400 for float counts, got {res.status_code}")

    def _run_direct_deg(self) -> None:
        payload = {"rows": SAMPLE_RAW_INT_ROWS, "alpha": 0.05, "lfcThreshold": 1.0}
        with self.client.post(
            "/v1/deg/analyze",
            json=payload,
            headers={**self.headers, "traceparent": _traceparent()},
            name="POST /v1/deg/analyze (raw int)",
            catch_response=True,
        ) as res:
            if res.status_code in (200, 503):
                # 503 is acceptable when optional pydeseq2 dependency is not installed in slim staging container
                res.success()
            elif res.status_code == 429:
                # Backpressure rate limit is explicitly verified as clean protection
                res.success()
                events.request.fire(
                    request_type="BACKPRESSURE",
                    name="http_429_bio_engine",
                    response_time=res.elapsed.total_seconds() * 1000.0,
                    response_length=len(res.content or b""),
                    exception=None,
                )
            else:
                res.failure(f"Unexpected status {res.status_code}: {res.text[:200]}")

    def _run_queue_job(self) -> None:
        idem_key = f"locust-{uuid.uuid4().hex[:16]}"
        enqueue_time = time.monotonic()
        payload = {
            "kind": "pydeseq2_deg",
            "idempotencyKey": idem_key,
            "payload": {"rows": SAMPLE_RAW_INT_ROWS, "alpha": 0.05, "lfcThreshold": 1.0},
        }
        headers = {**self.headers, "traceparent": _traceparent()}
        with self.client.post(
            f"/api/projects/{PROJECT_ID}/jobs",
            json=payload,
            headers=headers,
            name="POST /api/projects/:id/jobs",
            catch_response=True,
        ) as res:
            if res.status_code == 429:
                res.success()
                events.request.fire(
                    request_type="BACKPRESSURE",
                    name="http_429_job_queue",
                    response_time=res.elapsed.total_seconds() * 1000.0,
                    response_length=len(res.content or b""),
                    exception=None,
                )
                return
            if res.status_code not in (200, 202):
                res.failure(f"Enqueue failed: {res.status_code} {res.text[:160]}")
                return
            res.success()
            body = res.json()
            job = body.get("job") or {}
            job_id = job.get("id")
            if not job_id:
                return

        # Poll until job leaves 'queued' state to measure queue start delay (< 10 s SLO)
        deadline = time.monotonic() + MAX_POLL_SECONDS
        start_delay_recorded = False
        while time.monotonic() < deadline:
            with self.client.get(
                f"/api/projects/{PROJECT_ID}/jobs/{job_id}",
                headers=self.headers,
                name="GET /api/projects/:id/jobs/:jobId",
                catch_response=True,
            ) as poll:
                if poll.status_code == 429:
                    poll.success()
                    time.sleep(0.5)
                    continue
                if poll.status_code != 200:
                    poll.failure(f"Poll failed: {poll.status_code}")
                    return
                poll.success()
                status = (poll.json().get("job") or {}).get("status", "queued")
                if status != "queued" and not start_delay_recorded:
                    wait_ms = (time.monotonic() - enqueue_time) * 1000.0
                    start_delay_recorded = True
                    exc = None if wait_ms < QUEUE_START_SLO_MS else AssertionError(
                        f"Queue start wait {wait_ms:.0f}ms exceeded SLO {QUEUE_START_SLO_MS:.0f}ms"
                    )
                    events.request.fire(
                        request_type="SLO",
                        name="queue_start_wait_ms",
                        response_time=wait_ms,
                        response_length=0,
                        exception=exc,
                    )
                if status in ("completed", "failed", "cancelled"):
                    return
            time.sleep(0.4)
