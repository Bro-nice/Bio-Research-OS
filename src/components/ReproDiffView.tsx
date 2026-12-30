import { useMemo, useState } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { computeReproDiff, diffTextLines } from '../lib/reproDiff';
import type { ResearchProject } from '../lib/types';

interface ReproDiffViewProps {
  project: ResearchProject;
}

export function ReproDiffView({ project }: ReproDiffViewProps) {
  const runs = project.pipelineRuns;
  const [runAId, setRunAId] = useState<string>(runs[1]?.id ?? runs[0]?.id ?? '');
  const [runBId, setRunBId] = useState<string>(runs[0]?.id ?? '');
  const [cellAId, setCellAId] = useState<string>(project.notebookCells[0]?.id ?? '');
  const [cellBId, setCellBId] = useState<string>(
    project.notebookCells[1]?.id ?? project.notebookCells[0]?.id ?? ''
  );

  const runA = runs.find((r) => r.id === runAId) ?? runs[1] ?? runs[0];
  const runB = runs.find((r) => r.id === runBId) ?? runs[0];

  const diff = useMemo(() => {
    if (!runA || !runB) return null;
    return computeReproDiff(runA, runB, project);
  }, [runA, runB, project]);

  const cellA = project.notebookCells.find((c) => c.id === cellAId);
  const cellB = project.notebookCells.find((c) => c.id === cellBId);
  const cellLines = useMemo(() => {
    if (!cellA || !cellB) return [];
    return diffTextLines(cellA.code, cellB.code);
  }, [cellA, cellB]);

  if (runs.length === 0) {
    return (
      <section className="p-8 border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] text-center space-y-2">
        <GitCompareArrows className="w-5 h-5 mx-auto text-[var(--ink-muted)]" />
        <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">No pipeline runs to compare yet</h2>
        <p className="text-[12px] text-[var(--ink-muted)]">
          Execute at least one pipeline run (ideally two with different thresholds or methods) to compare parameter shifts, flipped genes, and log2FC overlays.
        </p>
      </section>
    );
  }

  const maxCoord = Math.max(
    2.5,
    ...(diff?.pairedPoints.flatMap((p) => [Math.abs(p.lfcA), Math.abs(p.lfcB)]) ?? [2.5])
  );
  const w = 440;
  const h = 260;
  const pad = { l: 48, r: 20, t: 18, b: 38 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  const sx = (v: number) => pad.l + ((v + maxCoord) / (2 * maxCoord)) * iw;
  const sy = (v: number) => pad.t + ih - ((v + maxCoord) / (2 * maxCoord)) * ih;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px]">
        <div className="flex items-center gap-2 font-medium text-[var(--ink-primary)]">
          <GitCompareArrows className="w-4 h-4 text-[var(--accent-focus)]" />
          <span>Reproducibility Diff</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[var(--ink-muted)]">
            <span>Run A</span>
            <select
              value={runA?.id ?? ''}
              onChange={(e) => setRunAId(e.target.value)}
              className="px-2 py-1 font-mono bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.statMethod ?? 'welch'})
                </option>
              ))}
            </select>
          </label>
          <span className="text-[var(--ink-muted)]">vs</span>
          <label className="flex items-center gap-1.5 text-[var(--ink-muted)]">
            <span>Run B</span>
            <select
              value={runB?.id ?? ''}
              onChange={(e) => setRunBId(e.target.value)}
              className="px-2 py-1 font-mono bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.statMethod ?? 'welch'})
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {diff && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-[12px]">
            <div className="p-3 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px]">
              <div className="text-[var(--ink-muted)]">Parameter changes</div>
              <div className="text-[18px] font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {diff.paramDeltas.length}
              </div>
            </div>
            <div className="p-3 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px]">
              <div className="text-[var(--ink-muted)]">Flipped genes</div>
              <div
                className="text-[18px] font-mono tabular-nums font-semibold"
                style={{ color: diff.flippedGenes.length > 0 ? 'var(--status-stale)' : 'var(--status-valid)' }}
              >
                {diff.flippedGenes.length}
              </div>
            </div>
            <div className="p-3 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px]">
              <div className="text-[var(--ink-muted)]">Up / Down delta</div>
              <div className="text-[18px] font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {diff.upDelta >= 0 ? `+${diff.upDelta}` : diff.upDelta} /{' '}
                {diff.downDelta >= 0 ? `+${diff.downDelta}` : diff.downDelta}
              </div>
            </div>
            <div className="p-3 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px]">
              <div className="text-[var(--ink-muted)]">Verified notebook cells</div>
              <div className="text-[18px] font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {diff.notebookSummary.verifiedCells}/{diff.notebookSummary.totalCells}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Parameter deltas + Claim statuses */}
            <div className="space-y-4">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[12px] font-semibold text-[var(--ink-primary)]">
                  Parameter Deltas
                </div>
                {diff.paramDeltas.length === 0 ? (
                  <p className="p-3.5 text-[12px] text-[var(--ink-muted)]">
                    Identical parameters across {diff.runAId} and {diff.runBId}.
                  </p>
                ) : (
                  <table className="w-full text-[12px] font-mono">
                    <thead className="bg-[var(--bg-panel)]/50 text-[var(--ink-muted)]">
                      <tr>
                        <th className="text-left px-3 py-1.5">Parameter</th>
                        <th className="text-left px-3 py-1.5">{diff.runAId}</th>
                        <th className="text-left px-3 py-1.5">{diff.runBId}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diff.paramDeltas.map((d) => (
                        <tr key={d.key} className="border-t border-[var(--border-hairline)]">
                          <td className="px-3 py-1.5 text-[var(--ink-primary)]">{d.key}</td>
                          <td className="px-3 py-1.5 text-[var(--ink-muted)]">{d.before}</td>
                          <td className="px-3 py-1.5 font-medium" style={{ color: 'var(--accent-focus)' }}>
                            {d.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[12px] font-semibold text-[var(--ink-primary)]">
                  Claim Status Snapshot ({diff.claimSnapshots.length})
                </div>
                <div className="divide-y divide-[var(--border-hairline)] max-h-[200px] overflow-y-auto">
                  {diff.claimSnapshots.length === 0 ? (
                    <p className="p-3.5 text-[12px] text-[var(--ink-muted)]">No claims recorded.</p>
                  ) : (
                    diff.claimSnapshots.map((c) => (
                      <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-[var(--ink-muted)] mr-2">{c.id}</span>
                          <span className="text-[var(--ink-primary)]">{c.label}</span>
                        </div>
                        <span
                          className="font-mono text-[11px] shrink-0"
                          style={{
                            color:
                              c.status === 'VALID'
                                ? 'var(--status-valid)'
                                : c.status === 'INVALIDATED'
                                  ? 'var(--status-invalid)'
                                  : 'var(--status-stale)',
                          }}
                        >
                          {c.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Paired log2FC SVG Scatter Overlay */}
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-[var(--ink-primary)]">
                  log2FC Overlay ({diff.runAId} vs {diff.runBId})
                </span>
                <span className="font-mono text-[var(--ink-muted)]">
                  {diff.totalSharedGenes} shared genes
                </span>
              </div>
              <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto" role="img" aria-label="Paired log2FC reproducibility scatter">
                <rect width={w} height={h} fill="var(--bg-canvas)" stroke="var(--border-hairline)" />
                <line
                  x1={sx(-maxCoord)}
                  y1={sy(-maxCoord)}
                  x2={sx(maxCoord)}
                  y2={sy(maxCoord)}
                  stroke="var(--border-strong)"
                  strokeDasharray="4 3"
                />
                <line x1={sx(0)} y1={pad.t} x2={sx(0)} y2={pad.t + ih} stroke="var(--border-hairline)" />
                <line x1={pad.l} y1={sy(0)} x2={pad.l + iw} y2={sy(0)} stroke="var(--border-hairline)" />
                {diff.pairedPoints.map((pt) => (
                  <g key={pt.gene}>
                    <circle
                      cx={sx(pt.lfcA)}
                      cy={sy(pt.lfcB)}
                      r={pt.flipped ? 5 : 3.2}
                      fill={pt.flipped ? 'var(--status-stale)' : 'var(--accent-focus)'}
                      fillOpacity={pt.flipped ? 0.95 : 0.65}
                    >
                      <title>
                        {pt.gene}: {diff.runAId}={pt.lfcA} ({pt.regA}), {diff.runBId}={pt.lfcB} ({pt.regB})
                      </title>
                    </circle>
                    {pt.flipped && (
                      <text
                        x={sx(pt.lfcA) + 6}
                        y={sy(pt.lfcB) - 4}
                        fontSize="10"
                        fill="var(--ink-primary)"
                        fontFamily="ui-monospace, monospace"
                      >
                        {pt.gene}
                      </text>
                    )}
                  </g>
                ))}
                <text x={w / 2} y={h - 10} textAnchor="middle" fontSize="11" fill="var(--ink-secondary)">
                  {diff.runAId} log2FC
                </text>
                <text
                  x={14}
                  y={h / 2}
                  textAnchor="middle"
                  fontSize="11"
                  fill="var(--ink-secondary)"
                  transform={`rotate(-90 14 ${h / 2})`}
                >
                  {diff.runBId} log2FC
                </text>
              </svg>
            </div>
          </div>

          {/* Flipped Genes Table */}
          {diff.flippedGenes.length > 0 && (
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] overflow-x-auto">
              <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[12px] font-semibold text-[var(--ink-primary)]">
                Flipped Significance Genes ({diff.flippedGenes.length})
              </div>
              <table className="w-full text-[12px] font-mono tabular-nums">
                <thead className="bg-[var(--bg-panel)]/50 text-[var(--ink-muted)]">
                  <tr>
                    <th className="text-left px-3 py-1.5">Gene</th>
                    <th className="text-left px-3 py-1.5">{diff.runAId}</th>
                    <th className="text-left px-3 py-1.5">{diff.runBId}</th>
                    <th className="text-right px-3 py-1.5">Δlog2FC</th>
                    <th className="text-right px-3 py-1.5">padj (A → B)</th>
                  </tr>
                </thead>
                <tbody>
                  {diff.flippedGenes.map((g) => (
                    <tr key={g.gene} className="border-t border-[var(--border-hairline)]">
                      <td className="px-3 py-1.5 font-semibold text-[var(--ink-primary)]">{g.gene}</td>
                      <td className="px-3 py-1.5">{g.regA}</td>
                      <td className="px-3 py-1.5" style={{ color: 'var(--status-stale)' }}>
                        {g.regB}
                      </td>
                      <td className="px-3 py-1.5 text-right">{g.deltaLfc >= 0 ? `+${g.deltaLfc}` : g.deltaLfc}</td>
                      <td className="px-3 py-1.5 text-right text-[var(--ink-muted)]">
                        {g.padjA.toExponential(2)} → {g.padjB.toExponential(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Notebook Cell Code Diff */}
          {project.notebookCells.length >= 2 && (
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] overflow-hidden">
              <div className="px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-semibold text-[var(--ink-primary)]">Notebook Cell Code Diff</span>
                <div className="flex items-center gap-2 font-mono">
                  <select
                    value={cellAId}
                    onChange={(e) => setCellAId(e.target.value)}
                    className="px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
                  >
                    {project.notebookCells.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · {c.title}
                      </option>
                    ))}
                  </select>
                  <span className="text-[var(--ink-muted)]">vs</span>
                  <select
                    value={cellBId}
                    onChange={(e) => setCellBId(e.target.value)}
                    className="px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
                  >
                    {project.notebookCells.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <pre
                className="p-3 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[220px]"
                style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
              >
                {cellLines.slice(0, 120).map((line, idx) => (
                  <div
                    key={idx}
                    style={{
                      color:
                        line.kind === 'added'
                          ? '#86efac'
                          : line.kind === 'removed'
                            ? '#fca5a5'
                            : undefined,
                    }}
                  >
                    {line.kind === 'added' ? '+ ' : line.kind === 'removed' ? '- ' : '  '}
                    {line.text}
                  </div>
                ))}
              </pre>
            </div>
          )}
        </>
      )}
    </section>
  );
}
