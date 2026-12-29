import { useMemo, useState } from 'react';
import { ArrowRight, Crosshair, Layers, SlidersHorizontal } from 'lucide-react';
import { selectProjectStats } from '../lib/selectors';
import type { DifferentialExpressionRow, ResearchProject, StatisticalMethod } from '../lib/types';

interface VisualsViewProps {
  project: ResearchProject;
  onInspectNode: (nodeId: string) => void;
  onMultiverseUpdate: (payload: {
    statMethod: StatisticalMethod;
    excludedReplicates: string[];
  }) => Promise<void>;
  busy: boolean;
}

const REPLICATE_IDS = ['ctrl_1', 'ctrl_2', 'ctrl_3', 'trt_1', 'trt_2', 'trt_3'];

export function VisualsView({
  project,
  onInspectNode,
  onMultiverseUpdate,
  busy,
}: VisualsViewProps) {
  const [selectedGene, setSelectedGene] = useState<DifferentialExpressionRow | null>(
    project.degResults[0] ?? null
  );
  const [lfcLine, setLfcLine] = useState(1.0);
  const [hoverInfo, setHoverInfo] = useState<{
    gene: string;
    x: number;
    y: number;
    lfc: number;
    padj: number;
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

  const activeSelected =
    selectedGene ? deg.find((r) => r.gene === selectedGene.gene) ?? deg[0] ?? null : deg[0] ?? null;

  const volcano = useMemo(() => {
    const w = 680;
    const h = 360;
    const padL = 56;
    const padR = 26;
    const padT = 24;
    const padB = 46;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxAbsX = Math.max(
      2.5,
      Math.ceil(Math.max(...deg.map((d) => Math.abs(d.log2FoldChange)), 2) * 1.15)
    );
    const negLogP = (p: number) => Math.min(30, -Math.log10(Math.max(1e-30, p)));
    const rawMaxY = Math.max(
      ...deg.map((d) => negLogP(activeMethod === 'wilcoxon_ranksum' ? (d.wilcoxonPValue ?? d.padj) : d.padj)),
      3
    );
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
      const groupPrefix = repId.startsWith('ctrl_') ? 'ctrl_' : 'trt_';
      const remainingInGroup = REPLICATE_IDS.filter(
        (id) => id.startsWith(groupPrefix) && !next.has(id) && id !== repId
      );
      if (remainingInGroup.length < 2) return;
      next.add(repId);
    }
    await onMultiverseUpdate({
      statMethod: activeMethod,
      excludedReplicates: Array.from(next),
    });
  };

  return (
    <div className="space-y-10">
      {/* Masthead */}
      <header className="pb-6 border-b border-[#141413] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-[clamp(1.75rem,3vw,2.4rem)] font-medium tracking-[-0.02em] leading-[1.1] text-[#141413]">
              Figures &amp; Multiverse Sensitivity
            </h1>
            <p className="text-sm text-[#43413D] leading-relaxed">
              Compare parametric Welch t-test on <code className="font-mono text-xs text-[#141413]">log2(CPM+1)</code> against exact nonparametric Wilcoxon rank-sum and test replicate exclusion live.
            </p>
          </div>
          <label className="flex items-center gap-3 text-xs text-[#6E6A62] shrink-0">
            <span>|log2FC| guide</span>
            <input
              type="range"
              min="0.5"
              max="2.5"
              step="0.1"
              value={lfcLine}
              onChange={(e) => setLfcLine(Number(e.target.value))}
              className="w-28 accent-[#1B3F6E]"
            />
            <span className="font-mono tabular-nums font-semibold text-[#141413] w-9 text-right">
              ±{lfcLine.toFixed(1)}
            </span>
          </label>
        </div>

        {/* Multiverse Controls Bar */}
        <div className="pt-4 border-t border-[#DCD7CC] flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#141413]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#6E6A62]" />
              Statistical lens
            </span>
            <div className="inline-flex p-0.5 bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px]">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onMultiverseUpdate({
                    statMethod: 'welch_log2cpm',
                    excludedReplicates: Array.from(excluded),
                  })
                }
                className={`px-3 py-1.5 font-medium rounded-[1px] cursor-pointer transition-colors ${
                  activeMethod === 'welch_log2cpm'
                    ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]'
                    : 'text-[#6E6A62] hover:text-[#141413] border border-transparent'
                }`}
              >
                Welch log2-CPM (BH FDR)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onMultiverseUpdate({
                    statMethod: 'wilcoxon_ranksum',
                    excludedReplicates: Array.from(excluded),
                  })
                }
                className={`px-3 py-1.5 font-medium rounded-[1px] cursor-pointer transition-colors ${
                  activeMethod === 'wilcoxon_ranksum'
                    ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]'
                    : 'text-[#6E6A62] hover:text-[#141413] border border-transparent'
                }`}
              >
                Wilcoxon Rank-Sum (Exact)
              </button>
            </div>
            <span className="font-mono text-[#6E6A62]">
              {stats.robustCount} Robust · {stats.sensitiveCount} Method-Sensitive
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[#43413D] mr-1">Replicates</span>
            {REPLICATE_IDS.map((rep) => {
              const isExcluded = excluded.has(rep);
              return (
                <button
                  key={rep}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleReplicate(rep)}
                  title={isExcluded ? `Restore ${rep}` : `Exclude ${rep} as outlier`}
                  className={`px-2 py-1 font-mono text-[11px] rounded-[2px] border cursor-pointer transition-colors ${
                    isExcluded
                      ? 'bg-[#FAEDED] border-[#D9A6A6] text-[#9B2C2C] line-through'
                      : 'bg-[#FFFEFC] border-[#C8C1B2] text-[#141413] hover:border-[#141413]'
                  }`}
                >
                  {rep}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-[11px] font-mono text-[#6E6A62]">
          Note: Full negative-binomial GLM differential expression (<code className="text-[#141413]">DESeq2</code> / <code className="text-[#141413]">edgeR</code>) requires server/container execution via <code className="text-[#141413]">services/bio-engine/</code> (FastAPI + PyDESeq2).
        </p>
      </header>

      {deg.length === 0 ? (
        <div className="border-t border-b border-[#DCD7CC] py-16 text-center space-y-2">
          <Layers className="w-7 h-7 text-[#C8C1B2] mx-auto" />
          <p className="font-display text-lg text-[#141413]">No differential expression results yet</p>
          <p className="text-xs text-[#6E6A62]">
            Execute the RNA-seq pipeline on a count matrix to render publication figures.
          </p>
        </div>
      ) : (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Figure 1: Archival Engraving Volcano Plot */}
          <figure className="lg:col-span-8 bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] p-6 flex flex-col justify-between gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <h2 className="font-display text-[19px] font-medium text-[#141413]">
                  Figure 1. Differential Expression Volcano Plot
                </h2>
                <p className="text-xs text-[#6E6A62] mt-0.5 font-mono">
                  {activeMethod === 'wilcoxon_ranksum' ? 'Exact Wilcoxon Rank-Sum' : 'Welch log2-CPM (BH FDR)'} · {stats.testedGenes} genes · {deg[0]?.sourceDatasetId} → {deg[0]?.resultNodeId}
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-[#43413D]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#1B3F6E]" /> Up
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#115E49]" /> Down
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#9F998E]" /> NS
                </span>
              </div>
            </div>

            <div className="relative overflow-x-auto flex-1">
              <svg
                viewBox={`0 0 ${volcano.w} ${volcano.h}`}
                role="img"
                aria-label="Interactive volcano plot of differential gene expression"
                className="w-full h-auto max-h-[370px] cursor-crosshair select-none"
              >
                <rect
                  x={volcano.padL}
                  y={volcano.padT}
                  width={volcano.plotW}
                  height={volcano.plotH}
                  fill="#FCFBF8"
                  stroke="#DCD7CC"
                  strokeWidth={1}
                />

                {volcano.yTicks.map((t) => (
                  <g key={t}>
                    <line
                      x1={volcano.padL}
                      x2={volcano.padL + volcano.plotW}
                      y1={volcano.sy(t)}
                      y2={volcano.sy(t)}
                      stroke="#E6E2D8"
                      strokeDasharray="2 3"
                    />
                    <text
                      x={volcano.padL - 8}
                      y={volcano.sy(t) + 4}
                      textAnchor="end"
                      fill="#6E6A62"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize={10}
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
                        stroke={t === 0 ? '#C8C1B2' : '#E6E2D8'}
                        strokeDasharray={t === 0 ? undefined : '2 3'}
                      />
                      <text
                        x={volcano.sx(t)}
                        y={volcano.padT + volcano.plotH + 16}
                        textAnchor="middle"
                        fill="#6E6A62"
                        fontFamily="IBM Plex Mono, monospace"
                        fontSize={10}
                      >
                        {t}
                      </text>
                    </g>
                  ))}

                <line
                  x1={volcano.sx(-lfcLine)}
                  x2={volcano.sx(-lfcLine)}
                  y1={volcano.padT}
                  y2={volcano.padT + volcano.plotH}
                  stroke="#115E49"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.7}
                />
                <line
                  x1={volcano.sx(lfcLine)}
                  x2={volcano.sx(lfcLine)}
                  y1={volcano.padT}
                  y2={volcano.padT + volcano.plotH}
                  stroke="#1B3F6E"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.7}
                />
                <line
                  x1={volcano.padL}
                  x2={volcano.padL + volcano.plotW}
                  y1={fdrThresholdY}
                  y2={fdrThresholdY}
                  stroke="#6E6A62"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.75}
                />
                <text
                  x={volcano.padL + volcano.plotW - 6}
                  y={activeMethod === 'wilcoxon_ranksum' ? fdrThresholdY + 14 : fdrThresholdY - 5}
                  textAnchor="end"
                  fill="#6E6A62"
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize={9}
                >
                  {activeMethod === 'wilcoxon_ranksum' ? 'p = 0.10 (n=3v3 exact floor)' : 'padj = 0.05'}
                </text>

                <text
                  x={volcano.padL + volcano.plotW / 2}
                  y={volcano.h - 10}
                  textAnchor="middle"
                  fill="#43413D"
                  fontFamily="DM Sans, sans-serif"
                  fontSize={11}
                  fontWeight={500}
                >
                  log2 Fold Change (Treated / Control)
                </text>
                <text
                  x={16}
                  y={volcano.padT + volcano.plotH / 2}
                  textAnchor="middle"
                  transform={`rotate(-90 16 ${volcano.padT + volcano.plotH / 2})`}
                  fill="#43413D"
                  fontFamily="DM Sans, sans-serif"
                  fontSize={11}
                  fontWeight={500}
                >
                  {activeMethod === 'wilcoxon_ranksum' ? '-log10 (exact Wilcoxon p)' : '-log10 (BH adjusted p)'}
                </text>

                {(() => {
                  const sorted = [...deg].sort((a, b) => a.log2FoldChange - b.log2FoldChange);
                  const points = sorted.map((row) => {
                    const pVal = getPVal(row);
                    return {
                      row,
                      pVal,
                      cx: volcano.sx(row.log2FoldChange),
                      cy: volcano.sy(volcano.negLogP(pVal)),
                      reg: getReg(row),
                      isSelected: activeSelected?.gene === row.gene,
                    };
                  });

                  const placedLabels: Array<{ x: number; y: number }> = [];
                  const labelsToRender: Array<{ gene: string; x: number; y: number; isSelected: boolean }> = [];

                  for (const pt of [...points].sort((a, b) => (b.isSelected ? 1 : 0) - (a.isSelected ? 1 : 0) || Math.abs(b.row.log2FoldChange) - Math.abs(a.row.log2FoldChange))) {
                    const shouldTryLabel = Math.abs(pt.row.log2FoldChange) >= Math.max(lfcLine, 1.4) || pt.isSelected;
                    if (!shouldTryLabel) continue;

                    // Try candidate offsets (above, further above, below, slightly shifted)
                    const candidates = [
                      { x: pt.cx, y: pt.cy - 10 },
                      { x: pt.cx, y: pt.cy + 16 },
                      { x: pt.cx - 22, y: pt.cy - 14 },
                      { x: pt.cx + 22, y: pt.cy - 14 },
                      { x: pt.cx, y: pt.cy - 22 },
                    ];
                    const chosen = candidates.find(
                      (cand) =>
                        cand.y >= volcano.padT + 10 &&
                        cand.y <= volcano.padT + volcano.plotH - 6 &&
                        cand.x >= volcano.padL + 22 &&
                        cand.x <= volcano.padL + volcano.plotW - 22 &&
                        !placedLabels.some((p) => Math.abs(p.x - cand.x) < 42 && Math.abs(p.y - cand.y) < 12) &&
                        !points.some((other) => other.row.gene !== pt.row.gene && Math.abs(other.cx - cand.x) < 18 && Math.abs(other.cy - cand.y) < 8)
                    );
                    if (chosen || pt.isSelected) {
                      const finalPos = chosen ?? {
                        x: Math.max(volcano.padL + 22, Math.min(volcano.padL + volcano.plotW - 22, pt.cx)),
                        y: Math.max(volcano.padT + 10, pt.cy - 12),
                      };
                      placedLabels.push(finalPos);
                      labelsToRender.push({
                        gene: pt.row.gene,
                        x: finalPos.x,
                        y: finalPos.y,
                        isSelected: pt.isSelected,
                      });
                    }
                  }

                  return (
                    <>
                      {points.map(({ row, pVal, cx, cy, reg, isSelected }) => {
                        const fill =
                          reg === 'Up' && row.log2FoldChange >= lfcLine
                            ? '#1B3F6E'
                            : reg === 'Down' && row.log2FoldChange <= -lfcLine
                              ? '#115E49'
                              : '#9F998E';
                        return (
                          <circle
                            key={row.gene}
                            cx={cx}
                            cy={cy}
                            r={isSelected ? 7.5 : reg === 'NS' ? 3.5 : 5.2}
                            fill={fill}
                            fillOpacity={reg === 'NS' && !isSelected ? 0.52 : 0.92}
                            stroke={isSelected ? '#141413' : '#FFFEFC'}
                            strokeWidth={isSelected ? 2 : 0.8}
                            className="cursor-pointer"
                            onClick={() => setSelectedGene(row)}
                            onMouseEnter={() =>
                              setHoverInfo({
                                gene: row.gene,
                                x: cx,
                                y: cy,
                                lfc: row.log2FoldChange,
                                padj: pVal,
                              })
                            }
                            onMouseLeave={() => setHoverInfo(null)}
                            role="button"
                            tabIndex={0}
                            aria-label={`Inspect gene ${row.gene}, log2FC ${row.log2FoldChange}`}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedGene(row);
                              }
                            }}
                          />
                        );
                      })}
                      {labelsToRender.map((lbl) => (
                        <text
                          key={`lbl-${lbl.gene}`}
                          x={lbl.x}
                          y={lbl.y}
                          textAnchor="middle"
                          fill="#141413"
                          stroke="#FCFBF8"
                          strokeWidth={3}
                          paintOrder="stroke"
                          fontFamily="IBM Plex Mono, monospace"
                          fontSize={9}
                          fontWeight={lbl.isSelected ? 700 : 600}
                          className="pointer-events-none select-none"
                        >
                          {lbl.gene}
                        </text>
                      ))}
                    </>
                  );
                })()}
              </svg>

              {hoverInfo && (
                <div className="pointer-events-none absolute top-2 right-3 bg-[#141413] text-[#FFFEFC] px-2.5 py-1.5 rounded-[2px] text-[11px] font-mono tabular-nums">
                  {hoverInfo.gene} · log2FC {hoverInfo.lfc.toFixed(2)} · p {hoverInfo.padj.toExponential(1)}
                </div>
              )}
            </div>

            <figcaption className="text-[11.5px] font-display italic text-[#6E6A62]">
              Select any locus marker to examine multiverse concordance and trace its provenance chain.
            </figcaption>
          </figure>

          {/* Right: Museum Specimen Accession Label */}
          <aside className="lg:col-span-4 border-t border-b lg:border lg:border-[#DCD7CC] bg-[#FFFEFC] rounded-[2px] p-6 flex flex-col justify-between gap-6">
            {activeSelected ? (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#141413]">
                  <div>
                    <div className="text-xs text-[#6E6A62] font-mono">
                      {activeSelected.chromosome} · {activeSelected.pathway}
                    </div>
                    <h3 className="font-display text-[28px] leading-tight font-medium text-[#141413] mt-1">
                      {activeSelected.gene}
                    </h3>
                  </div>
                  <div className="text-right font-mono text-xs pt-1">
                    <div className="font-semibold text-[#141413]">{getReg(activeSelected)}</div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        activeSelected.robustness === 'Robust' ? 'text-[#115E49]' : 'text-[#8F5808]'
                      }`}
                    >
                      {activeSelected.robustness ?? 'Robust'}
                    </div>
                  </div>
                </div>

                <dl className="divide-y divide-[#DCD7CC] text-xs">
                  <div className="py-2.5 flex items-baseline justify-between">
                    <dt className="text-[#6E6A62]">log2 fold change</dt>
                    <dd className="font-mono text-base font-semibold tabular-nums text-[#141413]">
                      {activeSelected.log2FoldChange > 0 ? '+' : ''}
                      {activeSelected.log2FoldChange.toFixed(3)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-baseline justify-between">
                    <dt className="text-[#6E6A62]">
                      {activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon p' : 'Welch padj'}
                    </dt>
                    <dd className="font-mono text-base font-semibold tabular-nums text-[#141413]">
                      {getPVal(activeSelected).toExponential(2)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-baseline justify-between">
                    <dt className="text-[#6E6A62]">Control mean CPM</dt>
                    <dd className="font-mono tabular-nums text-[#141413]">
                      {activeSelected.controlMeanCpm.toFixed(1)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-baseline justify-between">
                    <dt className="text-[#6E6A62]">Treated mean CPM</dt>
                    <dd className="font-mono tabular-nums text-[#141413]">
                      {activeSelected.treatedMeanCpm.toFixed(1)}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-1 text-[11.5px] font-mono text-[#6E6A62] pt-3 border-t border-[#DCD7CC]">
                  <div>Welch padj: {activeSelected.padj.toExponential(2)} ({activeSelected.regulation})</div>
                  <div>
                    Wilcoxon U={activeSelected.wilcoxonU ?? '—'}, p=
                    {(activeSelected.wilcoxonPValue ?? 1).toExponential(2)} (
                    {activeSelected.wilcoxonRegulation ?? 'NS'})
                  </div>
                </div>

                <dl className="space-y-2 pt-3 border-t border-[#DCD7CC] text-xs">
                  <div className="flex items-center justify-between">
                    <dt className="text-[#6E6A62]">Source dataset</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={() => onInspectNode(activeSelected.sourceDatasetId)}
                        className="font-mono text-[#1B3F6E] hover:underline cursor-pointer"
                      >
                        {activeSelected.sourceDatasetId}
                      </button>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[#6E6A62]">Generating task</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={() => onInspectNode(activeSelected.taskNodeId)}
                        className="font-mono text-[#1B3F6E] hover:underline cursor-pointer"
                      >
                        {activeSelected.taskNodeId}
                      </button>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[#6E6A62]">Result artifact</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={() => onInspectNode(activeSelected.resultNodeId)}
                        className="font-mono text-[#1B3F6E] hover:underline cursor-pointer"
                      >
                        {activeSelected.resultNodeId}
                      </button>
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-[#6E6A62]">
                <Crosshair className="w-6 h-6 text-[#C8C1B2] mb-2" />
                Select a point on the plot to reveal its exact provenance lineage.
              </div>
            )}

            {activeSelected && (
              <button
                type="button"
                onClick={() => onInspectNode(activeSelected.resultNodeId)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] rounded-[2px] transition-colors cursor-pointer"
              >
                Open Full Provenance Chain
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </aside>
        </section>
      )}

      {/* Secondary Archival Figures */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <figure className="bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] p-6 space-y-3">
          <div>
            <h2 className="font-display text-[19px] font-medium text-[#141413]">
              Figure 2. Per-Base FASTQ Quality Profile
            </h2>
            <p className="text-xs text-[#6E6A62] mt-0.5">
              Mean Phred quality across read positions (Q30 reference threshold).
            </p>
          </div>
          {qc && qc.perBaseQuality.length > 0 ? (
            <svg viewBox="0 0 480 220" className="w-full h-auto" role="img" aria-label="Per-base sequencing quality curve">
              <rect x="44" y="16" width="420" height="168" fill="#FCFBF8" stroke="#DCD7CC" />
              {[20, 25, 30, 35, 40].map((q) => {
                const y = 16 + 168 - ((q - 15) / 28) * 168;
                return (
                  <g key={q}>
                    <line
                      x1="44"
                      x2="464"
                      y1={y}
                      y2={y}
                      stroke={q === 30 ? '#115E49' : '#E6E2D8'}
                      strokeDasharray={q === 30 ? '4 3' : '2 3'}
                    />
                    <text x="38" y={y + 3} textAnchor="end" fill="#6E6A62" fontFamily="IBM Plex Mono, monospace" fontSize={9}>
                      Q{q}
                    </text>
                  </g>
                );
              })}
              <polyline
                fill="none"
                stroke="#1B3F6E"
                strokeWidth="2"
                points={qc.perBaseQuality
                  .map((p, i) => {
                    const x = 44 + (i / Math.max(1, qc.perBaseQuality.length - 1)) * 420;
                    const y = 16 + 168 - ((Math.max(15, p.meanQuality) - 15) / 28) * 168;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              <polyline
                fill="none"
                stroke="#6E6A62"
                strokeWidth="1.2"
                strokeDasharray="3 3"
                points={qc.perBaseQuality
                  .map((p, i) => {
                    const x = 44 + (i / Math.max(1, qc.perBaseQuality.length - 1)) * 420;
                    const y = 16 + 168 - ((Math.max(15, p.q10) - 15) / 28) * 168;
                    return `${x},${y}`;
                  })
                  .join(' ')}
              />
              <text x="254" y="206" textAnchor="middle" fill="#43413D" fontFamily="DM Sans, sans-serif" fontSize={10}>
                Base Position (1–{qc.perBaseQuality.length} bp) · Solid: Mean · Dashed: 10th Percentile
              </text>
            </svg>
          ) : (
            <div className="h-[180px] flex items-center justify-center text-xs text-[#6E6A62]">
              Run pipeline QC stage to generate per-base quality scores.
            </div>
          )}
        </figure>

        <figure className="bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] p-6 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-[19px] font-medium text-[#141413]">
                Figure 3. Top Regulated Genes (Mean CPM)
              </h2>
              <p className="text-xs text-[#6E6A62] mt-0.5">Select any row to inspect gene provenance.</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#43413D]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#C8C1B2]" /> Control
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#1B3F6E]" /> Up
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 bg-[#115E49]" /> Down
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {topBarGenes.map((g) => (
              <button
                key={g.gene}
                type="button"
                onClick={() => setSelectedGene(g)}
                className={`w-full text-left p-2 rounded-[2px] transition-colors cursor-pointer border ${
                  activeSelected?.gene === g.gene ? 'bg-[#F7F5F0] border-[#C8C1B2]' : 'border-transparent hover:bg-[#F7F5F0]/60'
                }`}
              >
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-mono font-semibold text-[#141413]">
                    {g.gene}{' '}
                    <span
                      className={`text-[10.5px] font-normal ${
                        g.robustness === 'Robust' ? 'text-[#115E49]' : 'text-[#8F5808]'
                      }`}
                    >
                      ({g.robustness ?? 'Robust'})
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-[#6E6A62]">
                    {g.controlMeanCpm.toFixed(0)} → {g.treatedMeanCpm.toFixed(0)} CPM ({g.log2FoldChange > 0 ? '+' : ''}
                    {g.log2FoldChange.toFixed(2)})
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-1.5 bg-[#F0EDE6] overflow-hidden">
                    <div
                      className="h-full bg-[#C8C1B2]"
                      style={{ width: `${Math.min(100, (g.controlMeanCpm / maxCpm) * 100)}%` }}
                    />
                  </div>
                  <div className="h-1.5 bg-[#F0EDE6] overflow-hidden">
                    <div
                      className={`h-full ${
                        g.log2FoldChange >= 0 ? 'bg-[#1B3F6E]' : 'bg-[#115E49]'
                      }`}
                      style={{ width: `${Math.min(100, (g.treatedMeanCpm / maxCpm) * 100)}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </figure>
      </section>
    </div>
  );
}
