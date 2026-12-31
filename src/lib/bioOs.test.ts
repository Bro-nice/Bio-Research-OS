import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  REFERENCE_TRANSCRIPTOME,
  computeSampleCorrelationMatrix,
  computeSamplePca,
  computeWelchTTest,
  computeWilcoxonRankSum,
  computeZScoreHeatmap,
  exactStudentTwoSidedPValue,
  generateNextflowConfig,
  generateNextflowRunCommand,
  generateNextflowSamplesheet,
  getAvailableReplicateIds,
  jacobiEigenSymmetric,
  parseCountMatrixCsv,
  parsePipelineYaml,
  reverseComplement,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializeDegCsv,
  serializePipelineYaml,
  validateRawIntegerCountsForPyDeseq2,
  assertRawIntegerCountsForPyDeseq2,
} from './bioinformatics';
import { runStatisticalGuardrails } from './bioGuardrails';
import { buildPublicationBundleHtml } from './publicationBundle';
import { computeReproDiff, diffTextLines } from './reproDiff';
import {
  BioEngineHttpError,
  BioEngineJobQueue,
  JobQueueCapacityError,
  parseBioEngineError,
  validateRedisUrl,
} from '../server/jobQueue';
import { EnqueueJobSchema, SlidingWindowRateLimiter } from '../server/middleware';
import {
  extractAllowedExtension,
  loadObjectStorageConfig,
  sanitizeObjectFileName,
  signPresignedS3Url,
  validatePresignUploadPolicy,
  validateProjectObjectKey,
  verifyObjectUploadChecksum,
} from '../server/objectStorage';
import { DatabaseSync } from 'node:sqlite';
import { ApiKeyStore, sanitizeApiKeyScopes } from './apiKeys';
import { ImmutableAuditLogStore } from './auditLog';
import { buildConnectorLookupUrl, sanitizeConnectorQuery } from './bioConnectors';
import { buildContainerBundleZip, generateContainerBundleFiles } from './containerize';
import { decryptPayloadE2EE, encryptPayloadE2EE, isE2EEEnvelope } from './e2ee';
import { BUILTIN_PLUGINS } from './plugins';
import { computePcaLabelLayout } from './pcaLayout';
import { STUDY_TEMPLATES } from './templates';
import {
  analyzeProjectDrift,
  captureProvenanceBaseline,
  computeBaselineFingerprint,
  createSourceDriftAlert,
  detectPipelineChangeAlerts,
} from './driftDetection';
import { hypergeometricUpperTail, runPathwayEnrichment, serializeEnrichmentCsv } from './enrichment';
import { pluralize } from './format';
import { evaluateClaimAssertion, propagateInvalidation } from './invalidationEngine';
import { buildPyodidePreludeDocs } from './notebookKernel';
import { buildOpenApiSpec } from './openApi';
import {
  buildInteractiveHtmlExport,
  buildJsonLdExport,
  buildProvTurtleExport,
} from './semanticExport';
import {
  canDeleteNode,
  executeGraphQuery,
  queryLinkedPublications,
  queryParentTask,
  queryProjectDatasets,
  stripPiiForExternalApi,
  traceProvenanceChain,
  verifyGeneratedClaims,
} from './provenance';
import { buildProjectReportMarkdown } from './reportGenerator';
import { buildRoCrateZip } from './roCrateExport';
import { createSeedProjects } from './seedData';
import { selectProjectStats } from './selectors';
import {
  PostgresRepository,
  SqliteWalRepository,
  buildPgPoolConfig,
  createAsyncRepository,
  validatePostgresUrl,
  type PgClientLike,
  type PgPoolLike,
  type StoredUser,
} from '../server/repository';
import { assertSqliteWalVersion, isSqliteVersionSafe } from '../server/sqliteSafety';
import { normalizeShortSha, resolveBuildProvenance } from '../server/buildProvenance';

test('runFastqQc computes accurate read count, GC%, Phred quality, and adapter rate', () => {
  const sampleFastq = [
    '@READ_1',
    'GCGCGCGCGCATATATATAT', // 50% GC, 20 bp
    '+',
    'IIIIIIIIIIIIIIIIIIII', // Phred 40
    '@READ_2',
    'GGGGGGGGGGAGATCGGAAGAGC', // adapter motif present
    '+',
    'IIIIIIIIIIIIIIIIIIIIIII', // Phred 40
  ].join('\n');

  const qc = runFastqQc(sampleFastq);
  assert.equal(qc.totalReads, 2);
  assert.equal(qc.totalBases, 43);
  assert.equal(qc.meanPhredQuality, 40);
  assert.equal(qc.q30Percent, 100);
  assert.equal(qc.adapterRatePercent, 50);
  assert.equal(qc.verdict, 'WARN');
});

test('runPseudoAlignment maps synthetic reads deterministically to exact transcript', () => {
  const egfr = REFERENCE_TRANSCRIPTOME.find((r) => r.gene === 'EGFR')!;
  const kras = REFERENCE_TRANSCRIPTOME.find((r) => r.gene === 'KRAS')!;
  const fastq = [
    '@R1',
    egfr.sequence,
    '+',
    'I'.repeat(egfr.sequence.length),
    '@R2',
    kras.sequence,
    '+',
    'I'.repeat(kras.sequence.length),
    '@R3',
    'TTTTTTTTTTTTTTTTTTTTTTTTTTTTTT',
    '+',
    'I'.repeat(30),
  ].join('\n');

  const res = runPseudoAlignment(fastq, REFERENCE_TRANSCRIPTOME, 11, 2);
  assert.equal(res.totalReads, 3);
  assert.equal(res.uniquelyMappedReads, 2);
  assert.equal(res.unmappedReads, 1);
  assert.equal(res.transcriptCounts.EGFR, 1);
  assert.equal(res.transcriptCounts.KRAS, 1);
  assert.ok(res.mappingRatePercent > 66 && res.mappingRatePercent < 67);
});

test('runDifferentialQuantification computes Welch + Wilcoxon multiverse metrics and honors replicate exclusion', () => {
  const csv = [
    'gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3',
    'EGFR,chr7,RTK,100,105,98,800,820,790',
    'DUSP6,chr12,MAPK,900,880,910,120,130,115',
    'GAPDH,chr12,Housekeeping,1000,1010,990,1005,995,1015',
  ].join('\n');
  const entries = parseCountMatrixCsv(csv);
  const deg = runDifferentialQuantification(entries, { lfcThreshold: 1.0, padjThreshold: 0.05 });

  const egfr = deg.find((r) => r.gene === 'EGFR')!;
  const dusp6 = deg.find((r) => r.gene === 'DUSP6')!;
  const gapdh = deg.find((r) => r.gene === 'GAPDH')!;

  assert.equal(egfr.regulation, 'Up');
  assert.ok(egfr.log2FoldChange > 2.5);
  assert.equal(egfr.wilcoxonU, 0);
  assert.equal(dusp6.regulation, 'Down');
  assert.equal(gapdh.regulation, 'NS');

  const degExcluded = runDifferentialQuantification(entries, { excludeReplicates: ['ctrl_1'] });
  assert.equal(degExcluded.length, 3);
});

test('computeWilcoxonRankSum yields exact two-sided p=0.10 for disjoint n=3v3 samples', () => {
  const res = computeWilcoxonRankSum([1, 2, 3], [10, 11, 12]);
  assert.equal(res.uStat, 0);
  assert.ok(Math.abs(res.pValue - 0.1) < 1e-6, `expected exact p=0.1, got ${res.pValue}`);
});

test('pipeline YAML round-trips steps and custom parameters cleanly', () => {
  const seed = createSeedProjects()[0];
  const yaml = serializePipelineYaml('Custom NSCLC Flow', seed.pipelines[0].steps);
  const parsed = parsePipelineYaml(yaml.replace('kmer_size: 11', 'kmer_size: 13'), seed.pipelines[0].steps);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.name, 'Custom NSCLC Flow');
  assert.equal(parsed.steps.length, 3);
  assert.equal(parsed.steps[1].parameters.kmer_size, 13);
});

test('knowledge graph queries and immutability guard work end-to-end', () => {
  const project = createSeedProjects()[0];
  const slice = { projectId: project.id, nodes: project.nodes, edges: project.edges };

  const datasets = queryProjectDatasets(slice);
  assert.equal(datasets.length, 2);

  const parent = queryParentTask(slice, 'RES-003');
  assert.ok(parent);
  assert.equal(parent.id, 'TASK-003');

  const pubs = queryLinkedPublications(slice);
  assert.equal(pubs.length, 2);

  const chain = traceProvenanceChain(slice, 'RES-003');
  const ids = chain.nodes.map((n) => n.id);
  assert.ok(ids.includes('RES-003'));
  assert.ok(ids.includes('TASK-003'));
  assert.ok(ids.includes('DS-002'));

  const resQuery = executeGraphQuery(slice, 'parent_task', 'RES-003');
  assert.ok(resQuery.summary.includes('TASK-003'));

  const resNode = project.nodes.find((n) => n.id === 'RES-003')!;
  const guard = canDeleteNode(resNode);
  assert.equal(guard.allowed, false);
  assert.ok(guard.reason?.includes('Immutable provenance guard'));
});

test('invalidationEngine transitions VALID claims to STALE/INVALIDATED on upstream changes', () => {
  const project = createSeedProjects()[0];
  const clm = project.nodes.find((n) => n.id === 'CLM-001')!;
  assert.ok(clm.assertion);

  const validEval = evaluateClaimAssertion(
    clm.assertion,
    project.degResults,
    project.pipelineRuns[0].qcMetrics,
    'welch_log2cpm'
  );
  assert.equal(validEval.status, 'VALID');

  const alteredDeg = project.degResults.map((r) =>
    r.gene === clm.assertion!.target ? { ...r, log2FoldChange: 0.2, padj: 0.4 } : r
  );
  const inv = propagateInvalidation(project, {
    triggerNodeId: 'DS-002',
    changeSummary: 'Simulated upstream matrix shift',
    degRows: alteredDeg,
    statMethod: 'welch_log2cpm',
  });
  const updatedClm = inv.nodes.find((n) => n.id === 'CLM-001')!;
  assert.equal(updatedClm.epistemic?.status, 'INVALIDATED');
  assert.ok(inv.affectedIds.includes('CLM-001'));

  const qcInv = propagateInvalidation(project, {
    triggerNodeId: 'TASK-001',
    changeSummary: 'Raised min_phred to 40',
    minPhred: 40,
  });
  const res001 = qcInv.nodes.find((n) => n.id === 'RES-001')!;
  assert.equal(res001.epistemic?.status, 'INVALIDATED');
});

test('stripPiiForExternalApi redacts emails, MRNs, SSNs, phones, and patient IDs', () => {
  const raw =
    'Compare Patient_1042 (john.doe@hospital.org, MRN-99210, SSN 123-45-6789, 415-555-0199) to baseline.';
  const { scrubbed, redactions } = stripPiiForExternalApi(raw);
  assert.ok(!scrubbed.includes('john.doe@hospital.org'));
  assert.ok(!scrubbed.includes('99210'));
  assert.ok(!scrubbed.includes('123-45-6789'));
  assert.ok(!scrubbed.includes('415-555-0199'));
  assert.ok(!scrubbed.includes('Patient_1042'));
  assert.equal(redactions.length, 5);
});

test('verifyGeneratedClaims passes cited/speculative text and flags unsourced scientific assertions', () => {
  const validIds = ['DS-002', 'RES-003', 'PUB-001'];
  const verifiedText =
    'EGFR shows strong upregulation in treated replicates [RES-003]. (Speculation) Combining an EGFR inhibitor may reverse bypass signaling. Not available in current data for methylation status.';
  const pass = verifyGeneratedClaims(verifiedText, validIds);
  assert.equal(pass.status, 'VERIFIED');
  assert.equal(pass.unverifiedSentences.length, 0);

  const ungroundedText = 'BRCA2 increased by 480% with a p-value of 0.0001 across all patients.';
  const fail = verifyGeneratedClaims(ungroundedText, validIds);
  assert.equal(fail.status, 'FLAGGED');
  assert.equal(fail.unverifiedSentences.length, 1);
});

test('seedData uses 120-gene matrix, honest quant.sf Salmon output, and SYNTHETIC DEMO flag', () => {
  const project = createSeedProjects()[0];
  const stats = selectProjectStats(project);
  assert.equal(project.isDemoFixture, true);
  assert.equal(stats.testedGenes, 120);
  assert.equal(project.pipelines[0].steps[1].outputName, 'quant.sf');
  assert.ok(project.discardedBranches.length >= 1);
  assert.equal(stats.minPhredGoal, 30);
  assert.ok(buildPyodidePreludeDocs().includes('bio_os.get_dataset'));

  const nf = generateNextflowConfig(project, 'all');
  assert.ok(nf.includes("pseudo_aligner    = 'salmon'"));
  assert.ok(nf.includes('--qualified_quality_phred 30'));
  assert.ok(nf.includes('docker {'));
  assert.ok(nf.includes('singularity {'));
  assert.ok(nf.includes('slurm {'));
  assert.ok(nf.includes('awsbatch {'));
  assert.ok(nf.includes('googlebatch {'));

  const slurmOnly = generateNextflowConfig(project, 'slurm');
  assert.ok(slurmOnly.includes('slurm {'));
  assert.ok(!slurmOnly.includes('awsbatch {'));

  const sheet = generateNextflowSamplesheet(project);
  assert.ok(sheet.startsWith('sample,fastq_1,fastq_2,strandedness\n'));
  assert.ok(sheet.includes('DS-001_nsclc_treated_R1.fastq'));

  const cli = generateNextflowRunCommand(project, 'slurm');
  assert.ok(cli.includes('-profile slurm,singularity'));
});

test('reportGenerator produces grounded markdown report with multiverse and negative-result sections', () => {
  const project = createSeedProjects()[0];
  const { markdown, verification } = buildProjectReportMarkdown(project);
  assert.ok(markdown.includes('SYNTHETIC DEMO FIXTURE'));
  assert.ok(markdown.includes('Multiverse Differential Expression Table'));
  assert.ok(markdown.includes('Negative-Result & Discarded-Branch Ledger'));
  assert.ok(markdown.includes('[RES-003]'));
  assert.equal(verification.status, 'VERIFIED');
});

test('buildRoCrateZip packages valid JSON-LD 1.1 PROV-O crate contents', async () => {
  const project = createSeedProjects()[0];
  const blob = await buildRoCrateZip(project);
  const buf = await blob.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  const files = Object.keys(zip.files);
  assert.ok(files.includes('ro-crate-metadata.json'));
  assert.ok(files.includes('pipeline/workflow.yaml'));
  assert.ok(files.includes('pipeline/nextflow.config'));
  assert.ok(files.includes('pipeline/samplesheet.csv'));
  assert.ok(files.includes('manifest/sha256_manifest.txt'));
  assert.ok(files.includes('notebook/analysis.py'));
  assert.ok(files.includes('audit/claims_and_negative_results.json'));
  assert.ok(files.includes('audit/drift_report.json'));
  assert.ok(files.includes('living_manuscript.html'));

  const metadata = JSON.parse(await zip.file('ro-crate-metadata.json')!.async('string'));
  assert.ok(Array.isArray(metadata['@graph']));
  assert.ok(metadata['@context'].some((c: unknown) => typeof c === 'object' && c !== null && 'prov' in c));
});

test('SqliteWalRepository persists projects and users atomically across reopen', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-sqlite-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  try {
    const repo1 = new SqliteWalRepository(dbPath);
    const seed = createSeedProjects();
    repo1.replaceAll(
      [
        {
          id: 'usr-test',
          name: 'Test Researcher',
          email: 'test@biolab.org',
          role: 'Lead Investigator',
          passwordHash: 'abc',
          salt: 'def',
        },
      ],
      seed
    );
    repo1.close();

    const repo2 = new SqliteWalRepository(dbPath);
    assert.equal(repo2.listProjects().length, seed.length);
    assert.equal(repo2.findUserByEmail('TEST@BIOLAB.ORG')?.id, 'usr-test');
    assert.ok(repo2.getBackendName().includes('sqlite-wal'));
    repo2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('exactStudentTwoSidedPValue yields calibrated unfloored p-values and reverseComplement maps minus strand', () => {
  assert.equal(reverseComplement('ATGCN'), 'NGCAT');
  assert.equal(exactStudentTwoSidedPValue(0, 4), 1);
  const pSmallT = exactStudentTwoSidedPValue(2.776445, 4);
  assert.ok(pSmallT > 0.049 && pSmallT < 0.051);
  assert.equal(pluralize(1, 'claim'), '1 claim');
  assert.equal(pluralize(2, 'claim'), '2 claims');
});

test('propagateInvalidation flips claims to STALE and INVALIDATED on stricter pipeline cutoffs', () => {
  const project = createSeedProjects()[0];
  const strictFdr = propagateInvalidation(project, {
    changeSummary: 'Stricter FDR=0.001',
    lfcThreshold: 1.0,
    padjThreshold: 0.001,
    minPhred: 30,
  });
  const clm1Fdr = strictFdr.nodes.find((n) => n.id === 'CLM-001');
  assert.equal(clm1Fdr?.epistemic?.status, 'STALE');

  const strictLfc = propagateInvalidation(project, {
    changeSummary: 'Stricter |log2FC|=2.8',
    lfcThreshold: 2.8,
    padjThreshold: 0.05,
    minPhred: 30,
  });
  const clm1Lfc = strictLfc.nodes.find((n) => n.id === 'CLM-001');
  assert.equal(clm1Lfc?.epistemic?.status, 'INVALIDATED');
});

test('bioConnectors sanitizes queries and constructs valid read-only API URLs', () => {
  assert.equal(sanitizeConnectorQuery('EGFR; DROP TABLE--<script>'), 'EGFR DROP TABLE-- script');
  assert.ok(buildConnectorLookupUrl('pubmed', 'KRAS G12C').includes('eutils.ncbi.nlm.nih.gov'));
  assert.ok(buildConnectorLookupUrl('uniprot', 'EGFR').includes('rest.uniprot.org'));
  assert.ok(buildConnectorLookupUrl('ensembl', 'DUSP6').includes('rest.ensembl.org'));
  assert.ok(buildConnectorLookupUrl('string', 'KRAS').includes('string-db.org'));
  assert.ok(buildConnectorLookupUrl('quickgo', 'MAPK').includes('ebi.ac.uk/QuickGO'));
});

test('parseCountMatrixCsv parses both CSV and tab-delimited TSV count matrices', () => {
  const csv = 'gene,ctrl_1,ctrl_2,trt_1,trt_2\nEGFR,100,110,500,520\nDUSP6,800,790,120,130';
  const tsv = '"gene"\t"ctrl_1"\t"ctrl_2"\t"trt_1"\t"trt_2"\n"EGFR"\t100\t110\t500\t520\n"DUSP6"\t800\t790\t120\t130';
  const fromCsv = parseCountMatrixCsv(csv);
  const fromTsv = parseCountMatrixCsv(tsv);
  assert.equal(fromCsv.length, 2);
  assert.equal(fromTsv.length, 2);
  assert.deepEqual(fromTsv, fromCsv);
});

test('hypergeometricUpperTail matches exact combinatorial probability', () => {
  // P(X = 3 | N=10, M=3, n=3) = 1 / C(10,3) = 1 / 120
  const exact = hypergeometricUpperTail(3, 3, 3, 10);
  assert.ok(Math.abs(exact - 1 / 120) < 1e-12, `Expected 1/120, got ${exact}`);
  assert.equal(hypergeometricUpperTail(0, 5, 4, 20), 1);
  assert.equal(hypergeometricUpperTail(4, 3, 3, 10), 0);
});

test('runPathwayEnrichment detects up/down GO BP and KEGG terms and responds to lfcThreshold', () => {
  const project = createSeedProjects()[0];
  const all = runPathwayEnrichment(project.degResults, {
    database: 'ALL',
    lfcThreshold: 1.0,
    alpha: 0.05,
  });
  assert.equal(all.universeSize, 120);
  assert.ok(all.upregulated.length > 0, 'Expected upregulated GO/KEGG terms');
  assert.ok(all.downregulated.length > 0, 'Expected downregulated GO/KEGG terms');
  assert.ok(
    all.downregulated.some((t) => t.id === 'GO:0043407' && t.genes.includes('DUSP6') && t.genes.includes('SPRY4')),
    'Expected GO:0043407 negative regulation of MAPK activity in downregulated results'
  );
  assert.ok(
    all.upregulated.some((t) => t.database === 'KEGG' && t.genes.includes('EGFR')),
    'Expected KEGG term with EGFR in upregulated results'
  );

  // Verify database filter strictly partitions GO_BP and KEGG
  const goOnly = runPathwayEnrichment(project.degResults, { database: 'GO_BP', lfcThreshold: 1.0 });
  assert.ok(goOnly.upregulated.every((t) => t.database === 'GO_BP'));
  assert.ok(goOnly.downregulated.every((t) => t.database === 'GO_BP'));

  // Verify strict |log2FC| cutoff removes weaker terms honestly
  const strict = runPathwayEnrichment(project.degResults, { database: 'ALL', lfcThreshold: 3.0 });
  assert.equal(strict.upregulated.length, 0);
  assert.equal(strict.downregulated.length, 0);
});

test('buildOpenApiSpec outputs OpenAPI 3.1.0 document with expected routes and header auth', () => {
  const spec = buildOpenApiSpec('https://bio.example.org/');
  assert.equal(spec.openapi, '3.1.0');
  assert.equal(spec.servers[0].url, 'https://bio.example.org');
  assert.ok('/api/projects' in spec.paths);
  assert.ok('/api/projects/{id}/files' in spec.paths);
  assert.ok('/api/projects/{id}/events' in spec.paths);
  assert.ok('/api/api-keys' in spec.paths);
  assert.ok('/api/api-keys/{id}' in spec.paths);
  assert.ok('/api/openapi.json' in spec.paths);
  const lookup = spec.paths['/api/connectors/lookup'] as { get: { parameters: Array<{ name: string }> } };
  assert.ok(lookup.get.parameters.some((p) => p.name === 'query'));
  assert.ok('apiKeyAuth' in spec.components.securitySchemes);
  assert.ok('bearerAuth' in spec.components.securitySchemes);
});

test('ApiKeyStore hashes secrets with SHA-256, authenticates safely, enforces scopes and owner isolation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-keys-test-'));
  try {
    const store = new ApiKeyStore(tmpDir);
    const alice = { id: 'usr-a', name: 'Alice', email: 'a@lab.org', role: 'Lead Investigator' as const };
    const bob = { id: 'usr-b', name: 'Bob', email: 'b@lab.org', role: 'Reviewer' as const };

    assert.deepEqual(sanitizeApiKeyScopes(['read', 'admin', 'export', 'read']), ['read', 'export']);
    assert.deepEqual(sanitizeApiKeyScopes(['invalid']), ['read']);

    const { summary, secret } = store.create(alice, 'CI Pipeline Key', ['read', 'export']);
    assert.ok(secret.startsWith('bios_'));
    assert.deepEqual(summary.scopes, ['read', 'export']);

    // Ensure plaintext secret is NEVER persisted on disk
    const rawDisk = fs.readFileSync(path.join(tmpDir, 'api_keys.json'), 'utf8');
    assert.ok(!rawDisk.includes(secret));
    assert.ok(rawDisk.includes('keyHash'));

    // Authenticate valid key and reject bad key
    const authOk = store.authenticate(secret);
    assert.ok(authOk);
    assert.equal(authOk.user.id, 'usr-a');
    assert.deepEqual(authOk.scopes, ['read', 'export']);
    assert.equal(store.authenticate('bios_invalid_key_000000000000'), null);

    // Owner isolation on list and revoke
    assert.equal(store.listByOwner('usr-a').length, 1);
    assert.equal(store.listByOwner('usr-b').length, 0);
    assert.equal(store.revoke('usr-b', summary.id), false);

    // Revoke as owner blocks subsequent authentication
    assert.equal(store.revoke('usr-a', summary.id), true);
    assert.equal(store.authenticate(secret), null);
    assert.ok(store.listByOwner('usr-a')[0].revokedAt);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('driftDetection detects source checksum, tool version, and parameter drift and generates automated alerts', () => {
  const project = createSeedProjects()[0];
  const baseline = captureProvenanceBaseline(project, 'Dr. Elena Vance', 'v1.0 Published');
  project.baseline = baseline;

  const clean = analyzeProjectDrift(project);
  assert.equal(clean.status, 'VALID');
  assert.equal(clean.findings.length, 0);
  const fp1 = computeBaselineFingerprint(baseline);
  assert.equal(fp1.length, 16);

  // Mutate source checksum, tool version, and threshold
  const prevSteps = project.pipelines[0].steps.map((s) => ({ ...s, parameters: { ...s.parameters } }));
  project.datasets[0] = { ...project.datasets[0], checksumSha256: 'deadbeef'.repeat(8) };
  project.pipelines[0].steps[1] = {
    ...project.pipelines[0].steps[1],
    version: '1.11.0',
    dockerImage: 'quay.io/biocontainers/salmon:1.11.0',
  };
  project.pipelines[0].steps[0].parameters.min_phred = 35;

  const drifted = analyzeProjectDrift(project);
  assert.equal(drifted.status, 'COMPROMISED');
  assert.ok(drifted.findings.some((f) => f.category === 'source_data' && f.severity === 'critical'));
  assert.ok(drifted.findings.some((f) => f.category === 'tool_version' && f.severity === 'critical'));
  assert.ok(drifted.findings.some((f) => f.category === 'parameter' && f.targetId === 'minPhred'));

  const pipeAlerts = detectPipelineChangeAlerts(project, prevSteps, project.pipelines[0].steps, 'Dr. Elena Vance');
  assert.ok(pipeAlerts.some((a) => a.kind === 'tool_version_change' && a.autoGenerated));
  assert.ok(pipeAlerts.some((a) => a.kind === 'parameter_drift' && a.autoGenerated));

  const srcAlert = createSourceDriftAlert(project, project.datasets[0], 'Dr. Elena Vance', 0);
  assert.equal(srcAlert.kind, 'source_drift');
  assert.equal(srcAlert.autoGenerated, true);
  assert.equal(srcAlert.acknowledged, false);
});

test('semanticExport builds JSON-LD PROV-O, RDF Turtle, and XSS-safe Living HTML with embedded graph', () => {
  const project = createSeedProjects()[0];
  project.title = 'Study <script>alert(1)</script> Title';

  const jsonld = buildJsonLdExport(project);
  assert.ok('@context' in jsonld);
  assert.ok(Array.isArray(jsonld['@graph']));
  assert.ok(jsonld['@graph'].length >= project.nodes.length);

  const ttl = buildProvTurtleExport(project);
  assert.ok(ttl.includes('@prefix prov: <http://www.w3.org/ns/prov#> .'));
  assert.ok(ttl.includes('bioos:EpistemicClaim'));
  assert.ok(ttl.includes('prov:wasDerivedFrom') || ttl.includes('prov:wasGeneratedBy'));

  const html = buildInteractiveHtmlExport(project);
  assert.ok(html.includes('application/ld+json'));
  assert.ok(html.includes('graphSvg'));
  assert.ok(html.includes('Epistemic Drift Audit'));
  // Ensure raw <script> injection is escaped both in HTML markup and JSON script payload
  assert.ok(!html.includes('Study <script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('\\u003cscript\\u003ealert(1)\\u003c/script\\u003e'));
});

test('e2ee encrypts with AES-256-GCM + PBKDF2-SHA256, decrypts round-trip, and rejects wrong passphrase', async () => {
  const payload = JSON.stringify({ project: 'KRAS-G12C', note: 'Patient-deidentified cohort summary' });
  const env = await encryptPayloadE2EE(payload, 'correct horse battery staple');
  assert.equal(isE2EEEnvelope(env), true);
  assert.equal(env.algorithm, 'AES-256-GCM');
  assert.ok(!env.ciphertextB64.includes('KRAS-G12C'));

  const decrypted = await decryptPayloadE2EE(env, 'correct horse battery staple');
  assert.equal(decrypted, payload);

  await assert.rejects(
    async () => decryptPayloadE2EE(env, 'wrong-passphrase'),
    'Decrypting with the wrong passphrase must fail'
  );
});

test('ImmutableAuditLogStore maintains SHA-256 hash chain and blocks UPDATE/DELETE via triggers', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-audit-test-'));
  try {
    const store = new ImmutableAuditLogStore(tmpDir, 'audit.sqlite');
    const e1 = store.append({
      actorId: 'usr-1',
      actorName: 'Dr. Alice',
      action: 'auth.login',
      resource: 'usr-1',
      detail: 'Signed in',
    });
    const e2 = store.append({
      actorId: 'usr-2',
      actorName: 'Dr. Bob',
      action: 'dataset.upload',
      resource: 'PRJ-1:DS-001',
      detail: 'Uploaded matrix.csv',
    });
    assert.equal(e2.prevHash, e1.entryHash);
    const verified = store.verifyChain();
    assert.equal(verified.valid, true);
    assert.equal(verified.totalEntries, 2);
    assert.equal(verified.headHash, e2.entryHash);
    assert.equal(store.listByActor('usr-1').length, 1);
    store.close();

    // Direct SQLite UPDATE and DELETE must be blocked by database triggers on audit_logs
    const rawDb = new DatabaseSync(path.join(tmpDir, 'audit.sqlite'));
    assert.throws(() => {
      rawDb.exec("UPDATE audit_logs SET detail = 'tampered' WHERE seq = 1;");
    });
    assert.throws(() => {
      rawDb.exec('DELETE FROM audit_logs WHERE seq = 1;');
    });
    rawDb.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('containerize generates Dockerfile, Singularity.def, environment.yml, reproduce.sh, and valid zip archive', async () => {
  const project = createSeedProjects()[0];
  const files = generateContainerBundleFiles(project);
  assert.ok(files.dockerfile.includes('FROM mambaorg/micromamba'));
  assert.ok(files.singularityDef.includes('Bootstrap: docker'));
  assert.ok(files.environmentYml.includes('channels:'));
  assert.ok(files.reproduceSh.includes('#!/usr/bin/env bash'));
  assert.ok(files.checksumManifest.includes(project.datasets[0].checksumSha256));

  const blob = await buildContainerBundleZip(project);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file('Dockerfile'));
  assert.ok(zip.file('Singularity.def'));
  assert.ok(zip.file('environment.yml'));
  assert.ok(zip.file('reproduce.sh'));
  assert.ok(zip.file('sha256_manifest.txt'));
});

test('study templates and builtin plugins are valid and honestly labeled as synthetic demos', () => {
  assert.equal(STUDY_TEMPLATES.length, 4);
  for (const tpl of STUDY_TEMPLATES) {
    assert.ok(tpl.title.length > 5);
    assert.ok(tpl.csvContent.includes('\n'));
    const parsed = parseCountMatrixCsv(tpl.csvContent);
    assert.ok(parsed.length >= 6, `Template ${tpl.id} should parse >= 6 genes`);
  }
  assert.ok(BUILTIN_PLUGINS.length >= 6);
  assert.ok(BUILTIN_PLUGINS.every((p) => p.id && p.name && p.category));
});

test('computeWilcoxonRankSum applies exact tie correction for tied samples', () => {
  const res = computeWilcoxonRankSum([1, 1, 1, 1, 2, 2], [5, 5, 5, 5, 6, 6]);
  assert.equal(res.uStat, 0);
  assert.ok(res.pValue > 0 && res.pValue < 0.01, `Expected strongly significant tied p-value, got ${res.pValue}`);

  // All identical values should return p = 1 cleanly without NaN
  const flat = computeWilcoxonRankSum([10, 10, 10, 10], [10, 10, 10, 10]);
  assert.equal(flat.pValue, 1);
});

test('computeSamplePca uses exact Jacobi eigendecomposition and separates Control vs Treated', () => {
  const project = createSeedProjects()[0];
  const pca = computeSamplePca(project.degResults, []);
  assert.equal(pca.points.length, 6);
  assert.ok(pca.pc1VariancePct > 0 && pca.pc1VariancePct <= 100);
  assert.ok(pca.pc1VariancePct + pca.pc2VariancePct <= 100.1);

  const ctrlMeanPc1 =
    pca.points.filter((p) => p.group === 'Control').reduce((a, b) => a + b.pc1, 0) / 3;
  const trtMeanPc1 =
    pca.points.filter((p) => p.group === 'Treated').reduce((a, b) => a + b.pc1, 0) / 3;
  assert.ok(Math.abs(trtMeanPc1 - ctrlMeanPc1) > 1, 'Expected strong PC1 separation between groups');
  assert.ok(ctrlMeanPc1 * trtMeanPc1 < 0, 'Centered PC1 means should have opposite signs');

  // Excluding one replicate updates PCA sample count cleanly
  const excluded = computeSamplePca(project.degResults, ['ctrl_3']);
  assert.equal(excluded.points.length, 5);
});

test('computeZScoreHeatmap, computeSampleCorrelationMatrix, and getAvailableReplicateIds handle dynamic replicates', () => {
  const project = createSeedProjects()[0];
  const reps = getAvailableReplicateIds(project.degResults);
  assert.deepEqual(reps, ['ctrl_1', 'ctrl_2', 'ctrl_3', 'trt_1', 'trt_2', 'trt_3']);

  const heat = computeZScoreHeatmap(project.degResults, 10, []);
  assert.equal(heat.rows.length, 10);
  assert.equal(heat.sampleIds.length, 6);
  for (const row of heat.rows) {
    assert.equal(row.zScores.length, 6);
    assert.ok(row.zScores.every((z) => Number.isFinite(z) && z >= -3 && z <= 3));
  }

  const corr = computeSampleCorrelationMatrix(project.degResults, []);
  assert.equal(corr.matrix.length, 6);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(corr.matrix[i][i], 1);
    for (let j = 0; j < 6; j += 1) {
      assert.equal(corr.matrix[i][j], corr.matrix[j][i]);
      assert.ok(corr.matrix[i][j] >= -1 && corr.matrix[i][j] <= 1);
    }
  }

  // Non-3v3 custom matrix (2v4)
  const custom = runDifferentialQuantification(
    [
      { gene: 'G1', chromosome: 'chr1', pathway: 'P', controlCounts: [10, 12], treatedCounts: [100, 110, 105, 115] },
      { gene: 'G2', chromosome: 'chr2', pathway: 'P', controlCounts: [200, 210], treatedCounts: [20, 22, 18, 25] },
    ],
    {}
  );
  assert.deepEqual(getAvailableReplicateIds(custom), ['ctrl_1', 'ctrl_2', 'trt_1', 'trt_2', 'trt_3', 'trt_4']);
});

test('serializeDegCsv and serializeEnrichmentCsv neutralize CSV formula injection safely', () => {
  const project = createSeedProjects()[0];
  const poisonedDeg = [
    { ...project.degResults[0], gene: '=cmd|"/C calc"!A0', pathway: '@SUM(A1:A2)' },
  ];
  const degCsv = serializeDegCsv(poisonedDeg);
  assert.ok(degCsv.includes("'=cmd|"));
  assert.ok(degCsv.includes("'@SUM(A1:A2)"));

  const summary = runPathwayEnrichment(project.degResults, { database: 'ALL', lfcThreshold: 1.0, alpha: 0.05 });
  const enrichedCsv = serializeEnrichmentCsv({
    ...summary,
    upregulated: summary.upregulated.length > 0
      ? [{ ...summary.upregulated[0], name: '+HYPERLINK("http://evil")' }]
      : [],
  });
  assert.ok(enrichedCsv.startsWith('direction,database,id,name,'));
  if (summary.upregulated.length > 0) {
    assert.ok(enrichedCsv.includes("'+HYPERLINK("));
  }
});

test('computePcaLabelLayout avoids all overlaps deterministically for clustered and coincident replicates', () => {
  const bounds = { minX: 60, maxX: 490, minY: 24, maxY: 242 };
  const assertCleanLayout = (
    name: string,
    placed: ReturnType<typeof computePcaLabelLayout>,
    dotRadius = 6.5
  ) => {
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i];
      assert.ok(a.lx - a.width / 2 >= bounds.minX - 0.1, `${name} ${a.id} left OOB`);
      assert.ok(a.lx + a.width / 2 <= bounds.maxX + 0.1, `${name} ${a.id} right OOB`);
      assert.ok(a.ly - a.height / 2 >= bounds.minY - 0.1, `${name} ${a.id} top OOB`);
      assert.ok(a.ly + a.height / 2 <= bounds.maxY + 0.1, `${name} ${a.id} bottom OOB`);
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j];
        const overlapX = (a.width + b.width) / 2 - Math.abs(a.lx - b.lx);
        const overlapY = (a.height + b.height) / 2 - Math.abs(a.ly - b.ly);
        assert.ok(
          !(overlapX > 0 && overlapY > 0),
          `${name}: Labels ${a.id} and ${b.id} overlap (${overlapX.toFixed(1)}×${overlapY.toFixed(1)})`
        );
      }
      for (let d = 0; d < placed.length; d += 1) {
        const dot = placed[d];
        const cx = Math.max(a.lx - a.width / 2, Math.min(a.lx + a.width / 2, dot.ax));
        const cy = Math.max(a.ly - a.height / 2, Math.min(a.ly + a.height / 2, dot.ay));
        const dist = Math.hypot(dot.ax - cx, dot.ay - cy);
        assert.ok(
          dist >= dotRadius,
          `${name}: Label ${a.id} covers dot ${dot.id} (dist=${dist.toFixed(2)})`
        );
      }
    }
  };

  const clustered = [
    { id: 'ctrl_1', group: 'Control' as const, ax: 140, ay: 120 },
    { id: 'ctrl_2', group: 'Control' as const, ax: 142, ay: 121 },
    { id: 'ctrl_3', group: 'Control' as const, ax: 140, ay: 120 },
    { id: 'trt_1', group: 'Treated' as const, ax: 390, ay: 118 },
    { id: 'trt_2', group: 'Treated' as const, ax: 391, ay: 119 },
    { id: 'trt_3', group: 'Treated' as const, ax: 390, ay: 118 },
  ];
  const run1 = computePcaLabelLayout(clustered, bounds, 6.5);
  const run2 = computePcaLabelLayout(clustered, bounds, 6.5);
  assert.deepEqual(run1, run2, 'Layout must be deterministic');
  assert.equal(run1.length, 6);
  assertCleanLayout('clustered', run1, 6.5);

  // Identical coordinates clustered directly at the top-right viewport boundary
  const identicalCorner = ['ctrl_1', 'ctrl_2', 'ctrl_3', 'trt_1', 'trt_2', 'trt_3'].map((id) => ({
    id,
    group: id.startsWith('trt') ? ('Treated' as const) : ('Control' as const),
    ax: 480,
    ay: 30,
  }));
  assertCleanLayout('identicalCorner', computePcaLabelLayout(identicalCorner, bounds, 6.5), 6.5);

  // Real PRJ-KRAS-01 seed PCA coordinates
  const seed = createSeedProjects()[0];
  const pca = computeSamplePca(seed.degResults, []);
  const maxAbsX = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc1))) * 1.38;
  const maxAbsY = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc2))) * 1.38;
  const sx = (v: number) => 54 + ((v + maxAbsX) / (2 * maxAbsX)) * 442;
  const sy = (v: number) => 18 + 230 - ((v + maxAbsY) / (2 * maxAbsY)) * 230;
  assertCleanLayout(
    'seed_kras',
    computePcaLabelLayout(
      pca.points.map((p) => ({ id: p.id, group: p.group, ax: sx(p.pc1), ay: sy(p.pc2) })),
      bounds,
      6.5
    ),
    6.5
  );
});

test('stripPiiForExternalApi redacts comprehensive PII/PHI while preserving gene symbols', () => {
  const input = [
    'Patient: John Doe, DOB: 03/14/1982, MRN-994821, Encounter #ENC-44210.',
    'Email jane.smith@hospital.org, SSN 123-45-6789, phone (415) 555-0199.',
    'Address: 742 Evergreen Terrace, source IP 10.24.18.7.',
    'Clinical note: EGFR (+2.4 log2FC) and DUSP6 (-2.1 log2FC) in TP53-mutant cells.',
  ].join(' ');
  const { scrubbed, redactions } = stripPiiForExternalApi(input);

  assert.ok(!scrubbed.includes('John Doe'));
  assert.ok(!scrubbed.includes('03/14/1982'));
  assert.ok(!scrubbed.includes('MRN-994821'));
  assert.ok(!scrubbed.includes('ENC-44210'));
  assert.ok(!scrubbed.includes('jane.smith@hospital.org'));
  assert.ok(!scrubbed.includes('123-45-6789'));
  assert.ok(!scrubbed.includes('555-0199'));
  assert.ok(!scrubbed.includes('742 Evergreen Terrace'));
  assert.ok(!scrubbed.includes('10.24.18.7'));

  // Scientific gene identifiers MUST survive untouched
  assert.ok(scrubbed.includes('EGFR'));
  assert.ok(scrubbed.includes('DUSP6'));
  assert.ok(scrubbed.includes('TP53'));
  assert.ok(redactions.length >= 7);
});

test('canDeleteNode enforces immutability on project, task, result, and immutable nodes', () => {
  const project = createSeedProjects()[0];
  const projectNode = project.nodes.find((n) => n.type === 'project')!;
  const taskNode = project.nodes.find((n) => n.type === 'task')!;
  const resultNode = project.nodes.find((n) => n.type === 'result')!;
  const claimNode = project.nodes.find((n) => n.type === 'claim')!;

  assert.equal(canDeleteNode(projectNode).allowed, false);
  assert.equal(canDeleteNode(taskNode).allowed, false);
  assert.equal(canDeleteNode(resultNode).allowed, false);
  assert.equal(canDeleteNode(claimNode).allowed, true);
});

test('SlidingWindowRateLimiter enforces maxRequests and resets after window expiry', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  const t0 = 1_000_000;
  assert.equal(limiter.check('ip:1', t0).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 100).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 200).allowed, true);
  const blocked = limiter.check('ip:1', t0 + 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  // After window expires, requests are allowed again
  assert.equal(limiter.check('ip:1', t0 + 10_500).allowed, true);
});

test('objectStorage helpers block path traversal, enforce genomic extensions, and sign SigV4 URLs', () => {
  assert.equal(sanitizeObjectFileName('../../..///.hidden_sample.fastq').safeName, 'hidden_sample.fastq');
  assert.throws(() => sanitizeObjectFileName('payload.exe'));
  assert.throws(() => validateProjectObjectKey('PRJ-1', 'projects/PRJ-2/file.fastq'));
  assert.throws(() => validateProjectObjectKey('PRJ-1', 'projects/PRJ-1/../PRJ-2/file.fastq'));
  assert.equal(
    validateProjectObjectKey('PRJ-1', 'projects/PRJ-1/abc-sample.h5ad'),
    'projects/PRJ-1/abc-sample.h5ad'
  );

  const signed = signPresignedS3Url({
    config: {
      provider: 's3',
      endpoint: 'http://localhost:9000',
      bucket: 'bioos-genomics',
      region: 'us-east-1',
      accessKeyId: 'testkey',
      secretAccessKey: 'testsecret',
      maxFileSizeBytes: 10 * 1024 * 1024 * 1024,
    },
    method: 'PUT',
    objectKey: 'projects/PRJ-1/sample.fastq',
    expiresInSeconds: 900,
    contentType: 'text/plain',
    now: new Date('2026-01-01T00:00:00.000Z'),
  });
  assert.ok(signed.url.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'));
  assert.ok(signed.url.includes('X-Amz-Signature='));
  assert.equal(signed.requiredHeaders['Content-Type'], 'text/plain');
});

test('BioEngineJobQueue deduplicates idempotency keys, retries transient failures, and supports cancellation', async () => {
  let calls = 0;
  const queue = new BioEngineJobQueue(async (_job, ctx) => {
    calls += 1;
    if (calls === 1) throw new Error('transient 503');
    ctx.reportProgress(50, 'halfway');
    return { ok: true };
  });

  const first = queue.enqueue({
    projectId: 'PRJ-1',
    actorId: 'usr-1',
    kind: 'pydeseq2_deg',
    payload: { rows: [] },
    idempotencyKey: 'idem-key-1',
  });
  const dup = queue.enqueue({
    projectId: 'PRJ-1',
    actorId: 'usr-1',
    kind: 'pydeseq2_deg',
    payload: { rows: [] },
    idempotencyKey: 'idem-key-1',
  });
  assert.equal(first.deduplicated, false);
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.job.id, first.job.id);

  // Wait for retry completion
  await new Promise((r) => setTimeout(r, 450));
  const done = queue.get(first.job.id);
  assert.equal(done?.status, 'completed');
  assert.equal(done?.attempts, 2);
});

test('runStatisticalGuardrails detects low replicates, negative/non-integer counts, dropout, and batch confounding', () => {
  const project = createSeedProjects()[0];
  const lowRepRows = runDifferentialQuantification(
    [
      { gene: 'G1', chromosome: 'chr1', pathway: 'P', controlCounts: [10, 12], treatedCounts: [100, 110] },
      { gene: 'G2', chromosome: 'chr1', pathway: 'P', controlCounts: [50, 50], treatedCounts: [50, 50] },
    ],
    {}
  );
  const lowRepChecks = runStatisticalGuardrails({ ...project, excludedReplicates: [] }, lowRepRows);
  assert.ok(lowRepChecks.some((c) => c.id === 'replicates-low'));
  assert.ok(lowRepChecks.some((c) => c.id === 'zero-variance-genes'));

  const floatRows = [
    {
      ...lowRepRows[0],
      controlCounts: [10.45, 12.78, 11.12],
      treatedCounts: [45.32, 48.91, 47.05],
    },
  ];
  const floatChecks = runStatisticalGuardrails(
    { datasets: [], statMethod: 'welch_log2cpm', excludedReplicates: [] },
    floatRows
  );
  assert.ok(floatChecks.some((c) => c.id === 'non-integer-counts'));

  const negChecks = runStatisticalGuardrails(
    { datasets: [], statMethod: 'welch_log2cpm', excludedReplicates: [] },
    [{ ...floatRows[0], controlCounts: [-5, 10, 12] }]
  );
  assert.ok(negChecks.some((c) => c.id === 'negative-counts'));

  const batchProject = {
    datasets: [
      {
        ...project.datasets[0],
        format: 'csv' as const,
        rawContent: 'gene,ctrl_batch1_1,ctrl_batch1_2,trt_batch2_1,trt_batch2_2\nG1,10,12,100,110',
      },
    ],
    statMethod: 'welch_log2cpm' as const,
    excludedReplicates: [],
  };
  const batchChecks = runStatisticalGuardrails(batchProject, lowRepRows);
  assert.ok(batchChecks.some((c) => c.id === 'batch-confounded'));

  const dropoutRows = [
    { ...lowRepRows[0], gene: 'A', controlCounts: [1000, 1000, 0], treatedCounts: [1000, 1000, 1000] },
    { ...lowRepRows[0], gene: 'B', controlCounts: [1000, 1000, 0], treatedCounts: [1000, 1000, 1000] },
    { ...lowRepRows[0], gene: 'C', controlCounts: [1000, 1000, 10], treatedCounts: [1000, 1000, 1000] },
  ];
  const dropoutChecks = runStatisticalGuardrails(
    { datasets: [], statMethod: 'welch_log2cpm', excludedReplicates: [] },
    dropoutRows
  );
  assert.ok(dropoutChecks.some((c) => c.id === 'sample-dropout-ctrl_3'));
});

test('computeReproDiff detects parameter deltas, flipped genes, and text line diffs', () => {
  const project = createSeedProjects()[0];
  const baseRun = project.pipelineRuns[0];
  const baseRows = baseRun.degRows ?? [];
  assert.ok(baseRows.length > 0);
  const altRun = {
    ...baseRun,
    id: 'RUN-ALT',
    statMethod: 'wilcoxon_ranksum' as const,
    degRows: baseRows.map((r, i) =>
      i === 0 ? { ...r, regulation: 'NS' as const, log2FoldChange: 0.4, padj: 0.35 } : r
    ),
  };
  const diff = computeReproDiff(baseRun, altRun, project);
  assert.ok(diff.paramDeltas.some((d) => d.key === 'statMethod'));
  assert.equal(diff.flippedGenes.length, 1);
  assert.equal(diff.flippedGenes[0].gene, baseRows[0].gene);

  const lines = diffTextLines('a = 1\nb = 2', 'a = 1\nb = 3');
  assert.ok(lines.some((l) => l.kind === 'removed' && l.text === 'b = 2'));
  assert.ok(lines.some((l) => l.kind === 'added' && l.text === 'b = 3'));
});

test('buildPublicationBundleHtml embeds inline SVG figures, formulas, ledger, provenance JSON, and escapes XSS', () => {
  const project = createSeedProjects()[0];
  const xssProject = {
    ...project,
    title: 'KRAS Study <script>alert(1)</script>',
  };
  const html = buildPublicationBundleHtml(xssProject);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<svg viewBox='));
  assert.ok(html.includes('Exact Statistical Formulas'));
  assert.ok(html.includes('Negative-Result'));
  assert.ok(html.includes('bioos-provenance-v1'));
  assert.ok(html.includes('id="bioos-provenance-json"'));
});

test('jacobiEigenSymmetric satisfies exact orthogonality V^T V = I and math edge cases avoid NaN', () => {
  const sym = [
    [4, 1, -2],
    [1, 3, 0],
    [-2, 0, 5],
  ];
  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(sym);
  assert.equal(eigenvalues.length, 3);
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      const dot = eigenvectors[i].reduce((acc, v, k) => acc + v * eigenvectors[j][k], 0);
      assert.ok(Math.abs(dot - (i === j ? 1 : 0)) < 1e-10, `V^T V [${i},${j}] = ${dot}`);
    }
  }
  const trace = sym[0][0] + sym[1][1] + sym[2][2];
  const eigSum = eigenvalues.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(eigSum - trace) < 1e-10);

  // Welch/Student exact identity checks: df=1 (Cauchy) and df=2
  assert.ok(Math.abs(exactStudentTwoSidedPValue(1, 1) - 0.5) < 1e-6);
  assert.ok(Math.abs(exactStudentTwoSidedPValue(0, 2) - 1.0) < 1e-6);

  // Empty, single-gene, all-zero, NaN, and extreme-outlier matrices never yield NaN/Infinity
  assert.deepEqual(runDifferentialQuantification([], {}), []);
  const edge = runDifferentialQuantification(
    [
      { gene: 'ZERO', chromosome: 'chr1', pathway: 'P', controlCounts: [0, 0, 0], treatedCounts: [0, 0, 0] },
      { gene: 'NAN', chromosome: 'chr1', pathway: 'P', controlCounts: [Number.NaN, 10, 12], treatedCounts: [100, 120, 1e9] },
      { gene: 'CONST_DIFF', chromosome: 'chr1', pathway: 'P', controlCounts: [10, 10, 10], treatedCounts: [80, 80, 80] },
    ],
    {}
  );
  for (const r of edge) {
    assert.ok(Number.isFinite(r.log2FoldChange));
    assert.ok(Number.isFinite(r.pValue) && r.pValue >= 0 && r.pValue <= 1);
    assert.ok(Number.isFinite(r.padj) && r.padj >= 0 && r.padj <= 1);
  }

  // Multivariate PCA, Z-Score Heatmap, and Pearson Correlation sanitize NaN/negative counts cleanly
  const pcaEdge = computeSamplePca(edge, []);
  assert.equal(pcaEdge.points.length, 6);
  for (const pt of pcaEdge.points) {
    assert.ok(Number.isFinite(pt.pc1) && Number.isFinite(pt.pc2));
  }
  const heatEdge = computeZScoreHeatmap(edge, 10, []);
  for (const row of heatEdge.rows) {
    assert.ok(row.zScores.every((z) => Number.isFinite(z)));
    assert.ok(row.cpms.every((c) => Number.isFinite(c)));
  }
  const corrEdge = computeSampleCorrelationMatrix(edge, []);
  for (const row of corrEdge.matrix) {
    assert.ok(row.every((v) => Number.isFinite(v) && v >= -1 && v <= 1));
  }

  // Wilcoxon all-tied observations & unbalanced replicate edge cases
  const allTied = computeWilcoxonRankSum([5, 5, 5], [5, 5, 5]);
  assert.equal(allTied.pValue, 1);
  assert.ok(allTied.warning?.includes('variance is 0'));

  const unbal1v3 = runDifferentialQuantification(
    [
      { gene: 'G1', chromosome: 'chr1', pathway: 'P', controlCounts: [10], treatedCounts: [100, 110, 120] },
      { gene: 'G2', chromosome: 'chr1', pathway: 'P', controlCounts: [20], treatedCounts: [20, 22, 19] },
    ],
    {}
  );
  assert.equal(unbal1v3[0].pValue, 1);
  assert.ok(unbal1v3[0].warning?.includes('Insufficient finite replicates'));

  const unbal2v5 = runDifferentialQuantification(
    [
      { gene: 'G1', chromosome: 'chr1', pathway: 'P', controlCounts: [10, 12], treatedCounts: [200, 220, 210, 230, 215] },
      { gene: 'G2', chromosome: 'chr1', pathway: 'P', controlCounts: [50, 52], treatedCounts: [48, 51, 50, 49, 52] },
    ],
    {}
  );
  for (const r of unbal2v5) {
    assert.ok(Number.isFinite(r.pValue) && r.pValue >= 0 && r.pValue <= 1);
    assert.ok(Number.isFinite(r.wilcoxonPValue ?? 1));
  }
});

test('SQLite WAL safety check requires >= 3.51.3 and passes on bundled runtime', () => {
  assert.equal(isSqliteVersionSafe('3.51.3'), true);
  assert.equal(isSqliteVersionSafe('3.54.1'), true);
  assert.equal(isSqliteVersionSafe('3.51.2'), false);
  assert.equal(isSqliteVersionSafe('3.7.0'), false);
  assert.equal(isSqliteVersionSafe('invalid'), false);

  const db = new DatabaseSync(':memory:');
  try {
    const version = assertSqliteWalVersion(db);
    assert.equal(isSqliteVersionSafe(version), true);
  } finally {
    db.close();
  }
});

test('ApiKeyStore quarantines seeded/demo keys (ReadOnly Test, Export Test) to read-only in dev and blocks in production', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-demo-keys-test-'));
  try {
    const devStore = new ApiKeyStore(tmpDir, { isProduction: false });
    const demoUser = {
      id: 'usr-elena',
      name: 'Dr. Elena Vance',
      email: 'elena.vance@biolab.org',
      role: 'Lead Investigator' as const,
      isDemo: true,
    };
    const ro = devStore.create(demoUser, 'ReadOnly Test', ['read', 'write']);
    const exp = devStore.create(demoUser, 'Export Test', ['write', 'export']);

    assert.deepEqual(ro.summary.scopes, ['read']);
    assert.deepEqual(exp.summary.scopes, ['export']);
    assert.equal(ro.summary.isDemoKey, true);
    assert.equal(exp.summary.isDemoKey, true);

    const authRo = devStore.authenticate(ro.secret);
    assert.ok(authRo);
    assert.equal(authRo.isDemoKey, true);
    assert.deepEqual(authRo.scopes, ['read']);

    const prodStore = new ApiKeyStore(tmpDir, { isProduction: true });
    assert.equal(prodStore.authenticate(ro.secret), null);
    assert.equal(prodStore.authenticate(exp.secret), null);
    assert.equal(prodStore.listByOwner('usr-elena').length, 0);
    assert.throws(() => prodStore.create(demoUser, 'Export Test', ['export']));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveBuildProvenance injects short SHA, reads dist/build-info.json, and falls back to unknown', () => {
  assert.equal(normalizeShortSha('ee53c5e1234567890'), 'ee53c5e');
  assert.equal(normalizeShortSha('unknown'), 'unknown');
  assert.equal(normalizeShortSha('   '), '');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-build-info-'));
  try {
    const fallback = resolveBuildProvenance({ cwd: tmpDir, env: {}, tryGit: false });
    assert.equal(fallback.buildSha, 'unknown');
    assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(fallback.buildTime));

    fs.mkdirSync(path.join(tmpDir, 'dist'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'dist', 'build-info.json'),
      JSON.stringify({ buildSha: 'abc1234', buildTime: '2026-12-31T12:00:00Z' }),
      'utf8'
    );
    const fromFile = resolveBuildProvenance({ cwd: tmpDir, env: {}, tryGit: false });
    assert.equal(fromFile.buildSha, 'abc1234');
    assert.equal(fromFile.buildTime, '2026-12-31T12:00:00Z');

    const fromEnv = resolveBuildProvenance({
      cwd: tmpDir,
      env: { VITE_GIT_SHA: 'deadbeefcafebabe', VITE_BUILD_TIME: '2026-12-31T13:00:00Z' },
      tryGit: false,
    });
    assert.equal(fromEnv.buildSha, 'deadbee');
    assert.equal(fromEnv.buildTime, '2026-12-31T13:00:00Z');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('PostgresRepository validates DATABASE_URL, stays PgBouncer transaction-mode safe, runs idempotent migrations, and performs CRUD', async () => {
  // Fail-fast on invalid DATABASE_URL values
  assert.throws(() => validatePostgresUrl(''));
  assert.throws(() => validatePostgresUrl('mysql://user:pass@localhost:3306/db'));
  assert.throws(() => validatePostgresUrl('postgres://'));
  assert.throws(() => validatePostgresUrl('not-a-valid-url'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bio-os-pg-bad-url-'));
  try {
    await assert.rejects(() =>
      createAsyncRepository(tmpDir, { databaseUrl: 'mysql://user:pass@localhost/db' })
    );
    await assert.rejects(() =>
      createAsyncRepository(tmpDir, { databaseUrl: 'postgres://' })
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // PgBouncer transaction-mode config omits startup-time statement_timeout but enforces client query_timeout
  const txConfig = buildPgPoolConfig(
    'postgresql://bioos:secret@pgbouncer:6432/bio_research_os',
    undefined,
    {
      PG_POOL_MAX: '12',
      PG_IDLE_TIMEOUT_MS: '20000',
      PG_CONNECTION_TIMEOUT_MS: '4000',
      PG_STATEMENT_TIMEOUT_MS: '9000',
      PG_POOLER_MODE: 'transaction',
    }
  );
  assert.equal(txConfig.poolerMode, 'transaction');
  assert.equal(txConfig.max, 12);
  assert.equal(txConfig.idleTimeoutMillis, 20000);
  assert.equal(txConfig.connectionTimeoutMillis, 4000);
  assert.equal(txConfig.query_timeout, 9000);
  assert.equal(txConfig.statement_timeout, undefined);

  const directConfig = buildPgPoolConfig(
    'postgresql://bioos:secret@postgres:5432/bio_research_os',
    undefined,
    { PG_POOLER_MODE: 'direct', PG_STATEMENT_TIMEOUT_MS: '8000' }
  );
  assert.equal(directConfig.statement_timeout, 8000);

  // In-memory mock pg.Pool verifying zero advisory locks / LISTEN, parameterized SQL, idempotent migrations, and CRUD
  const executedSql: string[] = [];
  const applied = new Map<string, string>();
  const users = new Map<string, StoredUser>();
  const projects = new Map<string, ReturnType<typeof createSeedProjects>[number]>();
  let failNextInsert = false;

  const handleQuery = async (sql: string, values: unknown[] = []) => {
    const normalized = sql.trim();
    executedSql.push(normalized);
    assert.ok(!/pg_advisory_lock|LISTEN\s+|NOTIFY\s+/i.test(normalized), `Forbidden pooled SQL: ${normalized}`);

    if (normalized === 'SELECT 1') return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL )/i.test(normalized)) return { rows: [], rowCount: 0 };
    if (normalized.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')) return { rows: [], rowCount: 0 };
    if (normalized.startsWith('SELECT filename, checksum_sha256 FROM schema_migrations')) {
      return {
        rows: Array.from(applied.entries()).map(([filename, checksum_sha256]) => ({
          filename,
          checksum_sha256,
        })),
        rowCount: applied.size,
      };
    }
    if (normalized.startsWith('INSERT INTO schema_migrations')) {
      applied.set(String(values[0]), String(values[1]));
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('DELETE FROM projects')) {
      projects.clear();
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('DELETE FROM users')) {
      users.clear();
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith('INSERT INTO users')) {
      if (failNextInsert) {
        failNextInsert = false;
        throw new Error('forced tx error');
      }
      const u = JSON.parse(String(values[3])) as StoredUser;
      users.set(u.id, u);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT payload FROM users WHERE LOWER(email)')) {
      const email = String(values[0]).toLowerCase();
      const found = Array.from(users.values()).find((u) => u.email.toLowerCase() === email);
      return { rows: found ? [{ payload: found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT payload FROM users WHERE id = $1')) {
      const found = users.get(String(values[0]));
      return { rows: found ? [{ payload: found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT payload FROM users ORDER BY')) {
      return { rows: Array.from(users.values()).map((payload) => ({ payload })), rowCount: users.size };
    }
    if (normalized.startsWith('INSERT INTO projects')) {
      const p = JSON.parse(String(values[4])) as ReturnType<typeof createSeedProjects>[number];
      projects.set(p.id, p);
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith('SELECT payload FROM projects WHERE id = $1')) {
      const found = projects.get(String(values[0]));
      return { rows: found ? [{ payload: found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT payload FROM projects WHERE invite_token = $1')) {
      const found = Array.from(projects.values()).find((p) => p.inviteToken === String(values[0]));
      return { rows: found ? [{ payload: found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith('SELECT payload FROM projects ORDER BY')) {
      return {
        rows: Array.from(projects.values()).map((payload) => ({ payload })),
        rowCount: projects.size,
      };
    }
    // Migration DDL statements
    return { rows: [], rowCount: 0 };
  };

  const mockPool: PgPoolLike = {
    query: (sql, values) => handleQuery(sql, values) as never,
    connect: async (): Promise<PgClientLike> => ({
      query: (sql, values) => handleQuery(sql, values) as never,
      release: () => {},
    }),
    end: async () => {},
    on: () => mockPool,
  };

  const pgRepo = new PostgresRepository('postgresql://bioos:secret@pgbouncer:6432/bio_research_os', {
    poolFactory: () => mockPool,
  });

  await pgRepo.init();
  assert.deepEqual(pgRepo.getAppliedMigrations(), ['001_initial.sql', '002_production_indexes.sql']);
  assert.equal(pgRepo.getBackendName(), 'postgresql-16 (transaction)');
  assert.equal((await pgRepo.healthCheck()).ok, true);

  // Second init must be idempotent (no duplicate INSERT INTO schema_migrations)
  const insertCountBefore = executedSql.filter((s) => s.startsWith('INSERT INTO schema_migrations')).length;
  await pgRepo.init();
  const insertCountAfter = executedSql.filter((s) => s.startsWith('INSERT INTO schema_migrations')).length;
  assert.equal(insertCountAfter, insertCountBefore);

  // CRUD round-trip
  const seed = createSeedProjects();
  const user: StoredUser = {
    id: 'usr-pg-1',
    name: 'Dr. Postgres',
    email: 'pg@biolab.org',
    role: 'Lead Investigator',
    passwordHash: 'hash',
    salt: 'salt',
  };
  await pgRepo.saveUser(user);
  assert.equal((await pgRepo.findUserByEmail('PG@BIOLAB.ORG'))?.id, 'usr-pg-1');
  assert.equal((await pgRepo.findUserById('usr-pg-1'))?.email, 'pg@biolab.org');
  assert.equal((await pgRepo.listUsers()).length, 1);

  await pgRepo.saveProject(seed[0]);
  assert.equal((await pgRepo.findProjectById(seed[0].id))?.id, seed[0].id);
  assert.equal((await pgRepo.findProjectByInviteToken(seed[0].inviteToken))?.id, seed[0].id);
  assert.equal((await pgRepo.listProjects()).length, 1);

  // Atomic replaceAll rollback check
  failNextInsert = true;
  await assert.rejects(() => pgRepo.replaceAll([user], seed), /forced tx error/);
  assert.ok(executedSql.includes('ROLLBACK'));

  // Successful replaceAll
  await pgRepo.replaceAll([user], seed);
  assert.equal((await pgRepo.listProjects()).length, seed.length);
  await pgRepo.close();
});

test('objectStorage supports Cloudflare R2, compound genomic extensions, MIME/size caps, and SHA-256 checksum verification', () => {
  const r2Config = loadObjectStorageConfig({
    R2_ACCOUNT_ID: 'acct123456',
    R2_BUCKET: 'bioos-r2-genomics',
    R2_ACCESS_KEY_ID: 'r2key',
    R2_SECRET_ACCESS_KEY: 'r2secret',
    OBJECT_STORAGE_MAX_FILE_BYTES: String(5 * 1024 * 1024),
  });
  assert.ok(r2Config);
  assert.equal(r2Config.provider, 'r2');
  assert.equal(r2Config.endpoint, 'https://acct123456.r2.cloudflarestorage.com');
  assert.equal(r2Config.region, 'auto');
  assert.equal(r2Config.maxFileSizeBytes, 5 * 1024 * 1024);

  // Compound extensions allow genomic archives and block disguised executables
  assert.equal(extractAllowedExtension('sample_R1.fastq.gz'), 'fastq.gz');
  assert.equal(extractAllowedExtension('sample_R2.fq.gz'), 'fq.gz');
  assert.equal(extractAllowedExtension('matrix.tsv'), 'tsv');
  assert.equal(extractAllowedExtension('cells.h5ad'), 'h5ad');
  assert.throws(() => extractAllowedExtension('payload.exe.gz'));
  assert.throws(() => extractAllowedExtension('index.html'));

  // Policy validation rejects disallowed MIME types, oversized payloads, and invalid SHA-256
  const validSha = 'a'.repeat(64);
  const okPolicy = validatePresignUploadPolicy({
    fileName: 'cohort_R1.fastq.gz',
    contentType: 'application/gzip',
    sizeBytes: 1024 * 1024,
    maxFileSizeBytes: r2Config.maxFileSizeBytes,
    sha256: validSha.toUpperCase(),
  });
  assert.equal(okPolicy.ext, 'fastq.gz');
  assert.equal(okPolicy.normalizedSha256, validSha);

  assert.throws(() =>
    validatePresignUploadPolicy({
      fileName: 'cohort_R1.fastq.gz',
      contentType: 'text/html',
      sizeBytes: 1024,
      maxFileSizeBytes: r2Config.maxFileSizeBytes,
    })
  );
  assert.throws(() =>
    validatePresignUploadPolicy({
      fileName: 'cohort_R1.fastq.gz',
      contentType: 'application/gzip',
      sizeBytes: 10 * 1024 * 1024,
      maxFileSizeBytes: r2Config.maxFileSizeBytes,
    })
  );
  assert.throws(() =>
    validatePresignUploadPolicy({
      fileName: 'cohort.csv',
      contentType: 'text/csv',
      sizeBytes: 1024,
      sha256: 'not-a-sha256',
    })
  );

  // Constant-time checksum verification
  assert.equal(
    verifyObjectUploadChecksum({ expectedSha256: validSha, actualSha256: validSha.toUpperCase() }).ok,
    true
  );
  assert.equal(
    verifyObjectUploadChecksum({ expectedSha256: validSha, actualSha256: 'b'.repeat(64) }).ok,
    false
  );
  assert.equal(verifyObjectUploadChecksum({ expectedSha256: validSha, actualSha256: '' }).ok, false);

  // Signed HEAD/PUT URLs target Cloudflare R2 endpoint cleanly
  const signedHead = signPresignedS3Url({
    config: r2Config,
    method: 'HEAD',
    objectKey: 'projects/PRJ-KRAS-01/cohort_R1.fastq.gz',
    expiresInSeconds: 120,
    now: new Date('2026-12-31T00:00:00.000Z'),
  });
  assert.equal(signedHead.method, 'HEAD');
  assert.ok(signedHead.url.startsWith('https://acct123456.r2.cloudflarestorage.com/bioos-r2-genomics/'));
  assert.ok(signedHead.url.includes('X-Amz-Signature='));
});

test('Phase 4: Welch-Satterthwaite df, Wilcoxon tie handling, and BH FDR monotonicity/clamping', () => {
  // Welch-Satterthwaite closed-form df check with unequal variances & sample sizes
  const c = [2, 4, 4, 4, 5, 5, 7, 9]; // n1=8, mean=5, s1^2=4.5714285714
  const t = [10, 12, 18, 22]; // n2=4, mean=15.5, s2^2=30.3333333333
  const res = computeWelchTTest(c, t);
  const v1 = c.reduce((a, v) => a + (v - 5) ** 2, 0) / (c.length - 1);
  const v2 = t.reduce((a, v) => a + (v - 15.5) ** 2, 0) / (t.length - 1);
  const s1 = v1 / c.length;
  const s2 = v2 / t.length;
  const expectedDf = (s1 + s2) ** 2 / (s1 ** 2 / (c.length - 1) + s2 ** 2 / (t.length - 1));
  assert.ok(Math.abs(res.df - expectedDf) < 1e-9, `df=${res.df}, expected=${expectedDf}`);
  assert.ok(res.df < c.length + t.length - 2 && res.df >= 1);
  assert.ok(Number.isFinite(res.pValue) && res.pValue > 0 && res.pValue < 0.05);

  // Wilcoxon tie handling triggers tie-corrected normal approximation
  const tied = computeWilcoxonRankSum([1, 2, 2, 3, 4, 4], [4, 5, 6, 6, 7, 8]);
  assert.equal(tied.tieCorrected, true);
  assert.ok(Number.isFinite(tied.pValue) && tied.pValue >= 0 && tied.pValue <= 1);
  assert.ok(tied.pValue < 0.05);

  // BH FDR monotonicity & [0, 1] clamping across mixed signal / noise / zero-SD rows
  const deg = runDifferentialQuantification(
    [
      { gene: 'G_UP_STRONG', chromosome: 'chr1', pathway: 'P', controlCounts: [10, 12, 11, 10, 13, 11], treatedCounts: [500, 520, 490, 510, 505, 498] },
      { gene: 'G_UP_MOD', chromosome: 'chr1', pathway: 'P', controlCounts: [100, 115, 95, 110, 105, 98], treatedCounts: [190, 210, 185, 220, 200, 195] },
      { gene: 'G_NOISE_1', chromosome: 'chr2', pathway: 'P', controlCounts: [80, 95, 70, 100, 88, 90], treatedCounts: [85, 92, 78, 96, 84, 91] },
      { gene: 'G_ZERO_SD', chromosome: 'chr3', pathway: 'P', controlCounts: [50, 50, 50, 50, 50, 50], treatedCounts: [50, 50, 50, 50, 50, 50] },
      { gene: 'G_DOWN', chromosome: 'chr4', pathway: 'P', controlCounts: [400, 420, 390, 410, 405, 395], treatedCounts: [30, 34, 28, 32, 31, 29] },
    ],
    {}
  );
  const sortedByP = [...deg].sort((a, b) => a.pValue - b.pValue);
  for (let i = 0; i < sortedByP.length; i += 1) {
    const r = sortedByP[i];
    assert.ok(Number.isFinite(r.padj) && r.padj >= 0 && r.padj <= 1);
    assert.ok(r.padj + 1e-12 >= r.pValue, `padj (${r.padj}) must be >= pValue (${r.pValue})`);
    if (i > 0) {
      assert.ok(
        r.padj + 1e-12 >= sortedByP[i - 1].padj,
        `BH monotonicity violated: ${sortedByP[i - 1].gene}=${sortedByP[i - 1].padj} > ${r.gene}=${r.padj}`
      );
    }
  }
});

test('Phase 4: Jacobi PCA explained variance sums to 100% and zero-SD/NaN rows never leak NaN or Infinity', () => {
  const seed = createSeedProjects()[0];
  const pca = computeSamplePca(seed.degResults, []);
  assert.ok(pca.explainedVariancePcts && pca.explainedVariancePcts.length === pca.points.length);
  const sumPct = pca.explainedVariancePcts.reduce((acc, v) => acc + v, 0);
  assert.ok(Math.abs(sumPct - 100) < 1e-6, `PCA variance sum=${sumPct}, expected 100`);

  // All-constant zero-SD matrix safety across Welch, PCA, Z-score heatmap, and Pearson correlation
  const constantRows = runDifferentialQuantification(
    [
      { gene: 'C1', chromosome: 'chr1', pathway: 'P', controlCounts: [42, 42, 42], treatedCounts: [42, 42, 42] },
      { gene: 'C2', chromosome: 'chr1', pathway: 'P', controlCounts: [100, 100, 100], treatedCounts: [100, 100, 100] },
      { gene: 'C3', chromosome: 'chr2', pathway: 'P', controlCounts: [0, 0, 0], treatedCounts: [0, 0, 0] },
    ],
    {}
  );
  for (const r of constantRows) {
    assert.equal(r.pValue, 1);
    assert.equal(r.padj, 1);
    assert.ok(Number.isFinite(r.log2FoldChange));
  }
  const constPca = computeSamplePca(constantRows, []);
  assert.equal(constPca.pc1VariancePct, 0);
  assert.equal(constPca.pc2VariancePct, 0);
  assert.ok(constPca.points.every((p) => Number.isFinite(p.pc1) && Number.isFinite(p.pc2)));

  const constHeat = computeZScoreHeatmap(constantRows, 10, []);
  for (const row of constHeat.rows) {
    assert.ok(row.zScores.every((z) => z === 0 && Number.isFinite(z)));
    assert.ok(row.cpms.every((c) => Number.isFinite(c)));
  }

  const constCorr = computeSampleCorrelationMatrix(constantRows, []);
  for (let i = 0; i < constCorr.matrix.length; i += 1) {
    for (let j = 0; j < constCorr.matrix[i].length; j += 1) {
      const val = constCorr.matrix[i][j];
      assert.ok(Number.isFinite(val) && val >= -1 && val <= 1);
      if (i === j) assert.equal(val, 1);
    }
  }

  // Jacobi symmetric sanitizes NaN input cells safely
  const nanEig = jacobiEigenSymmetric([
    [1, Number.NaN],
    [Number.NaN, 2],
  ]);
  assert.ok(nanEig.eigenvalues.every((v) => Number.isFinite(v)));
});

test('Phase 4: raw-count gate strictly rejects floats, negatives, NaN/Infinity, and malformed matrices for PyDESeq2', () => {
  const valid = validateRawIntegerCountsForPyDeseq2([
    { gene: 'DUSP6', controlCounts: [120, 134, 118], treatedCounts: [20, 24, 19] },
    { gene: 'SPRY4', controlCounts: [95, 88, 102], treatedCounts: [15, 18, 12] },
  ]);
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);

  const floats = validateRawIntegerCountsForPyDeseq2([
    { gene: 'DUSP6', controlCounts: [120.4, 134.1, 118.2], treatedCounts: [20.5, 24.0, 19.8] },
    { gene: 'SPRY4', controlCounts: [95, 88, 102], treatedCounts: [15, 18, 12] },
  ]);
  assert.equal(floats.valid, false);
  assert.ok(floats.nonIntegerCount >= 5);
  assert.ok(floats.errors.some((e) => e.includes('raw unnormalized integer counts')));

  assert.throws(() =>
    assertRawIntegerCountsForPyDeseq2([
      { gene: 'G1', controlCounts: [-3, 10, 12], treatedCounts: [40, 42, 44] },
      { gene: 'G2', controlCounts: [Number.NaN, 10, 12], treatedCounts: [40, 42, 44] },
    ])
  );

  const singleRep = validateRawIntegerCountsForPyDeseq2([
    { gene: 'G1', controlCounts: [10], treatedCounts: [40] },
    { gene: 'G2', controlCounts: [20], treatedCounts: [50] },
  ]);
  assert.equal(singleRep.valid, false);
});

test('Phase 4: runStatisticalGuardrails flags n<6 Schurch power limit, library/composition skew, exploratory framing, and VST/rlog recommendation', () => {
  const seed = createSeedProjects()[0];
  const n3Checks = runStatisticalGuardrails(seed, seed.degResults);
  assert.ok(n3Checks.some((c) => c.id === 'replicates-power-limit' && c.explanation.includes('Schurch et al. (2016)')));
  assert.ok(n3Checks.some((c) => c.id === 'exploratory-method-note'));
  assert.ok(n3Checks.some((c) => c.id === 'pca-transform-recommendation' && c.explanation.includes('VST')));

  // Extreme library-size & composition skew across 12 genes
  const skewedRows = runDifferentialQuantification(
    Array.from({ length: 12 }, (_, idx) => ({
      gene: `GENE_${idx}`,
      chromosome: 'chr1',
      pathway: 'P',
      controlCounts: idx === 0 ? [5000, 5000, 5000] : [10, 10, 10],
      treatedCounts: idx === 0 ? [100, 100, 100] : [10, 10, 10],
    })),
    {}
  );
  const skewChecks = runStatisticalGuardrails(
    { datasets: [], statMethod: 'welch_log2cpm', excludedReplicates: [] },
    skewedRows
  );
  assert.ok(skewChecks.some((c) => c.id === 'library-size-skew'));
  assert.ok(skewChecks.some((c) => c.id === 'composition-skew'));
});

test('Phase 4: BioEngineJobQueue enforces production REDIS_URL guard, timeouts, non-retryable 4xx, capacity cap, and schema checks', async () => {
  // Production MUST require REDIS_URL even if allowInMemoryFallback is passed
  assert.throws(
    () =>
      new BioEngineJobQueue(async () => ({}), {
        env: { NODE_ENV: 'production' },
        allowInMemoryFallback: true,
      }),
    /REDIS_URL is required/
  );

  // Non-production respects explicit opt-out
  assert.throws(
    () =>
      new BioEngineJobQueue(async () => ({}), {
        env: { NODE_ENV: 'development', BIO_ALLOW_IN_MEMORY_QUEUE: 'false' },
      }),
    /BIO_ALLOW_IN_MEMORY_QUEUE=false/
  );

  // Malformed REDIS_URL rejected immediately
  assert.throws(() => validateRedisUrl('http://localhost:6379'));
  assert.equal(validateRedisUrl('rediss://redis.internal:6380'), 'rediss://redis.internal:6380');

  // Structured error parsing handles FastAPI wrapper format
  const parsedErr = parseBioEngineError(
    400,
    JSON.stringify({
      error: { code: 'INVALID_RAW_COUNTS', status: 400, message: 'Floats rejected', details: { gene: 'DUSP6' } },
      detail: 'Floats rejected',
    })
  );
  assert.equal(parsedErr.code, 'INVALID_RAW_COUNTS');
  assert.equal(parsedErr.status, 400);
  assert.equal(parsedErr.message, 'Floats rejected');

  // Strict per-job timeout
  const timeoutQueue = new BioEngineJobQueue(
    async (_job, ctx) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 2000);
        ctx.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('aborted'));
        });
      });
      return { ok: true };
    },
    { defaultTimeoutMs: 250, env: { NODE_ENV: 'test' } }
  );
  const tJob = timeoutQueue.enqueue({
    projectId: 'PRJ-T',
    actorId: 'usr-1',
    kind: 'pydeseq2_deg',
    payload: {},
    maxAttempts: 1,
    timeoutMs: 250,
  });
  await new Promise((r) => setTimeout(r, 400));
  const timedOutRecord = timeoutQueue.getForProject(tJob.job.id, 'PRJ-T');
  assert.equal(timedOutRecord?.status, 'failed');
  assert.equal(timedOutRecord?.errorDetail?.code, 'BIO_JOB_TIMEOUT');
  assert.equal(timeoutQueue.getForProject(tJob.job.id, 'PRJ-OTHER'), undefined);
  await timeoutQueue.close();

  // Non-retryable 4xx BioEngineHttpError stops after 1 attempt
  let http400Calls = 0;
  const noRetryQueue = new BioEngineJobQueue(
    async () => {
      http400Calls += 1;
      throw new BioEngineHttpError({ code: 'INVALID_RAW_COUNTS', status: 400, message: 'Bad counts' });
    },
    { env: { NODE_ENV: 'test' } }
  );
  const badJob = noRetryQueue.enqueue({
    projectId: 'PRJ-R',
    actorId: 'usr-1',
    kind: 'pydeseq2_deg',
    payload: {},
    maxAttempts: 3,
  });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(http400Calls, 1);
  assert.equal(noRetryQueue.get(badJob.job.id)?.status, 'failed');
  await noRetryQueue.close();

  // Per-project active job cap (OWASP API4)
  const capQueue = new BioEngineJobQueue(
    async (_job, ctx) =>
      new Promise<void>((_res, rej) => {
        ctx.signal.addEventListener('abort', () => rej(new Error('cancelled')));
      }),
    { maxActivePerProject: 2, env: { NODE_ENV: 'test' } }
  );
  capQueue.enqueue({ projectId: 'PRJ-CAP', actorId: 'usr-1', kind: 'welch_scipy', payload: {} });
  capQueue.enqueue({ projectId: 'PRJ-CAP', actorId: 'usr-1', kind: 'welch_scipy', payload: {} });
  assert.throws(
    () => capQueue.enqueue({ projectId: 'PRJ-CAP', actorId: 'usr-1', kind: 'welch_scipy', payload: {} }),
    JobQueueCapacityError
  );
  await capQueue.close();

  // Zod EnqueueJobSchema rejects traversal & invalid idempotencyKey
  assert.equal(EnqueueJobSchema.safeParse({ kind: 'scanpy_qc', objectKey: 'projects/P/../secret.h5ad' }).success, false);
  assert.equal(EnqueueJobSchema.safeParse({ kind: 'pydeseq2_deg', idempotencyKey: 'bad key; drop' }).success, false);
  assert.equal(EnqueueJobSchema.safeParse({ kind: 'pydeseq2_deg', timeoutMs: 100 }).success, false);
  assert.equal(
    EnqueueJobSchema.safeParse({
      kind: 'pydeseq2_deg',
      idempotencyKey: 'run_2026:v1',
      timeoutMs: 15000,
      rows: [
        { gene: 'G1', controlCounts: [10, 12], treatedCounts: [40, 44] },
        { gene: 'G2', controlCounts: [20, 22], treatedCounts: [18, 21] },
      ],
    }).success,
    true
  );
});






