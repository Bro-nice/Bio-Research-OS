import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  FileText,
  FlaskConical,
  Lock,
  Plus,
  Upload,
  UserPlus,
} from 'lucide-react';
import { formatBytes, formatShortTime, pluralize } from '../lib/format';
import { selectProjectStats } from '../lib/selectors';
import type { DatasetFile, GraphNode, ResearchProject } from '../lib/types';

interface OverviewViewProps {
  project: ResearchProject;
  onUploadClick: () => void;
  onInviteClick: () => void;
  onNavigate: (tab: 'overview' | 'pipelines' | 'graph' | 'notebook' | 'visuals') => void;
  onInspectNode: (nodeId: string) => void;
  onOpenCopilot: (seedPrompt?: string) => void;
}

export function OverviewView({
  project,
  onUploadClick,
  onInviteClick,
  onNavigate,
  onInspectNode,
  onOpenCopilot,
}: OverviewViewProps) {
  const [bannerError, setBannerError] = useState(false);
  const [copiedHashId, setCopiedHashId] = useState<string | null>(null);

  const handleCopyHash = async (datasetId: string, hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHashId(datasetId);
      window.setTimeout(() => {
        setCopiedHashId((prev) => (prev === datasetId ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const stats = selectProjectStats(project);
  const latestRun = project.pipelineRuns[0];
  const qc = latestRun?.qcMetrics;
  const align = latestRun?.alignmentMetrics;

  return (
    <div className="space-y-9">
      {/* Broadsheet Monograph Title Spread — Zero outer card chrome */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between gap-8 lg:pr-2">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6E6A62]">
              <span className="font-mono text-[#141413]">{project.id}</span>
              <span aria-hidden="true">·</span>
              <span>{project.organism}</span>
              <span aria-hidden="true">·</span>
              <span>{project.assay}</span>
            </div>

            <h1 className="font-display text-[clamp(2.15rem,3.6vw,3.15rem)] font-medium tracking-[-0.025em] leading-[1.08] text-[#141413] text-balance max-w-[18ch]">
              {project.title}
            </h1>

            <p className="text-[16px] leading-[1.65] text-[#43413D] max-w-[58ch]">
              {project.researchQuestion}
            </p>

            {project.isDemoFixture && (
              <p className="text-xs text-[#8F5808] leading-relaxed max-w-[60ch]">
                <span className="font-mono font-semibold">Fixture disclosure:</span>{' '}
                Synthetic demo dataset prepared solely for workflow and provenance verification, not clinical evidence.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6E6A62]">
              {project.tags.map((tag, idx) => (
                <span key={tag} className="inline-flex items-center gap-3">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span>{tag}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-5 border-t border-[#DCD7CC]">
            <button
              type="button"
              onClick={() => onNavigate('pipelines')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium tracking-[0.01em] text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] transition-colors monograph-ease whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Open Pipeline
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenCopilot(
                  'Summarize the current differential expression results and epistemic claim status with exact citations.'
                )
              }
              className="text-xs font-medium text-[#141413] border-b border-[#141413]/40 hover:border-[#1B3F6E] hover:text-[#1B3F6E] pb-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Consult Co-Pilot
            </button>

            <button
              type="button"
              onClick={() => onNavigate('graph')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#43413D] hover:text-[#141413] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Living Evidence Graph
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Archival Copperplate Specimen Frame */}
        <figure className="lg:col-span-5 lg:border-l lg:border-[#DCD7CC] lg:pl-10 flex flex-col justify-between gap-3">
          <div className="flex-1 bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px] overflow-hidden min-h-[240px]">
            {!bannerError ? (
              <img
                src="/src/assets/images/monograph_hero_plate_1798479800010.jpg"
                alt="Archival technical engraving of a glass microfluidic sequencing flow cell"
                referrerPolicy="no-referrer"
                onError={() => setBannerError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
                <FlaskConical className="w-8 h-8 text-[#1B3F6E] mb-3" />
                <p className="font-display text-base text-[#141413]">Microfluidic Flow-Cell Plate</p>
                <p className="text-xs text-[#6E6A62] mt-1">{project.assay}</p>
              </div>
            )}
          </div>
          <figcaption className="text-[11.5px] font-display italic text-[#6E6A62] leading-snug">
            Plate 01 — Conceptual microfluidic flow-cell schematic for {project.shortCode} provenance tracking.
          </figcaption>
        </figure>
      </section>

      {/* Full-Width Hairline Quantitative Ledger (Tufte — zero cards, zero shadows) */}
      <section
        aria-label="Key study metrics"
        className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-[#DCD7CC] bg-[#FFFEFC] divide-y lg:divide-y-0 divide-x divide-[#DCD7CC]"
      >
        <div className="px-6 py-6 lg:py-7">
          <p className="text-xs text-[#6E6A62]">Sequencing quality</p>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-display text-[2rem] leading-none font-medium tabular-nums text-[#141413]">
              {qc ? `Q${qc.meanPhredQuality.toFixed(1)}` : '—'}
            </span>
            <span className="font-mono text-[11px] text-[#115E49]">
              {qc ? qc.verdict : 'pending'}
            </span>
          </div>
          <p className="mt-2 text-xs text-[#6E6A62] font-mono tabular-nums">
            {qc ? `${qc.totalReads} reads · min Q${stats.minPhredGoal}` : 'Run pipeline for QC'}
          </p>
        </div>

        <div className="px-6 py-6 lg:py-7">
          <p className="text-xs text-[#6E6A62]">Pseudo-alignment (quant.sf)</p>
          <div className="mt-2.5 flex items-baseline gap-1.5">
            <span className="font-display text-[2rem] leading-none font-medium tabular-nums text-[#141413]">
              {align ? `${align.mappingRatePercent.toFixed(1)}` : '—'}
            </span>
            <span className="font-mono text-xs text-[#6E6A62]">% mapped</span>
          </div>
          <p className="mt-2 text-xs text-[#6E6A62] font-mono tabular-nums">
            {align ? `${align.uniquelyMappedReads} unique · ${align.multiMappedReads} multi` : 'Awaiting alignment'}
          </p>
        </div>

        <div className="px-6 py-6 lg:py-7">
          <p className="text-xs text-[#6E6A62]">
            Significant DEGs ({stats.activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon' : 'Welch'} · exploratory)
          </p>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-display text-[2rem] leading-none font-medium tabular-nums text-[#141413]">
              {stats.sigTotalCount}
            </span>
            <span className="font-mono text-xs text-[#6E6A62]">/ {stats.testedGenes} tested</span>
          </div>
          <p className="mt-2 text-xs text-[#6E6A62] font-mono tabular-nums">
            {stats.sigUpCount} up · {stats.sigDownCount} down · {stats.robustCount} robust
          </p>
        </div>

        <div className="px-6 py-6 lg:py-7">
          <p className="text-xs text-[#6E6A62]">Epistemic evidence graph</p>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-display text-[2rem] leading-none font-medium tabular-nums text-[#141413]">
              {stats.nodeCount}
            </span>
            <span className="font-mono text-xs text-[#6E6A62]">entities</span>
          </div>
          <p className="mt-2 text-xs font-mono tabular-nums text-[#6E6A62]">
            <span className="text-[#115E49]">{stats.validClaims} valid</span>
            {' · '}
            <span className={stats.staleClaims > 0 ? 'text-[#8F5808] font-medium' : ''}>
              {stats.staleClaims} stale
            </span>
            {' · '}
            <span className={stats.invalidatedClaims > 0 ? 'text-[#9B2C2C] font-medium' : ''}>
              {stats.invalidatedClaims} invalid
            </span>
          </p>
        </div>
      </section>

      {/* Open Two-Column Archival Ledger */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        {/* Left: Accession Table + Editorial Goals */}
        <div className="lg:col-span-8 space-y-10">
          <div>
            <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-[#141413]">
              <div>
                <h2 className="font-display text-[22px] font-medium tracking-[-0.015em] text-[#141413]">
                  Registered Datasets
                </h2>
                <p className="text-xs text-[#6E6A62] mt-1">
                  Immutable raw files checksummed at ingest · {pluralize(stats.discardedCount, 'discarded branch')} archived.
                </p>
              </div>
              <button
                type="button"
                onClick={onUploadClick}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Register File
              </button>
            </div>

            {project.datasets.length === 0 ? (
              <div className="py-12 border-b border-[#DCD7CC] text-center space-y-3">
                <FileText className="w-7 h-7 text-[#C8C1B2] mx-auto" />
                <p className="font-display text-base text-[#141413]">No datasets registered yet</p>
                <p className="text-xs text-[#6E6A62]">
                  Upload a FASTQ read file or CSV count matrix to run pipelines.
                </p>
                <button
                  type="button"
                  onClick={onUploadClick}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] rounded-[2px] hover:bg-[#132F54] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add First Dataset
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#DCD7CC] text-xs font-medium text-[#6E6A62]">
                      <th className="py-3 pr-4 font-normal">Accession</th>
                      <th className="py-3 pr-4 font-normal">Specimen file</th>
                      <th className="py-3 pr-4 font-normal">Format</th>
                      <th className="py-3 pr-4 text-right font-normal">Size</th>
                      <th className="py-3 pr-4 font-normal">SHA-256 digest</th>
                      <th className="py-3 text-right font-normal">Lineage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCD7CC] text-sm">
                    {project.datasets.map((ds: DatasetFile) => (
                      <tr key={ds.id} className="hover:bg-[#FFFEFC]/80 transition-colors">
                        <td className="py-3.5 pr-4 font-mono text-xs font-medium text-[#141413] whitespace-nowrap">
                          {ds.id}
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="font-medium text-[#141413] truncate max-w-[260px]">
                            {ds.name}
                          </div>
                          <div className="text-xs text-[#6E6A62] mt-0.5 truncate max-w-[280px]">
                            {ds.uploadedBy} · {formatShortTime(ds.uploadedAt)}
                            {ds.isSyntheticFixture ? ' · synthetic fixture' : ''}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 font-mono text-xs text-[#43413D] uppercase whitespace-nowrap">
                          {ds.format}
                        </td>
                        <td className="py-3.5 pr-4 font-mono text-xs text-[#43413D] tabular-nums text-right whitespace-nowrap">
                          {formatBytes(ds.sizeBytes)}
                        </td>
                        <td className="py-3.5 pr-4 font-mono text-xs text-[#6E6A62] whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <Lock className="w-3 h-3 text-[#8F897D]" />
                            <span title={ds.checksumSha256}>{ds.checksumSha256.slice(0, 12)}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyHash(ds.id, ds.checksumSha256)}
                              aria-label={`Copy SHA-256 checksum for ${ds.id}`}
                              title={copiedHashId === ds.id ? 'Copied full SHA-256' : 'Copy full SHA-256'}
                              className="p-0.5 text-[#8F897D] hover:text-[#1B3F6E] transition-colors cursor-pointer"
                            >
                              {copiedHashId === ds.id ? (
                                <Check className="w-3 h-3 text-[#115E49]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </span>
                        </td>
                        <td className="py-3.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onInspectNode(ds.id)}
                            className="text-xs font-medium text-[#1B3F6E] hover:underline cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Editorial Study Objectives */}
          <div className="pt-2">
            <h3 className="font-display text-lg font-medium text-[#141413] pb-3 border-b border-[#DCD7CC]">
              Research Objectives
            </h3>
            <ol className="divide-y divide-[#DCD7CC]/80">
              {project.goals.map((goal, idx) => (
                <li key={idx} className="py-3.5 flex items-baseline gap-4 text-[14.5px] leading-relaxed text-[#43413D]">
                  <span className="font-display italic text-sm text-[#8F897D] tabular-nums shrink-0 w-6">
                    0{idx + 1}.
                  </span>
                  <span>{goal}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* Right Margin Column: Investigators & Chronological Provenance Ledger */}
        <aside className="lg:col-span-4 lg:border-l lg:border-[#DCD7CC] lg:pl-8 space-y-10">
          <div>
            <div className="flex items-end justify-between gap-2 pb-4 border-b border-[#141413]">
              <h2 className="font-display text-[20px] font-medium tracking-[-0.015em] text-[#141413]">
                Investigators
              </h2>
              <button
                type="button"
                onClick={onInviteClick}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1B3F6E] hover:underline whitespace-nowrap shrink-0 cursor-pointer pb-0.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Invite
              </button>
            </div>

            <div className="divide-y divide-[#DCD7CC]">
              {project.collaborators.map((collab) => (
                <div key={collab.userId} className="py-4 flex items-center gap-3.5">
                  {collab.avatarUrl ? (
                    <img
                      src={collab.avatarUrl}
                      alt={collab.name}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-[2px] object-cover border border-[#DCD7CC] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-[2px] bg-[#F0EDE6] border border-[#DCD7CC] flex items-center justify-center font-display text-sm font-medium text-[#141413] shrink-0">
                      {collab.name
                        .split(' ')
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join('')}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#141413] truncate">
                      {collab.name}
                    </div>
                    <div className="text-xs text-[#6E6A62] truncate mt-0.5">
                      {collab.role}
                    </div>
                    <div className="text-[11px] font-mono text-[#8F897D] truncate mt-0.5">
                      {collab.email}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h2 className="font-display text-[20px] font-medium tracking-[-0.015em] text-[#141413] pb-4 border-b border-[#DCD7CC]">
              Provenance Ledger
            </h2>
            <div className="divide-y divide-[#DCD7CC] max-h-[340px] overflow-y-auto pr-1">
              {project.activityLog.slice(0, 10).map((ev) => {
                const targetExists =
                  ev.targetNodeId &&
                  project.nodes.some((n: GraphNode) => n.id === ev.targetNodeId);
                return (
                  <div key={ev.id} className="py-3 text-xs space-y-1.5">
                    <p className="text-[#141413] leading-snug">{ev.action}</p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#6E6A62]">
                      <span>{ev.actorName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatShortTime(ev.timestamp)}</span>
                      {targetExists && ev.targetNodeId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => onInspectNode(ev.targetNodeId!)}
                            className="font-mono text-[#1B3F6E] hover:underline cursor-pointer"
                          >
                            {ev.targetNodeId}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      </section>
    </div>
  );
}
