import type { DifferentialExpressionRow, ResearchProject, StatisticalMethod } from './types';

export type GuardrailSeverity = 'pass' | 'warning' | 'critical';

export type GuardrailFixAction =
  | { type: 'switch_method'; method: StatisticalMethod }
  | { type: 'exclude_replicate'; replicateId: string }
  | { type: 'set_thresholds'; lfcThreshold: number; padjThreshold: number }
  | { type: 'open_datasets' };

export interface StatisticalGuardrail {
  id: string;
  severity: GuardrailSeverity;
  title: string;
  explanation: string;
  metric?: string;
  fixLabel?: string;
  fixAction?: GuardrailFixAction;
}

export interface GuardrailOptions {
  lfcThreshold?: number;
  padjThreshold?: number;
  statMethod?: StatisticalMethod;
  excludedReplicates?: string[];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Inspects count matrix structure and DE configuration before analysis.
 * Flags low replicate power, unbalanced groups, non-integer/normalized inputs,
 * negative counts, high-dropout/low-depth samples, duplicate/zero-variance genes,
 * and batch-like replicate labeling patterns.
 */
export function runStatisticalGuardrails(
  project: Pick<ResearchProject, 'datasets' | 'statMethod' | 'excludedReplicates'>,
  degRows: DifferentialExpressionRow[],
  options: GuardrailOptions = {}
): StatisticalGuardrail[] {
  const checks: StatisticalGuardrail[] = [];
  const excluded = new Set(options.excludedReplicates ?? project.excludedReplicates ?? []);
  const activeMethod = options.statMethod ?? project.statMethod ?? 'welch_log2cpm';
  const lfc = options.lfcThreshold ?? 1.0;
  const padj = options.padjThreshold ?? 0.05;

  if (degRows.length === 0) {
    checks.push({
      id: 'no-matrix',
      severity: 'critical',
      title: 'No count matrix loaded',
      explanation: 'Differential expression requires a CSV/TSV matrix with control and treated replicate columns.',
      fixLabel: 'Upload matrix',
      fixAction: { type: 'open_datasets' },
    });
    return checks;
  }

  // 1. Duplicate gene IDs
  const geneCounts = new Map<string, number>();
  for (const row of degRows) {
    const key = row.gene.trim().toUpperCase();
    geneCounts.set(key, (geneCounts.get(key) ?? 0) + 1);
  }
  const dupGenes = Array.from(geneCounts.entries()).filter(([, c]) => c > 1);
  if (dupGenes.length > 0) {
    checks.push({
      id: 'duplicate-genes',
      severity: 'warning',
      title: `${dupGenes.length} duplicate gene symbol${dupGenes.length === 1 ? '' : 's'} detected`,
      explanation: `Repeated IDs (${dupGenes.slice(0, 4).map(([g]) => g).join(', ')}) inflate Benjamini–Hochberg multiple-testing burden. Deduplicate or aggregate counts before final inference.`,
      metric: `${dupGenes.length} dupes`,
    });
  }

  // Active replicate indices
  const nCtrlAll = degRows[0].controlCounts.length;
  const nTrtAll = degRows[0].treatedCounts.length;
  const ctrlIndices = Array.from({ length: nCtrlAll }, (_, i) => i).filter(
    (i) => !excluded.has(`ctrl_${i + 1}`)
  );
  const trtIndices = Array.from({ length: nTrtAll }, (_, i) => i).filter(
    (i) => !excluded.has(`trt_${i + 1}`)
  );
  const nCtrl = ctrlIndices.length;
  const nTrt = trtIndices.length;

  // 2. Insufficient replicates & small-sample power limits (Schurch et al. 2016)
  if (nCtrl < 2 || nTrt < 2) {
    checks.push({
      id: 'replicates-critical',
      severity: 'critical',
      title: 'Insufficient biological replicates for variance estimation',
      explanation: `Active design has n=${nCtrl} Control vs n=${nTrt} Treated. Parametric DE and Welch sensitivity checks require at least 2 replicates per arm; consider restoring excluded samples or uploading additional replicates.`,
      metric: `${nCtrl}v${nTrt}`,
      fixLabel: 'Inspect datasets',
      fixAction: { type: 'open_datasets' },
    });
  } else if (nCtrl < 3 || nTrt < 3) {
    checks.push({
      id: 'replicates-low',
      severity: 'warning',
      title: 'Low replicate count (n < 3 in at least one group)',
      explanation: `With n=${nCtrl} vs n=${nTrt}, variance estimates have very few degrees of freedom. Switch to a more conservative cutoff or add replicates.`,
      metric: `${nCtrl}v${nTrt}`,
      fixLabel: 'Use stricter FDR ≤ 0.01',
      fixAction: { type: 'set_thresholds', lfcThreshold: Math.max(1.5, lfc), padjThreshold: Math.min(0.01, padj) },
    });
  } else if (nCtrl < 6 || nTrt < 6) {
    checks.push({
      id: 'replicates-power-limit',
      severity: 'warning',
      title: 'Small-sample detection power limit (n < 6 per group)',
      explanation: `Design has n=${nCtrl} vs n=${nTrt} replicates. Per Schurch et al. (2016), n=3 detects only ~20–40% of true DE genes; ≥6 replicates per condition are recommended (≥12 for small fold changes).`,
      metric: `${nCtrl}v${nTrt}`,
    });
  }

  // 3. Unbalanced replicate ratio
  const minArm = Math.min(nCtrl, nTrt);
  const maxArm = Math.max(nCtrl, nTrt);
  if (minArm >= 1 && maxArm / minArm >= 2) {
    checks.push({
      id: 'unbalanced-arms',
      severity: 'warning',
      title: 'Unbalanced replicate counts between groups',
      explanation: `Group ratio is ${nCtrl} Control : ${nTrt} Treated (≥2:1). Unequal sample sizes can distort sensitivity; check Welch–Wilcoxon concordance.`,
      metric: `${nCtrl}:${nTrt}`,
      fixLabel: activeMethod === 'welch_log2cpm' ? 'Check Wilcoxon lens' : undefined,
      fixAction:
        activeMethod === 'welch_log2cpm' ? { type: 'switch_method', method: 'wilcoxon_ranksum' } : undefined,
    });
  }

  // 4. Negative, NaN/missing, or non-integer (already normalized) counts
  let negativeValues = 0;
  let nonFiniteValues = 0;
  let fractionalValues = 0;
  let totalValues = 0;
  for (const row of degRows) {
    const activeVals = [
      ...ctrlIndices.map((i) => row.controlCounts[i]),
      ...trtIndices.map((i) => row.treatedCounts[i]),
    ];
    for (const v of activeVals) {
      totalValues += 1;
      if (typeof v !== 'number' || !Number.isFinite(v)) nonFiniteValues += 1;
      else if (v < 0) negativeValues += 1;
      else if (Math.abs(v - Math.round(v)) > 1e-6) fractionalValues += 1;
    }
  }
  if (negativeValues > 0 || nonFiniteValues > 0) {
    const parts: string[] = [];
    if (negativeValues > 0) parts.push(`${negativeValues} negative`);
    if (nonFiniteValues > 0) parts.push(`${nonFiniteValues} NaN/missing`);
    checks.push({
      id: 'negative-counts',
      severity: 'critical',
      title: 'Negative or NaN/missing count values detected',
      explanation: `${parts.join(' and ')} value(s) detected. Raw RNA-seq counts must be finite non-negative integers for PyDESeq2; downstream PCA/Z-score/correlation sanitize non-finite cells safely to prevent NaN leaks.`,
      metric: `${negativeValues + nonFiniteValues} bad`,
      fixLabel: 'Review source CSV',
      fixAction: { type: 'open_datasets' },
    });
  }
  if (totalValues > 0 && fractionalValues / totalValues > 0.05) {
    checks.push({
      id: 'non-integer-counts',
      severity: 'warning',
      title: 'Non-integer values rejected by PyDESeq2 raw-count gate',
      explanation: `${Math.round((fractionalValues / totalValues) * 100)}% of matrix entries are fractional (looks like TPM/FPKM/RPKM or pre-normalized counts). PyDESeq2 requires raw unnormalized integer counts; re-normalizing scaled values can distort dispersion and fold changes.`,
      metric: `${Math.round((fractionalValues / totalValues) * 100)}% float`,
      fixLabel: activeMethod === 'welch_log2cpm' ? 'Compare rank-based test' : undefined,
      fixAction:
        activeMethod === 'welch_log2cpm' ? { type: 'switch_method', method: 'wilcoxon_ranksum' } : undefined,
    });
  }

  // 5. High-dropout / low-depth & composition skew detection
  const safePositive = (v: number | undefined): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  const sampleStats: Array<{ id: string; depth: number; zeroFrac: number; top5Share: number }> = [];
  for (const idx of ctrlIndices) {
    const vals = degRows.map((r) => safePositive(r.controlCounts[idx]));
    const depth = vals.reduce((a, b) => a + b, 0);
    const zeros = vals.filter((v) => v === 0).length;
    const sorted = [...vals].sort((a, b) => b - a);
    const top5Share = depth > 0 ? sorted.slice(0, 5).reduce((a, b) => a + b, 0) / depth : 0;
    sampleStats.push({ id: `ctrl_${idx + 1}`, depth, zeroFrac: zeros / Math.max(1, vals.length), top5Share });
  }
  for (const idx of trtIndices) {
    const vals = degRows.map((r) => safePositive(r.treatedCounts[idx]));
    const depth = vals.reduce((a, b) => a + b, 0);
    const zeros = vals.filter((v) => v === 0).length;
    const sorted = [...vals].sort((a, b) => b - a);
    const top5Share = depth > 0 ? sorted.slice(0, 5).reduce((a, b) => a + b, 0) / depth : 0;
    sampleStats.push({ id: `trt_${idx + 1}`, depth, zeroFrac: zeros / Math.max(1, vals.length), top5Share });
  }
  const medianDepth = median(sampleStats.map((s) => s.depth));
  const positiveDepths = sampleStats.map((s) => s.depth).filter((d) => d > 0);
  if (positiveDepths.length >= 2) {
    const depthRatio = Math.max(...positiveDepths) / Math.min(...positiveDepths);
    if (depthRatio >= 3.0) {
      checks.push({
        id: 'library-size-skew',
        severity: depthRatio >= 5.0 ? 'critical' : 'warning',
        title: 'Extreme library-size imbalance across samples',
        explanation: `Max/min sequencing depth ratio is ${depthRatio.toFixed(1)}×. Naive CPM/log2-CPM suffers composition bias under large depth differences; use PyDESeq2 median-of-ratios size factors.`,
        metric: `${depthRatio.toFixed(1)}× ratio`,
      });
    }
  }
  if (degRows.length >= 10) {
    const maxTop5 = Math.max(0, ...sampleStats.map((s) => s.top5Share));
    const minTop5 = sampleStats.length > 0 ? Math.min(...sampleStats.map((s) => s.top5Share)) : 0;
    if (maxTop5 >= 0.45 || maxTop5 - minTop5 >= 0.25) {
      checks.push({
        id: 'composition-skew',
        severity: 'warning',
        title: 'Expression composition skew detected',
        explanation: `Top 5 genes consume up to ${Math.round(maxTop5 * 100)}% of total library counts (spread ${Math.round((maxTop5 - minTop5) * 100)} pts). Highly abundant transcripts can skew CPM/log2-CPM fold changes.`,
        metric: `${Math.round(maxTop5 * 100)}% top5`,
      });
    }
  }
  for (const s of sampleStats) {
    const lowDepth = medianDepth > 0 && s.depth < medianDepth * 0.35;
    const highDropout = s.zeroFrac > 0.5;
    if (lowDepth || highDropout) {
      const canExclude =
        (s.id.startsWith('ctrl_') && nCtrl > 2) || (s.id.startsWith('trt_') && nTrt > 2);
      checks.push({
        id: `sample-dropout-${s.id}`,
        severity: lowDepth && highDropout ? 'critical' : 'warning',
        title: `Sample ${s.id} shows ${lowDepth ? 'low library depth' : 'high gene dropout'}`,
        explanation: `${s.id} has total depth ${Math.round(s.depth).toLocaleString()} (median ${Math.round(medianDepth).toLocaleString()}) and ${Math.round(s.zeroFrac * 100)}% zero-count genes.`,
        metric: `${Math.round(s.zeroFrac * 100)}% zero`,
        fixLabel: canExclude ? `Exclude ${s.id}` : undefined,
        fixAction: canExclude ? { type: 'exclude_replicate', replicateId: s.id } : undefined,
      });
    }
  }

  // 6. Batch-confounding heuristic from CSV header / metadata tokens
  const latestCsv = [...project.datasets]
    .reverse()
    .find((d) => d.format === 'csv' || d.format === 'tsv');
  if (latestCsv) {
    const header = (latestCsv.rawContent.split(/\r?\n/)[0] ?? '').toLowerCase();
    const cols = header.split(/[,\t]/).map((c) => c.trim());
    const ctrlBatchTokens = cols
      .filter((c) => c.startsWith('ctrl'))
      .map((c) => c.match(/b(?:atch)?[_-]?\d+/)?.[0])
      .filter((x): x is string => Boolean(x));
    const trtBatchTokens = cols
      .filter((c) => c.startsWith('trt'))
      .map((c) => c.match(/b(?:atch)?[_-]?\d+/)?.[0])
      .filter((x): x is string => Boolean(x));
    if (ctrlBatchTokens.length > 0 && trtBatchTokens.length > 0) {
      const ctrlSet = new Set(ctrlBatchTokens);
      const trtSet = new Set(trtBatchTokens);
      const overlap = [...ctrlSet].filter((b) => trtSet.has(b));
      if (overlap.length === 0) {
        checks.push({
          id: 'batch-confounded',
          severity: 'critical',
          title: 'Potential batch-confounded experimental design',
          explanation: `Control batch label(s) [${[...ctrlSet].join(', ')}] do not overlap with Treated batch label(s) [${[...trtSet].join(', ')}]. Treatment effects cannot be cleanly separated from batch effects.`,
          metric: '0 overlap',
        });
      }
    }
  }

  // 7. Zero-variance genes & method warnings
  const zeroVarGenes = degRows.filter((r) => {
    const vals = [
      ...ctrlIndices.map((i) => r.controlCounts[i] ?? 0),
      ...trtIndices.map((i) => r.treatedCounts[i] ?? 0),
    ];
    return vals.every((v) => v === vals[0]);
  });
  if (zeroVarGenes.length > 0) {
    checks.push({
      id: 'zero-variance-genes',
      severity: 'warning',
      title: `${zeroVarGenes.length} constant (zero-variance) gene${zeroVarGenes.length === 1 ? '' : 's'}`,
      explanation: `Constant rows (${zeroVarGenes.slice(0, 3).map((g) => g.gene).join(', ')}) carry no differential variance; Welch p-value is flagged explicitly instead of producing NaN.`,
      metric: `${zeroVarGenes.length} const`,
    });
  }

  // 8. Permissive threshold reminder
  if (padj > 0.1 || lfc < 0.5) {
    checks.push({
      id: 'permissive-thresholds',
      severity: 'warning',
      title: 'Permissive significance cutoffs active',
      explanation: `Current thresholds (|log2FC| ≥ ${lfc}, FDR ≤ ${padj}) raise false-discovery risk for exploratory screening.`,
      metric: `FDR ≤ ${padj}`,
      fixLabel: 'Reset to |FC|≥1, FDR≤0.05',
      fixAction: { type: 'set_thresholds', lfcThreshold: 1.0, padjThreshold: 0.05 },
    });
  }

  const hasWarnOrCrit = checks.some((c) => c.severity === 'critical' || c.severity === 'warning');
  if (!hasWarnOrCrit) {
    checks.push({
      id: 'all-clear',
      severity: 'pass',
      title: 'Pre-flight statistical checks passed',
      explanation: `Non-negative integer counts, balanced replicates (n=${nCtrl} vs n=${nTrt}), acceptable library depths, and valid cutoffs (|log2FC| ≥ ${lfc}, FDR ≤ ${padj}).`,
      metric: `${degRows.length} genes`,
    });
  }

  // 9. Method framing: Welch / Wilcoxon on log2-CPM are exploratory sensitivity checks only
  checks.push({
    id: 'exploratory-method-note',
    severity: 'pass',
    title: 'Exploratory sensitivity lens active (not NB-GLM)',
    explanation:
      activeMethod === 'wilcoxon_ranksum'
        ? 'Mann–Whitney U (Wilcoxon) on CPM is strictly an exploratory sensitivity check and is not equivalent to PyDESeq2 negative-binomial GLM with Empirical Bayes shrinkage.'
        : "Welch's t-test on log2(CPM+1) is strictly an exploratory sensitivity check and suffers composition bias / lower power vs. PyDESeq2 negative-binomial GLM.",
    metric: activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon' : 'Welch',
  });

  // 10. Variance-stabilizing PCA/clustering recommendation
  checks.push({
    id: 'pca-transform-recommendation',
    severity: 'pass',
    title: 'PCA/clustering transform recommendation',
    explanation:
      'Use variance-stabilizing transformation (VST) or regularized log (rlog) when running PyDESeq2 rather than naive raw log counts for PCA and sample clustering.',
    metric: 'VST / rlog',
  });

  return checks;
}
