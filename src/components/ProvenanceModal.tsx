import { useState } from 'react';
import { ArrowRight, Check, Copy, Lock, X } from 'lucide-react';
import { traceProvenanceChain } from '../lib/provenance';
import type { ResearchProject } from '../lib/types';

interface ProvenanceModalProps {
  nodeId: string | null;
  project: ResearchProject;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
}

export function ProvenanceModal({
  nodeId,
  project,
  onClose,
  onSelectNode,
}: ProvenanceModalProps) {
  const [copied, setCopied] = useState(false);

  if (!nodeId) return null;
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) return null;

  const handleCopySha = async () => {
    if (!node.provenance.checksumSha256) return;
    try {
      await navigator.clipboard.writeText(node.provenance.checksumSha256);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const chain = traceProvenanceChain(
    { projectId: project.id, nodes: project.nodes, edges: project.edges },
    node.id
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Provenance inspector for ${node.id}`}
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
              <span>{node.id}</span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{node.type}</span>
              {node.provenance.immutable && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#0F766E]">
                    <Lock className="w-3 h-3" /> Immutable
                  </span>
                </>
              )}
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1">{node.label}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close provenance inspector"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto text-sm">
          <p className="text-slate-700 leading-relaxed">{node.description}</p>

          {/* Technical Provenance Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">Tool &amp; Version</div>
              <div className="font-mono font-medium text-slate-900 mt-0.5">
                {node.provenance.toolName ?? '—'} {node.provenance.toolVersion ?? ''}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">Source Input / Citation</div>
              <div className="font-mono font-medium text-slate-900 mt-0.5 truncate">
                {node.provenance.sourceFile ?? node.doi ?? node.pmid ?? '—'}
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="text-slate-500">Actor</div>
              <div className="font-medium text-slate-900 mt-0.5">
                {node.provenance.actorName} ({node.provenance.actor})
              </div>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded p-3">
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span>SHA-256 Digest</span>
                {node.provenance.checksumSha256 && (
                  <button
                    type="button"
                    onClick={handleCopySha}
                    aria-label="Copy full SHA-256 digest"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-[#0F766E]" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copy
                      </>
                    )}
                  </button>
                )}
              </div>
              <div className="font-mono text-slate-900 mt-0.5 truncate" title={node.provenance.checksumSha256}>
                {node.provenance.checksumSha256 ?? 'not recorded'}
              </div>
            </div>
          </div>

          {node.epistemic && (
            <div
              className={`rounded-md border p-3.5 text-xs space-y-1 ${
                node.epistemic.status === 'VALID'
                  ? 'bg-teal-50/70 border-teal-200 text-teal-950'
                  : node.epistemic.status === 'STALE'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}
            >
              <div className="flex items-center justify-between font-mono font-semibold">
                <span>Epistemic Status: {node.epistemic.status}</span>
                {node.epistemic.delta !== undefined && (
                  <span>
                    Δ {node.epistemic.delta >= 0 ? '+' : ''}
                    {node.epistemic.delta}
                  </span>
                )}
              </div>
              <p className="leading-relaxed">{node.epistemic.reason}</p>
              {node.epistemic.previousValue !== undefined && node.epistemic.currentValue !== undefined && (
                <div className="font-mono text-[11px] opacity-80">
                  {String(node.epistemic.previousValue)} → {String(node.epistemic.currentValue)}
                </div>
              )}
            </div>
          )}

          {(node.provenance.dockerImage || node.provenance.stdoutSha256 || node.provenance.exitCode !== undefined) && (
            <div className="space-y-1 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
              {node.provenance.dockerImage && (
                <div>
                  <span className="text-slate-500">Container: </span>
                  {node.provenance.dockerImage}
                </div>
              )}
              {node.provenance.containerDigest && (
                <div className="truncate">
                  <span className="text-slate-500">Digest: </span>
                  {node.provenance.containerDigest}
                </div>
              )}
              {node.provenance.stdoutSha256 && (
                <div className="truncate">
                  <span className="text-slate-500">stdout SHA-256: </span>
                  {node.provenance.stdoutSha256}
                </div>
              )}
              {node.provenance.exitCode !== undefined && (
                <div>
                  <span className="text-slate-500">Exit Code: </span>
                  {node.provenance.exitCode}
                </div>
              )}
            </div>
          )}

          {node.provenance.parameters && Object.keys(node.provenance.parameters).length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-700">Recorded Parameters</h3>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded font-mono text-xs text-slate-800 overflow-x-auto">
                {JSON.stringify(node.provenance.parameters, null, 2)}
              </pre>
            </div>
          )}

          {node.provenance.codeSnippet && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-700">Exact Code / Command Snippet</h3>
              <pre className="p-3.5 bg-[#0F172A] text-slate-100 rounded font-mono text-xs overflow-x-auto whitespace-pre-wrap">
                {node.provenance.codeSnippet}
              </pre>
            </div>
          )}

          {/* Ancestor Lineage Trace */}
          <div className="space-y-2.5 pt-3 border-t border-slate-200">
            <h3 className="text-xs font-semibold text-slate-700">
              Complete Lineage Chain ({chain.nodes.length} entities)
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {chain.nodes.map((n, idx) => (
                <div key={n.id} className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectNode(n.id)}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded border cursor-pointer transition-colors ${
                      n.id === node.id
                        ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]'
                        : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {n.id} ({n.type})
                  </button>
                  {idx < chain.nodes.length - 1 && (
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
