import { useMemo, useState } from 'react';
import { ArrowUpDown, Download, ExternalLink } from 'lucide-react';
import {
  runPathwayEnrichment,
  serializeEnrichmentCsv,
  type EnrichmentDatabase,
  type EnrichmentTermResult,
} from '../lib/enrichment';
import type { DifferentialExpressionRow, StatisticalMethod } from '../lib/types';

interface EnrichmentPanelProps {
  degRows: DifferentialExpressionRow[];
  activeMethod: StatisticalMethod;
  lfcThreshold: number;
  alpha: number;
  selectedGene?: string | null;
  onInspectGene: (gene: string) => void;
}

type MetricMode = 'negLogPadj' | 'foldEnrichment';
type SortKey = 'padj' | 'foldEnrichment' | 'overlapCount';

function formatMetric(term: EnrichmentTermResult, mode: MetricMode): number {
  if (mode === 'foldEnrichment') return term.foldEnrichment;
  return -Math.log10(Math.max(1e-30, term.padj));
}

function formatMetricLabel(val: number, mode: MetricMode): string {
  return mode === 'foldEnrichment' ? `${val.toFixed(2)}×` : val.toFixed(2);
}

function EnrichmentBarChart({
  title,
  subtitle,
  terms,
  barColor,
  emptyMessage,
  metricMode,
  alpha,
  selectedKey,
  onSelect,
  onHover,
}: {
  title: string;
  subtitle: string;
  terms: EnrichmentTermResult[];
  barColor: string;
  emptyMessage: string;
  metricMode: MetricMode;
  alpha: number;
  selectedKey: string | null;
  onSelect: (term: EnrichmentTermResult) => void;
  onHover: (term: EnrichmentTermResult | null) => void;
}) {
  const maxVal = useMemo(() => {
    const raw = Math.max(0, ...terms.map((t) => formatMetric(t, metricMode)));
    if (metricMode === 'foldEnrichment') return Math.max(2, raw * 1.15);
    return Math.max(1.5, raw * 1.15);
  }, [terms, metricMode]);

  const fdrLineVal = metricMode === 'negLogPadj' ? -Math.log10(Math.max(1e-12, alpha)) : null;
  const fdrPct = fdrLineVal !== null && fdrLineVal <= maxVal ? (fdrLineVal / maxVal) * 100 : null;

  return (
    <figure className="border border-[var(--border-hairline)] rounded-[2px] p-5 bg-[var(--bg-elevated)] space-y-4 flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">{title}</h2>
          <p className="text-[12px] font-mono text-[var(--ink-muted)] mt-0.5">{subtitle}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] font-mono">
          <span className="w-2.5 h-2.5 rounded-[1px]" style={{ backgroundColor: barColor }} />
          {metricMode === 'foldEnrichment' ? 'Fold Enrichment' : '−log10(BH padj)'}
        </span>
      </div>

      {terms.length === 0 ? (
        <div className="py-12 border border-dashed border-[var(--border-hairline)] rounded-[2px] text-center text-[12.5px] text-[var(--ink-muted)] px-4">
          {emptyMessage}
        </div>
      ) : (
        <div className="space-y-2.5 relative">
          {terms.map((term) => {
            const key = `${term.direction}:${term.id}`;
            const isSelected = selectedKey === key;
            const val = formatMetric(term, metricMode);
            const pct = Math.max(2, Math.min(100, (val / maxVal) * 100));
            const isSig = term.padj <= alpha;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelect(term)}
                onMouseEnter={() => onHover(term)}
                onMouseLeave={() => onHover(null)}
                className={`w-full text-left px-2.5 py-2 rounded-[2px] border cursor-pointer instrument-ease space-y-1.5 ${
                  isSelected
                    ? 'bg-[var(--bg-hover)] border-[var(--border-strong)]'
                    : 'border-transparent hover:bg-[var(--bg-hover)]/70'
                }`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0 flex items-baseline gap-2">
                    <span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0">
                      {term.database === 'GO_BP' ? 'GO' : 'KEGG'}
                    </span>
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)] truncate">
                      {term.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums shrink-0">
                    <span className="text-[var(--ink-muted)]">
                      {term.overlapCount}/{term.setSize}
                    </span>
                    <span className={isSig ? 'text-[var(--ink-primary)] font-medium' : 'text-[var(--ink-muted)]'}>
                      {formatMetricLabel(val, metricMode)}
                    </span>
                  </div>
                </div>

                <div className="relative h-2 bg-[var(--bg-panel)] rounded-[1px] overflow-hidden">
                  <div
                    className="h-full transition-all duration-200"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: barColor,
                      opacity: isSig ? 0.92 : 0.45,
                    }}
                  />
                  {fdrPct !== null && (
                    <span
                      aria-hidden="true"
                      title={`BH FDR α = ${alpha.toFixed(2)} threshold`}
                      className="absolute top-0 bottom-0 w-px border-l border-dashed border-[var(--ink-muted)]"
                      style={{ left: `${fdrPct}%` }}
                    />
                  )}
                </div>
              </button>
            );
          })}

          {fdrPct !== null && (
            <div className="pt-1 flex items-center justify-between text-[11px] font-mono text-[var(--ink-muted)]">
              <span>
                Dashed mark: α = {alpha.toFixed(2)} (−log10 = {fdrLineVal!.toFixed(2)})
              </span>
              <span>Click bar for genes</span>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}

export function EnrichmentPanel({
  degRows,
  activeMethod,
  lfcThreshold,
  alpha,
  selectedGene,
  onInspectGene,
}: EnrichmentPanelProps) {
  const [dbFilter, setDbFilter] = useState<EnrichmentDatabase | 'ALL'>('ALL');
  const [metricMode, setMetricMode] = useState<MetricMode>('negLogPadj');
  const [topN, setTopN] = useState<number>(8);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoveredTerm, setHoveredTerm] = useState<EnrichmentTermResult | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('padj');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  const summary = useMemo(
    () =>
      runPathwayEnrichment(degRows, {
        database: dbFilter,
        method: activeMethod,
        lfcThreshold,
        alpha,
      }),
    [degRows, dbFilter, activeMethod, lfcThreshold, alpha]
  );

  const topUp = useMemo(() => summary.upregulated.slice(0, topN), [summary.upregulated, topN]);
  const topDown = useMemo(() => summary.downregulated.slice(0, topN), [summary.downregulated, topN]);

  const allTerms = useMemo(() => {
    const merged = [...summary.upregulated, ...summary.downregulated];
    return merged.sort((a, b) => {
      const mul = sortAsc ? 1 : -1;
      if (sortKey === 'padj') return (a.padj - b.padj) * mul;
      if (sortKey === 'foldEnrichment') return (a.foldEnrichment - b.foldEnrichment) * mul;
      return (a.overlapCount - b.overlapCount) * mul;
    });
  }, [summary.upregulated, summary.downregulated, sortKey, sortAsc]);

  const selectedTerm = useMemo(() => {
    if (!selectedKey) return hoveredTerm ?? topUp[0] ?? topDown[0] ?? null;
    const found =
      summary.upregulated.find((t) => `upregulated:${t.id}` === selectedKey) ??
      summary.downregulated.find((t) => `downregulated:${t.id}` === selectedKey);
    return found ?? hoveredTerm ?? null;
  }, [selectedKey, hoveredTerm, summary.upregulated, summary.downregulated, topUp, topDown]);

  const activeDetailTerm = hoveredTerm ?? selectedTerm;

  const toggleSort = (next: SortKey) => {
    if (sortKey === next) setSortAsc((prev) => !prev);
    else {
      setSortKey(next);
      setSortAsc(next === 'padj');
    }
  };

  if (degRows.length === 0) {
    return (
      <div className="py-16 border border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
        No differential expression table loaded. Run the pipeline or upload a CSV/TSV count matrix first.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-hairline)] text-[12px]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] p-0.5">
            {(
              [
                ['ALL', 'All Terms'],
                ['GO_BP', 'GO BP'],
                ['KEGG', 'KEGG'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setDbFilter(id);
                  setSelectedKey(null);
                }}
                className={`px-2.5 py-1 font-medium rounded-[2px] cursor-pointer instrument-ease ${
                  dbFilter === id
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] p-0.5">
            {(
              [
                ['negLogPadj', '−log10(padj)'],
                ['foldEnrichment', 'Fold Enrichment'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMetricMode(id)}
                className={`px-2.5 py-1 font-medium rounded-[2px] cursor-pointer instrument-ease ${
                  metricMode === id
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono text-[var(--ink-muted)] tabular-nums">
          <span>
            Universe N={summary.universeSize} · Up n={summary.upQueryGenes.length} · Down n={summary.downQueryGenes.length}
          </span>
          <select
            aria-label="Number of top pathways to display"
            value={topN}
            onChange={(e) => setTopN(Number(e.target.value))}
            className="px-2 py-1 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-primary)] text-[12px]"
          >
            <option value={5}>Top 5</option>
            <option value={8}>Top 8</option>
            <option value={12}>Top 12</option>
          </select>
          <button
            type="button"
            disabled={allTerms.length === 0}
            onClick={() => {
              const csv = serializeEnrichmentCsv(summary);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `enrichment_${dbFilter.toLowerCase()}_${activeMethod}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-40 text-[var(--ink-primary)] rounded-[2px] cursor-pointer instrument-ease text-[12px]"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Honest Scope Banner */}
      <div className="px-3.5 py-2.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] text-[12px] text-[var(--ink-secondary)] flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          Exact one-sided hypergeometric ORA (BH FDR) on a curated {summary.totalCuratedGenes}-gene GO BP &amp; KEGG panel ({summary.curatedGeneCoverage}/{summary.totalCuratedGenes} in matrix). Genome-wide ORA runs in clusterProfiler / Enrichr.
        </span>
        <span className="font-mono text-[var(--ink-muted)] whitespace-nowrap shrink-0">
          |log2FC| ≥ {lfcThreshold.toFixed(1)} · α ≤ {alpha}
        </span>
      </div>

      {/* Dual Interactive Bar Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <EnrichmentBarChart
          title="Top Upregulated Biological Processes"
          subtitle={`${summary.upregulated.length} enriched term${summary.upregulated.length === 1 ? '' : 's'} from ${summary.upQueryGenes.length} up DEGs`}
          terms={topUp}
          barColor="var(--status-valid)"
          emptyMessage={
            summary.upQueryGenes.length === 0
              ? `No genes pass log2FC ≥ +${lfcThreshold.toFixed(1)} and p ≤ ${alpha}. Lower the |log2FC| slider or switch statistical method.`
              : 'No curated GO BP or KEGG gene sets overlap the upregulated DEGs in this matrix.'
          }
          metricMode={metricMode}
          alpha={alpha}
          selectedKey={selectedKey}
          onSelect={(t) => setSelectedKey(`upregulated:${t.id}`)}
          onHover={setHoveredTerm}
        />

        <EnrichmentBarChart
          title="Top Downregulated Biological Processes"
          subtitle={`${summary.downregulated.length} enriched term${summary.downregulated.length === 1 ? '' : 's'} from ${summary.downQueryGenes.length} down DEGs`}
          terms={topDown}
          barColor="var(--status-stale)"
          emptyMessage={
            summary.downQueryGenes.length === 0
              ? `No genes pass log2FC ≤ −${lfcThreshold.toFixed(1)} and p ≤ ${alpha}. Lower the |log2FC| slider or switch statistical method.`
              : 'No curated GO BP or KEGG gene sets overlap the downregulated DEGs in this matrix.'
          }
          metricMode={metricMode}
          alpha={alpha}
          selectedKey={selectedKey}
          onSelect={(t) => setSelectedKey(`downregulated:${t.id}`)}
          onHover={setHoveredTerm}
        />
      </section>

      {/* Active Term Detail Strip */}
      {activeDetailTerm && (
        <section className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] rounded-[2px] p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px]">
                <span
                  className="px-1.5 py-0.5 rounded-[2px] border border-[var(--border-hairline)]"
                  style={{
                    color: activeDetailTerm.direction === 'upregulated' ? 'var(--status-valid)' : 'var(--status-stale)',
                    backgroundColor:
                      activeDetailTerm.direction === 'upregulated'
                        ? 'var(--status-valid-bg)'
                        : 'var(--status-stale-bg)',
                  }}
                >
                  {activeDetailTerm.direction === 'upregulated' ? 'UP' : 'DOWN'}
                </span>
                <span className="px-1.5 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] text-[var(--ink-secondary)]">
                  {activeDetailTerm.database === 'GO_BP' ? 'GO BP' : 'KEGG'}
                </span>
                <span className="text-[var(--ink-muted)]">{activeDetailTerm.id}</span>
              </div>
              <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                {activeDetailTerm.name}
              </h3>
            </div>
            <a
              href={activeDetailTerm.url}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--accent-focus)' }}
              className="inline-flex items-center gap-1 text-[12px] font-medium hover:underline whitespace-nowrap shrink-0"
            >
              Verify on {activeDetailTerm.database === 'GO_BP' ? 'QuickGO' : 'KEGG'}
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-[var(--border-hairline)] font-mono text-[12px] tabular-nums">
            <div className="whitespace-nowrap">
              <div className="text-[11px] text-[var(--ink-muted)]">Overlap k/M</div>
              <div className="text-[var(--ink-primary)] font-medium">
                {activeDetailTerm.overlapCount} / {activeDetailTerm.setSize}
              </div>
            </div>
            <div className="whitespace-nowrap">
              <div className="text-[11px] text-[var(--ink-muted)]">Query / Univ</div>
              <div className="text-[var(--ink-primary)] font-medium">
                {activeDetailTerm.querySize} / {activeDetailTerm.universeSize}
              </div>
            </div>
            <div className="whitespace-nowrap">
              <div className="text-[11px] text-[var(--ink-muted)]">Fold (exp)</div>
              <div className="text-[var(--ink-primary)] font-medium">
                {activeDetailTerm.foldEnrichment.toFixed(2)}× <span className="text-[var(--ink-muted)] font-normal">({activeDetailTerm.expectedOverlap.toFixed(2)})</span>
              </div>
            </div>
            <div className="whitespace-nowrap">
              <div className="text-[11px] text-[var(--ink-muted)]">Hypergeom p</div>
              <div className="text-[var(--ink-primary)] font-medium">
                {activeDetailTerm.pValue.toExponential(2)}
              </div>
            </div>
            <div className="whitespace-nowrap">
              <div className="text-[11px] text-[var(--ink-muted)]">BH padj</div>
              <div
                className="font-medium"
                style={{
                  color: activeDetailTerm.padj <= alpha ? 'var(--status-valid)' : 'var(--ink-secondary)',
                }}
              >
                {activeDetailTerm.padj.toExponential(2)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11.5px] font-mono text-[var(--ink-muted)] mr-1">Overlapping genes:</span>
            {activeDetailTerm.genes.map((gene) => {
              const active = selectedGene === gene;
              return (
                <button
                  key={gene}
                  type="button"
                  onClick={() => onInspectGene(gene)}
                  className={`px-2 py-0.5 font-editorial italic text-[13.5px] border rounded-[2px] cursor-pointer instrument-ease ${
                    active
                      ? 'bg-[var(--bg-hover)] border-[var(--accent-focus)] text-[var(--ink-primary)]'
                      : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--ink-primary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {gene}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Sortable Enrichment Summary Table */}
      {allTerms.length > 0 && (
        <section className="overflow-x-auto border border-[var(--border-hairline)] rounded-[2px]">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)] whitespace-nowrap">
                <th className="py-2.5 px-3 font-medium">Dir</th>
                <th className="py-2.5 px-3 font-medium">DB</th>
                <th className="py-2.5 px-3 font-medium min-w-[170px]">Term</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('overlapCount')}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] cursor-pointer whitespace-nowrap"
                  >
                    k/M
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('foldEnrichment')}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] cursor-pointer whitespace-nowrap"
                  >
                    Fold
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">p-value</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('padj')}
                    className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] cursor-pointer whitespace-nowrap"
                  >
                    BH padj
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium min-w-[140px]">Genes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {allTerms.map((term) => {
                const key = `${term.direction}:${term.id}`;
                const isSelected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    onClick={() => setSelectedKey(key)}
                    className={`cursor-pointer instrument-ease ${
                      isSelected ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]/70'
                    }`}
                  >
                    <td className="py-2 px-3 font-mono text-[11.5px] whitespace-nowrap">
                      <span
                        style={{
                          color: term.direction === 'upregulated' ? 'var(--status-valid)' : 'var(--status-stale)',
                        }}
                      >
                        {term.direction === 'upregulated' ? 'Up' : 'Down'}
                      </span>
                    </td>
                    <td className="py-2 px-3 font-mono text-[11.5px] text-[var(--ink-secondary)] whitespace-nowrap">
                      {term.database === 'GO_BP' ? 'GO BP' : 'KEGG'}
                    </td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-[var(--ink-primary)]">{term.name}</div>
                      <div className="font-mono text-[11px] text-[var(--ink-muted)]">{term.id}</div>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-[var(--ink-primary)] whitespace-nowrap">
                      {term.overlapCount}/{term.setSize}
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-[var(--ink-primary)] whitespace-nowrap">
                      {term.foldEnrichment.toFixed(2)}×
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-[var(--ink-secondary)] whitespace-nowrap">
                      {term.pValue.toExponential(2)}
                    </td>
                    <td
                      className="py-2 px-3 font-mono tabular-nums text-right whitespace-nowrap"
                      style={{
                        color: term.padj <= alpha ? 'var(--ink-primary)' : 'var(--ink-muted)',
                        fontWeight: term.padj <= alpha ? 600 : 400,
                      }}
                    >
                      {term.padj.toExponential(2)}
                    </td>
                    <td className="py-2 px-3 font-editorial italic text-[13px] text-[var(--ink-secondary)]">
                      {term.genes.join(', ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
