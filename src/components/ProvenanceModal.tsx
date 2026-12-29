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
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-5 border-b border-[#DCD7CC] bg-[#F0EDE6] flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-[#6E6A62]">
              <span className="text-[#141413] font-semibold">{node.id}</span>
              <span aria-hidden="true">·</span>
              <span className="uppercase">{node.type}</span>
              {node.provenance.immutable && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#115E49]">
                    <Lock className="w-3 h-3" /> Immutable
                  </span>
                </>
              )}
            </div>
            <h2 className="font-display text-2xl font-medium text-[#141413] mt-1 leading-snug">
              {node.label}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close provenance inspector"
            className="p-1.5 text-[#6E6A62] hover:text-[#141413] hover:bg-[#DCD7CC]/50 rounded-[2px] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto text-sm">
          <p className="text-[#43413D] leading-relaxed">{node.description}</p>

          {/* Museum Accession Definition List */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-0 border-t border-b border-[#DCD7CC] text-xs">
            <div className="py-3 border-b border-[#DCD7CC]">
              <dt className="text-[#6E6A62]">Tool &amp; version</dt>
              <dd className="font-mono font-medium text-[#141413] mt-1">
                {node.provenance.toolName ?? '—'} {node.provenance.toolVersion ?? ''}
              </dd>
            </div>
            <div className="py-3 border-b border-[#DCD7CC]">
              <dt className="text-[#6E6A62]">Source input / citation</dt>
              <dd className="font-mono font-medium text-[#141413] mt-1 truncate">
                {node.provenance.sourceFile ?? node.doi ?? node.pmid ?? '—'}
              </dd>
            </div>
            <div className="py-3 border-b sm:border-b-0 border-[#DCD7CC]">
              <dt className="text-[#6E6A62]">Actor</dt>
              <dd className="font-medium text-[#141413] mt-1">
                {node.provenance.actorName} ({node.provenance.actor})
              </dd>
            </div>
            <div className="py-3">
              <dt className="flex items-center justify-between gap-2 text-[#6E6A62]">
                <span>SHA-256 digest</span>
                {node.provenance.checksumSha256 && (
                  <button
                    type="button"
                    onClick={handleCopySha}
                    aria-label="Copy full SHA-256 digest"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1B3F6E] hover:underline cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-[#115E49]" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" /> Copy
                      </>
                    )}
                  </button>
                )}
              </dt>
              <dd className="font-mono text-[#141413] mt-1 truncate" title={node.provenance.checksumSha256}>
                {node.provenance.checksumSha256 ?? 'not recorded'}
              </dd>
            </div>
          </dl>

          {node.epistemic && (
            <div
              className={`rounded-[2px] border p-4 text-xs space-y-1.5 ${
                node.epistemic.status === 'VALID'
                  ? 'bg-[#EBF4F0] border-[#B6D4C8] text-[#115E49]'
                  : node.epistemic.status === 'STALE'
                    ? 'bg-[#FBF3E2] border-[#E4CFA0] text-[#8F5808]'
                    : 'bg-[#FAEDED] border-[#E0B4B4] text-[#9B2C2C]'
              }`}
            >
              <div className="flex items-center justify-between font-mono font-semibold">
                <span>
                  {node.epistemic.status === 'VALID' ? '✓' : node.epistemic.status === 'STALE' ? '▲' : '✕'}{' '}
                  Epistemic Status: {node.epistemic.status}
                </span>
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
            <div className="space-y-1 text-xs font-mono text-[#43413D] bg-[#F7F5F0] border border-[#DCD7CC] rounded-[2px] p-4">
              {node.provenance.dockerImage && (
                <div>
                  <span className="text-[#6E6A62]">Container: </span>
                  {node.provenance.dockerImage}
                </div>
              )}
              {node.provenance.containerDigest && (
                <div className="truncate">
                  <span className="text-[#6E6A62]">Digest: </span>
                  {node.provenance.containerDigest}
                </div>
              )}
              {node.provenance.stdoutSha256 && (
                <div className="truncate">
                  <span className="text-[#6E6A62]">stdout SHA-256: </span>
                  {node.provenance.stdoutSha256}
                </div>
              )}
              {node.provenance.exitCode !== undefined && (
                <div>
                  <span className="text-[#6E6A62]">Exit Code: </span>
                  {node.provenance.exitCode}
                </div>
              )}
            </div>
          )}

          {node.provenance.parameters && Object.keys(node.provenance.parameters).length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-[#141413]">Recorded Parameters</h3>
              <pre className="p-3.5 bg-[#F7F5F0] border border-[#DCD7CC] rounded-[2px] font-mono text-xs text-[#141413] overflow-x-auto">
                {JSON.stringify(node.provenance.parameters, null, 2)}
              </pre>
            </div>
          )}

          {node.provenance.codeSnippet && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-medium text-[#141413]">Exact Code / Command Snippet</h3>
              <pre className="p-4 bg-[#141413] text-[#F7F5F0] rounded-[2px] font-mono text-xs overflow-x-auto whitespace-pre-wrap leading-relaxed">
                {node.provenance.codeSnippet}
              </pre>
            </div>
          )}

          <div className="space-y-2.5 pt-4 border-t border-[#DCD7CC]">
            <h3 className="text-xs font-medium text-[#141413]">
              Complete Lineage Chain ({chain.nodes.length} entities)
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {chain.nodes.map((n, idx) => (
                <div key={n.id} className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectNode(n.id)}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded-[2px] border cursor-pointer transition-colors ${
                      n.id === node.id
                        ? 'bg-[#141413] text-[#FFFEFC] border-[#141413]'
                        : 'bg-[#F7F5F0] text-[#141413] border-[#C8C1B2] hover:border-[#141413]'
                    }`}
                  >
                    {n.id} ({n.type})
                  </button>
                  {idx < chain.nodes.length - 1 && (
                    <ArrowRight className="w-3.5 h-3.5 text-[#8F897D]" />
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
