import type {
  ClaimAssertion,
  DifferentialExpressionRow,
  NotebookDataTable,
  NotebookOutputTable,
} from './types';

export interface PyodideDatasetPayload {
  id: string;
  name: string;
  format: string;
  rawContent: string;
  checksumSha256: string;
}

export interface PyodideLoggedResult {
  label: string;
  metrics: Record<string, string | number>;
  description: string;
}

export interface PyodideLoggedClaim {
  statement: string;
  evidenceId: string;
  assertion?: ClaimAssertion | null;
}

export interface PyodideRunRequest {
  id: string;
  code: string;
  randomSeed: number;
  datasets: PyodideDatasetPayload[];
  dataTables?: NotebookDataTable[];
  degResults: DifferentialExpressionRow[];
}

export interface PyodideRunResponse {
  id: string;
  kind: 'result';
  status: 'ran' | 'error';
  runtime: 'pyodide-wasm';
  stdout: string;
  stderr: string;
  table?: NotebookOutputTable;
  figureDataUrl?: string;
  loggedResults: PyodideLoggedResult[];
  loggedClaims: PyodideLoggedClaim[];
  codeHash: string;
  randomSeed: number;
  durationMs: number;
  memoryBytes?: number;
}

export function buildPyodidePreludeDocs(): string {
  return [
    '# Available bindings inside Pyodide CPython WASM (v0.27.3):',
    '#   bio_os.get_dataset("DS-002")         -> pandas.DataFrame (CSV/TSV) or raw text',
    '#   bio_os.get_table("sample_sheet")     -> pandas.DataFrame from Data Entry Table Cell',
    '#   bio_os.list_tables()                 -> list of synced table names and row/col counts',
    '#   bio_os.get_deg_table()               -> pandas.DataFrame of current Welch/Wilcoxon rows',
    '#   bio_os.list_datasets()               -> list of dataset IDs, formats, and SHA-256 hashes',
    '#   bio_os.emit_table(df, max_rows=20)   -> renders interactive table output below cell',
    '#   bio_os.emit_figure(fig)              -> encodes matplotlib figure as PNG in provenance',
    '#   bio_os.log_result(label, metrics)    -> appends immutable RES-NB* node to graph',
    '#   bio_os.create_claim(text, ev, assert)-> appends typed CLM-* node to graph',
  ].join('\n');
}

export async function sha256HexBrowser(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
