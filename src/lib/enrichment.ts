import type { DifferentialExpressionRow, StatisticalMethod } from './types';

export type EnrichmentDatabase = 'GO_BP' | 'KEGG';
export type EnrichmentDirection = 'upregulated' | 'downregulated';

export interface PathwayGeneSet {
  id: string;
  database: EnrichmentDatabase;
  name: string;
  genes: string[];
  url: string;
}

export interface EnrichmentTermResult {
  id: string;
  database: EnrichmentDatabase;
  name: string;
  direction: EnrichmentDirection;
  overlapCount: number; // k
  setSize: number; // M (intersection with tested universe)
  querySize: number; // n (up or down DEG count)
  universeSize: number; // N (total tested genes)
  expectedOverlap: number;
  foldEnrichment: number;
  pValue: number;
  padj: number;
  genes: string[];
  url: string;
}

export interface EnrichmentAnalysisSummary {
  databaseFilter: EnrichmentDatabase | 'ALL';
  method: StatisticalMethod;
  lfcThreshold: number;
  alpha: number;
  universeSize: number;
  upQueryGenes: string[];
  downQueryGenes: string[];
  upregulated: EnrichmentTermResult[];
  downregulated: EnrichmentTermResult[];
  curatedGeneCoverage: number;
  totalCuratedGenes: number;
}

// Curated human GO Biological Process (GO BP) and KEGG pathway gene sets covering
// canonical RTK/MAPK, PI3K-AKT, JAK-STAT, p53, cell-cycle, and DNA-damage biology.
export const CURATED_PATHWAY_LIBRARY: PathwayGeneSet[] = [
  // ---- Gene Ontology: Biological Process (GO BP) ----
  {
    id: 'GO:0007173',
    database: 'GO_BP',
    name: 'EGFR signaling pathway',
    genes: ['EGFR', 'KRAS', 'AKT1', 'STAT3', 'DUSP6', 'SPRY4'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0007173',
  },
  {
    id: 'GO:0000165',
    database: 'GO_BP',
    name: 'MAPK cascade',
    genes: ['EGFR', 'KRAS', 'DUSP6', 'SPRY4', 'VEGFA', 'AKT1', 'IL6'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0000165',
  },
  {
    id: 'GO:0043407',
    database: 'GO_BP',
    name: 'Negative regulation of MAP kinase activity',
    genes: ['DUSP6', 'SPRY4', 'PTEN'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0043407',
  },
  {
    id: 'GO:0008284',
    database: 'GO_BP',
    name: 'Positive regulation of cell proliferation',
    genes: ['EGFR', 'MYC', 'CCND1', 'CDK4', 'MKI67', 'VEGFA', 'IL6', 'STAT3', 'AKT1'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0008284',
  },
  {
    id: 'GO:0008285',
    database: 'GO_BP',
    name: 'Negative regulation of cell proliferation',
    genes: ['CDKN1A', 'TP53', 'PTEN', 'BRCA1', 'DUSP6'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0008285',
  },
  {
    id: 'GO:0000082',
    database: 'GO_BP',
    name: 'G1/S transition of mitotic cell cycle',
    genes: ['CCND1', 'CDK4', 'CDKN1A', 'MYC'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0000082',
  },
  {
    id: 'GO:0001525',
    database: 'GO_BP',
    name: 'Angiogenesis',
    genes: ['VEGFA', 'IL6', 'STAT3', 'AKT1', 'EGFR'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0001525',
  },
  {
    id: 'GO:0007259',
    database: 'GO_BP',
    name: 'JAK-STAT receptor signaling pathway',
    genes: ['IL6', 'STAT3', 'EGFR'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0007259',
  },
  {
    id: 'GO:0006977',
    database: 'GO_BP',
    name: 'p53-mediated DNA damage response',
    genes: ['TP53', 'CDKN1A', 'BRCA1', 'PTEN'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0006977',
  },
  {
    id: 'GO:0043065',
    database: 'GO_BP',
    name: 'Positive regulation of apoptotic process',
    genes: ['TP53', 'CDKN1A', 'PTEN', 'BRCA1'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0043065',
  },
  {
    id: 'GO:0007049',
    database: 'GO_BP',
    name: 'Cell cycle progression',
    genes: ['CCND1', 'CDK4', 'CDKN1A', 'TP53', 'MYC', 'MKI67', 'BRCA1'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0007049',
  },
  {
    id: 'GO:0014066',
    database: 'GO_BP',
    name: 'Regulation of PI3K signaling',
    genes: ['AKT1', 'PTEN', 'EGFR', 'KRAS'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0014066',
  },
  {
    id: 'GO:0045944',
    database: 'GO_BP',
    name: 'Positive regulation of transcription by Pol II',
    genes: ['MYC', 'STAT3', 'TP53', 'EGFR', 'IL6', 'BRCA1'],
    url: 'https://www.ebi.ac.uk/QuickGO/term/GO:0045944',
  },

  // ---- KEGG Human Pathways ----
  {
    id: 'hsa01521',
    database: 'KEGG',
    name: 'EGFR TKI resistance',
    genes: ['EGFR', 'KRAS', 'AKT1', 'PTEN', 'IL6', 'STAT3', 'VEGFA'],
    url: 'https://www.genome.jp/entry/hsa01521',
  },
  {
    id: 'hsa05223',
    database: 'KEGG',
    name: 'Non-small cell lung cancer',
    genes: ['EGFR', 'KRAS', 'AKT1', 'CCND1', 'CDK4', 'TP53', 'STAT3'],
    url: 'https://www.genome.jp/entry/hsa05223',
  },
  {
    id: 'hsa04010',
    database: 'KEGG',
    name: 'MAPK signaling pathway',
    genes: ['EGFR', 'KRAS', 'DUSP6', 'AKT1', 'TP53', 'MYC', 'VEGFA'],
    url: 'https://www.genome.jp/entry/hsa04010',
  },
  {
    id: 'hsa04151',
    database: 'KEGG',
    name: 'PI3K-Akt signaling pathway',
    genes: ['EGFR', 'AKT1', 'PTEN', 'CCND1', 'CDK4', 'CDKN1A', 'VEGFA', 'IL6', 'MYC'],
    url: 'https://www.genome.jp/entry/hsa04151',
  },
  {
    id: 'hsa04630',
    database: 'KEGG',
    name: 'JAK-STAT signaling pathway',
    genes: ['IL6', 'STAT3', 'CCND1', 'MYC', 'AKT1', 'EGFR'],
    url: 'https://www.genome.jp/entry/hsa04630',
  },
  {
    id: 'hsa04115',
    database: 'KEGG',
    name: 'p53 signaling pathway',
    genes: ['TP53', 'CDKN1A', 'CCND1', 'CDK4', 'PTEN'],
    url: 'https://www.genome.jp/entry/hsa04115',
  },
  {
    id: 'hsa04110',
    database: 'KEGG',
    name: 'Cell cycle',
    genes: ['CCND1', 'CDK4', 'CDKN1A', 'TP53', 'MYC'],
    url: 'https://www.genome.jp/entry/hsa04110',
  },
  {
    id: 'hsa04012',
    database: 'KEGG',
    name: 'ErbB signaling pathway',
    genes: ['EGFR', 'KRAS', 'AKT1', 'MYC', 'CDKN1A'],
    url: 'https://www.genome.jp/entry/hsa04012',
  },
  {
    id: 'hsa04370',
    database: 'KEGG',
    name: 'VEGF signaling pathway',
    genes: ['VEGFA', 'KRAS', 'AKT1'],
    url: 'https://www.genome.jp/entry/hsa04370',
  },
  {
    id: 'hsa04068',
    database: 'KEGG',
    name: 'FoxO signaling pathway',
    genes: ['AKT1', 'PTEN', 'CDKN1A', 'CCND1', 'IL6', 'EGFR'],
    url: 'https://www.genome.jp/entry/hsa04068',
  },
];

// Lanczos log-Gamma approximation accurate to ~15 digits for z > 0
function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  let x = p[0];
  const zm = z - 1;
  for (let i = 1; i < g + 2; i += 1) {
    x += p[i] / (zm + i);
  }
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function logChoose(n: number, k: number): number {
  if (k < 0 || k > n) return -Infinity;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/**
 * Exact one-sided hypergeometric (Fisher's exact) over-representation p-value:
 * P(X >= k | N universe, M pathway genes in universe, n query genes).
 */
export function hypergeometricUpperTail(
  k: number,
  M: number,
  n: number,
  N: number
): number {
  if (N <= 0 || M <= 0 || n <= 0 || k <= 0) return 1;
  const maxK = Math.min(M, n);
  if (k > maxK) return 0;

  const denom = logChoose(N, n);
  let prob = 0;
  for (let i = k; i <= maxK; i += 1) {
    const logP = logChoose(M, i) + logChoose(N - M, n - i) - denom;
    if (Number.isFinite(logP)) {
      prob += Math.exp(logP);
    }
  }
  return Math.max(0, Math.min(1, prob));
}

function applyBenjaminiHochberg(pValues: number[]): number[] {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, idx) => ({ p, idx })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);
  let runningMin = 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    const rawAdj = (indexed[i].p * m) / rank;
    runningMin = Math.min(runningMin, rawAdj);
    adjusted[indexed[i].idx] = Math.max(0, Math.min(1, runningMin));
  }
  return adjusted;
}

function scoreDirectionTerms(
  sets: PathwayGeneSet[],
  queryGenes: string[],
  universeSet: Set<string>,
  direction: EnrichmentDirection
): EnrichmentTermResult[] {
  const N = universeSet.size;
  const n = queryGenes.length;
  if (N === 0 || n === 0) return [];

  const querySet = new Set(queryGenes);
  const candidates: Array<Omit<EnrichmentTermResult, 'padj'>> = [];

  for (const term of sets) {
    const termInUniverse = term.genes.filter((g) => universeSet.has(g));
    const M = termInUniverse.length;
    if (M === 0) continue;

    const overlap = termInUniverse.filter((g) => querySet.has(g));
    const k = overlap.length;
    if (k === 0) continue;

    const expectedOverlap = (n * M) / N;
    const foldEnrichment = expectedOverlap > 0 ? k / expectedOverlap : 0;
    const pValue = hypergeometricUpperTail(k, M, n, N);

    candidates.push({
      id: term.id,
      database: term.database,
      name: term.name,
      direction,
      overlapCount: k,
      setSize: M,
      querySize: n,
      universeSize: N,
      expectedOverlap,
      foldEnrichment,
      pValue,
      genes: overlap,
      url: term.url,
    });
  }

  const adj = applyBenjaminiHochberg(candidates.map((c) => c.pValue));
  return candidates
    .map((c, idx) => ({ ...c, padj: adj[idx] }))
    .sort((a, b) => a.padj - b.padj || a.pValue - b.pValue || b.foldEnrichment - a.foldEnrichment);
}

export function runPathwayEnrichment(
  degRows: DifferentialExpressionRow[],
  options: {
    database?: EnrichmentDatabase | 'ALL';
    method?: StatisticalMethod;
    lfcThreshold?: number;
    alpha?: number;
    library?: PathwayGeneSet[];
  } = {}
): EnrichmentAnalysisSummary {
  const method = options.method ?? 'welch_log2cpm';
  const lfcThreshold = options.lfcThreshold ?? 1.0;
  const alpha = options.alpha ?? (method === 'wilcoxon_ranksum' ? 0.1 : 0.05);
  const databaseFilter = options.database ?? 'ALL';
  const library = options.library ?? CURATED_PATHWAY_LIBRARY;

  const universeSet = new Set(degRows.map((r) => r.gene.toUpperCase()));
  const curatedAllGenes = new Set<string>();
  for (const s of library) {
    for (const g of s.genes) curatedAllGenes.add(g.toUpperCase());
  }
  const curatedGeneCoverage = Array.from(curatedAllGenes).filter((g) => universeSet.has(g)).length;

  const upQueryGenes: string[] = [];
  const downQueryGenes: string[] = [];

  for (const row of degRows) {
    const gene = row.gene.toUpperCase();
    const pVal = method === 'wilcoxon_ranksum' ? (row.wilcoxonPValue ?? row.padj) : row.padj;
    const isSig = pVal <= alpha;
    if (!isSig) continue;
    if (row.log2FoldChange >= lfcThreshold) upQueryGenes.push(gene);
    else if (row.log2FoldChange <= -lfcThreshold) downQueryGenes.push(gene);
  }

  const filteredSets =
    databaseFilter === 'ALL'
      ? library
      : library.filter((s) => s.database === databaseFilter);

  const normalizedSets = filteredSets.map((s) => ({
    ...s,
    genes: s.genes.map((g) => g.toUpperCase()),
  }));

  return {
    databaseFilter,
    method,
    lfcThreshold,
    alpha,
    universeSize: universeSet.size,
    upQueryGenes,
    downQueryGenes,
    upregulated: scoreDirectionTerms(normalizedSets, upQueryGenes, universeSet, 'upregulated'),
    downregulated: scoreDirectionTerms(normalizedSets, downQueryGenes, universeSet, 'downregulated'),
    curatedGeneCoverage,
    totalCuratedGenes: curatedAllGenes.size,
  };
}

function csvSafeCell(val: string | number): string {
  const s = String(val);
  const guarded = typeof val === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function serializeEnrichmentCsv(summary: EnrichmentAnalysisSummary): string {
  const header = [
    'direction',
    'database',
    'id',
    'name',
    'overlapCount',
    'setSize',
    'querySize',
    'universeSize',
    'expectedOverlap',
    'foldEnrichment',
    'pValue',
    'padj',
    'genes',
  ].join(',');
  const merged = [...summary.upregulated, ...summary.downregulated];
  const rows = merged.map((t) =>
    [
      csvSafeCell(t.direction),
      csvSafeCell(t.database),
      csvSafeCell(t.id),
      csvSafeCell(t.name),
      t.overlapCount,
      t.setSize,
      t.querySize,
      t.universeSize,
      t.expectedOverlap,
      t.foldEnrichment,
      t.pValue,
      t.padj,
      csvSafeCell(t.genes.join('; ')),
    ].join(',')
  );
  return [header, ...rows].join('\n') + '\n';
}
