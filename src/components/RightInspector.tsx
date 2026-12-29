import { useState } from 'react';
import { ArrowRight, Check, Copy, Lock, X } from 'lucide-react';
import { formatBytes, formatShortTime, truncateHashMiddle } from '../lib/format';
import type { DifferentialExpressionRow, ResearchProject } from '../lib/types';

export type InspectorTarget =
  | { kind: 'node'; id: string }
  | { kind: 'gene'; gene: string }
  | null;

interface RightInspectorProps {
  target: InspectorTarget;
  project: ResearchProject;
  onClose: () => void;
  onSelectTarget: (target: InspectorTarget) => void;
  onTraceLineage: (nodeId: string) => void;
}

export function RightInspector({
  target,
  project,
  onClose,
  onSelectTarget,
  onTraceLineage,
}: RightInspectorProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!target) return null;

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  if (target.kind === 'gene') {
    const row: DifferentialExpressionRow | undefined = project.degResults.find(
      (g) => g.gene.toUpperCase() === target.gene.toUpperCase()
    );
    if (!row) return null;
    const method = project.statMethod ?? 'welch_log2cpm';
    const reg = method === 'wilcoxon_ranksum' && row.wilcoxonRegulation ? row.wilcoxonRegulation : row.regulation;
    const statusColor =
      row.robustness === 'Method-Sensitive' ? 'var(--status-stale)' : 'var(--status-valid)';
    const statusBg =
      row.robustness === 'Method-Sensitive' ? 'var(--status-stale-bg)' : 'var(--status-valid-bg)';
    const statusLabel = row.robustness === 'Method-Sensitive' ? 'DRIFTED' : 'VALID';

    return (
      <aside
        aria-label="Entity Provenance Inspector"
        className="w-full lg:w-[360px] shrink-0 h-full overflow-y-auto bg-[var(--bg-elevated)] border-l border-[var(--border-hairline)] flex flex-col instrument-panel-ease"
      >
        <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[12px] font-medium text-[var(--ink-muted)]">
                {row.chromosome}
              </span>
              <span
                className="font-mono text-[12px] font-medium px-1.5 py-0.5 rounded-[2px]"
                style={{ color: statusColor, backgroundColor: statusBg }}
              >
                {statusLabel}
              </span>
            </div>
            <h2 className="font-editorial italic text-[24px] font-medium leading-tight text-[var(--ink-primary)] mt-0.5">
              {row.gene}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-5 flex-1">
          <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">{row.pathway}</p>

          <section className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
              Quantification Metrics
            </div>
            <dl className="divide-y divide-[var(--border-hairline)] text-[13px]">
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Direction</dt>
                <dd className="font-mono font-medium text-[var(--ink-primary)]">{reg}</dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">log2FC</dt>
                <dd className="font-mono tabular-nums font-medium text-[var(--ink-primary)]">
                  {row.log2FoldChange >= 0 ? '+' : ''}
                  {row.log2FoldChange.toFixed(3)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Welch padj (BH)</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {row.padj.toExponential(2)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Wilcoxon p (exact)</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {(row.wilcoxonPValue ?? 1).toExponential(2)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Control CPM</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {row.controlMeanCpm.toFixed(1)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Treated CPM</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {row.treatedMeanCpm.toFixed(1)}
                </dd>
              </div>
              <div className="py-2 flex items-baseline justify-between">
                <dt className="text-[var(--ink-muted)]">Replicates</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {row.controlCounts.length} ctrl · {row.treatedCounts.length} trt
                </dd>
              </div>
            </dl>
          </section>

          <section className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
              Replicate Raw Counts
            </div>
            <div className="grid grid-cols-2 gap-3 font-mono text-[12px] tabular-nums">
              <div className="p-2.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px]">
                <div className="text-[var(--ink-muted)] mb-1">Control</div>
                <div className="text-[var(--ink-primary)]">{row.controlCounts.join(', ')}</div>
              </div>
              <div className="p-2.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px]">
                <div className="text-[var(--ink-muted)] mb-1">Treated</div>
                <div className="text-[var(--ink-primary)]">{row.treatedCounts.join(', ')}</div>
              </div>
            </div>
          </section>

          <section className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
              Linked Provenance
            </div>
            <div className="space-y-1.5 text-[12px] font-mono">
              {[
                { label: 'Source', id: row.sourceDatasetId },
                { label: 'Task', id: row.taskNodeId },
                { label: 'Result', id: row.resultNodeId },
              ].map((link) => (
                <button
                  key={link.label}
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'node', id: link.id })}
                  className="w-full flex items-center justify-between px-2.5 py-2 border border-[var(--border-hairline)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer"
                >
                  <span className="text-[var(--ink-muted)]">{link.label}</span>
                  <span className="text-[var(--accent-focus)]">{link.id}</span>
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="p-4 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => onTraceLineage(row.resultNodeId)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
          >
            Trace Lineage
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>
    );
  }

  const node = project.nodes.find((n) => n.id.toUpperCase() === target.id.toUpperCase());
  if (!node) return null;

  const dataset = project.datasets.find((d) => d.id === node.id);
  const incoming = project.edges.filter((e) => e.targetId === node.id);
  const outgoing = project.edges.filter((e) => e.sourceId === node.id);
  const hash = node.provenance.checksumSha256 ?? dataset?.checksumSha256;

  const status = node.epistemic?.status ?? 'VALID';
  const statusLabel = status === 'STALE' ? 'DRIFTED' : status === 'INVALIDATED' ? 'INVALIDATED' : 'VALID';
  const statusColor =
    status === 'STALE'
      ? 'var(--status-stale)'
      : status === 'INVALIDATED'
        ? 'var(--status-invalid)'
        : 'var(--status-valid)';
  const statusBg =
    status === 'STALE'
      ? 'var(--status-stale-bg)'
      : status === 'INVALIDATED'
        ? 'var(--status-invalid-bg)'
        : 'var(--status-valid-bg)';

  return (
    <aside
      aria-label="Entity Provenance Inspector"
      className="w-full lg:w-[360px] shrink-0 h-full overflow-y-auto bg-[var(--bg-elevated)] border-l border-[var(--border-hairline)] flex flex-col instrument-panel-ease"
    >
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[12px] font-medium text-[var(--ink-primary)]">
              {node.id}
            </span>
            <span
              className="font-mono text-[12px] font-medium px-1.5 py-0.5 rounded-[2px]"
              style={{ color: statusColor, backgroundColor: statusBg }}
            >
              {statusLabel}
            </span>
            <span className="font-mono text-[11px] px-1.5 py-0.5 border border-[var(--border-hairline)] text-[var(--ink-muted)] rounded-[2px]">
              {(
                node.epistemicClass ??
                (node.type === 'publication'
                  ? 'ESTABLISHED'
                  : node.provenance.actor === 'agent-suggested'
                    ? 'AI_HYPOTHESIS'
                    : 'COMPUTED')
              ).replace('_', ' ')}
            </span>
            {node.provenance.immutable && (
              <span
                title="Append-only immutable record"
                className="inline-flex items-center gap-1 text-[12px] font-mono text-[var(--ink-muted)]"
              >
                <Lock className="w-3 h-3" />
              </span>
            )}
          </div>
          <h2 className="font-editorial text-[19px] font-medium leading-snug text-[var(--ink-primary)] break-words">
            {node.label}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-5 flex-1">
        <p
          className={`text-[13px] leading-relaxed text-[var(--ink-secondary)] ${
            node.type === 'claim' ? 'font-editorial text-[15px]' : ''
          }`}
        >
          {node.description}
        </p>

        {node.epistemic?.reason && (
          <div
            className="p-3 rounded-[2px] border text-[12px] leading-relaxed"
            style={{
              borderColor: statusColor,
              backgroundColor: statusBg,
              color: 'var(--ink-primary)',
            }}
          >
            {node.epistemic.reason}
          </div>
        )}

        {hash && (
          <section className="space-y-1.5">
            <div className="text-[12px] font-medium text-[var(--ink-muted)]">SHA-256 Digest</div>
            <button
              type="button"
              onClick={() => copyText(hash, 'sha')}
              title={`Copy full SHA-256: ${hash}`}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] font-mono text-[12px] text-[var(--ink-primary)] instrument-ease cursor-pointer"
            >
              <span>{truncateHashMiddle(hash, 8, 6)}</span>
              <span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
                {copiedKey === 'sha' ? (
                  <>
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} />
                    <span style={{ color: 'var(--status-valid)' }}>Copied</span>
                  </>
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </span>
            </button>
          </section>
        )}

        <section className="space-y-2">
          <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
            Provenance Record
          </div>
          <dl className="divide-y divide-[var(--border-hairline)] text-[12px]">
            <div className="py-1.5 flex items-baseline justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Type</dt>
              <dd className="capitalize font-mono text-[var(--ink-primary)]">{node.type}</dd>
            </div>
            <div className="py-1.5 flex items-baseline justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Actor</dt>
              <dd className="text-[var(--ink-primary)] text-right">{node.provenance.actorName}</dd>
            </div>
            <div className="py-1.5 flex items-baseline justify-between gap-3">
              <dt className="text-[var(--ink-muted)]">Recorded</dt>
              <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                {formatShortTime(node.provenance.recordedAt)}
              </dd>
            </div>
            {node.provenance.toolName && (
              <div className="py-1.5 flex items-baseline justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Tool</dt>
                <dd className="font-mono text-[var(--ink-primary)] text-right">
                  {node.provenance.toolName} {node.provenance.toolVersion ?? ''}
                </dd>
              </div>
            )}
            {dataset && (
              <div className="py-1.5 flex items-baseline justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">Size</dt>
                <dd className="font-mono tabular-nums text-[var(--ink-primary)]">
                  {formatBytes(dataset.sizeBytes)}
                </dd>
              </div>
            )}
            {node.doi && (
              <div className="py-1.5 flex items-baseline justify-between gap-3">
                <dt className="text-[var(--ink-muted)]">DOI</dt>
                <dd className="font-mono text-[var(--ink-primary)] break-all text-right">{node.doi}</dd>
              </div>
            )}
          </dl>
        </section>

        {node.metrics && Object.keys(node.metrics).length > 0 && (
          <section className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
              Recorded Metrics
            </div>
            <dl className="divide-y divide-[var(--border-hairline)] text-[12px]">
              {Object.entries(node.metrics).map(([k, v]) => (
                <div key={k} className="py-1.5 flex items-baseline justify-between gap-3">
                  <dt className="text-[var(--ink-muted)] font-mono">{k}</dt>
                  <dd className="font-mono tabular-nums font-medium text-[var(--ink-primary)]">
                    {String(v)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {node.provenance.codeSnippet && (
          <section className="space-y-1.5">
            <div className="text-[12px] font-medium text-[var(--ink-muted)]">Execution Snapshot</div>
            <pre
              className="p-3 rounded-[2px] text-[12px] font-mono overflow-x-auto max-h-[160px] leading-relaxed"
              style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            >
              {node.provenance.codeSnippet}
            </pre>
          </section>
        )}

        {(incoming.length > 0 || outgoing.length > 0) && (
          <section className="space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-muted)] pb-1 border-b border-[var(--border-hairline)]">
              Graph Relations
            </div>
            <div className="space-y-1.5 text-[12px]">
              {incoming.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'node', id: e.sourceId })}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 border border-[var(--border-hairline)] hover:bg-[var(--bg-hover)] rounded-[2px] font-mono cursor-pointer"
                >
                  <span className="text-[var(--ink-muted)]">← {e.relation}</span>
                  <span style={{ color: 'var(--status-valid)' }}>{e.sourceId}</span>
                </button>
              ))}
              {outgoing.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onSelectTarget({ kind: 'node', id: e.targetId })}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 border border-[var(--border-hairline)] hover:bg-[var(--bg-hover)] rounded-[2px] font-mono cursor-pointer"
                >
                  <span className="text-[var(--ink-muted)]">{e.relation} →</span>
                  <span style={{ color: 'var(--status-stale)' }}>{e.targetId}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="p-4 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => onTraceLineage(node.id)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[13px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
        >
          Trace Lineage
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
}
