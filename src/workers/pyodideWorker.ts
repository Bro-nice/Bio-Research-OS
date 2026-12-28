import type {
  PyodideLoggedClaim,
  PyodideLoggedResult,
  PyodideRunRequest,
  PyodideRunResponse,
} from '../lib/notebookKernel';

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.3/full/';

interface PyodideInstance {
  loadPackagesFromImports(code: string): Promise<void>;
  loadPackage(packages: string | string[]): Promise<void>;
  runPythonAsync(code: string): Promise<unknown>;
  globals: {
    set(key: string, value: unknown): void;
    get(key: string): unknown;
  };
  setStdout(opts: { batched: (line: string) => void }): void;
  setStderr(opts: { batched: (line: string) => void }): void;
}

let pyodideInstance: PyodideInstance | null = null;
let pyodideLoading: Promise<PyodideInstance> | null = null;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function ensurePyodide(reqId: string): Promise<PyodideInstance> {
  if (pyodideInstance) return pyodideInstance;
  if (pyodideLoading) return pyodideLoading;

  pyodideLoading = (async () => {
    self.postMessage({
      id: reqId,
      kind: 'progress',
      message: 'Downloading Pyodide CPython WASM runtime (v0.27.3)...',
    });
    const mod = (await import(/* @vite-ignore */ `${PYODIDE_INDEX_URL}pyodide.mjs`)) as {
      loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>;
    };
    const instance = await mod.loadPyodide({ indexURL: PYODIDE_INDEX_URL });
    pyodideInstance = instance;
    return instance;
  })();

  try {
    return await pyodideLoading;
  } catch (err) {
    pyodideLoading = null;
    throw err;
  }
}

const BIO_OS_PYTHON_BRIDGE = `
import io as _io
import json as _json
import base64 as _b64

_bio_os_results = []
_bio_os_claims = []
_bio_os_figures = []
_bio_os_table = None

class _BioOsBridge:
    def get_dataset(self, name_or_id):
        key = str(name_or_id).strip()
        datasets = _json.loads(_BIO_OS_DATASETS_JSON)
        match = None
        for d in datasets:
            if d["id"] == key or d["name"] == key:
                match = d
                break
        if match is None:
            raise KeyError(f"Dataset '{key}' not found in active project.")
        if match["format"] in ("csv", "tsv"):
            sep = "\\t" if match["format"] == "tsv" else ","
            import pandas as pd
            return pd.read_csv(_io.StringIO(match["rawContent"]), sep=sep)
        return match["rawContent"]

    def list_datasets(self):
        datasets = _json.loads(_BIO_OS_DATASETS_JSON)
        return [{"id": d["id"], "name": d["name"], "format": d["format"], "sha256": d["checksumSha256"]} for d in datasets]

    def get_deg_table(self):
        import pandas as pd
        return pd.DataFrame(_json.loads(_BIO_OS_DEG_JSON))

    def log_result(self, label, metrics=None, description=""):
        _bio_os_results.append({
            "label": str(label),
            "metrics": metrics if isinstance(metrics, dict) else {},
            "description": str(description),
        })

    def create_claim(self, statement, evidence_id="RES-003", assertion=None):
        _bio_os_claims.append({
            "statement": str(statement),
            "evidenceId": str(evidence_id),
            "assertion": assertion if isinstance(assertion, dict) else None,
        })

    def emit_table(self, df, max_rows=20):
        global _bio_os_table
        try:
            sub = df.head(int(max_rows)).fillna("")
            _bio_os_table = {
                "columns": [str(c) for c in sub.columns.tolist()],
                "rows": [[(round(v, 4) if isinstance(v, float) else str(v)) for v in row] for row in sub.values.tolist()],
            }
        except Exception:
            pass

    def emit_figure(self, fig=None):
        try:
            import matplotlib.pyplot as plt
            target = fig if fig is not None else plt.gcf()
            if len(target.axes) == 0:
                return
            buf = _io.BytesIO()
            target.savefig(buf, format="png", dpi=130, bbox_inches="tight", facecolor="white")
            buf.seek(0)
            _bio_os_figures.append("data:image/png;base64," + _b64.b64encode(buf.read()).decode("ascii"))
            plt.close(target)
        except Exception:
            pass

bio_os = _BioOsBridge()
`;

self.onmessage = async (event: MessageEvent<PyodideRunRequest>) => {
  const req = event.data;
  const start = performance.now();
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];

  try {
    const codeHash = await sha256Hex(req.code);
    const py = await ensurePyodide(req.id);

    py.setStdout({ batched: (line) => stdoutLines.push(line) });
    py.setStderr({ batched: (line) => stderrLines.push(line) });

    self.postMessage({
      id: req.id,
      kind: 'progress',
      message: 'Resolving Python imports (numpy / pandas / matplotlib / scipy)...',
    });
    await py.loadPackagesFromImports(req.code);

    // Also load pandas if user invokes bio_os.get_dataset or bio_os.get_deg_table
    if (req.code.includes('bio_os.get_dataset') || req.code.includes('bio_os.get_deg_table')) {
      await py.loadPackage('pandas');
    }
    if (req.code.includes('matplotlib') || req.code.includes('plt.')) {
      await py.loadPackage('matplotlib');
    }

    py.globals.set('_BIO_OS_DATASETS_JSON', JSON.stringify(req.datasets));
    py.globals.set('_BIO_OS_DEG_JSON', JSON.stringify(req.degResults));
    await py.runPythonAsync(BIO_OS_PYTHON_BRIDGE);

    // Deterministic seeding when random/numpy are imported
    const seed = Number.isFinite(req.randomSeed) ? Math.floor(req.randomSeed) : 42;
    await py.runPythonAsync(`
import random as _py_random
_py_random.seed(${seed})
try:
    import numpy as _np_seed
    _np_seed.random.seed(${seed})
except Exception:
    pass
try:
    import matplotlib
    matplotlib.use('Agg')
except Exception:
    pass
`);

    self.postMessage({
      id: req.id,
      kind: 'progress',
      message: 'Executing cell in isolated CPython WebAssembly worker...',
    });

    await py.runPythonAsync(req.code);

    // Auto-capture any open matplotlib figure if user forgot emit_figure()
    await py.runPythonAsync(`
try:
    import matplotlib.pyplot as _plt_check
    if len(_plt_check.get_fignums()) > 0 and len(_bio_os_figures) == 0:
        bio_os.emit_figure(_plt_check.gcf())
except Exception:
    pass
`);

    const metaJson = String(
      await py.runPythonAsync(`
_json.dumps({
    "results": _bio_os_results,
    "claims": _bio_os_claims,
    "figures": _bio_os_figures,
    "table": _bio_os_table,
})
`)
    );
    const meta = JSON.parse(metaJson) as {
      results: PyodideLoggedResult[];
      claims: PyodideLoggedClaim[];
      figures: string[];
      table: { columns: string[]; rows: Array<Array<string | number>> } | null;
    };

    const response: PyodideRunResponse = {
      id: req.id,
      kind: 'result',
      status: 'ran',
      runtime: 'pyodide-wasm',
      stdout: stdoutLines.join('\n').trim(),
      stderr: stderrLines.join('\n').trim(),
      table: meta.table ?? undefined,
      figureDataUrl: meta.figures[0],
      loggedResults: meta.results,
      loggedClaims: meta.claims,
      codeHash,
      randomSeed: seed,
      durationMs: Math.round(performance.now() - start),
    };
    self.postMessage(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const codeHash = await sha256Hex(req.code).catch(() => '');
    const response: PyodideRunResponse = {
      id: req.id,
      kind: 'result',
      status: 'error',
      runtime: 'pyodide-wasm',
      stdout: stdoutLines.join('\n').trim(),
      stderr: [stderrLines.join('\n').trim(), message].filter(Boolean).join('\n'),
      loggedResults: [],
      loggedClaims: [],
      codeHash,
      randomSeed: req.randomSeed,
      durationMs: Math.round(performance.now() - start),
    };
    self.postMessage(response);
  }
};
