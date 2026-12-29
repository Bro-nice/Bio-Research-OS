import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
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
  project: { title: 'Project', fill: '#FFFEFC', stroke: '#1B3F6E', text: '#1B3F6E' },
  dataset: { title: 'Dataset', fill: '#FFFEFC', stroke: '#115E49', text: '#115E49' },
  task: { title: 'Task', fill: '#F7F5F0', stroke: '#6E6A62', text: '#43413D' },
  result: { title: 'Result', fill: '#FFFEFC', stroke: '#141413', text: '#141413' },
  claim: { title: 'Claim', fill: '#FAF6EC', stroke: '#8F5808', text: '#8F5808' },
  publication: { title: 'Publication', fill: '#F0EDE6', stroke: '#43413D', text: '#43413D' },
};

const EPISTEMIC_STYLE: Record<EpistemicStatus, { label: string; glyph: string; stroke: string; fill: string; text: string }> = {
  VALID: { label: 'VALID', glyph: '✓', stroke: '#115E49', fill: '#EBF4F0', text: '#115E49' },
  STALE: { label: 'STALE', glyph: '▲', stroke: '#8F5808', fill: '#FBF3E2', text: '#8F5808' },
  INVALIDATED: { label: 'INVALID', glyph: '✕', stroke: '#9B2C2C', fill: '#FAEDED', text: '#9B2C2C' },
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
    const nodeWidth = 178;
    const nodeHeight = 72;
    const padX = 24;
    const padY = 48;
    const rowGap = 98;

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
    <div className="space-y-10">
      {/* Masthead */}
      <header className="pb-6 border-b border-[#141413] flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <h1 className="font-display text-[clamp(1.75rem,3vw,2.4rem)] font-medium tracking-[-0.02em] leading-[1.1] text-[#141413]">
            Living Causal Evidence Graph
          </h1>
          <p className="text-sm text-[#43413D] leading-relaxed">
            Every claim binds a typed assertion to upstream hashes, parameters, and statistical lenses. Changes propagate{' '}
            <span className="font-mono text-xs text-[#115E49]">✓ VALID</span> /{' '}
            <span className="font-mono text-xs text-[#8F5808]">▲ STALE</span> /{' '}
            <span className="font-mono text-xs text-[#9B2C2C]">✕ INVALID</span> status automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Claim / Paper
        </button>
      </header>

      {/* Query Toolbar */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-[#DCD7CC]">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#43413D] mr-2">
            <Search className="w-3.5 h-3.5 text-[#6E6A62]" />
            Lineage Queries
          </span>
          <button
            type="button"
            onClick={() => handleQuery('project_datasets')}
            className="px-3 py-1.5 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
          >
            All Datasets
          </button>
          <button
            type="button"
            onClick={() => handleQuery('parent_task')}
            className="px-3 py-1.5 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
          >
            Parent Task of Result
          </button>
          <button
            type="button"
            onClick={() => handleQuery('linked_publications')}
            className="px-3 py-1.5 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
          >
            Linked Publications
          </button>
          <button
            type="button"
            onClick={() => handleQuery('full_lineage')}
            className="px-3 py-1.5 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] transition-colors whitespace-nowrap cursor-pointer"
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
              className="px-2.5 py-1.5 text-xs font-medium text-[#6E6A62] hover:text-[#141413] underline cursor-pointer"
            >
              Clear Filter
            </button>
          )}
          <div className="ml-auto flex items-center gap-2 text-xs text-[#6E6A62]">
            <span>Target result</span>
            <select
              aria-label="Target result node for lineage query"
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
              className="px-2.5 py-1 font-mono text-xs bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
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
            className={`px-4 py-2.5 rounded-[2px] text-xs border ${
              feedback.tone === 'error'
                ? 'bg-[#FAEDED] border-[#E0B4B4] text-[#9B2C2C]'
                : 'bg-[#F0EDE6] border-[#DCD7CC] text-[#141413]'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* Add Claim / Publication Drawer Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateNode}
          className="bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] p-6 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <div className="md:col-span-2 pb-2 border-b border-[#DCD7CC]">
            <h2 className="font-display text-lg font-medium text-[#141413]">Record Evidence Node</h2>
          </div>

          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Entity Type</span>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as 'claim' | 'publication')}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            >
              <option value="claim">Scientific Claim (DERIVED_FROM)</option>
              <option value="publication">Publication / Literature (CITED_BY)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Link Supporting Evidence Node</span>
            <select
              value={newEvidenceId}
              onChange={(e) => setNewEvidenceId(e.target.value)}
              className="px-3 py-2 text-sm font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            >
              {project.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} · {n.label.slice(0, 40)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-[#6E6A62] md:col-span-2">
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
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>

          <label className="flex flex-col gap-1 text-xs text-[#6E6A62] md:col-span-2">
            <span>Evidence-Grounded Description</span>
            <textarea
              rows={2}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Summarize the claim or paper relevance with explicit dataset/result references."
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>

          {newType === 'claim' && (
            <div className="md:col-span-2 pt-3 border-t border-[#DCD7CC] space-y-2.5">
              <div className="text-xs font-medium text-[#141413]">
                Optional Typed Assertion (enables automatic upstream invalidation)
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <input
                  type="text"
                  value={assertionTarget}
                  onChange={(e) => setAssertionTarget(e.target.value)}
                  placeholder="Gene (e.g. DUSP6) or QC"
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
                />
                <select
                  value={assertionMetric}
                  onChange={(e) => setAssertionMetric(e.target.value as ClaimAssertion['metric'])}
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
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
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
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
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
                />
                <input
                  type="number"
                  step="0.01"
                  value={assertionMaxPadj}
                  onChange={(e) => setAssertionMaxPadj(e.target.value)}
                  placeholder="max padj"
                  className="px-2.5 py-1.5 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
                />
              </div>
            </div>
          )}

          {newType === 'publication' && (
            <>
              <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
                <span>DOI</span>
                <input
                  type="text"
                  value={newDoi}
                  onChange={(e) => setNewDoi(e.target.value)}
                  placeholder="10.1038/..."
                  className="px-3 py-2 text-sm font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
                <span>PMID</span>
                <input
                  type="text"
                  value={newPmid}
                  onChange={(e) => setNewPmid(e.target.value)}
                  placeholder="31915379"
                  className="px-3 py-2 text-sm font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
                />
              </label>
            </>
          )}

          <div className="md:col-span-2 flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-medium text-[#6E6A62] hover:text-[#141413] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] rounded-[2px] cursor-pointer"
            >
              Commit to Graph
            </button>
          </div>
        </form>
      )}

      {/* Cartographic Causal Plate */}
      <section className="border border-[#C8C1B2] rounded-[2px] overflow-hidden">
        <div className="px-5 py-3 border-b border-[#DCD7CC] bg-[#F0EDE6] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-display italic text-[14px] text-[#141413]">
            Plate 02 — Directed Acyclic Provenance Cartography
          </div>
          <div className="flex items-center gap-4">
            <span className="font-mono tabular-nums text-[#6E6A62]">
              {project.nodes.length} entities · {project.edges.length} edges
            </span>
            <div className="inline-flex items-center gap-0.5 border border-[#C8C1B2] bg-[#FFFEFC] rounded-[2px] p-0.5">
              <button
                type="button"
                aria-label="Zoom out graph"
                onClick={() => {
                  setZoomMode('manual');
                  setManualScale((prev) =>
                    Math.max(0.5, Number(((zoomMode === 'fit' ? fitScale : prev) - 0.15).toFixed(2)))
                  );
                }}
                className="p-1 text-[#43413D] hover:text-[#141413] hover:bg-[#F0EDE6] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-mono text-[11px] tabular-nums text-[#141413]">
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
                className="p-1 text-[#43413D] hover:text-[#141413] hover:bg-[#F0EDE6] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Fit graph to view"
                title="Fit entire DAG to container width"
                onClick={() => setZoomMode('fit')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  zoomMode === 'fit' ? 'bg-[#141413] text-[#FFFEFC]' : 'text-[#43413D] hover:bg-[#F0EDE6]'
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                Fit
              </button>
            </div>
          </div>
        </div>

        <div ref={graphContainerRef} className="overflow-x-auto archival-draft-grid p-4">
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
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#6E6A62" />
              </marker>
            </defs>

            {COLUMN_ORDER.map((col, idx) => (
              <text
                key={col}
                x={layout.padX + idx * layout.colWidth + layout.nodeWidth / 2}
                y={24}
                textAnchor="middle"
                fill="#43413D"
                fontSize={12}
                fontFamily="Fraunces, Georgia, serif"
                fontStyle="italic"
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
                <g key={edge.id} opacity={isHighlighted ? 1 : 0.14}>
                  <path
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={isHighlighted ? '#6E6A62' : '#C8C1B2'}
                    strokeWidth={queryResult && isHighlighted ? 1.8 : 1.1}
                    markerEnd="url(#kg-arrow)"
                  />
                  {queryResult && isHighlighted && (
                    <g transform={`translate(${midX}, ${(y1 + y2) / 2})`}>
                      <rect
                        x={-30}
                        y={-8}
                        width={60}
                        height={15}
                        rx={1}
                        fill="#FFFEFC"
                        stroke="#C8C1B2"
                        strokeWidth={0.8}
                      />
                      <text
                        x={0}
                        y={2.5}
                        textAnchor="middle"
                        fill="#141413"
                        fontSize={8.5}
                        fontFamily="IBM Plex Mono, monospace"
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
                  opacity={active ? 1 : 0.22}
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
                    rx={2}
                    fill={meta.fill}
                    stroke={ep ? ep.stroke : meta.stroke}
                    strokeWidth={ep && node.epistemic?.status !== 'VALID' ? 2 : queryResult && active ? 1.8 : 1.05}
                  />
                  {/* Tiny archival corner registration tick */}
                  <line x1={0} y1={0} x2={7} y2={0} stroke={ep ? ep.stroke : meta.stroke} strokeWidth={2.5} />
                  <text
                    x={11}
                    y={21}
                    fontFamily="IBM Plex Mono, monospace"
                    fontSize={9.5}
                    fontWeight={600}
                    fill={meta.text}
                  >
                    {node.id}
                  </text>
                  <text
                    x={11}
                    y={41}
                    fontFamily="DM Sans, sans-serif"
                    fontSize={11.5}
                    fontWeight={500}
                    fill="#141413"
                  >
                    {shortLabel}
                  </text>
                  {ep ? (
                    <g transform={`translate(${layout.nodeWidth - 62}, 8)`}>
                      <rect width={54} height={16} rx={1} fill={ep.fill} stroke={ep.stroke} strokeWidth={0.6} />
                      <text
                        x={27}
                        y={11}
                        textAnchor="middle"
                        fontSize={8}
                        fontFamily="IBM Plex Mono, monospace"
                        fontWeight={600}
                        fill={ep.text}
                      >
                        {ep.glyph} {ep.label}
                      </text>
                    </g>
                  ) : node.provenance.immutable ? (
                    <text
                      x={layout.nodeWidth - 10}
                      y={21}
                      textAnchor="end"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize={8.5}
                      fill="#8F897D"
                    >
                      LOCK
                    </text>
                  ) : null}
                  {node.epistemic?.delta !== undefined && (
                    <text
                      x={11}
                      y={59}
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize={9}
                      fill="#6E6A62"
                    >
                      Δ {node.epistemic.delta >= 0 ? '+' : ''}{node.epistemic.delta}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Ruled Entity Accession Table */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[#141413]">
          <h2 className="font-display text-[22px] font-medium text-[#141413]">
            {queryResult ? queryResult.label : 'Knowledge Graph Entities'}
          </h2>
          <span className="text-xs font-mono text-[#6E6A62]">
            Results and tasks are append-only (immutable)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#DCD7CC] text-xs text-[#6E6A62]">
                <th className="py-2.5 pr-4 font-normal">ID</th>
                <th className="py-2.5 pr-4 font-normal">Type</th>
                <th className="py-2.5 pr-4 font-normal">Epistemic</th>
                <th className="py-2.5 pr-4 font-normal">Entity</th>
                <th className="py-2.5 pr-4 font-normal">Source / DOI</th>
                <th className="py-2.5 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCD7CC] text-xs">
              {(queryResult ? queryResult.nodes : project.nodes).map((node) => {
                const ep = node.epistemic ? EPISTEMIC_STYLE[node.epistemic.status] : null;
                return (
                  <tr key={node.id} className="hover:bg-[#FFFEFC]/70 transition-colors">
                    <td className="py-3 pr-4 font-mono font-medium text-[#141413] whitespace-nowrap">
                      {node.id}
                    </td>
                    <td className="py-3 pr-4 capitalize text-[#43413D] whitespace-nowrap">
                      {node.type}
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      {ep ? (
                        <span
                          title={node.epistemic?.reason}
                          className="font-mono text-[11px] font-semibold"
                          style={{ color: ep.text }}
                        >
                          {ep.glyph} {ep.label}
                          {node.epistemic?.delta !== undefined && (
                            <span className="text-[#6E6A62] font-normal ml-1.5">
                              Δ{node.epistemic.delta >= 0 ? '+' : ''}{node.epistemic.delta}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-[#8F897D] font-mono">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-[#141413]">{node.label}</div>
                      <div className="text-[#6E6A62] truncate max-w-[380px] mt-0.5">
                        {node.epistemic?.reason || node.description}
                      </div>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[#6E6A62] whitespace-nowrap">
                      {node.doi ? `DOI:${node.doi}` : node.provenance.sourceFile ?? '—'}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onInspectNode(node.id)}
                          className="font-medium text-[#1B3F6E] hover:underline cursor-pointer"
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
                          className="text-[#8F897D] hover:text-[#9B2C2C] cursor-pointer transition-colors"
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
      </section>

      {/* Negative-Result & Discarded-Branch Ledger Appendix */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-3 border-b border-[#141413]">
          <div className="space-y-1">
            <h2 className="font-display text-[22px] font-medium text-[#141413] inline-flex items-center gap-2.5">
              <Archive className="w-4 h-4 text-[#6E6A62]" />
              Negative-Result &amp; Discarded-Branch Ledger ({discarded.length})
            </h2>
            <p className="text-xs text-[#6E6A62]">
              Permanently archives failed QC runs, null hypotheses, and rejected branches to combat publication bias.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowArchiveForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] cursor-pointer transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Archive Entry
          </button>
        </div>

        {showArchiveForm && (
          <form onSubmit={handleArchiveSubmit} className="p-5 bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <select
              value={nrKind}
              onChange={(e) => setNrKind(e.target.value as NegativeResultEntry['kind'])}
              className="px-3 py-2 bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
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
              className="px-3 py-2 bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] md:col-span-2"
            />
            <textarea
              rows={2}
              required
              value={nrRationale}
              onChange={(e) => setNrRationale(e.target.value)}
              placeholder="Document why this hypothesis/branch failed or was discarded..."
              className="px-3 py-2 bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] md:col-span-2"
            />
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={nrEvidence}
                onChange={(e) => setNrEvidence(e.target.value)}
                placeholder="Evidence IDs (comma sep, e.g. RES-003)"
                className="px-3 py-2 font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px]"
              />
              <button
                type="submit"
                className="px-3 py-2 font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] rounded-[2px] cursor-pointer"
              >
                Commit to Ledger
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#DCD7CC] border-b border-[#DCD7CC]">
          {discarded.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6E6A62]">
              No discarded branches or null hypotheses archived yet.
            </div>
          ) : (
            discarded.map((entry) => (
              <div key={entry.id} className="py-4 text-xs space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="font-mono font-semibold text-[#141413]">{entry.id}</span>
                    <span className="font-mono text-[11px] text-[#6E6A62]">{entry.kind}</span>
                    <span className="font-medium text-sm text-[#141413]">{entry.title}</span>
                  </div>
                  <span className="text-[#6E6A62] font-mono text-[11px]">
                    {entry.archivedBy} · {new Date(entry.archivedAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-[#43413D] leading-relaxed max-w-3xl">{entry.rationale}</p>
                {entry.evidenceIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-mono text-[#1B3F6E]">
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
      </section>
    </div>
  );
}
