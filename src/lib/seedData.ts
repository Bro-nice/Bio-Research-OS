import {
  REFERENCE_TRANSCRIPTOME,
  computeSimpleHash,
  parseCountMatrixCsv,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
} from './bioinformatics';
import { evaluateClaimAssertion } from './invalidationEngine';
import type {
  ActivityEvent,
  GraphEdge,
  GraphNode,
  NotebookCell,
  PipelineDefinition,
  PipelineRun,
  PipelineStepDef,
  ResearchProject,
} from './types';

function generateSampleFastq(readCount = 48): string {
  const highQual = 'IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIHHHHHHHHG';
  const medQual = 'GGGGGGGGGGGGFFFFFFFFFFFFEEEEEEEEEEEEEEDDDDCCCBBAA@';
  const lines: string[] = [];

  for (let i = 0; i < readCount; i += 1) {
    const ref = REFERENCE_TRANSCRIPTOME[i % REFERENCE_TRANSCRIPTOME.length];
    const startOffset = i % 2 === 0 ? 0 : 4;
    const seqBase = ref.sequence.slice(startOffset, startOffset + 46);
    const seq =
      i === 47
        ? `${seqBase.slice(0, 33)}AGATCGGAAGAGC`
        : seqBase.padEnd(50, ref.sequence.slice(0, 50 - seqBase.length));
    const qual = (i % 5 === 0 ? medQual : highQual).slice(0, seq.length);
    lines.push(`@BIO_OS_NSCLC:${i + 1}:FC2026:1:1101:${1000 + i}:${2000 + i}/1`);
    lines.push(seq);
    lines.push('+');
    lines.push(qual);
  }
  return lines.join('\n');
}

function buildBackgroundGenes(count = 102): string {
  const chrs = ['chr1', 'chr2', 'chr3', 'chr4', 'chr5', 'chr6', 'chr7', 'chr8', 'chr9', 'chr10', 'chr11', 'chr12', 'chr14', 'chr15', 'chr17', 'chr19', 'chr22'];
  const rows: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    // Deterministic realistic background expression (500–2200 raw counts) with slight biological noise
    const base = 600 + ((i * 197) % 1600);
    const drift = ((i * 37) % 11) - 5; // subtle -5%..+5% variation (null genes)
    const c1 = Math.round(base * (1 + ((i * 13) % 7 - 3) * 0.015));
    const c2 = Math.round(base * (1 + ((i * 19) % 7 - 3) * 0.015));
    const c3 = Math.round(base * (1 + ((i * 29) % 7 - 3) * 0.015));
    const t1 = Math.round(base * (1 + (drift + ((i * 7) % 5 - 2)) * 0.018));
    const t2 = Math.round(base * (1 + (drift + ((i * 11) % 5 - 2)) * 0.018));
    const t3 = Math.round(base * (1 + (drift + ((i * 17) % 5 - 2)) * 0.018));
    rows.push(`BKG${String(i).padStart(3, '0')},${chrs[i % chrs.length]},Background Expression,${c1},${c2},${c3},${t1},${t2},${t3}`);
  }
  return rows.join('\n');
}

const NSCLC_COUNTS_CSV = `gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3
EGFR,chr7,RTK/MAPK Reactivation,142,158,136,784,812,756
MYC,chr8,Cell Cycle / Transcription,310,295,328,940,985,912
CCND1,chr11,G1/S Checkpoint,215,228,204,618,645,590
CDK4,chr12,G1/S Checkpoint,190,204,185,392,415,376
CDKN1A,chr6,p53 Stress Response,640,612,675,184,196,172
TP53,chr17,DNA Damage / Apoptosis,420,405,438,248,262,235
DUSP6,chr12,MAPK Negative Feedback,890,925,860,164,178,152
SPRY4,chr5,ERK Feedback,510,492,534,118,124,108
VEGFA,chr6,Angiogenesis,280,264,295,710,742,688
IL6,chr7,JAK/STAT Cytokine,112,126,105,530,548,504
STAT3,chr17,JAK/STAT Signaling,340,352,326,645,672,624
AKT1,chr14,PI3K/AKT Survival,410,398,425,620,638,604
KRAS,chr12,RAS/RAF/MEK/ERK,460,445,478,510,495,528
PTEN,chr10,PI3K Negative Regulator,580,564,598,290,305,274
BRCA1,chr17,Homologous Recombination,210,198,224,192,208,186
MKI67,chr10,Proliferation,265,248,278,740,765,718
GAPDH,chr12,Housekeeping,1480,1510,1462,1495,1522,1470
ACTB,chr7,Housekeeping,1620,1595,1644,1608,1588,1632
${buildBackgroundGenes(102)}`;

const SPLICING_COUNTS_CSV = `gene,chromosome,pathway,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3
BRCA1,chr17,Homologous Recombination,420,405,432,148,162,140
TP53,chr17,DNA Damage / Apoptosis,510,495,524,225,240,218
CDKN1A,chr6,p53 Stress Response,290,312,284,790,825,768
MYC,chr8,Cell Cycle / Transcription,340,322,355,330,348,318
EGFR,chr7,RTK/MAPK Reactivation,210,204,218,388,402,374
CDK4,chr12,G1/S Checkpoint,240,256,232,485,512,470
MKI67,chr10,Proliferation,198,212,190,610,634,588
PTEN,chr10,PI3K Negative Regulator,460,445,478,242,258,236
GAPDH,chr12,Housekeeping,1320,1345,1310,1338,1360,1318
ACTB,chr7,Housekeeping,1440,1420,1465,1432,1418,1455`;

export function createSeedProjects(): ResearchProject[] {
  const now = '2026-12-27T08:15:00.000Z';
  const fastqContent = generateSampleFastq(48);
  const qc = runFastqQc(fastqContent);
  const alignment = runPseudoAlignment(fastqContent);
  const degEntries = parseCountMatrixCsv(NSCLC_COUNTS_CSV);
  const degRows = runDifferentialQuantification(degEntries, {
    lfcThreshold: 1.0,
    padjThreshold: 0.05,
    sourceDatasetId: 'DS-002',
    resultNodeId: 'RES-003',
    taskNodeId: 'TASK-003',
  });

  const pipelineSteps: PipelineStepDef[] = [
    {
      id: 'step_qc',
      name: 'FASTQ Quality Control',
      tool: 'FastQC',
      version: '0.12.1',
      dockerImage: 'biocontainers/fastqc:v0.12.1_cv1',
      inputDatasetId: 'DS-001',
      outputName: 'qc_summary_report.json',
      parameters: { min_phred: 30, adapter_check: true, threads: 4 },
      commandTemplate: 'fastqc --threads 4 --extract DS-001_nsclc_treated_R1.fastq',
    },
    {
      id: 'step_align',
      name: 'K-mer Transcript Alignment',
      tool: 'Salmon-KmerAlign',
      version: '1.10.3',
      dockerImage: 'combinelab/salmon:1.10.3',
      inputDatasetId: 'DS-001',
      outputName: 'quant.sf',
      parameters: { kmer_size: 11, min_hits: 2, reverse_complement: true, strand_specific: false },
      commandTemplate: 'salmon quant -k 11 -i grch38_panel -r DS-001_nsclc_treated_R1.fastq -o salmon_out/ # emits quant.sf',
    },
    {
      id: 'step_quant',
      name: 'Differential Expression Quantification',
      tool: 'Exact-WelchT-BH',
      version: '1.1.0',
      dockerImage: 'local/exact-welcht-bh:1.1.0',
      inputDatasetId: 'DS-002',
      outputName: 'deg_results_fdr05.tsv',
      parameters: { lfc_threshold: 1.0, padj_threshold: 0.05, norm_method: 'CPM', stat_method: 'welch_log2cpm' },
      commandTemplate: 'welch_bh_deg --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
    },
  ];

  const pipelineYaml = serializePipelineYaml('NSCLC KRAS-G12C RNA-seq Pipeline', pipelineSteps);
  const pipelineDef: PipelineDefinition = {
    id: 'PIPE-001',
    name: 'NSCLC KRAS-G12C RNA-seq Pipeline',
    description:
      'Three-step reproducible workflow: Illumina FASTQ QC → k-mer transcript pseudo-alignment → CPM/BH-adjusted differential expression.',
    steps: pipelineSteps,
    yaml: pipelineYaml,
    updatedAt: now,
    updatedBy: 'Dr. Elena Vance',
  };

  const initialRun: PipelineRun = {
    id: 'RUN-001',
    projectId: 'PRJ-KRAS-01',
    pipelineId: 'PIPE-001',
    pipelineName: pipelineDef.name,
    status: 'completed',
    triggeredBy: 'Dr. Elena Vance',
    actorType: 'pipeline-runner',
    startedAt: '2026-12-27T07:40:00.000Z',
    completedAt: '2026-12-27T07:40:04.000Z',
    inputDatasetId: 'DS-001',
    qcMetrics: qc,
    alignmentMetrics: alignment,
    degRows,
    generatedNodeIds: ['RES-001', 'RES-002', 'RES-003'],
    steps: [
      {
        stepId: 'step_qc',
        name: 'FASTQ Quality Control',
        tool: 'FastQC',
        version: '0.12.1',
        status: 'completed',
        startedAt: '2026-12-27T07:40:00.000Z',
        completedAt: '2026-12-27T07:40:01.000Z',
        durationMs: 410,
        outputNodeId: 'RES-001',
        metricsSummary: {
          reads: qc.totalReads,
          meanPhred: qc.meanPhredQuality,
          gcPercent: `${qc.gcPercent}%`,
          verdict: qc.verdict,
        },
        logs: [
          `[FastQC 0.12.1] Opened DS-001_nsclc_treated_R1.fastq (${qc.totalReads} reads, ${qc.totalBases} bp)`,
          `[FastQC 0.12.1] Per-base mean Phred quality: ${qc.meanPhredQuality} (Q30: ${qc.q30Percent}%)`,
          `[FastQC 0.12.1] GC content: ${qc.gcPercent}% | Adapter motif rate: ${qc.adapterRatePercent}%`,
          `[Provenance] Committed immutable node RES-001 (verdict=${qc.verdict})`,
        ],
      },
      {
        stepId: 'step_align',
        name: 'K-mer Transcript Alignment',
        tool: 'Salmon-KmerAlign',
        version: '1.10.3',
        status: 'completed',
        startedAt: '2026-12-27T07:40:01.000Z',
        completedAt: '2026-12-27T07:40:02.000Z',
        durationMs: 820,
        outputNodeId: 'RES-002',
        metricsSummary: {
          mappingRate: `${alignment.mappingRatePercent}%`,
          unique: alignment.uniquelyMappedReads,
          unmapped: alignment.unmappedReads,
        },
        logs: [
          `[Salmon 1.10.3] Built k=11 index across ${REFERENCE_TRANSCRIPTOME.length} GRCh38 curated transcripts`,
          `[Salmon 1.10.3] Mapped ${alignment.mappedReads}/${alignment.totalReads} reads (${alignment.mappingRatePercent}%)`,
          `[Salmon 1.10.3] Uniquely mapped: ${alignment.uniquelyMappedReads} | Multi-mapped: ${alignment.multiMappedReads}`,
          `[Provenance] Committed immutable node RES-002`,
        ],
      },
      {
        stepId: 'step_quant',
        name: 'Differential Expression Quantification',
        tool: 'Exact-WelchT-BH',
        version: '1.0.0',
        status: 'completed',
        startedAt: '2026-12-27T07:40:02.000Z',
        completedAt: '2026-12-27T07:40:04.000Z',
        durationMs: 650,
        outputNodeId: 'RES-003',
        metricsSummary: {
          genesTested: degRows.length,
          upRegulated: degRows.filter((r) => r.regulation === 'Up').length,
          downRegulated: degRows.filter((r) => r.regulation === 'Down').length,
        },
        logs: [
          `[Exact-WelchT-BH 1.0.0] Loaded ${degRows.length} genes x 6 replicates from DS-002_rnaseq_counts.csv`,
          `[Exact-WelchT-BH 1.0.0] Applied CPM normalization + exact Welch-Satterthwaite t-test + BH FDR`,
          `[Exact-WelchT-BH 1.0.0] Found ${degRows.filter((r) => r.regulation === 'Up').length} upregulated and ${degRows.filter((r) => r.regulation === 'Down').length} downregulated DEGs`,
          `[Provenance] Committed immutable node RES-003`,
        ],
      },
    ],
  };

  const nodes: GraphNode[] = [
    {
      id: 'PRJ-KRAS-01',
      projectId: 'PRJ-KRAS-01',
      type: 'project',
      label: 'KRAS G12C Inhibitor Resistance in NSCLC',
      description:
        'Identify transcriptional bypass pathways driving acquired resistance to sotorasib in non-small cell lung cancer organoids.',
      createdAt: '2026-12-20T09:00:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['oncology', 'rna-seq', 'kras-g12c'],
      provenance: {
        actor: 'user',
        actorName: 'Dr. Elena Vance',
        recordedAt: '2026-12-20T09:00:00.000Z',
        immutable: true,
      },
    },
    {
      id: 'DS-001',
      projectId: 'PRJ-KRAS-01',
      type: 'dataset',
      label: 'DS-001_nsclc_treated_R1.fastq',
      description: 'Illumina single-end RNA-seq sample reads from sotorasib-resistant H358 NSCLC organoid.',
      createdAt: '2026-12-21T10:15:00.000Z',
      createdBy: 'Dr. Marcus Chen',
      tags: ['raw-fastq', 'illumina', 'treated'],
      metrics: { reads: qc.totalReads, bases: qc.totalBases, format: 'FASTQ' },
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'UploadIngest',
        toolVersion: '2.1',
        checksumSha256: computeSimpleHash(fastqContent),
        actor: 'user',
        actorName: 'Dr. Marcus Chen',
        recordedAt: '2026-12-21T10:15:00.000Z',
        immutable: true,
      },
    },
    {
      id: 'DS-002',
      projectId: 'PRJ-KRAS-01',
      type: 'dataset',
      label: 'DS-002_rnaseq_counts.csv',
      description: 'Synthetic demo gene-level count matrix across 3 DMSO control replicates and 3 sotorasib-resistant replicates (18 pathway genes + 102 background transcripts).',
      createdAt: '2026-12-21T11:02:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['count-matrix', 'csv', 'replicates-3v3', 'synthetic-fixture'],
      metrics: { genes: degEntries.length, replicates: '3 vs 3', format: 'CSV' },
      provenance: {
        sourceFile: 'DS-002_rnaseq_counts.csv',
        toolName: 'UploadIngest',
        toolVersion: '2.1',
        checksumSha256: computeSimpleHash(NSCLC_COUNTS_CSV),
        actor: 'user',
        actorName: 'Dr. Elena Vance',
        recordedAt: '2026-12-21T11:02:00.000Z',
        immutable: true,
      },
    },
    {
      id: 'TASK-001',
      projectId: 'PRJ-KRAS-01',
      type: 'task',
      label: 'FASTQ Quality Control (FastQC)',
      description: 'Evaluated per-base Phred quality distribution, GC composition, and adapter motif contamination.',
      createdAt: '2026-12-27T07:40:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['qc', 'pipeline-step-1'],
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'FastQC',
        toolVersion: '0.12.1',
        dockerImage: 'biocontainers/fastqc:v0.12.1_cv1',
        parameters: { min_phred: 30, adapter_check: true, threads: 4 },
        codeSnippet: 'fastqc --threads 4 --extract DS-001_nsclc_treated_R1.fastq',
        checksumSha256: computeSimpleHash('TASK-001-fastqc-0.12.1'),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:00.000Z',
        immutable: true,
      },
    },
    {
      id: 'TASK-002',
      projectId: 'PRJ-KRAS-01',
      type: 'task',
      label: 'K-mer Transcript Alignment (Salmon)',
      description: 'Pseudo-aligned QC reads (+ and - reverse-complement strands) against 18 curated GRCh38 reference transcripts using k=11 exact seeds.',
      createdAt: '2026-12-27T07:40:01.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['alignment', 'pipeline-step-2'],
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'Salmon-KmerAlign',
        toolVersion: '1.10.3',
        dockerImage: 'combinelab/salmon:1.10.3',
        parameters: { kmer_size: 11, min_hits: 2, reverse_complement: true },
        codeSnippet: 'salmon quant -k 11 -i grch38_panel -r DS-001_nsclc_treated_R1.fastq',
        checksumSha256: computeSimpleHash('TASK-002-salmon-1.10.3'),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:01.000Z',
        immutable: true,
      },
    },
    {
      id: 'TASK-003',
      projectId: 'PRJ-KRAS-01',
      type: 'task',
      label: 'Differential Expression (Exact-WelchT-BH)',
      description: 'Normalized replicate counts to CPM, estimated log2 fold-change, and computed exact Welch-Satterthwaite Student-t p-values with Benjamini-Hochberg FDR.',
      createdAt: '2026-12-27T07:40:02.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['quantification', 'pipeline-step-3'],
      provenance: {
        sourceFile: 'DS-002_rnaseq_counts.csv',
        toolName: 'Exact-WelchT-BH',
        toolVersion: '1.0.0',
        dockerImage: 'local/exact-welcht-bh:1.0.0',
        parameters: { lfc_threshold: 1.0, padj_threshold: 0.05, norm_method: 'CPM' },
        codeSnippet: 'welch_bh_deg --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
        checksumSha256: computeSimpleHash('TASK-003-exact-welcht-bh-1.0.0'),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:02.000Z',
        immutable: true,
      },
    },
    {
      id: 'RES-001',
      projectId: 'PRJ-KRAS-01',
      type: 'result',
      label: `QC Report: ${qc.verdict} (Q${qc.meanPhredQuality})`,
      description: `${qc.totalReads} reads evaluated. GC=${qc.gcPercent}%, Q30=${qc.q30Percent}%, adapter rate=${qc.adapterRatePercent}%.`,
      createdAt: '2026-12-27T07:40:01.000Z',
      createdBy: 'Bio-Research Engine',
      tags: ['qc-report', 'immutable'],
      metrics: {
        totalReads: qc.totalReads,
        meanPhred: qc.meanPhredQuality,
        gcPercent: qc.gcPercent,
        q30Percent: qc.q30Percent,
      },
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'FastQC',
        toolVersion: '0.12.1',
        codeSnippet: 'fastqc --threads 4 --extract DS-001_nsclc_treated_R1.fastq',
        checksumSha256: computeSimpleHash(JSON.stringify(qc)),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:01.000Z',
        immutable: true,
      },
    },
    {
      id: 'RES-002',
      projectId: 'PRJ-KRAS-01',
      type: 'result',
      label: `Alignment Summary (${alignment.mappingRatePercent}% mapped)`,
      description: `${alignment.uniquelyMappedReads} uniquely mapped reads across 18 GRCh38 curated target transcripts.`,
      createdAt: '2026-12-27T07:40:02.000Z',
      createdBy: 'Bio-Research Engine',
      tags: ['alignment-bam', 'immutable'],
      metrics: {
        mappingRate: alignment.mappingRatePercent,
        uniqueReads: alignment.uniquelyMappedReads,
        multiMapped: alignment.multiMappedReads,
      },
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'Salmon-KmerAlign',
        toolVersion: '1.10.3',
        codeSnippet: 'salmon quant -k 11 -i grch38_panel -r DS-001_nsclc_treated_R1.fastq',
        checksumSha256: computeSimpleHash(JSON.stringify(alignment.transcriptCounts)),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:02.000Z',
        immutable: true,
      },
    },
    {
      id: 'RES-003',
      projectId: 'PRJ-KRAS-01',
      type: 'result',
      label: `Differential Expression Matrix (${degRows.length} genes)`,
      description: `Top upregulated: ${degRows.find((r) => r.regulation === 'Up')?.gene ?? 'EGFR'} (log2FC=${degRows.find((r) => r.regulation === 'Up')?.log2FoldChange ?? 0}). Top downregulated: ${degRows.find((r) => r.regulation === 'Down')?.gene ?? 'DUSP6'} (log2FC=${degRows.find((r) => r.regulation === 'Down')?.log2FoldChange ?? 0}).`,
      createdAt: '2026-12-27T07:40:04.000Z',
      createdBy: 'Bio-Research Engine',
      tags: ['deg-table', 'immutable', 'volcano-source'],
      metrics: {
        genesTested: degRows.length,
        upRegulated: degRows.filter((r) => r.regulation === 'Up').length,
        downRegulated: degRows.filter((r) => r.regulation === 'Down').length,
      },
      epistemic: {
        status: 'VALID',
        reason: 'Matches primary Exact-WelchT-BH run on DS-002_rnaseq_counts.csv.',
        evaluatedAt: now,
        currentValue: 'welch_log2cpm',
      },
      provenance: {
        sourceFile: 'DS-002_rnaseq_counts.csv',
        parameters: { lfc_threshold: 1.0, padj_threshold: 0.05, stat_method: 'welch_log2cpm' },
        toolName: 'Exact-WelchT-BH',
        toolVersion: '1.1.0',
        codeSnippet: 'welch_bh_deg --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
        checksumSha256: computeSimpleHash(JSON.stringify(degRows.map((r) => [r.gene, r.log2FoldChange]))),
        actor: 'pipeline-runner',
        actorName: 'Bio-Research Engine',
        recordedAt: '2026-12-27T07:40:04.000Z',
        immutable: true,
      },
    },
    {
      id: 'PUB-001',
      projectId: 'PRJ-KRAS-01',
      type: 'publication',
      label: 'Xue et al., Nature 2020 — Rapid non-uniform adaptation to KRAS(G12C) inhibition',
      description: 'Demonstrates RTK-mediated feedback reactivation (including EGFR) following KRAS G12C blockade.',
      createdAt: '2026-12-22T14:20:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['literature', 'kras', 'nature'],
      doi: '10.1038/s41586-019-1884-x',
      pmid: '31915379',
      provenance: {
        sourceFile: 'PMID:31915379',
        toolName: 'PubMed Linker',
        toolVersion: '1.0',
        actor: 'user',
        actorName: 'Dr. Elena Vance',
        recordedAt: '2026-12-22T14:20:00.000Z',
        immutable: false,
      },
    },
    {
      id: 'PUB-002',
      projectId: 'PRJ-KRAS-01',
      type: 'publication',
      label: 'Awad et al., NEJM 2021 — Acquired Resistance to KRAS G12C Inhibition in Cancer',
      description: 'Characterizes RTK, MAPK, and cell-cycle transcriptional alterations in resistant NSCLC patient samples.',
      createdAt: '2026-12-22T14:22:00.000Z',
      createdBy: 'Dr. Marcus Chen',
      tags: ['literature', 'resistance', 'nejm'],
      doi: '10.1056/NEJMoa2105281',
      pmid: '34161704',
      provenance: {
        sourceFile: 'PMID:34161704',
        toolName: 'PubMed Linker',
        toolVersion: '1.0',
        actor: 'user',
        actorName: 'Dr. Marcus Chen',
        recordedAt: '2026-12-22T14:22:00.000Z',
        immutable: false,
      },
    },
    {
      id: 'CLM-001',
      projectId: 'PRJ-KRAS-01',
      type: 'claim',
      label: 'DUSP6 negative-feedback loss (log2FC < -1.0, padj <= 0.05)',
      description:
        'DUSP6 shows significant downregulation in sotorasib-resistant replicates [RES-003] [DS-002], consistent with RTK/MAPK feedback loss [PUB-001].',
      createdAt: '2026-12-27T07:50:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['causal-assertion', 'mapk'],
      assertion: { target: 'DUSP6', metric: 'log2FC', op: '<', value: -1.0, maxPadj: 0.05, direction: 'Down' },
      epistemic: evaluateClaimAssertion(
        { target: 'DUSP6', metric: 'log2FC', op: '<', value: -1.0, maxPadj: 0.05, direction: 'Down' },
        degRows,
        qc,
        'welch_log2cpm'
      ),
      provenance: {
        sourceFile: 'RES-003',
        toolName: 'Typed Claim Assertion',
        toolVersion: '1.0',
        actor: 'user',
        actorName: 'Dr. Elena Vance',
        recordedAt: '2026-12-27T07:50:00.000Z',
        immutable: false,
      },
    },
    {
      id: 'CLM-002',
      projectId: 'PRJ-KRAS-01',
      type: 'claim',
      label: 'EGFR upregulation exceeds 2-fold (log2FC > 1.0, padj <= 0.05)',
      description:
        'EGFR expression increases >2x across treated replicates [RES-003] [DS-002], supporting RTK bypass reactivation [PUB-001].',
      createdAt: '2026-12-27T07:52:00.000Z',
      createdBy: 'Dr. Marcus Chen',
      tags: ['causal-assertion', 'rtk'],
      assertion: { target: 'EGFR', metric: 'log2FC', op: '>', value: 1.0, maxPadj: 0.05, direction: 'Up' },
      epistemic: evaluateClaimAssertion(
        { target: 'EGFR', metric: 'log2FC', op: '>', value: 1.0, maxPadj: 0.05, direction: 'Up' },
        degRows,
        qc,
        'welch_log2cpm'
      ),
      provenance: {
        sourceFile: 'RES-003',
        toolName: 'Typed Claim Assertion',
        toolVersion: '1.0',
        actor: 'user',
        actorName: 'Dr. Marcus Chen',
        recordedAt: '2026-12-27T07:52:00.000Z',
        immutable: false,
      },
    },
  ];

  const edges: GraphEdge[] = [
    { id: 'EDGE-01', projectId: 'PRJ-KRAS-01', sourceId: 'DS-001', targetId: 'TASK-001', relation: 'USED', createdAt: now },
    { id: 'EDGE-02', projectId: 'PRJ-KRAS-01', sourceId: 'TASK-001', targetId: 'RES-001', relation: 'GENERATED', createdAt: now },
    { id: 'EDGE-03', projectId: 'PRJ-KRAS-01', sourceId: 'DS-001', targetId: 'TASK-002', relation: 'USED', createdAt: now },
    { id: 'EDGE-04', projectId: 'PRJ-KRAS-01', sourceId: 'TASK-002', targetId: 'RES-002', relation: 'GENERATED', createdAt: now },
    { id: 'EDGE-05', projectId: 'PRJ-KRAS-01', sourceId: 'DS-002', targetId: 'TASK-003', relation: 'USED', createdAt: now },
    { id: 'EDGE-06', projectId: 'PRJ-KRAS-01', sourceId: 'TASK-003', targetId: 'RES-003', relation: 'GENERATED', createdAt: now },
    { id: 'EDGE-07', projectId: 'PRJ-KRAS-01', sourceId: 'RES-003', targetId: 'CLM-001', relation: 'DERIVED_FROM', createdAt: now },
    { id: 'EDGE-08', projectId: 'PRJ-KRAS-01', sourceId: 'CLM-001', targetId: 'PUB-001', relation: 'CITED_BY', createdAt: now },
    { id: 'EDGE-09', projectId: 'PRJ-KRAS-01', sourceId: 'PRJ-KRAS-01', targetId: 'PUB-002', relation: 'CITED_BY', createdAt: now },
    { id: 'EDGE-10', projectId: 'PRJ-KRAS-01', sourceId: 'DS-001', targetId: 'PRJ-KRAS-01', relation: 'BELONGS_TO', createdAt: now },
    { id: 'EDGE-11', projectId: 'PRJ-KRAS-01', sourceId: 'DS-002', targetId: 'PRJ-KRAS-01', relation: 'BELONGS_TO', createdAt: now },
    { id: 'EDGE-12', projectId: 'PRJ-KRAS-01', sourceId: 'RES-003', targetId: 'CLM-002', relation: 'DERIVED_FROM', createdAt: now },
    { id: 'EDGE-13', projectId: 'PRJ-KRAS-01', sourceId: 'CLM-002', targetId: 'PUB-001', relation: 'CITED_BY', createdAt: now },
  ];

  const notebookCells: NotebookCell[] = [
    {
      id: 'CELL-001',
      title: 'Compute Library-Normalized CPM & Log2FC in Python (Pyodide)',
      language: 'python',
      runtime: 'pyodide-wasm',
      code: `import pandas as pd\nimport numpy as np\n\ndf = bio_os.get_dataset("DS-002")\nctrl_cols = [c for c in df.columns if c.startswith("ctrl_")]\ntrt_cols = [c for c in df.columns if c.startswith("trt_")]\n\n# Normalize raw counts to CPM\nfor col in ctrl_cols + trt_cols:\n    df[f"{col}_cpm"] = df[col] / df[col].sum() * 1e6\n\ndf["ctrl_mean_cpm"] = df[[f"{c}_cpm" for c in ctrl_cols]].mean(axis=1)\ndf["trt_mean_cpm"] = df[[f"{c}_cpm" for c in trt_cols]].mean(axis=1)\ndf["log2FC"] = np.log2((df["trt_mean_cpm"] + 1) / (df["ctrl_mean_cpm"] + 1))\n\ntop = df.reindex(df["log2FC"].abs().sort_values(ascending=False).index).head(8)\nprint(f"Loaded {len(df)} genes from DS-002 | Top hit: {top.iloc[0]['gene']} (log2FC={top.iloc[0]['log2FC']:.3f})")\nbio_os.log_result("Pyodide CPM Verification", {"genes": int(len(df)), "top_gene": str(top.iloc[0]["gene"])}, top[["gene", "pathway", "ctrl_mean_cpm", "trt_mean_cpm", "log2FC"]].round(2))\ntop[["gene", "pathway", "log2FC"]].round(3)`,
      status: 'ran',
      lastRunAt: '2026-12-27T07:55:00.000Z',
      lastRunBy: 'Dr. Elena Vance',
      stdout: `Pre-computed fixture snapshot (click "Run Cell" to execute live in Pyodide Python WASM)\nLoaded ${degRows.length} genes from [DS-002]\nSignificant DEGs (Welch log2-CPM, |log2FC| >= 1.0, padj <= 0.05): ${degRows.filter((r) => r.regulation !== 'NS').length} (Up: ${degRows.filter((r) => r.regulation === 'Up').length}, Down: ${degRows.filter((r) => r.regulation === 'Down').length})`,
      table: {
        columns: ['Gene', 'Pathway', 'log2FC', 'padj', 'Robustness'],
        rows: degRows.slice(0, 6).map((r) => [
          r.gene,
          r.pathway,
          r.log2FoldChange.toFixed(3),
          r.padj.toExponential(2),
          r.robustness ?? 'Robust',
        ]),
      },
      chartKind: 'expression',
    },
    {
      id: 'CELL-002',
      title: 'Plot Distribution of Log2 Fold Changes (matplotlib)',
      language: 'python',
      runtime: 'pyodide-wasm',
      code: `import numpy as np\nimport matplotlib.pyplot as plt\n\ndf = bio_os.get_dataset("DS-002")\nctrl_cols = [c for c in df.columns if c.startswith("ctrl_")]\ntrt_cols = [c for c in df.columns if c.startswith("trt_")]\nctrl_cpm = df[ctrl_cols].div(df[ctrl_cols].sum(axis=0), axis=1) * 1e6\ntrt_cpm = df[trt_cols].div(df[trt_cols].sum(axis=0), axis=1) * 1e6\nlfc = np.log2((trt_cpm.mean(axis=1) + 1) / (ctrl_cpm.mean(axis=1) + 1))\n\nfig, ax = plt.subplots(figsize=(6.4, 3.0), dpi=120)\nax.hist(lfc, bins=24, color="#1B3F6E", edgecolor="#FFFEFC", alpha=0.92)\nax.axvline(-1.0, color="#115E49", linestyle="--", linewidth=1)\nax.axvline(1.0, color="#1B3F6E", linestyle="--", linewidth=1)\nax.set_title("Distribution of log2FC across DS-002 (n=120 fixture genes)")\nax.set_xlabel("log2 Fold Change (Treated / Control)")\nax.set_ylabel("Gene Count")\nplt.tight_layout()\nbio_os.emit_figure(fig)\nprint(f"Plotted {len(lfc)} genes | |log2FC| >= 1.0 count: {int((lfc.abs() >= 1.0).sum())}")`,
      status: 'idle',
      stdout: '',
      chartKind: 'none',
    },
  ];

  const activityLog: ActivityEvent[] = [
    {
      id: 'ACT-001',
      projectId: 'PRJ-KRAS-01',
      timestamp: '2026-12-27T07:40:04.000Z',
      actorName: 'Bio-Research Engine',
      actorType: 'pipeline-runner',
      action: 'Completed 3-step RNA-seq run RUN-001 (QC → Align → Quantify)',
      targetNodeId: 'RES-003',
    },
    {
      id: 'ACT-002',
      projectId: 'PRJ-KRAS-01',
      timestamp: '2026-12-27T07:50:00.000Z',
      actorName: 'Dr. Elena Vance',
      actorType: 'user',
      action: 'Recorded evidence-backed claim CLM-001 citing [RES-003] and [PUB-001]',
      targetNodeId: 'CLM-001',
    },
    {
      id: 'ACT-003',
      projectId: 'PRJ-KRAS-01',
      timestamp: '2026-12-27T07:55:00.000Z',
      actorName: 'Dr. Marcus Chen',
      actorType: 'user',
      action: 'Joined workspace review and linked NEJM resistance citation [PUB-002]',
      targetNodeId: 'PUB-002',
    },
  ];

  const primaryProject: ResearchProject = {
    id: 'PRJ-KRAS-01',
    title: 'KRAS G12C Inhibitor Resistance in NSCLC',
    shortCode: 'NSCLC-G12C',
    researchQuestion:
      'Which compensatory signaling pathways are transcriptionally upregulated following sustained KRAS G12C inhibition in NSCLC organoids?',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'Targeted Bulk RNA-seq Fixture (Single-end QC + 3v3 counts)',
    isDemoFixture: true,
    statMethod: 'welch_log2cpm',
    excludedReplicates: [],
    goals: [
      'Validate sequencing read quality (mean Phred >= 30, adapter rate < 5%)',
      'Quantify differential expression across MAPK, PI3K/AKT, and cell-cycle pathways',
      'Trace every claim and figure back to immutable raw data and exact tool versions',
    ],
    tags: ['oncology', 'rna-seq', 'kras-g12c', 'sotorasib', 'synthetic-fixture'],
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: now,
    ownerId: 'usr-elena',
    inviteToken: 'inv-nsclc-2026-kras',
    collaborators: [
      {
        userId: 'usr-elena',
        name: 'Dr. Elena Vance',
        email: 'elena.vance@biolab.org',
        role: 'Lead Investigator',
        avatarUrl: '/src/assets/images/portrait_elena_archival_1798479798919.jpg',
        joinedAt: '2026-12-20T09:00:00.000Z',
        lastActiveAt: now,
      },
      {
        userId: 'usr-marcus',
        name: 'Dr. Marcus Chen',
        email: 'marcus.chen@biolab.org',
        role: 'Computational Biologist',
        avatarUrl: '/src/assets/images/portrait_marcus_archival_1798479798333.jpg',
        joinedAt: '2026-12-21T08:30:00.000Z',
        lastActiveAt: '2026-12-27T07:55:00.000Z',
      },
    ],
    datasets: [
      {
        id: 'DS-001',
        name: 'DS-001_nsclc_treated_R1.fastq',
        format: 'fastq',
        sizeBytes: fastqContent.length,
        uploadedAt: '2026-12-21T10:15:00.000Z',
        uploadedBy: 'Dr. Marcus Chen',
        checksumSha256: computeSimpleHash(fastqContent),
        contentPreview: fastqContent.split('\n').slice(0, 8).join('\n'),
        rawContent: fastqContent,
        description: '48 single-end Illumina synthetic QC fixture reads (demo only).',
        isSyntheticFixture: true,
      },
      {
        id: 'DS-002',
        name: 'DS-002_rnaseq_counts.csv',
        format: 'csv',
        sizeBytes: NSCLC_COUNTS_CSV.length,
        uploadedAt: '2026-12-21T11:02:00.000Z',
        uploadedBy: 'Dr. Elena Vance',
        checksumSha256: computeSimpleHash(NSCLC_COUNTS_CSV),
        contentPreview: NSCLC_COUNTS_CSV.split('\n').slice(0, 7).join('\n'),
        rawContent: NSCLC_COUNTS_CSV,
        description: `Synthetic demo count matrix (${degEntries.length} genes: 18 pathway targets + 102 background transcripts × 3v3 replicates).`,
        isSyntheticFixture: true,
      },
    ],
    pipelines: [pipelineDef],
    pipelineRuns: [initialRun],
    nodes,
    edges,
    notebookCells,
    degResults: degRows,
    discardedBranches: [
      {
        id: 'NR-001',
        projectId: 'PRJ-KRAS-01',
        kind: 'rejected_branch',
        title: 'Discarded Branch: Strict |log2FC| >= 2.5 + q >= 38 filter',
        rationale:
          'Aggressive cutoff excluded key G1/S checkpoint signals (MYC, CCND1, CDK4) and failed sensitivity review. Retained |log2FC| >= 1.0, min_phred >= 30 baseline.',
        parameters: { min_phred: 38, lfc_threshold: 2.5, padj_threshold: 0.01 },
        evidenceIds: ['DS-002', 'RES-003'],
        archivedAt: '2026-12-26T16:40:00.000Z',
        archivedBy: 'Dr. Marcus Chen',
      },
    ],
    activityLog,
    chatHistory: [],
  };

  // Secondary project: BixBench-style benchmark validation project
  const sDeg = runDifferentialQuantification(parseCountMatrixCsv(SPLICING_COUNTS_CSV), {
    lfcThreshold: 0.9,
    padjThreshold: 0.05,
    sourceDatasetId: 'DS-102',
    resultNodeId: 'RES-101',
    taskNodeId: 'TASK-101',
  });
  const sFastq = generateSampleFastq(24);
  const sSteps: PipelineStepDef[] = [
    {
      id: 'step_qc',
      name: 'FASTQ QC Benchmark',
      tool: 'FastQC',
      version: '0.12.1',
      dockerImage: 'biocontainers/fastqc:v0.12.1_cv1',
      inputDatasetId: 'DS-101',
      outputName: 'bixbench_qc.json',
      parameters: { min_phred: 30, adapter_check: true },
      commandTemplate: 'fastqc DS-101_bixbench_sample.fastq',
    },
    {
      id: 'step_align',
      name: 'Reference K-mer Mapping',
      tool: 'Salmon-KmerAlign',
      version: '1.10.3',
      dockerImage: 'combinelab/salmon:1.10.3',
      inputDatasetId: 'DS-101',
      outputName: 'bixbench_align.bam',
      parameters: { kmer_size: 11, min_hits: 2, reverse_complement: true },
      commandTemplate: 'salmon quant -k 11 -r DS-101_bixbench_sample.fastq',
    },
    {
      id: 'step_quant',
      name: 'Benchmark DEG Reproduction',
      tool: 'Exact-WelchT-BH',
      version: '1.0.0',
      dockerImage: 'local/exact-welcht-bh:1.0.0',
      inputDatasetId: 'DS-102',
      outputName: 'bixbench_deg.tsv',
      parameters: { lfc_threshold: 0.9, padj_threshold: 0.05 },
      commandTemplate: 'welch_bh_deg --counts DS-102_dna_repair_counts.csv',
    },
  ];

  const secondaryProject: ResearchProject = {
    id: 'PRJ-BIX-02',
    title: 'DNA Repair Checkpoint Reproducibility Benchmark',
    shortCode: 'BIX-DDR-02',
    researchQuestion:
      'Can the Bio-Research OS pipeline deterministically reproduce BRCA1/CDKN1A differential expression ratios from a curated checkpoint count matrix?',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'RNA-seq Benchmark Cohort (Synthetic Fixture)',
    isDemoFixture: true,
    statMethod: 'welch_log2cpm',
    excludedReplicates: [],
    goals: [
      'Reproduce reference log2 fold changes within deterministic tolerances',
      'Verify parent task lineage and SHA-256 integrity across runs',
    ],
    tags: ['benchmark', 'bixbench', 'dna-repair'],
    createdAt: '2026-12-24T12:00:00.000Z',
    updatedAt: '2026-12-26T16:10:00.000Z',
    ownerId: 'usr-elena',
    inviteToken: 'inv-bix-2026-ddr',
    collaborators: [primaryProject.collaborators[0]],
    datasets: [
      {
        id: 'DS-101',
        name: 'DS-101_bixbench_sample.fastq',
        format: 'fastq',
        sizeBytes: sFastq.length,
        uploadedAt: '2026-12-24T12:05:00.000Z',
        uploadedBy: 'Dr. Elena Vance',
        checksumSha256: computeSimpleHash(sFastq),
        contentPreview: sFastq.split('\n').slice(0, 8).join('\n'),
        rawContent: sFastq,
        description: '24-read FASTQ validation subset for reproducible benchmark execution.',
      },
      {
        id: 'DS-102',
        name: 'DS-102_dna_repair_counts.csv',
        format: 'csv',
        sizeBytes: SPLICING_COUNTS_CSV.length,
        uploadedAt: '2026-12-24T12:08:00.000Z',
        uploadedBy: 'Dr. Elena Vance',
        checksumSha256: computeSimpleHash(SPLICING_COUNTS_CSV),
        contentPreview: SPLICING_COUNTS_CSV.split('\n').slice(0, 7).join('\n'),
        rawContent: SPLICING_COUNTS_CSV,
        description: 'DNA damage response count matrix (10 genes × 3v3 replicates).',
      },
    ],
    pipelines: [
      {
        id: 'PIPE-101',
        name: 'DNA Repair Benchmark Workflow',
        description: 'Three-step benchmark reproducing FastQC → Salmon → Exact-WelchT-BH outputs.',
        steps: sSteps,
        yaml: serializePipelineYaml('DNA Repair Benchmark Workflow', sSteps),
        updatedAt: '2026-12-24T12:10:00.000Z',
        updatedBy: 'Dr. Elena Vance',
      },
    ],
    pipelineRuns: [],
    nodes: [
      {
        id: 'PRJ-BIX-02',
        projectId: 'PRJ-BIX-02',
        type: 'project',
        label: 'DNA Repair Checkpoint Reproducibility Benchmark',
        description: 'BixBench-style validation project verifying deterministic differential expression.',
        createdAt: '2026-12-24T12:00:00.000Z',
        createdBy: 'Dr. Elena Vance',
        tags: ['benchmark', 'bixbench'],
        provenance: {
          actor: 'user',
          actorName: 'Dr. Elena Vance',
          recordedAt: '2026-12-24T12:00:00.000Z',
          immutable: true,
        },
      },
      {
        id: 'DS-101',
        projectId: 'PRJ-BIX-02',
        type: 'dataset',
        label: 'DS-101_bixbench_sample.fastq',
        description: '24-read Illumina validation FASTQ.',
        createdAt: '2026-12-24T12:05:00.000Z',
        createdBy: 'Dr. Elena Vance',
        tags: ['fastq', 'benchmark'],
        provenance: {
          sourceFile: 'DS-101_bixbench_sample.fastq',
          checksumSha256: computeSimpleHash(sFastq),
          actor: 'user',
          actorName: 'Dr. Elena Vance',
          recordedAt: '2026-12-24T12:05:00.000Z',
          immutable: true,
        },
      },
      {
        id: 'DS-102',
        projectId: 'PRJ-BIX-02',
        type: 'dataset',
        label: 'DS-102_dna_repair_counts.csv',
        description: 'Curated DNA repair count matrix.',
        createdAt: '2026-12-24T12:08:00.000Z',
        createdBy: 'Dr. Elena Vance',
        tags: ['csv', 'benchmark'],
        provenance: {
          sourceFile: 'DS-102_dna_repair_counts.csv',
          checksumSha256: computeSimpleHash(SPLICING_COUNTS_CSV),
          actor: 'user',
          actorName: 'Dr. Elena Vance',
          recordedAt: '2026-12-24T12:08:00.000Z',
          immutable: true,
        },
      },
      {
        id: 'TASK-101',
        projectId: 'PRJ-BIX-02',
        type: 'task',
        label: 'Baseline DEG Calculation',
        description: 'Initial reference run on DNA repair count matrix.',
        createdAt: '2026-12-24T12:12:00.000Z',
        createdBy: 'Bio-Research Engine',
        tags: ['benchmark', 'quant'],
        provenance: {
          sourceFile: 'DS-102_dna_repair_counts.csv',
          toolName: 'Exact-WelchT-BH',
          toolVersion: '1.0.0',
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: '2026-12-24T12:12:00.000Z',
          immutable: true,
        },
      },
      {
        id: 'RES-101',
        projectId: 'PRJ-BIX-02',
        type: 'result',
        label: 'Benchmark DEG Table (10 genes)',
        description: `CDKN1A upregulated (log2FC=${sDeg.find((r) => r.gene === 'CDKN1A')?.log2FoldChange ?? 0}); BRCA1 downregulated.`,
        createdAt: '2026-12-24T12:12:01.000Z',
        createdBy: 'Bio-Research Engine',
        tags: ['deg', 'immutable'],
        provenance: {
          sourceFile: 'DS-102_dna_repair_counts.csv',
          toolName: 'Exact-WelchT-BH',
          toolVersion: '1.0.0',
          checksumSha256: computeSimpleHash(JSON.stringify(sDeg.map((r) => r.gene))),
          actor: 'pipeline-runner',
          actorName: 'Bio-Research Engine',
          recordedAt: '2026-12-24T12:12:01.000Z',
          immutable: true,
        },
      },
    ],
    edges: [
      { id: 'EDGE-101', projectId: 'PRJ-BIX-02', sourceId: 'DS-102', targetId: 'TASK-101', relation: 'USED', createdAt: now },
      { id: 'EDGE-102', projectId: 'PRJ-BIX-02', sourceId: 'TASK-101', targetId: 'RES-101', relation: 'GENERATED', createdAt: now },
    ],
    notebookCells: [
      {
        id: 'CELL-101',
        title: 'Reproduce Top DDR Checkpoint Genes',
        language: 'python',
        code: `deg = filter_deg(lfc=0.9, padj=0.05)\ntop_genes(n=5)`,
        status: 'idle',
        stdout: '',
        chartKind: 'none',
      },
    ],
    degResults: sDeg,
    discardedBranches: [],
    activityLog: [
      {
        id: 'ACT-101',
        projectId: 'PRJ-BIX-02',
        timestamp: '2026-12-24T12:12:01.000Z',
        actorName: 'Bio-Research Engine',
        actorType: 'pipeline-runner',
        action: 'Registered benchmark baseline result RES-101',
        targetNodeId: 'RES-101',
      },
    ],
    chatHistory: [],
  };

  return [primaryProject, secondaryProject];
}
