"""
Bio-Research OS — Scientific Core & Provenance API (FastAPI + PyDESeq2 / Scanpy / SciPy)

Production companion service for workloads that exceed browser WebAssembly:
- Full negative-binomial GLM differential expression via PyDESeq2 (or R/Bioconductor bridge)
- Single-cell QC & normalization hooks via Scanpy / AnnData
- Strict Pydantic v2 validation for RO-Crate 1.1 provenance metadata & typed claims
- Optional Rust hot-path acceleration via bio_rust_core (PyO3 + SHA-256 + FASTQ parser)
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from typing import Any, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field

ALLOWED_DATA_DIR = os.path.realpath(os.getenv("BIO_ENGINE_DATA_DIR", "/data"))
BIO_ENGINE_TOKEN = os.getenv("BIO_ENGINE_TOKEN", "").strip()

app = FastAPI(
    title="Bio-Research OS Scientific Core & Provenance API",
    version="1.2.0",
    description=(
        "Containerized Python control plane for PyDESeq2, Scanpy, R/Bioconductor bridges, "
        "Pydantic RO-Crate 1.1 validation, and optional Rust PyO3 hot paths."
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


@app.middleware("http")
async def structured_logging_middleware(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = round((time.perf_counter() - start) * 1000.0, 2)
    print(
        json.dumps(
            {
                "service": "bio-engine",
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": duration_ms,
                "requestId": request.headers.get("x-request-id", ""),
            }
        ),
        flush=True,
    )
    return response


class CountRow(BaseModel):
    gene: str = Field(..., min_length=1, max_length=64)
    control_counts: List[int] = Field(..., min_length=2)
    treated_counts: List[int] = Field(..., min_length=2)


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
def health() -> Dict[str, str]:
    def check_module(name: str) -> str:
        try:
            __import__(name)
            return "true"
        except Exception:
            return "false"

    return {
        "status": "ok",
        "service": "bio-research-os-engine",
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
    import numpy as np
    import pandas as pd
    from scipy import stats

    input_digest = _sha256_bytes(req.model_dump_json().encode("utf-8"))

    if req.method == "r_deseq2_script":
        raise HTTPException(
            status_code=501,
            detail="Invoke services/bio-engine/deseq2_bridge.R inside a Bioconductor container for native R DESeq2/edgeR.",
        )

    n_ctrl = len(req.rows[0].control_counts)
    n_trt = len(req.rows[0].treated_counts)
    for r in req.rows:
        if len(r.control_counts) != n_ctrl or len(r.treated_counts) != n_trt:
            raise HTTPException(
                status_code=400,
                detail="All genes must have identical replicate counts for control and treated groups.",
            )
        if any(c < 0 for c in r.control_counts) or any(c < 0 for c in r.treated_counts):
            raise HTTPException(
                status_code=400,
                detail=f"Gene '{r.gene}' contains negative counts; RNA-seq raw counts must be >= 0.",
            )

    samples = [f"ctrl_{i+1}" for i in range(n_ctrl)] + [f"trt_{i+1}" for i in range(n_trt)]
    conditions = ["control"] * n_ctrl + ["treated"] * n_trt
    count_matrix = pd.DataFrame(
        {r.gene: r.control_counts + r.treated_counts for r in req.rows},
        index=samples,
    )
    metadata = pd.DataFrame({"condition": conditions}, index=samples)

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
                detail=(
                    f"PyDESeq2 execution unavailable ({exc}). Install pydeseq2 via "
                    "services/bio-engine/Dockerfile or explicitly pass method='welch_scipy'."
                ),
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
        warn_parts = ["Executed SciPy Welch t-test on log2(CPM+1); NOT a negative-binomial DESeq2 model."]
        if zero_var_genes > 0:
            warn_parts.append(f"{zero_var_genes} zero-variance gene(s) set to p=1.0.")
        warning = " ".join(warn_parts)

    results_digest = _sha256_bytes(
        ",".join(f"{r.gene}:{r.log2_fold_change}:{r.padj}" for r in out_rows).encode("utf-8")
    )

    return DeseqResponse(
        project_id=req.project_id,
        engine=engine_label,
        input_sha256=input_digest,
        results_sha256=results_digest,
        tested_genes=len(out_rows),
        significant_genes=sum(1 for r in out_rows if r.regulation != "NS"),
        rows=out_rows,
        warning=warning,
    )
