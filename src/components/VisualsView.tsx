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
      if (remainingInGroup.length < 2) return; // Require >= 2 replicates per group
      next.add(repId);
    }
    await onMultiverseUpdate({
      statMethod: activeMethod,
      excludedReplicates: Array.from(next),
    });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Provenance-Linked Visualizations &amp; Multiverse Sensitivity
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Compare parametric Welch t-test on <code className="font-mono text-xs">log2(CPM+1)</code> vs. exact nonparametric Wilcoxon rank-sum and test replicate exclusion live.
            </p>
          </div>
          <label className="flex items-center gap-3 text-xs text-slate-600">
            <span>|log2FC| guide:</span>
            <input
              type="range"
              min="0.5"
              max="2.5"
              step="0.1"
              value={lfcLine}
              onChange={(e) => setLfcLine(Number(e.target.value))}
              className="w-28 accent-[#1D4ED8]"
            />
            <span className="font-mono tabular-nums font-semibold text-slate-900 w-8">
              ±{lfcLine.toFixed(1)}
            </span>
          </label>
        </div>

        {/* Multiverse Controls */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 mr-1">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              Statistical Lens:
            </span>
            <div className="inline-flex p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onMultiverseUpdate({
                    statMethod: 'welch_log2cpm',
                    excludedReplicates: Array.from(excluded),
                  })
                }
                className={`px-3 py-1.5 font-medium rounded cursor-pointer ${
                  activeMethod === 'welch_log2cpm'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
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
                className={`px-3 py-1.5 font-medium rounded cursor-pointer ${
                  activeMethod === 'wilcoxon_ranksum'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Wilcoxon Rank-Sum (Exact)
              </button>
            </div>
            <span className="font-mono text-slate-500 ml-1">
              {stats.robustCount} Robust · {stats.sensitiveCount} Method-Sensitive
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">Replicates:</span>
            {REPLICATE_IDS.map((rep) => {
              const isExcluded = excluded.has(rep);
              return (
                <button
                  key={rep}
                  type="button"
                  disabled={busy}
                  onClick={() => toggleReplicate(rep)}
                  title={isExcluded ? `Restore ${rep}` : `Exclude ${rep} as outlier`}
                  className={`px-2 py-1 font-mono text-[11px] rounded border cursor-pointer transition-colors ${
                    isExcluded
                      ? 'bg-rose-50 border-rose-200 text-rose-700 line-through'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {rep}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-[11px] font-mono text-slate-500">
          Note: Full negative-binomial GLM differential expression (<code className="text-slate-700">DESeq2</code> / <code className="text-slate-700">edgeR</code>) requires server/container execution via <code className="text-slate-700">services/bio-engine/</code> (FastAPI + PyDESeq2).
        </p>
      </div>

      {deg.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Layers className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-700">No differential expression results yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Execute the RNA-seq pipeline on a count matrix to render interactive plots.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Interactive Volcano Plot */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 flex flex-col">
            <div className="flex items-center justify-between gap-4 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Figure 1 · Differential Expression Volcano Plot ({activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon Rank-Sum' : 'Welch log2-CPM'})
                </h2>
                <p className="text-xs text-slate-500">
                  {stats.testedGenes} genes · Source: <span className="font-mono">{deg[0]?.sourceDatasetId}</span> →{' '}
                  <span className="font-mono">{deg[0]?.resultNodeId}</span>
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#1D4ED8]" /> Up
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" /> Down
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> NS
                </span>
              </div>
            </div>

            <div className="relative overflow-x-auto flex-1">
              <svg
                viewBox={`0 0 ${volcano.w} ${volcano.h}`}
                role="img"
                aria-label="Interactive volcano plot of differential gene expression"
                className="w-full h-auto max-h-[360px] cursor-crosshair select-none"
              >
                <rect
                  x={volcano.padL}
                  y={volcano.padT}
                  width={volcano.plotW}
                  height={volcano.plotH}
                  fill="#FAFCFF"
                  stroke="#E2E8F0"
                  strokeWidth={1}
                />

                {volcano.yTicks.map((t) => (
                  <g key={t}>
                    <line
                      x1={volcano.padL}
                      x2={volcano.padL + volcano.plotW}
                      y1={volcano.sy(t)}
                      y2={volcano.sy(t)}
                      stroke="#E2E8F0"
                      strokeDasharray="2 3"
                    />
                    <text
                      x={volcano.padL - 8}
                      y={volcano.sy(t) + 4}
                      textAnchor="end"
                      className="fill-slate-500 font-mono text-[10px]"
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
                        stroke={t === 0 ? '#CBD5E1' : '#E2E8F0'}
                        strokeDasharray={t === 0 ? undefined : '2 3'}
                      />
                      <text
                        x={volcano.sx(t)}
                        y={volcano.padT + volcano.plotH + 16}
                        textAnchor="middle"
                        className="fill-slate-500 font-mono text-[10px]"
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
                  stroke="#0F766E"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.7}
                />
                <line
                  x1={volcano.sx(lfcLine)}
                  x2={volcano.sx(lfcLine)}
                  y1={volcano.padT}
                  y2={volcano.padT + volcano.plotH}
                  stroke="#1D4ED8"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.7}
                />
                <line
                  x1={volcano.padL}
                  x2={volcano.padL + volcano.plotW}
                  y1={fdrThresholdY}
                  y2={fdrThresholdY}
                  stroke="#64748B"
                  strokeDasharray="4 3"
                  strokeWidth={1}
                  opacity={0.7}
                />
                <text
                  x={volcano.padL + volcano.plotW - 6}
                  y={activeMethod === 'wilcoxon_ranksum' ? fdrThresholdY + 14 : fdrThresholdY - 5}
                  textAnchor="end"
                  className="fill-slate-500 font-mono text-[9px]"
                >
                  {activeMethod === 'wilcoxon_ranksum' ? 'p = 0.10 (n=3v3 exact floor)' : 'padj = 0.05'}
                </text>

                <text
                  x={volcano.padL + volcano.plotW / 2}
                  y={volcano.h - 10}
                  textAnchor="middle"
                  className="fill-slate-700 text-[11px] font-medium"
                >
                  log2 Fold Change (Treated / Control)
                </text>
                <text
                  x={16}
                  y={volcano.padT + volcano.plotH / 2}
                  textAnchor="middle"
                  transform={`rotate(-90 16 ${volcano.padT + volcano.plotH / 2})`}
                  className="fill-slate-700 text-[11px] font-medium"
                >
                  {activeMethod === 'wilcoxon_ranksum' ? '-log10 (exact Wilcoxon p)' : '-log10 (BH adjusted p)'}
                </text>

                {(() => {
                  const sorted = [...deg].sort((a, b) => a.log2FoldChange - b.log2FoldChange);
                  const placed: Array<{ x: number; y: number }> = [];

                  return sorted.map((row) => {
                    const pVal = getPVal(row);
                    const cx = volcano.sx(row.log2FoldChange);
                    const cy = volcano.sy(volcano.negLogP(pVal));
                    const isSelected = activeSelected?.gene === row.gene;
                    const reg = getReg(row);
                    const fill =
                      reg === 'Up' && row.log2FoldChange >= lfcLine
                        ? '#1D4ED8'
                        : reg === 'Down' && row.log2FoldChange <= -lfcLine
                          ? '#0F766E'
                          : '#94A3B8';
                    const showLabel = Math.abs(row.log2FoldChange) >= Math.max(lfcLine, 1.4) || isSelected;
                    let labelY = cy - 9;
                    if (showLabel) {
                      const collides = placed.some(
                        (p) => Math.abs(p.x - cx) < 38 && Math.abs(p.y - labelY) < 11
                      );
                      if (collides && !isSelected) {
                        labelY = -999;
                      } else {
                        labelY = Math.max(volcano.padT + 10, Math.min(volcano.padT + volcano.plotH - 6, labelY));
                        placed.push({ x: cx, y: labelY });
                      }
                    }

                    return (
                      <g
                        key={row.gene}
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
                      >
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isSelected ? 7.5 : reg === 'NS' ? 3.5 : 5.2}
                          fill={fill}
                          fillOpacity={reg === 'NS' && !isSelected ? 0.55 : 0.92}
                          stroke={isSelected ? '#0F172A' : '#FFFFFF'}
                          strokeWidth={isSelected ? 2 : 0.8}
                        />
                        {showLabel && labelY > -100 && (
                          <text
                            x={cx}
                            y={labelY}
                            textAnchor="middle"
                            className="fill-slate-800 font-mono text-[9px] font-semibold"
                          >
                            {row.gene}
                          </text>
                        )}
                      </g>
                    );
                  });
                })()}
              </svg>

              {hoverInfo && (
                <div className="pointer-events-none absolute top-2 right-3 bg-[#0F172A] text-white px-2.5 py-1.5 rounded text-[11px] font-mono tabular-nums shadow-sm">
                  {hoverInfo.gene} · log2FC {hoverInfo.lfc.toFixed(2)} · p {hoverInfo.padj.toExponential(1)}
                </div>
              )}
            </div>
          </div>

          {/* Click-to-Trace Point Provenance Inspector */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-5">
            {activeSelected ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <div className="text-xs text-slate-500 font-mono">
                      {activeSelected.chromosome} · {activeSelected.pathway}
                    </div>
                    <h3 className="text-xl font-semibold font-mono text-slate-900 mt-0.5">
                      {activeSelected.gene}
                    </h3>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-mono font-semibold text-slate-700">
                      {getReg(activeSelected)}
                    </div>
                    <div
                      className={`text-[10px] font-mono font-semibold ${
                        activeSelected.robustness === 'Robust' ? 'text-[#0F766E]' : 'text-amber-700'
                      }`}
                    >
                      {activeSelected.robustness ?? 'Robust'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">log2 Fold Change</div>
                    <div className="font-mono text-base font-semibold tabular-nums text-slate-900 mt-0.5">
                      {activeSelected.log2FoldChange > 0 ? '+' : ''}
                      {activeSelected.log2FoldChange.toFixed(3)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">
                      {activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon p' : 'Welch padj'}
                    </div>
                    <div className="font-mono text-base font-semibold tabular-nums text-slate-900 mt-0.5">
                      {getPVal(activeSelected).toExponential(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">Control Mean CPM</div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 mt-0.5">
                      {activeSelected.controlMeanCpm.toFixed(1)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">Treated Mean CPM</div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 mt-0.5">
                      {activeSelected.treatedMeanCpm.toFixed(1)}
                    </div>
                  </div>
                </div>

                <div className="space-y-1 text-xs pt-2 border-t border-slate-100 font-mono text-slate-600">
                  <div>Welch padj: {activeSelected.padj.toExponential(2)} ({activeSelected.regulation})</div>
                  <div>
                    Wilcoxon U={activeSelected.wilcoxonU ?? '—'}, p=
                    {(activeSelected.wilcoxonPValue ?? 1).toExponential(2)} (
                    {activeSelected.wilcoxonRegulation ?? 'NS'})
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Source Dataset</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(activeSelected.sourceDatasetId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {activeSelected.sourceDatasetId}
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Generating Task</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(activeSelected.taskNodeId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {activeSelected.taskNodeId}
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Result Artifact</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(activeSelected.resultNodeId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {activeSelected.resultNodeId}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center text-xs text-slate-500">
                <Crosshair className="w-6 h-6 text-slate-300 mb-2" />
                Select a point on the plot to reveal its exact provenance lineage.
              </div>
            )}

            {activeSelected && (
              <button
                type="button"
                onClick={() => onInspectNode(activeSelected.resultNodeId)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
              >
                Open Full Provenance Chain
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Secondary Scientific Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Figure 2 · Per-Base FASTQ Quality Profile
            </h2>
            <p className="text-xs text-slate-500">
              Mean Phred quality across read positions (Q30 reference threshold).
            </p>
          </div>
          {qc && qc.perBaseQuality.length > 0 ? (
            <svg viewBox="0 0 480 220" className="w-full h-auto" role="img" aria-label="Per-base sequencing quality curve">
              <rect x="44" y="16" width="420" height="168" fill="#FAFCFF" stroke="#E2E8F0" />
              {[20, 25, 30, 35, 40].map((q) => {
                const y = 16 + 168 - ((q - 15) / 28) * 168;
                return (
                  <g key={q}>
                    <line
                      x1="44"
                      x2="464"
                      y1={y}
                      y2={y}
                      stroke={q === 30 ? '#0F766E' : '#E2E8F0'}
                      strokeDasharray={q === 30 ? '4 3' : '2 3'}
                    />
                    <text x="38" y={y + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9px]">
                      Q{q}
                    </text>
                  </g>
                );
              })}
              <polyline
                fill="none"
                stroke="#1D4ED8"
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
                stroke="#64748B"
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
              <text x="254" y="206" textAnchor="middle" className="fill-slate-600 text-[10px]">
                Base Position (1–{qc.perBaseQuality.length} bp) · Solid: Mean · Dashed: 10th Percentile
              </text>
            </svg>
          ) : (
            <div className="h-[180px] flex items-center justify-center text-xs text-slate-500">
              Run pipeline QC stage to generate per-base quality scores.
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Figure 3 · Top Regulated Genes (Mean CPM)
              </h2>
              <p className="text-xs text-slate-500">Click any row to inspect gene evidence.</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-slate-300 rounded-xs" /> Control
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-[#1D4ED8] rounded-xs" /> Up (Treated)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-[#0F766E] rounded-xs" /> Down (Treated)
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            {topBarGenes.map((g) => (
              <button
                key={g.gene}
                type="button"
                onClick={() => setSelectedGene(g)}
                className={`w-full text-left p-1.5 rounded transition-colors cursor-pointer ${
                  activeSelected?.gene === g.gene ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-mono font-semibold text-slate-900">
                    {g.gene}{' '}
                    <span
                      className={`text-[10px] font-normal ${
                        g.robustness === 'Robust' ? 'text-[#0F766E]' : 'text-amber-700'
                      }`}
                    >
                      ({g.robustness ?? 'Robust'})
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {g.controlMeanCpm.toFixed(0)} → {g.treatedMeanCpm.toFixed(0)} CPM ({g.log2FoldChange > 0 ? '+' : ''}
                    {g.log2FoldChange.toFixed(2)})
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="h-2 bg-slate-100 rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-slate-300 rounded-xs"
                      style={{ width: `${Math.min(100, (g.controlMeanCpm / maxCpm) * 100)}%` }}
                    />
                  </div>
                  <div className="h-2 bg-slate-100 rounded-xs overflow-hidden">
                    <div
                      className={`h-full rounded-xs ${
                        g.log2FoldChange >= 0 ? 'bg-[#1D4ED8]' : 'bg-[#0F766E]'
                      }`}
                      style={{ width: `${Math.min(100, (g.treatedMeanCpm / maxCpm) * 100)}%` }}
                    />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
