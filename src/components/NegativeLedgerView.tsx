import { useState } from 'react';
import { Plus } from 'lucide-react';
import { formatShortTime } from '../lib/format';
import type { NegativeResultEntry, ResearchProject } from '../lib/types';

interface NegativeLedgerViewProps {
  project: ResearchProject;
  onArchiveNegativeResult: (payload: {
    kind: NegativeResultEntry['kind'];
    title: string;
    rationale: string;
    evidenceIds: string[];
  }) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
}

export function NegativeLedgerView({
  project,
  onArchiveNegativeResult,
  onInspectNode,
}: NegativeLedgerViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [kind, setKind] = useState<NegativeResultEntry['kind']>('rejected_branch');
  const [title, setTitle] = useState('');
  const [rationale, setRationale] = useState('');
  const [evidence, setEvidence] = useState('');
  const [error, setError] = useState('');

  const discarded = project.discardedBranches ?? [];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await onArchiveNegativeResult({
        kind,
        title: title.trim(),
        rationale: rationale.trim(),
        evidenceIds: evidence
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setTitle('');
      setRationale('');
      setEvidence('');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive entry.');
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Negative Ledger
          </h1>
          <p className="text-[13px] text-[var(--ink-muted)]">
            Archived dead ends, failed QC runs, and null hypotheses preserved against publication bias.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-[var(--ink-primary)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Archive Entry
        </button>
      </header>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="p-5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] grid grid-cols-1 md:grid-cols-3 gap-3 text-[13px]"
        >
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as NegativeResultEntry['kind'])}
            className="px-3 py-2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          >
            <option value="rejected_branch">rejected_branch</option>
            <option value="null_hypothesis">null_hypothesis</option>
            <option value="failed_qc">failed_qc</option>
          </select>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g., Null response in BRCA1 locus)"
            className="px-3 py-2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-2"
          />
          <textarea
            rows={2}
            required
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
            placeholder="Document why this hypothesis or run was rejected…"
            className="px-3 py-2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] md:col-span-2"
          />
          <div className="flex flex-col gap-2">
            <input
              type="text"
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="Evidence IDs (comma separated)"
              className="px-3 py-2 font-mono text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
            />
            <button
              type="submit"
              className="px-3 py-2 text-[13px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] cursor-pointer"
            >
              Commit Entry
            </button>
          </div>
          {error && (
            <p className="md:col-span-3 text-[12px]" style={{ color: 'var(--status-invalid)' }}>
              {error}
            </p>
          )}
        </form>
      )}

      {discarded.length === 0 ? (
        <div className="py-16 border border-[var(--border-hairline)] rounded-[2px] text-center space-y-3">
          <p className="text-[13px] text-[var(--ink-muted)]">
            No discarded branches or null hypotheses recorded yet.
          </p>
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="px-3.5 py-1.5 text-[13px] font-medium border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Record First Negative Result
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-t border-b border-[var(--border-hairline)]">
          {discarded.map((entry) => (
            <article key={entry.id} className="py-4 space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="font-mono text-[12px] font-medium text-[var(--ink-primary)]">
                    {entry.id}
                  </span>
                  <span className="font-mono text-[12px] text-[var(--ink-muted)]">{entry.kind}</span>
                  <h2 className="font-editorial text-[17px] font-medium text-[var(--ink-primary)]">
                    {entry.title}
                  </h2>
                </div>
                <span className="font-mono text-[12px] tabular-nums text-[var(--ink-muted)]">
                  {entry.archivedBy} · {formatShortTime(entry.archivedAt)}
                </span>
              </div>
              <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed max-w-[70ch]">
                {entry.rationale}
              </p>
              {entry.evidenceIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2.5 pt-0.5 font-mono text-[12px]">
                  {entry.evidenceIds.map((ev) => (
                    <button
                      key={ev}
                      type="button"
                      onClick={() => onInspectNode(ev)}
                      style={{ color: 'var(--accent-focus)' }}
                      className="hover:underline cursor-pointer"
                    >
                      [{ev}]
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
