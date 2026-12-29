# bio_rust_core

Targeted Rust hot-path library for **Bio-Research OS**, built on the same hybrid pattern used by `polars`, `uv`, and `ruff`:

- Orchestration, APIs, and statistical modeling remain in **TypeScript** and **Python (FastAPI)**.
- CPU-bound byte-scanning loops live in Rust:
  1. `scan_fastq_bytes` — zero-copy Phred+33 FASTQ QC accumulator
  2. `compute_sha256_hex` — streaming SHA-256 cryptographic provenance hashing
  3. `count_matrix_diff` — streaming numeric diff counter for lineage invalidation

## Build targets

```bash
# 1. Native Python wheel via PyO3 + maturin (used automatically by services/bio-engine/main.py)
maturin develop --release --features python

# 2. Browser WebAssembly package via wasm-pack
wasm-pack build --target web --features wasm

# 3. Rust unit tests
cargo test
```
