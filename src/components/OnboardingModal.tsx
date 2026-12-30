import { useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { STUDY_TEMPLATES, type StudyTemplate } from '../lib/templates';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onCreateFromTemplate: (template: StudyTemplate) => Promise<void>;
}

export function OnboardingModal({ open, onClose, onCreateFromTemplate }: OnboardingModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSelect = async (tpl: StudyTemplate) => {
    setBusyId(tpl.id);
    setError('');
    try {
      await onCreateFromTemplate(tpl);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to launch template.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Start from a ready-to-use study template"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md p-6 space-y-5 max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[var(--border-hairline)]">
          <div className="space-y-1">
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
              Zero-Config Study Templates
            </h2>
            <p className="text-[12.5px] text-[var(--ink-muted)]">
              Launch a complete workspace with pre-loaded pipeline specs and synthetic demo count matrices in one click.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close templates modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-[11.5px] font-mono px-3 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--status-stale)]">
          SYNTHETIC DEMO FIXTURE — template matrices are provided strictly for onboarding and workflow verification.
        </div>

        {error && (
          <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>
            {error}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {STUDY_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={busyId !== null}
              onClick={() => void handleSelect(tpl)}
              className="text-left p-4 border border-[var(--border-hairline)] hover:border-[var(--accent-focus)] bg-[var(--bg-panel)]/60 hover:bg-[var(--bg-hover)]/60 rounded-md flex flex-col justify-between gap-3 cursor-pointer instrument-ease disabled:opacity-50"
            >
              <div className="space-y-1.5">
                <div className="font-mono text-[11px] text-[var(--ink-muted)]">
                  {tpl.shortLabel} · {tpl.assay}
                </div>
                <div className="text-[14px] font-semibold text-[var(--ink-primary)] leading-snug">
                  {tpl.title}
                </div>
                <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
                  {tpl.summary}
                </p>
              </div>
              <div className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--accent-focus)]">
                {busyId === tpl.id ? 'Creating study…' : 'Launch template'}
                <ArrowRight className="w-3.5 h-3.5" />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
