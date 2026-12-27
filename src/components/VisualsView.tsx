import { useMemo, useState } from 'react';
import { ArrowRight, Crosshair, Layers } from 'lucide-react';
import type { DifferentialExpressionRow, ResearchProject } from '../lib/types';

interface VisualsViewProps {
  project: ResearchProject;
  onInspectNode: (nodeId: string) => void;
}

export function VisualsView({ project, onInspectNode }: VisualsViewProps) {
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

  const deg = project.degResults;
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;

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
    const negLogP = (p: number) => Math.min(12, -Math.log10(Math.max(1e-12, p)));
    const maxY = Math.max(4, Math.ceil(Math.max(...deg.map((d) => negLogP(d.padj)), 3) * 1.12));

    const sx = (lfc: number) => padL + ((lfc + maxAbsX) / (2 * maxAbsX)) * plotW;
    const sy = (val: number) => padT + plotH - (val / maxY) * plotH;

    return { w, h, padL, padR, padT, padB, plotW, plotH, maxAbsX, maxY, sx, sy, negLogP };
  }, [deg]);

  const topBarGenes = useMemo(
    () => [...deg].sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange)).slice(0, 8),
    [deg]
  );

  const maxCpm = useMemo(
    () => Math.max(100, ...topBarGenes.map((g) => Math.max(g.controlMeanCpm, g.treatedMeanCpm))),
    [topBarGenes]
  );

  const fdrThresholdY = volcano.sy(-Math.log10(0.05));

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Provenance-Linked Visualizations</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Click any gene point or bar to reveal its underlying count matrix dataset, statistical parameters, and generating task node.
          </p>
        </div>
        <label className="flex items-center gap-3 text-xs text-slate-600">
          <span>Fold-change guide (|log2FC|):</span>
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
                  Figure 1 · Differential Expression Volcano Plot
                </h2>
                <p className="text-xs text-slate-500">
                  Source: <span className="font-mono">{deg[0]?.sourceDatasetId}</span> →{' '}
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
                {/* Plot Frame & Grid */}
                <rect
                  x={volcano.padL}
                  y={volcano.padT}
                  width={volcano.plotW}
                  height={volcano.plotH}
                  fill="#FAFCFF"
                  stroke="#E2E8F0"
                  strokeWidth={1}
                />

                {/* Y-axis ticks */}
                {[0, 2, 4, 6, 8, 10, 12]
                  .filter((t) => t <= volcano.maxY)
                  .map((t) => (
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

                {/* X-axis ticks */}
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

                {/* Threshold Guides */}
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
                  x={volcano.padL + volcano.plotW - 4}
                  y={fdrThresholdY - 4}
                  textAnchor="end"
                  className="fill-slate-500 font-mono text-[9px]"
                >
                  padj = 0.05
                </text>

                {/* Axis Labels */}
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
                  -log10 (adjusted p-value)
                </text>

                {/* Gene Points */}
                {(() => {
                  const sorted = [...deg].sort((a, b) => a.log2FoldChange - b.log2FoldChange);
                  const placed: Array<{ x: number; y: number }> = [];

                  return sorted.map((row) => {
                    const cx = volcano.sx(row.log2FoldChange);
                    const cy = volcano.sy(volcano.negLogP(row.padj));
                    const isSelected = selectedGene?.gene === row.gene;
                    const fill =
                      row.padj <= 0.05 && row.log2FoldChange >= lfcLine
                        ? '#1D4ED8'
                        : row.padj <= 0.05 && row.log2FoldChange <= -lfcLine
                          ? '#0F766E'
                          : '#94A3B8';
                    const showLabel = Math.abs(row.log2FoldChange) >= lfcLine || isSelected;
                    let labelY = cy - 10;
                    if (showLabel) {
                      for (let step = 0; step < 5; step += 1) {
                        const collides = placed.some(
                          (p) => Math.abs(p.x - cx) < 42 && Math.abs(p.y - labelY) < 12
                        );
                        if (!collides) break;
                        labelY = step % 2 === 0 ? cy + 16 + step * 5 : cy - 12 - step * 6;
                      }
                      labelY = Math.max(volcano.padT + 10, Math.min(volcano.padT + volcano.plotH - 6, labelY));
                      placed.push({ x: cx, y: labelY });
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
                            padj: row.padj,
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
                          r={isSelected ? 7.5 : 5}
                          fill={fill}
                          stroke={isSelected ? '#0F172A' : '#FFFFFF'}
                          strokeWidth={isSelected ? 2 : 1.2}
                        />
                        {showLabel && (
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
                  {hoverInfo.gene} · log2FC {hoverInfo.lfc.toFixed(2)} · padj{' '}
                  {hoverInfo.padj.toExponential(1)}
                </div>
              )}
            </div>
          </div>

          {/* Click-to-Trace Point Provenance Inspector */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-5">
            {selectedGene ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <div className="text-xs text-slate-500 font-mono">
                      {selectedGene.chromosome} · {selectedGene.pathway}
                    </div>
                    <h3 className="text-xl font-semibold font-mono text-slate-900 mt-0.5">
                      {selectedGene.gene}
                    </h3>
                  </div>
                  <span className="text-xs font-mono font-semibold text-slate-700">
                    {selectedGene.regulation}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">log2 Fold Change</div>
                    <div className="font-mono text-base font-semibold tabular-nums text-slate-900 mt-0.5">
                      {selectedGene.log2FoldChange > 0 ? '+' : ''}
                      {selectedGene.log2FoldChange.toFixed(3)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">Adjusted p-value</div>
                    <div className="font-mono text-base font-semibold tabular-nums text-slate-900 mt-0.5">
                      {selectedGene.padj.toExponential(2)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">Control Mean CPM</div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 mt-0.5">
                      {selectedGene.controlMeanCpm.toFixed(1)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <div className="text-slate-500">Treated Mean CPM</div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 mt-0.5">
                      {selectedGene.treatedMeanCpm.toFixed(1)}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 text-xs pt-2 border-t border-slate-100">
                  <div className="text-slate-500 font-medium">Raw Replicate Counts</div>
                  <div className="font-mono tabular-nums text-slate-700">
                    Control: [{selectedGene.controlCounts.join(', ')}]
                  </div>
                  <div className="font-mono tabular-nums text-slate-700">
                    Treated: [{selectedGene.treatedCounts.join(', ')}]
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Source Dataset</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(selectedGene.sourceDatasetId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {selectedGene.sourceDatasetId}
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Generating Task</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(selectedGene.taskNodeId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {selectedGene.taskNodeId}
                    </button>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Result Artifact</span>
                    <button
                      type="button"
                      onClick={() => onInspectNode(selectedGene.resultNodeId)}
                      className="font-mono text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      {selectedGene.resultNodeId}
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

            {selectedGene && (
              <button
                type="button"
                onClick={() => onInspectNode(selectedGene.resultNodeId)}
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
        {/* Per-Base Phred Quality Line Chart */}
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

        {/* Expression Comparison Bar Chart */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Figure 3 · Top Regulated Genes (Mean CPM)
              </h2>
              <p className="text-xs text-slate-500">Click any row to inspect gene evidence.</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-slate-300 rounded-xs" /> Control
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-[#1D4ED8] rounded-xs" /> Treated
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
                  selectedGene?.gene === g.gene ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="font-mono font-semibold text-slate-900">{g.gene}</span>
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
