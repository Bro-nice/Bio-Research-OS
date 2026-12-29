import { useMemo, useState } from 'react';
import { selectProjectStats } from '../lib/selectors';
import type { DifferentialExpressionRow, ResearchProject, StatisticalMethod } from '../lib/types';

interface VisualsViewProps {
  project: ResearchProject;
  selectedGene?: string | null;
  onInspectGene: (gene: string) => void;
  onInspectNode?: (nodeId: string) => void;
  onMultiverseUpdate: (payload: {
    statMethod: StatisticalMethod;
    excludedReplicates: string[];
  }) => Promise<void>;
  busy: boolean;
}

const REPLICATE_IDS = ['ctrl_1', 'ctrl_2', 'ctrl_3', 'trt_1', 'trt_2', 'trt_3'];

export function VisualsView({
  project,
  selectedGene,
  onInspectGene,
  onMultiverseUpdate,
  busy,
}: VisualsViewProps) {
  const [lfcLine, setLfcLine] = useState(1.0);
  const [hoverPt, setHoverPt] = useState<{
    gene: string;
    cx: number;
    cy: number;
    lfc: number;
    padj: number;
    ctrl: number;
    trt: number;
  } | null>(null);

  const stats = selectProjectStats(project);
  const activeMethod: StatisticalMethod = stats.activeMethod;
  const excluded = useMemo(() => new Set(project.excludedReplicates ?? []), [project.excludedReplicates]);
  const deg = project.degResults;
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;

  const getPVal = (row: DifferentialExpressionRow) =>
    activeMethod === 'wilcoxon_ranksum' ? (row.wilcoxonPValue ?? row.padj) : row.padj;

  const getReg = (row: DifferentialExpressionRow) =>
    activeMethod === 'wilcoxon_ranksum' && row.wilcoxonRegulation
      ? row.wilcoxonRegulation
      : row.regulation;

  const volcano = useMemo(() => {
    const w = 760;
    const h = 360;
    const padL = 56;
    const padR = 24;
    const padT = 22;
    const padB = 46;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxAbsX = Math.max(2.5, Math.ceil(Math.max(...deg.map((d) => Math.abs(d.log2FoldChange)), 2) * 1.15));
    const negLogP = (p: number) => Math.min(30, -Math.log10(Math.max(1e-30, p)));
    const rawMaxY = Math.max(...deg.map((d) => negLogP(getPVal(d))), 3);
    const maxY = Math.max(4, Math.ceil(rawMaxY * 1.12));
    const tickStep = maxY > 14 ? 4 : maxY > 8 ? 2 : 1;
    const yTicks: number[] = [];
    for (let t = 0; t <= maxY; t += tickStep) yTicks.push(t);
    const sx = (lfc: number) => padL + ((lfc + maxAbsX) / (2 * maxAbsX)) * plotW;
    const sy = (val: number) => padT + plotH - (val / maxY) * plotH;
    return { w, h, padL, padR, padT, padB, plotW, plotH, maxAbsX, maxY, yTicks, sx, sy, negLogP };
  }, [deg, activeMethod]);

  const topBarGenes = useMemo(
    () => [...deg].sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange)).slice(0, 8),
    [deg]
  );

  const maxCpm = useMemo(
    () => Math.max(100, ...topBarGenes.map((g) => Math.max(g.controlMeanCpm, g.treatedMeanCpm))),
    [topBarGenes]
  );

  const alphaLine = activeMethod === 'wilcoxon_ranksum' ? 0.1 : 0.05;
  const fdrThresholdY = volcano.sy(-Math.log10(alphaLine));

  const toggleReplicate = async (repId: string) => {
    const next = new Set(excluded);
    if (next.has(repId)) {
      next.delete(repId);
    } else {
      const prefix = repId.startsWith('ctrl_') ? 'ctrl_' : 'trt_';
      const remaining = REPLICATE_IDS.filter(
        (id) => id.startsWith(prefix) && !next.has(id) && id !== repId
      );
      if (remaining.length < 2) return;
      next.add(repId);
    }
    await onMultiverseUpdate({ statMethod: activeMethod, excludedReplicates: Array.from(next) });
  };

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-8 bg-[var(--bg-canvas)]">
      {/* Header & Multiverse Calibration */}
      <header className="space-y-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
              Precision Visualizations
            </h1>
            <p className="text-[13px] text-[var(--ink-muted)]">
              Welch log2-CPM (BH FDR) vs. exact Wilcoxon rank-sum sensitivity. Click any locus to open the inspector.
            </p>
          </div>
          <label className="flex items-center gap-3 text-[12px] text-[var(--ink-muted)] font-mono">
            <span>|log2FC|</span>
            <input
              type="range"
              min="0.5"
              max="2.5"
              step="0.1"
              value={lfcLine}
              onChange={(e) => setLfcLine(Number(e.target.value))}
              className="w-24 accent-[var(--accent-focus)]"
            />
            <span className="tabular-nums text-[var(--ink-primary)] w-9 text-right">
              ±{lfcLine.toFixed(1)}
            </span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] p-0.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => onMultiverseUpdate({ statMethod: 'welch_log2cpm', excludedReplicates: Array.from(excluded) })}
                className={`px-2.5 py-1 font-medium rounded-[2px] cursor-pointer instrument-ease ${
                  activeMethod === 'welch_log2cpm'
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                }`}
              >
                Welch log2-CPM
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onMultiverseUpdate({ statMethod: 'wilcoxon_ranksum', excludedReplicates: Array.from(excluded) })}
                className={`px-2.5 py-1 font-medium rounded-[2px] cursor-pointer instrument-ease ${
                  activeMethod === 'wilcoxon_ranksum'
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                }`}
              >
                Wilcoxon Exact
              </button>
            </div>
            <span className="font-mono text-[var(--ink-muted)] tabular-nums">
              {stats.robustCount} Robust · {stats.sensitiveCount} Method-Sensitive
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono">
            <span className="text-[var(--ink-muted)] mr-1">Replicates</span>
            {REPLICATE_IDS.map((rep) => {
              const isExcluded = excluded.has(rep);
              return (
                <button
                  key={rep}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleReplicate(rep)}
                  className="px-2 py-0.5 rounded-[2px] border text-[12px] cursor-pointer instrument-ease"
                  style={
                    isExcluded
                      ? {
                          borderColor: 'var(--status-invalid)',
                          color: 'var(--status-invalid)',
                          backgroundColor: 'var(--status-invalid-bg)',
                          textDecoration: 'line-through',
                        }
                      : {
                          borderColor: 'var(--border-hairline)',
                          color: 'var(--ink-secondary)',
                          backgroundColor: 'var(--bg-elevated)',
                        }
                  }
                >
                  {rep}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Figure 1: Full-Width Volcano Plot */}
      {deg.length === 0 ? (
        <div className="py-16 border border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
          No differential expression data available. Run the pipeline to generate figures.
        </div>
      ) : (
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Figure 1. Differential Expression Volcano Plot
              </h2>
              <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
                {stats.testedGenes} genes · unfloored {activeMethod === 'wilcoxon_ranksum' ? 'exact Wilcoxon p' : 'BH-adjusted padj'}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[12px] text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--status-valid)' }} />
                Up
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--status-stale)' }} />
                Down
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--chart-neutral)' }} />
                NS
              </span>
            </div>
          </div>

          <div className="relative overflow-x-auto">
            <svg
              viewBox={`0 0 ${volcano.w} ${volcano.h}`}
              className="w-full h-auto max-h-[380px] cursor-crosshair select-none"
              role="img"
              aria-label="Volcano plot"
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
                    fontSize={11}
                  >
                    {t}
                  </text>
                </g>
              ))}
              {[-3, -2, -1, 0, 1, 2, 3]
                .filter((t) => Math.abs(t) <= volcano.maxAbsX)
                .map((t) => (
                  <g key={t}>
                    <line
                      x1={volcano.sx(t)}
                      x2={volcano.sx(t)}
                      y1={volcano.padT}
                      y2={volcano.padT + volcano.plotH}
                      stroke={t === 0 ? 'var(--border-strong)' : 'var(--chart-grid)'}
                    />
                    <text
                      x={volcano.sx(t)}
                      y={volcano.padT + volcano.plotH + 18}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={11}
                    >
                      {t}
                    </text>
                  </g>
                ))}

              <line
                x1={volcano.padL}
                x2={volcano.padL + volcano.plotW}
                y1={volcano.padT + volcano.plotH}
                y2={volcano.padT + volcano.plotH}
                stroke="var(--border-strong)"
              />
              <line
                x1={volcano.padL}
                x2={volcano.padL}
                y1={volcano.padT}
                y2={volcano.padT + volcano.plotH}
                stroke="var(--border-strong)"
              />
              <line
                x1={volcano.sx(-lfcLine)}
                x2={volcano.sx(-lfcLine)}
                y1={volcano.padT}
                y2={volcano.padT + volcano.plotH}
                stroke="var(--status-stale)"
                strokeDasharray="4 3"
                opacity={0.65}
              />
              <line
                x1={volcano.sx(lfcLine)}
                x2={volcano.sx(lfcLine)}
                y1={volcano.padT}
                y2={volcano.padT + volcano.plotH}
                stroke="var(--status-valid)"
                strokeDasharray="4 3"
                opacity={0.65}
              />
              <line
                x1={volcano.padL}
                x2={volcano.padL + volcano.plotW}
                y1={fdrThresholdY}
                y2={fdrThresholdY}
                stroke="var(--border-strong)"
                strokeDasharray="4 3"
              />
              <text
                x={volcano.padL + volcano.plotW - 6}
                y={fdrThresholdY - 5}
                textAnchor="end"
                fill="var(--ink-muted)"
                fontFamily="JetBrains Mono, monospace"
                fontSize={11}
              >
                {activeMethod === 'wilcoxon_ranksum' ? 'p = 0.10' : 'padj = 0.05'}
              </text>

              {hoverPt && (
                <>
                  <line
                    x1={hoverPt.cx}
                    x2={hoverPt.cx}
                    y1={volcano.padT}
                    y2={volcano.padT + volcano.plotH}
                    stroke="var(--accent-focus)"
                    strokeWidth={0.8}
                    strokeDasharray="2 2"
                    opacity={0.7}
                  />
                  <line
                    x1={volcano.padL}
                    x2={volcano.padL + volcano.plotW}
                    y1={hoverPt.cy}
                    y2={hoverPt.cy}
                    stroke="var(--accent-focus)"
                    strokeWidth={0.8}
                    strokeDasharray="2 2"
                    opacity={0.7}
                  />
                </>
              )}

              <text
                x={volcano.padL + volcano.plotW / 2}
                y={volcano.h - 8}
                textAnchor="middle"
                fill="var(--ink-secondary)"
                fontFamily="Inter, sans-serif"
                fontSize={12}
              >
                log2 Fold Change (Treated / Control)
              </text>
              <text
                x={16}
                y={volcano.padT + volcano.plotH / 2}
                textAnchor="middle"
                transform={`rotate(-90 16 ${volcano.padT + volcano.plotH / 2})`}
                fill="var(--ink-secondary)"
                fontFamily="Inter, sans-serif"
                fontSize={12}
              >
                −log10 (p)
              </text>

              {(() => {
                const points = deg.map((row) => {
                  const pVal = getPVal(row);
                  const reg = getReg(row);
                  return {
                    row,
                    pVal,
                    reg,
                    cx: volcano.sx(row.log2FoldChange),
                    cy: volcano.sy(volcano.negLogP(pVal)),
                    isSelected: selectedGene === row.gene,
                  };
                });

                const placed: Array<{ x: number; y: number }> = [];
                const labels: Array<{ gene: string; x: number; y: number; active: boolean }> = [];
                for (const pt of [...points].sort(
                  (a, b) => (b.isSelected ? 1 : 0) - (a.isSelected ? 1 : 0) || Math.abs(b.row.log2FoldChange) - Math.abs(a.row.log2FoldChange)
                )) {
                  if (Math.abs(pt.row.log2FoldChange) < Math.max(lfcLine, 1.4) && !pt.isSelected) continue;
                  const candidates = [
                    { x: pt.cx, y: pt.cy - 10 },
                    { x: pt.cx, y: pt.cy + 16 },
                    { x: pt.cx - 24, y: pt.cy - 14 },
                    { x: pt.cx + 24, y: pt.cy - 14 },
                    { x: pt.cx, y: pt.cy - 22 },
                  ];
                  const fit = candidates.find(
                    (c) =>
                      c.y >= volcano.padT + 12 &&
                      c.y <= volcano.padT + volcano.plotH - 6 &&
                      c.x >= volcano.padL + 24 &&
                      c.x <= volcano.padL + volcano.plotW - 24 &&
                      !placed.some((p) => Math.abs(p.x - c.x) < 46 && Math.abs(p.y - c.y) < 13) &&
                      !points.some((o) => o.row.gene !== pt.row.gene && Math.abs(o.cx - c.x) < 18 && Math.abs(o.cy - c.y) < 9)
                  );
                  if (fit) {
                    placed.push(fit);
                    labels.push({ gene: pt.row.gene, x: fit.x, y: fit.y, active: pt.isSelected });
                  }
                }

                return (
                  <>
                    {points.map(({ row, pVal, reg, cx, cy, isSelected }) => {
                      const fill =
                        reg === 'Up' && row.log2FoldChange >= lfcLine
                          ? 'var(--status-valid)'
                          : reg === 'Down' && row.log2FoldChange <= -lfcLine
                            ? 'var(--status-stale)'
                            : 'var(--chart-neutral)';
                      return (
                        <circle
                          key={row.gene}
                          cx={cx}
                          cy={cy}
                          r={isSelected ? 7 : reg === 'NS' ? 3.2 : 5}
                          fill={fill}
                          fillOpacity={reg === 'NS' && !isSelected ? 0.5 : 0.92}
                          stroke={isSelected ? 'var(--ink-primary)' : 'var(--bg-elevated)'}
                          strokeWidth={isSelected ? 2 : 0.8}
                          className="cursor-pointer"
                          onClick={() => onInspectGene(row.gene)}
                          onMouseEnter={() =>
                            setHoverPt({
                              gene: row.gene,
                              cx,
                              cy,
                              lfc: row.log2FoldChange,
                              padj: pVal,
                              ctrl: row.controlMeanCpm,
                              trt: row.treatedMeanCpm,
                            })
                          }
                          onMouseLeave={() => setHoverPt(null)}
                        />
                      );
                    })}
                    {labels.map((l) => (
                      <text
                        key={l.gene}
                        x={l.x}
                        y={l.y}
                        textAnchor="middle"
                        fill="var(--ink-primary)"
                        stroke="var(--bg-elevated)"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                        fontFamily="JetBrains Mono, monospace"
                        fontSize={11}
                        fontWeight={l.active ? 600 : 500}
                        className="pointer-events-none select-none"
                      >
                        {l.gene}
                      </text>
                    ))}
                  </>
                );
              })()}
            </svg>

            {hoverPt && (
              <div className="pointer-events-none absolute top-2 right-2 px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] font-mono text-[12px] tabular-nums text-[var(--ink-primary)]">
                {hoverPt.gene} · {hoverPt.lfc >= 0 ? '+' : ''}
                {hoverPt.lfc.toFixed(2)} · p {hoverPt.padj.toExponential(1)} · {hoverPt.ctrl.toFixed(0)}→{hoverPt.trt.toFixed(0)} CPM
              </div>
            )}
          </div>
        </figure>
      )}

      {/* Figures 2 & 3 */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              Figure 2. Per-Base FASTQ Quality Profile
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
              Solid: mean Phred · Dashed: 10th percentile · Reference: Q{stats.minPhredGoal}
            </p>
          </div>
          {qc && qc.perBaseQuality.length > 0 ? (
            <svg viewBox="0 0 480 210" className="w-full h-auto" role="img" aria-label="FASTQ quality profile">
              {[20, 25, 30, 35, 40].map((q) => {
                const y = 16 + 156 - ((q - 15) / 28) * 156;
                return (
                  <g key={q}>
                    <line
                      x1="44"
                      x2="464"
                      y1={y}
                      y2={y}
                      stroke={q === stats.minPhredGoal ? 'var(--status-valid)' : 'var(--chart-grid)'}
                      strokeDasharray={q === stats.minPhredGoal ? '4 3' : undefined}
                    />
                    <text
                      x="38"
                      y={y + 3.5}
                      textAnchor="end"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={11}
                    >
                      Q{q}
                    </text>
                  </g>
                );
              })}
              <polyline
                fill="none"
                stroke="var(--ink-primary)"
                strokeWidth="1.8"
                points={qc.perBaseQuality
                  .map((p, i) => {
                    const x = 44 + (i / Math.max(1, qc.perBaseQuality.length - 1)) * 420;
                    const y = 16 + 156 - ((Math.max(15, p.meanQuality) - 15) / 28) * 156;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              <polyline
                fill="none"
                stroke="var(--ink-muted)"
                strokeWidth="1.2"
                strokeDasharray="3 3"
                points={qc.perBaseQuality
                  .map((p, i) => {
                    const x = 44 + (i / Math.max(1, qc.perBaseQuality.length - 1)) * 420;
                    const y = 16 + 156 - ((Math.max(15, p.q10) - 15) / 28) * 156;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              <text
                x="254"
                y="198"
                textAnchor="middle"
                fill="var(--ink-muted)"
                fontFamily="Inter, sans-serif"
                fontSize={11}
              >
                Base Position (1–{qc.perBaseQuality.length} bp)
              </text>
            </svg>
          ) : (
            <div className="h-[180px] flex items-center justify-center text-[13px] text-[var(--ink-muted)]">
              Run pipeline QC stage to generate per-base quality scores.
            </div>
          )}
        </figure>

        {/* Figure 3: Strict 1:1 Legend ↔ Bar Fill Parity */}
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Figure 3. Top Regulated Genes (Mean CPM)
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                Legend swatches map 1:1 to rendered bars.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[1px]" style={{ backgroundColor: 'var(--chart-neutral)' }} />
                Control
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[1px]" style={{ backgroundColor: 'var(--status-valid)' }} />
                Treated Up
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[1px]" style={{ backgroundColor: 'var(--status-stale)' }} />
                Treated Down
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {topBarGenes.map((g) => {
              const isSelected = selectedGene === g.gene;
              const treatedColor = g.log2FoldChange >= 0 ? 'var(--status-valid)' : 'var(--status-stale)';
              return (
                <button
                  key={g.gene}
                  type="button"
                  onClick={() => onInspectGene(g.gene)}
                  className={`w-full text-left p-2 rounded-[2px] border cursor-pointer instrument-ease ${
                    isSelected
                      ? 'bg-[var(--bg-hover)] border-[var(--border-strong)]'
                      : 'border-transparent hover:bg-[var(--bg-hover)]/70'
                  }`}
                >
                  <div className="flex items-center justify-between text-[12px] mb-1.5">
                    <span className="font-editorial italic font-medium text-[14px] text-[var(--ink-primary)]">
                      {g.gene}
                    </span>
                    <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
                      {g.controlMeanCpm.toFixed(0)} → {g.treatedMeanCpm.toFixed(0)} CPM ({g.log2FoldChange >= 0 ? '+' : ''}
                      {g.log2FoldChange.toFixed(2)})
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 bg-[var(--bg-panel)] overflow-hidden">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, (g.controlMeanCpm / maxCpm) * 100)}%`,
                          backgroundColor: 'var(--chart-neutral)',
                        }}
                      />
                    </div>
                    <div className="h-1.5 bg-[var(--bg-panel)] overflow-hidden">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, (g.treatedMeanCpm / maxCpm) * 100)}%`,
                          backgroundColor: treatedColor,
                        }}
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </figure>
      </section>
    </div>
  );
}
