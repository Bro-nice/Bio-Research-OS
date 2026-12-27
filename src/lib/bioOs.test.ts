import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REFERENCE_TRANSCRIPTOME,
  parseCountMatrixCsv,
  parsePipelineYaml,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
} from './bioinformatics';
import { executeNotebookCell } from './notebookKernel';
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
import { createSeedProjects } from './seedData';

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

test('runDifferentialQuantification reproduces expected Up/Down/NS regulation directions', () => {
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
  assert.equal(dusp6.regulation, 'Down');
  assert.ok(dusp6.log2FoldChange < -2.5);
  assert.equal(gapdh.regulation, 'NS');
  assert.ok(Math.abs(gapdh.log2FoldChange) < 0.2);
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

  const fakeCitation = 'MYC was strongly upregulated in the treated arm [RES-999].';
  const fakeCheck = verifyGeneratedClaims(fakeCitation, validIds);
  assert.equal(fakeCheck.status, 'FLAGGED');
  assert.ok(fakeCheck.flaggedTerms.some((t) => t.includes('RES-999')));
});

test('notebookKernel executes analytical cell and emits provenance-linked node', () => {
  const project = createSeedProjects()[0];
  const outcome = executeNotebookCell(
    project,
    'compute_gc("GGCCGGCCAA")',
    'GC Test Cell',
    'Dr. Elena Vance'
  );
  assert.equal(outcome.status, 'ran');
  assert.ok(outcome.stdout.includes('80%'));
  assert.ok(outcome.newNode);
  assert.equal(outcome.newNode.type, 'result');
  assert.equal(outcome.newNode.provenance.immutable, true);
});

test('reportGenerator produces grounded markdown report with evidence citations', () => {
  const project = createSeedProjects()[0];
  const { markdown, verification } = buildProjectReportMarkdown(project);
  assert.ok(markdown.includes('Figure 1'));
  assert.ok(markdown.includes('[DS-002]'));
  assert.ok(markdown.includes('[RES-003]'));
  assert.equal(verification.status, 'VERIFIED');
});
