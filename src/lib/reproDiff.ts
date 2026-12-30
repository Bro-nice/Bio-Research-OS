import type { DifferentialExpressionRow, PipelineRun, ResearchProject } from './types';

export interface ParameterDelta {
  key: string;
  before: string;
  after: string;
}

export interface FlippedGeneEntry {
  gene: string;
  regA: DifferentialExpressionRow['regulation'];
  regB: DifferentialExpressionRow['regulation'];
  lfcA: number;
  lfcB: number;
  deltaLfc: number;
  padjA: number;
  padjB: number;
}

export interface ClaimStatusDelta {
  id: string;
  label: string;
  status: string;
  reason?: string;
}

export interface PairedGenePoint {
  gene: string;
  lfcA: number;
  lfcB: number;
  flipped: boolean;
  regA: DifferentialExpressionRow['regulation'];
  regB: DifferentialExpressionRow['regulation'];
}

export interface ReproDiffReport {
  runAId: string;
  runBId: string;
  paramDeltas: ParameterDelta[];
  flippedGenes: FlippedGeneEntry[];
  pairedPoints: PairedGenePoint[];
  totalSharedGenes: number;
  onlyInA: string[];
  onlyInB: string[];
  upDelta: number;
  downDelta: number;
  claimSnapshots: ClaimStatusDelta[];
  notebookSummary: {
    totalCells: number;
    verifiedCells: number;
    cellsWithError: number;
  };
}

function extractRunParams(run: PipelineRun): Record<string, string> {
  const quantStep = run.steps.find((s) => s.stepId === 'step_quant');
  const qcStep = run.steps.find((s) => s.stepId === 'step_qc');
  const alnStep = run.steps.find((s) => s.stepId === 'step_align');
  return {
    statMethod: run.statMethod ?? 'welch_log2cpm',
    excludedReplicates: (run.excludedReplicates ?? []).join(', ') || 'none',
    lfcThreshold: String(quantStep?.metricsSummary?.lfcThreshold ?? '—'),
    padjThreshold: String(quantStep?.metricsSummary?.padjThreshold ?? '—'),
    kmerSize: String(alnStep?.metricsSummary?.kmerSize ?? '—'),
    inputDatasetId: run.inputDatasetId,
    meanPhred: String(qcStep?.metricsSummary?.meanPhred ?? '—'),
  };
}

/**
 * Computes a deterministic reproducibility diff between two pipeline runs
 * (parameter changes, flipped DE genes, paired log2FC coordinates, claim statuses).
 */
export function computeReproDiff(
  runA: PipelineRun,
  runB: PipelineRun,
  project: Pick<ResearchProject, 'nodes' | 'notebookCells'>
): ReproDiffReport {
  const pA = extractRunParams(runA);
  const pB = extractRunParams(runB);
  const paramDeltas: ParameterDelta[] = [];
  for (const key of Object.keys(pA)) {
    if (pA[key] !== pB[key]) {
      paramDeltas.push({ key, before: pA[key], after: pB[key] });
    }
  }

  const rowsA = runA.degRows ?? [];
  const rowsB = runB.degRows ?? [];
  const mapA = new Map<string, DifferentialExpressionRow>(rowsA.map((r) => [r.gene, r]));
  const mapB = new Map<string, DifferentialExpressionRow>(rowsB.map((r) => [r.gene, r]));

  const onlyInA = rowsA.filter((r) => !mapB.has(r.gene)).map((r) => r.gene);
  const onlyInB = rowsB.filter((r) => !mapA.has(r.gene)).map((r) => r.gene);

  const flippedGenes: FlippedGeneEntry[] = [];
  const pairedPoints: PairedGenePoint[] = [];

  for (const [gene, rowA] of mapA.entries()) {
    const rowB = mapB.get(gene);
    if (!rowB) continue;
    const flipped = rowA.regulation !== rowB.regulation;
    pairedPoints.push({
      gene,
      lfcA: rowA.log2FoldChange,
      lfcB: rowB.log2FoldChange,
      flipped,
      regA: rowA.regulation,
      regB: rowB.regulation,
    });
    if (flipped) {
      flippedGenes.push({
        gene,
        regA: rowA.regulation,
        regB: rowB.regulation,
        lfcA: rowA.log2FoldChange,
        lfcB: rowB.log2FoldChange,
        deltaLfc: Number((rowB.log2FoldChange - rowA.log2FoldChange).toFixed(3)),
        padjA: rowA.padj,
        padjB: rowB.padj,
      });
    }
  }

  flippedGenes.sort((a, b) => Math.abs(b.deltaLfc) - Math.abs(a.deltaLfc));

  const upA = rowsA.filter((r) => r.regulation === 'Up').length;
  const upB = rowsB.filter((r) => r.regulation === 'Up').length;
  const downA = rowsA.filter((r) => r.regulation === 'Down').length;
  const downB = rowsB.filter((r) => r.regulation === 'Down').length;

  const claimSnapshots: ClaimStatusDelta[] = project.nodes
    .filter((n) => n.type === 'claim')
    .map((n) => ({
      id: n.id,
      label: n.label,
      status: n.epistemic?.status ?? 'UNSCORED',
      reason: n.epistemic?.reason,
    }));

  const notebookSummary = {
    totalCells: project.notebookCells.length,
    verifiedCells: project.notebookCells.filter((c) => c.status === 'ran' && Boolean(c.codeHash)).length,
    cellsWithError: project.notebookCells.filter((c) => c.status === 'error').length,
  };

  return {
    runAId: runA.id,
    runBId: runB.id,
    paramDeltas,
    flippedGenes,
    pairedPoints,
    totalSharedGenes: pairedPoints.length,
    onlyInA,
    onlyInB,
    upDelta: upB - upA,
    downDelta: downB - downA,
    claimSnapshots,
    notebookSummary,
  };
}

/**
 * Simple deterministic line diff between two text snapshots (e.g. notebook cells or YAML).
 */
export interface LineDiffItem {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export function diffTextLines(beforeText: string, afterText: string): LineDiffItem[] {
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);
  const out: LineDiffItem[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const lineA = a[i];
    const lineB = b[i];
    if (lineA === lineB && lineA !== undefined) {
      out.push({ kind: 'same', text: lineA });
    } else {
      if (lineA !== undefined) out.push({ kind: 'removed', text: lineA });
      if (lineB !== undefined) out.push({ kind: 'added', text: lineB });
    }
  }
  return out;
}
