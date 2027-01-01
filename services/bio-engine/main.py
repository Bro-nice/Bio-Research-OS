"""
Bio-Research OS — Scientific Core & Provenance API (FastAPI + PyDESeq2 / Scanpy / SciPy)

Production companion service for workloads that exceed browser WebAssembly:
- Full negative-binomial GLM differential expression via PyDESeq2 (or R/Bioconductor bridge)
- Single-cell QC & normalization hooks via Scanpy / AnnData
- Strict Pydantic v2 validation for RO-Crate 1.3 provenance metadata & typed claims
- Optional Rust hot-path acceleration via bio_rust_core (PyO3 + SHA-256 + FASTQ parser)
"""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import secrets
import time
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

ALLOWED_DATA_DIR = os.path.realpath(os.getenv("BIO_ENGINE_DATA_DIR", "/data"))
BIO_ENGINE_TOKEN = os.getenv("BIO_ENGINE_TOKEN", "").strip()

app = FastAPI(
    title="Bio-Research OS Scientific Core & Provenance API",
    version="1.3.0",
    description=(
        "Containerized Python control plane for PyDESeq2, Scanpy, R/Bioconductor bridges, "
        "Pydantic RO-Crate 1.3 validation, and optional Rust PyO3 hot paths."
    ),
)

_raw_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(",") if o.strip() and o.strip() != "*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_raw_origins or ["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type", "X-Request-Id", "Traceparent"],
)


def _structured_error_payload(status: int, code: str, message: str, details: Any = None) -> Dict[str, Any]:
    return {
        "error": {
            "code": code,
            "status": status,
            "message": message,
            "details": details,
        },
        "detail": message,
    }


@app.exception_handler(HTTPException)
async def http_exception_handler(_request: Request, exc: HTTPException) -> JSONResponse:
    if isinstance(exc.detail, dict):
        code = str(exc.detail.get("code") or f"BIO_ENGINE_HTTP_{exc.status_code}")
        message = str(exc.detail.get("message") or exc.detail)
        details = exc.detail.get("details")
    else:
        code = f"BIO_ENGINE_HTTP_{exc.status_code}"
        message = str(exc.detail)
        details = None
    return JSONResponse(
        status_code=exc.status_code,
        content=_structured_error_payload(exc.status_code, code, message, details),
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=_structured_error_payload(
            422,
            "BIO_ENGINE_VALIDATION_ERROR",
            "Request payload failed schema validation.",
            exc.errors(),
        ),
    )


def require_service_token(authorization: Optional[str] = Header(default=None)) -> None:
    """When BIO_ENGINE_TOKEN is set, require constant-time Bearer token authentication on compute routes."""
    if not BIO_ENGINE_TOKEN:
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing service Bearer token.")
    provided = authorization[7:].strip()
    if not hmac.compare_digest(provided, BIO_ENGINE_TOKEN):
        raise HTTPException(status_code=403, detail="Invalid service Bearer token.")


def _confine_data_path(user_path: str, allowed_ext: str) -> str:
    if "\x00" in user_path:
        raise HTTPException(status_code=400, detail="Invalid file path.")
    candidate = user_path.strip()
    if not candidate.lower().endswith(allowed_ext):
        raise HTTPException(status_code=400, detail=f"Only {allowed_ext} files are permitted.")
    joined = candidate if os.path.isabs(candidate) else os.path.join(ALLOWED_DATA_DIR, candidate)
    resolved = os.path.realpath(joined)
    if not resolved.startswith(ALLOWED_DATA_DIR + os.sep):
        raise HTTPException(status_code=403, detail="Access denied: file path escapes configured data directory.")
    return resolved


def validate_raw_integer_counts(
    rows: Sequence[Any],
    method: str,
) -> List[str]:
    """Validate replicate alignment and strict raw unnormalized non-negative integer counts for PyDESeq2.

    Returns a list of actionable warning strings (for non-fatal issues in exploratory methods).
    Raises ValueError on invalid inputs.
    """
    if len(rows) < 2:
        raise ValueError("Differential expression requires at least 2 gene rows.")

    first_ctrl = getattr(rows[0], "control_counts", None)
    first_trt = getattr(rows[0], "treated_counts", None)
    if first_ctrl is None or first_trt is None:
        raise ValueError("Each row must provide control_counts and treated_counts arrays.")

    n_ctrl = len(first_ctrl)
    n_trt = len(first_trt)
    if n_ctrl < 2 or n_trt < 2:
        raise ValueError(
            f"At least 2 replicates per condition are required (got n_ctrl={n_ctrl}, n_trt={n_trt})."
        )

    fractional_count = 0
    for r in rows:
        gene = str(getattr(r, "gene", "unknown"))
        ctrl_vals = getattr(r, "control_counts", [])
        trt_vals = getattr(r, "treated_counts", [])
        if len(ctrl_vals) != n_ctrl or len(trt_vals) != n_trt:
            raise ValueError("All genes must have identical replicate counts for control and treated groups.")

        for grp_name, vals in (("control", ctrl_vals), ("treated", trt_vals)):
            for idx, v in enumerate(vals):
                if isinstance(v, bool) or not isinstance(v, (int, float)):
                    raise ValueError(
                        f"Gene '{gene}' ({grp_name}[{idx}]) has non-numeric count {v!r}; raw counts must be non-negative integers."
                    )
                if not math.isfinite(float(v)):
                    raise ValueError(
                        f"Gene '{gene}' ({grp_name}[{idx}]) has non-finite value {v!r}; remove NaN/Infinity before DE analysis."
                    )
                if v < 0:
                    raise ValueError(
                        f"Gene '{gene}' ({grp_name}[{idx}]) contains negative count {v}; RNA-seq raw counts must be >= 0."
                    )
                if isinstance(v, float):
                    fractional_count += 1
                    if method == "pydeseq2":
                        raise ValueError(
                            f"PyDESeq2 requires raw unnormalized integer counts. Gene '{gene}' ({grp_name}[{idx}]) "
                            f"supplied float/normalized value {v}. Provide raw integer counts (e.g. featureCounts/tximport rounded) "
                            "or explicitly run method='welch_scipy' as an exploratory sensitivity check."
                        )

    warnings: List[str] = []
    if fractional_count > 0 and method != "pydeseq2":
        warnings.append(
            f"Detected {fractional_count} fractional/float value(s); exploratory sensitivity check only."
        )
    return warnings


def build_design_warnings(
    n_ctrl: int,
    n_trt: int,
    lib_sizes: Sequence[float],
    top5_shares: Sequence[float],
    method: str,
) -> List[str]:
    """Emit deterministic scientific guardrails (small-sample power, imbalance, library/composition skew)."""
    warnings: List[str] = []
    min_arm = min(n_ctrl, n_trt)
    max_arm = max(n_ctrl, n_trt)

    if min_arm < 6:
        warnings.append(
            f"Small replicate count (n={n_ctrl} vs n={n_trt}): Schurch et al. (2016) showed n=3 detects only "
            "~20-40% of true DE genes; >=6 replicates per condition are recommended (>=12 for small fold changes)."
        )
    if min_arm >= 1 and max_arm / min_arm >= 2.0:
        warnings.append(
            f"Unbalanced replicate design ({n_ctrl}:{n_trt}); unequal group sizes can distort power and dispersion estimation."
        )
    positive_libs = [float(x) for x in lib_sizes if math.isfinite(float(x)) and float(x) > 0]
    if len(positive_libs) >= 2:
        ratio = max(positive_libs) / min(positive_libs)
        if ratio >= 3.0:
            warnings.append(
                f"Extreme library-size imbalance detected (max/min depth ratio {ratio:.2f}x). "
                "Prefer PyDESeq2 median-of-ratios normalization over naive CPM."
            )
    if top5_shares and max(top5_shares) >= 0.45:
        warnings.append(
            f"Composition skew warning: top 5 genes account for {max(top5_shares) * 100:.1f}% of counts in at least one sample. "
            "Naive CPM/log2-CPM can induce false positives."
        )
    if method == "welch_scipy":
        warnings.append(
            "Exploratory sensitivity check only: SciPy Welch's t-test on log2(CPM+1) is NOT equivalent to PyDESeq2 negative-binomial GLM."
        )
    return warnings


_TRACEPARENT_RE = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$", re.IGNORECASE)
_SECRET_VALUE_RE = re.compile(
    r"(Bearer\s+[A-Za-z0-9._~+/=-]+|sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})",
    re.IGNORECASE,
)


def parse_traceparent(header: Optional[str]) -> Tuple[str, Optional[str]]:
    """Parse W3C traceparent header; mint a fresh trace_id if absent or invalid."""
    if header:
        m = _TRACEPARENT_RE.match(header.strip())
        if m and m.group(1) != "0" * 32:
            return m.group(1).lower(), m.group(2).lower()
    return secrets.token_hex(16), None


def format_traceparent(trace_id: str, span_id: str) -> str:
    return f"00-{trace_id}-{span_id}-01"


def scrub_telemetry_str(text: str) -> str:
    return _SECRET_VALUE_RE.sub("[REDACTED]", text[:500])


_METRICS: Dict[str, Any] = {
    "requests_total": {},
    "request_duration_sum": 0.0,
    "request_duration_count": 0,
    "deg_duration_sum": 0.0,
    "deg_duration_count": 0,
    "deg_errors_total": 0,
}


def render_prometheus_metrics() -> str:
    lines = [
        "# HELP bio_engine_requests_total Total HTTP requests handled by bio-engine.",
        "# TYPE bio_engine_requests_total counter",
    ]
    for (method, path, status), count in sorted(_METRICS["requests_total"].items()):
        lines.append(
            f'bio_engine_requests_total{{method="{method}",path="{path}",status="{status}"}} {count}'
        )
    lines.extend(
        [
            "# HELP bio_engine_request_duration_seconds Total request latency summary.",
            "# TYPE bio_engine_request_duration_seconds summary",
            f'bio_engine_request_duration_seconds_sum {_METRICS["request_duration_sum"]:.6f}',
            f'bio_engine_request_duration_seconds_count {_METRICS["request_duration_count"]}',
            "# HELP bio_engine_deg_duration_seconds Total PyDESeq2/SciPy DE execution time summary.",
            "# TYPE bio_engine_deg_duration_seconds summary",
            f'bio_engine_deg_duration_seconds_sum {_METRICS["deg_duration_sum"]:.6f}',
            f'bio_engine_deg_duration_seconds_count {_METRICS["deg_duration_count"]}',
            "# HELP bio_engine_deg_errors_total Total failed DE executions.",
            "# TYPE bio_engine_deg_errors_total counter",
            f'bio_engine_deg_errors_total {_METRICS["deg_errors_total"]}',
        ]
    )
    return "\n".join(lines) + "\n"


@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    start = time.perf_counter()
    trace_id, parent_span_id = parse_traceparent(request.headers.get("traceparent"))
    span_id = secrets.token_hex(8)
    response = await call_next(request)
    duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
    duration_s = duration_ms / 1000.0

    key = (request.method, request.url.path, str(response.status_code))
    _METRICS["requests_total"][key] = _METRICS["requests_total"].get(key, 0) + 1
    _METRICS["request_duration_sum"] += duration_s
    _METRICS["request_duration_count"] += 1

    response.headers["traceparent"] = format_traceparent(trace_id, span_id)
    print(
        json.dumps(
            {
                "service": os.getenv("OTEL_SERVICE_NAME", "bio-engine"),
                "traceId": trace_id,
                "spanId": span_id,
                "parentSpanId": parent_span_id,
                "method": request.method,
                "path": scrub_telemetry_str(request.url.path),
                "status": response.status_code,
                "durationMs": duration_ms,
                "requestId": scrub_telemetry_str(request.headers.get("x-request-id", "")),
            }
        ),
        flush=True,
    )
    return response


@app.get("/metrics", response_class=PlainTextResponse)
def metrics_endpoint(authorization: Optional[str] = Header(default=None)) -> PlainTextResponse:
    metrics_token = os.getenv("METRICS_TOKEN", "").strip()
    if metrics_token:
        provided = authorization[7:].strip() if authorization and authorization.startswith("Bearer ") else ""
        if not hmac.compare_digest(provided, metrics_token):
            raise HTTPException(status_code=401, detail="Unauthorized metrics scrape.")
    return PlainTextResponse(
        content=render_prometheus_metrics(),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


class CountRow(BaseModel):
    gene: str = Field(..., min_length=1, max_length=64)
    # Kept as Any so float values (including 10.0) are NOT silently coerced to int by Pydantic v2
    control_counts: List[Any] = Field(..., min_length=2)
    treated_counts: List[Any] = Field(..., min_length=2)


class DeseqRequest(BaseModel):
    project_id: str = Field(..., min_length=1, max_length=80)
    dataset_sha256: str = Field(..., min_length=1, max_length=128)
    rows: List[CountRow] = Field(..., min_length=2, max_length=60_000)
    lfc_threshold: float = Field(default=1.0, gt=0.0, le=20.0)
    padj_threshold: float = Field(default=0.05, gt=0.0, le=1.0)
    method: Literal["pydeseq2", "welch_scipy", "r_deseq2_script"] = "pydeseq2"


class DeseqGeneResult(BaseModel):
    gene: str
    base_mean: float
    log2_fold_change: float
    pvalue: float
    padj: float
    regulation: Literal["Up", "Down", "NS"]


class DeseqResponse(BaseModel):
    project_id: str
    engine: str
    input_sha256: str
    results_sha256: str
    tested_genes: int
    significant_genes: int
    rows: List[DeseqGeneResult]
    warning: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)
    pca_recommendation: Optional[str] = None


class RoCrateEntity(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    id: str = Field(..., alias="@id", min_length=1)
    type: Any = Field(..., alias="@type")
    bioos_sha256: Optional[str] = Field(default=None, alias="bioos:sha256")


class RoCratePayload(BaseModel):
    model_config = ConfigDict(extra="allow", populate_by_name=True)

    context: Any = Field(..., alias="@context")
    graph: List[RoCrateEntity] = Field(..., alias="@graph", min_length=2)


class RoCrateValidationResponse(BaseModel):
    valid: bool
    entity_count: int
    prov_entities: int
    prov_activities: int
    hashed_entities: int
    missing_hashes: List[str]
    errors: List[str]


class ClaimAssertionSchema(BaseModel):
    target: str = Field(..., min_length=1)
    metric: Literal["log2FC", "padj", "controlMeanCpm", "treatedMeanCpm", "meanPhred"]
    op: Literal["<", "<=", ">", ">="]
    value: float
    max_padj: Optional[float] = None


class ClaimVerifyRequest(BaseModel):
    assertion: ClaimAssertionSchema
    observed_value: float
    observed_padj: Optional[float] = None


class ClaimVerifyResponse(BaseModel):
    status: Literal["VALID", "INVALIDATED"]
    reason: str
    observed_value: float


class ScanpyQcRequest(BaseModel):
    h5ad_path: str = Field(..., min_length=1)
    min_genes: int = Field(default=200, ge=1)
    min_cells: int = Field(default=3, ge=1)
    max_pct_mt: float = Field(default=15.0, gt=0.0, le=100.0)


@app.get("/health")
def health() -> Dict[str, Any]:
    def check_module(name: str) -> bool:
        try:
            __import__(name)
            return True
        except Exception:
            return False

    return {
        "status": "ok",
        "service": "bio-research-os-engine",
        "version": "1.3.0",
        "pydeseq2_available": check_module("pydeseq2"),
        "scanpy_available": check_module("scanpy"),
        "polars_available": check_module("polars"),
        "bio_rust_core_available": check_module("bio_rust_core"),
    }


def _sha256_bytes(data: bytes) -> str:
    try:
        import bio_rust_core  # type: ignore

        return str(bio_rust_core.sha256_hex(data))
    except Exception:
        return hashlib.sha256(data).hexdigest()


@app.post("/v1/rocrate/validate", response_model=RoCrateValidationResponse)
def validate_rocrate(payload: RoCratePayload) -> RoCrateValidationResponse:
    errors: List[str] = []
    ids = {e.id for e in payload.graph}
    if "ro-crate-metadata.json" not in ids:
        errors.append("Missing required 'ro-crate-metadata.json' descriptor entity.")
    if "./" not in ids:
        errors.append("Missing required root dataset entity './'.")

    prov_entities = 0
    prov_activities = 0
    hashed_entities = 0
    missing_hashes: List[str] = []

    for ent in payload.graph:
        types = ent.type if isinstance(ent.type, list) else [ent.type]
        if "prov:Activity" in types:
            prov_activities += 1
        if "prov:Entity" in types:
            prov_entities += 1
            if ent.id.startswith("#"):
                if ent.bioos_sha256 and len(ent.bioos_sha256) >= 32:
                    hashed_entities += 1
                else:
                    missing_hashes.append(ent.id)

    return RoCrateValidationResponse(
        valid=len(errors) == 0,
        entity_count=len(payload.graph),
        prov_entities=prov_entities,
        prov_activities=prov_activities,
        hashed_entities=hashed_entities,
        missing_hashes=missing_hashes,
        errors=errors,
    )


@app.post("/v1/claims/verify", response_model=ClaimVerifyResponse)
def verify_claim(req: ClaimVerifyRequest) -> ClaimVerifyResponse:
    a = req.assertion
    obs = req.observed_value
    passed = (
        (a.op == "<" and obs < a.value)
        or (a.op == "<=" and obs <= a.value)
        or (a.op == ">" and obs > a.value)
        or (a.op == ">=" and obs >= a.value)
    )
    if passed and a.max_padj is not None and req.observed_padj is not None:
        if req.observed_padj > a.max_padj:
            return ClaimVerifyResponse(
                status="INVALIDATED",
                reason=f"{a.target} padj={req.observed_padj:.3g} exceeds max_padj={a.max_padj:.3g}.",
                observed_value=obs,
            )
    if passed:
        return ClaimVerifyResponse(
            status="VALID",
            reason=f"{a.target} {a.metric}={obs:.4g} satisfies {a.op} {a.value:.4g}.",
            observed_value=obs,
        )
    return ClaimVerifyResponse(
        status="INVALIDATED",
        reason=f"{a.target} {a.metric}={obs:.4g} violates {a.op} {a.value:.4g}.",
        observed_value=obs,
    )


@app.post("/v1/scrna/qc", dependencies=[Depends(require_service_token)])
def scrna_qc(req: ScanpyQcRequest) -> Dict[str, Any]:
    safe_path = _confine_data_path(req.h5ad_path, ".h5ad")
    try:
        import scanpy as sc  # noqa: F401
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=(
                f"Scanpy runtime unavailable ({exc}). Install scanpy + anndata via "
                "services/bio-engine/Dockerfile to enable single-cell QC offload."
            ),
        ) from exc

    if not os.path.exists(safe_path):
        raise HTTPException(status_code=404, detail="AnnData file not found inside data directory.")

    import scanpy as sc

    adata = sc.read_h5ad(safe_path)
    adata.var["mt"] = adata.var_names.str.startswith("MT-")
    sc.pp.calculate_qc_metrics(adata, qc_vars=["mt"], inplace=True)
    initial_cells = int(adata.n_obs)
    sc.pp.filter_cells(adata, min_genes=req.min_genes)
    sc.pp.filter_genes(adata, min_cells=req.min_cells)
    adata = adata[adata.obs["pct_counts_mt"] < req.max_pct_mt, :]
    return {
        "engine": "scanpy",
        "initial_cells": initial_cells,
        "retained_cells": int(adata.n_obs),
        "retained_genes": int(adata.n_vars),
    }


@app.post("/v1/deg/analyze", response_model=DeseqResponse, dependencies=[Depends(require_service_token)])
def analyze_deg(req: DeseqRequest) -> DeseqResponse:
    deg_start = time.perf_counter()
    import numpy as np
    import pandas as pd
    from scipy import stats

    input_digest = _sha256_bytes(req.model_dump_json().encode("utf-8"))

    if req.method == "r_deseq2_script":
        _METRICS["deg_errors_total"] += 1
        raise HTTPException(
            status_code=501,
            detail="Invoke services/bio-engine/deseq2_bridge.R inside a Bioconductor container for native R DESeq2/edgeR.",
        )

    try:
        validation_warnings = validate_raw_integer_counts(req.rows, req.method)
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail={
                "code": "INVALID_RAW_COUNTS" if req.method == "pydeseq2" else "INVALID_COUNT_MATRIX",
                "message": str(exc),
            },
        ) from exc

    n_ctrl = len(req.rows[0].control_counts)
    n_trt = len(req.rows[0].treated_counts)
    samples = [f"ctrl_{i+1}" for i in range(n_ctrl)] + [f"trt_{i+1}" for i in range(n_trt)]
    conditions = ["control"] * n_ctrl + ["treated"] * n_trt
    count_matrix = pd.DataFrame(
        {r.gene: r.control_counts + r.treated_counts for r in req.rows},
        index=samples,
    )
    metadata = pd.DataFrame({"condition": conditions}, index=samples)

    lib_sizes_raw = count_matrix.sum(axis=1).to_numpy(dtype=float)
    top5_shares: List[float] = []
    for s_idx in range(count_matrix.shape[0]):
        row_vals = np.sort(count_matrix.iloc[s_idx].to_numpy(dtype=float))[::-1]
        total = float(row_vals.sum())
        if total > 0:
            top5_shares.append(float(row_vals[:5].sum() / total))

    design_warnings = validation_warnings + build_design_warnings(
        n_ctrl=n_ctrl,
        n_trt=n_trt,
        lib_sizes=lib_sizes_raw.tolist(),
        top5_shares=top5_shares,
        method=req.method,
    )

    pca_recommendation = (
        "Use variance-stabilizing transformation (VST) or regularized log (rlog) from DESeq2/PyDESeq2 "
        "for PCA and sample clustering rather than naive raw log counts."
    )

    engine_label = "scipy-welch-fdr"
    warning: Optional[str] = None
    out_rows: List[DeseqGeneResult] = []

    if req.method == "pydeseq2":
        try:
            from pydeseq2.dds import DeseqDataSet
            from pydeseq2.ds import DeseqStats

            dds = DeseqDataSet(
                counts=count_matrix,
                metadata=metadata,
                design_factors="condition",
                quiet=True,
            )
            dds.deseq2()
            stat_res = DeseqStats(dds, contrast=["condition", "treated", "control"], quiet=True)
            stat_res.summary()
            df = stat_res.results_df.fillna({"pvalue": 1.0, "padj": 1.0, "log2FoldChange": 0.0})
            engine_label = "pydeseq2-nb-glm"
            for gene, rec in df.iterrows():
                lfc = float(rec["log2FoldChange"])
                padj = float(min(1.0, max(0.0, rec["padj"])))
                reg: Literal["Up", "Down", "NS"] = (
                    "Up"
                    if padj <= req.padj_threshold and lfc >= req.lfc_threshold
                    else "Down"
                    if padj <= req.padj_threshold and lfc <= -req.lfc_threshold
                    else "NS"
                )
                out_rows.append(
                    DeseqGeneResult(
                        gene=str(gene),
                        base_mean=round(float(rec["baseMean"]), 2),
                        log2_fold_change=round(lfc, 4),
                        pvalue=float(min(1.0, max(0.0, rec["pvalue"]))),
                        padj=padj,
                        regulation=reg,
                    )
                )
        except Exception as exc:
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "PYDESEQ2_UNAVAILABLE",
                    "message": (
                        f"PyDESeq2 execution unavailable ({exc}). Install pydeseq2 via "
                        "services/bio-engine/Dockerfile or explicitly pass method='welch_scipy' "
                        "for an exploratory sensitivity check."
                    ),
                },
            ) from exc
    else:
        zero_var_genes = 0
        lib_sizes = count_matrix.sum(axis=1).replace(0, 1)
        cpm = count_matrix.div(lib_sizes, axis=0) * 1_000_000.0
        log_cpm = np.log2(cpm + 1.0)
        pvals: List[float] = []
        temp: List[Dict[str, float | str]] = []
        for gene in count_matrix.columns:
            c_vals = log_cpm.loc[samples[:n_ctrl], gene].to_numpy(dtype=float)
            t_vals = log_cpm.loc[samples[n_ctrl:], gene].to_numpy(dtype=float)
            c_var = float(np.var(c_vals, ddof=1)) if len(c_vals) > 1 else 0.0
            t_var = float(np.var(t_vals, ddof=1)) if len(t_vals) > 1 else 0.0
            if c_var == 0.0 and t_var == 0.0:
                zero_var_genes += 1
                pval = 1.0
            else:
                _, raw_p = stats.ttest_ind(t_vals, c_vals, equal_var=False)
                pval = float(1.0 if not np.isfinite(raw_p) else min(1.0, max(0.0, raw_p)))
            c_mean = float(cpm.loc[samples[:n_ctrl], gene].mean())
            t_mean = float(cpm.loc[samples[n_ctrl:], gene].mean())
            lfc = float(np.log2((t_mean + 1.0) / (c_mean + 1.0)))
            pvals.append(pval)
            temp.append(
                {
                    "gene": str(gene),
                    "base_mean": round((c_mean + t_mean) / 2.0, 2),
                    "log2_fold_change": round(lfc, 4),
                    "pvalue": pval,
                }
            )
        padjs = stats.false_discovery_control(pvals, method="bh") if pvals else []
        for item, padj in zip(temp, padjs):
            lfc = float(item["log2_fold_change"])
            padj_f = float(min(1.0, max(0.0, padj))) if np.isfinite(padj) else 1.0
            reg = (
                "Up"
                if padj_f <= req.padj_threshold and lfc >= req.lfc_threshold
                else "Down"
                if padj_f <= req.padj_threshold and lfc <= -req.lfc_threshold
                else "NS"
            )
            out_rows.append(
                DeseqGeneResult(
                    gene=str(item["gene"]),
                    base_mean=float(item["base_mean"]),
                    log2_fold_change=lfc,
                    pvalue=float(item["pvalue"]),
                    padj=padj_f,
                    regulation=reg,
                )
            )
        if zero_var_genes > 0:
            design_warnings.append(f"{zero_var_genes} zero-variance gene(s) set to p=1.0.")

    if design_warnings:
        warning = " ".join(design_warnings)

    results_digest = _sha256_bytes(
        ",".join(f"{r.gene}:{r.log2_fold_change}:{r.padj}" for r in out_rows).encode("utf-8")
    )
    _METRICS["deg_duration_sum"] += max(0.0, time.perf_counter() - deg_start)
    _METRICS["deg_duration_count"] += 1

    return DeseqResponse(
        project_id=req.project_id,
        engine=engine_label,
        input_sha256=input_digest,
        results_sha256=results_digest,
        tested_genes=len(out_rows),
        significant_genes=sum(1 for r in out_rows if r.regulation != "NS"),
        rows=out_rows,
        warning=warning,
        warnings=design_warnings,
        pca_recommendation=pca_recommendation,
    )
