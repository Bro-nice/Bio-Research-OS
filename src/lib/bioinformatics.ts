import type {
  AlignmentMetrics,
  DifferentialExpressionRow,
  FastqQcMetrics,
  PipelineStepDef,
  ResearchProject,
  StatisticalMethod,
} from './types';

export interface ReferenceTranscript {
  gene: string;
  chromosome: string;
  pathway: string;
  sequence: string;
}

export const REFERENCE_TRANSCRIPTOME: ReferenceTranscript[] = [
  {
    gene: 'EGFR',
    chromosome: 'chr7',
    pathway: 'RTK/MAPK Reactivation',
    sequence: 'ATGAGGCCTGAACTGGCTTACCGTGACCGGAAGCAGCTTCGGATCACGGT',
  },
  {
    gene: 'MYC',
    chromosome: 'chr8',
    pathway: 'Cell Cycle / Transcription',
    sequence: 'CTAGCTTCGGAACCGGTTAACTGGAACCAGCTGCTACGGATCTTACCGGA',
  },
  {
    gene: 'CCND1',
    chromosome: 'chr11',
    pathway: 'G1/S Checkpoint',
    sequence: 'GGATCCGTTACGAACTGGCTAGCTTACCGGACTTGCAAGCTTAGGTACCA',
  },
  {
    gene: 'CDK4',
    chromosome: 'chr12',
    pathway: 'G1/S Checkpoint',
    sequence: 'TACCGGACCTTGAAGGCTTACCTGGAACCGTTAGCTGACCTGGATTCGAA',
  },
  {
    gene: 'CDKN1A',
    chromosome: 'chr6',
    pathway: 'p53 Stress Response',
    sequence: 'CGATTCGGAACTGGCTACCTGGAACCTTACGGAATCGGTTACCTAGCGTA',
  },
  {
    gene: 'TP53',
    chromosome: 'chr17',
    pathway: 'DNA Damage / Apoptosis',
    sequence: 'GCTACCTGGATCCGAACTTAGGCCATTCCGTAACTGGCAATGCTTACGTC',
  },
  {
    gene: 'DUSP6',
    chromosome: 'chr12',
    pathway: 'MAPK Negative Feedback',
    sequence: 'TTACGGAACCGGTTAGCTGACCTAGGTTACCGAACTGGCCAGTACGTTCA',
  },
  {
    gene: 'SPRY4',
    chromosome: 'chr5',
    pathway: 'ERK Feedback',
    sequence: 'AACCGGTTAGCTTCCGATACCTAGGCTGGAACCTTGGCAATCGGTACCAA',
  },
  {
    gene: 'VEGFA',
    chromosome: 'chr6',
    pathway: 'Angiogenesis',
    sequence: 'GGCCAATTCCGGTTAGCTTACCGGACTTGGAACCTTAGCCATGGTACCGA',
  },
  {
    gene: 'IL6',
    chromosome: 'chr7',
    pathway: 'JAK/STAT Cytokine',
    sequence: 'CCGGTTACCGAACTTGGAAGGCTACCTGGAACCAGTTACGGATCTTGGAA',
  },
  {
    gene: 'STAT3',
    chromosome: 'chr17',
    pathway: 'JAK/STAT Signaling',
    sequence: 'GTACCGGAAACTTGGCCATTCGGAACCTGATTGGCCATAGCTTACCGTTA',
  },
  {
    gene: 'AKT1',
    chromosome: 'chr14',
    pathway: 'PI3K/AKT Survival',
    sequence: 'ATGGCCAGTTCCGGAACTTGCAATTCGGAACCTTGGCCAGTTTACCGGAA',
  },
  {
    gene: 'KRAS',
    chromosome: 'chr12',
    pathway: 'RAS/RAF/MEK/ERK',
    sequence: 'ATGACTGAATATAAACTTGTGGTAGTTGGAGCTGGTGGCGTAGGCAAGAG',
  },
  {
    gene: 'PTEN',
    chromosome: 'chr10',
    pathway: 'PI3K Negative Regulator',
    sequence: 'TTGCCAATGGAACCTTGGCCAGCTTACCGGATTGCAAGGTTCCGTAAGCA',
  },
  {
    gene: 'BRCA1',
    chromosome: 'chr17',
    pathway: 'Homologous Recombination',
    sequence: 'CCTGGAAGCTTACCGTAAGCTTGGCCAATCGGTTACCTGGAACCTTAGCT',
  },
  {
    gene: 'MKI67',
    chromosome: 'chr10',
    pathway: 'Proliferation',
    sequence: 'GGAACCTTCCGGTTAGCTTAACCGGTTGCAAGCTTAGGTACCGGACTAGC',
  },
  {
    gene: 'GAPDH',
    chromosome: 'chr12',
    pathway: 'Housekeeping',
    sequence: 'AGCCACATCGCTCAGACACCATGGGGAAGGTGAAGGTCGGAGTCAACGGA',
  },
  {
    gene: 'ACTB',
    chromosome: 'chr7',
    pathway: 'Housekeeping',
    sequence: 'ATGGATGATGATATCGCCGCGCTCGTCGTCGACAACGGCTCCGGCATGTG',
  },
];

const ADAPTER_MOTIF = 'AGATCGGAAGAGC';

export interface ParsedFastqRead {
  header: string;
  sequence: string;
  quality: string;
}

export function parseFastqReads(rawFastq: string): ParsedFastqRead[] {
  const lines = rawFastq
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const reads: ParsedFastqRead[] = [];
  for (let i = 0; i + 3 < lines.length; i += 4) {
    if (lines[i].startsWith('@') && lines[i + 2].startsWith('+')) {
      reads.push({
        header: lines[i].slice(1),
        sequence: lines[i + 1].toUpperCase(),
        quality: lines[i + 3],
      });
    }
  }
  return reads;
}

export function runFastqQc(rawFastq: string): FastqQcMetrics {
  const reads = parseFastqReads(rawFastq);
  if (reads.length === 0) {
    throw new Error('No valid FASTQ records found. Expected 4-line @header/seq/+/qual blocks.');
  }

  let totalBases = 0;
  let gcCount = 0;
  let qualitySum = 0;
  let q30Count = 0;
  let adapterHits = 0;
  let maxLen = 0;

  for (const r of reads) {
    totalBases += r.sequence.length;
    if (r.sequence.length > maxLen) maxLen = r.sequence.length;
    if (r.sequence.includes(ADAPTER_MOTIF)) adapterHits += 1;

    for (let i = 0; i < r.sequence.length; i += 1) {
      const ch = r.sequence[i];
      if (ch === 'G' || ch === 'C') gcCount += 1;
    }

    const qLen = Math.min(r.sequence.length, r.quality.length);
    for (let i = 0; i < qLen; i += 1) {
      const phred = Math.max(0, Math.min(42, r.quality.charCodeAt(i) - 33));
      qualitySum += phred;
      if (phred >= 30) q30Count += 1;
    }
  }

  const perBaseQuality: Array<{ position: number; meanQuality: number; q10: number }> = [];
  for (let pos = 0; pos < maxLen; pos += 1) {
    const scores: number[] = [];
    for (const r of reads) {
      if (pos < r.quality.length) {
        scores.push(Math.max(0, Math.min(42, r.quality.charCodeAt(pos) - 33)));
      }
    }
    if (scores.length > 0) {
      scores.sort((a, b) => a - b);
      const mean = scores.reduce((acc, v) => acc + v, 0) / scores.length;
      const q10 = scores[Math.floor(scores.length * 0.1)] ?? scores[0];
      perBaseQuality.push({
        position: pos + 1,
        meanQuality: Number(mean.toFixed(2)),
        q10: Number(q10.toFixed(2)),
      });
    }
  }

  const meanPhredQuality = Number((qualitySum / Math.max(1, totalBases)).toFixed(2));
  const gcPercent = Number(((gcCount / Math.max(1, totalBases)) * 100).toFixed(2));
  const q30Percent = Number(((q30Count / Math.max(1, totalBases)) * 100).toFixed(2));
  const adapterRatePercent = Number(((adapterHits / reads.length) * 100).toFixed(2));
  const meanReadLength = Number((totalBases / reads.length).toFixed(1));

  const verdict: 'PASS' | 'WARN' | 'FAIL' =
    meanPhredQuality >= 30 && adapterRatePercent < 5
      ? 'PASS'
      : meanPhredQuality >= 22
        ? 'WARN'
        : 'FAIL';

  return {
    totalReads: reads.length,
    totalBases,
    gcPercent,
    meanPhredQuality,
    q30Percent,
    adapterRatePercent,
    meanReadLength,
    perBaseQuality,
    verdict,
  };
}

export function reverseComplement(seq: string): string {
  const map: Record<string, string> = {
    A: 'T',
    T: 'A',
    C: 'G',
    G: 'C',
    N: 'N',
  };
  let out = '';
  for (let i = seq.length - 1; i >= 0; i -= 1) {
    out += map[seq[i]] ?? 'N';
  }
  return out;
}

export function runPseudoAlignment(
  rawFastq: string,
  references: ReferenceTranscript[] = REFERENCE_TRANSCRIPTOME,
  kmerSize = 11,
  minKmerHits = 2
): AlignmentMetrics {
  const reads = parseFastqReads(rawFastq);
  const kmerIndex = new Map<string, Set<string>>();

  for (const ref of references) {
    for (let i = 0; i <= ref.sequence.length - kmerSize; i += 1) {
      const kmer = ref.sequence.slice(i, i + kmerSize);
      let genes = kmerIndex.get(kmer);
      if (!genes) {
        genes = new Set<string>();
        kmerIndex.set(kmer, genes);
      }
      genes.add(ref.gene);
    }
  }

  const transcriptCounts: Record<string, number> = {};
  for (const ref of references) {
    transcriptCounts[ref.gene] = 0;
  }

  let mappedReads = 0;
  let uniquelyMappedReads = 0;
  let multiMappedReads = 0;
  let unmappedReads = 0;
  const sampleAlignments: AlignmentMetrics['sampleAlignments'] = [];

  const scoreStrand = (seq: string): Map<string, number> => {
    const hitMap = new Map<string, number>();
    for (let i = 0; i <= seq.length - kmerSize; i += 1) {
      const kmer = seq.slice(i, i + kmerSize);
      const genes = kmerIndex.get(kmer);
      if (!genes) continue;
      for (const gene of genes) {
        hitMap.set(gene, (hitMap.get(gene) ?? 0) + 1);
      }
    }
    return hitMap;
  };

  for (const r of reads) {
    const cleanSeq = r.sequence.includes(ADAPTER_MOTIF)
      ? r.sequence.slice(0, r.sequence.indexOf(ADAPTER_MOTIF))
      : r.sequence;
    const revSeq = reverseComplement(cleanSeq);

    const fwdHits = scoreStrand(cleanSeq);
    const revHits = scoreStrand(revSeq);

    const fwdBest = Math.max(0, ...Array.from(fwdHits.values()));
    const revBest = Math.max(0, ...Array.from(revHits.values()));
    const strand: '+' | '-' = revBest > fwdBest ? '-' : '+';
    const hitMap = strand === '-' ? revHits : fwdHits;
    const alignedSeq = strand === '-' ? revSeq : cleanSeq;

    const candidates = Array.from(hitMap.entries())
      .filter(([, hits]) => hits >= minKmerHits)
      .sort((a, b) => b[1] - a[1]);

    if (candidates.length === 0) {
      unmappedReads += 1;
      continue;
    }

    mappedReads += 1;
    const topHits = candidates[0][1];
    const secondHits = candidates[1]?.[1] ?? 0;
    const tied = candidates.filter(([, hits]) => hits === topHits);

    if (tied.length === 1) {
      uniquelyMappedReads += 1;
      const gene = tied[0][0];
      transcriptCounts[gene] = (transcriptCounts[gene] ?? 0) + 1;
      if (sampleAlignments.length < 18) {
        const ref = references.find((x) => x.gene === gene);
        const seed = alignedSeq.slice(0, kmerSize);
        const pos = ref ? Math.max(1, ref.sequence.indexOf(seed) + 1) : 1;
        // Honest specificity-based mapping score derived from hit margin over runner-up
        const margin = topHits - secondHits;
        const mapq = Math.min(60, Math.round((margin / Math.max(1, topHits)) * 60));
        sampleAlignments.push({
          readId: r.header.split(' ')[0],
          gene,
          position: pos,
          strand,
          mapq,
          cigar: `${alignedSeq.length}M`,
          kmerHits: topHits,
        });
      }
    } else {
      multiMappedReads += 1;
      const weight = 1 / tied.length;
      for (const [gene] of tied) {
        transcriptCounts[gene] = Number(((transcriptCounts[gene] ?? 0) + weight).toFixed(2));
      }
    }
  }

  return {
    totalReads: reads.length,
    mappedReads,
    uniquelyMappedReads,
    multiMappedReads,
    unmappedReads,
    mappingRatePercent: Number(((mappedReads / Math.max(1, reads.length)) * 100).toFixed(2)),
    transcriptCounts,
    sampleAlignments,
  };
}

export interface CountMatrixEntry {
  gene: string;
  chromosome: string;
  pathway: string;
  controlCounts: number[];
  treatedCounts: number[];
}

export function parseCountMatrixCsv(rawCsv: string): CountMatrixEntry[] {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return [];

  const tabCount = (lines[0].match(/\t/g) ?? []).length;
  const commaCount = (lines[0].match(/,/g) ?? []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

  const header = lines[0].split(delimiter).map((h) => h.trim().replace(/^"|"$/g, ''));
  const ctrlCols = header
    .map((h, idx) => (h.toLowerCase().startsWith('ctrl') || h.toLowerCase().startsWith('control') ? idx : -1))
    .filter((idx) => idx >= 0);
  const trtCols = header
    .map((h, idx) => (h.toLowerCase().startsWith('trt') || h.toLowerCase().startsWith('treat') ? idx : -1))
    .filter((idx) => idx >= 0);

  const geneIdx = Math.max(0, header.findIndex((h) => h.toLowerCase().includes('gene')));
  const chrIdx = header.findIndex((h) => h.toLowerCase().includes('chr'));
  const pathIdx = header.findIndex((h) => h.toLowerCase().includes('path'));

  const entries: CountMatrixEntry[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].split(delimiter).map((p) => p.trim().replace(/^"|"$/g, ''));
    if (!parts[geneIdx]) continue;
    const ref = REFERENCE_TRANSCRIPTOME.find((r) => r.gene === parts[geneIdx]);
    const controlCounts = ctrlCols.map((idx) => Math.max(0, Number(parts[idx]) || 0));
    const treatedCounts = trtCols.map((idx) => Math.max(0, Number(parts[idx]) || 0));
    if (controlCounts.length === 0 || treatedCounts.length === 0) continue;
    entries.push({
      gene: parts[geneIdx],
      chromosome: chrIdx >= 0 && parts[chrIdx] ? parts[chrIdx] : ref?.chromosome ?? 'chr?',
      pathway: pathIdx >= 0 && parts[pathIdx] ? parts[pathIdx] : ref?.pathway ?? 'Unannotated',
      controlCounts,
      treatedCounts,
    });
  }
  return entries;
}

// Lanczos approximation to ln(Gamma(z)) accurate to ~15 digits for z > 0
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = p[0];
  const zm1 = z - 1;
  for (let i = 1; i < p.length; i += 1) {
    x += p[i] / (zm1 + i);
  }
  const t = zm1 + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

// Lentz's continued fraction for regularized incomplete beta I_x(a, b)
function betaContinuedFraction(x: number, a: number, b: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const fpMin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m += 1) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (bt * betaContinuedFraction(1 - x, b, a)) / b;
}

export function exactStudentTwoSidedPValue(tAbs: number, df: number): number {
  if (!Number.isFinite(tAbs) || tAbs === 0) return 1;
  const v = Math.max(1, df);
  const x = v / (v + tAbs * tAbs);
  const p = regularizedIncompleteBeta(x, v / 2, 0.5);
  return Math.max(1e-30, Math.min(1, p));
}

// Exact two-sided Mann-Whitney U (Wilcoxon rank-sum) p-value via dynamic programming for small n
function mannWhitneyExactCount(n1: number, n2: number, uTarget: number): number {
  const maxU = n1 * n2;
  const dp: number[][] = Array.from({ length: n1 + 1 }, () => new Array<number>(maxU + 1).fill(0));
  dp[0][0] = 1;
  for (let i = 1; i <= n1 + n2; i += 1) {
    for (let k = Math.min(i, n1); k >= 1; k -= 1) {
      for (let u = maxU; u >= i - k; u -= 1) {
        dp[k][u] += dp[k - 1][u - (i - k)];
      }
    }
  }
  return dp[n1][uTarget] ?? 0;
}

function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const prob =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - prob : prob;
}

export const STAT_FORMULAS = {
  cpmAndLfc:
    'CPM = (count / libSize) × 10⁶; log2FC = log2((mean(Treated CPM) + 1) / (mean(Control CPM) + 1)) — exploratory only; use PyDESeq2 median-of-ratios NB-GLM for confirmatory bulk RNA-seq DE',
  welch:
    'Exploratory sensitivity check (NOT equivalent to NB-GLM / PyDESeq2): t = (x̄_T − x̄_C) / √(s_T²/n_T + s_C²/n_C) on log2(CPM+1); df = (s_T²/n_T + s_C²/n_C)² / [(s_T²/n_T)²/(n_T−1) + (s_C²/n_C)²/(n_C−1)]; two-sided p = I_{df/(df+t²)}(df/2, 1/2)',
  wilcoxon:
    'Exploratory sensitivity check (NOT equivalent to NB-GLM / PyDESeq2): U = R_C − n_C(n_C+1)/2; exact DP for untied n ≤ 8, else continuity- & tie-corrected normal z = (|U − n_C n_T/2| − 0.5) / √(n_C n_T(N+1 − Σ(t³−t)/(N(N−1)))/12)',
  bhFdr:
    'BH padj_(i) = min_{j≥i} clamp_{[0,1]}(m · p_(j) / j) enforcing non-decreasing monotonicity in sorted raw p',
  pca:
    'Dual Gram K = X_c X_cᵀ / (n−1) on gene-centered log2(CPM+1) (VST/rlog recommended where PyDESeq2 runs); exact Jacobi orthogonal eigendecomposition; scores = U_k √(λ_k(n−1)); var%_k = λ_k / Σλ',
  zScore:
    'z_{g,s} = (x_{g,s} − μ_g) / s_g on log2(CPM+1), sample SD (ddof=1), clamped to [−3, +3]; zero-SD rows set to 0 with zero NaN/Infinity leaks',
  pearson:
    'r_{i,j} = Σ(x_{i,g} − x̄_i)(x_{j,g} − x̄_j) / √(Σ(x_{i,g} − x̄_i)² · Σ(x_{j,g} − x̄_j)²); constant/zero-norm samples return 0 off-diagonal',
  hypergeometric:
    'One-sided ORA p = P(X ≥ k) = Σ_{i=k}^{min(M,n)} C(M,i)C(N−M,n−i) / C(N,n); BH FDR adjusted per direction',
  phred:
    'Phred Q = −10 · log10(P_error); dashed reference line indicates Study Goal minimum Q threshold',
} as const;

export function computeCpmAndLog2FoldChange(
  controlCounts: number[],
  treatedCounts: number[],
  ctrlTotals: number[],
  trtTotals: number[]
): {
  ctrlCpm: number[];
  trtCpm: number[];
  controlMeanCpm: number;
  treatedMeanCpm: number;
  baseMean: number;
  log2FoldChange: number;
  sanitizedCount: number;
} {
  let sanitizedCount = 0;
  const clean = (v: number): number => {
    if (!Number.isFinite(v) || v < 0) {
      sanitizedCount += 1;
      return 0;
    }
    return v;
  };
  const ctrlCpm = controlCounts.map((c, idx) => {
    const lib = Number.isFinite(ctrlTotals[idx]) && ctrlTotals[idx] > 0 ? ctrlTotals[idx] : 1;
    return (clean(c) / lib) * 1_000_000;
  });
  const trtCpm = treatedCounts.map((c, idx) => {
    const lib = Number.isFinite(trtTotals[idx]) && trtTotals[idx] > 0 ? trtTotals[idx] : 1;
    return (clean(c) / lib) * 1_000_000;
  });
  const controlMeanCpm = ctrlCpm.reduce((a, b) => a + b, 0) / Math.max(1, ctrlCpm.length);
  const treatedMeanCpm = trtCpm.reduce((a, b) => a + b, 0) / Math.max(1, trtCpm.length);
  const baseMean = (controlMeanCpm + treatedMeanCpm) / 2;
  const log2FoldChange = Math.log2((treatedMeanCpm + 1) / (controlMeanCpm + 1));
  return { ctrlCpm, trtCpm, controlMeanCpm, treatedMeanCpm, baseMean, log2FoldChange, sanitizedCount };
}

export function computeWelchTTest(
  controlLogValues: number[],
  treatedLogValues: number[]
): { tStat: number; df: number; pValue: number; warning?: string } {
  const cVals = controlLogValues.filter((v) => Number.isFinite(v));
  const tVals = treatedLogValues.filter((v) => Number.isFinite(v));
  const n1 = cVals.length;
  const n2 = tVals.length;
  const nonFiniteDropped = controlLogValues.length - n1 + (treatedLogValues.length - n2);

  if (n1 < 2 || n2 < 2) {
    return {
      tStat: 0,
      df: Math.max(1, n1 + n2 - 2),
      pValue: 1,
      warning: `Insufficient finite replicates for Welch t-test (n_ctrl=${n1}, n_trt=${n2}).`,
    };
  }

  const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const sampleVar = (arr: number[], m: number) =>
    arr.reduce((acc, v) => acc + (v - m) ** 2, 0) / (arr.length - 1);

  const m1 = mean(cVals);
  const m2 = mean(tVals);
  const v1 = sampleVar(cVals, m1);
  const v2 = sampleVar(tVals, m2);
  const s1 = v1 / n1;
  const s2 = v2 / n2;
  const seSq = s1 + s2;

  if (seSq === 0) {
    const df = n1 + n2 - 2;
    if (m1 === m2) {
      return {
        tStat: 0,
        df,
        pValue: 1,
        warning:
          nonFiniteDropped > 0
            ? `Zero variance in both groups (${nonFiniteDropped} non-finite value(s) excluded); p=1.`
            : 'Zero variance in both groups with equal means; p=1.',
      };
    }
    return {
      tStat: 0,
      df,
      pValue: 1,
      warning: 'Degenerate zero variance in both groups with differing means; use nonparametric rank-sum test.',
    };
  }

  const se = Math.sqrt(seSq);
  const tStat = (m2 - m1) / se;
  const dfNum = seSq * seSq;
  const dfDen = (s1 * s1) / (n1 - 1) + (s2 * s2) / (n2 - 1);
  const df = dfDen > 0 ? Math.max(1, dfNum / dfDen) : n1 + n2 - 2;
  const pValue = exactStudentTwoSidedPValue(Math.abs(tStat), df);

  return {
    tStat,
    df,
    pValue,
    warning:
      nonFiniteDropped > 0
        ? `${nonFiniteDropped} non-finite replicate value(s) excluded from Welch t-test.`
        : undefined,
  };
}

export function computeWilcoxonRankSum(
  groupA: number[],
  groupB: number[]
): { uStat: number; pValue: number; tieCorrected?: boolean; warning?: string } {
  const cleanA = groupA.filter((v) => Number.isFinite(v));
  const cleanB = groupB.filter((v) => Number.isFinite(v));
  const dropped = groupA.length - cleanA.length + (groupB.length - cleanB.length);
  const n1 = cleanA.length;
  const n2 = cleanB.length;
  if (n1 === 0 || n2 === 0) {
    return {
      uStat: 0,
      pValue: 1,
      warning: `Insufficient finite observations for Wilcoxon rank-sum test (n1=${n1}, n2=${n2}).`,
    };
  }

  const combined = [
    ...cleanA.map((v) => ({ v, grp: 0 })),
    ...cleanB.map((v) => ({ v, grp: 1 })),
  ].sort((a, b) => a.v - b.v);

  let rankSumA = 0;
  let i = 0;
  while (i < combined.length) {
    let j = i;
    while (j + 1 < combined.length && combined[j + 1].v === combined[i].v) j += 1;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) {
      if (combined[k].grp === 0) rankSumA += avgRank;
    }
    i = j + 1;
  }

  const uA = rankSumA - (n1 * (n1 + 1)) / 2;
  const uB = n1 * n2 - uA;
  const uMin = Math.min(uA, uB);

  const hasTies = new Set(combined.map((x) => x.v)).size < combined.length;
  if (!hasTies && n1 <= 8 && n2 <= 8) {
    const totalWays = (() => {
      let c = 1;
      for (let k = 1; k <= n1; k += 1) c = (c * (n2 + k)) / k;
      return c;
    })();
    let tail = 0;
    for (let u = 0; u <= Math.floor(uMin); u += 1) {
      tail += mannWhitneyExactCount(n1, n2, u);
    }
    const pTwoSided = Math.min(1, (2 * tail) / totalWays);
    return {
      uStat: uMin,
      pValue: Math.max(1e-30, pTwoSided),
      tieCorrected: false,
      warning: dropped > 0 ? `${dropped} non-finite value(s) excluded.` : undefined,
    };
  }

  const nTotal = n1 + n2;
  let tieCorrection = 0;
  let tIdx = 0;
  while (tIdx < combined.length) {
    let end = tIdx;
    while (end + 1 < combined.length && combined[end + 1].v === combined[tIdx].v) end += 1;
    const t = end - tIdx + 1;
    if (t > 1) tieCorrection += t * t * t - t;
    tIdx = end + 1;
  }
  const meanU = (n1 * n2) / 2;
  const varTerm =
    nTotal > 1 ? nTotal + 1 - tieCorrection / (nTotal * (nTotal - 1)) : nTotal + 1;
  const varU = Math.max(0, (n1 * n2 * varTerm) / 12);
  const sdU = Math.sqrt(varU);
  if (sdU === 0) {
    return {
      uStat: uMin,
      pValue: 1,
      tieCorrected: hasTies,
      warning: 'All observations are tied; rank-sum variance is 0 (p=1).',
    };
  }
  const z = Math.max(0, (Math.abs(uA - meanU) - 0.5) / sdU);
  return {
    uStat: uMin,
    pValue: Math.max(1e-30, Math.min(1, 2 * (1 - normalCdf(z)))),
    tieCorrected: hasTies,
    warning: dropped > 0 ? `${dropped} non-finite value(s) excluded.` : undefined,
  };
}

export function adjustBh(pValues: number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, index) => ({
    index,
    p: Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 1,
  }));
  indexed.sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    const bh = (indexed[i].p * m) / rank;
    runningMin = Math.min(runningMin, bh);
    adjusted[indexed[i].index] = Math.max(0, Math.min(1, runningMin));
  }
  return adjusted;
}

export function runDifferentialQuantification(
  entries: CountMatrixEntry[],
  options: {
    lfcThreshold?: number;
    padjThreshold?: number;
    sourceDatasetId?: string;
    resultNodeId?: string;
    taskNodeId?: string;
    excludeReplicates?: string[];
    statMethod?: StatisticalMethod;
  } = {}
): DifferentialExpressionRow[] {
  const lfcThreshold = options.lfcThreshold ?? 1.0;
  const padjThreshold = options.padjThreshold ?? 0.05;
  const sourceDatasetId = options.sourceDatasetId ?? 'DS-002';
  const resultNodeId = options.resultNodeId ?? 'RES-003';
  const taskNodeId = options.taskNodeId ?? 'TASK-003';
  const excluded = new Set(options.excludeReplicates ?? []);

  if (entries.length === 0) return [];

  const nCtrlAll = entries[0].controlCounts.length;
  const nTrtAll = entries[0].treatedCounts.length;
  const ctrlIndices = Array.from({ length: nCtrlAll }, (_, idx) => idx).filter(
    (idx) => !excluded.has(`ctrl_${idx + 1}`)
  );
  const trtIndices = Array.from({ length: nTrtAll }, (_, idx) => idx).filter(
    (idx) => !excluded.has(`trt_${idx + 1}`)
  );

  const activeCtrlIdx = ctrlIndices.length >= 2 ? ctrlIndices : Array.from({ length: nCtrlAll }, (_, i) => i);
  const activeTrtIdx = trtIndices.length >= 2 ? trtIndices : Array.from({ length: nTrtAll }, (_, i) => i);

  const safeCount = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;

  const ctrlTotals = activeCtrlIdx.map((cIdx) =>
    Math.max(1, entries.reduce((sum, e) => sum + safeCount(e.controlCounts[cIdx]), 0))
  );
  const trtTotals = activeTrtIdx.map((tIdx) =>
    Math.max(1, entries.reduce((sum, e) => sum + safeCount(e.treatedCounts[tIdx]), 0))
  );

  const rawRows: DifferentialExpressionRow[] = entries.map((entry) => {
    const ctrlSub = activeCtrlIdx.map((idx) => entry.controlCounts[idx] ?? Number.NaN);
    const trtSub = activeTrtIdx.map((idx) => entry.treatedCounts[idx] ?? Number.NaN);

    const norm = computeCpmAndLog2FoldChange(ctrlSub, trtSub, ctrlTotals, trtTotals);
    const allZero =
      norm.ctrlCpm.every((v) => v === 0) && norm.trtCpm.every((v) => v === 0);

    // Lens 1: Exact Welch's t-test with Welch-Satterthwaite df on log2(CPM + 1)
    const cLog = norm.ctrlCpm.map((v) => Math.log2(v + 1));
    const tLog = norm.trtCpm.map((v) => Math.log2(v + 1));
    const welch = computeWelchTTest(cLog, tLog);

    // Lens 2: Exact Mann-Whitney U (Wilcoxon rank-sum) nonparametric test on CPM
    const wilcox = computeWilcoxonRankSum(norm.ctrlCpm, norm.trtCpm);

    const rowWarnings: string[] = [];
    if (norm.sanitizedCount > 0) {
      rowWarnings.push(`${norm.sanitizedCount} missing/negative/non-finite count(s) sanitized to 0.`);
    }
    if (allZero) {
      rowWarnings.push('All-zero expression across active replicates.');
    } else if (welch.warning) {
      rowWarnings.push(welch.warning);
    }
    if (wilcox.warning && !allZero) {
      rowWarnings.push(wilcox.warning);
    }

    return {
      gene: entry.gene,
      chromosome: entry.chromosome,
      pathway: entry.pathway,
      controlCounts: entry.controlCounts,
      treatedCounts: entry.treatedCounts,
      controlMeanCpm: Number(norm.controlMeanCpm.toFixed(1)),
      treatedMeanCpm: Number(norm.treatedMeanCpm.toFixed(1)),
      baseMean: Number(norm.baseMean.toFixed(1)),
      log2FoldChange: Number(norm.log2FoldChange.toFixed(3)),
      tStat: Number(welch.tStat.toFixed(3)),
      df: Number(welch.df.toFixed(2)),
      pValue: Number(welch.pValue.toExponential(3)),
      padj: welch.pValue,
      regulation: 'NS' as 'Up' | 'Down' | 'NS',
      warning: rowWarnings.length > 0 ? rowWarnings.join(' ') : undefined,
      wilcoxonU: wilcox.uStat,
      wilcoxonPValue: Number(wilcox.pValue.toExponential(3)),
      wilcoxonPadj: wilcox.pValue,
      wilcoxonRegulation: 'NS' as 'Up' | 'Down' | 'NS',
      robustness: 'Robust',
      sourceDatasetId,
      resultNodeId,
      taskNodeId,
    };
  });

  const welchAdj = adjustBh(rawRows.map((r) => r.padj));
  const wilcoxAdj = adjustBh(rawRows.map((r) => r.wilcoxonPadj ?? 1));

  for (let i = 0; i < rawRows.length; i += 1) {
    const padj = Number(welchAdj[i].toExponential(3));
    const wPadj = Number(wilcoxAdj[i].toExponential(3));
    rawRows[i].padj = padj;
    rawRows[i].wilcoxonPadj = wPadj;

    const lfc = rawRows[i].log2FoldChange;
    rawRows[i].regulation =
      padj <= padjThreshold && lfc >= lfcThreshold
        ? 'Up'
        : padj <= padjThreshold && lfc <= -lfcThreshold
          ? 'Down'
          : 'NS';

    // Note: With n=3v3 exact Wilcoxon minimum two-sided p is 0.10 before BH;
    // compare against nominal alpha=0.10 or padjThreshold to flag method sensitivity transparently
    const wilcoxAlpha = activeCtrlIdx.length <= 3 && activeTrtIdx.length <= 3 ? 0.11 : padjThreshold;
    const rawWp = rawRows[i].wilcoxonPValue ?? 1;
    rawRows[i].wilcoxonRegulation =
      rawWp <= wilcoxAlpha && lfc >= lfcThreshold
        ? 'Up'
        : rawWp <= wilcoxAlpha && lfc <= -lfcThreshold
          ? 'Down'
          : 'NS';

    // Classify multiverse robustness
    const nearBoundary =
      Math.abs(Math.abs(lfc) - lfcThreshold) < 0.35 || (padj > padjThreshold * 0.4 && padj <= padjThreshold * 2.5);
    rawRows[i].robustness =
      rawRows[i].regulation === rawRows[i].wilcoxonRegulation && !nearBoundary
        ? 'Robust'
        : 'Method-Sensitive';
  }

  return rawRows.sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange));
}

export type NextflowTargetProfile = 'all' | 'docker' | 'slurm' | 'cloud';

export function generateNextflowSamplesheet(project: ResearchProject): string {
  const fastqFiles = project.datasets.filter((d) => d.format === 'fastq');
  const rows =
    fastqFiles.length > 0
      ? fastqFiles.map((f, idx) => {
          const sample = f.name.replace(/\.(fastq|fq)(\.gz)?$/i, '') || `sample_${idx + 1}`;
          return `${sample},${f.name},,auto`;
        })
      : ['ctrl_1,ctrl_1_R1.fastq.gz,,auto', 'trt_1,trt_1_R1.fastq.gz,,auto'];
  return ['sample,fastq_1,fastq_2,strandedness', ...rows].join('\n') + '\n';
}

export function generateNextflowRunCommand(
  project: ResearchProject,
  target: NextflowTargetProfile = 'docker'
): string {
  const profile =
    target === 'slurm' ? 'slurm,singularity' : target === 'cloud' ? 'awsbatch' : 'docker';
  return `nextflow run nf-core/rnaseq -r 3.17.0 -c nextflow.config -profile ${profile} --input samplesheet.csv --outdir ./results/${project.shortCode.toLowerCase()} -resume`;
}

export function generateNextflowConfig(
  project: ResearchProject,
  target: NextflowTargetProfile = 'all'
): string {
  const pipe = project.pipelines[0];
  const minPhred = pipe?.steps[0]?.parameters?.min_phred ?? 30;
  const kmerSize = pipe?.steps[1]?.parameters?.kmer_size ?? 11;
  const lfc = pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0;
  const padj = pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05;
  const fastqName = project.datasets.find((d) => d.format === 'fastq')?.name ?? 'reads_R1.fastq.gz';

  const profiles: string[] = [];
  if (target === 'all' || target === 'docker') {
    profiles.push(`  // Local laptop / workstation execution
  docker {
    docker.enabled    = true
    docker.runOptions = '-u $(id -u):$(id -g)'
    process.executor  = 'local'
  }`);
  }
  if (target === 'all' || target === 'slurm') {
    profiles.push(`  // University HPC cluster (SLURM + Singularity / Apptainer)
  singularity {
    singularity.enabled    = true
    singularity.autoMounts = true
    singularity.cacheDir   = System.getenv('NXF_SINGULARITY_CACHEDIR') ?: './.singularity'
  }
  slurm {
    process.executor       = 'slurm'
    process.queue          = System.getenv('SLURM_QUEUE') ?: 'normal'
    process.clusterOptions = '--account=' + (System.getenv('SLURM_ACCOUNT') ?: 'bio_lab')
    executor.queueSize     = 50
    executor.submitRateLimit = '10 sec'
  }`);
  }
  if (target === 'all' || target === 'cloud') {
    profiles.push(`  // Cloud Batch execution (AWS Batch or Google Cloud Batch)
  awsbatch {
    process.executor = 'awsbatch'
    process.queue    = System.getenv('AWS_BATCH_QUEUE') ?: 'nextflow-batch-queue'
    aws.region       = System.getenv('AWS_REGION') ?: 'us-east-1'
    workDir          = System.getenv('AWS_WORK_BUCKET') ?: 's3://your-bioos-bucket/work'
  }
  googlebatch {
    process.executor     = 'google-batch'
    google.project       = System.getenv('GCP_PROJECT_ID') ?: 'your-gcp-project'
    google.location      = System.getenv('GCP_REGION') ?: 'us-central1'
    workDir              = System.getenv('GCP_WORK_BUCKET') ?: 'gs://your-bioos-bucket/work'
  }`);
  }

  return `// Parameterized nf-core/rnaseq configuration generated by Bio-Research OS
// Project: ${project.id} (${project.shortCode}) · Profile view: ${target}
// Execute on Linux / Docker / Singularity / SLURM / Cloud Batch with nextflow >= 23.10

params {
  // Input & reference
  input            = 'samplesheet.csv'
  outdir           = './results/${project.shortCode.toLowerCase()}'
  fasta            = 's3://ngi-igenomes/igenomes/Homo_sapiens/NCBI/GRCh38/Sequence/WholeGenomeFasta/genome.fa'
  gtf              = 's3://ngi-igenomes/igenomes/Homo_sapiens/NCBI/GRCh38/Annotation/Genes/genes.gtf'

  // QC & Aligner settings (synchronized with Bio-Research OS pipeline YAML)
  aligner           = 'star_salmon'
  pseudo_aligner    = 'salmon'
  min_trimmed_reads = 1000
  extra_fastp_args  = '--qualified_quality_phred ${minPhred}'
  salmon_kmer_size  = ${kmerSize}
  // Primary fixture read reference: ${fastqName}

  // Downstream DEG handoff (services/bio-engine PyDESeq2 / R deseq2_bridge.R)
  deg_lfc_cutoff    = ${lfc}
  deg_padj_cutoff   = ${padj}
}

profiles {
${profiles.join('\n\n')}
}

process {
  errorStrategy = { task.exitStatus in [137, 140, 143] ? 'retry' : 'finish' }
  maxRetries    = 2
  cpus          = { 4 * task.attempt }
  memory        = { 16.GB * task.attempt }
  time          = { 4.h * task.attempt }
}
`;
}

export function serializePipelineYaml(name: string, steps: PipelineStepDef[]): string {
  const lines: string[] = [
    `name: "${name.replace(/"/g, '\\"')}"`,
    'engine: bio-research-dag/v1',
    'steps:',
  ];
  for (const step of steps) {
    lines.push(`  - id: ${step.id}`);
    lines.push(`    name: "${step.name.replace(/"/g, '\\"')}"`);
    lines.push(`    tool: ${step.tool}`);
    lines.push(`    version: "${step.version}"`);
    lines.push(`    image: ${step.dockerImage}`);
    if (step.inputDatasetId) {
      lines.push(`    input: ${step.inputDatasetId}`);
    }
    lines.push(`    output: "${step.outputName}"`);
    lines.push('    params:');
    for (const [k, v] of Object.entries(step.parameters)) {
      lines.push(`      ${k}: ${typeof v === 'string' ? `"${v}"` : v}`);
    }
  }
  return lines.join('\n');
}

export function parsePipelineYaml(
  yamlText: string,
  fallbackSteps: PipelineStepDef[]
): { name: string; steps: PipelineStepDef[]; errors: string[] } {
  const errors: string[] = [];
  const lines = yamlText.split(/\r?\n/);
  let name = 'RNA-seq Differential Expression Pipeline';
  const steps: PipelineStepDef[] = [];
  let current: Partial<PipelineStepDef> | null = null;
  let inParams = false;

  const flush = () => {
    if (!current || !current.id) return;
    const base = fallbackSteps.find((s) => s.id === current?.id);
    steps.push({
      id: current.id,
      name: current.name ?? base?.name ?? current.id,
      tool: current.tool ?? base?.tool ?? 'custom-tool',
      version: current.version ?? base?.version ?? '1.0.0',
      dockerImage: current.dockerImage ?? base?.dockerImage ?? 'biocontainers/tool:1.0',
      inputDatasetId: current.inputDatasetId ?? base?.inputDatasetId,
      outputName: current.outputName ?? base?.outputName ?? `${current.id}_output.tsv`,
      parameters: current.parameters ?? base?.parameters ?? {},
      commandTemplate: base?.commandTemplate ?? `${current.tool ?? 'run'} --out ${current.outputName ?? 'out.tsv'}`,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!line.startsWith(' ') && trimmed.startsWith('name:')) {
      name = trimmed.slice(5).trim().replace(/^["']|["']$/g, '');
      inParams = false;
      continue;
    }

    if (trimmed.startsWith('- id:')) {
      flush();
      current = {
        id: trimmed.slice(5).trim().replace(/^["']|["']$/g, ''),
        parameters: {},
      };
      inParams = false;
      continue;
    }

    if (!current) continue;

    if (trimmed === 'params:') {
      inParams = true;
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, '');

    if (inParams && line.startsWith('      ')) {
      const numVal = Number(rawVal);
      const parsedVal: string | number | boolean =
        rawVal === 'true'
          ? true
          : rawVal === 'false'
            ? false
            : rawVal !== '' && Number.isFinite(numVal)
              ? numVal
              : rawVal;
      current.parameters = { ...(current.parameters ?? {}), [key]: parsedVal };
      continue;
    }

    inParams = false;
    if (key === 'name') current.name = rawVal;
    else if (key === 'tool') current.tool = rawVal;
    else if (key === 'version') current.version = rawVal;
    else if (key === 'image') current.dockerImage = rawVal;
    else if (key === 'input') current.inputDatasetId = rawVal;
    else if (key === 'output') current.outputName = rawVal;
  }

  flush();

  if (steps.length === 0) {
    errors.push('Pipeline YAML must contain at least one step entry under steps:.');
    return { name, steps: fallbackSteps, errors };
  }

  return { name, steps, errors };
}

export function computeSimpleHash(content: string): string {
  // Deterministic non-crypto FNV-1a hex digest suitable for client-side preview; server uses Node crypto SHA-256
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${part(h1)}${part(h2)}${part(h1 ^ h2)}${part(h1 + h2)}`;
}

// ---- MULTIVARIATE SAMPLE QC: EXACT JACOBI PCA, Z-SCORE HEATMAP, CORRELATION & CSV EXPORT ----

function csvCell(value: string | number): string {
  const s = String(value);
  const safe =
    typeof value === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function serializeDegCsv(degRows: DifferentialExpressionRow[]): string {
  const header = [
    'gene',
    'chromosome',
    'pathway',
    'controlMeanCpm',
    'treatedMeanCpm',
    'baseMean',
    'log2FoldChange',
    'tStat',
    'df',
    'pValue',
    'padj',
    'regulation',
    'wilcoxonU',
    'wilcoxonPValue',
    'wilcoxonPadj',
    'wilcoxonRegulation',
    'robustness',
    'warning',
  ].join(',');
  const lines = degRows.map((r) =>
    [
      csvCell(r.gene),
      csvCell(r.chromosome),
      csvCell(r.pathway),
      r.controlMeanCpm,
      r.treatedMeanCpm,
      r.baseMean,
      r.log2FoldChange,
      r.tStat,
      r.df ?? '',
      r.pValue,
      r.padj,
      csvCell(r.regulation),
      r.wilcoxonU ?? '',
      r.wilcoxonPValue ?? '',
      r.wilcoxonPadj ?? '',
      csvCell(r.wilcoxonRegulation ?? ''),
      csvCell(r.robustness ?? ''),
      csvCell(r.warning ?? ''),
    ].join(',')
  );
  return [header, ...lines].join('\n') + '\n';
}

interface ActiveSampleMatrix {
  sampleIds: string[];
  groups: Array<'Control' | 'Treated'>;
  genes: string[];
  logCpmBySample: number[][]; // [sampleIdx][geneIdx]
}

function buildActiveSampleLogCpm(
  degRows: DifferentialExpressionRow[],
  excludeReplicates: string[] = []
): ActiveSampleMatrix {
  if (degRows.length === 0) {
    return { sampleIds: [], groups: [], genes: [], logCpmBySample: [] };
  }
  const excluded = new Set(excludeReplicates);
  const nCtrl = degRows[0].controlCounts.length;
  const nTrt = degRows[0].treatedCounts.length;

  const ctrlIdx = Array.from({ length: nCtrl }, (_, i) => i).filter(
    (i) => !excluded.has(`ctrl_${i + 1}`)
  );
  const trtIdx = Array.from({ length: nTrt }, (_, i) => i).filter(
    (i) => !excluded.has(`trt_${i + 1}`)
  );

  const activeCtrl = ctrlIdx.length >= 1 ? ctrlIdx : Array.from({ length: nCtrl }, (_, i) => i);
  const activeTrt = trtIdx.length >= 1 ? trtIdx : Array.from({ length: nTrt }, (_, i) => i);

  const sampleIds: string[] = [];
  const groups: Array<'Control' | 'Treated'> = [];
  const logCpmBySample: number[][] = [];

  const safeSampleCount = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;

  for (const idx of activeCtrl) {
    const libSize = Math.max(
      1,
      degRows.reduce((acc, r) => acc + safeSampleCount(r.controlCounts[idx]), 0)
    );
    sampleIds.push(`ctrl_${idx + 1}`);
    groups.push('Control');
    logCpmBySample.push(
      degRows.map((r) => Math.log2((safeSampleCount(r.controlCounts[idx]) / libSize) * 1_000_000 + 1))
    );
  }
  for (const idx of activeTrt) {
    const libSize = Math.max(
      1,
      degRows.reduce((acc, r) => acc + safeSampleCount(r.treatedCounts[idx]), 0)
    );
    sampleIds.push(`trt_${idx + 1}`);
    groups.push('Treated');
    logCpmBySample.push(
      degRows.map((r) => Math.log2((safeSampleCount(r.treatedCounts[idx]) / libSize) * 1_000_000 + 1))
    );
  }

  return {
    sampleIds,
    groups,
    genes: degRows.map((r) => r.gene),
    logCpmBySample,
  };
}

// Exact Jacobi eigendecomposition for real symmetric matrices (guaranteed orthogonal eigenvectors)
export function jacobiEigenSymmetric(matrix: number[][]): { eigenvalues: number[]; eigenvectors: number[][] } {
  const n = matrix.length;
  const A = matrix.map((row) => row.map((v) => (Number.isFinite(v) ? v : 0)));
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
  );

  const maxSweeps = Math.max(50, n * n * 10);
  for (let sweep = 0; sweep < maxSweeps; sweep += 1) {
    let p = 0;
    let q = 1;
    let maxOff = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const val = Math.abs(A[i][j]);
        if (val > maxOff) {
          maxOff = val;
          p = i;
          q = j;
        }
      }
    }
    if (maxOff < 1e-12 || n <= 1) break;

    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t =
      tau >= 0
        ? 1 / (tau + Math.sqrt(1 + tau * tau))
        : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    A[p][p] = app - t * apq;
    A[q][q] = aqq + t * apq;
    A[p][q] = 0;
    A[q][p] = 0;

    for (let k = 0; k < n; k += 1) {
      if (k === p || k === q) continue;
      const akp = A[k][p];
      const akq = A[k][q];
      A[k][p] = c * akp - s * akq;
      A[p][k] = A[k][p];
      A[k][q] = s * akp + c * akq;
      A[q][k] = A[k][q];
    }

    for (let k = 0; k < n; k += 1) {
      const vkp = V[k][p];
      const vkq = V[k][q];
      V[k][p] = c * vkp - s * vkq;
      V[k][q] = s * vkp + c * vkq;
    }
  }

  const pairs = Array.from({ length: n }, (_, i) => ({
    eigenvalue: Math.max(0, A[i][i]),
    vector: V.map((row) => row[i]),
  })).sort((a, b) => b.eigenvalue - a.eigenvalue);

  return {
    eigenvalues: pairs.map((x) => x.eigenvalue),
    eigenvectors: pairs.map((x) => x.vector),
  };
}

export interface PcaSamplePoint {
  id: string;
  group: 'Control' | 'Treated';
  pc1: number;
  pc2: number;
}

export interface SamplePcaResult {
  points: PcaSamplePoint[];
  pc1VariancePct: number;
  pc2VariancePct: number;
  explainedVariancePcts?: number[];
  totalGenesUsed: number;
}

export function computeSamplePca(
  degRows: DifferentialExpressionRow[],
  excludeReplicates: string[] = []
): SamplePcaResult {
  const mat = buildActiveSampleLogCpm(degRows, excludeReplicates);
  const nSamples = mat.sampleIds.length;
  const nGenes = mat.genes.length;
  if (nSamples < 2 || nGenes < 2) {
    return {
      points: [],
      pc1VariancePct: 0,
      pc2VariancePct: 0,
      explainedVariancePcts: [],
      totalGenesUsed: nGenes,
    };
  }

  // Gene-center the nSamples × nGenes log2(CPM+1) matrix (sanitize non-finite values safely)
  const centered: number[][] = Array.from({ length: nSamples }, () => new Array<number>(nGenes).fill(0));
  for (let g = 0; g < nGenes; g += 1) {
    let sum = 0;
    for (let s = 0; s < nSamples; s += 1) {
      const v = mat.logCpmBySample[s]?.[g];
      sum += Number.isFinite(v) ? v : 0;
    }
    const mean = sum / nSamples;
    for (let s = 0; s < nSamples; s += 1) {
      const v = mat.logCpmBySample[s]?.[g];
      centered[s][g] = (Number.isFinite(v) ? v : mean) - mean;
    }
  }

  // Build exact nSamples × nSamples dual Gram matrix K = (X X^T) / (nSamples - 1)
  const gram: number[][] = Array.from({ length: nSamples }, () => new Array<number>(nSamples).fill(0));
  const denom = Math.max(1, nSamples - 1);
  for (let i = 0; i < nSamples; i += 1) {
    for (let j = i; j < nSamples; j += 1) {
      let dot = 0;
      for (let g = 0; g < nGenes; g += 1) dot += centered[i][g] * centered[j][g];
      const val = Number.isFinite(dot / denom) ? dot / denom : 0;
      gram[i][j] = val;
      gram[j][i] = val;
    }
  }

  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(gram);
  const safeEigenvalues = eigenvalues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const totalVar = safeEigenvalues.reduce((acc, v) => acc + v, 0);
  const l1 = safeEigenvalues[0] ?? 0;
  const l2 = safeEigenvalues[1] ?? 0;
  const v1 = eigenvectors[0] ?? new Array<number>(nSamples).fill(0);
  const v2 = eigenvectors[1] ?? new Array<number>(nSamples).fill(0);

  // Sample scores = U_k * sqrt(lambda_k * (nSamples - 1))
  const scale1 = Math.sqrt(Math.max(0, l1 * denom));
  const scale2 = Math.sqrt(Math.max(0, l2 * denom));

  const points: PcaSamplePoint[] = mat.sampleIds.map((id, i) => {
    const raw1 = (v1[i] ?? 0) * scale1;
    const raw2 = (v2[i] ?? 0) * scale2;
    return {
      id,
      group: mat.groups[i],
      pc1: Number.isFinite(raw1) ? Number(raw1.toFixed(3)) : 0,
      pc2: Number.isFinite(raw2) ? Number(raw2.toFixed(3)) : 0,
    };
  });

  const explainedVariancePcts =
    totalVar > 0 ? safeEigenvalues.map((ev) => (ev / totalVar) * 100) : safeEigenvalues.map(() => 0);

  return {
    points,
    pc1VariancePct: totalVar > 0 ? Number(((l1 / totalVar) * 100).toFixed(1)) : 0,
    pc2VariancePct: totalVar > 0 ? Number(((l2 / totalVar) * 100).toFixed(1)) : 0,
    explainedVariancePcts,
    totalGenesUsed: nGenes,
  };
}

export interface ZScoreHeatmapResult {
  sampleIds: string[];
  groups: Array<'Control' | 'Treated'>;
  rows: Array<{
    gene: string;
    log2FoldChange: number;
    zScores: number[];
    cpms: number[];
  }>;
}

export function computeZScoreHeatmap(
  degRows: DifferentialExpressionRow[],
  topN = 12,
  excludeReplicates: string[] = []
): ZScoreHeatmapResult {
  if (degRows.length === 0) return { sampleIds: [], groups: [], rows: [] };
  const mat = buildActiveSampleLogCpm(degRows, excludeReplicates);
  const geneIndexMap = new Map(mat.genes.map((g, i) => [g, i]));

  const ranked = [...degRows]
    .sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange))
    .slice(0, topN);

  const rows = ranked.map((r) => {
    const gIdx = geneIndexMap.get(r.gene) ?? 0;
    const vals = mat.sampleIds.map((_, sIdx) => {
      const v = mat.logCpmBySample[sIdx]?.[gIdx];
      return typeof v === 'number' && Number.isFinite(v) ? v : 0;
    });
    const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
    const variance =
      vals.length > 1
        ? vals.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (vals.length - 1)
        : 0;
    const sd = Math.sqrt(Math.max(0, variance));
    const zScores = vals.map((v) => {
      if (!Number.isFinite(sd) || sd <= 1e-8) return 0;
      const z = (v - mean) / sd;
      return Number.isFinite(z) ? Number(Math.max(-3, Math.min(3, z)).toFixed(2)) : 0;
    });
    const cpms = vals.map((v) => {
      const cpm = Math.pow(2, v) - 1;
      return Number.isFinite(cpm) ? Number(Math.max(0, cpm).toFixed(1)) : 0;
    });
    return {
      gene: r.gene,
      log2FoldChange: Number.isFinite(r.log2FoldChange) ? r.log2FoldChange : 0,
      zScores,
      cpms,
    };
  });

  return {
    sampleIds: mat.sampleIds,
    groups: mat.groups,
    rows,
  };
}

export interface SampleCorrelationResult {
  sampleIds: string[];
  groups: Array<'Control' | 'Treated'>;
  matrix: number[][]; // Pearson r in [-1, 1]
}

export function computeSampleCorrelationMatrix(
  degRows: DifferentialExpressionRow[],
  excludeReplicates: string[] = []
): SampleCorrelationResult {
  const mat = buildActiveSampleLogCpm(degRows, excludeReplicates);
  const n = mat.sampleIds.length;
  const gLen = mat.genes.length;
  if (n === 0 || gLen === 0) return { sampleIds: [], groups: [], matrix: [] };

  const safeVecs = mat.logCpmBySample.map((vec) =>
    vec.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0))
  );
  const means = safeVecs.map((vec) => vec.reduce((a, b) => a + b, 0) / gLen);
  const norms = safeVecs.map((vec, i) =>
    Math.sqrt(vec.reduce((acc, v) => acc + (v - means[i]) ** 2, 0))
  );

  const matrix: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      if (i === j) return 1;
      if (!Number.isFinite(norms[i]) || !Number.isFinite(norms[j]) || norms[i] <= 1e-12 || norms[j] <= 1e-12) {
        return 0;
      }
      let cov = 0;
      for (let g = 0; g < gLen; g += 1) {
        cov += (safeVecs[i][g] - means[i]) * (safeVecs[j][g] - means[j]);
      }
      const r = cov / (norms[i] * norms[j]);
      return Number.isFinite(r) ? Number(Math.max(-1, Math.min(1, r)).toFixed(4)) : 0;
    })
  );

  return {
    sampleIds: mat.sampleIds,
    groups: mat.groups,
    matrix,
  };
}

export function getAvailableReplicateIds(degRows: DifferentialExpressionRow[]): string[] {
  if (degRows.length === 0) return [];
  const nCtrl = degRows[0].controlCounts.length;
  const nTrt = degRows[0].treatedCounts.length;
  return [
    ...Array.from({ length: nCtrl }, (_, i) => `ctrl_${i + 1}`),
    ...Array.from({ length: nTrt }, (_, i) => `trt_${i + 1}`),
  ];
}

export interface RawCountValidationIssue {
  gene: string;
  group: 'control' | 'treated';
  replicateIndex: number;
  value: unknown;
  reason: 'non_numeric' | 'non_finite' | 'negative' | 'non_integer';
}

export interface RawCountValidationResult {
  valid: boolean;
  errors: string[];
  issues: RawCountValidationIssue[];
  totalValues: number;
  nonIntegerCount: number;
  negativeCount: number;
  nonFiniteCount: number;
}

/**
 * Strict raw-count gate for PyDESeq2 negative-binomial GLM analysis.
 * Rejects normalized floats, negative counts, NaN/Infinity, non-numeric entries,
 * misaligned replicate widths, and <2 replicates per condition.
 */
export function validateRawIntegerCountsForPyDeseq2(
  rows: ReadonlyArray<{ gene: string; controlCounts: ReadonlyArray<unknown>; treatedCounts: ReadonlyArray<unknown> }>
): RawCountValidationResult {
  const errors: string[] = [];
  const issues: RawCountValidationIssue[] = [];
  let totalValues = 0;
  let nonIntegerCount = 0;
  let negativeCount = 0;
  let nonFiniteCount = 0;

  if (rows.length < 2) {
    errors.push('PyDESeq2 requires at least 2 gene rows with raw unnormalized integer counts.');
    return { valid: false, errors, issues, totalValues, nonIntegerCount, negativeCount, nonFiniteCount };
  }

  const nCtrl = rows[0].controlCounts.length;
  const nTrt = rows[0].treatedCounts.length;
  if (nCtrl < 2 || nTrt < 2) {
    errors.push(
      `PyDESeq2 requires at least 2 biological replicates per condition (got n_ctrl=${nCtrl}, n_trt=${nTrt}).`
    );
  }

  for (const row of rows) {
    if (row.controlCounts.length !== nCtrl || row.treatedCounts.length !== nTrt) {
      errors.push(
        `Gene '${row.gene}' has mismatched replicate count (expected ${nCtrl} control / ${nTrt} treated).`
      );
    }
    const groups: Array<['control' | 'treated', ReadonlyArray<unknown>]> = [
      ['control', row.controlCounts],
      ['treated', row.treatedCounts],
    ];
    for (const [grp, vals] of groups) {
      for (let i = 0; i < vals.length; i += 1) {
        totalValues += 1;
        const v = vals[i];
        if (typeof v !== 'number') {
          nonFiniteCount += 1;
          if (issues.length < 25) {
            issues.push({ gene: row.gene, group: grp, replicateIndex: i, value: v, reason: 'non_numeric' });
          }
          continue;
        }
        if (!Number.isFinite(v)) {
          nonFiniteCount += 1;
          if (issues.length < 25) {
            issues.push({ gene: row.gene, group: grp, replicateIndex: i, value: v, reason: 'non_finite' });
          }
          continue;
        }
        if (v < 0) {
          negativeCount += 1;
          if (issues.length < 25) {
            issues.push({ gene: row.gene, group: grp, replicateIndex: i, value: v, reason: 'negative' });
          }
          continue;
        }
        if (!Number.isInteger(v)) {
          nonIntegerCount += 1;
          if (issues.length < 25) {
            issues.push({ gene: row.gene, group: grp, replicateIndex: i, value: v, reason: 'non_integer' });
          }
        }
      }
    }
  }

  if (nonFiniteCount > 0) {
    errors.push(
      `Found ${nonFiniteCount} non-finite or non-numeric count entry(ies) (NaN/Infinity/text). Clean the count matrix before running PyDESeq2.`
    );
  }
  if (negativeCount > 0) {
    errors.push(
      `Found ${negativeCount} negative count value(s). PyDESeq2 requires raw non-negative integer counts (not z-scores or log-transformed values).`
    );
  }
  if (nonIntegerCount > 0) {
    errors.push(
      `Found ${nonIntegerCount} fractional/normalized float value(s) (e.g. TPM/FPKM/CPM). PyDESeq2 requires raw unnormalized integer counts; provide raw counts or switch explicitly to an exploratory sensitivity check (Welch/Wilcoxon on log2-CPM).`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    issues,
    totalValues,
    nonIntegerCount,
    negativeCount,
    nonFiniteCount,
  };
}

export function assertRawIntegerCountsForPyDeseq2(
  rows: ReadonlyArray<{ gene: string; controlCounts: ReadonlyArray<unknown>; treatedCounts: ReadonlyArray<unknown> }>
): void {
  const res = validateRawIntegerCountsForPyDeseq2(rows);
  if (!res.valid) {
    throw new Error(res.errors.join(' '));
  }
}
