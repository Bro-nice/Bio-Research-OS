import { computeSimpleHash } from './bioinformatics';
import type {
  DifferentialExpressionRow,
  FastqQcMetrics,
  GraphEdge,
  GraphNode,
  NotebookOutputTable,
  ResearchProject,
} from './types';

export interface NotebookExecutionOutcome {
  stdout: string;
  table?: NotebookOutputTable;
  chartKind?: 'volcano' | 'expression' | 'qc' | 'none';
  newNode?: GraphNode;
  newEdges?: GraphEdge[];
  status: 'ran' | 'error';
}

export function executeNotebookCell(
  project: ResearchProject,
  code: string,
  cellTitle: string,
  actorName: string
): NotebookExecutionOutcome {
  const trimmed = code.trim();
  if (!trimmed) {
    return {
      status: 'error',
      stdout: 'CellError: Cell code is empty. Enter a bioinformatics analysis command.',
    };
  }

  const now = new Date().toISOString();
  const codeHash = computeSimpleHash(trimmed);
  const runCounter = project.nodes.filter((n) => n.provenance.toolName === 'Bio-Research Notebook').length + 1;
  const resId = `RES-NB${String(runCounter).padStart(2, '0')}`;
  const taskId = `TASK-NB${String(runCounter).padStart(2, '0')}`;

  const baseDataset = project.datasets.find((d) => d.format === 'csv') ?? project.datasets[0];
  const latestQc: FastqQcMetrics | undefined = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;
  const degRows: DifferentialExpressionRow[] = project.degResults;

  // Detect compute_gc("ATGC...")
  const gcMatch = trimmed.match(/compute_gc\(["']([ACGTNacgtn\s]+)["']\)/);
  if (gcMatch) {
    const seq = gcMatch[1].replace(/\s+/g, '').toUpperCase();
    const gc = seq.split('').filter((c) => c === 'G' || c === 'C').length;
    const pct = Number(((gc / Math.max(1, seq.length)) * 100).toFixed(2));
    const taskNode: GraphNode = {
      id: taskId,
      projectId: project.id,
      type: 'task',
      label: `Notebook: ${cellTitle}`,
      description: 'Executed Biopython-style GC content calculation in Bio-Research Notebook.',
      createdAt: now,
      createdBy: actorName,
      tags: ['notebook', 'sequence-qc'],
      provenance: {
        toolName: 'Bio-Research Notebook',
        toolVersion: 'Python-compat 3.11',
        codeSnippet: trimmed,
        checksumSha256: codeHash,
        actor: 'user',
        actorName,
        recordedAt: now,
        immutable: true,
      },
    };
    const resNode: GraphNode = {
      id: resId,
      projectId: project.id,
      type: 'result',
      label: `GC Content (${seq.length} bp): ${pct}%`,
      description: `Computed nucleotide composition on sequence length ${seq.length} bp.`,
      createdAt: now,
      createdBy: actorName,
      tags: ['notebook', 'gc'],
      metrics: { lengthBp: seq.length, gcPercent: pct, gcBases: gc },
      provenance: {
        sourceFile: 'inline-notebook-sequence',
        toolName: 'Bio-Research Notebook',
        toolVersion: 'Python-compat 3.11',
        codeSnippet: trimmed,
        checksumSha256: codeHash,
        actor: 'user',
        actorName,
        recordedAt: now,
        immutable: true,
      },
    };
    return {
      status: 'ran',
      stdout: `Sequence length: ${seq.length} bp\nG+C bases: ${gc}\nGC content: ${pct}%\nLogged immutable result node [${resId}] to knowledge graph.`,
      table: {
        columns: ['Metric', 'Value', 'Unit'],
        rows: [
          ['Sequence Length', seq.length, 'bp'],
          ['G+C Bases', gc, 'count'],
          ['GC Content', pct, '%'],
        ],
      },
      chartKind: 'none',
      newNode: resNode,
      newEdges: [
        {
          id: `EDGE-${taskId}-${resId}`,
          projectId: project.id,
          sourceId: taskId,
          targetId: resId,
          relation: 'GENERATED',
          createdAt: now,
        },
        // Include task node via meta edge encoding handled by caller
      ],
    };
  }

  // Detect create_claim("...", evidence=[...])
  const claimMatch = trimmed.match(/create_claim\(\s*["']([^"']+)["'](?:\s*,\s*evidence\s*=\s*["']([^"']+)["'])?\s*\)/);
  if (claimMatch) {
    const claimText = claimMatch[1];
    const evidenceId = claimMatch[2] || project.nodes.find((n) => n.type === 'result')?.id || 'RES-003';
    const claimId = `CLM-${String(project.nodes.filter((n) => n.type === 'claim').length + 1).padStart(3, '0')}`;
    const claimNode: GraphNode = {
      id: claimId,
      projectId: project.id,
      type: 'claim',
      label: claimText.slice(0, 56) + (claimText.length > 56 ? '…' : ''),
      description: `${claimText} [${evidenceId}]`,
      createdAt: now,
      createdBy: actorName,
      tags: ['notebook', 'claim', 'verified'],
      provenance: {
        sourceFile: evidenceId,
        toolName: 'Bio-Research Notebook',
        toolVersion: 'Python-compat 3.11',
        codeSnippet: trimmed,
        checksumSha256: codeHash,
        actor: 'user',
        actorName,
        recordedAt: now,
        immutable: false,
      },
    };
    return {
      status: 'ran',
      stdout: `Claim registered in Knowledge Graph as [${claimId}].\nLinked supporting evidence: [${evidenceId}]\nStatement: "${claimText}"`,
      table: {
        columns: ['Node ID', 'Type', 'Supporting Evidence'],
        rows: [[claimId, 'claim', evidenceId]],
      },
      chartKind: 'none',
      newNode: claimNode,
      newEdges: [
        {
          id: `EDGE-${evidenceId}-${claimId}`,
          projectId: project.id,
          sourceId: evidenceId,
          targetId: claimId,
          relation: 'DERIVED_FROM',
          createdAt: now,
        },
      ],
    };
  }

  // Detect qc_summary()
  if (/qc_summary|fastqc/i.test(trimmed)) {
    if (!latestQc) {
      return {
        status: 'error',
        stdout: 'DataNotFoundError: No FASTQ QC run found yet. Run the RNA-seq pipeline first.',
      };
    }
    const resNode: GraphNode = {
      id: resId,
      projectId: project.id,
      type: 'result',
      label: `Notebook QC Snapshot (${latestQc.totalReads} reads)`,
      description: `FASTQ quality summary extracted via notebook: mean Phred ${latestQc.meanPhredQuality}, GC ${latestQc.gcPercent}%, Q30 ${latestQc.q30Percent}%.`,
      createdAt: now,
      createdBy: actorName,
      tags: ['notebook', 'qc'],
      metrics: {
        totalReads: latestQc.totalReads,
        gcPercent: latestQc.gcPercent,
        meanPhred: latestQc.meanPhredQuality,
        q30Percent: latestQc.q30Percent,
      },
      provenance: {
        sourceFile: project.datasets.find((d) => d.format === 'fastq')?.name ?? 'reads.fastq',
        toolName: 'Bio-Research Notebook',
        toolVersion: 'Python-compat 3.11',
        codeSnippet: trimmed,
        checksumSha256: codeHash,
        actor: 'user',
        actorName,
        recordedAt: now,
        immutable: true,
      },
    };
    return {
      status: 'ran',
      stdout: `FASTQ QC Verdict: ${latestQc.verdict}\nTotal Reads: ${latestQc.totalReads}\nMean Phred Quality: ${latestQc.meanPhredQuality}\nQ30 Bases: ${latestQc.q30Percent}%\nLogged node [${resId}] to knowledge graph.`,
      table: {
        columns: ['Metric', 'Value', 'Threshold'],
        rows: [
          ['Total Reads', latestQc.totalReads, '> 0'],
          ['GC Content (%)', latestQc.gcPercent, '40–60%'],
          ['Mean Phred Score', latestQc.meanPhredQuality, '>= 30'],
          ['Q30 Bases (%)', latestQc.q30Percent, '>= 80%'],
          ['Adapter Rate (%)', latestQc.adapterRatePercent, '< 5%'],
        ],
      },
      chartKind: 'qc',
      newNode: resNode,
      newEdges: baseDataset
        ? [
            {
              id: `EDGE-${baseDataset.id}-${resId}`,
              projectId: project.id,
              sourceId: baseDataset.id,
              targetId: resId,
              relation: 'DERIVED_FROM',
              createdAt: now,
            },
          ]
        : [],
    };
  }

  // Default: DEG filtering / top genes analysis
  const lfcMatch = trimmed.match(/lfc\s*=\s*([0-9.]+)/i);
  const padjMatch = trimmed.match(/padj\s*=\s*([0-9.eE-]+)/i);
  const topMatch = trimmed.match(/(?:top_genes|head)\(\s*(?:n\s*=\s*)?(\d+)\s*\)/i);

  const lfcCutoff = lfcMatch ? Number(lfcMatch[1]) : 1.0;
  const padjCutoff = padjMatch ? Number(padjMatch[1]) : 0.05;
  const limit = topMatch ? Math.min(20, Math.max(1, Number(topMatch[1]))) : 8;

  const filtered = degRows
    .filter((r) => Math.abs(r.log2FoldChange) >= lfcCutoff && r.padj <= padjCutoff)
    .sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange));
  const displayRows = (filtered.length > 0 ? filtered : degRows).slice(0, limit);

  const resNode: GraphNode = {
    id: resId,
    projectId: project.id,
    type: 'result',
    label: `Notebook DEG Filter (|log2FC| >= ${lfcCutoff}, n=${filtered.length})`,
    description: `Identified ${filtered.length} differentially expressed genes passing |log2FC| >= ${lfcCutoff} and padj <= ${padjCutoff}. Top gene: ${displayRows[0]?.gene ?? 'N/A'} (${displayRows[0]?.log2FoldChange ?? 0}).`,
    createdAt: now,
    createdBy: actorName,
    tags: ['notebook', 'differential-expression'],
    metrics: {
      significantGenes: filtered.length,
      lfcCutoff,
      padjCutoff,
      topGene: displayRows[0]?.gene ?? 'N/A',
      topLog2FC: displayRows[0]?.log2FoldChange ?? 0,
    },
    provenance: {
      sourceFile: baseDataset?.name ?? 'counts_matrix.csv',
      parameters: { lfcCutoff, padjCutoff, limit },
      toolName: 'Bio-Research Notebook',
      toolVersion: 'Python-compat 3.11',
      codeSnippet: trimmed,
      checksumSha256: codeHash,
      actor: 'user',
      actorName,
      recordedAt: now,
      immutable: true,
    },
  };

  return {
    status: 'ran',
    stdout: `Loaded ${degRows.length} genes from [${baseDataset?.id ?? 'DS-002'}]\nApplied filter: |log2FoldChange| >= ${lfcCutoff} and padj <= ${padjCutoff}\nSignificant DEGs: ${filtered.length} (Up: ${filtered.filter((r) => r.regulation === 'Up').length}, Down: ${filtered.filter((r) => r.regulation === 'Down').length})\nLogged immutable result [${resId}] to knowledge graph.`,
    table: {
      columns: ['Gene', 'Pathway', 'log2FC', 'padj', 'Direction'],
      rows: displayRows.map((r) => [
        r.gene,
        r.pathway,
        r.log2FoldChange.toFixed(3),
        r.padj.toExponential(2),
        r.regulation,
      ]),
    },
    chartKind: /volcano/i.test(trimmed) ? 'volcano' : 'expression',
    newNode: resNode,
    newEdges: baseDataset
      ? [
          {
            id: `EDGE-${baseDataset.id}-${resId}`,
            projectId: project.id,
            sourceId: baseDataset.id,
            targetId: resId,
            relation: 'DERIVED_FROM',
            createdAt: now,
          },
        ]
      : [],
  };
}
