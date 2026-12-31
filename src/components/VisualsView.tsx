import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { getAvailableReplicateIds, serializeDegCsv } from '../lib/bioinformatics';
import type { BioPlugin } from '../lib/plugins';
import { selectProjectStats } from '../lib/selectors';
import type { ResearchProject, StatisticalMethod } from '../lib/types';
import { ActivePluginsStrip } from './ActivePluginsStrip';
import { CanvasVolcanoPlot } from './CanvasVolcanoPlot';
import { EnrichmentPanel } from './EnrichmentPanel';
import { MultivariatePlotsPanel } from './MultivariatePlotsPanel';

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
  plugins?: BioPlugin[];
  enabledPluginIds?: string[];
  onManagePlugins?: () => void;
  onOpenDatasets?: () => void;
}

export function VisualsView({
  project,
  selectedGene,
  onInspectGene,
  onMultiverseUpdate,
  busy,
  plugins = [],
  enabledPluginIds = [],
  onManagePlugins,
  onOpenDatasets,
}: VisualsViewProps) {
  const [lfcLine, setLfcLine] = useState(1.0);
  const [visualsTab, setVisualsTab] = useState<'figures' | 'multivariate' | 'enrichment'>('figures');

  const stats = selectProjectStats(project);
  const activeMethod: StatisticalMethod = stats.activeMethod;
  const excluded = useMemo(() => new Set(project.excludedReplicates ?? []), [project.excludedReplicates]);
  const deg = project.degResults;
  const replicateIds = useMemo(() => getAvailableReplicateIds(deg), [deg]);
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;

  const topBarGenes = useMemo(
    () => [...deg].sort((a, b) => Math.abs(b.log2FoldChange) - Math.abs(a.log2FoldChange)).slice(0, 8),
    [deg]
  );

  const maxCpm = useMemo(
    () => Math.max(100, ...topBarGenes.map((g) => Math.max(g.controlMeanCpm, g.treatedMeanCpm))),
    [topBarGenes]
  );

  const alphaLine = activeMethod === 'wilcoxon_ranksum' ? 0.1 : 0.05;

  const toggleReplicate = async (repId: string) => {
    const next = new Set(excluded);
    if (next.has(repId)) {
      next.delete(repId);
    } else {
      const prefix = repId.startsWith('ctrl_') ? 'ctrl_' : 'trt_';
      const remaining = replicateIds.filter(
        (id) => id.startsWith(prefix) && !next.has(id) && id !== repId
      );
      if (remaining.length < 2) return;
      next.add(repId);
    }
    await onMultiverseUpdate({ statMethod: activeMethod, excludedReplicates: Array.from(next) });
  };

  const handleExportDegCsv = () => {
    if (deg.length === 0) return;
    const csv = serializeDegCsv(deg);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.shortCode.toLowerCase()}_deg_results.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
              Exploratory sensitivity checks: Welch log2-CPM (BH FDR) vs. exact Wilcoxon rank-sum (not equivalent to PyDESeq2 NB-GLM). Click any locus to open the inspector.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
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
            <button
              type="button"
              disabled={deg.length === 0}
              onClick={handleExportDegCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-mono border border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[var(--ink-primary)] rounded-[2px] cursor-pointer instrument-ease"
            >
              <Download className="w-3.5 h-3.5" />
              Export DEG CSV
            </button>
          </div>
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
                Welch log2-CPM (exploratory)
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
                Wilcoxon Exact (exploratory)
              </button>
            </div>
            <span className="font-mono text-[var(--ink-muted)] tabular-nums">
              {stats.robustCount} Robust · {stats.sensitiveCount} Method-Sensitive
            </span>
          </div>

          {replicateIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 font-mono">
              <span className="text-[var(--ink-muted)] mr-1">Replicates</span>
              {replicateIds.map((rep) => {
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
          )}
        </div>

        {/* Sub-view Tab Bar: Figures | Multivariate & QC | GO & KEGG Enrichment */}
        <div role="tablist" aria-label="Visuals view mode" className="flex flex-wrap items-center gap-1 pt-2 border-t border-[var(--border-hairline)]">
          <button
            role="tab"
            type="button"
            aria-selected={visualsTab === 'figures'}
            onClick={() => setVisualsTab('figures')}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-[2px] border cursor-pointer instrument-ease ${
              visualsTab === 'figures'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border-transparent'
            }`}
          >
            Volcano &amp; QC Figures
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={visualsTab === 'multivariate'}
            onClick={() => setVisualsTab('multivariate')}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-[2px] border cursor-pointer instrument-ease ${
              visualsTab === 'multivariate'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border-transparent'
            }`}
          >
            Multivariate &amp; QC
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={visualsTab === 'enrichment'}
            onClick={() => setVisualsTab('enrichment')}
            className={`px-3 py-1.5 text-[12.5px] font-medium rounded-[2px] border cursor-pointer instrument-ease ${
              visualsTab === 'enrichment'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border-transparent'
            }`}
          >
            GO &amp; KEGG Enrichment
          </button>
        </div>
      </header>

      {visualsTab === 'enrichment' ? (
        <EnrichmentPanel
          degRows={deg}
          activeMethod={activeMethod}
          lfcThreshold={lfcLine}
          alpha={alphaLine}
          selectedGene={selectedGene}
          onInspectGene={onInspectGene}
        />
      ) : visualsTab === 'multivariate' ? (
        <MultivariatePlotsPanel
          degRows={deg}
          activeMethod={activeMethod}
          lfcThreshold={lfcLine}
          alpha={alphaLine}
          excludedReplicates={Array.from(excluded)}
          selectedGene={selectedGene}
          onInspectGene={onInspectGene}
        />
      ) : (
        <>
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

          <CanvasVolcanoPlot
            degRows={deg}
            activeMethod={activeMethod}
            lfcLine={lfcLine}
            alphaLine={alphaLine}
            selectedGene={selectedGene}
            onInspectGene={onInspectGene}
          />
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
        </>
      )}

      {plugins.length > 0 && onManagePlugins && onOpenDatasets && (
        <ActivePluginsStrip
          project={project}
          plugins={plugins}
          enabledIds={enabledPluginIds}
          onManagePlugins={onManagePlugins}
          onOpenDatasets={onOpenDatasets}
        />
      )}
    </div>
  );
}
