import { useState } from 'react';
import {
  FileText,
  FlaskConical,
  GitBranch,
  Lock,
  Plus,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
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

  const latestRun = project.pipelineRuns[0];
  const qc = latestRun?.qcMetrics;
  const align = latestRun?.alignmentMetrics;
  const sigUp = project.degResults.filter((r) => r.regulation === 'Up').length;
  const sigDown = project.degResults.filter((r) => r.regulation === 'Down').length;
  const claimsCount = project.nodes.filter((n) => n.type === 'claim').length;
  const pubCount = project.nodes.filter((n) => n.type === 'publication').length;

  const formatBytes = (bytes: number) =>
    bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

  const formatShortTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-8">
      {/* Hero Split — Balanced 2-Column with Flow-Cell Visual */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 lg:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono">{project.id}</span>
              <span aria-hidden="true">·</span>
              <span>{project.organism}</span>
              <span aria-hidden="true">·</span>
              <span>{project.assay}</span>
            </div>

            <h1 className="text-2xl lg:text-3xl font-semibold tracking-tight text-slate-900 text-balance leading-tight">
              {project.title}
            </h1>

            <p className="text-[15px] leading-relaxed text-slate-600 max-w-2xl">
              {project.researchQuestion}
            </p>

            <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              {project.tags.map((tag, idx) => (
                <span key={tag} className="inline-flex items-center gap-3">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <span>#{tag}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigate('pipelines')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FlaskConical className="w-4 h-4" />
              Open Pipeline
            </button>
            <button
              type="button"
              onClick={() => onOpenCopilot('Summarize the current differential expression results with exact citations.')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ask Co-Pilot
            </button>
            <button
              type="button"
              onClick={() => onNavigate('graph')}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GitBranch className="w-4 h-4" />
              Trace Lineage
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden relative min-h-[220px] flex flex-col">
          {!bannerError ? (
            <img
              src="/src/assets/images/bio_os_overview_banner_1798361622277.jpg"
              alt="Isometric DNA sequencing flow cell laboratory setup"
              referrerPolicy="no-referrer"
              onError={() => setBannerError(true)}
              className="w-full h-full object-cover lg:h-full"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-50 via-blue-50/60 to-teal-50/40 flex flex-col items-center justify-center p-6 text-center">
              <FlaskConical className="w-10 h-10 text-[#1D4ED8] mb-3" />
              <p className="text-sm font-medium text-slate-700">Flow-Cell Genomics Workspace</p>
              <p className="text-xs text-slate-500 mt-1">{project.assay}</p>
            </div>
          )}
        </div>
      </section>

      {/* 4-Column Quantitative Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Sequencing Quality</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {qc ? `Q${qc.meanPhredQuality.toFixed(1)}` : '—'}
            </span>
            <span className="text-xs font-mono text-slate-500">
              {qc ? `${qc.verdict}` : 'pending'}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {qc ? `${qc.totalReads} reads · GC ${qc.gcPercent}%` : 'Run pipeline for QC'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Transcript Alignment</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {align ? `${align.mappingRatePercent.toFixed(1)}` : '—'}
            </span>
            <span className="text-xs font-mono text-slate-500">% mapped</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {align ? `${align.uniquelyMappedReads} unique · ${align.multiMappedReads} multi` : 'Awaiting alignment'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Significant DEGs</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {sigUp + sigDown}
            </span>
            <span className="text-xs font-mono text-slate-500">
              / {project.degResults.length} tested
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {sigUp} up · {sigDown} down (FDR 0.05)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Provenance Graph</p>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {project.nodes.length}
            </span>
            <span className="text-xs font-mono text-slate-500">nodes</span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {claimsCount} claims · {pubCount} papers · {project.edges.length} edges
          </p>
        </div>
      </section>

      {/* Main Content Grid: Datasets Table + Collaborators & Goals */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Registered Datasets</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable raw files checksummed at ingest and linked into the knowledge graph.
              </p>
            </div>
            <button
              type="button"
              onClick={onUploadClick}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Data
            </button>
          </div>

          {project.datasets.length === 0 ? (
            <div className="p-8 text-center">
              <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700">No datasets registered yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Upload a FASTQ read file or CSV count matrix to run pipelines.
              </p>
              <button
                type="button"
                onClick={onUploadClick}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Dataset
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">ID</th>
                    <th className="py-2.5 px-4">Filename</th>
                    <th className="py-2.5 px-4">Format</th>
                    <th className="py-2.5 px-4 text-right">Size</th>
                    <th className="py-2.5 px-4">SHA-256 Digest</th>
                    <th className="py-2.5 px-4 text-right">Provenance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {project.datasets.map((ds: DatasetFile) => (
                    <tr key={ds.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {ds.id}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 truncate max-w-[240px]">
                          {ds.name}
                        </div>
                        <div className="text-xs text-slate-500 truncate max-w-[260px]">
                          {ds.uploadedBy} · {formatShortTime(ds.uploadedAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 uppercase whitespace-nowrap">
                        {ds.format}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums text-right whitespace-nowrap">
                        {formatBytes(ds.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-500 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Lock className="w-3 h-3 text-slate-400" />
                          {ds.checksumSha256.slice(0, 12)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectNode(ds.id)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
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

          {/* Research Goals Footer */}
          <div className="px-6 py-4 bg-slate-50 border-t border-slate-200">
            <h3 className="text-xs font-semibold text-slate-600 mb-2">Study Goals</h3>
            <ul className="space-y-1.5 text-sm text-slate-700">
              {project.goals.map((goal, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span className="font-mono text-xs text-slate-400 pt-0.5 tabular-nums">
                    0{idx + 1}.
                  </span>
                  <span>{goal}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Right Column: Team & Immutable Audit Feed */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-500" />
                <h2 className="text-sm font-semibold text-slate-900">Collaborators</h2>
              </div>
              <button
                type="button"
                onClick={onInviteClick}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Invite
              </button>
            </div>
            <div className="mt-3 divide-y divide-slate-100">
              {project.collaborators.map((collab) => (
                <div key={collab.userId} className="py-2.5 flex items-center gap-3">
                  {collab.avatarUrl ? (
                    <img
                      src={collab.avatarUrl}
                      alt={collab.name}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                      {collab.name
                        .split(' ')
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join('')}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {collab.name}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {collab.role} · {collab.email}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 pb-3 border-b border-slate-100">
              Provenance Activity Log
            </h2>
            <div className="mt-3 space-y-3 max-h-[260px] overflow-y-auto pr-1">
              {project.activityLog.slice(0, 8).map((ev) => {
                const targetExists =
                  ev.targetNodeId &&
                  project.nodes.some((n: GraphNode) => n.id === ev.targetNodeId);
                return (
                  <div key={ev.id} className="text-xs border-b border-slate-100 last:border-b-0 pb-2.5 last:pb-0">
                    <div className="text-slate-800 leading-snug">{ev.action}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-500">
                      <span>{ev.actorName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{ev.actorType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatShortTime(ev.timestamp)}</span>
                      {targetExists && ev.targetNodeId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => onInspectNode(ev.targetNodeId!)}
                            className="text-[#1D4ED8] hover:underline font-mono cursor-pointer"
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
        </div>
      </section>
    </div>
  );
}
