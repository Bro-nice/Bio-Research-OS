import {
  REFERENCE_TRANSCRIPTOME,
  computeSimpleHash,
  parseCountMatrixCsv,
  runDifferentialQuantification,
  runFastqQc,
  runPseudoAlignment,
  serializePipelineYaml,
} from './bioinformatics';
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
ACTB,chr7,Housekeeping,1620,1595,1644,1608,1588,1632`;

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
      parameters: { min_phred: 28, adapter_check: true, threads: 4 },
      commandTemplate: 'fastqc --threads 4 --extract DS-001_nsclc_treated_R1.fastq',
    },
    {
      id: 'step_align',
      name: 'K-mer Transcript Alignment',
      tool: 'Salmon-KmerAlign',
      version: '1.10.3',
      dockerImage: 'combinelab/salmon:1.10.3',
      inputDatasetId: 'DS-001',
      outputName: 'transcript_alignments.bam',
      parameters: { kmer_size: 11, min_hits: 2, strand_specific: false },
      commandTemplate: 'salmon quant -k 11 -i grch38_panel -r DS-001_nsclc_treated_R1.fastq',
    },
    {
      id: 'step_quant',
      name: 'Differential Expression Quantification',
      tool: 'DESeq2-WelchBH',
      version: '1.42.0',
      dockerImage: 'bioconductor/deseq2:1.42.0',
      inputDatasetId: 'DS-002',
      outputName: 'deg_results_fdr05.tsv',
      parameters: { lfc_threshold: 1.0, padj_threshold: 0.05, norm_method: 'CPM' },
      commandTemplate: 'Rscript run_deg.R --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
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
        tool: 'DESeq2-WelchBH',
        version: '1.42.0',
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
          `[DESeq2-WelchBH 1.42.0] Loaded 18 genes x 6 replicates from DS-002_rnaseq_counts.csv`,
          `[DESeq2-WelchBH 1.42.0] Applied CPM normalization + Benjamini-Hochberg FDR adjustment`,
          `[DESeq2-WelchBH 1.42.0] Found ${degRows.filter((r) => r.regulation === 'Up').length} upregulated and ${degRows.filter((r) => r.regulation === 'Down').length} downregulated DEGs`,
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
      description: 'Raw gene-level count matrix across 3 DMSO control replicates and 3 sotorasib-resistant replicates (18 target + housekeeping genes).',
      createdAt: '2026-12-21T11:02:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['count-matrix', 'csv', 'replicates-3v3'],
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
        parameters: { min_phred: 28, adapter_check: true, threads: 4 },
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
      description: 'Pseudo-aligned QC reads against 18 curated GRCh38 reference transcripts using k=11 exact seeds.',
      createdAt: '2026-12-27T07:40:01.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['alignment', 'pipeline-step-2'],
      provenance: {
        sourceFile: 'DS-001_nsclc_treated_R1.fastq',
        toolName: 'Salmon-KmerAlign',
        toolVersion: '1.10.3',
        dockerImage: 'combinelab/salmon:1.10.3',
        parameters: { kmer_size: 11, min_hits: 2 },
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
      label: 'Differential Expression (DESeq2-WelchBH)',
      description: 'Normalized replicate counts to CPM, estimated log2 fold-change, and computed Benjamini-Hochberg adjusted FDR.',
      createdAt: '2026-12-27T07:40:02.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['quantification', 'pipeline-step-3'],
      provenance: {
        sourceFile: 'DS-002_rnaseq_counts.csv',
        toolName: 'DESeq2-WelchBH',
        toolVersion: '1.42.0',
        dockerImage: 'bioconductor/deseq2:1.42.0',
        parameters: { lfc_threshold: 1.0, padj_threshold: 0.05, norm_method: 'CPM' },
        codeSnippet: 'Rscript run_deg.R --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
        checksumSha256: computeSimpleHash('TASK-003-deseq2-1.42.0'),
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
      label: 'Differential Expression Matrix (18 genes)',
      description: `Top upregulated: ${degRows.find((r) => r.regulation === 'Up')?.gene ?? 'EGFR'} (log2FC=${degRows.find((r) => r.regulation === 'Up')?.log2FoldChange ?? 0}). Top downregulated: ${degRows.find((r) => r.regulation === 'Down')?.gene ?? 'DUSP6'} (log2FC=${degRows.find((r) => r.regulation === 'Down')?.log2FoldChange ?? 0}).`,
      createdAt: '2026-12-27T07:40:04.000Z',
      createdBy: 'Bio-Research Engine',
      tags: ['deg-table', 'immutable', 'volcano-source'],
      metrics: {
        genesTested: degRows.length,
        upRegulated: degRows.filter((r) => r.regulation === 'Up').length,
        downRegulated: degRows.filter((r) => r.regulation === 'Down').length,
      },
      provenance: {
        sourceFile: 'DS-002_rnaseq_counts.csv',
        parameters: { lfc_threshold: 1.0, padj_threshold: 0.05 },
        toolName: 'DESeq2-WelchBH',
        toolVersion: '1.42.0',
        codeSnippet: 'Rscript run_deg.R --counts DS-002_rnaseq_counts.csv --fdr 0.05 --lfc 1.0',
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
      label: 'RTK/MAPK rebound drives EGFR upregulation in treated replicates',
      description:
        'EGFR, IL6, and MYC show statistically significant upregulation alongside DUSP6/SPRY4 negative-feedback loss in sotorasib-resistant replicates [RES-003] [DS-002], consistent with RTK bypass literature [PUB-001].',
      createdAt: '2026-12-27T07:50:00.000Z',
      createdBy: 'Dr. Elena Vance',
      tags: ['hypothesis-supported', 'mapk'],
      provenance: {
        sourceFile: 'RES-003',
        toolName: 'Manual Evidence Review',
        toolVersion: '1.0',
        actor: 'user',
        actorName: 'Dr. Elena Vance',
        recordedAt: '2026-12-27T07:50:00.000Z',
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
  ];

  const notebookCells: NotebookCell[] = [
    {
      id: 'CELL-001',
      title: 'Inspect Top Differentially Expressed Genes',
      language: 'python',
      code: `# Filter significant DEGs (|log2FC| >= 1.0, padj <= 0.05) and write result to Knowledge Graph\nimport pandas as pd\ndeg = filter_deg(lfc=1.0, padj=0.05)\ntop_genes(n=6)`,
      status: 'ran',
      lastRunAt: '2026-12-27T07:55:00.000Z',
      lastRunBy: 'Dr. Elena Vance',
      stdout: `Loaded 18 genes from [DS-002]\nApplied filter: |log2FoldChange| >= 1 and padj <= 0.05\nSignificant DEGs: 10\nReady to inspect or re-run with stricter cutoffs.`,
      table: {
        columns: ['Gene', 'Pathway', 'log2FC', 'padj', 'Direction'],
        rows: degRows.slice(0, 6).map((r) => [
          r.gene,
          r.pathway,
          r.log2FoldChange.toFixed(3),
          r.padj.toExponential(2),
          r.regulation,
        ]),
      },
      chartKind: 'expression',
    },
    {
      id: 'CELL-002',
      title: 'Verify FASTQ QC Summary & Read Length',
      language: 'python',
      code: `# Summarize FastQC output stored in the active pipeline run\nqc_summary()`,
      status: 'idle',
      stdout: '',
      chartKind: 'none',
    },
    {
      id: 'CELL-003',
      title: 'Compute GC Content for KRAS Exon 2 Amplicon',
      language: 'python',
      code: `# Biopython-compatible nucleotide composition check\ncompute_gc("ATGACTGAATATAAACTTGTGGTAGTTGGAGCTGGTGGCGTAGGCAAGAG")`,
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
    assay: 'Bulk RNA-seq (Paired 3v3)',
    goals: [
      'Validate sequencing read quality (mean Phred >= 30, adapter rate < 5%)',
      'Quantify differential expression across MAPK, PI3K/AKT, and cell-cycle pathways',
      'Trace every claim and figure back to immutable raw data and exact tool versions',
    ],
    tags: ['oncology', 'rna-seq', 'kras-g12c', 'sotorasib'],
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
        avatarUrl: '/src/assets/images/avatar_researcher_elena_1798361624664.jpg',
        joinedAt: '2026-12-20T09:00:00.000Z',
        lastActiveAt: now,
      },
      {
        userId: 'usr-marcus',
        name: 'Dr. Marcus Chen',
        email: 'marcus.chen@biolab.org',
        role: 'Computational Biologist',
        avatarUrl: '/src/assets/images/avatar_researcher_marcus_1798361626508.jpg',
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
        description: '48 single-end Illumina QC sample reads from sotorasib-treated H358 NSCLC organoid.',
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
        description: 'Gene-level raw count matrix (18 genes × 3 control / 3 treated replicates).',
      },
    ],
    pipelines: [pipelineDef],
    pipelineRuns: [initialRun],
    nodes,
    edges,
    notebookCells,
    degResults: degRows,
    activityLog,
    chatHistory: [
      {
        id: 'MSG-WELCOME',
        role: 'assistant',
        authorName: 'Bio-Research Co-Pilot',
        timestamp: now,
        confidence: 'High',
        content: `Ready to analyze **KRAS G12C Inhibitor Resistance in NSCLC** [PRJ-KRAS-01]. Current workspace holds 2 immutable datasets [DS-001] [DS-002], 3 completed pipeline results [RES-001] [RES-002] [RES-003], and 2 linked publications [PUB-001] [PUB-002]. Ask about top differentially expressed genes, pipeline quality, or lineage verification.`,
        citations: [
          { id: 'DS-001', kind: 'dataset', label: 'DS-001_nsclc_treated_R1.fastq', detail: `${qc.totalReads} reads` },
          { id: 'RES-003', kind: 'result', label: 'Differential Expression Matrix', detail: `${degRows.length} genes` },
          { id: 'PUB-001', kind: 'publication', label: 'Xue et al., Nature 2020', detail: 'PMID:31915379' },
        ],
      },
    ],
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
      parameters: { min_phred: 28, adapter_check: true },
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
      parameters: { kmer_size: 11, min_hits: 2 },
      commandTemplate: 'salmon quant -k 11 -r DS-101_bixbench_sample.fastq',
    },
    {
      id: 'step_quant',
      name: 'Benchmark DEG Reproduction',
      tool: 'DESeq2-WelchBH',
      version: '1.42.0',
      dockerImage: 'bioconductor/deseq2:1.42.0',
      inputDatasetId: 'DS-102',
      outputName: 'bixbench_deg.tsv',
      parameters: { lfc_threshold: 0.9, padj_threshold: 0.05 },
      commandTemplate: 'Rscript run_deg.R --counts DS-102_dna_repair_counts.csv',
    },
  ];

  const secondaryProject: ResearchProject = {
    id: 'PRJ-BIX-02',
    title: 'DNA Repair Checkpoint Reproducibility Benchmark',
    shortCode: 'BIX-DDR-02',
    researchQuestion:
      'Can the Bio-Research OS pipeline deterministically reproduce BRCA1/CDKN1A differential expression ratios from a curated checkpoint count matrix?',
    organism: 'Homo sapiens (GRCh38)',
    assay: 'RNA-seq Benchmark Cohort',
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
        description: 'Three-step benchmark reproducing FastQC → Salmon → DESeq2-WelchBH outputs.',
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
          toolName: 'DESeq2-WelchBH',
          toolVersion: '1.42.0',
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
          toolName: 'DESeq2-WelchBH',
          toolVersion: '1.42.0',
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
