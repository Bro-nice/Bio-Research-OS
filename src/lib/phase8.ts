import { runStatisticalGuardrails, type StatisticalGuardrail } from './bioGuardrails';
import type { BioPlugin } from './plugins';
import type {
  DifferentialExpressionRow,
  GraphNode,
  NotebookCell,
  ResearchProject,
  SanitizedShareSnapshotPayload,
} from './types';

/**
 * Phase 8 Feature Flag: Third-party / Community plugins are disabled by default
 * to mitigate OWASP A03 / LLM03 supply-chain risk.
 */
export function isCommunityPluginsAllowed(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}
): boolean {
  const raw = (env.ALLOW_COMMUNITY_PLUGINS ?? '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function isCommunityPlugin(plugin: Pick<BioPlugin, 'verified' | 'custom'>): boolean {
  return Boolean(plugin.custom) || !plugin.verified;
}

export function canEnablePlugin(
  plugin: Pick<BioPlugin, 'verified' | 'custom' | 'name'>,
  allowCommunityPlugins: boolean
): { allowed: boolean; reason?: string } {
  if (!isCommunityPlugin(plugin)) {
    return { allowed: true };
  }
  if (allowCommunityPlugins) {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `Community plugin "${plugin.name}" is blocked while ALLOW_COMMUNITY_PLUGINS=false (supply-chain safeguard). Only verified built-in plugins may run.`,
  };
}

export interface DataFormatDescriptor {
  id: string;
  label: string;
  tier: 'primary' | 'preview';
  tierLabel: 'Primary / Verified' | 'Preview / Header-Only';
  note: string;
}

export const DATA_FORMAT_TIERS: DataFormatDescriptor[] = [
  {
    id: 'FASTQ',
    label: 'FASTQ',
    tier: 'primary',
    tierLabel: 'Primary / Verified',
    note: 'Full Phred QC, GC%, adapter rate, and k-mer pseudo-alignment.',
  },
  {
    id: 'CSV/TSV',
    label: 'CSV/TSV',
    tier: 'primary',
    tierLabel: 'Primary / Verified',
    note: 'Full raw integer count validation, pre-flight guardrails, DE, Volcano, PCA & MA.',
  },
  {
    id: 'H5AD',
    label: 'H5AD',
    tier: 'primary',
    tierLabel: 'Primary / Verified',
    note: 'AnnData SHA-256 verification and Nextflow/Scanpy handoff manifest.',
  },
  {
    id: 'FASTA',
    label: 'FASTA',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Header & sequence preview with SHA-256 manifest checksum.',
  },
  {
    id: 'BAM/SAM',
    label: 'BAM/SAM',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Header inspection & manifest checksum only (no in-browser alignment pipeline).',
  },
  {
    id: 'VCF',
    label: 'VCF',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Header/record preview only; variant calling pipeline is not wired in-app.',
  },
  {
    id: 'GFF/GTF',
    label: 'GFF/GTF',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Annotation preview & checksum only.',
  },
  {
    id: 'BED',
    label: 'BED',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Interval header preview & checksum only.',
  },
  {
    id: 'PDB',
    label: 'PDB',
    tier: 'preview',
    tierLabel: 'Preview / Header-Only',
    note: 'Structure header preview & checksum only (use RCSB PDB lookup connector).',
  },
];

export const PYODIDE_UPGRADE_PATH_DOC = {
  currentVersion: 'v0.27.3 (Feb 2025)',
  targetStrategy: 'Upgrade via pinned jsDelivr SRI-verified indexURL to newer Pyodide releases (v0.28+ / v0.29+)',
  notes: [
    'Keep type: "module" WebWorker compatible with pyodide.mjs / pyodide.asm.mjs ESM loader paths.',
    'Pin exact runtime version + SHA-384 subresource integrity hashes in CI before promoting past v0.27.3.',
    'Evaluate wasm64 (Memory64) builds for >4 GB matrices; Memory64 reached cross-browser support as of Dec 14, 2026.',
    'Fallback larger bulk RNA-seq / single-cell matrices to the server-side FastAPI + PyDESeq2 worker queue.',
  ],
};

export interface SampleMetadataRow {
  sample: string;
  condition: 'control' | 'treated' | string;
  replicate: string;
  batch?: string;
}

export interface ParsedRealCountUpload {
  ok: boolean;
  errors: string[];
  warnings: string[];
  delimiter: ',' | '\t';
  genes: number;
  sampleColumns: string[];
  controlColumns: string[];
  treatedColumns: string[];
  metadata: SampleMetadataRow[];
  previewRows: DifferentialExpressionRow[];
  guardrails: StatisticalGuardrail[];
  normalizedCsv: string;
}

export function detectTableDelimiter(raw: string): ',' | '\t' {
  const firstLine = raw.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  return tabCount >= commaCount && tabCount > 0 ? '\t' : ',';
}

export function parseSampleMetadataSheet(raw: string): {
  rows: SampleMetadataRow[];
  errors: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { rows: [], errors: ['Sample metadata sheet is empty. Include columns: sample,condition,replicate,batch.'] };
  }
  const delim = detectTableDelimiter(trimmed);
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    return { rows: [], errors: ['Sample metadata sheet needs a header row and at least 2 sample rows.'] };
  }
  const headers = lines[0].split(delim).map((h) => h.trim().toLowerCase());
  const sampleIdx = headers.findIndex((h) => h === 'sample' || h === 'sample_id' || h === 'id');
  const condIdx = headers.findIndex((h) => h === 'condition' || h === 'group' || h === 'arm');
  const repIdx = headers.findIndex((h) => h === 'replicate' || h === 'rep');
  const batchIdx = headers.findIndex((h) => h === 'batch');

  const errors: string[] = [];
  if (sampleIdx === -1) errors.push('Metadata header must include a "sample" (or sample_id) column.');
  if (condIdx === -1) errors.push('Metadata header must include a "condition" (or group) column.');
  if (errors.length > 0) return { rows: [], errors };

  const rows: SampleMetadataRow[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(delim).map((c) => c.trim());
    const sample = cols[sampleIdx] ?? '';
    const condition = (cols[condIdx] ?? '').toLowerCase();
    const replicate = repIdx >= 0 ? (cols[repIdx] ?? String(i)) : String(i);
    const batch = batchIdx >= 0 ? cols[batchIdx] || undefined : undefined;
    if (!sample) {
      errors.push(`Metadata row ${i + 1} is missing a sample name.`);
      continue;
    }
    if (seen.has(sample)) {
      errors.push(`Duplicate sample "${sample}" in metadata sheet.`);
      continue;
    }
    seen.add(sample);
    if (!condition) {
      errors.push(`Metadata row ${i + 1} (${sample}) is missing a condition label.`);
      continue;
    }
    rows.push({ sample, condition, replicate, batch });
  }
  return { rows, errors };
}

/**
 * Strictly validates a real raw integer count CSV/TSV + optional metadata sheet.
 * Never injects synthetic fallback rows on error.
 */
export function validateRealCountUpload(
  countsRaw: string,
  metadataRaw: string
): ParsedRealCountUpload {
  const errors: string[] = [];
  const warnings: string[] = [];
  const trimmed = countsRaw.trim();
  const delim = detectTableDelimiter(trimmed);

  const emptyResult = (errs: string[]): ParsedRealCountUpload => ({
    ok: false,
    errors: errs,
    warnings,
    delimiter: delim,
    genes: 0,
    sampleColumns: [],
    controlColumns: [],
    treatedColumns: [],
    metadata: [],
    previewRows: [],
    guardrails: [],
    normalizedCsv: '',
  });

  if (!trimmed) {
    return emptyResult(['Raw count matrix is empty. Paste or upload a CSV/TSV with gene counts.']);
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) {
    return emptyResult(['Count matrix must include a header row and at least 2 gene rows.']);
  }

  const headers = lines[0].split(delim).map((h) => h.trim());
  const metaResult = parseSampleMetadataSheet(metadataRaw);
  errors.push(...metaResult.errors);

  const reservedCols = new Set(['gene', 'gene_id', 'symbol', 'chromosome', 'chr', 'pathway']);
  const geneColIdx = headers.findIndex((h) => ['gene', 'gene_id', 'symbol'].includes(h.toLowerCase()));
  if (geneColIdx === -1) {
    errors.push('Count matrix header must contain a "gene", "gene_id", or "symbol" column.');
  }

  const sampleColumns = headers.filter((h, idx) => idx !== geneColIdx && !reservedCols.has(h.toLowerCase()));
  if (sampleColumns.length < 4) {
    errors.push('Count matrix must contain at least 4 sample columns (>= 2 control, >= 2 treated).');
  }

  const metaBySample = new Map(metaResult.rows.map((r) => [r.sample, r]));
  let controlColumns: string[] = [];
  let treatedColumns: string[] = [];

  if (metaResult.rows.length > 0 && metaResult.errors.length === 0) {
    const missingInCounts = metaResult.rows.filter((r) => !sampleColumns.includes(r.sample));
    if (missingInCounts.length > 0) {
      errors.push(
        `Metadata sample(s) missing from count matrix columns: ${missingInCounts.map((m) => m.sample).join(', ')}.`
      );
    }
    const distinctConds = Array.from(new Set(metaResult.rows.map((r) => r.condition)));
    if (distinctConds.length !== 2) {
      errors.push(`Metadata must define exactly 2 conditions for pairwise DE (found ${distinctConds.length}: ${distinctConds.join(', ') || 'none'}).`);
    } else {
      const ctrlName =
        distinctConds.find((c) => /^(ctrl|control|wt|vehicle|untreated|mock|baseline)/.test(c)) ??
        distinctConds[0];
      const trtName = distinctConds.find((c) => c !== ctrlName) ?? distinctConds[1];
      controlColumns = sampleColumns.filter((s) => metaBySample.get(s)?.condition === ctrlName);
      treatedColumns = sampleColumns.filter((s) => metaBySample.get(s)?.condition === trtName);
      if (controlColumns.length < 2 || treatedColumns.length < 2) {
        errors.push(
          `Each condition requires at least 2 replicates (found ${controlColumns.length} ${ctrlName}, ${treatedColumns.length} ${trtName}).`
        );
      }
    }
  } else {
    controlColumns = sampleColumns.filter((c) => /^ctrl|^control/i.test(c));
    treatedColumns = sampleColumns.filter((c) => /^trt|^treat/i.test(c));
  }

  if (errors.length > 0) {
    return emptyResult(errors);
  }

  const chrIdx = headers.findIndex((h) => ['chromosome', 'chr'].includes(h.toLowerCase()));
  const pathIdx = headers.findIndex((h) => h.toLowerCase() === 'pathway');

  const ctrlIdxList = controlColumns.map((col) => headers.indexOf(col));
  const trtIdxList = treatedColumns.map((col) => headers.indexOf(col));

  let negativeCount = 0;
  let floatCount = 0;
  let nanCount = 0;
  const previewRows: DifferentialExpressionRow[] = [];
  const csvOutLines: string[] = [
    [
      'gene',
      'chromosome',
      'pathway',
      ...controlColumns.map((_, i) => `ctrl_${i + 1}`),
      ...treatedColumns.map((_, i) => `trt_${i + 1}`),
    ].join(','),
  ];

  for (let i = 1; i < lines.length; i += 1) {
    const cells = lines[i].split(delim).map((c) => c.trim());
    const gene = cells[geneColIdx] ?? '';
    if (!gene) {
      errors.push(`Row ${i + 1} has an empty gene symbol.`);
      continue;
    }
    const ctrlVals = ctrlIdxList.map((idx) => {
      const n = Number(cells[idx]);
      if (!Number.isFinite(n) || cells[idx] === '') nanCount += 1;
      else if (n < 0) negativeCount += 1;
      else if (Math.abs(n - Math.round(n)) > 1e-6) floatCount += 1;
      return n;
    });
    const trtVals = trtIdxList.map((idx) => {
      const n = Number(cells[idx]);
      if (!Number.isFinite(n) || cells[idx] === '') nanCount += 1;
      else if (n < 0) negativeCount += 1;
      else if (Math.abs(n - Math.round(n)) > 1e-6) floatCount += 1;
      return n;
    });

    const chr = chrIdx >= 0 ? cells[chrIdx] || 'chrNA' : 'chrNA';
    const pathway = pathIdx >= 0 ? cells[pathIdx] || 'Unassigned' : 'Unassigned';

    previewRows.push({
      gene,
      chromosome: chr,
      pathway,
      controlCounts: ctrlVals,
      treatedCounts: trtVals,
      controlMeanCpm: 0,
      treatedMeanCpm: 0,
      baseMean: 0,
      log2FoldChange: 0,
      tStat: 0,
      pValue: 1,
      padj: 1,
      regulation: 'NS',
      sourceDatasetId: 'DS-UPLOAD',
      resultNodeId: 'RES-PENDING',
      taskNodeId: 'TASK-PENDING',
    });

    csvOutLines.push(
      [
        gene,
        chr,
        pathway,
        ...ctrlVals.map((v) => (Number.isFinite(v) ? String(v) : 'NaN')),
        ...trtVals.map((v) => (Number.isFinite(v) ? String(v) : 'NaN')),
      ].join(',')
    );
  }

  if (negativeCount > 0) {
    errors.push(`Found ${negativeCount} negative count value(s). PyDESeq2 requires non-negative integers.`);
  }
  if (nanCount > 0) {
    errors.push(`Found ${nanCount} missing/non-numeric value(s). Clean or impute missing cells before running DE.`);
  }
  if (floatCount > 0) {
    warnings.push(
      `Detected ${floatCount} non-integer value(s). PyDESeq2 strictly requires raw unnormalized integer counts.`
    );
  }

  // Batch confounding check from metadata sheet
  const ctrlBatches = new Set(
    controlColumns.map((s) => metaBySample.get(s)?.batch).filter((b): b is string => Boolean(b))
  );
  const trtBatches = new Set(
    treatedColumns.map((s) => metaBySample.get(s)?.batch).filter((b): b is string => Boolean(b))
  );
  if (ctrlBatches.size > 0 && trtBatches.size > 0) {
    const overlap = [...ctrlBatches].filter((b) => trtBatches.has(b));
    if (overlap.length === 0) {
      warnings.push(
        `Batch confounding detected: control batches [${[...ctrlBatches].join(', ')}] do not overlap with treated batches [${[...trtBatches].join(', ')}].`
      );
    }
  }

  const normalizedCsv = csvOutLines.join('\n');
  const guardrails = runStatisticalGuardrails(
    {
      datasets: [
        {
          id: 'DS-UPLOAD',
          name: 'uploaded_counts.csv',
          format: 'csv',
          sizeBytes: normalizedCsv.length,
          uploadedAt: new Date().toISOString(),
          uploadedBy: 'uploader',
          checksumSha256: '',
          contentPreview: normalizedCsv.slice(0, 200),
          rawContent: normalizedCsv,
          description: 'Uploaded raw count matrix',
        },
      ],
      statMethod: 'welch_log2cpm',
      excludedReplicates: [],
    },
    previewRows
  );

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    delimiter: delim,
    genes: previewRows.length,
    sampleColumns,
    controlColumns,
    treatedColumns,
    metadata: metaResult.rows,
    previewRows,
    guardrails,
    normalizedCsv,
  };
}

/**
 * Classifies a structured Data Entry Table Cell value for inline highlighting.
 */
export type TableCellKind = 'integer' | 'float' | 'missing' | 'negative' | 'text';

export function classifyTableCellValue(raw: string): TableCellKind {
  const s = raw.trim();
  if (!s || /^(na|nan|null|none|n\/a)$/i.test(s)) return 'missing';
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (!Number.isFinite(num)) return 'missing';
    if (num < 0) return 'negative';
    return Number.isInteger(num) ? 'integer' : 'float';
  }
  return 'text';
}

/**
 * Marks downstream notebook cells STALE after an upstream table/data cell is edited.
 */
export function propagateDataTableStale(
  cells: NotebookCell[],
  editedCellId: string,
  tableName: string
): { cells: NotebookCell[]; staleCellIds: string[] } {
  const idx = cells.findIndex((c) => c.id === editedCellId);
  if (idx === -1) return { cells, staleCellIds: [] };
  const staleCellIds: string[] = [];
  const next = cells.map((cell, i) => {
    if (i <= idx) return cell;
    const referencesTable =
      cell.code.includes(tableName) ||
      cell.code.includes('bio_os.get_table') ||
      cell.code.includes('bio_os.tables') ||
      cell.status === 'ran';
    if (!referencesTable) return cell;
    staleCellIds.push(cell.id);
    return {
      ...cell,
      stale: true,
      staleReason: `Upstream data table "${tableName}" (${editedCellId}) was edited. Re-run cell to refresh verified outputs.`,
    };
  });
  return { cells: next, staleCellIds };
}

/**
 * Marks claim nodes STALE when an upstream notebook data table cell is modified.
 */
export function propagateClaimStaleFromTable(
  nodes: GraphNode[],
  editedCellId: string,
  tableName: string,
  now = new Date().toISOString()
): { nodes: GraphNode[]; staleClaimIds: string[] } {
  const staleClaimIds: string[] = [];
  const next = nodes.map((node) => {
    if (node.type !== 'claim') return node;
    staleClaimIds.push(node.id);
    return {
      ...node,
      epistemic: {
        ...(node.epistemic ?? {
          status: 'STALE' as const,
          reason: '',
          evaluatedAt: now,
        }),
        status: 'STALE' as const,
        reason: `Upstream structured data table "${tableName}" (${editedCellId}) was modified; re-run analysis to re-verify claim.`,
        evaluatedAt: now,
        triggerNodeId: editedCellId,
      },
    };
  });
  return { nodes: next, staleClaimIds };
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|bios_[A-Za-z0-9_-]{12,}|bos_[A-Za-z0-9_-]{16,}|snp_[a-f0-9]{24,}|inv-[a-f0-9]{12})\b/g;

function redactPublicText(text: string): string {
  return text.replace(EMAIL_RE, '[redacted-email]').replace(SECRET_RE, '[redacted-secret]');
}

/**
 * Builds an immutable, read-only public artifact snapshot with strict PII/secret stripping.
 * Excludes collaborators, ownerId, inviteToken, chatHistory, API keys, and raw private reads
 * unless `includeRawReads` is explicitly opted in.
 */
export function buildSanitizedShareSnapshot(
  project: ResearchProject,
  options: { includeRawReads?: boolean } = {}
): SanitizedShareSnapshotPayload {
  const includeRawReads = options.includeRawReads === true;
  const activeMethod = project.statMethod ?? 'welch_log2cpm';
  const latestRun = [...project.pipelineRuns].reverse().find((r) => r.qcMetrics);
  const qc = latestRun?.qcMetrics;
  const pipe = project.pipelines[0];
  const qcParams = pipe?.steps.find((s) => s.id.includes('qc'))?.parameters ?? {};
  const deParams = pipe?.steps.find((s) => s.id.includes('de'))?.parameters ?? {};

  const upCount = project.degResults.filter((r) => r.regulation === 'Up').length;
  const downCount = project.degResults.filter((r) => r.regulation === 'Down').length;
  const robustCount = project.degResults.filter((r) => r.robustness === 'Robust').length;
  const sensitiveCount = project.degResults.filter((r) => r.robustness === 'Method-Sensitive').length;

  const topGenes = [...project.degResults]
    .sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange))
    .slice(0, 12)
    .map((g) => ({
      gene: g.gene,
      pathway: redactPublicText(g.pathway),
      log2FoldChange: Number(g.log2FoldChange.toFixed(4)),
      padj: g.padj,
      regulation: g.regulation,
      robustness: g.robustness,
    }));

  return {
    projectSummary: {
      id: project.id,
      shortCode: project.shortCode,
      title: redactPublicText(project.title),
      researchQuestion: redactPublicText(project.researchQuestion),
      organism: project.organism,
      assay: project.assay,
      isDemoFixture: Boolean(project.isDemoFixture),
      tags: [...project.tags],
    },
    statParameters: {
      activeMethod,
      excludedReplicates: [...(project.excludedReplicates ?? [])],
      lfcThreshold: Number(deParams.lfc_threshold ?? 1.0),
      padjThreshold: Number(deParams.padj_threshold ?? 0.05),
      minPhred: Number(qcParams.min_phred ?? 30),
    },
    nodes: project.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: redactPublicText(n.label),
      description: redactPublicText(n.description),
      status: n.epistemic?.status ?? 'VALID',
      reason: n.epistemic?.reason ? redactPublicText(n.epistemic.reason) : undefined,
      metrics: n.metrics ? { ...n.metrics } : undefined,
      doi: n.doi,
      pmid: n.pmid,
      checksumSha256: n.provenance.checksumSha256,
      toolName: n.provenance.toolName,
      toolVersion: n.provenance.toolVersion,
    })),
    edges: project.edges.map((e) => ({
      id: e.id,
      sourceId: e.sourceId,
      targetId: e.targetId,
      relation: e.relation,
    })),
    degSummary: {
      testedGenes: project.degResults.length,
      upCount,
      downCount,
      robustCount,
      sensitiveCount,
      topGenes,
    },
    negativeResults: (project.discardedBranches ?? []).map((nr) => ({
      id: nr.id,
      kind: nr.kind,
      title: redactPublicText(nr.title),
      rationale: redactPublicText(nr.rationale),
      evidenceIds: [...nr.evidenceIds],
      archivedAt: nr.archivedAt,
      severity: nr.severity,
    })),
    qcSummary: qc
      ? {
          totalReads: qc.totalReads,
          gcPercent: qc.gcPercent,
          meanPhredQuality: qc.meanPhredQuality,
          q30Percent: qc.q30Percent,
          verdict: qc.verdict,
        }
      : undefined,
    datasetsMeta: project.datasets.map((d) => ({
      id: d.id,
      name: redactPublicText(d.name),
      format: d.format,
      sizeBytes: d.sizeBytes,
      checksumSha256: d.checksumSha256,
      isSyntheticFixture: Boolean(d.isSyntheticFixture),
    })),
    rawReadsPreview: includeRawReads
      ? project.datasets
          .filter((d) => d.format === 'fastq' || d.format === 'fasta' || d.format === 'csv' || d.format === 'tsv')
          .map((d) => ({
            datasetId: d.id,
            name: redactPublicText(d.name),
            excerpt: redactPublicText((d.contentPreview || d.rawContent).slice(0, 1200)),
          }))
      : undefined,
    includeRawReads,
    ruoDisclaimer:
      'Research Use Only (RUO). Read-only immutable snapshot generated by Bio-Research OS. Not intended for clinical diagnosis or patient management.',
  };
}
