export type PluginCategory = 'visualization' | 'statistics' | 'connector';

export interface BioPlugin {
  id: string;
  name: string;
  author: string;
  version: string;
  category: PluginCategory;
  description: string;
  verified: boolean;
  custom?: boolean;
  widgetType:
    | 'gc_profile'
    | 'volcano_quadrant'
    | 'fdr_sweep'
    | 'replicate_zscore'
    | 'gene_ratio'
    | 'db_bridge';
  config?: {
    geneA?: string;
    geneB?: string;
    targetDb?: 'pubmed' | 'uniprot' | 'ensembl' | 'string' | 'quickgo';
  };
}

export const BUILTIN_PLUGINS: BioPlugin[] = [
  {
    id: 'plg-volcano-quadrant',
    name: 'Volcano Quadrant Summary',
    author: 'Bio-Research Core',
    version: '1.2.0',
    category: 'visualization',
    description: 'Compact 4-way quadrant breakdown of Up, Down, Robust, and Method-Sensitive genes.',
    verified: true,
    widgetType: 'volcano_quadrant',
  },
  {
    id: 'plg-fdr-sweep',
    name: 'FDR Sensitivity Sweep',
    author: 'Quantitative Methods Lab',
    version: '1.0.4',
    category: 'statistics',
    description: 'Interactive threshold curve showing how significant DEG counts respond from FDR 0.001 to 0.20.',
    verified: true,
    widgetType: 'fdr_sweep',
  },
  {
    id: 'plg-gc-histogram',
    name: 'FASTQ GC & Phred Card',
    author: 'Sequencing Ops',
    version: '1.1.0',
    category: 'visualization',
    description: 'Live sequencing quality summary highlighting GC%, Q30%, adapter rate, and Phred verdict.',
    verified: true,
    widgetType: 'gc_profile',
  },
  {
    id: 'plg-replicate-zscore',
    name: 'Replicate Outlier Check',
    author: 'Statistical QA Guild',
    version: '0.9.3',
    category: 'statistics',
    description: 'Flags replicate library totals deviating more than 1.5 SD from condition mean.',
    verified: true,
    widgetType: 'replicate_zscore',
  },
  {
    id: 'plg-gene-ratio',
    name: 'Paired Marker Ratio Monitor',
    author: 'Translational Oncology',
    version: '1.0.0',
    category: 'statistics',
    description: 'Computes the treated-vs-control expression ratio between two configurable genes (e.g., EGFR / DUSP6).',
    verified: false,
    widgetType: 'gene_ratio',
    config: { geneA: 'EGFR', geneB: 'DUSP6' },
  },
  {
    id: 'plg-ensembl-bridge',
    name: 'Ensembl / UniProt Quick Bridge',
    author: 'Open Bio Connectors',
    version: '2.0.1',
    category: 'connector',
    description: 'Adds direct one-click lookup launchers for UniProt, Ensembl, STRING, and PubMed.',
    verified: true,
    widgetType: 'db_bridge',
    config: { targetDb: 'uniprot' },
  },
];

const ENABLED_STORAGE_KEY = 'bioos-enabled-plugins-v1';
const CUSTOM_STORAGE_KEY = 'bioos-custom-plugins-v1';

export function loadEnabledPluginIds(): string[] {
  try {
    const raw = window.localStorage.getItem(ENABLED_STORAGE_KEY);
    if (!raw) return ['plg-volcano-quadrant', 'plg-fdr-sweep'];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return ['plg-volcano-quadrant', 'plg-fdr-sweep'];
  }
}

export function saveEnabledPluginIds(ids: string[]): void {
  try {
    window.localStorage.setItem(ENABLED_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore quota errors
  }
}

export function loadCustomPlugins(): BioPlugin[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BioPlugin[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomPlugins(plugins: BioPlugin[]): void {
  try {
    window.localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(plugins));
  } catch {
    // ignore quota errors
  }
}
