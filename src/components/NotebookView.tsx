import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Cpu, Play, Plus, Terminal } from 'lucide-react';
import { buildPyodidePreludeDocs, type PyodideRunResponse } from '../lib/notebookKernel';
import type { NotebookCell, ResearchProject } from '../lib/types';

interface NotebookViewProps {
  project: ResearchProject;
  onIngestClientRun: (payload: Record<string, unknown>) => Promise<void>;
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
      'ax.hist(df["log2FoldChange"], bins=18, color="#1D4ED8", edgecolor="white", alpha=0.88)',
      'ax.axvline(0, color="#64748B", linestyle="--", linewidth=1)',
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

  const workerRef = useRef<Worker | null>(null);
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [runtimeMessage, setRuntimeMessage] = useState('');

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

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
      worker.removeEventListener('message', handleMsg);
      const res = event.data as PyodideRunResponse;
      setRunningCellId(null);
      setRuntimeMessage('');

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
        codeHash: res.codeHash,
        randomSeed: res.randomSeed,
      });
    };

    worker.addEventListener('message', handleMsg);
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
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-[#0F766E] mb-1">
            <Cpu className="w-3.5 h-3.5" />
            Pyodide CPython WASM v0.27.3 · Real numpy / pandas / scipy / matplotlib
          </div>
          <h1 className="text-xl font-semibold text-slate-900">Executable Research Notebook</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Executes genuine Python inside an isolated WebWorker with deterministic seeding, SHA-256 code hashing, inline matplotlib PNG capture, and automatic provenance graph logging.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Cell
        </button>
      </div>

      {runtimeMessage && (
        <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-md text-xs font-mono text-[#1E3A8A]">
          {runtimeMessage}
        </div>
      )}

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500 font-medium mr-1">Insert Python template:</span>
        {SNIPPET_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              setNewCellTitle(preset.title);
              setNewCellCode(preset.code);
              setShowNew(true);
            }}
            className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <details className="bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5 text-xs">
        <summary className="font-mono font-medium text-slate-700 cursor-pointer">
          View available bio_os Python bridge bindings
        </summary>
        <pre className="mt-2 font-mono text-[11px] text-slate-600 whitespace-pre-wrap leading-relaxed">
          {buildPyodidePreludeDocs()}
        </pre>
      </details>

      {showNew && (
        <form onSubmit={handleAddAndRun} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              aria-label="New cell title"
              value={newCellTitle}
              onChange={(e) => setNewCellTitle(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-1.5 text-sm font-medium bg-slate-50 border border-slate-200 rounded-md"
            />
            <label className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-600">
              seed:
              <input
                type="number"
                value={newCellSeed}
                onChange={(e) => setNewCellSeed(Number(e.target.value) || 42)}
                className="w-20 px-2 py-1 bg-slate-50 border border-slate-200 rounded"
              />
            </label>
          </div>
          <textarea
            aria-label="New cell Python code"
            rows={7}
            spellCheck={false}
            value={newCellCode}
            onChange={(e) => setNewCellCode(e.target.value)}
            className="w-full p-3.5 font-mono text-xs bg-[#0F172A] text-slate-100 rounded-md border border-slate-700"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isWorking}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run in Pyodide &amp; Log
            </button>
          </div>
        </form>
      )}

      {/* Existing Cells */}
      <div className="space-y-5">
        {project.notebookCells.map((cell, idx) => {
          const draft = getDraft(cell);
          const isThisRunning = runningCellId === cell.id;
          return (
            <div key={cell.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="font-mono text-xs text-slate-400 tabular-nums">In [{idx + 1}]</span>
                  <input
                    type="text"
                    aria-label={`Title for ${cell.id}`}
                    value={draft.title}
                    onChange={(e) => updateDraft(cell.id, 'title', e.target.value, cell)}
                    className="bg-transparent text-sm font-semibold text-slate-900 focus:outline-none focus:underline min-w-[200px] flex-1"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                    seed
                    <input
                      type="number"
                      aria-label={`Random seed for ${cell.id}`}
                      value={draft.seed}
                      onChange={(e) => updateDraft(cell.id, 'seed', Number(e.target.value) || 42, cell)}
                      className="w-14 px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-800"
                    />
                  </label>
                  {cell.codeHash && (
                    <span className="text-[11px] font-mono text-slate-400" title={cell.codeHash}>
                      sha:{cell.codeHash.slice(0, 8)}
                    </span>
                  )}
                  {cell.generatedNodeId && (
                    <button
                      type="button"
                      onClick={() => onInspectNode(cell.generatedNodeId!)}
                      className="inline-flex items-center gap-1 text-xs font-mono font-medium text-[#0F766E] hover:underline cursor-pointer"
                    >
                      Logged [{cell.generatedNodeId}]
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => executeInPyodide(cell.id, draft.title, draft.code, draft.seed)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    {isThisRunning ? 'Running…' : 'Run Cell'}
                  </button>
                </div>
              </div>

              <div className="p-4 bg-[#0F172A]">
                <textarea
                  aria-label={`Code editor for ${cell.title}`}
                  rows={Math.max(4, draft.code.split('\n').length)}
                  spellCheck={false}
                  value={draft.code}
                  onChange={(e) => updateDraft(cell.id, 'code', e.target.value, cell)}
                  className="w-full font-mono text-xs leading-relaxed bg-transparent text-slate-100 focus:outline-none resize-y"
                />
              </div>

              {(cell.stdout || cell.stderr || cell.table || cell.figureDataUrl) && (
                <div className="border-t border-slate-200 p-4 space-y-4 bg-white">
                  {cell.stdout && (
                    <div className="flex items-start gap-2">
                      <Terminal className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                      <pre className="font-mono text-xs whitespace-pre-wrap leading-relaxed text-slate-700">
                        {cell.stdout}
                      </pre>
                    </div>
                  )}

                  {cell.stderr && (
                    <pre className="font-mono text-xs whitespace-pre-wrap leading-relaxed text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                      {cell.stderr}
                    </pre>
                  )}

                  {cell.figureDataUrl && (
                    <div className="border border-slate-200 rounded-md p-3 bg-white inline-block max-w-full">
                      <img
                        src={cell.figureDataUrl}
                        alt={`Matplotlib figure output from ${cell.title}`}
                        className="max-w-full h-auto rounded"
                      />
                    </div>
                  )}

                  {cell.table && (
                    <div className="overflow-x-auto border border-slate-200 rounded-md">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                            {cell.table.columns.map((col) => (
                              <th key={col} className="py-2 px-3 font-medium">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                          {cell.table.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-slate-50">
                              {row.map((val, cIdx) => (
                                <td key={cIdx} className="py-2 px-3 text-slate-800 whitespace-nowrap">
                                  {String(val)}
                                </td>
                              ))}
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
                      className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      Open interactive {cell.chartKind} plot in Visuals →
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
