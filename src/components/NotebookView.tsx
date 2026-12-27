import { useState } from 'react';
import { ArrowRight, Play, Plus, Terminal } from 'lucide-react';
import type { NotebookCell, ResearchProject } from '../lib/types';

interface NotebookViewProps {
  project: ResearchProject;
  onExecuteCell: (cellId: string, title: string, code: string) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  onNavigateVisuals: () => void;
  busy: boolean;
}

const SNIPPET_PRESETS = [
  {
    label: 'Filter High-Confidence DEGs',
    title: 'Strict DEG Filter (|log2FC| >= 1.5)',
    code: `# Filter strong differential expression hits and write node to graph\ndeg = filter_deg(lfc=1.5, padj=0.05)\ntop_genes(n=6)`,
  },
  {
    label: 'Record Verified Claim',
    title: 'Register EGFR Bypass Claim',
    code: `create_claim("EGFR upregulation exceeds 2-fold in resistant replicates", evidence="RES-003")`,
  },
  {
    label: 'Check FASTQ QC',
    title: 'Verify QC Summary Thresholds',
    code: `qc_summary()`,
  },
  {
    label: 'Compute Sequence GC%',
    title: 'KRAS Amplicon GC Content',
    code: `compute_gc("ATGACTGAATATAAACTTGTGGTAGTTGGAGCTGGTGGCGTAGGCAAGAG")`,
  },
];

export function NotebookView({
  project,
  onExecuteCell,
  onInspectNode,
  onNavigateVisuals,
  busy,
}: NotebookViewProps) {
  const [drafts, setDrafts] = useState<Record<string, { title: string; code: string }>>(() => {
    const init: Record<string, { title: string; code: string }> = {};
    for (const c of project.notebookCells) {
      init[c.id] = { title: c.title, code: c.code };
    }
    return init;
  });

  const [newCellTitle, setNewCellTitle] = useState('New Exploratory Analysis');
  const [newCellCode, setNewCellCode] = useState(SNIPPET_PRESETS[0].code);
  const [showNew, setShowNew] = useState(false);

  const getDraft = (cell: NotebookCell) =>
    drafts[cell.id] ?? { title: cell.title, code: cell.code };

  const updateDraft = (cellId: string, field: 'title' | 'code', val: string, fallback: NotebookCell) => {
    setDrafts((prev) => ({
      ...prev,
      [cellId]: {
        title: field === 'title' ? val : prev[cellId]?.title ?? fallback.title,
        code: field === 'code' ? val : prev[cellId]?.code ?? fallback.code,
      },
    }));
  };

  const handleAddAndRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const cellId = `CELL-${Date.now()}`;
    await onExecuteCell(cellId, newCellTitle, newCellCode);
    setShowNew(false);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Executable Research Notebook</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Run deterministic Python-compatible bioinformatics cells against project data. Every execution records its code hash and writes an output node to the knowledge graph.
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

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-slate-500 font-medium mr-1">Insert template:</span>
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

      {showNew && (
        <form
          onSubmit={handleAddAndRun}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
        >
          <input
            type="text"
            aria-label="New cell title"
            value={newCellTitle}
            onChange={(e) => setNewCellTitle(e.target.value)}
            className="w-full px-3 py-1.5 text-sm font-medium bg-slate-50 border border-slate-200 rounded-md"
          />
          <textarea
            aria-label="New cell Python code"
            rows={4}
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
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run &amp; Log to Graph
            </button>
          </div>
        </form>
      )}

      {/* Existing Cells */}
      <div className="space-y-5">
        {project.notebookCells.map((cell, idx) => {
          const draft = getDraft(cell);
          return (
            <div key={cell.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    In [{idx + 1}]
                  </span>
                  <input
                    type="text"
                    aria-label={`Title for ${cell.id}`}
                    value={draft.title}
                    onChange={(e) => updateDraft(cell.id, 'title', e.target.value, cell)}
                    className="bg-transparent text-sm font-semibold text-slate-900 focus:outline-none focus:underline min-w-[200px] flex-1"
                  />
                </div>
                <div className="flex items-center gap-3">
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
                    disabled={busy}
                    onClick={() => onExecuteCell(cell.id, draft.title, draft.code)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    Run Cell
                  </button>
                </div>
              </div>

              <div className="p-4 bg-[#0F172A]">
                <textarea
                  aria-label={`Code editor for ${cell.title}`}
                  rows={Math.max(3, draft.code.split('\n').length)}
                  spellCheck={false}
                  value={draft.code}
                  onChange={(e) => updateDraft(cell.id, 'code', e.target.value, cell)}
                  className="w-full font-mono text-xs leading-relaxed bg-transparent text-slate-100 focus:outline-none resize-y"
                />
              </div>

              {cell.stdout && (
                <div className="border-t border-slate-200 p-4 space-y-4 bg-white">
                  <div className="flex items-start gap-2">
                    <Terminal className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                    <pre
                      className={`font-mono text-xs whitespace-pre-wrap leading-relaxed ${
                        cell.status === 'error' ? 'text-rose-700' : 'text-slate-700'
                      }`}
                    >
                      {cell.stdout}
                    </pre>
                  </div>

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
