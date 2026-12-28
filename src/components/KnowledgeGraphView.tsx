import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  GitBranch,
  Lock,
  Maximize2,
  Plus,
  Search,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  ClaimAssertion,
  EpistemicStatus,
  GraphNode,
  GraphNodeType,
  GraphQueryResult,
  NegativeResultEntry,
  ResearchProject,
} from '../lib/types';

interface KnowledgeGraphViewProps {
  project: ResearchProject;
  onInspectNode: (nodeId: string) => void;
  onRunQuery: (queryType: GraphQueryResult['queryType'], targetNodeId?: string) => Promise<GraphQueryResult>;
  onAddNode: (payload: {
    type: 'claim' | 'publication';
    label: string;
    description: string;
    evidenceId?: string;
    doi?: string;
    pmid?: string;
    assertion?: ClaimAssertion;
  }) => Promise<void>;
  onArchiveNegativeResult: (payload: {
    kind: NegativeResultEntry['kind'];
    title: string;
    rationale: string;
    evidenceIds: string[];
  }) => Promise<void>;
  onAttemptDelete: (nodeId: string) => Promise<{ ok: boolean; message: string }>;
}

const COLUMN_ORDER: GraphNodeType[] = [
  'project',
  'dataset',
  'task',
  'result',
  'claim',
  'publication',
];

const NODE_META: Record<
  GraphNodeType,
  { title: string; fill: string; stroke: string; text: string }
> = {
  project: { title: 'Project', fill: '#EFF6FF', stroke: '#1D4ED8', text: '#1E3A8A' },
  dataset: { title: 'Dataset', fill: '#F0FDFA', stroke: '#0F766E', text: '#134E4A' },
  task: { title: 'Task', fill: '#F8FAFC', stroke: '#475569', text: '#0F172A' },
  result: { title: 'Result', fill: '#EEF2FF', stroke: '#3730A3', text: '#312E81' },
  claim: { title: 'Claim', fill: '#FFFBEB', stroke: '#B45309', text: '#78350F' },
  publication: { title: 'Publication', fill: '#F1F5F9', stroke: '#334155', text: '#0F172A' },
};

const EPISTEMIC_STYLE: Record<EpistemicStatus, { label: string; stroke: string; fill: string; text: string }> = {
  VALID: { label: 'VALID', stroke: '#0F766E', fill: '#CCFBF1', text: '#115E59' },
  STALE: { label: 'STALE', stroke: '#B45309', fill: '#FEF3C7', text: '#92400E' },
  INVALIDATED: { label: 'INVALID', stroke: '#BE123C', fill: '#FFE4E6', text: '#9F1239' },
};

export function KnowledgeGraphView({
  project,
  onInspectNode,
  onRunQuery,
  onAddNode,
  onArchiveNegativeResult,
  onAttemptDelete,
}: KnowledgeGraphViewProps) {
  const [queryResult, setQueryResult] = useState<GraphQueryResult | null>(null);
  const [targetNodeId, setTargetNodeId] = useState<string>(
    project.nodes.find((n) => n.type === 'result')?.id ?? ''
  );
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const [newType, setNewType] = useState<'claim' | 'publication'>('claim');
  const [newLabel, setNewLabel] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newEvidenceId, setNewEvidenceId] = useState(
    project.nodes.find((n) => n.type === 'result')?.id ?? ''
  );
  const [newDoi, setNewDoi] = useState('');
  const [newPmid, setNewPmid] = useState('');
  const [assertionTarget, setAssertionTarget] = useState('');
  const [assertionMetric, setAssertionMetric] = useState<ClaimAssertion['metric']>('log2FC');
  const [assertionOp, setAssertionOp] = useState<ClaimAssertion['op']>('>');
  const [assertionValue, setAssertionValue] = useState('1.0');
  const [assertionMaxPadj, setAssertionMaxPadj] = useState('0.05');
  const [showAddForm, setShowAddForm] = useState(false);

  // Negative-result ledger form
  const [showArchiveForm, setShowArchiveForm] = useState(false);
  const [nrKind, setNrKind] = useState<NegativeResultEntry['kind']>('rejected_branch');
  const [nrTitle, setNrTitle] = useState('');
  const [nrRationale, setNrRationale] = useState('');
  const [nrEvidence, setNrEvidence] = useState('');

  const graphContainerRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit');
  const [manualScale, setManualScale] = useState(1);

  const layout = useMemo(() => {
    const colWidth = 232;
    const nodeWidth = 172;
    const nodeHeight = 68;
    const padX = 24;
    const padY = 44;
    const rowGap = 94;

    const positions = new Map<string, { x: number; y: number }>();
    let maxRows = 1;

    COLUMN_ORDER.forEach((colType, colIdx) => {
      const colNodes = project.nodes.filter((n) => n.type === colType);
      if (colNodes.length > maxRows) maxRows = colNodes.length;
      colNodes.forEach((node, rowIdx) => {
        positions.set(node.id, {
          x: padX + colIdx * colWidth,
          y: padY + rowIdx * rowGap,
        });
      });
    });

    const width = padX * 2 + COLUMN_ORDER.length * colWidth;
    const height = Math.max(360, padY + maxRows * rowGap + 40);

    return { positions, width, height, nodeWidth, nodeHeight, colWidth, padX };
  }, [project.nodes]);

  useEffect(() => {
    const el = graphContainerRef.current;
    if (!el) return;
    const recomputeFit = () => {
      const available = Math.max(320, el.clientWidth - 24);
      const next = Math.min(1, available / layout.width);
      setFitScale(Number(next.toFixed(3)));
    };
    recomputeFit();
    const ro = new ResizeObserver(recomputeFit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.width]);

  const effectiveScale = zoomMode === 'fit' ? fitScale : manualScale;

  const highlightedIds = useMemo(
    () => new Set(queryResult ? queryResult.nodes.map((n) => n.id) : []),
    [queryResult]
  );

  const handleQuery = async (type: GraphQueryResult['queryType']) => {
    const res = await onRunQuery(type, targetNodeId || undefined);
    setQueryResult(res);
    setFeedback({ tone: 'info', text: res.summary });
  };

  const handleCreateNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim() || !newDescription.trim()) {
      setFeedback({ tone: 'error', text: 'Provide both title and description to record a node.' });
      return;
    }
    const assertion: ClaimAssertion | undefined =
      newType === 'claim' && assertionTarget.trim().length > 0
        ? {
            target: assertionTarget.trim().toUpperCase(),
            metric: assertionMetric,
            op: assertionOp,
            value: Number(assertionValue) || 0,
            maxPadj: assertionMaxPadj.trim() ? Number(assertionMaxPadj) : undefined,
          }
        : undefined;

    try {
      await onAddNode({
        type: newType,
        label: newLabel.trim(),
        description: newDescription.trim(),
        evidenceId: newEvidenceId || undefined,
        doi: newType === 'publication' ? newDoi.trim() || undefined : undefined,
        pmid: newType === 'publication' ? newPmid.trim() || undefined : undefined,
        assertion,
      });
      setNewLabel('');
      setNewDescription('');
      setNewDoi('');
      setNewPmid('');
      setAssertionTarget('');
      setShowAddForm(false);
      setFeedback({
        tone: 'info',
        text: `Added ${newType} node to the Living Evidence Graph${assertion ? ' with live typed assertion.' : '.'}`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to add graph node.',
      });
    }
  };

  const handleArchiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nrTitle.trim() || !nrRationale.trim()) return;
    try {
      await onArchiveNegativeResult({
        kind: nrKind,
        title: nrTitle.trim(),
        rationale: nrRationale.trim(),
        evidenceIds: nrEvidence
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setNrTitle('');
      setNrRationale('');
      setNrEvidence('');
      setShowArchiveForm(false);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to archive negative result.',
      });
    }
  };

  const handleDeleteTest = async (node: GraphNode) => {
    const outcome = await onAttemptDelete(node.id);
    setFeedback({ tone: outcome.ok ? 'info' : 'error', text: outcome.message });
  };

  const resultNodes = project.nodes.filter((n) => n.type === 'result');
  const discarded = project.discardedBranches ?? [];

  return (
    <div className="space-y-6">
      {/* Query Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Living Causal Evidence Graph
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Every claim binds a typed assertion to upstream hashes, parameters, and statistical lenses. Changes propagate <span className="font-mono text-xs text-[#0F766E]">VALID</span> / <span className="font-mono text-xs text-amber-700">STALE</span> / <span className="font-mono text-xs text-rose-700">INVALID</span> status automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Claim / Paper
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 mr-1">
            <Search className="w-3.5 h-3.5" />
            Graph Queries:
          </span>
          <button
            type="button"
            onClick={() => handleQuery('project_datasets')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            All Datasets
          </button>
          <button
            type="button"
            onClick={() => handleQuery('parent_task')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Parent Task of Result
          </button>
          <button
            type="button"
            onClick={() => handleQuery('linked_publications')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Linked Publications
          </button>
          <button
            type="button"
            onClick={() => handleQuery('full_lineage')}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            Full Lineage Trace
          </button>
          {queryResult && (
            <button
              type="button"
              onClick={() => {
                setQueryResult(null);
                setFeedback(null);
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Clear Filter
            </button>
          )}
          <div className="ml-auto flex items-center gap-2 text-xs text-slate-600">
            <span>Target result:</span>
            <select
              aria-label="Target result node for lineage query"
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
              className="px-2.5 py-1 font-mono text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900"
            >
              {resultNodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id}
                </option>
              ))}
            </select>
          </div>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-md text-xs border ${
              feedback.tone === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Add Claim / Publication Form (with optional Typed Claim Assertion) */}
      {showAddForm && (
        <form
          onSubmit={handleCreateNode}
          className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <label className="flex flex-col gap-1 text-xs text-slate-600">
            <span>Entity Type</span>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as 'claim' | 'publication')}
              className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
            >
              <option value="claim">Scientific Claim (DERIVED_FROM)</option>
              <option value="publication">Publication / Literature (CITED_BY)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-600">
            <span>Link Supporting Evidence Node</span>
            <select
              value={newEvidenceId}
              onChange={(e) => setNewEvidenceId(e.target.value)}
              className="px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md"
            >
              {project.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} · {n.label.slice(0, 40)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-600 md:col-span-2">
            <span>{newType === 'claim' ? 'Claim Headline' : 'Citation Title'}</span>
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={
                newType === 'claim'
                  ? 'e.g., EGFR upregulation exceeds 2-fold in treated replicates'
                  : 'e.g., Ryan et al., Cell Reports 2022 — KRAS G12C adaptation'
              }
              className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-slate-600 md:col-span-2">
            <span>Evidence-Grounded Description</span>
            <textarea
              rows={2}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Summarize the claim or paper relevance with explicit dataset/result references."
              className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md"
            />
          </label>

          {newType === 'claim' && (
            <div className="md:col-span-2 p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Optional Typed Claim Assertion (enables automatic invalidation)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <input
                  type="text"
                  value={assertionTarget}
                  onChange={(e) => setAssertionTarget(e.target.value)}
                  placeholder="Gene (e.g. DUSP6) or QC"
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                />
                <select
                  value={assertionMetric}
                  onChange={(e) => setAssertionMetric(e.target.value as ClaimAssertion['metric'])}
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                >
                  <option value="log2FC">log2FC</option>
                  <option value="padj">padj</option>
                  <option value="treatedMeanCpm">treatedMeanCpm</option>
                  <option value="controlMeanCpm">controlMeanCpm</option>
                  <option value="meanPhred">meanPhred</option>
                </select>
                <select
                  value={assertionOp}
                  onChange={(e) => setAssertionOp(e.target.value as ClaimAssertion['op'])}
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                >
                  <option value=">">&gt;</option>
                  <option value=">=">&gt;=</option>
                  <option value="<">&lt;</option>
                  <option value="<=">&lt;=</option>
                </select>
                <input
                  type="number"
                  step="0.1"
                  value={assertionValue}
                  onChange={(e) => setAssertionValue(e.target.value)}
                  placeholder="Threshold"
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                />
                <input
                  type="number"
                  step="0.01"
                  value={assertionMaxPadj}
                  onChange={(e) => setAssertionMaxPadj(e.target.value)}
                  placeholder="max padj"
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                />
              </div>
            </div>
          )}

          {newType === 'publication' && (
            <>
              <label className="flex flex-col gap-1 text-xs text-slate-600">
                <span>DOI</span>
                <input
                  type="text"
                  value={newDoi}
                  onChange={(e) => setNewDoi(e.target.value)}
                  placeholder="10.1038/..."
                  className="px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-slate-600">
                <span>PMID</span>
                <input
                  type="text"
                  value={newPmid}
                  onChange={(e) => setNewPmid(e.target.value)}
                  placeholder="31915379"
                  className="px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md"
                />
              </label>
            </>
          )}

          <div className="md:col-span-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
            >
              Commit to Graph
            </button>
          </div>
        </form>
      )}

      {/* Interactive Layered SVG Graph */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex items-center gap-2 font-medium text-slate-800">
            <GitBranch className="w-4 h-4 text-slate-500" />
            Provenance Directed Acyclic Graph
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono tabular-nums">
              {project.nodes.length} entities · {project.edges.length} relationships
            </span>
            <div className="inline-flex items-center gap-1 border border-slate-200 bg-white rounded-md p-0.5">
              <button
                type="button"
                aria-label="Zoom out graph"
                onClick={() => {
                  setZoomMode('manual');
                  setManualScale((prev) =>
                    Math.max(0.5, Number(((zoomMode === 'fit' ? fitScale : prev) - 0.15).toFixed(2)))
                  );
                }}
                className="p-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[11px] tabular-nums text-slate-700">
                {Math.round(effectiveScale * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in graph"
                onClick={() => {
                  setZoomMode('manual');
                  setManualScale((prev) =>
                    Math.min(1.6, Number(((zoomMode === 'fit' ? fitScale : prev) + 0.15).toFixed(2)))
                  );
                }}
                className="p-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Fit graph to view"
                title="Fit entire DAG to container width"
                onClick={() => setZoomMode('fit')}
                className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  zoomMode === 'fit' ? 'bg-blue-50 text-[#1D4ED8]' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                Fit
              </button>
            </div>
          </div>
        </div>

        <div ref={graphContainerRef} className="overflow-x-auto bg-[#FAFCFF] p-3">
          <svg
            width={Math.round(layout.width * effectiveScale)}
            height={Math.round(layout.height * effectiveScale)}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label="Interactive Bio-Research OS living causal evidence graph"
            className="block mx-auto"
          >
            <defs>
              <marker
                id="kg-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#94A3B8" />
              </marker>
            </defs>

            {COLUMN_ORDER.map((col, idx) => (
              <text
                key={col}
                x={layout.padX + idx * layout.colWidth + layout.nodeWidth / 2}
                y={24}
                textAnchor="middle"
                className="fill-slate-500 text-[11px] font-semibold"
              >
                {NODE_META[col].title}s
              </text>
            ))}

            {project.edges.map((edge) => {
              const from = layout.positions.get(edge.sourceId);
              const to = layout.positions.get(edge.targetId);
              if (!from || !to) return null;

              const x1 = from.x + layout.nodeWidth;
              const y1 = from.y + layout.nodeHeight / 2;
              const x2 = to.x;
              const y2 = to.y + layout.nodeHeight / 2;
              const midX = (x1 + x2) / 2;
              const isHighlighted =
                !queryResult || (highlightedIds.has(edge.sourceId) && highlightedIds.has(edge.targetId));

              return (
                <g key={edge.id} opacity={isHighlighted ? 1 : 0.16}>
                  <path
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={isHighlighted ? '#64748B' : '#CBD5E1'}
                    strokeWidth={queryResult && isHighlighted ? 2 : 1.25}
                    markerEnd="url(#kg-arrow)"
                  />
                  {queryResult && isHighlighted && (
                    <g transform={`translate(${midX}, ${(y1 + y2) / 2})`}>
                      <rect
                        x={-28}
                        y={-8}
                        width={56}
                        height={14}
                        rx={3}
                        fill="#FFFFFF"
                        stroke="#E2E8F0"
                        strokeWidth={0.75}
                      />
                      <text
                        x={0}
                        y={2}
                        textAnchor="middle"
                        className="fill-slate-700 text-[8.5px] font-mono font-medium"
                      >
                        {edge.relation}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {project.nodes.map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;
              const meta = NODE_META[node.type];
              const ep = node.epistemic ? EPISTEMIC_STYLE[node.epistemic.status] : null;
              const active = !queryResult || highlightedIds.has(node.id);
              const shortLabel = node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label;

              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  opacity={active ? 1 : 0.25}
                  className="cursor-pointer"
                  onClick={() => onInspectNode(node.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect node ${node.id}: ${node.label}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectNode(node.id);
                    }
                  }}
                >
                  <rect
                    width={layout.nodeWidth}
                    height={layout.nodeHeight}
                    rx={6}
                    fill={meta.fill}
                    stroke={ep ? ep.stroke : meta.stroke}
                    strokeWidth={ep && node.epistemic?.status !== 'VALID' ? 2.2 : queryResult && active ? 2 : 1.2}
                  />
                  <text x={10} y={20} className="font-mono text-[10px] font-semibold" fill={meta.text}>
                    {node.id}
                  </text>
                  <text x={10} y={39} className="text-[11px] font-medium" fill="#0F172A">
                    {shortLabel}
                  </text>
                  {ep ? (
                    <g transform={`translate(${layout.nodeWidth - 54}, 8)`}>
                      <rect width={46} height={15} rx={3} fill={ep.fill} stroke={ep.stroke} strokeWidth={0.6} />
                      <text x={23} y={10.5} textAnchor="middle" fontSize={8} fontFamily="monospace" fontWeight={700} fill={ep.text}>
                        {ep.label}
                      </text>
                    </g>
                  ) : node.provenance.immutable ? (
                    <text
                      x={layout.nodeWidth - 10}
                      y={20}
                      textAnchor="end"
                      className="text-[9px] font-mono fill-slate-500"
                    >
                      LOCK
                    </text>
                  ) : null}
                  {node.epistemic?.delta !== undefined && (
                    <text x={10} y={56} className="font-mono text-[9px] fill-slate-600">
                      Δ {node.epistemic.delta >= 0 ? '+' : ''}{node.epistemic.delta}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Queryable Entity Table with Epistemic Status & Immutability Guard */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            {queryResult ? queryResult.label : 'All Knowledge Graph Entities'}
          </h2>
          <span className="text-xs font-mono text-slate-500">
            Results and tasks are append-only (immutable)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">ID</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Epistemic</th>
                <th className="py-2.5 px-4">Entity</th>
                <th className="py-2.5 px-4">Source / DOI</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(queryResult ? queryResult.nodes : project.nodes).map((node) => {
                const ep = node.epistemic ? EPISTEMIC_STYLE[node.epistemic.status] : null;
                return (
                  <tr key={node.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {node.id}
                    </td>
                    <td className="py-2.5 px-4 capitalize text-slate-600 whitespace-nowrap">
                      {node.type}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {ep ? (
                        <span
                          title={node.epistemic?.reason}
                          className="font-mono text-[11px] font-semibold"
                          style={{ color: ep.text }}
                        >
                          {ep.label}
                          {node.epistemic?.delta !== undefined && (
                            <span className="text-slate-500 font-normal ml-1">
                              (Δ{node.epistemic.delta >= 0 ? '+' : ''}{node.epistemic.delta})
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400 font-mono">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-slate-900">{node.label}</div>
                      <div className="text-slate-500 truncate max-w-[380px]">
                        {node.epistemic?.reason || node.description}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {node.doi ? `DOI:${node.doi}` : node.provenance.sourceFile ?? '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onInspectNode(node.id)}
                          className="font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                        >
                          Trace
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTest(node)}
                          aria-label={`Delete ${node.id}`}
                          title={
                            node.provenance.immutable
                              ? 'Protected by immutable provenance guard'
                              : 'Remove entity'
                          }
                          className={`inline-flex items-center gap-1 cursor-pointer ${
                            node.provenance.immutable
                              ? 'text-slate-400 hover:text-rose-700'
                              : 'text-slate-500 hover:text-rose-700'
                          }`}
                        >
                          {node.provenance.immutable ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Negative-Result & Discarded-Branch Ledger */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-slate-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Negative-Result &amp; Discarded-Branch Ledger ({discarded.length})
              </h2>
              <p className="text-xs text-slate-500">
                Permanently archives failed QC runs, null hypotheses, and rejected branches to combat publication bias.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowArchiveForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Archive Entry
          </button>
        </div>

        {showArchiveForm && (
          <form onSubmit={handleArchiveSubmit} className="p-4 border-b border-slate-200 bg-slate-50/70 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <select
              value={nrKind}
              onChange={(e) => setNrKind(e.target.value as NegativeResultEntry['kind'])}
              className="px-3 py-2 bg-white border border-slate-200 rounded-md"
            >
              <option value="rejected_branch">rejected_branch</option>
              <option value="null_hypothesis">null_hypothesis</option>
              <option value="failed_qc">failed_qc</option>
            </select>
            <input
              type="text"
              required
              value={nrTitle}
              onChange={(e) => setNrTitle(e.target.value)}
              placeholder="Title (e.g. Null response in BRCA1 locus)"
              className="px-3 py-2 bg-white border border-slate-200 rounded-md md:col-span-2"
            />
            <textarea
              rows={2}
              required
              value={nrRationale}
              onChange={(e) => setNrRationale(e.target.value)}
              placeholder="Document why this hypothesis/branch failed or was discarded..."
              className="px-3 py-2 bg-white border border-slate-200 rounded-md md:col-span-2"
            />
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={nrEvidence}
                onChange={(e) => setNrEvidence(e.target.value)}
                placeholder="Evidence IDs (comma sep, e.g. RES-003)"
                className="px-3 py-2 font-mono bg-white border border-slate-200 rounded-md"
              />
              <button
                type="submit"
                className="px-3 py-2 font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
              >
                Commit to Ledger
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-100">
          {discarded.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No discarded branches or null hypotheses archived yet.
            </div>
          ) : (
            discarded.map((entry) => (
              <div key={entry.id} className="px-5 py-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">{entry.id}</span>
                    <span className="font-mono text-[11px] text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      {entry.kind}
                    </span>
                    <span className="font-medium text-slate-900">{entry.title}</span>
                  </div>
                  <span className="text-slate-500">
                    {entry.archivedBy} · {new Date(entry.archivedAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-slate-600 leading-relaxed">{entry.rationale}</p>
                {entry.evidenceIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono text-[#1D4ED8]">
                    {entry.evidenceIds.map((ev) => (
                      <button
                        key={ev}
                        type="button"
                        onClick={() => onInspectNode(ev)}
                        className="hover:underline cursor-pointer"
                      >
                        [{ev}]
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
