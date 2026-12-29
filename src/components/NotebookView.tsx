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
      'ax.hist(df["log2FoldChange"], bins=18, color="#1B3F6E", edgecolor="#FFFEFC", alpha=0.9)',
      'ax.axvline(0, color="#6E6A62", linestyle="--", linewidth=1)',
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
    <div className="space-y-8">
      {/* Masthead */}
      <header className="pb-6 border-b border-[#141413] flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-mono text-[#115E49]">
            <Cpu className="w-3.5 h-3.5" />
            Pyodide CPython WASM v0.27.3 · Real numpy / pandas / scipy / matplotlib
          </div>
          <h1 className="font-display text-[clamp(1.75rem,3vw,2.4rem)] font-medium tracking-[-0.02em] leading-[1.1] text-[#141413]">
            Executable Research Manuscript
          </h1>
          <p className="text-sm text-[#43413D] leading-relaxed">
            Genuine Python executed inside an isolated WebWorker with deterministic seeding, SHA-256 code digests, inline matplotlib PNG capture, and automatic provenance graph logging.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New Cell
        </button>
      </header>

      {runtimeMessage && (
        <div className="px-4 py-2.5 bg-[#F0EDE6] border border-[#C8C1B2] rounded-[2px] text-xs font-mono text-[#141413]">
          {runtimeMessage}
        </div>
      )}

      {/* Template Selector + Bridge Bindings */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[#6E6A62] font-medium mr-1">Insert Python template</span>
          {SNIPPET_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setNewCellTitle(preset.title);
                setNewCellCode(preset.code);
                setShowNew(true);
              }}
              className="px-3 py-1.5 bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] text-[#141413] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <details className="border-t border-b border-[#DCD7CC] py-2.5 text-xs">
          <summary className="font-mono font-medium text-[#43413D] cursor-pointer hover:text-[#141413]">
            View available bio_os Python bridge bindings
          </summary>
          <pre className="mt-2.5 font-mono text-[11px] text-[#43413D] whitespace-pre-wrap leading-relaxed bg-[#FFFEFC] border border-[#DCD7CC] p-4 rounded-[2px]">
            {buildPyodidePreludeDocs()}
          </pre>
        </details>
      </section>

      {showNew && (
        <form onSubmit={handleAddAndRun} className="bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              aria-label="New cell title"
              value={newCellTitle}
              onChange={(e) => setNewCellTitle(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-1.5 font-display text-base bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
            <label className="inline-flex items-center gap-1.5 text-xs font-mono text-[#6E6A62]">
              seed
              <input
                type="number"
                value={newCellSeed}
                onChange={(e) => setNewCellSeed(Number(e.target.value) || 42)}
                className="w-20 px-2 py-1 bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
              />
            </label>
          </div>
          <textarea
            aria-label="New cell Python code"
            rows={7}
            spellCheck={false}
            value={newCellCode}
            onChange={(e) => setNewCellCode(e.target.value)}
            className="w-full p-4 font-mono text-xs leading-[1.7] bg-[#141413] text-[#F7F5F0] rounded-[2px]"
          />
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-3 py-1.5 text-xs text-[#6E6A62] hover:text-[#141413] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isWorking}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] disabled:bg-[#C8C1B2] rounded-[2px] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run in Pyodide &amp; Log
            </button>
          </div>
        </form>
      )}

      {/* Literary Code Cells */}
      <div className="space-y-8">
        {project.notebookCells.map((cell, idx) => {
          const draft = getDraft(cell);
          const isThisRunning = runningCellId === cell.id;
          return (
            <article key={cell.id} className="border-t border-[#DCD7CC] pt-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-baseline gap-3 min-w-0 flex-1">
                  <span className="font-mono text-xs text-[#8F897D] tabular-nums shrink-0">
                    In [{idx + 1}]
                  </span>
                  <input
                    type="text"
                    aria-label={`Title for ${cell.id}`}
                    value={draft.title}
                    onChange={(e) => updateDraft(cell.id, 'title', e.target.value, cell)}
                    className="bg-transparent font-display text-[19px] font-medium text-[#141413] focus:outline-none focus:underline min-w-[220px] flex-1"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#6E6A62]">
                    seed
                    <input
                      type="number"
                      aria-label={`Random seed for ${cell.id}`}
                      value={draft.seed}
                      onChange={(e) => updateDraft(cell.id, 'seed', Number(e.target.value) || 42, cell)}
                      className="w-16 px-2 py-1 bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
                    />
                  </label>
                  {cell.codeHash && (
                    <span className="text-[11px] font-mono text-[#8F897D]" title={cell.codeHash}>
                      sha:{cell.codeHash.slice(0, 8)}
                    </span>
                  )}
                  {cell.generatedNodeId && (
                    <button
                      type="button"
                      onClick={() => onInspectNode(cell.generatedNodeId!)}
                      className="inline-flex items-center gap-1 text-xs font-mono font-medium text-[#115E49] hover:underline cursor-pointer"
                    >
                      [{cell.generatedNodeId}]
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => executeInPyodide(cell.id, draft.title, draft.code, draft.seed)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] disabled:bg-[#C8C1B2] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    {isThisRunning ? 'Running…' : 'Run Cell'}
                  </button>
                </div>
              </div>

              {/* Obsidian Ink Code Plate */}
              <div className="p-5 bg-[#141413] rounded-[2px]">
                <textarea
                  aria-label={`Code editor for ${cell.title}`}
                  rows={Math.max(4, draft.code.split('\n').length)}
                  spellCheck={false}
                  value={draft.code}
                  onChange={(e) => updateDraft(cell.id, 'code', e.target.value, cell)}
                  className="w-full font-mono text-xs leading-[1.7] bg-transparent text-[#F7F5F0] focus:outline-none resize-y"
                />
              </div>

              {/* Archival Vellum Output Plate */}
              {(cell.stdout || cell.stderr || cell.table || cell.figureDataUrl) && (
                <div className="bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] p-5 space-y-4">
                  {cell.stdout && (
                    <div className="flex items-start gap-2.5">
                      <Terminal className="w-3.5 h-3.5 text-[#8F897D] mt-0.5 shrink-0" />
                      <pre className="font-mono text-xs whitespace-pre-wrap leading-relaxed text-[#43413D]">
                        {cell.stdout}
                      </pre>
                    </div>
                  )}

                  {cell.stderr && (
                    <pre className="font-mono text-xs whitespace-pre-wrap leading-relaxed text-[#9B2C2C] bg-[#FAEDED] border border-[#E0B4B4] rounded-[2px] p-3">
                      {cell.stderr}
                    </pre>
                  )}

                  {cell.figureDataUrl && (
                    <div className="border border-[#DCD7CC] rounded-[2px] p-3 bg-[#FFFEFC] inline-block max-w-full">
                      <img
                        src={cell.figureDataUrl}
                        alt={`Matplotlib figure output from ${cell.title}`}
                        className="max-w-full h-auto"
                      />
                    </div>
                  )}

                  {cell.table && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#141413] text-[#6E6A62]">
                            {cell.table.columns.map((col) => (
                              <th key={col} className="py-2 pr-4 font-normal">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#DCD7CC] font-mono tabular-nums">
                          {cell.table.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-[#F7F5F0]/70">
                              {row.map((val, cIdx) => (
                                <td key={cIdx} className="py-2 pr-4 text-[#141413] whitespace-nowrap">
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
                      className="text-xs font-medium text-[#1B3F6E] hover:underline cursor-pointer"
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
