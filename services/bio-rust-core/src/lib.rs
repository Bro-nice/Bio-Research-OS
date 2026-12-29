//! Targeted Rust hot paths for Bio-Research OS.
//! Following the Polars / uv / ruff pattern: orchestration stays in Python/TypeScript,
//! while CPU-bound streaming FASTQ parsing, SHA-256 hashing, and matrix diffing run here.

use sha2::{Digest, Sha256};

#[derive(Debug, Clone, PartialEq)]
pub struct FastqQcSummary {
    pub total_reads: u64,
    pub total_bases: u64,
    pub gc_bases: u64,
    pub q30_bases: u64,
    pub phred_sum: u64,
}

impl FastqQcSummary {
    pub fn gc_percent(&self) -> f64 {
        if self.total_bases == 0 {
            0.0
        } else {
            (self.gc_bases as f64 / self.total_bases as f64) * 100.0
        }
    }

    pub fn mean_phred(&self) -> f64 {
        if self.total_bases == 0 {
            0.0
        } else {
            self.phred_sum as f64 / self.total_bases as f64
        }
    }

    pub fn q30_percent(&self) -> f64 {
        if self.total_bases == 0 {
            0.0
        } else {
            (self.q30_bases as f64 / self.total_bases as f64) * 100.0
        }
    }
}

/// Zero-copy streaming SHA-256 digest helper.
pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// High-throughput Phred+33 FASTQ scanner operating directly on raw byte slices.
pub fn scan_fastq_bytes(bytes: &[u8]) -> FastqQcSummary {
    let mut summary = FastqQcSummary {
        total_reads: 0,
        total_bases: 0,
        gc_bases: 0,
        q30_bases: 0,
        phred_sum: 0,
    };

    for (idx, line) in bytes.split(|&b| b == b'\n').enumerate() {
        let trimmed = line.strip_suffix(b"\r").unwrap_or(line);
        match idx % 4 {
            1 => {
                if !trimmed.is_empty() {
                    summary.total_reads += 1;
                    summary.total_bases += trimmed.len() as u64;
                    for &base in trimmed {
                        if matches!(base, b'G' | b'C' | b'g' | b'c') {
                            summary.gc_bases += 1;
                        }
                    }
                }
            }
            3 => {
                for &qchar in trimmed {
                    let phred = qchar.saturating_sub(33) as u64;
                    summary.phred_sum += phred;
                    if phred >= 30 {
                        summary.q30_bases += 1;
                    }
                }
            }
            _ => {}
        }
    }

    summary
}

/// Streaming diff between two gene-indexed count vectors; returns count of changed entries.
pub fn count_matrix_diff(prev: &[f64], next: &[f64], epsilon: f64) -> usize {
    prev.iter()
        .zip(next.iter())
        .filter(|(a, b)| (**a - **b).abs() > epsilon)
        .count()
        + prev.len().abs_diff(next.len())
}

#[cfg(feature = "python")]
mod py_bindings {
    use super::*;
    use pyo3::prelude::*;

    #[pyfunction]
    fn sha256_hex(data: &[u8]) -> String {
        compute_sha256_hex(data)
    }

    #[pyfunction]
    fn fastq_qc_tuple(data: &[u8]) -> (u64, u64, f64, f64, f64) {
        let s = scan_fastq_bytes(data);
        (
            s.total_reads,
            s.total_bases,
            s.gc_percent(),
            s.mean_phred(),
            s.q30_percent(),
        )
    }

    #[pyfunction]
    fn matrix_diff_count(prev: Vec<f64>, next: Vec<f64>, epsilon: f64) -> usize {
        count_matrix_diff(&prev, &next, epsilon)
    }

    #[pymodule]
    fn bio_rust_core(m: &Bound<'_, PyModule>) -> PyResult<()> {
        m.add_function(wrap_pyfunction!(sha256_hex, m)?)?;
        m.add_function(wrap_pyfunction!(fastq_qc_tuple, m)?)?;
        m.add_function(wrap_pyfunction!(matrix_diff_count, m)?)?;
        Ok(())
    }
}

#[cfg(feature = "wasm")]
mod wasm_bindings {
    use super::*;
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    pub fn sha256_hex(data: &[u8]) -> String {
        compute_sha256_hex(data)
    }

    #[wasm_bindgen]
    pub fn fastq_mean_phred(data: &[u8]) -> f64 {
        scan_fastq_bytes(data).mean_phred()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fastq_and_computes_gc_and_phred() {
        let fq = b"@r1\nACGTGC\n+\nIIIIII\n";
        let s = scan_fastq_bytes(fq);
        assert_eq!(s.total_reads, 1);
        assert_eq!(s.total_bases, 6);
        assert!((s.gc_percent() - 66.6666).abs() < 0.01);
        assert!((s.mean_phred() - 40.0).abs() < 0.01);
        assert!((s.q30_percent() - 100.0).abs() < 0.01);
    }

    #[test]
    fn sha256_matches_known_vector() {
        assert_eq!(
            compute_sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
