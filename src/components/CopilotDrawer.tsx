import { useState } from 'react';
import { Send, ShieldCheck, X } from 'lucide-react';
import { pluralize } from '../lib/format';
import { selectProjectStats } from '../lib/selectors';
import type { ChatMessage, CopilotMode, ResearchProject } from '../lib/types';

interface CopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  project: ResearchProject;
  onSendPrompt: (prompt: string, mode: CopilotMode) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  busy: boolean;
  draftSeed?: string;
}

const INTELLIGENCE_MODES: Array<{ id: CopilotMode; label: string; suggestion: string }> = [
  {
    id: 'interpret',
    label: 'Interpret',
    suggestion: 'Which genes had the highest fold-change and pathway impact?',
  },
  {
    id: 'critique',
    label: 'Critique',
    suggestion: 'Critique the statistical power, Welch vs. Wilcoxon sensitivity, and fixture limits.',
  },
  {
    id: 'next_experiment',
    label: 'Next Step',
    suggestion: 'Suggest next experimental validation steps given our findings and dead ends.',
  },
  {
    id: 'compare_literature',
    label: 'Literature',
    suggestion: 'Compare our DUSP6 and EGFR findings against the cited publications.',
  },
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
  const [mode, setMode] = useState<CopilotMode>('interpret');
  const [input, setInput] = useState(draftSeed ?? '');
  const [errorMsg, setErrorMsg] = useState('');

  if (!open) return null;

  const stats = selectProjectStats(project);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt) return;
    setErrorMsg('');
    setInput('');
    try {
      await onSendPrompt(prompt, mode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach AI Co-Pilot.');
    }
  };

  const renderMessageContent = (msg: ChatMessage) => {
    const parts = msg.content.split(/(\[(?:PRJ|DS|RES|TASK|PUB|CLM|NR)-[A-Za-z0-9-]+\]|\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
      const match = part.match(/^\[((?:PRJ|DS|RES|TASK|PUB|CLM|NR)-[A-Za-z0-9-]+)\]$/);
      if (match) {
        const nodeId = match[1];
        const exists =
          project.nodes.some((n) => n.id.toUpperCase() === nodeId.toUpperCase()) ||
          (project.discardedBranches ?? []).some((b) => b.id.toUpperCase() === nodeId.toUpperCase());
        return (
          <button
            key={i}
            type="button"
            disabled={!exists}
            onClick={() => exists && onInspectNode(nodeId)}
            style={exists ? { color: 'var(--accent-focus)' } : undefined}
            className="inline font-mono text-[12px] font-medium hover:underline mx-0.5 cursor-pointer disabled:text-[var(--ink-muted)] disabled:no-underline"
          >
            [{nodeId}]
          </button>
        );
      }
      const boldMatch = part.match(/^\*\*([^*]+)\*\*$/);
      if (boldMatch) return <strong key={i} className="font-semibold">{boldMatch[1]}</strong>;
      return <span key={i}>{part}</span>;
    });
  };

  const groundingLabel = (msg: ChatMessage): { word: string; pct: number; color: string } => {
    const pct = msg.verification?.coveragePercent ?? 0;
    if (project.isDemoFixture || msg.confidence === 'Demo-Fixture') {
      return { word: 'Demo-Fixture', pct: Math.max(25, pct), color: 'var(--status-stale)' };
    }
    if (msg.confidence === 'Speculation') {
      return { word: 'Speculation', pct: Math.max(18, pct), color: 'var(--status-stale)' };
    }
    if (msg.verification?.status === 'VERIFIED' && pct >= 70) {
      return { word: 'Grounded', pct, color: 'var(--status-valid)' };
    }
    return { word: 'Low', pct: Math.max(20, pct), color: 'var(--status-invalid)' };
  };

  const activeMode = INTELLIGENCE_MODES.find((m) => m.id === mode) ?? INTELLIGENCE_MODES[0];

  return (
    <aside
      aria-label="Bio-Research Co-Pilot"
      className="fixed top-[var(--topbar-height)] bottom-0 right-0 z-40 w-full max-w-[420px] bg-[var(--bg-elevated)] border-l border-[var(--border-hairline)] flex flex-col instrument-panel-ease"
    >
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">Research Co-Pilot</h2>
          <p className="text-[12px] text-[var(--ink-muted)] font-mono">{project.shortCode} · live context</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Co-Pilot"
          className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* AI Research Intelligence Modes */}
      <div className="px-4 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] flex items-center gap-1 overflow-x-auto">
        {INTELLIGENCE_MODES.map((item) => {
          const active = item.id === mode;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={`px-2.5 py-1 text-[12px] font-medium rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer instrument-ease border ${
                active
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                  : 'text-[var(--ink-muted)] border-transparent hover:text-[var(--ink-primary)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="p-3.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px] space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[var(--ink-primary)] font-medium">
            <span>Canonical Workspace Context</span>
            <span className="font-mono text-[var(--ink-muted)]">{project.id}</span>
          </div>
          <p className="text-[var(--ink-secondary)] leading-relaxed">
            {pluralize(stats.datasetCount, 'dataset')} · {pluralize(stats.resultCount, 'result')} ·{' '}
            {pluralize(stats.claimCount, 'claim')} ({stats.validClaims} valid, {stats.staleClaims} drifted,{' '}
            {stats.invalidatedClaims} broken) · {stats.sigTotalCount}/{stats.testedGenes} significant DEGs.
          </p>
        </div>

        {project.chatHistory.length === 0 && (
          <p className="text-[13px] text-[var(--ink-muted)] py-6 text-center">
            Select a mode above and ask a question to receive cited answers verified against live provenance.
          </p>
        )}

        {project.chatHistory.map((msg) => {
          const g = msg.role === 'assistant' ? groundingLabel(msg) : null;
          return (
            <div
              key={msg.id}
              className={`p-3.5 rounded-[2px] border text-[13px] leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-[var(--bg-panel)] border-[var(--border-hairline)] ml-6'
                  : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)] mb-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-medium text-[var(--ink-primary)] truncate">{msg.authorName}</span>
                  {msg.mode && (
                    <span className="font-mono text-[11px] px-1.5 py-0.25 border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-muted)]">
                      {msg.mode.replace('_', ' ')}
                    </span>
                  )}
                </div>
                {g && (
                  <span className="inline-flex items-center gap-2 font-mono shrink-0">
                    <span className="w-10 h-[3px] bg-[var(--bg-panel)] overflow-hidden inline-block">
                      <span
                        className="block h-full"
                        style={{ width: `${Math.min(100, g.pct)}%`, backgroundColor: g.color }}
                      />
                    </span>
                    <span style={{ color: g.color }}>{g.word}</span>
                  </span>
                )}
              </div>

              <div className="text-[var(--ink-primary)] whitespace-pre-wrap">
                {renderMessageContent(msg)}
              </div>

              {msg.piiRedactions && msg.piiRedactions.length > 0 && (
                <div
                  className="mt-2.5 px-2 py-1 rounded-[2px] text-[12px] font-mono"
                  style={{ color: 'var(--status-stale)', backgroundColor: 'var(--status-stale-bg)' }}
                >
                  Scrubbed: {msg.piiRedactions.map((r) => `${r.count}× ${r.kind}`).join(', ')}
                </div>
              )}

              {msg.injectionDetected && (
                <div
                  className="mt-2 px-2 py-1 rounded-[2px] text-[12px] font-mono"
                  style={{ color: 'var(--status-stale)', backgroundColor: 'var(--status-stale-bg)' }}
                >
                  Untrusted input isolated inside strict data delimiters.
                </div>
              )}

              {msg.ruoDisclaimer && (
                <div
                  className="mt-2 px-2 py-1.5 rounded-[2px] text-[11px] leading-snug border"
                  style={{
                    color: 'var(--status-stale)',
                    backgroundColor: 'var(--status-stale-bg)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  {msg.ruoDisclaimer}
                </div>
              )}

              {msg.citations && msg.citations.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-[var(--border-hairline)] flex flex-col gap-1 text-[12px]">
                  {msg.citations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onInspectNode(c.id)}
                      title={`${c.id} · ${c.label}`}
                      style={{ color: 'var(--accent-focus)' }}
                      className="text-left font-mono hover:underline whitespace-normal break-words leading-snug cursor-pointer"
                    >
                      {c.id} · {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {busy && (
          <div className="space-y-2 px-1">
            <div className="h-2.5 w-3/4 skeleton-line rounded-[1px]" />
            <div className="h-2.5 w-1/2 skeleton-line rounded-[1px]" />
          </div>
        )}

        {errorMsg && (
          <div
            className="p-3 text-[12px] border rounded-[2px]"
            style={{
              color: 'var(--status-invalid)',
              backgroundColor: 'var(--status-invalid-bg)',
              borderColor: 'var(--status-invalid)',
            }}
          >
            {errorMsg}
          </div>
        )}
      </div>

      <div className="p-4 border-t border-[var(--border-hairline)] space-y-3">
        <button
          type="button"
          onClick={() => setInput(activeMode.suggestion)}
          className="w-full text-left text-[12px] px-2.5 py-1.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] text-[var(--ink-secondary)] rounded-[2px] cursor-pointer instrument-ease"
        >
          Prompt idea ({activeMode.label}): {activeMode.suggestion}
        </button>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            aria-label="Ask the Bio-Research Co-Pilot"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask in ${activeMode.label} mode…`}
            className="flex-1 px-3 py-2 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-focus)]"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            aria-label="Send message to Co-Pilot"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-2 text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>

        <div className="flex items-center gap-1.5 text-[12px] text-[var(--ink-muted)]">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--status-valid)' }} />
          <span>Identifiers scrubbed before external API calls</span>
        </div>
      </div>
    </aside>
  );
}
