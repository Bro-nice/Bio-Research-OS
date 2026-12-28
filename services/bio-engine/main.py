"""
Bio-Research OS — Hybrid Server-Side Compute Engine (FastAPI + PyDESeq2 / SciPy)

Production companion service for workloads that exceed browser WebAssembly:
- Full negative-binomial GLM differential expression via PyDESeq2
- Server-side Nextflow nf-core/rnaseq submission hooks
- Strict Pydantic validation & SHA-256 input provenance digests
"""

from __future__ import annotations

import hashlib
import os
from typing import Dict, List, Literal, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

app = FastAPI(
    title="Bio-Research OS Compute Engine",
    version="1.0.0",
    description="Containerized Python backend for PyDESeq2 / SciPy differential expression and workflow offload.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("ALLOWED_ORIGINS", "http://localhost:3000").split(","),
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)


class CountRow(BaseModel):
    gene: str = Field(..., min_length=1, max_length=64)
    control_counts: List[int] = Field(..., min_length=2)
    treated_counts: List[int] = Field(..., min_length=2)


class DeseqRequest(BaseModel):
    project_id: str
    dataset_sha256: str
    rows: List[CountRow] = Field(..., min_length=2)
    lfc_threshold: float = 1.0
    padj_threshold: float = 0.05
    method: Literal["pydeseq2", "welch_scipy"] = "pydeseq2"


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


@app.get("/health")
def health() -> Dict[str, str]:
    has_pydeseq2 = False
    try:
        import pydeseq2  # noqa: F401
        has_pydeseq2 = True
    except Exception:
        pass
    return {
        "status": "ok",
        "service": "bio-research-os-engine",
        "pydeseq2_available": str(has_pydeseq2).lower(),
    }


@app.post("/v1/deg/analyze", response_model=DeseqResponse)
def analyze_deg(req: DeseqRequest) -> DeseqResponse:
    import numpy as np
    import pandas as pd
    from scipy import stats

    raw_payload = req.model_dump_json().encode("utf-8")
    input_digest = hashlib.sha256(raw_payload).hexdigest()

    n_ctrl = len(req.rows[0].control_counts)
    n_trt = len(req.rows[0].treated_counts)
    for r in req.rows:
        if len(r.control_counts) != n_ctrl or len(r.treated_counts) != n_trt:
            raise HTTPException(
                status_code=400,
                detail="All genes must have identical replicate counts for control and treated groups.",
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
                padj = float(rec["padj"])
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
                        pvalue=float(rec["pvalue"]),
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
        warning = "Executed SciPy Welch t-test on log2(CPM+1); NOT a negative-binomial DESeq2 model."
        lib_sizes = count_matrix.sum(axis=1).replace(0, 1)
        cpm = count_matrix.div(lib_sizes, axis=0) * 1_000_000.0
        log_cpm = np.log2(cpm + 1.0)
        pvals: List[float] = []
        temp: List[Dict[str, float | str]] = []
        for gene in count_matrix.columns:
            c_vals = log_cpm.loc[samples[:n_ctrl], gene].to_numpy()
            t_vals = log_cpm.loc[samples[n_ctrl:], gene].to_numpy()
            _, pval = stats.ttest_ind(t_vals, c_vals, equal_var=False)
            pval = float(1.0 if np.isnan(pval) else pval)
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
        padjs = stats.false_discovery_control(pvals, method="bh")
        for item, padj in zip(temp, padjs):
            lfc = float(item["log2_fold_change"])
            padj_f = float(padj)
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

    results_digest = hashlib.sha256(
        ",".join(f"{r.gene}:{r.log2_fold_change}:{r.padj}" for r in out_rows).encode("utf-8")
    ).hexdigest()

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
