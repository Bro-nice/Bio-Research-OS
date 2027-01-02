import { useMemo, useState } from 'react';
import {
  computeSampleCorrelationMatrix,
  computeSamplePca,
  computeZScoreHeatmap,
} from '../lib/bioinformatics';
import { computePcaLabelLayout } from '../lib/pcaLayout';
import type { DifferentialExpressionRow, StatisticalMethod } from '../lib/types';

interface MultivariatePlotsPanelProps {
  degRows: DifferentialExpressionRow[];
  activeMethod: StatisticalMethod;
  lfcThreshold: number;
  alpha: number;
  excludedReplicates: string[];
  selectedGene?: string | null;
  onInspectGene: (gene: string) => void;
}

function zScoreColor(z: number): string {
  const clamped = Math.max(-2.5, Math.min(2.5, z));
  const t = Math.abs(clamped) / 2.5;
  if (t < 0.06) return 'var(--bg-panel)';
  const pct = Math.round(t * 88);
  if (clamped > 0) {
    return `color-mix(in srgb, var(--status-valid) ${pct}%, var(--bg-panel))`;
  }
  return `color-mix(in srgb, var(--status-stale) ${pct}%, var(--bg-panel))`;
}

function corrColor(r: number): string {
  const t = Math.max(0, Math.min(1, (r - 0.35) / 0.65));
  const pct = Math.round(t * 68);
  return `color-mix(in srgb, var(--accent-focus) ${pct}%, var(--bg-panel))`;
}

export function MultivariatePlotsPanel({
  degRows,
  activeMethod,
  lfcThreshold,
  alpha,
  excludedReplicates,
  selectedGene,
  onInspectGene,
}: MultivariatePlotsPanelProps) {
  const [hoverMa, setHoverMa] = useState<DifferentialExpressionRow | null>(null);
  const [hoverPcaId, setHoverPcaId] = useState<string | null>(null);
  const [hoverHeat, setHoverHeat] = useState<{
    gene: string;
    sample: string;
    z: number;
    cpm: number;
  } | null>(null);

  const pca = useMemo(
    () => computeSamplePca(degRows, excludedReplicates),
    [degRows, excludedReplicates]
  );

  const heatmap = useMemo(
    () => computeZScoreHeatmap(degRows, 14, excludedReplicates),
    [degRows, excludedReplicates]
  );

  const corr = useMemo(
    () => computeSampleCorrelationMatrix(degRows, excludedReplicates),
    [degRows, excludedReplicates]
  );

  const getP = (r: DifferentialExpressionRow) =>
    activeMethod === 'wilcoxon_ranksum' ? (r.wilcoxonPValue ?? r.padj) : r.padj;

  const maStats = useMemo(() => {
    const w = 520;
    const h = 290;
    const padL = 52;
    const padR = 20;
    const padT = 18;
    const padB = 42;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const xs = degRows.map((d) => Math.log10(Math.max(0, d.baseMean) + 1));
    const dataMinX = xs.length > 0 ? Math.min(...xs) : 0;
    const dataMaxX = xs.length > 0 ? Math.max(...xs) : 3;
    const rawMinX = xs.length > 0 ? Math.max(0, dataMinX - 0.04) : 0;
    const rawMaxX = xs.length > 0 ? dataMaxX + 0.04 : 3;
    const rawSpanX = Math.max(0.5, rawMaxX - rawMinX);
    const stepCandidates = [0.25, 0.5, 1, 2, 5];
    const niceStepX =
      stepCandidates.find((step) => {
        const lo = Math.max(0, Math.floor(rawMinX / step) * step);
        const hi = Math.ceil(rawMaxX / step) * step;
        const count = Math.round((hi - lo) / step) + 1;
        return count >= 3 && count <= 6 && hi - lo >= rawSpanX * 0.9;
      }) ?? 0.5;
    const minX = xs.length > 0 ? Math.max(0, Math.floor(rawMinX / niceStepX) * niceStepX) : 0;
    const maxX = Math.max(minX + niceStepX * 2, Math.ceil(rawMaxX / niceStepX) * niceStepX);
    const maxAbsY = Math.max(
      2.5,
      Math.ceil(Math.max(...degRows.map((d) => Math.abs(d.log2FoldChange)), 2) * 1.15)
    );
    const sx = (v: number) => padL + ((v - minX) / (maxX - minX)) * plotW;
    const sy = (v: number) => padT + plotH - ((v + maxAbsY) / (2 * maxAbsY)) * plotH;
    const yTicks: number[] = [];
    const yStep = maxAbsY > 5 ? 2 : 1;
    for (let t = -Math.floor(maxAbsY); t <= Math.floor(maxAbsY); t += yStep) yTicks.push(t);
    const xTicks: number[] = [];
    for (let t = minX; t <= maxX + niceStepX * 1e-6; t += niceStepX) {
      xTicks.push(Number(t.toFixed(4)));
    }
    const xTickDecimals = niceStepX >= 1 ? 0 : niceStepX === 0.5 ? 1 : 2;
    return { w, h, padL, padR, padT, padB, plotW, plotH, minX, maxX, maxAbsY, sx, sy, yTicks, xTicks, xTickDecimals };
  }, [degRows]);

  const pcaGeom = useMemo(() => {
    const w = 520;
    const h = 290;
    const padL = 58;
    const padR = 24;
    const padT = 18;
    const padB = 48;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxAbsX = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc1))) * 1.38;
    const maxAbsY = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc2))) * 1.38;
    const sx = (v: number) => padL + ((v + maxAbsX) / (2 * maxAbsX)) * plotW;
    const sy = (v: number) => padT + plotH - ((v + maxAbsY) / (2 * maxAbsY)) * plotH;
    const niceHalf = (maxVal: number) => {
      const target = maxVal * 0.65;
      const mag = Math.pow(10, Math.floor(Math.log10(Math.max(0.1, target))));
      const norm = target / mag;
      const step = norm >= 5 ? 5 : norm >= 2 ? 2 : 1;
      return Number((step * mag).toFixed(2));
    };
    const xStep = niceHalf(maxAbsX);
    const yStep = niceHalf(maxAbsY);
    const xTicks = [-xStep, 0, xStep];
    const yTicks = [-yStep, 0, yStep];
    const labels = computePcaLabelLayout(
      pca.points.map((pt) => ({
        id: pt.id,
        group: pt.group,
        ax: sx(pt.pc1),
        ay: sy(pt.pc2),
      })),
      {
        minX: padL + 6,
        maxX: padL + plotW - 6,
        minY: padT + 6,
        maxY: padT + plotH - 6,
      },
      6.5
    );
    return { w, h, padL, padR, padT, padB, plotW, plotH, maxAbsX, maxAbsY, xTicks, yTicks, sx, sy, labels };
  }, [pca.points]);

  if (degRows.length === 0) {
    return (
      <div className="py-16 border border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
        No count matrix loaded. Run the pipeline or upload a CSV/TSV count matrix to inspect PCA, MA, heatmap, and replicate correlation plots.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Row 1: MA Plot & Exact Jacobi Sample PCA */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* MA Plot */}
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Figure 4. MA Plot (Mean Expression vs. Fold Change)
              </h2>
              <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
                log10(baseMean + 1) vs. log2FC · |log2FC| ≥ {lfcThreshold.toFixed(1)}, α ≤ {alpha}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--status-valid)' }} />
                Up
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--status-stale)' }} />
                Down
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--chart-neutral)' }} />
                NS
              </span>
            </div>
          </div>

          <div className="relative">
            <svg viewBox={`0 0 ${maStats.w} ${maStats.h}`} className="w-full h-auto" role="img" aria-label="MA plot of mean expression versus log2 fold change">
              {maStats.yTicks.map((t) => (
                <g key={t}>
                  <line
                    x1={maStats.padL}
                    x2={maStats.padL + maStats.plotW}
                    y1={maStats.sy(t)}
                    y2={maStats.sy(t)}
                    stroke={t === 0 ? 'var(--border-strong)' : 'var(--chart-grid)'}
                  />
                  <text
                    x={maStats.padL - 8}
                    y={maStats.sy(t) + 3.5}
                    textAnchor="end"
                    fill="var(--ink-muted)"
                    fontFamily="JetBrains Mono, monospace"
                    fontSize={10.5}
                  >
                    {t}
                  </text>
                </g>
              ))}
              {maStats.xTicks.map((t) => (
                <g key={t}>
                  <line
                    x1={maStats.sx(t)}
                    x2={maStats.sx(t)}
                    y1={maStats.padT}
                    y2={maStats.padT + maStats.plotH}
                    stroke="var(--chart-grid)"
                  />
                  <text
                    x={maStats.sx(t)}
                    y={maStats.padT + maStats.plotH + 15}
                    textAnchor="middle"
                    fill="var(--ink-muted)"
                    fontFamily="JetBrains Mono, monospace"
                    fontSize={10.5}
                  >
                    {t.toFixed(maStats.xTickDecimals)}
                  </text>
                </g>
              ))}

              {/* ±lfcThreshold reference lines */}
              <line
                x1={maStats.padL}
                x2={maStats.padL + maStats.plotW}
                y1={maStats.sy(lfcThreshold)}
                y2={maStats.sy(lfcThreshold)}
                stroke="var(--status-valid)"
                strokeDasharray="4 3"
                strokeOpacity={0.7}
              />
              <line
                x1={maStats.padL}
                x2={maStats.padL + maStats.plotW}
                y1={maStats.sy(-lfcThreshold)}
                y2={maStats.sy(-lfcThreshold)}
                stroke="var(--status-stale)"
                strokeDasharray="4 3"
                strokeOpacity={0.7}
              />

              {/* Axes border */}
              <polyline
                fill="none"
                stroke="var(--border-strong)"
                points={`${maStats.padL},${maStats.padT} ${maStats.padL},${maStats.padT + maStats.plotH} ${maStats.padL + maStats.plotW},${maStats.padT + maStats.plotH}`}
              />

              {degRows.map((row) => {
                const pVal = getP(row);
                const isUp = pVal <= alpha && row.log2FoldChange >= lfcThreshold;
                const isDown = pVal <= alpha && row.log2FoldChange <= -lfcThreshold;
                const isSel = selectedGene === row.gene;
                const cx = maStats.sx(Math.log10(Math.max(0, row.baseMean) + 1));
                const cy = maStats.sy(row.log2FoldChange);
                const fill = isUp ? 'var(--status-valid)' : isDown ? 'var(--status-stale)' : 'var(--chart-neutral)';
                return (
                  <circle
                    key={row.gene}
                    cx={cx}
                    cy={cy}
                    r={isSel ? 6.5 : hoverMa?.gene === row.gene ? 5.5 : isUp || isDown ? 4.2 : 3}
                    fill={fill}
                    fillOpacity={isUp || isDown || isSel ? 0.92 : 0.45}
                    stroke={isSel ? 'var(--ink-primary)' : 'var(--bg-elevated)'}
                    strokeWidth={isSel ? 1.8 : 0.7}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverMa(row)}
                    onMouseLeave={() => setHoverMa(null)}
                    onClick={() => onInspectGene(row.gene)}
                  />
                );
              })}

              <text
                x={maStats.padL + maStats.plotW / 2}
                y={maStats.h - 8}
                textAnchor="middle"
                fill="var(--ink-secondary)"
                fontFamily="Inter, sans-serif"
                fontSize={11.5}
              >
                log10 (baseMean CPM + 1)
              </text>
              <text
                transform={`translate(15, ${maStats.padT + maStats.plotH / 2}) rotate(-90)`}
                textAnchor="middle"
                fill="var(--ink-secondary)"
                fontFamily="Inter, sans-serif"
                fontSize={11.5}
              >
                log2 Fold Change
              </text>
            </svg>

            {hoverMa && (
              <div className="pointer-events-none absolute top-2 right-2 px-2 py-1 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] font-mono text-[11px] tabular-nums text-[var(--ink-primary)]">
                {hoverMa.gene} · baseMean {hoverMa.baseMean.toFixed(0)} · {hoverMa.log2FoldChange >= 0 ? '+' : ''}
                {hoverMa.log2FoldChange.toFixed(2)}
              </div>
            )}
          </div>
        </figure>

        {/* Exact Jacobi Sample PCA Plot */}
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Figure 5. Sample PCA (Exact Jacobi Eigendecomposition)
              </h2>
              <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
                Gene-centered log2(CPM + 1) · {pca.totalGenesUsed} genes · {pca.points.length} samples
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--chart-neutral)' }} />
                Control
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--status-valid)' }} />
                Treated
              </span>
            </div>
          </div>

          {pca.points.length < 2 ? (
            <div className="h-[240px] flex items-center justify-center text-[12.5px] text-[var(--ink-muted)] border border-dashed border-[var(--border-hairline)] rounded-[2px]">
              PCA requires at least 2 active samples and 2 genes.
            </div>
          ) : (
            <div className="relative">
              <svg viewBox={`0 0 ${pcaGeom.w} ${pcaGeom.h}`} className="w-full h-auto" role="img" aria-label="Sample PCA scatter plot">
                <line
                  x1={pcaGeom.padL}
                  x2={pcaGeom.padL + pcaGeom.plotW}
                  y1={pcaGeom.sy(0)}
                  y2={pcaGeom.sy(0)}
                  stroke="var(--border-strong)"
                  strokeDasharray="3 3"
                />
                <line
                  x1={pcaGeom.sx(0)}
                  x2={pcaGeom.sx(0)}
                  y1={pcaGeom.padT}
                  y2={pcaGeom.padT + pcaGeom.plotH}
                  stroke="var(--border-strong)"
                  strokeDasharray="3 3"
                />
                {pcaGeom.xTicks.map((t) => (
                  <g key={`xt-${t}`}>
                    <line
                      x1={pcaGeom.sx(t)}
                      x2={pcaGeom.sx(t)}
                      y1={pcaGeom.padT + pcaGeom.plotH}
                      y2={pcaGeom.padT + pcaGeom.plotH + 4}
                      stroke="var(--border-strong)"
                    />
                    <text
                      x={pcaGeom.sx(t)}
                      y={pcaGeom.padT + pcaGeom.plotH + 16}
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10.5}
                    >
                      {t === 0 ? '0' : Number.isInteger(t) ? t : t.toFixed(1)}
                    </text>
                  </g>
                ))}
                {pcaGeom.yTicks.map((t) => (
                  <g key={`yt-${t}`}>
                    <line
                      x1={pcaGeom.padL - 4}
                      x2={pcaGeom.padL}
                      y1={pcaGeom.sy(t)}
                      y2={pcaGeom.sy(t)}
                      stroke="var(--border-strong)"
                    />
                    <text
                      x={pcaGeom.padL - 8}
                      y={pcaGeom.sy(t) + 3.5}
                      textAnchor="end"
                      fill="var(--ink-muted)"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10.5}
                    >
                      {t === 0 ? '0' : Number.isInteger(t) ? t : t.toFixed(1)}
                    </text>
                  </g>
                ))}
                <rect
                  x={pcaGeom.padL}
                  y={pcaGeom.padT}
                  width={pcaGeom.plotW}
                  height={pcaGeom.plotH}
                  fill="none"
                  stroke="var(--border-hairline)"
                />

                {/* Leader lines strictly behind dots and label pills */}
                {pcaGeom.labels.map((lbl) => {
                  if (!lbl.needsLeader) return null;
                  const isHover = hoverPcaId === lbl.id;
                  return (
                    <line
                      key={`leader-${lbl.id}`}
                      x1={lbl.ax}
                      y1={lbl.ay}
                      x2={lbl.lx}
                      y2={lbl.ly}
                      stroke={isHover ? 'var(--accent-focus)' : 'var(--border-strong)'}
                      strokeWidth={isHover ? 1.4 : 0.9}
                      strokeOpacity={isHover ? 0.95 : 0.72}
                    />
                  );
                })}

                {/* Sample dots */}
                {pcaGeom.labels.map((lbl) => {
                  const isTrt = lbl.group === 'Treated';
                  const isHover = hoverPcaId === lbl.id;
                  return (
                    <circle
                      key={`dot-${lbl.id}`}
                      cx={lbl.ax}
                      cy={lbl.ay}
                      r={isHover ? 8 : 6.5}
                      fill={isTrt ? 'var(--status-valid)' : 'var(--chart-neutral)'}
                      fillOpacity={0.94}
                      stroke="var(--bg-elevated)"
                      strokeWidth={1.6}
                      className="cursor-default"
                      onMouseEnter={() => setHoverPcaId(lbl.id)}
                      onMouseLeave={() => setHoverPcaId(null)}
                    />
                  );
                })}

                {/* Non-overlapping label pills (hovered item rendered last for top priority) */}
                {[...pcaGeom.labels]
                  .sort((a, b) => (a.id === hoverPcaId ? 1 : b.id === hoverPcaId ? -1 : 0))
                  .map((lbl) => {
                    const isHover = hoverPcaId === lbl.id;
                    const isTrt = lbl.group === 'Treated';
                    return (
                      <g
                        key={`pill-${lbl.id}`}
                        transform={`translate(${lbl.lx}, ${lbl.ly})`}
                        className="cursor-default"
                        onMouseEnter={() => setHoverPcaId(lbl.id)}
                        onMouseLeave={() => setHoverPcaId(null)}
                      >
                        <rect
                          x={-lbl.width / 2}
                          y={-lbl.height / 2}
                          width={lbl.width}
                          height={lbl.height}
                          rx={3}
                          fill={isHover ? 'var(--bg-hover)' : 'var(--bg-elevated)'}
                          fillOpacity={0.96}
                          stroke={
                            isHover
                              ? isTrt
                                ? 'var(--status-valid)'
                                : 'var(--accent-focus)'
                              : 'var(--border-hairline)'
                          }
                          strokeWidth={isHover ? 1.2 : 0.8}
                        />
                        <text
                          x={0}
                          y={3.5}
                          textAnchor="middle"
                          fill="var(--ink-primary)"
                          fontFamily="JetBrains Mono, monospace"
                          fontSize={10.2}
                          fontWeight={isHover ? 600 : 500}
                        >
                          {lbl.id}
                        </text>
                      </g>
                    );
                  })}

                <text
                  x={pcaGeom.padL + pcaGeom.plotW / 2}
                  y={pcaGeom.h - 6}
                  textAnchor="middle"
                  fill="var(--ink-secondary)"
                  fontFamily="Inter, sans-serif"
                  fontSize={11.5}
                >
                  PC1 ({pca.pc1VariancePct.toFixed(1)}% variance)
                </text>
                <text
                  transform={`translate(15, ${pcaGeom.padT + pcaGeom.plotH / 2}) rotate(-90)`}
                  textAnchor="middle"
                  fill="var(--ink-secondary)"
                  fontFamily="Inter, sans-serif"
                  fontSize={11.5}
                >
                  PC2 ({pca.pc2VariancePct.toFixed(1)}% variance)
                </text>
              </svg>

              {hoverPcaId && (() => {
                const pt = pca.points.find((x) => x.id === hoverPcaId);
                if (!pt) return null;
                return (
                  <div className="pointer-events-none absolute top-2 right-2 px-2 py-1 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] font-mono text-[11px] tabular-nums text-[var(--ink-primary)]">
                    {pt.id} ({pt.group}) · PC1 {pt.pc1.toFixed(2)} · PC2 {pt.pc2.toFixed(2)}
                  </div>
                );
              })()}
            </div>
          )}
        </figure>
      </section>

      {/* Row 2: Row Z-Score Expression Heatmap & Sample Pearson Correlation Matrix */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Z-Score Heatmap */}
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Figure 6. Top DEGs Row Z-Score Heatmap
              </h2>
              <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
                Standardized log2(CPM + 1) across active replicates · clamped [−3, +3]
              </p>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--ink-muted)]">
              <span>Low</span>
              <span
                className="w-16 h-2.5 rounded-[1px] border border-[var(--border-hairline)]"
                style={{
                  background:
                    'linear-gradient(90deg, var(--status-stale) 0%, var(--bg-panel) 50%, var(--status-valid) 100%)',
                }}
              />
              <span>High</span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px] font-mono">
              <caption className="sr-only">
                Standardized log2(CPM + 1) row z-score heatmap across active replicates
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="text-left py-1 pr-2 font-medium text-[var(--ink-muted)]">Gene</th>
                  {heatmap.sampleIds.map((sid) => (
                    <th key={sid} scope="col" className="text-center py-1 px-0.5 font-normal text-[var(--ink-muted)] whitespace-nowrap">
                      {sid}
                    </th>
                  ))}
                  <th scope="col" className="text-right py-1 pl-2 font-normal text-[var(--ink-muted)]">log2FC</th>
                </tr>
              </thead>
              <tbody>
                {heatmap.rows.map((row) => (
                  <tr key={row.gene}>
                    <th scope="row" className="py-0.5 pr-2 text-left font-normal whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onInspectGene(row.gene)}
                        className={`font-editorial italic text-[13px] cursor-pointer hover:underline ${
                          selectedGene === row.gene ? 'font-semibold text-[var(--accent-focus)]' : 'text-[var(--ink-primary)]'
                        }`}
                      >
                        {row.gene}
                      </button>
                    </th>
                    {row.zScores.map((z, idx) => (
                      <td key={`${row.gene}-${heatmap.sampleIds[idx]}`} className="p-0.5">
                        <div
                          onMouseEnter={() =>
                            setHoverHeat({
                              gene: row.gene,
                              sample: heatmap.sampleIds[idx],
                              z,
                              cpm: row.cpms[idx],
                            })
                          }
                          onMouseLeave={() => setHoverHeat(null)}
                          className="h-5 min-w-[36px] rounded-[1px] border border-[var(--border-hairline)]/60 flex items-center justify-center text-[10px] tabular-nums text-[var(--ink-primary)] cursor-pointer"
                          style={{ background: zScoreColor(z) }}
                          title={`${row.gene} @ ${heatmap.sampleIds[idx]}: z=${z.toFixed(2)}, ${row.cpms[idx]} CPM`}
                          onClick={() => onInspectGene(row.gene)}
                        >
                          {z >= 0 ? `+${z.toFixed(1)}` : z.toFixed(1)}
                        </div>
                      </td>
                    ))}
                    <td
                      className="text-right pl-2 tabular-nums whitespace-nowrap"
                      style={{
                        color: row.log2FoldChange >= 0 ? 'var(--status-valid)' : 'var(--status-stale)',
                      }}
                    >
                      {row.log2FoldChange >= 0 ? '+' : ''}
                      {row.log2FoldChange.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="min-h-[18px] font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
            {hoverHeat
              ? `${hoverHeat.gene} · ${hoverHeat.sample} · z = ${hoverHeat.z >= 0 ? '+' : ''}${hoverHeat.z.toFixed(2)} · ${hoverHeat.cpm.toFixed(1)} CPM`
              : 'Hover or click any cell to inspect replicate z-score and normalized CPM.'}
          </div>
        </figure>

        {/* Sample Pearson Correlation Matrix */}
        <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              Figure 7. Sample Pearson Correlation Matrix
            </h2>
            <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">
              Pairwise Pearson r on log2(CPM + 1) across all {degRows.length} genes
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[11.5px] font-mono tabular-nums">
              <caption className="sr-only">
                Pairwise sample Pearson correlation matrix on log2(CPM + 1)
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="py-1 pr-2 text-left text-[var(--ink-muted)] font-normal">Sample</th>
                  {corr.sampleIds.map((sid) => (
                    <th key={sid} scope="col" className="py-1 px-0.5 text-center text-[var(--ink-muted)] font-normal whitespace-nowrap">
                      {sid}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {corr.sampleIds.map((rowId, i) => (
                  <tr key={rowId}>
                    <th scope="row" className="py-1 pr-2 text-left text-[var(--ink-primary)] font-medium whitespace-nowrap">
                      {rowId}
                    </th>
                    {corr.matrix[i].map((rVal, j) => (
                      <td key={`${rowId}-${corr.sampleIds[j]}`} className="p-0.5">
                        <div
                          className="h-9 min-w-[44px] rounded-[1px] border border-[var(--border-hairline)] flex items-center justify-center text-[11px] text-[var(--ink-primary)]"
                          style={{
                            background: i === j ? 'var(--bg-hover)' : corrColor(rVal),
                            fontWeight: i === j ? 600 : 400,
                          }}
                          title={`${rowId} vs ${corr.sampleIds[j]}: r = ${rVal.toFixed(4)}`}
                        >
                          {rVal.toFixed(2)}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-[11.5px] text-[var(--ink-muted)]">
            High within-group correlation indicates consistent biological replicates; lower cross-group correlation reflects differential expression signal.
          </p>
        </figure>
      </section>
    </div>
  );
}
