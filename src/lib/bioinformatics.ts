import type {
  AlignmentMetrics,
  DifferentialExpressionRow,
  FastqQcMetrics,
  PipelineStepDef,
} from './types';

export interface ReferenceTranscript {
  gene: string;
  chromosome: string;
  pathway: string;
  sequence: string;
}

export const REFERENCE_TRANSCRIPTOME: ReferenceTranscript[] = [
  {
    gene: 'EGFR',
    chromosome: 'chr7',
    pathway: 'RTK/MAPK Reactivation',
    sequence: 'ATGAGGCCTGAACTGGCTTACCGTGACCGGAAGCAGCTTCGGATCACGGT',
  },
  {
    gene: 'MYC',
    chromosome: 'chr8',
    pathway: 'Cell Cycle / Transcription',
    sequence: 'CTAGCTTCGGAACCGGTTAACTGGAACCAGCTGCTACGGATCTTACCGGA',
  },
  {
    gene: 'CCND1',
    chromosome: 'chr11',
    pathway: 'G1/S Checkpoint',
    sequence: 'GGATCCGTTACGAACTGGCTAGCTTACCGGACTTGCAAGCTTAGGTACCA',
  },
  {
    gene: 'CDK4',
    chromosome: 'chr12',
    pathway: 'G1/S Checkpoint',
    sequence: 'TACCGGACCTTGAAGGCTTACCTGGAACCGTTAGCTGACCTGGATTCGAA',
  },
  {
    gene: 'CDKN1A',
    chromosome: 'chr6',
    pathway: 'p53 Stress Response',
    sequence: 'CGATTCGGAACTGGCTACCTGGAACCTTACGGAATCGGTTACCTAGCGTA',
  },
  {
    gene: 'TP53',
    chromosome: 'chr17',
    pathway: 'DNA Damage / Apoptosis',
    sequence: 'GCTACCTGGATCCGAACTTAGGCCATTCCGTAACTGGCAATGCTTACGTC',
  },
  {
    gene: 'DUSP6',
    chromosome: 'chr12',
    pathway: 'MAPK Negative Feedback',
    sequence: 'TTACGGAACCGGTTAGCTGACCTAGGTTACCGAACTGGCCAGTACGTTCA',
  },
  {
    gene: 'SPRY4',
    chromosome: 'chr5',
    pathway: 'ERK Feedback',
    sequence: 'AACCGGTTAGCTTCCGATACCTAGGCTGGAACCTTGGCAATCGGTACCAA',
  },
  {
    gene: 'VEGFA',
    chromosome: 'chr6',
    pathway: 'Angiogenesis',
    sequence: 'GGCCAATTCCGGTTAGCTTACCGGACTTGGAACCTTAGCCATGGTACCGA',
  },
  {
    gene: 'IL6',
    chromosome: 'chr7',
    pathway: 'JAK/STAT Cytokine',
    sequence: 'CCGGTTACCGAACTTGGAAGGCTACCTGGAACCAGTTACGGATCTTGGAA',
  },
  {
    gene: 'STAT3',
    chromosome: 'chr17',
    pathway: 'JAK/STAT Signaling',
    sequence: 'GTACCGGAAACTTGGCCATTCGGAACCTGATTGGCCATAGCTTACCGTTA',
  },
  {
    gene: 'AKT1',
    chromosome: 'chr14',
    pathway: 'PI3K/AKT Survival',
    sequence: 'ATGGCCAGTTCCGGAACTTGCAATTCGGAACCTTGGCCAGTTTACCGGAA',
  },
  {
    gene: 'KRAS',
    chromosome: 'chr12',
    pathway: 'RAS/RAF/MEK/ERK',
    sequence: 'ATGACTGAATATAAACTTGTGGTAGTTGGAGCTGGTGGCGTAGGCAAGAG',
  },
  {
    gene: 'PTEN',
    chromosome: 'chr10',
    pathway: 'PI3K Negative Regulator',
    sequence: 'TTGCCAATGGAACCTTGGCCAGCTTACCGGATTGCAAGGTTCCGTAAGCA',
  },
  {
    gene: 'BRCA1',
    chromosome: 'chr17',
    pathway: 'Homologous Recombination',
    sequence: 'CCTGGAAGCTTACCGTAAGCTTGGCCAATCGGTTACCTGGAACCTTAGCT',
  },
  {
    gene: 'MKI67',
    chromosome: 'chr10',
    pathway: 'Proliferation',
    sequence: 'GGAACCTTCCGGTTAGCTTAACCGGTTGCAAGCTTAGGTACCGGACTAGC',
  },
  {
    gene: 'GAPDH',
    chromosome: 'chr12',
    pathway: 'Housekeeping',
    sequence: 'AGCCACATCGCTCAGACACCATGGGGAAGGTGAAGGTCGGAGTCAACGGA',
  },
  {
    gene: 'ACTB',
    chromosome: 'chr7',
    pathway: 'Housekeeping',
    sequence: 'ATGGATGATGATATCGCCGCGCTCGTCGTCGACAACGGCTCCGGCATGTG',
  },
];

const ADAPTER_MOTIF = 'AGATCGGAAGAGC';

export interface ParsedFastqRead {
  header: string;
  sequence: string;
  quality: string;
}

export function parseFastqReads(rawFastq: string): ParsedFastqRead[] {
  const lines = rawFastq
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const reads: ParsedFastqRead[] = [];
  for (let i = 0; i + 3 < lines.length; i += 4) {
    if (lines[i].startsWith('@') && lines[i + 2].startsWith('+')) {
      reads.push({
        header: lines[i].slice(1),
        sequence: lines[i + 1].toUpperCase(),
        quality: lines[i + 3],
      });
    }
  }
  return reads;
}

export function runFastqQc(rawFastq: string): FastqQcMetrics {
  const reads = parseFastqReads(rawFastq);
  if (reads.length === 0) {
    throw new Error('No valid FASTQ records found. Expected 4-line @header/seq/+/qual blocks.');
  }

  let totalBases = 0;
  let gcCount = 0;
  let qualitySum = 0;
  let q30Count = 0;
  let adapterHits = 0;
  let maxLen = 0;

  for (const r of reads) {
    totalBases += r.sequence.length;
    if (r.sequence.length > maxLen) maxLen = r.sequence.length;
    if (r.sequence.includes(ADAPTER_MOTIF)) adapterHits += 1;

    for (let i = 0; i < r.sequence.length; i += 1) {
      const ch = r.sequence[i];
      if (ch === 'G' || ch === 'C') gcCount += 1;
    }

    const qLen = Math.min(r.sequence.length, r.quality.length);
    for (let i = 0; i < qLen; i += 1) {
      const phred = Math.max(0, Math.min(42, r.quality.charCodeAt(i) - 33));
      qualitySum += phred;
      if (phred >= 30) q30Count += 1;
    }
  }

  const perBaseQuality: Array<{ position: number; meanQuality: number; q10: number }> = [];
  for (let pos = 0; pos < maxLen; pos += 1) {
    const scores: number[] = [];
    for (const r of reads) {
      if (pos < r.quality.length) {
        scores.push(Math.max(0, Math.min(42, r.quality.charCodeAt(pos) - 33)));
      }
    }
    if (scores.length > 0) {
      scores.sort((a, b) => a - b);
      const mean = scores.reduce((acc, v) => acc + v, 0) / scores.length;
      const q10 = scores[Math.floor(scores.length * 0.1)] ?? scores[0];
      perBaseQuality.push({
        position: pos + 1,
        meanQuality: Number(mean.toFixed(2)),
        q10: Number(q10.toFixed(2)),
      });
    }
  }

  const meanPhredQuality = Number((qualitySum / Math.max(1, totalBases)).toFixed(2));
  const gcPercent = Number(((gcCount / Math.max(1, totalBases)) * 100).toFixed(2));
  const q30Percent = Number(((q30Count / Math.max(1, totalBases)) * 100).toFixed(2));
  const adapterRatePercent = Number(((adapterHits / reads.length) * 100).toFixed(2));
  const meanReadLength = Number((totalBases / reads.length).toFixed(1));

  const verdict: 'PASS' | 'WARN' | 'FAIL' =
    meanPhredQuality >= 30 && adapterRatePercent < 5
      ? 'PASS'
      : meanPhredQuality >= 22
        ? 'WARN'
        : 'FAIL';

  return {
    totalReads: reads.length,
    totalBases,
    gcPercent,
    meanPhredQuality,
    q30Percent,
    adapterRatePercent,
    meanReadLength,
    perBaseQuality,
    verdict,
  };
}

export function runPseudoAlignment(
  rawFastq: string,
  references: ReferenceTranscript[] = REFERENCE_TRANSCRIPTOME,
  kmerSize = 11,
  minKmerHits = 2
): AlignmentMetrics {
  const reads = parseFastqReads(rawFastq);
  const kmerIndex = new Map<string, Set<string>>();

  for (const ref of references) {
    for (let i = 0; i <= ref.sequence.length - kmerSize; i += 1) {
      const kmer = ref.sequence.slice(i, i + kmerSize);
      let genes = kmerIndex.get(kmer);
      if (!genes) {
        genes = new Set<string>();
        kmerIndex.set(kmer, genes);
      }
      genes.add(ref.gene);
    }
  }

  const transcriptCounts: Record<string, number> = {};
  for (const ref of references) {
    transcriptCounts[ref.gene] = 0;
  }

  let mappedReads = 0;
  let uniquelyMappedReads = 0;
  let multiMappedReads = 0;
  let unmappedReads = 0;
  const sampleAlignments: AlignmentMetrics['sampleAlignments'] = [];

  for (const r of reads) {
    const cleanSeq = r.sequence.includes(ADAPTER_MOTIF)
      ? r.sequence.slice(0, r.sequence.indexOf(ADAPTER_MOTIF))
      : r.sequence;

    const hitMap = new Map<string, number>();
    for (let i = 0; i <= cleanSeq.length - kmerSize; i += 1) {
      const kmer = cleanSeq.slice(i, i + kmerSize);
      const genes = kmerIndex.get(kmer);
      if (!genes) continue;
      for (const gene of genes) {
        hitMap.set(gene, (hitMap.get(gene) ?? 0) + 1);
      }
    }

    const candidates = Array.from(hitMap.entries())
      .filter(([, hits]) => hits >= minKmerHits)
      .sort((a, b) => b[1] - a[1]);

    if (candidates.length === 0) {
      unmappedReads += 1;
      continue;
    }

    mappedReads += 1;
    const topHits = candidates[0][1];
    const tied = candidates.filter(([, hits]) => hits === topHits);

    if (tied.length === 1) {
      uniquelyMappedReads += 1;
      const gene = tied[0][0];
      transcriptCounts[gene] = (transcriptCounts[gene] ?? 0) + 1;
      if (sampleAlignments.length < 18) {
        const ref = references.find((x) => x.gene === gene);
        const seed = cleanSeq.slice(0, kmerSize);
        const pos = ref ? Math.max(1, ref.sequence.indexOf(seed) + 1) : 1;
        sampleAlignments.push({
          readId: r.header.split(' ')[0],
          gene,
          position: pos,
          mapq: Math.min(60, 20 + topHits * 2),
          cigar: `${cleanSeq.length}M`,
          kmerHits: topHits,
        });
      }
    } else {
      multiMappedReads += 1;
      const weight = 1 / tied.length;
      for (const [gene] of tied) {
        transcriptCounts[gene] = Number(((transcriptCounts[gene] ?? 0) + weight).toFixed(2));
      }
    }
  }

  return {
    totalReads: reads.length,
    mappedReads,
    uniquelyMappedReads,
    multiMappedReads,
    unmappedReads,
    mappingRatePercent: Number(((mappedReads / Math.max(1, reads.length)) * 100).toFixed(2)),
    transcriptCounts,
    sampleAlignments,
  };
}

export interface CountMatrixEntry {
  gene: string;
  chromosome: string;
  pathway: string;
  controlCounts: number[];
  treatedCounts: number[];
}

export function parseCountMatrixCsv(rawCsv: string): CountMatrixEntry[] {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return [];

  const header = lines[0].split(',').map((h) => h.trim());
  const ctrlCols = header
    .map((h, idx) => (h.toLowerCase().startsWith('ctrl') || h.toLowerCase().startsWith('control') ? idx : -1))
    .filter((idx) => idx >= 0);
  const trtCols = header
    .map((h, idx) => (h.toLowerCase().startsWith('trt') || h.toLowerCase().startsWith('treat') ? idx : -1))
    .filter((idx) => idx >= 0);

  const geneIdx = Math.max(0, header.findIndex((h) => h.toLowerCase().includes('gene')));
  const chrIdx = header.findIndex((h) => h.toLowerCase().includes('chr'));
  const pathIdx = header.findIndex((h) => h.toLowerCase().includes('path'));

  const entries: CountMatrixEntry[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].split(',').map((p) => p.trim());
    if (!parts[geneIdx]) continue;
    const ref = REFERENCE_TRANSCRIPTOME.find((r) => r.gene === parts[geneIdx]);
    const controlCounts = ctrlCols.map((idx) => Math.max(0, Number(parts[idx]) || 0));
    const treatedCounts = trtCols.map((idx) => Math.max(0, Number(parts[idx]) || 0));
    if (controlCounts.length === 0 || treatedCounts.length === 0) continue;
    entries.push({
      gene: parts[geneIdx],
      chromosome: chrIdx >= 0 && parts[chrIdx] ? parts[chrIdx] : ref?.chromosome ?? 'chr?',
      pathway: pathIdx >= 0 && parts[pathIdx] ? parts[pathIdx] : ref?.pathway ?? 'Unannotated',
      controlCounts,
      treatedCounts,
    });
  }
  return entries;
}

// Error function approximation (Abramowitz & Stegun 7.1.26) for two-sided normal p-value
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax));
  return sign * y;
}

function twoSidedPValue(tAbs: number, df: number): number {
  // Student-t-inspired conservative tail adjustment for small replicate df (3v3 -> df=4)
  const effectiveT = tAbs / Math.sqrt(1 + (tAbs * tAbs) / (Math.max(2, df) * 2.4));
  const p = Math.max(1e-12, Math.min(1, 1 - erf(effectiveT / Math.SQRT2)));
  return p;
}

export function runDifferentialQuantification(
  entries: CountMatrixEntry[],
  options: {
    lfcThreshold?: number;
    padjThreshold?: number;
    sourceDatasetId?: string;
    resultNodeId?: string;
    taskNodeId?: string;
  } = {}
): DifferentialExpressionRow[] {
  const lfcThreshold = options.lfcThreshold ?? 1.0;
  const padjThreshold = options.padjThreshold ?? 0.05;
  const sourceDatasetId = options.sourceDatasetId ?? 'DS-002';
  const resultNodeId = options.resultNodeId ?? 'RES-003';
  const taskNodeId = options.taskNodeId ?? 'TASK-003';

  if (entries.length === 0) return [];

  const ctrlCount = entries[0].controlCounts.length;
  const trtCount = entries[0].treatedCounts.length;

  const ctrlTotals = Array.from({ length: ctrlCount }, (_, idx) =>
    Math.max(1, entries.reduce((sum, e) => sum + (e.controlCounts[idx] ?? 0), 0))
  );
  const trtTotals = Array.from({ length: trtCount }, (_, idx) =>
    Math.max(1, entries.reduce((sum, e) => sum + (e.treatedCounts[idx] ?? 0), 0))
  );

  const rawRows = entries.map((entry) => {
    const ctrlCpm = entry.controlCounts.map((c, idx) => (c / ctrlTotals[idx]) * 1_000_000);
    const trtCpm = entry.treatedCounts.map((c, idx) => (c / trtTotals[idx]) * 1_000_000);

    const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
    const variance = (arr: number[], m: number) =>
      arr.length > 1
        ? arr.reduce((acc, v) => acc + (v - m) ** 2, 0) / (arr.length - 1)
        : Math.max(1, m * 0.05);

    const cMean = mean(ctrlCpm);
    const tMean = mean(trtCpm);
    const baseMean = (cMean + tMean) / 2;

    // Log2 fold change with pseudocount of 1 CPM
    const log2FoldChange = Math.log2((tMean + 1) / (cMean + 1));

    // Welch's t-statistic on log2(CPM + 1)
    const cLog = ctrlCpm.map((v) => Math.log2(v + 1));
    const tLog = trtCpm.map((v) => Math.log2(v + 1));
    const cLogM = mean(cLog);
    const tLogM = mean(tLog);
    const cVar = Math.max(0.015, variance(cLog, cLogM));
    const tVar = Math.max(0.015, variance(tLog, tLogM));
    const se = Math.sqrt(cVar / Math.max(1, cLog.length) + tVar / Math.max(1, tLog.length));
    const tStat = (tLogM - cLogM) / se;
    const df = Math.max(2, cLog.length + tLog.length - 2);
    const pValue = twoSidedPValue(Math.abs(tStat), df);

    return {
      gene: entry.gene,
      chromosome: entry.chromosome,
      pathway: entry.pathway,
      controlCounts: entry.controlCounts,
      treatedCounts: entry.treatedCounts,
      controlMeanCpm: Number(cMean.toFixed(1)),
      treatedMeanCpm: Number(tMean.toFixed(1)),
      baseMean: Number(baseMean.toFixed(1)),
      log2FoldChange: Number(log2FoldChange.toFixed(3)),
      tStat: Number(tStat.toFixed(3)),
      pValue: Number(pValue.toExponential(3)),
      padj: pValue,
      regulation: 'NS' as 'Up' | 'Down' | 'NS',
      sourceDatasetId,
      resultNodeId,
      taskNodeId,
    };
  });

  // Benjamini-Hochberg FDR adjustment
  const indexed = rawRows.map((row, index) => ({ index, p: row.padj }));
  indexed.sort((a, b) => a.p - b.p);
  const m = indexed.length;
  const adjusted = new Array<number>(m);
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    const bh = (indexed[i].p * m) / rank;
    runningMin = Math.min(runningMin, bh);
    adjusted[indexed[i].index] = Math.max(1e-12, Math.min(1, runningMin));
  }

  for (let i = 0; i < rawRows.length; i += 1) {
    const padj = Number(adjusted[i].toExponential(3));
    rawRows[i].padj = padj;
    if (padj <= padjThreshold && rawRows[i].log2FoldChange >= lfcThreshold) {
      rawRows[i].regulation = 'Up';
    } else if (padj <= padjThreshold && rawRows[i].log2FoldChange <= -lfcThreshold) {
      rawRows[i].regulation = 'Down';
    } else {
      rawRows[i].regulation = 'NS';
    }
  }

  return rawRows.sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange));
}

export function serializePipelineYaml(name: string, steps: PipelineStepDef[]): string {
  const lines: string[] = [
    `name: "${name.replace(/"/g, '\\"')}"`,
    'engine: bio-research-dag/v1',
    'steps:',
  ];
  for (const step of steps) {
    lines.push(`  - id: ${step.id}`);
    lines.push(`    name: "${step.name.replace(/"/g, '\\"')}"`);
    lines.push(`    tool: ${step.tool}`);
    lines.push(`    version: "${step.version}"`);
    lines.push(`    image: ${step.dockerImage}`);
    if (step.inputDatasetId) {
      lines.push(`    input: ${step.inputDatasetId}`);
    }
    lines.push(`    output: "${step.outputName}"`);
    lines.push('    params:');
    for (const [k, v] of Object.entries(step.parameters)) {
      lines.push(`      ${k}: ${typeof v === 'string' ? `"${v}"` : v}`);
    }
  }
  return lines.join('\n');
}

export function parsePipelineYaml(
  yamlText: string,
  fallbackSteps: PipelineStepDef[]
): { name: string; steps: PipelineStepDef[]; errors: string[] } {
  const errors: string[] = [];
  const lines = yamlText.split(/\r?\n/);
  let name = 'RNA-seq Differential Expression Pipeline';
  const steps: PipelineStepDef[] = [];
  let current: Partial<PipelineStepDef> | null = null;
  let inParams = false;

  const flush = () => {
    if (!current || !current.id) return;
    const base = fallbackSteps.find((s) => s.id === current?.id);
    steps.push({
      id: current.id,
      name: current.name ?? base?.name ?? current.id,
      tool: current.tool ?? base?.tool ?? 'custom-tool',
      version: current.version ?? base?.version ?? '1.0.0',
      dockerImage: current.dockerImage ?? base?.dockerImage ?? 'biocontainers/tool:1.0',
      inputDatasetId: current.inputDatasetId ?? base?.inputDatasetId,
      outputName: current.outputName ?? base?.outputName ?? `${current.id}_output.tsv`,
      parameters: current.parameters ?? base?.parameters ?? {},
      commandTemplate: base?.commandTemplate ?? `${current.tool ?? 'run'} --out ${current.outputName ?? 'out.tsv'}`,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    if (!line.startsWith(' ') && trimmed.startsWith('name:')) {
      name = trimmed.slice(5).trim().replace(/^["']|["']$/g, '');
      inParams = false;
      continue;
    }

    if (trimmed.startsWith('- id:')) {
      flush();
      current = {
        id: trimmed.slice(5).trim().replace(/^["']|["']$/g, ''),
        parameters: {},
      };
      inParams = false;
      continue;
    }

    if (!current) continue;

    if (trimmed === 'params:') {
      inParams = true;
      continue;
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    const rawVal = trimmed.slice(colonIdx + 1).trim().replace(/^["']|["']$/g, '');

    if (inParams && line.startsWith('      ')) {
      const numVal = Number(rawVal);
      const parsedVal: string | number | boolean =
        rawVal === 'true'
          ? true
          : rawVal === 'false'
            ? false
            : rawVal !== '' && Number.isFinite(numVal)
              ? numVal
              : rawVal;
      current.parameters = { ...(current.parameters ?? {}), [key]: parsedVal };
      continue;
    }

    inParams = false;
    if (key === 'name') current.name = rawVal;
    else if (key === 'tool') current.tool = rawVal;
    else if (key === 'version') current.version = rawVal;
    else if (key === 'image') current.dockerImage = rawVal;
    else if (key === 'input') current.inputDatasetId = rawVal;
    else if (key === 'output') current.outputName = rawVal;
  }

  flush();

  if (steps.length === 0) {
    errors.push('Pipeline YAML must contain at least one step entry under steps:.');
    return { name, steps: fallbackSteps, errors };
  }

  return { name, steps, errors };
}

export function computeSimpleHash(content: string): string {
  // Deterministic non-crypto FNV-1a hex digest suitable for client-side preview; server uses Node crypto SHA-256
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${part(h1)}${part(h2)}${part(h1 ^ h2)}${part(h1 + h2)}`;
}
