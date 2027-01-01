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

const MAX_CODE_CHARS = 100_000;
const MAX_DATASET_BYTES = 25 * 1024 * 1024; // 25 MB total bridge payload cap
const MAX_STDOUT_CHARS = 250_000;
const EXECUTION_TIMEOUT_MS = 30_000;

let pyodideInstance: PyodideInstance | null = null;
let pyodideLoading: Promise<PyodideInstance> | null = null;

/**
 * Restricts arbitrary outbound network access from user Python cells.
 * Permits only Pyodide runtime package fetches from jsDelivr during bootstrap.
 */
const PYTHON_NETWORK_LOCKDOWN = `
import sys as _sys
import types as _types

def _blocked_network(*args, **kwargs):
    raise PermissionError("Outbound network access is disabled inside the isolated Bio-Research OS Pyodide sandbox.")

class _BlockedUrllibRequest(_types.ModuleType):
    def urlopen(self, *args, **kwargs):
        _blocked_network()
    def urlretrieve(self, *args, **kwargs):
        _blocked_network()

if "urllib.request" in _sys.modules:
    _sys.modules["urllib.request"].urlopen = _blocked_network
    _sys.modules["urllib.request"].urlretrieve = _blocked_network
try:
    import pyodide.http as _py_http
    _py_http.pyfetch = _blocked_network
    _py_http.open_url = _blocked_network
except Exception:
    pass
try:
    import socket as _sock
    _sock.create_connection = _blocked_network
except Exception:
    pass
`;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} exceeded the ${Math.round(ms / 1000)}s sandbox timeout and was aborted.`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function installFetchAllowlist(): () => void {
  const originalFetch = self.fetch.bind(self);
  const originalWs = (self as unknown as { WebSocket?: typeof WebSocket }).WebSocket;
  const originalXhr = (self as unknown as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest;
  const originalEs = (self as unknown as { EventSource?: typeof EventSource }).EventSource;

  (self as unknown as { fetch: typeof fetch }).fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!urlStr.startsWith(PYODIDE_INDEX_URL)) {
      return Promise.reject(
        new TypeError('Blocked unauthorized network request inside Pyodide WebWorker sandbox.')
      );
    }
    return originalFetch(input, init);
  };
  (self as unknown as { WebSocket: undefined }).WebSocket = undefined;
  (self as unknown as { XMLHttpRequest: undefined }).XMLHttpRequest = undefined;
  (self as unknown as { EventSource: undefined }).EventSource = undefined;

  return () => {
    (self as unknown as { fetch: typeof fetch }).fetch = originalFetch;
    if (originalWs) (self as unknown as { WebSocket?: typeof WebSocket }).WebSocket = originalWs;
    if (originalXhr) (self as unknown as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest = originalXhr;
    if (originalEs) (self as unknown as { EventSource?: typeof EventSource }).EventSource = originalEs;
  };
}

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

    def list_tables(self):
        tables = _json.loads(_BIO_OS_TABLES_JSON)
        return [
            {
                "name": t["name"],
                "columns": t["columns"],
                "rows": len(t.get("rows", [])),
                "updatedAt": t.get("updatedAt"),
            }
            for t in tables
        ]

    def get_table(self, name):
        key = str(name).strip()
        tables = _json.loads(_BIO_OS_TABLES_JSON)
        for t in tables:
            if t["name"] == key:
                import pandas as pd
                return pd.DataFrame(t.get("rows", []), columns=t.get("columns", []))
        raise KeyError(f"Data table '{key}' not found in active notebook.")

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
  let stdoutChars = 0;

  try {
    if (typeof req.code !== 'string' || req.code.length > MAX_CODE_CHARS) {
      throw new Error(`Cell code exceeds sandbox limit (${MAX_CODE_CHARS.toLocaleString()} characters).`);
    }
    const datasetBytes = req.datasets.reduce((acc, d) => acc + (d.rawContent?.length ?? 0), 0);
    if (datasetBytes > MAX_DATASET_BYTES) {
      throw new Error(
        `Combined dataset payload (${(datasetBytes / 1024 / 1024).toFixed(1)} MB) exceeds the 25 MB browser WASM cap. Offload to bio-engine via background job queue.`
      );
    }

    const codeHash = await sha256Hex(req.code);
    const py = await withTimeout(ensurePyodide(req.id), 60_000, 'Pyodide WASM initialization');

    const pushStdout = (line: string) => {
      if (stdoutChars >= MAX_STDOUT_CHARS) return;
      const clipped = line.slice(0, Math.max(0, MAX_STDOUT_CHARS - stdoutChars));
      stdoutChars += clipped.length;
      stdoutLines.push(clipped);
    };

    py.setStdout({ batched: pushStdout });
    py.setStderr({ batched: (line) => stderrLines.length < 500 && stderrLines.push(line.slice(0, 2000)) });

    const restoreNet = installFetchAllowlist();
    try {
      self.postMessage({
        id: req.id,
        kind: 'progress',
        message: 'Resolving Python imports (numpy / pandas / matplotlib / scipy)...',
      });
      await withTimeout(py.loadPackagesFromImports(req.code), 45_000, 'Package import');

      // Also load pandas if user invokes bio_os.get_dataset, bio_os.get_table, or bio_os.get_deg_table
      if (
        req.code.includes('bio_os.get_dataset') ||
        req.code.includes('bio_os.get_table') ||
        req.code.includes('bio_os.get_deg_table')
      ) {
        await withTimeout(py.loadPackage('pandas'), 45_000, 'Loading pandas');
      }
      if (req.code.includes('matplotlib') || req.code.includes('plt.')) {
        await withTimeout(py.loadPackage('matplotlib'), 45_000, 'Loading matplotlib');
      }

      py.globals.set('_BIO_OS_DATASETS_JSON', JSON.stringify(req.datasets));
      py.globals.set('_BIO_OS_TABLES_JSON', JSON.stringify(req.dataTables ?? []));
      py.globals.set('_BIO_OS_DEG_JSON', JSON.stringify(req.degResults));
      await py.runPythonAsync(BIO_OS_PYTHON_BRIDGE);
      await py.runPythonAsync(PYTHON_NETWORK_LOCKDOWN);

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
        message: 'Executing cell in network-isolated CPython WebAssembly worker...',
      });

      await withTimeout(py.runPythonAsync(req.code), EXECUTION_TIMEOUT_MS, 'Python cell execution');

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

      const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
      const response: PyodideRunResponse = {
        id: req.id,
        kind: 'result',
        status: 'ran',
        runtime: 'pyodide-wasm',
        stdout: stdoutLines.join('\n').trim(),
        stderr: stderrLines.join('\n').trim(),
        table: meta.table ?? undefined,
        figureDataUrl: meta.figures[0]?.slice(0, 2_000_000),
        loggedResults: meta.results.slice(0, 25),
        loggedClaims: meta.claims.slice(0, 10),
        codeHash,
        randomSeed: seed,
        durationMs: Math.round(performance.now() - start),
        memoryBytes: typeof mem?.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : undefined,
      };
      self.postMessage(response);
    } finally {
      restoreNet();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const codeHash = await sha256Hex(typeof req.code === 'string' ? req.code : '').catch(() => '');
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
