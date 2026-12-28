import type {
  ClaimAssertion,
  DifferentialExpressionRow,
  EpistemicEvaluation,
  FastqQcMetrics,
  GraphEdge,
  GraphNode,
  ResearchProject,
  StatisticalMethod,
} from './types';

function compareOp(lhs: number, op: ClaimAssertion['op'], rhs: number): boolean {
  switch (op) {
    case '<':
      return lhs < rhs;
    case '<=':
      return lhs <= rhs;
    case '>':
      return lhs > rhs;
    case '>=':
      return lhs >= rhs;
  }
}

export function evaluateClaimAssertion(
  assertion: ClaimAssertion,
  degRows: DifferentialExpressionRow[],
  qcMetrics: FastqQcMetrics | undefined,
  statMethod: StatisticalMethod = 'welch_log2cpm',
  previousValue?: number
): EpistemicEvaluation {
  const now = new Date().toISOString();

  if (assertion.target === 'QC' && assertion.metric === 'meanPhred') {
    if (!qcMetrics) {
      return {
        status: 'STALE',
        reason: 'No QC metrics available to verify assertion.',
        evaluatedAt: now,
      };
    }
    const actual = qcMetrics.meanPhredQuality;
    const passed = compareOp(actual, assertion.op, assertion.value);
    return {
      status: passed ? 'VALID' : 'INVALIDATED',
      reason: passed
        ? `QC mean Phred (${actual.toFixed(1)}) satisfies ${assertion.op} ${assertion.value}.`
        : `QC mean Phred (${actual.toFixed(1)}) violates ${assertion.op} ${assertion.value}.`,
      evaluatedAt: now,
      previousValue,
      currentValue: actual,
      delta: previousValue !== undefined ? Number((actual - previousValue).toFixed(2)) : undefined,
    };
  }

  const row = degRows.find((r) => r.gene.toUpperCase() === assertion.target.toUpperCase());
  if (!row) {
    return {
      status: 'STALE',
      reason: `Target gene ${assertion.target} is absent from current quantification matrix.`,
      evaluatedAt: now,
    };
  }

  const effectivePadj =
    statMethod === 'wilcoxon_ranksum' ? (row.wilcoxonPValue ?? row.padj) : row.padj;

  const actual =
    assertion.metric === 'log2FC'
      ? row.log2FoldChange
      : assertion.metric === 'padj'
        ? effectivePadj
        : assertion.metric === 'controlMeanCpm'
          ? row.controlMeanCpm
          : row.treatedMeanCpm;

  const opPassed = compareOp(actual, assertion.op, assertion.value);
  const padjPassed =
    assertion.maxPadj === undefined ? true : effectivePadj <= assertion.maxPadj;

  const delta =
    previousValue !== undefined ? Number((actual - previousValue).toFixed(3)) : undefined;

  if (opPassed && padjPassed) {
    return {
      status: 'VALID',
      reason: `${row.gene} ${assertion.metric}=${actual} satisfies ${assertion.op} ${assertion.value}${
        assertion.maxPadj !== undefined
          ? ` (p=${effectivePadj.toExponential(2)} <= ${assertion.maxPadj})`
          : ''
      } under ${statMethod === 'wilcoxon_ranksum' ? 'Wilcoxon rank-sum' : 'Welch log2-CPM'}.`,
      evaluatedAt: now,
      previousValue,
      currentValue: actual,
      delta,
    };
  }

  if (opPassed && !padjPassed) {
    return {
      status: 'STALE',
      reason: `${row.gene} effect size holds (${assertion.metric}=${actual}), but significance drifted under ${
        statMethod === 'wilcoxon_ranksum' ? 'Wilcoxon rank-sum' : 'Welch log2-CPM'
      } (p=${effectivePadj.toExponential(2)} > ${assertion.maxPadj}).`,
      evaluatedAt: now,
      previousValue,
      currentValue: actual,
      delta,
    };
  }

  return {
    status: 'INVALIDATED',
    reason: `${row.gene} ${assertion.metric}=${actual} violates assertion ${assertion.op} ${assertion.value}${
      delta !== undefined ? ` (delta ${delta >= 0 ? '+' : ''}${delta})` : ''
    }.`,
    evaluatedAt: now,
    previousValue,
    currentValue: actual,
    delta,
  };
}

export function getDownstreamNodeIds(edges: GraphEdge[], startIds: string[]): Set<string> {
  const visited = new Set<string>(startIds);
  const queue = [...startIds];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const edge of edges) {
      if (edge.sourceId === cur && !visited.has(edge.targetId)) {
        visited.add(edge.targetId);
        queue.push(edge.targetId);
      }
    }
  }
  return visited;
}

/**
 * Traverses downstream DAG edges whenever an upstream dataset hash, QC filter,
 * statistical method, or replicate-exclusion toggle changes, updating epistemic
 * status badges (VALID / STALE / INVALIDATED) on dependent RES-* and CLM-* nodes.
 */
export function propagateInvalidation(
  project: ResearchProject,
  context: {
    triggerNodeId?: string;
    changeSummary: string;
    degRows?: DifferentialExpressionRow[];
    qcMetrics?: FastqQcMetrics;
    statMethod?: StatisticalMethod;
    minPhred?: number;
  }
): {
  nodes: GraphNode[];
  affectedIds: string[];
  summary: string;
} {
  const now = new Date().toISOString();
  const degRows = context.degRows ?? project.degResults;
  const qcMetrics = context.qcMetrics ?? project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;
  const statMethod = context.statMethod ?? project.statMethod ?? 'welch_log2cpm';
  const minPhred =
    context.minPhred ??
    (typeof project.pipelines[0]?.steps[0]?.parameters?.min_phred === 'number'
      ? Number(project.pipelines[0].steps[0].parameters.min_phred)
      : 30);

  const downstream = context.triggerNodeId
    ? getDownstreamNodeIds(project.edges, [context.triggerNodeId])
    : new Set(project.nodes.map((n) => n.id));

  const affectedIds: string[] = [];

  const updatedNodes = project.nodes.map((node) => {
    const isDownstream = downstream.has(node.id);
    if (!isDownstream) return node;

    if (node.type === 'claim' && node.assertion) {
      const prevVal =
        typeof node.epistemic?.currentValue === 'number'
          ? node.epistemic.currentValue
          : undefined;
      const evaluation = evaluateClaimAssertion(
        node.assertion,
        degRows,
        qcMetrics,
        statMethod,
        prevVal
      );
      evaluation.triggerNodeId = context.triggerNodeId;
      affectedIds.push(node.id);
      return { ...node, epistemic: evaluation };
    }

    if (node.type === 'result' && node.id.startsWith('RES-001') && qcMetrics) {
      const qcPass = qcMetrics.meanPhredQuality >= minPhred;
      affectedIds.push(node.id);
      return {
        ...node,
        epistemic: {
          status: qcPass ? ('VALID' as const) : ('INVALIDATED' as const),
          reason: qcPass
            ? `Mean Phred ${qcMetrics.meanPhredQuality} meets updated threshold >= ${minPhred}.`
            : `Mean Phred ${qcMetrics.meanPhredQuality} fails updated QC threshold >= ${minPhred}.`,
          evaluatedAt: now,
          previousValue: node.epistemic?.currentValue,
          currentValue: qcMetrics.meanPhredQuality,
          triggerNodeId: context.triggerNodeId,
        },
      };
    }

    if (node.type === 'result' && (node.id === 'RES-003' || node.id.startsWith('RES-QNT'))) {
      affectedIds.push(node.id);
      const isAlt = statMethod === 'wilcoxon_ranksum';
      return {
        ...node,
        epistemic: {
          status: isAlt ? ('STALE' as const) : ('VALID' as const),
          reason: isAlt
            ? `Re-evaluated under alternative Wilcoxon rank-sum lens (${context.changeSummary}).`
            : `Consistent with primary Welch log2-CPM model (${context.changeSummary}).`,
          evaluatedAt: now,
          currentValue: statMethod,
          triggerNodeId: context.triggerNodeId,
        },
      };
    }

    return node;
  });

  const invalidatedCount = updatedNodes.filter((n) => n.epistemic?.status === 'INVALIDATED').length;
  const staleCount = updatedNodes.filter((n) => n.epistemic?.status === 'STALE').length;

  return {
    nodes: updatedNodes,
    affectedIds,
    summary: `Propagated "${context.changeSummary}" across ${affectedIds.length} downstream nodes (${invalidatedCount} invalidated, ${staleCount} stale).`,
  };
}
