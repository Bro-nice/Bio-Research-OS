import { useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { pluralize } from '../lib/format';
import { selectProjectStats } from '../lib/selectors';
import type { DifferentialExpressionRow, GraphNode, ResearchProject } from '../lib/types';
import type { InspectorTarget } from './RightInspector';

interface ManuscriptViewProps {
  project: ResearchProject;
  selectedTarget: InspectorTarget;
  onSelectTarget: (target: InspectorTarget) => void;
  onNavigate: (view: 'graph' | 'pipelines' | 'notebook' | 'visuals' | 'datasets' | 'ledger') => void;
  onOpenCopilot: () => void;
}

export function ManuscriptView({
  project,
  selectedTarget,
  onSelectTarget,
  onNavigate,
  onOpenCopilot,
}: ManuscriptViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [splitPct, setSplitPct] = useState(54);
  const draggingRef = useRef(false);
  const [hoverGene, setHoverGene] = useState<DifferentialExpressionRow | null>(null);

  const stats = selectProjectStats(project);
  const claims = project.nodes.filter((n) => n.type === 'claim');
  const publications = project.nodes.filter((n) => n.type === 'publication');
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;
  const deg = project.degResults;
  const method = stats.activeMethod;
  const getP = (r: DifferentialExpressionRow) =>
    method === 'wilcoxon_ranksum' ? (r.wilcoxonPValue ?? r.padj) : r.padj;
  const getReg = (r: DifferentialExpressionRow) =>
    method === 'wilcoxon_ranksum' && r.wilcoxonRegulation ? r.wilcoxonRegulation : r.regulation;

  const topGenes = useMemo(
    () => [...deg].sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange)).slice(0, 8),
    [deg]
  );

  const volcano = useMemo(() => {
    const w = 520;
    const h = 280;
    const padL = 44;
    const padR = 16;
    const padT = 16;
    const padB = 38;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxAbsX = Math.max(2.5, Math.ceil(Math.max(...deg.map((d) => Math.abs(d.log2FoldChange)), 2) * 1.15));
    const negLogP = (p: number) => Math.min(25, -Math.log10(Math.max(1e-25, p)));
    const rawMaxY = Math.max(...deg.map((d) => negLogP(getP(d))), 3);
    const maxY = Math.max(4, Math.ceil(rawMaxY * 1.15));
    const sx = (v: number) => padL + ((v + maxAbsX) / (2 * maxAbsX)) * plotW;
    const sy = (v: number) => padT + plotH - (v / maxY) * plotH;
    const tickStep = maxY > 12 ? 4 : maxY > 6 ? 2 : 1;
    const yTicks: number[] = [];
    for (let t = 0; t <= maxY; t += tickStep) yTicks.push(t);
    return { w, h, padL, padR, padT, padB, plotW, plotH, maxAbsX, maxY, yTicks, sx, sy, negLogP };
  }, [deg, method]);

  const alpha = method === 'wilcoxon_ranksum' ? 0.1 : 0.05;
  const fdrY = volcano.sy(-Math.log10(alpha));

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const onMove = (ev: PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.max(38, Math.min(68, pct)));
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const activeGeneName =
    selectedTarget?.kind === 'gene' ? selectedTarget.gene : hoverGene?.gene ?? null;

  const claimClass = (node: GraphNode) => {
    const st = node.epistemic?.status ?? 'VALID';
    if (st === 'INVALIDATED') return 'claim-link-invalid';
    if (st === 'STALE') return 'claim-link-stale';
    return 'claim-link-valid';
  };

  let lineNo = 1;
  const nextLine = () => {
    const n = lineNo;
    lineNo += 1;
    return String(n).padStart(2, '0');
  };

  const selectedClaim =
    selectedTarget?.kind === 'node'
      ? claims.find((c) => c.id === selectedTarget.id)
      : undefined;

  return (
    <div
      ref={containerRef}
      className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden bg-[var(--bg-canvas)]"
    >
      {/* Left Pane: Living Editorial Manuscript */}
      <div
        className="lg:h-full lg:overflow-y-auto px-6 lg:px-10 py-8 shrink-0"
        style={{ width: typeof window !== 'undefined' && window.innerWidth >= 1024 ? `${splitPct}%` : undefined }}
      >
        <article className="max-w-[65ch] mx-auto space-y-7">
          <header className="space-y-3 pb-6 border-b border-[var(--border-hairline)]">
            <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-mono text-[var(--ink-muted)]">
              <span>{project.id}</span>
              <span aria-hidden="true">·</span>
              <span>{project.organism}</span>
              {project.isDemoFixture && (
                <span className="px-1.5 py-0.5 border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-secondary)]">
                  SYNTHETIC DEMO FIXTURE
                </span>
              )}
            </div>

            <h1 className="font-editorial text-[clamp(1.65rem,2.6vw,2.2rem)] font-medium leading-[1.18] tracking-[-0.015em] text-[var(--ink-primary)]">
              {project.title}
            </h1>

            <p className="font-editorial italic text-[17px] leading-[1.55] text-[var(--ink-secondary)]">
              “{project.researchQuestion}”
            </p>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-[13px] font-medium">
              <button
                type="button"
                onClick={() => onNavigate('graph')}
                className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:opacity-75 instrument-ease cursor-pointer"
              >
                Open Evidence Graph
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('pipelines')}
                className="text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] instrument-ease cursor-pointer"
              >
                Pipelines
              </button>
              <button
                type="button"
                onClick={onOpenCopilot}
                className="text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] instrument-ease cursor-pointer"
              >
                Consult Co-Pilot
              </button>
            </div>
          </header>

          {/* Numbered Living Prose */}
          <section className="space-y-4 font-editorial text-[16.5px] leading-[1.68] text-[var(--ink-primary)]">
            <div className="grid grid-cols-[28px_1fr] gap-3 items-baseline">
              <span className="font-mono text-[12px] text-[var(--ink-muted)] select-none text-right">
                {nextLine()}
              </span>
              <p>
                This living manuscript binds {pluralize(stats.datasetCount, 'immutable dataset')},{' '}
                {pluralize(stats.resultCount, 'computed result')}, and{' '}
                {stats.validClaims === stats.claimCount
                  ? pluralize(stats.claimCount, 'verified claim')
                  : `${pluralize(stats.claimCount, 'linked claim')} (${[
                      `${stats.validClaims} valid`,
                      stats.staleClaims > 0 ? `${stats.staleClaims} drifted` : null,
                      stats.invalidatedClaims > 0 ? `${stats.invalidatedClaims} broken` : null,
                    ].filter(Boolean).join(', ')})`}{' '}
                to exact SHA-256 provenance digests.
                {qc
                  ? ` Primary sequencing QC ${
                      qc.meanPhredQuality >= stats.minPhredGoal ? 'passed' : 'fell below threshold'
                    } at mean Phred Q${qc.meanPhredQuality.toFixed(1)} across ${qc.totalReads} reads (goal ≥ Q${stats.minPhredGoal}).`
                  : ' Execute the pipeline to populate sequencing QC metrics.'}
              </p>
            </div>

            {deg.length > 0 && (
              <div className="grid grid-cols-[28px_1fr] gap-3 items-baseline">
                <span className="font-mono text-[12px] text-[var(--ink-muted)] select-none text-right">
                  {nextLine()}
                </span>
                <p>
                  Under{' '}
                  <span className="font-sans text-[13px] font-medium px-1 py-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px]">
                    {method === 'wilcoxon_ranksum' ? 'Wilcoxon rank-sum (exact)' : 'Welch log2-CPM (BH FDR)'}
                  </span>
                  ,{' '}
                  <span className="font-mono text-[14px] tabular-nums">
                    {stats.sigTotalCount}/{stats.testedGenes}
                  </span>{' '}
                  loci cross significance ({stats.sigUpCount} upregulated, {stats.sigDownCount} downregulated;{' '}
                  {stats.robustCount} robust across lenses).
                  {stats.topUp && (
                    <>
                      {' '}Strongest induction occurs at{' '}
                      <button
                        type="button"
                        onClick={() => onSelectTarget({ kind: 'gene', gene: stats.topUp!.gene })}
                        className="italic font-medium claim-link-valid hover:opacity-80 cursor-pointer"
                      >
                        {stats.topUp.gene}
                      </button>{' '}
                      (<span className="font-mono text-[13.5px] tabular-nums">+{stats.topUp.log2FoldChange.toFixed(2)}</span> log2FC)
                    </>
                  )}
                  {stats.topDown && (
                    <>
                      {' '}with deepest suppression at{' '}
                      <button
                        type="button"
                        onClick={() => onSelectTarget({ kind: 'gene', gene: stats.topDown!.gene })}
                        className="italic font-medium claim-link-valid hover:opacity-80 cursor-pointer"
                      >
                        {stats.topDown.gene}
                      </button>{' '}
                      (<span className="font-mono text-[13.5px] tabular-nums">{stats.topDown.log2FoldChange.toFixed(2)}</span> log2FC).
                    </>
                  )}
                </p>
              </div>
            )}

            <div className="pt-2 space-y-3">
              <h2 className="font-sans text-[12px] font-medium tracking-[0.02em] text-[var(--ink-muted)] pl-[40px]">
                Linked Claims ({pluralize(claims.length, 'claim')}) — click any claim to inspect proof
              </h2>
              {claims.length === 0 ? (
                <div className="pl-[40px] text-[13px] font-sans text-[var(--ink-muted)]">
                  No claims registered yet. Add a claim in the Evidence Graph to bind prose to computation.
                </div>
              ) : (
                claims.map((clm) => {
                  const isSelected = selectedClaim?.id === clm.id;
                  const st = clm.epistemic?.status ?? 'VALID';
                  return (
                    <div key={clm.id} className="grid grid-cols-[28px_1fr] gap-3 items-baseline">
                      <span className="font-mono text-[12px] text-[var(--ink-muted)] select-none text-right">
                        {nextLine()}
                      </span>
                      <p>
                        <button
                          type="button"
                          onClick={() => onSelectTarget({ kind: 'node', id: clm.id })}
                          className={`text-left cursor-pointer instrument-ease ${
                            isSelected ? 'bg-[var(--bg-hover)] px-1 -mx-1 rounded-[2px]' : 'hover:opacity-80'
                          }`}
                        >
                          <span className={claimClass(clm)}>{clm.description}</span>{' '}
                          <span
                            className="font-mono text-[12px] ml-1 inline-block"
                            style={{
                              color:
                                st === 'INVALIDATED'
                                  ? 'var(--status-invalid)'
                                  : st === 'STALE'
                                    ? 'var(--status-stale)'
                                    : 'var(--status-valid)',
                            }}
                          >
                            [{clm.id}{st === 'STALE' ? ' · DRIFTED' : st === 'INVALIDATED' ? ' · INVALIDATED' : ''}]
                          </span>
                        </button>
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            {publications.length > 0 && (
              <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2">
                <h2 className="font-sans text-[12px] font-medium text-[var(--ink-muted)] pl-[40px]">
                  Cited Literature
                </h2>
                {publications.map((pub) => (
                  <div key={pub.id} className="grid grid-cols-[28px_1fr] gap-3 items-baseline">
                    <span className="font-mono text-[12px] text-[var(--ink-muted)] select-none text-right">
                      {nextLine()}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectTarget({ kind: 'node', id: pub.id })}
                      className="text-left text-[14.5px] leading-snug text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    >
                      <span className="font-mono text-[12px] text-[var(--ink-muted)] mr-1.5">[{pub.id}]</span>
                      <span className="italic">{pub.label}</span>
                      {pub.doi && (
                        <span className="font-mono text-[12px] text-[var(--ink-muted)] ml-2">
                          doi:{pub.doi}
                        </span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-2 font-sans">
              <div className="flex items-center justify-between text-[12px] text-[var(--ink-muted)] pl-[40px]">
                <span>Objectives ({project.goals.length})</span>
                <span className="font-mono">min_phred ≥ {stats.minPhredGoal}</span>
              </div>
              <ol className="space-y-1.5 text-[13px] text-[var(--ink-secondary)] pl-[40px]">
                {project.goals.map((g, i) => (
                  <li key={i} className="flex items-baseline gap-2.5">
                    <span className="font-mono text-[12px] text-[var(--ink-muted)]">0{i + 1}</span>
                    <span>{g}</span>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </article>
      </div>

      {/* Draggable Hairline Split Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize manuscript and figure panes"
        onPointerDown={startDrag}
        className="hidden lg:flex w-[5px] shrink-0 cursor-col-resize items-center justify-center border-l border-[var(--border-hairline)] hover:bg-[var(--bg-hover)] instrument-ease"
      >
        <div className="w-[1px] h-10 bg-[var(--border-strong)]" />
      </div>

      {/* Right Pane: Synchronized Live Figure & Borderless Metrics Table */}
      <div className="flex-1 lg:h-full lg:overflow-y-auto px-6 lg:px-8 py-8 space-y-6 bg-[var(--bg-panel)]/45 border-t lg:border-t-0 border-[var(--border-hairline)]">
        <div className="flex items-baseline justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              Synchronized Volcano Plot
            </h2>
            <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
              {stats.testedGenes} genes · {method === 'wilcoxon_ranksum' ? 'Wilcoxon exact' : 'Welch BH FDR'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('visuals')}
            className="text-[12px] font-medium hover:underline cursor-pointer whitespace-nowrap shrink-0"
            style={{ color: 'var(--accent-focus)' }}
          >
            Full Figures →
          </button>
        </div>

        {deg.length === 0 ? (
          <div className="py-12 border border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
            Run the RNA-seq pipeline to render synchronized differential expression figures.
          </div>
        ) : (
          <>
            <div className="bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-[2px] p-3 relative">
              <svg
                viewBox={`0 0 ${volcano.w} ${volcano.h}`}
                className="w-full h-auto cursor-crosshair select-none"
                role="img"
                aria-label="Synchronized volcano plot"
              >
                {volcano.yTicks.map((t) => (
                  <g key={t}>
                    <line
                      x1={volcano.padL}
                      x2={volcano.padL + volcano.plotW}
                      y1={volcano.sy(t)}
                      y2={volcano.sy(t)}
                      stroke="var(--chart-grid)"
                    />
                    <text
                      x={volcano.padL - 8}
                      y={volcano.sy(t) + 3.5}
                      textAnchor="end"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10.5}
                    >
                      {t}
                    </text>
                  </g>
                ))}
                <line
                  x1={volcano.padL}
                  x2={volcano.padL + volcano.plotW}
                  y1={fdrY}
                  y2={fdrY}
                  stroke="var(--border-strong)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={volcano.sx(-1)}
                  x2={volcano.sx(-1)}
                  y1={volcano.padT}
                  y2={volcano.padT + volcano.plotH}
                  stroke="var(--border-strong)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={volcano.sx(1)}
                  x2={volcano.sx(1)}
                  y1={volcano.padT}
                  y2={volcano.padT + volcano.plotH}
                  stroke="var(--border-strong)"
                  strokeDasharray="3 3"
                />
                {[-3, -2, -1, 0, 1, 2, 3]
                  .filter((t) => Math.abs(t) <= volcano.maxAbsX)
                  .map((t) => (
                    <text
                      key={t}
                      x={volcano.sx(t)}
                      y={volcano.padT + volcano.plotH + 16}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10.5}
                    >
                      {t}
                    </text>
                  ))}
                <text
                  x={volcano.padL + volcano.plotW / 2}
                  y={volcano.h - 6}
                  textAnchor="middle"
                  fill="var(--ink-muted)"
                  fontFamily="Inter, sans-serif"
                  fontSize={11}
                >
                  log2 Fold Change
                </text>
                {deg.map((row) => {
                  const p = getP(row);
                  const reg = getReg(row);
                  const cx = volcano.sx(row.log2FoldChange);
                  const cy = volcano.sy(volcano.negLogP(p));
                  const isActive = activeGeneName === row.gene;
                  const fill =
                    reg === 'Up'
                      ? 'var(--status-valid)'
                      : reg === 'Down'
                        ? 'var(--status-stale)'
                        : 'var(--chart-neutral)';
                  return (
                    <circle
                      key={row.gene}
                      cx={cx}
                      cy={cy}
                      r={isActive ? 6.5 : reg === 'NS' ? 3 : 4.5}
                      fill={fill}
                      fillOpacity={reg === 'NS' && !isActive ? 0.45 : 0.92}
                      stroke={isActive ? 'var(--ink-primary)' : 'none'}
                      strokeWidth={isActive ? 1.8 : 0}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverGene(row)}
                      onMouseLeave={() => setHoverGene(null)}
                      onClick={() => onSelectTarget({ kind: 'gene', gene: row.gene })}
                    />
                  );
                })}
              </svg>

              <div className="mt-2 pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono">
                <div className="flex items-center gap-3 text-[var(--ink-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--status-valid)' }} />
                    Up
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--status-stale)' }} />
                    Down
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--chart-neutral)' }} />
                    NS
                  </span>
                </div>
                {hoverGene && (
                  <span className="text-[var(--ink-primary)] tabular-nums">
                    {hoverGene.gene} · {hoverGene.log2FoldChange >= 0 ? '+' : ''}
                    {hoverGene.log2FoldChange.toFixed(2)} · p {getP(hoverGene).toExponential(1)}
                  </span>
                )}
              </div>
            </div>

            {/* Minimalist Borderless Aligned Metrics Table */}
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-[var(--ink-muted)]">
                Top Regulated Loci
              </div>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)]">
                    <th className="py-1.5 font-medium">Gene</th>
                    <th className="py-1.5 font-medium text-right">log2FC</th>
                    <th className="py-1.5 font-medium text-right">padj</th>
                    <th className="py-1.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-[13px]">
                  {topGenes.map((g) => {
                    const reg = getReg(g);
                    const selected = activeGeneName === g.gene;
                    return (
                      <tr
                        key={g.gene}
                        onClick={() => onSelectTarget({ kind: 'gene', gene: g.gene })}
                        className={`cursor-pointer instrument-ease ${
                          selected ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]/70'
                        }`}
                      >
                        <td className="py-2 font-editorial italic font-medium text-[var(--ink-primary)]">
                          {g.gene}
                        </td>
                        <td className="py-2 font-mono text-[12px] tabular-nums text-right text-[var(--ink-primary)]">
                          {g.log2FoldChange >= 0 ? '+' : ''}
                          {g.log2FoldChange.toFixed(2)}
                        </td>
                        <td className="py-2 font-mono text-[12px] tabular-nums text-right text-[var(--ink-secondary)]">
                          {getP(g).toExponential(2)}
                        </td>
                        <td
                          className="py-2 font-mono text-[12px] text-right"
                          style={{
                            color:
                              reg === 'Up'
                                ? 'var(--status-valid)'
                                : reg === 'Down'
                                  ? 'var(--status-stale)'
                                  : 'var(--ink-muted)',
                          }}
                        >
                          {reg}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
