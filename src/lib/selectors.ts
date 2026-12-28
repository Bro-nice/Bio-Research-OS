import type { DifferentialExpressionRow, ResearchProject } from './types';

export interface CanonicalProjectStats {
  datasetCount: number;
  taskCount: number;
  resultCount: number;
  claimCount: number;
  publicationCount: number;
  nodeCount: number;
  edgeCount: number;
  pipelineRunCount: number;
  testedGenes: number;
  sigUpCount: number;
  sigDownCount: number;
  sigTotalCount: number;
  robustCount: number;
  sensitiveCount: number;
  validClaims: number;
  staleClaims: number;
  invalidatedClaims: number;
  discardedCount: number;
  topUp?: DifferentialExpressionRow;
  topDown?: DifferentialExpressionRow;
  activeMethod: 'welch_log2cpm' | 'wilcoxon_ranksum';
  minPhredGoal: number;
}

/**
 * Single canonical selector for every count/KPI rendered across Overview,
 * Pipelines, Knowledge Graph, Notebook, Visuals, and Co-Pilot Drawer.
 */
export function selectProjectStats(project: ResearchProject): CanonicalProjectStats {
  const activeMethod = project.statMethod ?? 'welch_log2cpm';
  const deg = project.degResults;

  const getReg = (r: DifferentialExpressionRow) =>
    activeMethod === 'wilcoxon_ranksum' && r.wilcoxonRegulation
      ? r.wilcoxonRegulation
      : r.regulation;

  const sigUpRows = deg.filter((r) => getReg(r) === 'Up');
  const sigDownRows = deg.filter((r) => getReg(r) === 'Down');
  const robustCount = deg.filter((r) => r.robustness === 'Robust').length;
  const sensitiveCount = deg.filter((r) => r.robustness === 'Method-Sensitive').length;

  const claims = project.nodes.filter((n) => n.type === 'claim');
  const validClaims = claims.filter((c) => !c.epistemic || c.epistemic.status === 'VALID').length;
  const staleClaims = claims.filter((c) => c.epistemic?.status === 'STALE').length;
  const invalidatedClaims = claims.filter((c) => c.epistemic?.status === 'INVALIDATED').length;

  const minPhredParam = project.pipelines[0]?.steps[0]?.parameters?.min_phred;
  const minPhredGoal = typeof minPhredParam === 'number' && Number.isFinite(minPhredParam) ? minPhredParam : 30;

  return {
    datasetCount: project.datasets.length,
    taskCount: project.nodes.filter((n) => n.type === 'task').length,
    resultCount: project.nodes.filter((n) => n.type === 'result').length,
    claimCount: claims.length,
    publicationCount: project.nodes.filter((n) => n.type === 'publication').length,
    nodeCount: project.nodes.length,
    edgeCount: project.edges.length,
    pipelineRunCount: project.pipelineRuns.length,
    testedGenes: deg.length,
    sigUpCount: sigUpRows.length,
    sigDownCount: sigDownRows.length,
    sigTotalCount: sigUpRows.length + sigDownRows.length,
    robustCount,
    sensitiveCount,
    validClaims,
    staleClaims,
    invalidatedClaims,
    discardedCount: project.discardedBranches?.length ?? 0,
    topUp: [...sigUpRows].sort((a, b) => b.log2FoldChange - a.log2FoldChange)[0],
    topDown: [...sigDownRows].sort((a, b) => a.log2FoldChange - b.log2FoldChange)[0],
    activeMethod,
    minPhredGoal,
  };
}
