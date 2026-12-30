import type { BioPlugin } from '../lib/plugins';
import { selectProjectStats } from '../lib/selectors';
import type { ResearchProject } from '../lib/types';

interface ActivePluginsStripProps {
  project: ResearchProject;
  plugins: BioPlugin[];
  enabledIds: string[];
  onManagePlugins: () => void;
  onOpenDatasets: () => void;
}

export function ActivePluginsStrip({
  project,
  plugins,
  enabledIds,
  onManagePlugins,
  onOpenDatasets,
}: ActivePluginsStripProps) {
  const active = plugins.filter((p) => enabledIds.includes(p.id));
  if (active.length === 0) return null;

  const stats = selectProjectStats(project);
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;

  return (
    <section className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
          Active Marketplace Widgets
        </h2>
        <button
          type="button"
          onClick={onManagePlugins}
          className="text-[12px] font-medium text-[var(--accent-focus)] hover:underline cursor-pointer"
        >
          Manage plugins
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {active.map((plugin) => {
          if (plugin.widgetType === 'volcano_quadrant') {
            const nsCount = Math.max(0, stats.testedGenes - stats.sigTotalCount);
            return (
              <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2.5">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[12px] tabular-nums">
                  <div>
                    <div className="text-[var(--ink-muted)] text-[11px]">Up</div>
                    <div className="text-[16px] font-semibold" style={{ color: 'var(--status-valid)' }}>{stats.sigUpCount}</div>
                  </div>
                  <div>
                    <div className="text-[var(--ink-muted)] text-[11px]">Down</div>
                    <div className="text-[16px] font-semibold" style={{ color: 'var(--status-stale)' }}>{stats.sigDownCount}</div>
                  </div>
                  <div>
                    <div className="text-[var(--ink-muted)] text-[11px]">NS</div>
                    <div className="text-[16px] font-semibold text-[var(--ink-secondary)]">{nsCount}</div>
                  </div>
                </div>
              </div>
            );
          }

          if (plugin.widgetType === 'fdr_sweep') {
            const cutoffs = [0.001, 0.01, 0.05, 0.1, 0.2];
            const counts = cutoffs.map(
              (c) => project.degResults.filter((r) => Math.abs(r.log2FoldChange) >= 1 && r.padj <= c).length
            );
            const maxC = Math.max(1, ...counts);
            return (
              <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2.5">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
                <div className="flex items-end gap-2 h-16">
                  {cutoffs.map((c, idx) => (
                    <div key={c} className="flex-1 flex flex-col items-center gap-1">
                      <div className="w-full bg-[var(--bg-panel)] rounded-sm h-11 flex items-end overflow-hidden">
                        <div
                          className="w-full"
                          style={{
                            height: `${Math.max(8, (counts[idx] / maxC) * 100)}%`,
                            backgroundColor: 'var(--accent-focus)',
                          }}
                        />
                      </div>
                      <span className="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">{c}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          }

          if (plugin.widgetType === 'gc_profile') {
            return (
              <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
                {qc ? (
                  <div className="grid grid-cols-2 gap-2 font-mono text-[12px] tabular-nums">
                    <div><span className="text-[var(--ink-muted)]">GC:</span> {qc.gcPercent.toFixed(1)}%</div>
                    <div><span className="text-[var(--ink-muted)]">Q30:</span> {qc.q30Percent.toFixed(1)}%</div>
                    <div><span className="text-[var(--ink-muted)]">Mean Q:</span> {qc.meanPhredQuality.toFixed(1)}</div>
                    <div><span className="text-[var(--ink-muted)]">Verdict:</span> {qc.verdict}</div>
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--ink-muted)]">Run pipeline QC to populate metrics.</p>
                )}
              </div>
            );
          }

          if (plugin.widgetType === 'replicate_zscore') {
            const sumRep = (idx: number, key: 'controlCounts' | 'treatedCounts') =>
              project.degResults.reduce((acc, r) => acc + (r[key]?.[idx] ?? 0), 0);
            const vals = [
              sumRep(0, 'controlCounts'),
              sumRep(1, 'controlCounts'),
              sumRep(2, 'controlCounts'),
              sumRep(0, 'treatedCounts'),
              sumRep(1, 'treatedCounts'),
              sumRep(2, 'treatedCounts'),
            ].filter((v) => v > 0);
            const mean = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
            const sd =
              vals.length > 1
                ? Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length)
                : 0;
            const outliers = sd > 0 ? vals.filter((v) => Math.abs((v - mean) / sd) > 1.5).length : 0;
            return (
              <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
                <p className="font-mono text-[12px] tabular-nums" style={{ color: outliers > 0 ? 'var(--status-stale)' : 'var(--status-valid)' }}>
                  {outliers > 0 ? `▲ ${outliers} replicate library outlier(s)` : '● All replicate libraries within 1.5 SD'}
                </p>
              </div>
            );
          }

          if (plugin.widgetType === 'gene_ratio') {
            const gA = project.degResults.find((r) => r.gene.toUpperCase() === (plugin.config?.geneA ?? 'EGFR'));
            const gB = project.degResults.find((r) => r.gene.toUpperCase() === (plugin.config?.geneB ?? 'DUSP6'));
            const ctrlRatio = gA && gB && gB.controlMeanCpm > 0 ? gA.controlMeanCpm / gB.controlMeanCpm : null;
            const trtRatio = gA && gB && gB.treatedMeanCpm > 0 ? gA.treatedMeanCpm / gB.treatedMeanCpm : null;
            return (
              <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2">
                <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
                <div className="font-mono text-[12px] tabular-nums text-[var(--ink-secondary)]">
                  {plugin.config?.geneA ?? 'EGFR'} / {plugin.config?.geneB ?? 'DUSP6'}:{' '}
                  {ctrlRatio !== null && trtRatio !== null
                    ? `${ctrlRatio.toFixed(2)} → ${trtRatio.toFixed(2)}`
                    : 'Pair absent in active matrix'}
                </div>
              </div>
            );
          }

          return (
            <div key={plugin.id} className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-4 space-y-2">
              <div className="text-[12.5px] font-semibold text-[var(--ink-primary)]">{plugin.name}</div>
              <button
                type="button"
                onClick={onOpenDatasets}
                className="text-[12px] font-medium text-[var(--accent-focus)] hover:underline cursor-pointer"
              >
                Open external database lookups →
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
