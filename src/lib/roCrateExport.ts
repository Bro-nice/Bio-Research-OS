import JSZip from 'jszip';
import {
  generateNextflowConfig,
  generateNextflowSamplesheet,
  parseCountMatrixCsv,
} from './bioinformatics';
import { generateContainerBundleFiles } from './containerize';
import { analyzeProjectDrift } from './driftDetection';
import {
  BIOSCHEMAS_TERMS,
  FORMAT_SPEC_VERSIONS,
  MINSEQE_VERSION,
  RO_CRATE_CONTEXT_URI,
  RO_CRATE_SPEC_URI,
  RO_CRATE_VERSION,
  RUO_DISCLAIMER,
  WORKFLOW_RO_CRATE_SPEC_URI,
} from './provenance';
import { buildInteractiveHtmlExport } from './semanticExport';
import type { ResearchProject } from './types';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export async function computeSha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function normalizeSha256OrFallback(candidate: string | undefined): string | undefined {
  if (!candidate) return undefined;
  const cleaned = candidate.trim().toLowerCase().replace(/^sha256:/, '');
  return SHA256_HEX_RE.test(cleaned) ? cleaned : undefined;
}

export interface RoCrateValidationResult {
  valid: boolean;
  roCrateVersion: string;
  errors: string[];
  warnings: string[];
  entityCount: number;
  hashedEntityCount: number;
  negativeResultCount: number;
  claimCount: number;
}

export interface RoCrateMetadataDocument {
  '@context': Array<string | Record<string, string>>;
  '@graph': Array<Record<string, unknown>>;
}

function extractRefIds(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap((item) => extractRefIds(item));
  if (typeof value === 'object' && '@id' in (value as Record<string, unknown>)) {
    const id = (value as Record<string, unknown>)['@id'];
    return typeof id === 'string' ? [id] : [];
  }
  return [];
}

/**
 * Validates an RO-Crate 1.3 JSON-LD manifest before archiving:
 * - Verifies RO-Crate 1.3 @context & conformsTo URIs
 * - Verifies canonical https://bioschemas.org/terms/* workflow term mappings
 * - Verifies required root Dataset fields (name, description, datePublished, license, ruoDisclaimer)
 * - Verifies MINSEQE 1.0 checklist entity presence
 * - Verifies SHA-256 digest format and optional expected-hash equality
 * - Verifies all internal hasPart / input / output references resolve inside @graph
 */
export function validateRoCrateManifest(
  metadata: RoCrateMetadataDocument,
  expectedHashes?: Record<string, string>
): RoCrateValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const ctx = Array.isArray(metadata?.['@context']) ? metadata['@context'] : [];
  if (!ctx.includes(RO_CRATE_CONTEXT_URI)) {
    errors.push(`@context must include "${RO_CRATE_CONTEXT_URI}".`);
  }

  const ctxTermObj = ctx.find(
    (entry): entry is Record<string, string> => typeof entry === 'object' && entry !== null
  );
  if (!ctxTermObj) {
    errors.push('@context must define namespace and Bioschemas term mappings.');
  } else {
    for (const [term, canonicalUri] of Object.entries(BIOSCHEMAS_TERMS)) {
      if (ctxTermObj[term] !== canonicalUri) {
        errors.push(`@context term "${term}" must map to canonical URI "${canonicalUri}".`);
      }
    }
  }

  const graph = Array.isArray(metadata?.['@graph']) ? metadata['@graph'] : [];
  if (graph.length < 2) {
    errors.push('@graph must contain at least ro-crate-metadata.json and root "./" Dataset.');
  }

  const byId = new Map<string, Record<string, unknown>>();
  for (const entity of graph) {
    const id = typeof entity?.['@id'] === 'string' ? entity['@id'] : '';
    if (!id) {
      errors.push('Every @graph entity must include a non-empty string @id.');
      continue;
    }
    if (byId.has(id)) {
      errors.push(`Duplicate @graph entity @id detected: "${id}".`);
    }
    byId.set(id, entity);
  }

  const descriptor = byId.get('ro-crate-metadata.json');
  if (!descriptor) {
    errors.push('Missing required "ro-crate-metadata.json" descriptor entity.');
  } else {
    const conformsIds = extractRefIds(descriptor.conformsTo);
    if (!conformsIds.includes(RO_CRATE_SPEC_URI)) {
      errors.push(`ro-crate-metadata.json conformsTo must reference "${RO_CRATE_SPEC_URI}".`);
    }
    const aboutIds = extractRefIds(descriptor.about);
    if (!aboutIds.includes('./')) {
      errors.push('ro-crate-metadata.json about must reference root dataset "./".');
    }
  }

  const root = byId.get('./');
  if (!root) {
    errors.push('Missing required root Dataset entity "./".');
  } else {
    const rootTypes = Array.isArray(root['@type']) ? root['@type'] : [root['@type']];
    if (!rootTypes.includes('Dataset')) {
      errors.push('Root entity "./" must include @type "Dataset".');
    }
    for (const field of ['name', 'description', 'datePublished', 'license', 'bioos:ruoDisclaimer']) {
      if (!root[field]) {
        errors.push(`Root Dataset "./" is missing required field "${field}".`);
      }
    }
    for (const refId of extractRefIds(root.hasPart)) {
      if (!byId.has(refId)) {
        errors.push(`Root Dataset hasPart references missing entity "${refId}".`);
      }
    }
  }

  const minseqe = byId.get('#minseqe-1.0-checklist');
  if (!minseqe) {
    errors.push('Missing MINSEQE 1.0 checklist metadata entity "#minseqe-1.0-checklist".');
  }

  let hashedEntityCount = 0;
  let negativeResultCount = 0;
  let claimCount = 0;

  for (const [id, entity] of byId.entries()) {
    const nodeType = entity['bioos:nodeType'];
    if (nodeType === 'negative_result') negativeResultCount += 1;
    if (nodeType === 'claim') claimCount += 1;

    for (const refField of ['input', 'output']) {
      for (const refId of extractRefIds(entity[refField])) {
        if (!byId.has(refId)) {
          errors.push(`Entity "${id}" ${refField} references missing entity "${refId}".`);
        }
      }
    }

    const shaField = (entity.sha256 ?? entity['bioos:sha256']) as string | undefined;
    if (shaField !== undefined) {
      if (typeof shaField !== 'string' || !SHA256_HEX_RE.test(shaField)) {
        errors.push(`Entity "${id}" has invalid SHA-256 digest "${String(shaField)}".`);
      } else {
        hashedEntityCount += 1;
        if (expectedHashes && id in expectedHashes) {
          const expected = expectedHashes[id].toLowerCase();
          if (shaField.toLowerCase() !== expected) {
            errors.push(
              `SHA-256 mismatch on entity "${id}": got ${shaField.toLowerCase()}, expected ${expected}.`
            );
          }
        }
      }
    }
  }

  if (hashedEntityCount === 0) {
    warnings.push('No SHA-256 checksums were embedded in the crate manifest.');
  }

  return {
    valid: errors.length === 0,
    roCrateVersion: RO_CRATE_VERSION,
    errors,
    warnings,
    entityCount: graph.length,
    hashedEntityCount,
    negativeResultCount,
    claimCount,
  };
}

export async function buildRoCrateMetadata(
  project: ResearchProject,
  precomputed?: {
    workflowYaml?: string;
    nextflowConfig?: string;
    samplesheet?: string;
    notebookCode?: string;
    auditJson?: string;
    driftJson?: string;
    manuscriptHtml?: string;
    manifestTxt?: string;
    containerFiles?: ReturnType<typeof generateContainerBundleFiles>;
    now?: string;
  }
): Promise<{
  metadata: RoCrateMetadataDocument;
  expectedHashes: Record<string, string>;
}> {
  const rootDatasetId = './';
  const now = precomputed?.now ?? new Date().toISOString();
  const pipe = project.pipelines[0];
  const latestRun = project.pipelineRuns[0];
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;
  const align = project.pipelineRuns.find((r) => r.alignmentMetrics)?.alignmentMetrics;

  const expectedHashes: Record<string, string> = {};
  const recordHash = async (id: string, value: string, existing?: string): Promise<string> => {
    const hash = normalizeSha256OrFallback(existing) ?? (await computeSha256Hex(value));
    expectedHashes[id] = hash;
    return hash;
  };

  const wfYamlHash = await recordHash('pipeline/workflow.yaml', precomputed?.workflowYaml ?? pipe?.yaml ?? '');
  const nfConfigHash = await recordHash('pipeline/nextflow.config', precomputed?.nextflowConfig ?? '');
  const samplesheetHash = await recordHash('pipeline/samplesheet.csv', precomputed?.samplesheet ?? '');
  const manifestHash = await recordHash('manifest/sha256_manifest.txt', precomputed?.manifestTxt ?? '');
  const notebookFileHash = await recordHash('notebook/analysis.py', precomputed?.notebookCode ?? '');
  const auditHash = await recordHash('audit/claims_and_negative_results.json', precomputed?.auditJson ?? '');
  const driftHash = await recordHash('audit/drift_report.json', precomputed?.driftJson ?? '');
  const manuscriptHash = await recordHash('living_manuscript.html', precomputed?.manuscriptHtml ?? '');

  const containerFiles = precomputed?.containerFiles ?? generateContainerBundleFiles(project);
  const dockerfileHash = await recordHash('container/Dockerfile', containerFiles.dockerfile);
  const singularityHash = await recordHash('container/Singularity.def', containerFiles.singularityDef);
  const envYmlHash = await recordHash('container/environment.yml', containerFiles.environmentYml);
  const composeHash = await recordHash('container/docker-compose.yml', containerFiles.dockerCompose);
  const reproduceHash = await recordHash('container/reproduce.sh', containerFiles.reproduceSh);

  const lfcThreshold = Number(pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0);
  const padjThreshold = Number(pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05);
  const minPhred = Number(pipe?.steps[0]?.parameters?.min_phred ?? 30);

  const datasetParts: Array<{ '@id': string }> = [];
  const datasetEntities: Array<Record<string, unknown>> = [];
  const usedDatasetIds = new Set<string>();
  for (const ds of project.datasets) {
    const baseEntityId = `datasets/${ds.name}`;
    const entityId = usedDatasetIds.has(baseEntityId) ? `datasets/${ds.id}_${ds.name}` : baseEntityId;
    usedDatasetIds.add(entityId);
    const sha = await recordHash(entityId, ds.rawContent || `${ds.id}:${ds.name}:${ds.sizeBytes}`, ds.checksumSha256);
    datasetParts.push({ '@id': entityId });
    datasetEntities.push({
      '@id': entityId,
      '@type': ['File', 'prov:Entity'],
      name: ds.name,
      description: ds.description,
      dateCreated: ds.uploadedAt,
      contentSize: ds.sizeBytes,
      encodingFormat:
        ds.format === 'csv'
          ? 'text/csv'
          : ds.format === 'tsv'
            ? 'text/tab-separated-values'
            : ds.format === 'json'
              ? 'application/json'
              : 'application/octet-stream',
      sha256: sha,
      'bioos:datasetId': ds.id,
      'bioos:formatSpec':
        ds.format === 'bam' || ds.format === 'sam'
          ? FORMAT_SPEC_VERSIONS.alignment
          : ds.format === 'vcf'
            ? FORMAT_SPEC_VERSIONS.variants
            : ds.format === 'h5ad'
              ? FORMAT_SPEC_VERSIONS.singleCell
              : ds.format === 'fastq'
                ? FORMAT_SPEC_VERSIONS.reads
                : FORMAT_SPEC_VERSIONS.counts,
      'bioos:sha256': sha,
      'bioos:syntheticFixture': Boolean(ds.isSyntheticFixture),
    });
  }

  const notebookEntities: Array<Record<string, unknown>> = [];
  const notebookRefs: Array<{ '@id': string }> = [];
  for (const cell of project.notebookCells) {
    const entityId = `#notebook-cell-${cell.id}`;
    const cellDigest = await recordHash(
      entityId,
      canonicalJson({ id: cell.id, code: cell.code, stdout: cell.stdout, randomSeed: cell.randomSeed ?? 42 }),
      cell.codeHash
    );
    notebookRefs.push({ '@id': entityId });
    notebookEntities.push({
      '@id': entityId,
      '@type': ['SoftwareSourceCode', 'prov:Entity'],
      name: `Notebook Cell: ${cell.title}`,
      programmingLanguage: 'Python 3.12 (Pyodide WASM)',
      sha256: cellDigest,
      'bioos:nodeType': 'notebook_cell',
      'bioos:sha256': cellDigest,
      'bioos:randomSeed': cell.randomSeed ?? 42,
      'bioos:executionStatus': cell.status,
      'bioos:lastRunAt': cell.lastRunAt,
    });
  }

  const negativeEntities: Array<Record<string, unknown>> = [];
  const negativeRefs: Array<{ '@id': string }> = [];
  for (const entry of project.discardedBranches ?? []) {
    const entityId = `#${entry.id}`;
    const entryHash = await recordHash(
      entityId,
      canonicalJson({
        id: entry.id,
        kind: entry.kind,
        title: entry.title,
        rationale: entry.rationale,
        parameters: entry.parameters,
        evidenceIds: entry.evidenceIds,
        archivedAt: entry.archivedAt,
      })
    );
    negativeRefs.push({ '@id': entityId });
    negativeEntities.push({
      '@id': entityId,
      '@type': ['prov:Entity', 'CreativeWork'],
      name: `[${entry.id}] ${entry.title}`,
      description: entry.rationale,
      dateCreated: entry.archivedAt,
      creator: entry.archivedBy,
      sha256: entryHash,
      'bioos:nodeType': 'negative_result',
      'bioos:sha256': entryHash,
      'bioos:kind': entry.kind,
      'bioos:parameters': entry.parameters,
      'bioos:evidenceIds': entry.evidenceIds,
      'bioos:acknowledged': Boolean(entry.acknowledged),
    });
  }

  const workflowInputs = [
    { '@id': '#param-counts-matrix' },
    { '@id': '#param-lfc-threshold' },
    { '@id': '#param-padj-threshold' },
    { '@id': '#param-min-phred' },
  ];
  const workflowOutputs = [{ '@id': '#param-deg-results' }];

  const parameterEntities: Array<Record<string, unknown>> = [
    {
      '@id': '#param-counts-matrix',
      '@type': 'FormalParameter',
      name: 'counts_matrix',
      description: 'Raw unnormalized integer RNA-seq count matrix (CSV/TSV) for PyDESeq2 NB-GLM analysis.',
      additionalType: 'File',
      encodingFormat: 'text/csv',
      valueRequired: true,
    },
    {
      '@id': '#param-lfc-threshold',
      '@type': 'FormalParameter',
      name: 'lfc_threshold',
      description: 'Minimum absolute log2 fold-change threshold for differential expression calling.',
      additionalType: 'Number',
      defaultValue: lfcThreshold,
    },
    {
      '@id': '#param-padj-threshold',
      '@type': 'FormalParameter',
      name: 'padj_threshold',
      description: 'Maximum Benjamini-Hochberg adjusted p-value (FDR) cutoff.',
      additionalType: 'Number',
      defaultValue: padjThreshold,
    },
    {
      '@id': '#param-min-phred',
      '@type': 'FormalParameter',
      name: 'min_phred',
      description: 'Minimum per-base FASTQ Phred Q quality threshold (MINSEQE 1.0 read QC).',
      additionalType: 'Integer',
      defaultValue: minPhred,
    },
    {
      '@id': '#param-deg-results',
      '@type': 'FormalParameter',
      name: 'deg_results',
      description: 'Differential expression results table with provenance hashes and claim links.',
      additionalType: 'File',
      encodingFormat: 'text/csv',
    },
  ];

  const primaryMatrix =
    [...project.datasets]
      .reverse()
      .find(
        (d) =>
          (d.format === 'csv' || d.format === 'tsv') &&
          parseCountMatrixCsv(d.rawContent).length > 0
      ) ??
    [...project.datasets].reverse().find((d) => d.format === 'csv' || d.format === 'tsv');
  const nCtrl = project.degResults[0]?.controlCounts.length ?? 0;
  const nTrt = project.degResults[0]?.treatedCounts.length ?? 0;

  const minseqeEntity: Record<string, unknown> = {
    '@id': '#minseqe-1.0-checklist',
    '@type': ['CreativeWork', 'prov:Entity'],
    name: `${MINSEQE_VERSION} Sequencing Experiment Checklist`,
    description: 'Minimum Information about a high-throughput Nucleotide SEQuencing Experiment.',
    'bioos:minseqeVersion': MINSEQE_VERSION,
    'bioos:biologicalContext': {
      organism: project.organism,
      assay: project.assay,
      shortCode: project.shortCode,
      researchQuestion: project.researchQuestion,
      statMethod: project.statMethod ?? 'welch_log2cpm',
      replicatesControl: nCtrl,
      replicatesTreated: nTrt,
      excludedReplicates: project.excludedReplicates ?? [],
      isDemoFixture: Boolean(project.isDemoFixture),
    },
    'bioos:readQualityMetadata': {
      minPhredThreshold: minPhred,
      meanPhred: qc?.meanPhredQuality ?? null,
      gcContentPercent: qc?.gcPercent ?? null,
      totalReads: qc?.totalReads ?? align?.totalReads ?? null,
      mappingRatePercent: align?.mappingRatePercent ?? null,
      runId: latestRun?.id ?? null,
    },
    'bioos:processedMatrix': primaryMatrix
      ? {
          datasetId: primaryMatrix.id,
          fileName: primaryMatrix.name,
          sha256: normalizeSha256OrFallback(primaryMatrix.checksumSha256) ?? (await computeSha256Hex(primaryMatrix.rawContent)),
        }
      : null,
    'bioos:formatSpecs': FORMAT_SPEC_VERSIONS,
    'bioos:protocolAndToolVersions': (pipe?.steps ?? []).map((s) => ({
      stepId: s.id,
      name: s.name,
      tool: s.tool,
      version: s.version,
      dockerImage: s.dockerImage ?? null,
      parameters: s.parameters,
    })),
  };

  const hasPart: Array<{ '@id': string }> = [
    { '@id': 'pipeline/workflow.yaml' },
    { '@id': 'pipeline/nextflow.config' },
    { '@id': 'pipeline/samplesheet.csv' },
    { '@id': 'manifest/sha256_manifest.txt' },
    { '@id': 'notebook/analysis.py' },
    { '@id': 'audit/claims_and_negative_results.json' },
    { '@id': 'audit/drift_report.json' },
    { '@id': 'living_manuscript.html' },
    { '@id': 'container/Dockerfile' },
    { '@id': 'container/Singularity.def' },
    { '@id': 'container/environment.yml' },
    { '@id': 'container/docker-compose.yml' },
    { '@id': 'container/reproduce.sh' },
    ...datasetParts,
  ];

  const graph: Array<Record<string, unknown>> = [
    {
      '@id': 'ro-crate-metadata.json',
      '@type': 'CreativeWork',
      conformsTo: [
        { '@id': RO_CRATE_SPEC_URI },
        { '@id': WORKFLOW_RO_CRATE_SPEC_URI },
      ],
      about: { '@id': rootDatasetId },
      version: RO_CRATE_VERSION,
    },
    {
      '@id': rootDatasetId,
      '@type': 'Dataset',
      name: `${project.title} (${project.shortCode})`,
      description: project.researchQuestion,
      datePublished: now,
      license: 'https://spdx.org/licenses/Apache-2.0.html',
      keywords: [...project.tags, project.organism, project.assay, MINSEQE_VERSION],
      mainEntity: { '@id': 'pipeline/workflow.yaml' },
      mentions: [{ '@id': '#minseqe-1.0-checklist' }, ...notebookRefs, ...negativeRefs],
      'bioos:roCrateVersion': RO_CRATE_VERSION,
      'bioos:schemaOrgVersion': '30.0',
      'bioos:ruoDisclaimer': RUO_DISCLAIMER,
      'bioos:isDemoFixture': Boolean(project.isDemoFixture),
      hasPart,
    },
    {
      '@id': 'pipeline/workflow.yaml',
      '@type': ['File', 'SoftwareSourceCode', 'ComputationalWorkflow', 'prov:Entity'],
      name: pipe?.name ?? 'workflow.yaml',
      encodingFormat: 'application/x-yaml',
      programmingLanguage: { '@id': 'https://www.commonwl.org/' },
      sha256: wfYamlHash,
      'bioos:sha256': wfYamlHash,
      input: workflowInputs,
      output: workflowOutputs,
      hasPart: [...workflowInputs, ...workflowOutputs],
    },
    ...parameterEntities,
    {
      '@id': 'pipeline/nextflow.config',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Parameterized nf-core/rnaseq configuration (Docker, SLURM, Cloud Batch)',
      encodingFormat: 'text/plain',
      sha256: nfConfigHash,
      'bioos:sha256': nfConfigHash,
    },
    {
      '@id': 'pipeline/samplesheet.csv',
      '@type': ['File', 'prov:Entity'],
      name: 'nf-core/rnaseq samplesheet',
      encodingFormat: 'text/csv',
      sha256: samplesheetHash,
      'bioos:sha256': samplesheetHash,
    },
    {
      '@id': 'manifest/sha256_manifest.txt',
      '@type': ['File', 'prov:Entity'],
      name: 'SHA-256 checksum manifest',
      encodingFormat: 'text/plain',
      sha256: manifestHash,
      'bioos:sha256': manifestHash,
    },
    {
      '@id': 'notebook/analysis.py',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Pyodide CPython analysis notebook export',
      programmingLanguage: 'Python 3.12 (Pyodide WASM)',
      sha256: notebookFileHash,
      'bioos:sha256': notebookFileHash,
    },
    {
      '@id': 'audit/claims_and_negative_results.json',
      '@type': ['File', 'prov:Entity'],
      name: 'Epistemic claims and Negative-Result Ledger (NR-*)',
      encodingFormat: 'application/json',
      sha256: auditHash,
      'bioos:sha256': auditHash,
    },
    {
      '@id': 'audit/drift_report.json',
      '@type': ['File', 'prov:Entity'],
      name: 'Automated source/tool/parameter drift detection audit',
      encodingFormat: 'application/json',
      sha256: driftHash,
      'bioos:sha256': driftHash,
    },
    {
      '@id': 'living_manuscript.html',
      '@type': ['File', 'CreativeWork', 'prov:Entity'],
      name: 'Standalone interactive Living Manuscript with embedded evidence graph',
      encodingFormat: 'text/html',
      sha256: manuscriptHash,
      'bioos:sha256': manuscriptHash,
    },
    {
      '@id': 'container/Dockerfile',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Reproducible OCI container definition (Docker)',
      encodingFormat: 'text/plain',
      sha256: dockerfileHash,
      'bioos:sha256': dockerfileHash,
    },
    {
      '@id': 'container/Singularity.def',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Reproducible HPC container definition (Singularity/Apptainer)',
      encodingFormat: 'text/plain',
      sha256: singularityHash,
      'bioos:sha256': singularityHash,
    },
    {
      '@id': 'container/environment.yml',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Pinned Conda/Micromamba environment specification',
      encodingFormat: 'application/x-yaml',
      sha256: envYmlHash,
      'bioos:sha256': envYmlHash,
    },
    {
      '@id': 'container/docker-compose.yml',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Docker Compose configuration for reproducible replay',
      encodingFormat: 'application/x-yaml',
      sha256: composeHash,
      'bioos:sha256': composeHash,
    },
    {
      '@id': 'container/reproduce.sh',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Containerized end-to-end replay entrypoint script',
      encodingFormat: 'text/x-shellscript',
      sha256: reproduceHash,
      'bioos:sha256': reproduceHash,
    },
    minseqeEntity,
    ...datasetEntities,
    ...notebookEntities,
    ...negativeEntities,
  ];

  for (const node of project.nodes) {
    const entityId = `#${node.id}`;
    const provType =
      node.type === 'task'
        ? ['prov:Activity', 'CreateAction']
        : ['prov:Entity', 'CreativeWork'];
    const incomingUsed = project.edges
      .filter((e) => e.targetId === node.id && (e.relation === 'USED' || e.relation === 'DERIVED_FROM'))
      .map((e) => ({ '@id': `#${e.sourceId}` }));
    const incomingGen = project.edges
      .filter((e) => e.targetId === node.id && e.relation === 'GENERATED')
      .map((e) => ({ '@id': `#${e.sourceId}` }));

    const nodeSha = await recordHash(
      entityId,
      canonicalJson({
        id: node.id,
        type: node.type,
        label: node.label,
        description: node.description,
        parameters: node.provenance.parameters ?? {},
        tool: node.provenance.toolName ?? null,
        version: node.provenance.toolVersion ?? null,
        assertion: node.assertion ?? null,
        epistemic: node.epistemic ?? null,
      }),
      node.provenance.checksumSha256
    );

    const paramMapSha =
      node.type === 'task'
        ? await computeSha256Hex(canonicalJson(node.provenance.parameters ?? {}))
        : undefined;

    graph.push({
      '@id': entityId,
      '@type': provType,
      name: node.label,
      description: node.description,
      dateCreated: node.createdAt,
      creator: node.createdBy,
      sha256: nodeSha,
      'prov:generatedAtTime': node.provenance.recordedAt,
      'prov:used': incomingUsed.length > 0 ? incomingUsed : undefined,
      'prov:wasGeneratedBy': incomingGen.length > 0 ? incomingGen : undefined,
      'bioos:nodeType': node.type,
      'bioos:sha256': nodeSha,
      'bioos:parameterMapSha256': paramMapSha,
      'bioos:stdoutSha256': node.provenance.stdoutSha256,
      'bioos:toolName': node.provenance.toolName,
      'bioos:toolVersion': node.provenance.toolVersion,
      'bioos:containerDigest': node.provenance.containerDigest,
      'bioos:epistemicStatus': node.epistemic?.status ?? (node.type === 'claim' ? 'VALID' : undefined),
      'bioos:epistemicReason': node.epistemic?.reason,
      'bioos:assertion': node.assertion,
    });
  }

  return {
    metadata: {
      '@context': [
        RO_CRATE_CONTEXT_URI,
        {
          prov: 'http://www.w3.org/ns/prov#',
          bioos: 'https://bio-research-os.local/vocab/',
          ComputationalWorkflow: BIOSCHEMAS_TERMS.ComputationalWorkflow,
          FormalParameter: BIOSCHEMAS_TERMS.FormalParameter,
          input: BIOSCHEMAS_TERMS.input,
          output: BIOSCHEMAS_TERMS.output,
        },
      ],
      '@graph': graph,
    },
    expectedHashes,
  };
}

export async function buildRoCrateZip(project: ResearchProject): Promise<Blob> {
  const zip = new JSZip();
  const now = new Date().toISOString();

  const workflowYaml = project.pipelines[0]?.yaml ?? '# No pipeline YAML defined\n';
  const nextflowConfig = generateNextflowConfig(project, 'all');
  const samplesheet = generateNextflowSamplesheet(project);

  const notebookCode = [
    `# Bio-Research OS — Pyodide CPython Notebook Export`,
    `# Project: ${project.id} — ${project.title}`,
    `# RO-Crate: ${RO_CRATE_VERSION} | Checklist: ${MINSEQE_VERSION}`,
    `# RUO: ${RUO_DISCLAIMER}`,
    `# Stat method: ${project.statMethod ?? 'welch_log2cpm'}`,
    `# Excluded replicates: ${(project.excludedReplicates ?? []).join(', ') || 'none'}`,
    '',
    ...project.notebookCells.flatMap((c, idx) => [
      `# %% [Cell ${idx + 1}: ${c.title}] (seed=${c.randomSeed ?? 42}, codeHash=${c.codeHash ?? 'unrun'})`,
      c.code,
      '',
    ]),
  ].join('\n');

  const auditPayload = {
    roCrateVersion: RO_CRATE_VERSION,
    minseqeVersion: MINSEQE_VERSION,
    ruoDisclaimer: RUO_DISCLAIMER,
    license: 'https://spdx.org/licenses/Apache-2.0.html',
    projectId: project.id,
    shortCode: project.shortCode,
    isDemoFixture: Boolean(project.isDemoFixture),
    statMethod: project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: project.excludedReplicates ?? [],
    exportedAt: now,
    claims: project.nodes
      .filter((n) => n.type === 'claim')
      .map((n) => ({
        id: n.id,
        label: n.label,
        description: n.description,
        assertion: n.assertion ?? null,
        epistemic: n.epistemic ?? { status: 'VALID', reason: 'Not yet re-evaluated.' },
        provenance: n.provenance,
      })),
    discardedBranches: project.discardedBranches ?? [],
    negativeResultLedger: project.discardedBranches ?? [],
    edgeCount: project.edges.length,
    nodeCount: project.nodes.length,
  };
  const auditJson = JSON.stringify(auditPayload, null, 2);
  const driftJson = JSON.stringify(analyzeProjectDrift(project), null, 2);
  const manuscriptHtml = buildInteractiveHtmlExport(project);
  const containerFiles = generateContainerBundleFiles(project);

  const manifestLines = [
    `# Bio-Research OS SHA-256 Manifest — ${project.id} (${project.shortCode})`,
    `# RO-Crate Version: ${RO_CRATE_VERSION} | ${MINSEQE_VERSION}`,
    `# RUO: ${RUO_DISCLAIMER}`,
    `# Generated: ${now}`,
    `# Fixture Flag: ${project.isDemoFixture ? 'SYNTHETIC_DEMO_FIXTURE' : 'USER_DATA'}`,
    '',
    '## Datasets',
    ...project.datasets.map((d) => `${d.checksumSha256}  datasets/${d.name}  (${d.id})`),
    '',
    '## Graph Nodes & Tool Digests',
    ...project.nodes
      .filter((n) => n.provenance.checksumSha256)
      .map(
        (n) =>
          `${n.provenance.checksumSha256}  node:${n.id}  [${n.provenance.toolName ?? 'unknown'} ${n.provenance.toolVersion ?? ''}]`
      ),
    '',
    '## Notebook Cell Execution Digests',
    ...project.notebookCells.map(
      (c) => `${c.codeHash ?? 'unrun'}  notebook_cell:${c.id}  [${c.title}]`
    ),
    '',
    '## Negative-Result Ledger (NR-*)',
    ...(project.discardedBranches ?? []).map((e) => `${e.id}  [${e.kind}]  ${e.title}`),
  ];
  const manifestTxt = manifestLines.join('\n') + '\n';

  const { metadata, expectedHashes } = await buildRoCrateMetadata(project, {
    workflowYaml,
    nextflowConfig,
    samplesheet,
    notebookCode,
    auditJson,
    driftJson,
    manuscriptHtml,
    manifestTxt,
    containerFiles,
    now,
  });

  // Pre-export manifest validation before zipping
  const validation = validateRoCrateManifest(metadata, expectedHashes);
  if (!validation.valid) {
    throw new Error(`RO-Crate 1.3 pre-export manifest validation failed: ${validation.errors.join(' ')}`);
  }

  zip.file('ro-crate-metadata.json', JSON.stringify(metadata, null, 2));
  zip.file('pipeline/workflow.yaml', workflowYaml);
  zip.file('pipeline/nextflow.config', nextflowConfig);
  zip.file('pipeline/samplesheet.csv', samplesheet);
  zip.file('manifest/sha256_manifest.txt', manifestTxt);
  zip.file('notebook/analysis.py', notebookCode);
  zip.file('audit/claims_and_negative_results.json', auditJson);
  zip.file('audit/drift_report.json', driftJson);
  zip.file('living_manuscript.html', manuscriptHtml);
  zip.file('container/Dockerfile', containerFiles.dockerfile);
  zip.file('container/Singularity.def', containerFiles.singularityDef);
  zip.file('container/environment.yml', containerFiles.environmentYml);
  zip.file('container/docker-compose.yml', containerFiles.dockerCompose);
  zip.file('container/reproduce.sh', containerFiles.reproduceSh);

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
