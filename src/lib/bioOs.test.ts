import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  REFERENCE_TRANSCRIPTOME,
  computeWilcoxonRankSum,
  exactStudentTwoSidedPValue,
  generateNextflowConfig,
  generateNextflowRunCommand,
  generateNextflowSamplesheet,
  parseCountMatrixCsv,
  parsePipelineYaml,
  reverseComplement,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
} from './bioinformatics';
import { buildConnectorLookupUrl, sanitizeConnectorQuery } from './bioConnectors';
import { pluralize } from './format';
import { evaluateClaimAssertion, propagateInvalidation } from './invalidationEngine';
import { buildPyodidePreludeDocs } from './notebookKernel';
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
import { SqliteWalRepository } from '../server/repository';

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
