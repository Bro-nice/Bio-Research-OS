import { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  ClaimAssertion,
  GraphNode,
  GraphNodeType,
  GraphQueryResult,
  NegativeResultEntry,
  ResearchProject,
} from '../lib/types';

interface KnowledgeGraphViewProps {
  project: ResearchProject;
  focusNodeId?: string | null;
  filterBrokenOnly?: boolean;
  onClearFilter?: () => void;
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
  onArchiveNegativeResult?: (payload: {
    kind: NegativeResultEntry['kind'];
    title: string;
    rationale: string;
    evidenceIds: string[];
  }) => Promise<void>;
  onAttemptDelete?: (nodeId: string) => Promise<{ ok: boolean; message: string }>;
}

const COLUMN_ORDER: GraphNodeType[] = [
  'project',
  'dataset',
  'task',
  'result',
  'claim',
  'publication',
];

const COLUMN_LABELS: Record<GraphNodeType, string> = {
  project: 'Projects',
  dataset: 'Datasets',
  task: 'Tasks',
  result: 'Results',
  claim: 'Claims',
  publication: 'Publications',
};

function wrapTitle(text: string, maxChars = 21): string[] {
  // Handle single unbroken tokens (e.g. filenames like DS-001_nsclc_treated_R1.fastq)
  if (!text.includes(' ') && text.length > maxChars) {
    const parts = text.split(/(?<=[_\-/])/);
    if (parts.length > 1) {
      let line1 = '';
      let idx = 0;
      while (idx < parts.length && (line1 + parts[idx]).length <= maxChars) {
        line1 += parts[idx];
        idx += 1;
      }
      if (line1 && idx < parts.length) {
        const rest = parts.slice(idx).join('');
        const line2 = rest.length > maxChars ? `${rest.slice(0, maxChars - 1)}…` : rest;
        return [line1, line2];
      }
    }
    return [`${text.slice(0, 10)}…${text.slice(-9)}`];
  }

  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const safeWord = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word;
    if (!current) {
      current = safeWord;
    } else if (`${current} ${safeWord}`.length <= maxChars) {
      current = `${current} ${safeWord}`;
    } else {
      lines.push(current);
      current = safeWord;
      if (lines.length === 1) break;
    }
  }
  if (lines.length === 0 && current) lines.push(current);
  else if (lines.length === 1 && current) {
    const rest = text.slice(lines[0].length).trim();
    lines.push(rest.length > maxChars ? `${rest.slice(0, maxChars - 1)}…` : rest);
  }
  return lines.slice(0, 2);
}

export function KnowledgeGraphView({
  project,
  focusNodeId,
  filterBrokenOnly,
  onClearFilter,
  onInspectNode,
  onAddNode,
}: KnowledgeGraphViewProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newType, setNewType] = useState<'claim' | 'publication'>('claim');
  const [newLabel, setNewLabel] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newEvidenceId, setNewEvidenceId] = useState(
    project.nodes.find((n) => n.type === 'result')?.id ?? ''
  );
  const [newDoi, setNewDoi] = useState('');
  const [assertionTarget, setAssertionTarget] = useState('');
  const [assertionMetric, setAssertionMetric] = useState<ClaimAssertion['metric']>('log2FC');
  const [assertionOp, setAssertionOp] = useState<ClaimAssertion['op']>('>');
  const [assertionValue, setAssertionValue] = useState('1.0');
  const [feedback, setFeedback] = useState('');

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(0.85);
  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit');
  const [manualScale, setManualScale] = useState(1);

  const layout = useMemo(() => {
    const colWidth = 212;
    const nodeWidth = 172;
    const nodeHeight = 76;
    const padX = 28;
    const padY = 56;
    const rowGap = 96;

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

    const width = padX * 2 + COLUMN_ORDER.length * colWidth - (colWidth - nodeWidth);
    const height = Math.max(420, padY + maxRows * rowGap + 48);
    return { positions, width, height, nodeWidth, nodeHeight, colWidth, padX };
  }, [project.nodes]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => {
      const avail = Math.max(320, el.clientWidth - 32);
      const next = Math.min(1, avail / layout.width);
      setFitScale(Number(next.toFixed(3)));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.width]);

  const effectiveScale = zoomMode === 'fit' ? fitScale : manualScale;

  // Magnetic lineage highlighting: upstream (valid/verdigris) & downstream (stale/amber)
  const activeFocusId = hoveredId ?? focusNodeId ?? null;
  const lineage = useMemo(() => {
    const upstream = new Set<string>();
    const downstream = new Set<string>();
    if (!activeFocusId) return { upstream, downstream };

    const walkUp = (id: string) => {
      for (const e of project.edges) {
        if (e.targetId === id && !upstream.has(e.sourceId)) {
          upstream.add(e.sourceId);
          walkUp(e.sourceId);
        }
      }
    };
    const walkDown = (id: string) => {
      for (const e of project.edges) {
        if (e.sourceId === id && !downstream.has(e.targetId)) {
          downstream.add(e.targetId);
          walkDown(e.targetId);
        }
      }
    };
    walkUp(activeFocusId);
    walkDown(activeFocusId);
    return { upstream, downstream };
  }, [activeFocusId, project.edges]);

  const brokenIds = useMemo(() => {
    if (!filterBrokenOnly) return null;
    return new Set(
      project.nodes
        .filter((n) => n.epistemic && n.epistemic.status !== 'VALID')
        .map((n) => n.id)
    );
  }, [filterBrokenOnly, project.nodes]);

  const statusDotColor = (node: GraphNode) => {
    if (node.epistemic?.status === 'INVALIDATED') return 'var(--status-invalid)';
    if (node.epistemic?.status === 'STALE') return 'var(--status-stale)';
    return 'var(--status-valid)';
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim() || !newDescription.trim()) return;
    const assertion: ClaimAssertion | undefined =
      newType === 'claim' && assertionTarget.trim()
        ? {
            target: assertionTarget.trim().toUpperCase(),
            metric: assertionMetric,
            op: assertionOp,
            value: Number(assertionValue) || 0,
            maxPadj: 0.05,
          }
        : undefined;
    try {
      await onAddNode({
        type: newType,
        label: newLabel.trim(),
        description: newDescription.trim(),
        evidenceId: newEvidenceId || undefined,
        doi: newType === 'publication' ? newDoi.trim() || undefined : undefined,
        assertion,
      });
      setNewLabel('');
      setNewDescription('');
      setNewDoi('');
      setAssertionTarget('');
      setShowAddForm(false);
      setFeedback(`Added ${newType} node to Evidence Graph.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to add node.');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] relative overflow-hidden">
      {/* Compact Top Control Bar */}
      <div className="px-5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 text-[12px]">
          <span className="font-semibold text-[var(--ink-primary)] text-[13px]">
            Causal Evidence Graph
          </span>
          <span className="font-mono text-[var(--ink-muted)] tabular-nums">
            {project.nodes.length} nodes · {project.edges.length} edges
          </span>
          {filterBrokenOnly && (
            <button
              type="button"
              onClick={onClearFilter}
              className="px-2 py-0.5 rounded-[2px] border text-[12px] font-mono cursor-pointer"
              style={{
                borderColor: 'var(--status-stale)',
                color: 'var(--status-stale)',
                backgroundColor: 'var(--status-stale-bg)',
              }}
            >
              Filtering drifted/broken ×
            </button>
          )}
          {feedback && <span className="text-[var(--ink-secondary)] font-mono">{feedback}</span>}
        </div>

        <div className="flex items-center gap-3 text-[12px] font-mono text-[var(--ink-muted)]">
          <span className="hidden sm:inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--status-valid)' }} />
            Upstream
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--status-stale)' }} />
            Downstream
          </span>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-sans font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Claim
          </button>
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="px-5 py-4 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] grid grid-cols-1 md:grid-cols-6 gap-2.5 text-[12px] shrink-0"
        >
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as 'claim' | 'publication')}
            className="px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          >
            <option value="claim">Claim</option>
            <option value="publication">Publication</option>
          </select>
          <select
            value={newEvidenceId}
            onChange={(e) => setNewEvidenceId(e.target.value)}
            className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          >
            {project.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.id}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Headline…"
            className="px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-2"
          />
          <input
            type="text"
            required
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            placeholder="Evidence-backed statement…"
            className="px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-2"
          />
          {newType === 'claim' ? (
            <>
              <input
                type="text"
                value={assertionTarget}
                onChange={(e) => setAssertionTarget(e.target.value)}
                placeholder="Gene (optional, e.g. DUSP6)"
                className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-2"
              />
              <select
                value={assertionMetric}
                onChange={(e) => setAssertionMetric(e.target.value as ClaimAssertion['metric'])}
                className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
              >
                <option value="log2FC">log2FC</option>
                <option value="padj">padj</option>
                <option value="meanPhred">meanPhred</option>
              </select>
              <select
                value={assertionOp}
                onChange={(e) => setAssertionOp(e.target.value as ClaimAssertion['op'])}
                className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
              >
                <option value=">">&gt;</option>
                <option value="<">&lt;</option>
              </select>
              <input
                type="number"
                step="0.1"
                value={assertionValue}
                onChange={(e) => setAssertionValue(e.target.value)}
                className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
              />
            </>
          ) : (
            <input
              type="text"
              value={newDoi}
              onChange={(e) => setNewDoi(e.target.value)}
              placeholder="DOI (optional)"
              className="px-2.5 py-1.5 font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-5"
            />
          )}
          <button
            type="submit"
            className="px-3 py-1.5 font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] rounded-[2px] cursor-pointer"
          >
            Commit
          </button>
        </form>
      )}

      {/* Full-Bleed Dot-Grid Infinite DAG Canvas */}
      <div
        ref={canvasRef}
        className="flex-1 overflow-auto relative isolate p-4 bg-[var(--bg-canvas)]"
      >
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 z-0 pointer-events-none evidence-dot-grid"
          style={{
            width: '100%',
            height: '100%',
            minWidth: Math.round(layout.width * effectiveScale) + 32,
            minHeight: Math.round(layout.height * effectiveScale) + 32,
          }}
        />
        <svg
          width={Math.round(layout.width * effectiveScale)}
          height={Math.round(layout.height * effectiveScale)}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          role="img"
          aria-label="Interactive Bio-Research OS Causal Evidence Graph"
          className="block mx-auto shrink-0 relative z-10"
        >
          {COLUMN_ORDER.map((col, idx) => (
            <text
              key={col}
              x={layout.padX + idx * layout.colWidth + layout.nodeWidth / 2}
              y={28}
              textAnchor="middle"
              fill="var(--ink-muted)"
              fontSize={12}
              fontFamily="Inter, sans-serif"
              fontWeight={500}
            >
              {COLUMN_LABELS[col]}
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

            const isUp =
              activeFocusId !== null &&
              (edge.targetId === activeFocusId || lineage.upstream.has(edge.targetId)) &&
              (lineage.upstream.has(edge.sourceId) || edge.sourceId === activeFocusId);
            const isDown =
              activeFocusId !== null &&
              (edge.sourceId === activeFocusId || lineage.downstream.has(edge.sourceId)) &&
              lineage.downstream.has(edge.targetId);
            const matchesBrokenFilter =
              !brokenIds || brokenIds.has(edge.sourceId) || brokenIds.has(edge.targetId);
            const connected = matchesBrokenFilter && (!activeFocusId || isUp || isDown);

            const stroke = isUp
              ? 'var(--status-valid)'
              : isDown
                ? 'var(--status-stale)'
                : 'var(--border-strong)';

            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={stroke}
                strokeWidth={isUp || isDown ? 1.8 : 1.1}
                opacity={connected ? 1 : 0.16}
                className="instrument-graph-ease"
              />
            );
          })}

          {[...project.nodes]
            .sort((a, b) => {
              const aSelf = activeFocusId === a.id;
              const bSelf = activeFocusId === b.id;
              const aActive =
                aSelf ||
                ((!brokenIds || brokenIds.has(a.id)) &&
                  (activeFocusId === null || lineage.upstream.has(a.id) || lineage.downstream.has(a.id)));
              const bActive =
                bSelf ||
                ((!brokenIds || brokenIds.has(b.id)) &&
                  (activeFocusId === null || lineage.upstream.has(b.id) || lineage.downstream.has(b.id)));
              if (aActive !== bActive) return aActive ? 1 : -1;
              if (aSelf !== bSelf) return aSelf ? 1 : -1;
              return 0;
            })
            .map((node) => {
              const pos = layout.positions.get(node.id);
              if (!pos) return null;

              const isSelf = activeFocusId === node.id;
              const isUp = lineage.upstream.has(node.id);
              const isDown = lineage.downstream.has(node.id);
              const passesBrokenFilter = !brokenIds || brokenIds.has(node.id);
              const dimmed =
                (!passesBrokenFilter && !isSelf) ||
                (activeFocusId !== null && !isSelf && !isUp && !isDown);

              const borderColor = isSelf
                ? 'var(--accent-focus)'
                : isUp
                  ? 'var(--status-valid)'
                  : isDown
                    ? 'var(--status-stale)'
                    : node.epistemic?.status === 'INVALIDATED'
                      ? 'var(--status-invalid)'
                      : node.epistemic?.status === 'STALE'
                        ? 'var(--status-stale)'
                        : 'var(--border-strong)';

              const lines = wrapTitle(node.label, 21);

              return (
                <g
                  key={node.id}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  style={{ isolation: 'isolate' }}
                  className="cursor-pointer instrument-graph-ease"
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onInspectNode(node.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`Inspect ${node.id}: ${node.label}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onInspectNode(node.id);
                    }
                  }}
                >
                  <title>{`${node.id} — ${node.label}`}</title>
                  {/* Solid opaque backing keeps dot-grid and edges strictly behind dimmed cards */}
                  <rect
                    x={-0.5}
                    y={-0.5}
                    width={layout.nodeWidth + 1}
                    height={layout.nodeHeight + 1}
                    rx={2}
                    fill="var(--bg-canvas)"
                    fillOpacity={1}
                    stroke="none"
                  />
                  <g opacity={dimmed ? 0.28 : 1} className="instrument-graph-ease">
                    <rect
                      width={layout.nodeWidth}
                      height={layout.nodeHeight}
                      rx={2}
                      fill="var(--bg-elevated)"
                      stroke={borderColor}
                      strokeWidth={isSelf || isUp || isDown ? 1.5 : 1}
                    />
                    <circle cx={12} cy={17} r={3.5} fill={statusDotColor(node)} />
                    <text
                      x={22}
                      y={20.5}
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10.5}
                      fontWeight={500}
                      fill="var(--ink-muted)"
                    >
                      {node.id}
                    </text>
                    {lines.map((line, i) => (
                      <text
                        key={i}
                        x={11}
                        y={40 + i * 16}
                        fontFamily="Inter, sans-serif"
                        fontSize={12}
                        fontWeight={500}
                        fill="var(--ink-primary)"
                      >
                        {line}
                      </text>
                    ))}
                  </g>
                </g>
              );
            })}
        </svg>
      </div>

      {/* Discreet Bottom-Left Zoom Controls */}
      <div className="absolute bottom-4 left-4 z-20 inline-flex items-center bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] divide-x divide-[var(--border-hairline)] text-[12px] font-mono">
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => {
            setZoomMode('manual');
            setManualScale((p) => Math.max(0.45, Number(((zoomMode === 'fit' ? fitScale : p) - 0.15).toFixed(2))));
          }}
          className="px-2 py-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setZoomMode('manual');
            setManualScale(1);
          }}
          className="px-2.5 py-1.5 tabular-nums text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          {Math.round(effectiveScale * 100)}%
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => {
            setZoomMode('manual');
            setManualScale((p) => Math.min(1.6, Number(((zoomMode === 'fit' ? fitScale : p) + 0.15).toFixed(2))));
          }}
          className="px-2 py-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label="Fit graph to view"
          onClick={() => setZoomMode('fit')}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 cursor-pointer ${
            zoomMode === 'fit'
              ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Maximize2 className="w-3 h-3" />
          Fit
        </button>
      </div>
    </div>
  );
}
