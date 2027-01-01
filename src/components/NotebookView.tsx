import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Cpu, Play, Plus, Table2, Terminal } from 'lucide-react';
import { truncateHashMiddle } from '../lib/format';
import { buildPyodidePreludeDocs, type PyodideRunResponse } from '../lib/notebookKernel';
import { PYODIDE_UPGRADE_PATH_DOC } from '../lib/phase8';
import type { NotebookCell, ResearchProject } from '../lib/types';
import { DataEntryTableCell } from './DataEntryTableCell';

interface NotebookViewProps {
  project: ResearchProject;
  onIngestClientRun: (payload: Record<string, unknown>) => Promise<void>;
  onTableSync?: (payload: {
    cellId: string;
    title: string;
    tableData: { name: string; columns: string[]; rows: string[][]; description?: string };
  }) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  onNavigateVisuals: () => void;
  busy: boolean;
}

const SNIPPET_PRESETS = [
  {
    label: 'pandas DEG Filter',
    title: 'Filter Significant DEGs (pandas)',
    code: [
      'import pandas as pd',
      'df = bio_os.get_deg_table()',
      'sig = df[(df["padj"] <= 0.05) & (df["log2FoldChange"].abs() >= 1.5)].sort_values("log2FoldChange", ascending=False)',
      'print(f"Tested {len(df)} genes; {len(sig)} pass |log2FC| >= 1.5 & padj <= 0.05")',
      'bio_os.emit_table(sig[["gene", "pathway", "log2FoldChange", "padj", "robustness"]], max_rows=10)',
      'bio_os.log_result(f"Pandas DEG Filter (n={len(sig)})", {"significant": len(sig)})',
    ].join('\n'),
  },
  {
    label: 'matplotlib Histogram',
    title: 'Plot log2FC Distribution (matplotlib)',
    code: [
      'import numpy as np',
      'import matplotlib.pyplot as plt',
      'df = bio_os.get_deg_table()',
      'fig, ax = plt.subplots(figsize=(6.4, 3.0))',
      'ax.hist(df["log2FoldChange"], bins=18, color="#0F766E", edgecolor="#FCFCFA", alpha=0.88)',
      'ax.axvline(0, color="#6B7280", linestyle="--", linewidth=1)',
      'ax.set_title("Distribution of log2 Fold Changes (Pyodide matplotlib)")',
      'ax.set_xlabel("log2 Fold Change")',
      'ax.set_ylabel("Gene Count")',
      'bio_os.emit_figure(fig)',
      'print(f"Mean log2FC={np.mean(df[\'log2FoldChange\']):.3f}, SD={np.std(df[\'log2FoldChange\']):.3f}")',
    ].join('\n'),
  },
  {
    label: 'SciPy Rank-Sum Check',
    title: 'Verify DUSP6 via scipy.stats.mannwhitneyu',
    code: [
      'from scipy import stats',
      'df = bio_os.get_deg_table()',
      'row = df[df["gene"] == "DUSP6"].iloc[0]',
      'u, p = stats.mannwhitneyu(row["treatedCounts"], row["controlCounts"], alternative="two-sided")',
      'print(f"DUSP6 exact Mann-Whitney U={u}, p={p:.4f}")',
      'bio_os.log_result("SciPy DUSP6 Rank-Sum", {"uStat": float(u), "pValue": float(p)})',
    ].join('\n'),
  },
  {
    label: 'Register Typed Claim',
    title: 'Create Typed Claim from Python',
    code: [
      'df = bio_os.get_deg_table()',
      'egfr = df[df["gene"] == "EGFR"].iloc[0]',
      'lfc = float(egfr["log2FoldChange"])',
      'print(f"EGFR log2FC = {lfc:.3f}")',
      'bio_os.create_claim(',
      '    f"EGFR upregulation ({lfc:+.2f} log2FC) observed in resistant replicates",',
      '    "RES-003",',
      '    {"target": "EGFR", "metric": "log2FC", "op": ">", "value": 1.0, "maxPadj": 0.05}',
      ')',
    ].join('\n'),
  },
];

export function NotebookView({
  project,
  onIngestClientRun,
  onTableSync,
  onInspectNode,
  onNavigateVisuals,
  busy,
}: NotebookViewProps) {
  const [drafts, setDrafts] = useState<Record<string, { title: string; code: string; seed: number }>>(() => {
    const init: Record<string, { title: string; code: string; seed: number }> = {};
    for (const c of project.notebookCells) {
      init[c.id] = { title: c.title, code: c.code, seed: c.randomSeed ?? 42 };
    }
    return init;
  });

  const [newCellTitle, setNewCellTitle] = useState(SNIPPET_PRESETS[0].title);
  const [newCellCode, setNewCellCode] = useState(SNIPPET_PRESETS[0].code);
  const [newCellSeed, setNewCellSeed] = useState(42);
  const [showNew, setShowNew] = useState(false);
  const [localTableCells, setLocalTableCells] = useState<NotebookCell[]>([]);

  const workerRef = useRef<Worker | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [runtimeMessage, setRuntimeMessage] = useState('');
  const [liveMeta, setLiveMeta] = useState<
    Record<string, { verified: boolean; durationMs: number; memoryBytes?: number; ranAt: string }>
  >({});

  const computeBrowserSha256 = async (text: string): Promise<string> => {
    const bytes = new TextEncoder().encode(text);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  };

  const clearWatchdog = () => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearWatchdog();
      workerRef.current?.terminate();
    };
  }, []);

  const cancelExecution = (reason = 'Execution cancelled by user.') => {
    clearWatchdog();
    workerRef.current?.terminate();
    workerRef.current = null;
    setRunningCellId(null);
    setRuntimeMessage(reason);
  };

  const getDraft = (cell: NotebookCell) =>
    drafts[cell.id] ?? { title: cell.title, code: cell.code, seed: cell.randomSeed ?? 42 };

  const updateDraft = (
    cellId: string,
    field: 'title' | 'code' | 'seed',
    val: string | number,
    fallback: NotebookCell
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [cellId]: {
        title: field === 'title' ? String(val) : prev[cellId]?.title ?? fallback.title,
        code: field === 'code' ? String(val) : prev[cellId]?.code ?? fallback.code,
        seed: field === 'seed' ? Number(val) || 42 : prev[cellId]?.seed ?? fallback.randomSeed ?? 42,
      },
    }));
  };

  const executeInPyodide = (cellId: string, title: string, code: string, randomSeed: number) => {
    clearWatchdog();
    setRunningCellId(cellId);
    setRuntimeMessage('Initializing isolated Pyodide CPython WASM worker…');

    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('../workers/pyodideWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = workerRef.current;
    const reqId = `py-${Date.now()}`;

    const handleMsg = async (
      event: MessageEvent<PyodideRunResponse | { id: string; kind: 'progress'; message: string }>
    ) => {
      if (event.data.id !== reqId) return;
      if (event.data.kind === 'progress') {
        setRuntimeMessage(event.data.message);
        return;
      }
      clearWatchdog();
      worker.removeEventListener('message', handleMsg);
      const res = event.data as PyodideRunResponse;
      const expectedDigest = await computeBrowserSha256(code);
      const digestVerified = Boolean(res.codeHash) && res.codeHash.toLowerCase() === expectedDigest;
      setLiveMeta((prev) => ({
        ...prev,
        [cellId]: {
          verified: digestVerified,
          durationMs: res.durationMs,
          memoryBytes: res.memoryBytes,
          ranAt: new Date().toISOString(),
        },
      }));
      setRunningCellId(null);
      setRuntimeMessage(
        digestVerified
          ? ''
          : 'Warning: Pyodide worker returned a code SHA-256 digest mismatch; cell output could not be verified.'
      );

      await onIngestClientRun({
        engine: 'pyodide',
        cellId,
        title,
        code,
        status: res.status,
        stdout: res.stdout,
        stderr: res.stderr,
        table: res.table,
        figureDataUrl: res.figureDataUrl,
        loggedResults: res.loggedResults,
        loggedClaims: res.loggedClaims,
        codeHash: digestVerified ? expectedDigest : res.codeHash,
        randomSeed: res.randomSeed,
        durationMs: res.durationMs,
        memoryBytes: res.memoryBytes,
      });
    };

    worker.addEventListener('message', handleMsg);
    watchdogRef.current = window.setTimeout(() => {
      worker.removeEventListener('message', handleMsg);
      cancelExecution('Execution timed out after 45s. Isolated Pyodide worker terminated.');
    }, 45_000);
    const allCells = [
      ...project.notebookCells,
      ...localTableCells.filter((lc) => !project.notebookCells.some((c) => c.id === lc.id)),
    ];
    worker.postMessage({
      id: reqId,
      code,
      randomSeed,
      datasets: project.datasets.map((d) => ({
        id: d.id,
        name: d.name,
        format: d.format,
        rawContent: d.rawContent,
        checksumSha256: d.checksumSha256,
      })),
      dataTables: allCells
        .filter((c) => c.kind === 'table_entry' && c.tableData)
        .map((c) => c.tableData!),
      degResults: project.degResults,
    });
  };

  const handleAddAndRun = (e: React.FormEvent) => {
    e.preventDefault();
    const cellId = `CELL-${Date.now()}`;
    executeInPyodide(cellId, newCellTitle, newCellCode, newCellSeed);
    setShowNew(false);
  };

  const isWorking = busy || runningCellId !== null;

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-6">
      <header className="pb-5 border-b border-[var(--border-hairline)] flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-[12px] font-mono text-[var(--status-valid)]">
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span>Pyodide CPython WASM v0.27.3 · numpy / pandas / scipy / matplotlib</span>
          </div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Executable Notebook
          </h1>
          <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
            Deterministic Python cells run inside an isolated WebWorker with SHA-256 code digests and automatic evidence graph logging.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onTableSync && (
            <button
              type="button"
              onClick={() => {
                const tableNum =
                  project.notebookCells.filter((c) => c.kind === 'table_entry').length +
                  localTableCells.length +
                  1;
                const cellId = `CELL-TBL-${Date.now()}`;
                const nextCell: NotebookCell = {
                  id: cellId,
                  title: `Structured Data Table ${tableNum}`,
                  language: 'python',
                  runtime: 'pyodide-wasm',
                  kind: 'table_entry',
                  code: `# Synced Data Entry Table: bio_os.get_table("sample_sheet_${tableNum}")`,
                  randomSeed: 42,
                  status: 'idle',
                  stdout: '',
                  stderr: '',
                  tableData: {
                    name: `sample_sheet_${tableNum}`,
                    columns: ['sample', 'condition', 'count'],
                    rows: [
                      ['ctrl_1', 'control', '120'],
                      ['ctrl_2', 'control', '134'],
                      ['trt_1', 'treated', '412'],
                    ],
                    updatedAt: new Date().toISOString(),
                  },
                };
                setLocalTableCells((prev) => [nextCell, ...prev]);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Table2 className="w-3.5 h-3.5" />
              New Data Table Cell
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Cell
          </button>
        </div>
      </header>

      {runtimeMessage && (
        <div className="px-4 py-2.5 bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-[2px] text-[12px] font-mono text-[var(--ink-primary)] flex items-center justify-between gap-3">
          <span>{runtimeMessage}</span>
          {runningCellId && (
            <button
              type="button"
              onClick={() => cancelExecution()}
              className="px-2 py-0.5 text-[11px] font-sans font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-[2px] cursor-pointer shrink-0"
            >
              Cancel Run
            </button>
          )}
        </div>
      )}

      {/* Template Selector + Bridge Bindings */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-[var(--ink-muted)] mr-1">Insert template:</span>
          {SNIPPET_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setNewCellTitle(preset.title);
                setNewCellCode(preset.code);
                setShowNew(true);
              }}
              className="px-2.5 py-1 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-primary)] rounded-[2px] instrument-ease whitespace-nowrap cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <details className="border-t border-b border-[var(--border-hairline)] py-2 text-[12px]">
          <summary className="font-mono text-[var(--ink-secondary)] cursor-pointer hover:text-[var(--ink-primary)]">
            View bio_os Python bridge bindings
          </summary>
          <pre className="mt-2.5 font-mono text-[12px] text-[var(--ink-secondary)] whitespace-pre-wrap leading-relaxed bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 rounded-[2px]">
            {buildPyodidePreludeDocs()}
          </pre>
        </details>

        <details
          className="border-b border-[var(--border-hairline)] py-2 text-[12px]"
          data-testid="pyodide-upgrade-path"
        >
          <summary className="font-mono text-[var(--ink-secondary)] cursor-pointer hover:text-[var(--ink-primary)]">
            Pyodide Runtime &amp; Upgrade Path ({PYODIDE_UPGRADE_PATH_DOC.currentVersion})
          </summary>
          <div className="mt-2.5 space-y-2 bg-[var(--bg-panel)] border border-[var(--border-hairline)] p-4 rounded-[2px] text-[12px] text-[var(--ink-secondary)] leading-relaxed">
            <p className="font-medium text-[var(--ink-primary)]">
              {PYODIDE_UPGRADE_PATH_DOC.targetStrategy}
            </p>
            <ul className="list-disc pl-5 space-y-1">
              {PYODIDE_UPGRADE_PATH_DOC.notes.map((note, i) => (
                <li key={i}>{note}</li>
              ))}
            </ul>
          </div>
        </details>
      </section>

      {showNew && (
        <form
          onSubmit={handleAddAndRun}
          className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              aria-label="New cell title"
              value={newCellTitle}
              onChange={(e) => setNewCellTitle(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-1.5 text-[14px] font-medium bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
            <label className="inline-flex items-center gap-1.5 text-[12px] font-mono text-[var(--ink-muted)]">
              seed
              <input
                type="number"
                value={newCellSeed}
                onChange={(e) => setNewCellSeed(Number(e.target.value) || 42)}
                className="w-20 px-2 py-1 bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-primary)] tabular-nums"
              />
            </label>
          </div>
          <textarea
            aria-label="New cell Python code"
            rows={7}
            spellCheck={false}
            value={newCellCode}
            onChange={(e) => setNewCellCode(e.target.value)}
            className="dark-scrollbar w-full p-4 font-mono text-[12px] leading-[1.65] bg-[var(--code-bg)] text-[var(--code-fg)] border border-[var(--border-hairline)] rounded-[2px] focus:outline-none focus:border-[var(--accent-focus)]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-3 py-1.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isWorking}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run in Pyodide &amp; Log
            </button>
          </div>
        </form>
      )}

      {/* Literary Code & Structured Data Entry Cells */}
      <div className="space-y-6 pb-8">
        {[
          ...localTableCells.filter((lc) => !project.notebookCells.some((c) => c.id === lc.id)),
          ...project.notebookCells,
        ].map((cell, idx) => {
          if (cell.kind === 'table_entry' && onTableSync) {
            return (
              <article key={cell.id} className="border-t border-[var(--border-hairline)] pt-5 space-y-2">
                <DataEntryTableCell
                  cell={cell}
                  onSync={async (payload) => {
                    await onTableSync(payload);
                    setLocalTableCells((prev) => prev.filter((c) => c.id !== payload.cellId));
                  }}
                />
              </article>
            );
          }
          const draft = getDraft(cell);
          const isThisRunning = runningCellId === cell.id;
          return (
            <article key={cell.id} className="border-t border-[var(--border-hairline)] pt-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-baseline gap-3 min-w-0 flex-1">
                  <span className="font-mono text-[12px] text-[var(--ink-muted)] tabular-nums shrink-0">
                    In [{idx + 1}]
                  </span>
                  <input
                    type="text"
                    aria-label={`Title for ${cell.id}`}
                    value={draft.title}
                    onChange={(e) => updateDraft(cell.id, 'title', e.target.value, cell)}
                    className="bg-transparent font-serif text-[18px] font-medium text-[var(--ink-primary)] focus:outline-none focus:underline min-w-[200px] flex-1"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-[12px] font-mono text-[var(--ink-muted)]">
                    seed
                    <input
                      type="number"
                      aria-label={`Random seed for ${cell.id}`}
                      value={draft.seed}
                      onChange={(e) => updateDraft(cell.id, 'seed', Number(e.target.value) || 42, cell)}
                      className="w-16 px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-primary)] tabular-nums"
                    />
                  </label>
                  {cell.stale && (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-mono font-medium border rounded-[2px] whitespace-nowrap"
                      style={{
                        color: 'var(--status-stale)',
                        borderColor: 'var(--status-stale)',
                        backgroundColor: 'var(--status-stale-bg)',
                      }}
                      title={cell.staleReason || 'Upstream data table edited since last run.'}
                    >
                      <AlertTriangle className="w-3 h-3" />
                      STALE · UPSTREAM TABLE EDITED
                    </span>
                  )}
                  {(() => {
                    const isFixtureSnapshot = cell.status === 'ran' && !cell.codeHash;
                    const isCodeModified = Boolean(cell.codeHash) && draft.code !== cell.code;
                    const isLiveVerified =
                      cell.status === 'ran' && Boolean(cell.codeHash) && draft.code === cell.code;
                    const meta = liveMeta[cell.id];
                    const durationMs = meta?.durationMs ?? cell.lastDurationMs;
                    const memoryBytes = meta?.memoryBytes ?? cell.lastMemoryBytes;
                    const ranAt = meta?.ranAt ?? cell.lastRunAt;

                    if (isFixtureSnapshot) {
                      return (
                        <span
                          className="px-2 py-0.5 text-[10.5px] font-mono font-medium border rounded-[2px] whitespace-nowrap"
                          style={{
                            color: 'var(--status-stale)',
                            borderColor: 'var(--status-stale)',
                            backgroundColor: 'var(--status-stale-bg)',
                          }}
                          title="Pre-computed seed fixture snapshot. Click Run Cell to execute live inside Pyodide CPython WASM."
                        >
                          PRE-COMPUTED SNAPSHOT
                        </span>
                      );
                    }
                    if (isCodeModified) {
                      return (
                        <span
                          className="px-2 py-0.5 text-[10.5px] font-mono font-medium border rounded-[2px] whitespace-nowrap"
                          style={{
                            color: 'var(--status-stale)',
                            borderColor: 'var(--status-stale)',
                            backgroundColor: 'var(--status-stale-bg)',
                          }}
                          title="Source code edited since last Pyodide run. Re-run to verify SHA-256 digest."
                        >
                          EDITED · RE-RUN TO VERIFY
                        </span>
                      );
                    }
                    if (isLiveVerified) {
                      const memMb =
                        typeof memoryBytes === 'number' && memoryBytes > 0
                          ? ` · ${(memoryBytes / (1024 * 1024)).toFixed(1)} MB`
                          : '';
                      const dur = typeof durationMs === 'number' ? ` · ${durationMs}ms` : '';
                      const ts = ranAt ? ` · ${new Date(ranAt).toLocaleTimeString()}` : '';
                      return (
                        <span
                          className="px-2 py-0.5 text-[10.5px] font-mono font-medium border rounded-[2px] whitespace-nowrap"
                          style={{
                            color: 'var(--status-valid)',
                            borderColor: 'var(--status-valid)',
                            backgroundColor: 'var(--status-valid-bg)',
                          }}
                          title={`Live Pyodide WASM execution · SHA-256: ${cell.codeHash}`}
                        >
                          LIVE EXECUTED (SHA-256 verified){dur}{memMb}{ts}
                        </span>
                      );
                    }
                    if (cell.status === 'error') {
                      return (
                        <span
                          className="px-2 py-0.5 text-[10.5px] font-mono font-medium border rounded-[2px] whitespace-nowrap"
                          style={{
                            color: 'var(--status-invalid)',
                            borderColor: 'var(--status-invalid)',
                            backgroundColor: 'var(--status-invalid-bg)',
                          }}
                        >
                          EXECUTION ERROR
                        </span>
                      );
                    }
                    return (
                      <span className="px-2 py-0.5 text-[10.5px] font-mono border border-[var(--border-hairline)] text-[var(--ink-muted)] rounded-[2px] whitespace-nowrap">
                        NOT EXECUTED
                      </span>
                    );
                  })()}
                  {cell.codeHash && (
                    <span className="text-[12px] font-mono text-[var(--ink-muted)] tabular-nums" title={cell.codeHash}>
                      sha:{truncateHashMiddle(cell.codeHash, 6, 4)}
                    </span>
                  )}
                  {cell.generatedNodeId && (
                    <button
                      type="button"
                      onClick={() => onInspectNode(cell.generatedNodeId!)}
                      className="inline-flex items-center gap-1 text-[12px] font-mono font-medium text-[var(--status-valid)] hover:underline cursor-pointer"
                    >
                      [{cell.generatedNodeId}]
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => executeInPyodide(cell.id, draft.title, draft.code, draft.seed)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] instrument-ease whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    {isThisRunning ? 'Running…' : 'Run Cell'}
                  </button>
                </div>
              </div>

              <div className="p-4 bg-[var(--code-bg)] border border-[var(--border-hairline)] rounded-[2px]">
                <textarea
                  aria-label={`Code editor for ${cell.title}`}
                  rows={Math.max(4, draft.code.split('\n').length)}
                  spellCheck={false}
                  value={draft.code}
                  onChange={(e) => updateDraft(cell.id, 'code', e.target.value, cell)}
                  className="dark-scrollbar w-full font-mono text-[12px] leading-[1.65] bg-transparent text-[var(--code-fg)] focus:outline-none resize-y"
                />
              </div>

              {(cell.stdout || cell.stderr || cell.table || cell.figureDataUrl) && (
                <div className="bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px] p-4 space-y-4">
                  {cell.stdout && (
                    <div className="flex items-start gap-2.5">
                      <Terminal className="w-3.5 h-3.5 text-[var(--ink-muted)] mt-0.5 shrink-0" />
                      <pre className="font-mono text-[12px] whitespace-pre-wrap leading-relaxed text-[var(--ink-secondary)]">
                        {cell.stdout}
                      </pre>
                    </div>
                  )}

                  {cell.stderr && (
                    <pre className="font-mono text-[12px] whitespace-pre-wrap leading-relaxed text-[var(--status-invalid)] bg-[var(--status-invalid-bg)] border border-[var(--status-invalid)]/40 rounded-[2px] p-3">
                      {cell.stderr}
                    </pre>
                  )}

                  {cell.figureDataUrl && (
                    <div className="border border-[var(--border-hairline)] rounded-[2px] p-3 bg-[#FCFCFA] inline-block max-w-full">
                      <img
                        src={cell.figureDataUrl}
                        alt={`Matplotlib figure output from ${cell.title}`}
                        className="max-w-full h-auto"
                      />
                    </div>
                  )}

                  {cell.table && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[12px]">
                        <caption className="sr-only">
                          Execution output table for {cell.title}
                        </caption>
                        <thead>
                          <tr className="border-b border-[var(--border-strong)] text-[var(--ink-muted)]">
                            {cell.table.columns.map((col) => (
                              <th key={col} scope="col" className="py-1.5 pr-4 font-medium">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-hairline)] font-mono tabular-nums">
                          {cell.table.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-[var(--bg-hover)] instrument-ease">
                              {row.map((val, cIdx) =>
                                cIdx === 0 ? (
                                  <th
                                    key={cIdx}
                                    scope="row"
                                    className="py-1.5 pr-4 font-normal text-left text-[var(--ink-primary)] whitespace-nowrap"
                                  >
                                    {String(val)}
                                  </th>
                                ) : (
                                  <td key={cIdx} className="py-1.5 pr-4 text-[var(--ink-primary)] whitespace-nowrap">
                                    {String(val)}
                                  </td>
                                )
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {cell.chartKind && cell.chartKind !== 'none' && (
                    <button
                      type="button"
                      onClick={onNavigateVisuals}
                      className="text-[12px] font-medium text-[var(--accent-focus)] hover:underline cursor-pointer"
                    >
                      Open interactive {cell.chartKind} plot in Visuals →
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
