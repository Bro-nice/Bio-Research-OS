import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Database,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { SanitizedShareSnapshotPayload } from '../lib/types';

interface ShareSnapshotViewProps {
  token: string;
}

interface PublicSnapshotResponse {
  snapshot?: {
    id: string;
    createdAt: string;
    createdBy: string;
    includeRawReads: boolean;
    snapshotSha256: string;
    payload: SanitizedShareSnapshotPayload;
  };
  error?: string;
}

export function ShareSnapshotView({ token }: ShareSnapshotViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<PublicSnapshotResponse['snapshot'] | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetch(`/api/public/snapshots/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as PublicSnapshotResponse;
        if (cancelled) return;
        if (!res.ok || !data.snapshot) {
          setError(data.error || 'Snapshot not found or has been revoked.');
          setSnapshot(null);
        } else {
          setSnapshot(data.snapshot);
        }
      })
      .catch(() => {
        if (!cancelled) setError('Network error while loading public snapshot.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(window.location.href).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--surface-base)] text-[var(--ink-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        <span className="font-mono text-xs">Loading verifiable read-only snapshot...</span>
      </div>
    );
  }

  if (error || !snapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--surface-base)] p-6 text-center">
        <AlertTriangle className="h-9 w-9 text-amber-600 dark:text-amber-400" />
        <h1 className="mt-3 font-serif text-xl text-[var(--ink-primary)]">Snapshot Unavailable</h1>
        <p className="mt-1 max-w-md text-xs text-[var(--ink-secondary)]">
          {error || 'This read-only artifact snapshot link is invalid or has been revoked.'}
        </p>
        <a
          href="/"
          className="mt-5 flex items-center gap-1.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-4 py-2 font-mono text-xs text-[var(--ink-primary)] hover:border-[var(--accent-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Return to Workspace
        </a>
      </div>
    );
  }

  const { payload } = snapshot;

  return (
    <div className="min-h-screen bg-[var(--surface-base)] text-[var(--ink-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--surface-panel)] px-6 py-3.5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink-muted)]">
                Immutable Read-Only Artifact Snapshot · {snapshot.id}
              </div>
              <h1 className="font-serif text-lg font-medium text-[var(--ink-primary)]">
                {payload.projectSummary.title}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {payload.projectSummary.isDemoFixture && (
              <span className="rounded-[3px] border border-amber-500/50 bg-amber-500/12 px-2 py-1 font-mono text-[10px] uppercase text-amber-800 dark:text-amber-300">
                Synthetic Demo Fixture
              </span>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-1.5 font-mono text-[11px] hover:border-[var(--accent-primary)]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Link Copied' : 'Copy Share Link'}
            </button>
            <a
              href="/"
              className="rounded-[4px] bg-[var(--accent-primary)] px-3 py-1.5 font-mono text-[11px] text-white hover:opacity-90"
            >
              Open Bio-Research OS
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-6">
        <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
          <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
            {payload.projectSummary.researchQuestion}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-[var(--border-subtle)] pt-3 font-mono text-[10px] text-[var(--ink-muted)]">
            <span>SHA-256: {snapshot.snapshotSha256}</span>
            <span>Organism: {payload.projectSummary.organism}</span>
            <span>Assay: {payload.projectSummary.assay}</span>
            <span>Created: {new Date(snapshot.createdAt).toLocaleString()}</span>
            <span>Raw Reads Included: {snapshot.includeRawReads ? 'Yes (explicit opt-in)' : 'No (stripped)'}</span>
          </div>
        </div>

        {/* Method Parameters & DEG Summary */}
        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 space-y-2">
            <h2 className="font-serif text-base font-medium">Statistical Method Parameters</h2>
            <dl className="grid grid-cols-2 gap-2 font-mono text-xs">
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">Active Method</dt>
                <dd className="text-[var(--ink-primary)]">{payload.statParameters.activeMethod}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">|log2FC| Threshold</dt>
                <dd className="text-[var(--ink-primary)]">{payload.statParameters.lfcThreshold}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">padj Threshold</dt>
                <dd className="text-[var(--ink-primary)]">{payload.statParameters.padjThreshold}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">Min Phred QC</dt>
                <dd className="text-[var(--ink-primary)]">Q{payload.statParameters.minPhred}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 space-y-2">
            <h2 className="font-serif text-base font-medium">Key Quantification Summary</h2>
            <dl className="grid grid-cols-3 gap-2 font-mono text-xs">
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">Tested Genes</dt>
                <dd className="text-base font-semibold">{payload.degSummary.testedGenes}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">Up / Down</dt>
                <dd className="text-base font-semibold">
                  {payload.degSummary.upCount} / {payload.degSummary.downCount}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-[var(--ink-muted)]">Robust DEGs</dt>
                <dd className="text-base font-semibold text-emerald-700 dark:text-emerald-400">
                  {payload.degSummary.robustCount}
                </dd>
              </div>
            </dl>
            {payload.qcSummary && (
              <div className="border-t border-[var(--border-subtle)] pt-2 font-mono text-[10px] text-[var(--ink-muted)]">
                QC: {payload.qcSummary.verdict} · Mean Phred Q{payload.qcSummary.meanPhredQuality.toFixed(1)} · Q30{' '}
                {payload.qcSummary.q30Percent.toFixed(1)}% · GC {payload.qcSummary.gcPercent.toFixed(1)}%
              </div>
            )}
          </div>
        </section>

        {/* Top Regulated Loci */}
        {payload.degSummary.topGenes.length > 0 && (
          <section className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] overflow-hidden">
            <div className="border-b border-[var(--border-subtle)] px-4 py-2.5">
              <h2 className="font-serif text-base font-medium">Top Regulated Loci</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-base)] text-[10px] uppercase text-[var(--ink-muted)]">
                    <th scope="col" className="px-4 py-2">Gene</th>
                    <th scope="col" className="px-4 py-2">Pathway</th>
                    <th scope="col" className="px-4 py-2">log2FC</th>
                    <th scope="col" className="px-4 py-2">padj</th>
                    <th scope="col" className="px-4 py-2">Call</th>
                    <th scope="col" className="px-4 py-2">Robustness</th>
                  </tr>
                </thead>
                <tbody>
                  {payload.degSummary.topGenes.map((g) => (
                    <tr key={g.gene} className="border-b border-[var(--border-subtle)] last:border-b-0">
                      <td className="px-4 py-2 font-semibold">{g.gene}</td>
                      <td className="px-4 py-2 text-[var(--ink-secondary)]">{g.pathway}</td>
                      <td className="px-4 py-2">{g.log2FoldChange.toFixed(2)}</td>
                      <td className="px-4 py-2">{g.padj.toExponential(2)}</td>
                      <td className="px-4 py-2">{g.regulation}</td>
                      <td className="px-4 py-2 text-[var(--ink-muted)]">{g.robustness ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Evidence Graph Nodes */}
        <section className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] overflow-hidden">
          <div className="border-b border-[var(--border-subtle)] px-4 py-2.5 flex items-center justify-between">
            <h2 className="font-serif text-base font-medium">
              Evidence Graph ({payload.nodes.length} nodes · {payload.edges.length} edges)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-base)] text-[10px] uppercase text-[var(--ink-muted)]">
                  <th scope="col" className="px-4 py-2">ID</th>
                  <th scope="col" className="px-4 py-2">Type</th>
                  <th scope="col" className="px-4 py-2">Label</th>
                  <th scope="col" className="px-4 py-2">Status</th>
                  <th scope="col" className="px-4 py-2">SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {payload.nodes.map((node) => (
                  <tr key={node.id} className="border-b border-[var(--border-subtle)] last:border-b-0">
                    <td className="px-4 py-2 font-semibold whitespace-nowrap">{node.id}</td>
                    <td className="px-4 py-2 uppercase text-[10px] text-[var(--ink-muted)]">{node.type}</td>
                    <td className="px-4 py-2 font-sans text-xs">{node.label}</td>
                    <td className="px-4 py-2">{node.status}</td>
                    <td className="px-4 py-2 text-[10px] text-[var(--ink-muted)]">
                      {node.checksumSha256 ? node.checksumSha256.slice(0, 12) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Negative-Result Ledger */}
        <section className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 space-y-2">
          <h2 className="font-serif text-base font-medium">
            Negative-Result Ledger ({payload.negativeResults.length})
          </h2>
          {payload.negativeResults.length === 0 ? (
            <p className="text-xs text-[var(--ink-muted)]">No discarded branches recorded in this snapshot.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {payload.negativeResults.map((nr) => (
                <li key={nr.id} className="py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[var(--ink-muted)]">
                    <span className="font-semibold text-[var(--ink-primary)]">{nr.id}</span>
                    <span>{nr.kind}</span>
                    <span>{new Date(nr.archivedAt).toLocaleDateString()}</span>
                  </div>
                  <div className="mt-0.5 font-medium text-[var(--ink-primary)]">{nr.title}</div>
                  <p className="mt-0.5 text-[var(--ink-secondary)]">{nr.rationale}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Opt-in Raw Read Excerpts */}
        {snapshot.includeRawReads && payload.rawReadsPreview && payload.rawReadsPreview.length > 0 && (
          <section className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4 space-y-3">
            <h2 className="flex items-center gap-2 font-serif text-base font-medium">
              <Database className="h-4 w-4" /> Opt-In Raw Sequencing Read Excerpts
            </h2>
            {payload.rawReadsPreview.map((item) => (
              <div key={item.datasetId} className="space-y-1">
                <div className="font-mono text-[10px] text-[var(--ink-muted)]">
                  {item.datasetId} · {item.name}
                </div>
                <pre className="overflow-x-auto rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3 font-mono text-[11px] text-[var(--ink-primary)]">
                  {item.excerpt}
                </pre>
              </div>
            ))}
          </section>
        )}

        <footer className="border-t border-[var(--border-subtle)] pt-4 pb-8 text-center font-mono text-[10px] text-[var(--ink-muted)]">
          {payload.ruoDisclaimer}
        </footer>
      </main>
    </div>
  );
}
