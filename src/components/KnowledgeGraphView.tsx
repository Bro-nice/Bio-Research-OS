import { useMemo, useState } from 'react';
import { GitBranch, Lock, Plus, Search, Trash2 } from 'lucide-react';
import type { GraphNode, GraphNodeType, GraphQueryResult, ResearchProject } from '../lib/types';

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

export function KnowledgeGraphView({
  project,
  onInspectNode,
  onRunQuery,
  onAddNode,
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
  const [showAddForm, setShowAddForm] = useState(false);

  // Deterministic layered DAG layout coordinates
  const layout = useMemo(() => {
    const colWidth = 232;
    const nodeWidth = 164;
    const nodeHeight = 62;
    const padX = 24;
    const padY = 44;
    const rowGap = 88;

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
    try {
      await onAddNode({
        type: newType,
        label: newLabel.trim(),
        description: newDescription.trim(),
        evidenceId: newEvidenceId || undefined,
        doi: newType === 'publication' ? newDoi.trim() || undefined : undefined,
        pmid: newType === 'publication' ? newPmid.trim() || undefined : undefined,
      });
      setNewLabel('');
      setNewDescription('');
      setNewDoi('');
      setNewPmid('');
      setShowAddForm(false);
      setFeedback({
        tone: 'info',
        text: `Added ${newType} node to the knowledge graph with provenance link.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to add graph node.',
      });
    }
  };

  const handleDeleteTest = async (node: GraphNode) => {
    const outcome = await onAttemptDelete(node.id);
    setFeedback({ tone: outcome.ok ? 'info' : 'error', text: outcome.message });
  };

  const resultNodes = project.nodes.filter((n) => n.type === 'result');

  return (
    <div className="space-y-6">
      {/* Query Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Knowledge Graph &amp; Lineage</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Query relationships across projects, datasets, tasks, results, claims, and peer-reviewed publications. Click any node to trace provenance.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Claim / Paper
          </button>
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

      {/* Add Claim / Publication Form */}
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
                  ? 'e.g., EGFR and IL6 co-activate bypass survival signaling'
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
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <div className="flex items-center gap-2 font-medium text-slate-800">
            <GitBranch className="w-4 h-4 text-slate-500" />
            Provenance Directed Acyclic Graph
          </div>
          <span className="font-mono tabular-nums">
            {project.nodes.length} entities · {project.edges.length} relationships
          </span>
        </div>

        <div className="overflow-x-auto bg-[#FAFCFF]">
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            role="img"
            aria-label="Interactive Bio-Research OS knowledge graph"
            className="block"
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

            {/* Column Headers */}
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

            {/* Edges */}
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

            {/* Nodes */}
            {project.nodes.map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;
              const meta = NODE_META[node.type];
              const active = !queryResult || highlightedIds.has(node.id);
              const shortLabel = node.label.length > 21 ? `${node.label.slice(0, 20)}…` : node.label;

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
                    stroke={meta.stroke}
                    strokeWidth={queryResult && active ? 2 : 1.2}
                  />
                  <text
                    x={10}
                    y={20}
                    className="font-mono text-[10px] font-semibold"
                    fill={meta.text}
                  >
                    {node.id}
                  </text>
                  <text x={10} y={38} className="text-[11px] font-medium" fill="#0F172A">
                    {shortLabel}
                  </text>
                  {node.provenance.immutable && (
                    <text x={layout.nodeWidth - 10} y={20} textAnchor="end" className="text-[9px] font-mono fill-slate-500">
                      LOCK
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Queryable Entity Table with Immutability Guard */}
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
                <th className="py-2.5 px-4">Entity</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Source / DOI</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(queryResult ? queryResult.nodes : project.nodes).map((node) => (
                <tr key={node.id} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {node.id}
                  </td>
                  <td className="py-2.5 px-4 capitalize text-slate-600 whitespace-nowrap">
                    {node.type}
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="font-medium text-slate-900">{node.label}</div>
                    <div className="text-slate-500 truncate max-w-[380px]">{node.description}</div>
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                    {node.provenance.actorName}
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
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
