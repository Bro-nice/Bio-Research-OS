import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { pluralize } from '../lib/format';
import { selectProjectStats } from '../lib/selectors';
import type { ChatMessage, ResearchProject } from '../lib/types';

interface CopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  project: ResearchProject;
  onSendPrompt: (prompt: string) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  busy: boolean;
  draftSeed?: string;
}

const SUGGESTIONS = [
  'Which genes had the highest fold-change?',
  'Summarize the FASTQ quality control metrics.',
  'Suggest next experimental steps based on our resistance findings.',
  'What is the patient methylation status in this cohort?',
];

export function CopilotDrawer({
  open,
  onClose,
  project,
  onSendPrompt,
  onInspectNode,
  busy,
  draftSeed,
}: CopilotDrawerProps) {
  const [input, setInput] = useState(draftSeed ?? '');
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;

  const stats = selectProjectStats(project);
  const resultNodes = project.nodes.filter((n) => n.type === 'result');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt) return;
    setErrorMsg('');
    setInput('');
    try {
      await onSendPrompt(prompt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach AI Co-Pilot.');
    }
  };

  const renderMessageContent = (msg: ChatMessage) => {
    // Split bracketed citations into clickable buttons that jump straight to provenance inspector
    const parts = msg.content.split(/(\[(?:PRJ|DS|RES|TASK|PUB|CLM)-[A-Za-z0-9-]+\]|\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
      const match = part.match(/^\[((?:PRJ|DS|RES|TASK|PUB|CLM)-[A-Za-z0-9-]+)\]$/);
      if (match) {
        const nodeId = match[1];
        const exists = project.nodes.some((n) => n.id.toUpperCase() === nodeId.toUpperCase());
        return (
          <button
            key={i}
            type="button"
            disabled={!exists}
            onClick={() => exists && onInspectNode(nodeId)}
            className="inline font-mono text-[12px] font-medium text-[#1D4ED8] hover:underline mx-0.5 cursor-pointer disabled:text-slate-500 disabled:no-underline"
          >
            [{nodeId}]
          </button>
        );
      }
      const boldMatch = part.match(/^\*\*([^*]+)\*\*$/);
      if (boldMatch) {
        return (
          <strong key={i} className="font-semibold text-slate-900">
            {boldMatch[1]}
          </strong>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <aside
      aria-label="Bio-Research AI Co-Pilot"
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] bg-white border-l border-slate-200 flex flex-col shadow-xl"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Bio-Research Co-Pilot</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Grounded in {project.shortCode} · Automatic PII stripping
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Co-Pilot"
          className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-200/70 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Safeguard Strip */}
      <div className="px-4 py-2 bg-blue-50/60 border-b border-slate-200 flex items-center gap-2 text-[11px] text-slate-700">
        <ShieldCheck className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
        <span>
          Identifiers are scrubbed before external API calls. Claims without evidence are flagged.
        </span>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Live Canonical Context Card (always derived from active project state) */}
        <div className="rounded-lg p-3.5 text-xs bg-slate-50 border border-slate-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">Live Workspace Context</span>
            <button
              type="button"
              onClick={() => onInspectNode(project.id)}
              className="font-mono text-[11px] text-[#1D4ED8] hover:underline cursor-pointer"
            >
              [{project.id}]
            </button>
          </div>
          <p className="text-slate-600 leading-relaxed">
            Grounded in{' '}
            <strong className="font-medium text-slate-900">
              {pluralize(stats.datasetCount, 'immutable dataset')}
            </strong>
            ,{' '}
            <strong className="font-medium text-slate-900">
              {pluralize(stats.resultCount, 'result node')}
            </strong>
            ,{' '}
            <strong className="font-medium text-slate-900">
              {pluralize(stats.claimCount, 'claim')}
            </strong>{' '}
            ({stats.validClaims} valid · {stats.staleClaims} stale · {stats.invalidatedClaims} invalid), and{' '}
            <strong className="font-medium text-slate-900">
              {pluralize(stats.publicationCount, 'publication')}
            </strong>
            {stats.testedGenes > 0
              ? ` (${stats.sigTotalCount}/${stats.testedGenes} significant DEGs under ${stats.activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon' : 'Welch'}).`
              : '.'}
          </p>
          {project.isDemoFixture && (
            <p className="text-[11px] font-mono text-amber-800">
              Confidence capped at Demo-Fixture (synthetic dataset).
            </p>
          )}
          {resultNodes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {resultNodes.slice(0, 6).map((rn) => (
                <button
                  key={rn.id}
                  type="button"
                  onClick={() => onInspectNode(rn.id)}
                  title={rn.label}
                  className="font-mono text-[11px] text-[#1D4ED8] bg-white border border-slate-200 px-1.5 py-0.5 rounded hover:bg-blue-50 cursor-pointer"
                >
                  {rn.id}
                </button>
              ))}
              {resultNodes.length > 6 && (
                <span className="text-[11px] font-mono text-slate-500 self-center">
                  +{resultNodes.length - 6} more
                </span>
              )}
            </div>
          )}
        </div>

        {project.chatHistory.length === 0 && (
          <div className="text-xs text-slate-500 py-3 text-center">
            Ask a project-specific question to get cited answers verified against the live graph above.
          </div>
        )}

        {project.chatHistory.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-lg p-3.5 text-sm leading-relaxed border ${
              msg.role === 'user'
                ? 'bg-slate-50 border-slate-200 ml-6'
                : 'bg-white border-slate-200 mr-2'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1.5">
              <span className="font-medium text-slate-700">{msg.authorName}</span>
              {msg.confidence && (
                <span className="font-mono">Confidence: {msg.confidence}</span>
              )}
            </div>

            <div className="text-slate-800 whitespace-pre-wrap text-[13px]">
              {renderMessageContent(msg)}
            </div>

            {msg.piiRedactions && msg.piiRedactions.length > 0 && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 text-[11px] text-amber-800 bg-amber-50/70 rounded px-2 py-1.5">
                Scrubbed before API call:{' '}
                {msg.piiRedactions.map((r) => `${r.count}× ${r.kind}`).join(', ')}
              </div>
            )}

            {msg.verification && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    msg.verification.status === 'VERIFIED' ? 'text-[#0F766E]' : 'text-amber-700'
                  }`}
                >
                  {msg.verification.status === 'VERIFIED' ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <AlertTriangle className="w-3 h-3" />
                  )}
                  {msg.verification.status} · {msg.verification.coveragePercent}% sourced
                </span>
                {msg.verification.unverifiedSentences.length > 0 && (
                  <span className="text-amber-700">
                    {msg.verification.unverifiedSentences.length} flagged
                  </span>
                )}
              </div>
            )}

            {msg.citations && msg.citations.length > 0 && (
              <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-x-2.5 gap-y-1.5 text-[11px] text-slate-600">
                {msg.citations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onInspectNode(c.id)}
                    title={`${c.id} · ${c.label}`}
                    className="font-mono text-[#1D4ED8] hover:underline text-left max-w-full break-words cursor-pointer"
                  >
                    {c.id} · {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="text-xs text-slate-500 font-mono px-2">
            Verifying project context &amp; querying assistant…
          </div>
        )}

        {errorMsg && (
          <div className="p-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Suggestions & Input */}
      <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setInput(s)}
              className="text-left text-[11px] px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded transition-colors cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Ask the Bio-Research Co-Pilot"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about DEGs, QC, literature, or next steps…"
            className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message to Co-Pilot"
            className="p-2.5 text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 rounded-md transition-colors shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </aside>
  );
}
