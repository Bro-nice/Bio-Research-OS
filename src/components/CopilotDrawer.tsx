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
            className="inline font-mono text-[12px] font-medium text-[#1B3F6E] hover:underline mx-0.5 cursor-pointer disabled:text-[#8F897D] disabled:no-underline"
          >
            [{nodeId}]
          </button>
        );
      }
      const boldMatch = part.match(/^\*\*([^*]+)\*\*$/);
      if (boldMatch) {
        return (
          <strong key={i} className="font-semibold text-[#141413]">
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
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[430px] bg-[#F7F5F0] border-l border-[#C8C1B2] flex flex-col shadow-xl"
    >
      <div className="px-6 py-4 border-b border-[#DCD7CC] flex items-center justify-between gap-3 bg-[#FFFEFC]">
        <div>
          <h2 className="font-display text-lg font-medium text-[#141413]">Research Co-Pilot</h2>
          <p className="text-xs text-[#6E6A62] mt-0.5">
            Grounded in {project.shortCode} · Automatic PII redaction
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Co-Pilot"
          className="p-1.5 text-[#6E6A62] hover:text-[#141413] hover:bg-[#F0EDE6] rounded-[2px] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-6 py-2.5 bg-[#F0EDE6] border-b border-[#DCD7CC] flex items-center gap-2 text-[11px] text-[#43413D]">
        <ShieldCheck className="w-3.5 h-3.5 text-[#115E49] shrink-0" />
        <span>Identifiers are stripped before external API calls. Unsourced claims are flagged.</span>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        <div className="bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] p-4 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[#141413]">Live Workspace Context</span>
            <button
              type="button"
              onClick={() => onInspectNode(project.id)}
              className="font-mono text-[11px] text-[#1B3F6E] hover:underline cursor-pointer"
            >
              [{project.id}]
            </button>
          </div>
          <p className="text-[#43413D] leading-relaxed">
            Grounded in{' '}
            <strong className="font-medium text-[#141413]">
              {pluralize(stats.datasetCount, 'immutable dataset')}
            </strong>
            ,{' '}
            <strong className="font-medium text-[#141413]">
              {pluralize(stats.resultCount, 'result node')}
            </strong>
            ,{' '}
            <strong className="font-medium text-[#141413]">
              {pluralize(stats.claimCount, 'claim')}
            </strong>{' '}
            ({stats.validClaims} valid · {stats.staleClaims} stale · {stats.invalidatedClaims} invalid), and{' '}
            <strong className="font-medium text-[#141413]">
              {pluralize(stats.publicationCount, 'publication')}
            </strong>
            {stats.testedGenes > 0
              ? ` (${stats.sigTotalCount}/${stats.testedGenes} significant DEGs under ${stats.activeMethod === 'wilcoxon_ranksum' ? 'Wilcoxon' : 'Welch'}).`
              : '.'}
          </p>
          {project.isDemoFixture && (
            <p className="text-[11px] font-mono text-[#8F5808]">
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
                  className="font-mono text-[11px] text-[#1B3F6E] bg-[#F7F5F0] border border-[#DCD7CC] px-1.5 py-0.5 rounded-[2px] hover:border-[#1B3F6E] cursor-pointer"
                >
                  {rn.id}
                </button>
              ))}
              {resultNodes.length > 6 && (
                <span className="text-[11px] font-mono text-[#6E6A62] self-center">
                  +{resultNodes.length - 6} more
                </span>
              )}
            </div>
          )}
        </div>

        {project.chatHistory.length === 0 && (
          <div className="text-xs text-[#6E6A62] py-4 text-center">
            Ask a study-specific question to receive cited answers verified against the live graph.
          </div>
        )}

        {project.chatHistory.map((msg) => (
          <div
            key={msg.id}
            className={`rounded-[2px] p-4 text-sm leading-relaxed border ${
              msg.role === 'user'
                ? 'bg-[#F0EDE6] border-[#C8C1B2] ml-6'
                : 'bg-[#FFFEFC] border-[#DCD7CC] mr-2'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E6A62] mb-1.5">
              <span className="font-medium text-[#141413]">{msg.authorName}</span>
              {msg.confidence && (
                <span className="font-mono">Confidence: {msg.confidence}</span>
              )}
            </div>

            <div className="text-[#141413] whitespace-pre-wrap text-[13px]">
              {renderMessageContent(msg)}
            </div>

            {msg.piiRedactions && msg.piiRedactions.length > 0 && (
              <div className="mt-2.5 pt-2 border-t border-[#DCD7CC] text-[11px] text-[#8F5808] bg-[#FBF3E2] px-2 py-1.5 rounded-[2px]">
                Scrubbed before API call:{' '}
                {msg.piiRedactions.map((r) => `${r.count}× ${r.kind}`).join(', ')}
              </div>
            )}

            {msg.verification && (
              <div className="mt-2.5 pt-2 border-t border-[#DCD7CC] flex items-center justify-between text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    msg.verification.status === 'VERIFIED' ? 'text-[#115E49]' : 'text-[#8F5808]'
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
                  <span className="text-[#8F5808]">
                    {msg.verification.unverifiedSentences.length} flagged
                  </span>
                )}
              </div>
            )}

            {msg.citations && msg.citations.length > 0 && (
              <div className="mt-2 pt-2 border-t border-[#DCD7CC] flex flex-wrap gap-x-2.5 gap-y-1.5 text-[11px] text-[#6E6A62]">
                {msg.citations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onInspectNode(c.id)}
                    title={`${c.id} · ${c.label}`}
                    className="font-mono text-[#1B3F6E] hover:underline text-left max-w-full break-words cursor-pointer"
                  >
                    {c.id} · {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}

        {busy && (
          <div className="text-xs text-[#6E6A62] font-mono px-2">
            Verifying context &amp; querying assistant…
          </div>
        )}

        {errorMsg && (
          <div className="p-3 text-xs text-[#9B2C2C] bg-[#FAEDED] border border-[#E0B4B4] rounded-[2px]">
            {errorMsg}
          </div>
        )}
      </div>

      <div className="p-4 border-t border-[#DCD7CC] bg-[#FFFEFC] space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setInput(s)}
              className="text-left text-[11px] px-2.5 py-1 bg-[#F7F5F0] border border-[#DCD7CC] hover:border-[#141413] text-[#43413D] rounded-[2px] transition-colors cursor-pointer"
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
            className="flex-1 px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] focus:outline-none focus:ring-2 focus:ring-[#1B3F6E]"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message to Co-Pilot"
            className="p-2.5 text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] disabled:bg-[#C8C1B2] rounded-[2px] transition-colors shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </aside>
  );
}
