import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { decryptPayloadE2EE, encryptPayloadE2EE, isE2EEEnvelope } from '../lib/e2ee';
import { formatShortTime, truncateHashMiddle } from '../lib/format';
import type { AuthUser, ResearchProject } from '../lib/types';

interface AuditEntry {
  seq: number;
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  action: string;
  resource: string;
  detail: string;
  prevHash: string;
  entryHash: string;
}

interface AuditVerification {
  valid: boolean;
  totalEntries: number;
  headHash: string;
  brokenAtSeq: number | null;
  checkedAt: string;
}

interface ComplianceViewProps {
  project: ResearchProject;
  user: AuthUser | null;
  onFetchAuditLogs: () => Promise<{ entries: AuditEntry[]; verification: AuditVerification }>;
  onExportGdprData: () => Promise<Record<string, unknown>>;
  onEraseAccount: (confirmPhrase: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

function downloadJson(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const READINESS_CONTROLS = [
  {
    area: 'End-to-End Payload Encryption',
    standard: 'HIPAA §164.312(a)(2)(iv) / GDPR Art. 32',
    status: 'Built-in',
    detail: 'Client-side AES-256-GCM + PBKDF2-SHA256 (100k iterations). Passphrases stay strictly in browser memory.',
  },
  {
    area: 'Immutable Audit Trail',
    standard: 'HIPAA §164.312(b) / 21 CFR Part 11',
    status: 'Built-in',
    detail: 'Append-only SHA-256 hash-chained SQLite WAL ledger with database triggers blocking UPDATE and DELETE.',
  },
  {
    area: 'PII Redaction Before External AI',
    standard: 'HIPAA Safe Harbor / GDPR Art. 25',
    status: 'Built-in',
    detail: 'Emails, phone numbers, SSNs, MRNs, and patient identifiers are stripped server-side before AI requests.',
  },
  {
    area: 'Data Portability & Erasure',
    standard: 'GDPR Art. 17 & Art. 20',
    status: 'Built-in',
    detail: 'Self-service JSON export of account records and typed-confirmation account anonymization/erasure.',
  },
  {
    area: 'Institutional BAA & Hosted KMS',
    standard: 'Hospital / Pharma Production',
    status: 'Deployment',
    detail: 'Requires your organization’s cloud BAA, TLS ingress, SSO/SCIM, and managed PostgreSQL encryption at rest.',
  },
];

export function ComplianceView({
  project,
  user,
  onFetchAuditLogs,
  onExportGdprData,
  onEraseAccount,
  onNotify,
}: ComplianceViewProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [loadingAudit, setLoadingAudit] = useState(true);

  const [e2eePassphrase, setE2eePassphrase] = useState('');
  const [e2eeInput, setE2eeInput] = useState(
    JSON.stringify(
      {
        projectId: project.id,
        title: project.title,
        datasetCount: project.datasets.length,
        note: 'Sensitive cohort metadata encrypted strictly in the browser before storage or sharing.',
      },
      null,
      2
    )
  );
  const [e2eeOutput, setE2eeOutput] = useState('');
  const [e2eeError, setE2eeError] = useState('');
  const [e2eeBusy, setE2eeBusy] = useState(false);

  const [eraseOpen, setEraseOpen] = useState(false);
  const [erasePhrase, setErasePhrase] = useState('');
  const [eraseBusy, setEraseBusy] = useState(false);
  const [eraseError, setEraseError] = useState('');

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await onFetchAuditLogs();
      setEntries(res.entries);
      setVerification(res.verification);
    } catch {
      // handled cleanly by empty state
    } finally {
      setLoadingAudit(false);
    }
  }, [onFetchAuditLogs]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  const handleEncrypt = async () => {
    setE2eeError('');
    setE2eeBusy(true);
    try {
      const env = await encryptPayloadE2EE(e2eeInput, e2eePassphrase, project.shortCode);
      setE2eeOutput(JSON.stringify(env, null, 2));
      onNotify('Encrypted payload with AES-256-GCM (client-side only)');
    } catch (err) {
      setE2eeError(err instanceof Error ? err.message : 'Encryption failed.');
    } finally {
      setE2eeBusy(false);
    }
  };

  const handleDecrypt = async () => {
    setE2eeError('');
    setE2eeBusy(true);
    try {
      const parsed = JSON.parse(e2eeOutput || e2eeInput);
      if (!isE2EEEnvelope(parsed)) {
        throw new Error('Paste a valid BIOOS_E2EE_V1 JSON envelope to decrypt.');
      }
      const plain = await decryptPayloadE2EE(parsed, e2eePassphrase);
      setE2eeOutput(plain);
      onNotify('Decrypted envelope locally in browser');
    } catch (err) {
      setE2eeError(err instanceof Error ? err.message : 'Decryption failed.');
    } finally {
      setE2eeBusy(false);
    }
  };

  const handleGdprExport = async () => {
    try {
      const bundle = await onExportGdprData();
      downloadJson(bundle, `bioos_gdpr_export_${user?.id ?? 'account'}.json`);
      onNotify('Downloaded GDPR personal data export');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export personal data.');
    }
  };

  const handleConfirmErase = async () => {
    setEraseError('');
    setEraseBusy(true);
    try {
      await onEraseAccount(erasePhrase);
      setEraseOpen(false);
      setErasePhrase('');
      onNotify('Account anonymized and erased per GDPR Art. 17 request');
    } catch (err) {
      setEraseError(err instanceof Error ? err.message : 'Unable to process erasure request.');
    } finally {
      setEraseBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-8 bg-[var(--bg-canvas)]">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1">
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
            Compliance &amp; Security
          </h1>
          <p className="text-[13px] text-[var(--ink-muted)] max-w-2xl">
            Client-side end-to-end encryption, tamper-evident hash-chained audit logs, and HIPAA/GDPR readiness controls.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAudit()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-md cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
          Verify Audit Chain
        </button>
      </header>

      {/* Readiness Matrix */}
      <section className="space-y-3">
        <h2 className="text-[14px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[var(--status-valid)]" />
          HIPAA &amp; GDPR Readiness Checklist
        </h2>
        <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-md">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)]">
                <th className="py-2.5 px-4 font-medium">Control</th>
                <th className="py-2.5 px-4 font-medium">Reference</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {READINESS_CONTROLS.map((c) => (
                <tr key={c.area}>
                  <td className="py-3 px-4 font-medium text-[var(--ink-primary)] whitespace-nowrap">{c.area}</td>
                  <td className="py-3 px-4 font-mono text-[11.5px] text-[var(--ink-muted)] whitespace-nowrap">{c.standard}</td>
                  <td
                    className="py-3 px-4 font-mono text-[11.5px] whitespace-nowrap"
                    style={{ color: c.status === 'Built-in' ? 'var(--status-valid)' : 'var(--status-stale)' }}
                  >
                    {c.status === 'Built-in' ? '● Built-in' : '▲ Deployment'}
                  </td>
                  <td className="py-3 px-4 text-[var(--ink-secondary)]">{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Client-Side E2EE Vault */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-5 space-y-4">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-2">
              <Lock className="w-4 h-4 text-[var(--accent-focus)]" />
              Client-Side End-to-End Encryption (AES-256-GCM)
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
              Encrypt or decrypt sensitive clinical notes and dataset manifests locally. Your passphrase is never sent to the server.
            </p>
          </div>

          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Passphrase (minimum 8 characters)</span>
            <input
              type="password"
              value={e2eePassphrase}
              onChange={(e) => setE2eePassphrase(e.target.value)}
              placeholder="Enter strong encryption passphrase"
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
            />
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Plaintext or Encrypted JSON Envelope</span>
            <textarea
              rows={5}
              value={e2eeInput}
              onChange={(e) => setE2eeInput(e.target.value)}
              spellCheck={false}
              className="p-3 font-mono text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
            />
          </label>

          {e2eeError && (
            <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>
              {e2eeError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={e2eeBusy}
              onClick={() => void handleEncrypt()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md cursor-pointer disabled:opacity-40"
            >
              <Lock className="w-3.5 h-3.5" />
              Encrypt Locally
            </button>
            <button
              type="button"
              disabled={e2eeBusy}
              onClick={() => void handleDecrypt()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium border border-[var(--border-strong)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-md cursor-pointer disabled:opacity-40"
            >
              <Unlock className="w-3.5 h-3.5" />
              Decrypt Envelope
            </button>
            {e2eeOutput && (
              <button
                type="button"
                onClick={() => {
                  try {
                    downloadJson(JSON.parse(e2eeOutput), `${project.shortCode.toLowerCase()}_encrypted.e2ee.json`);
                  } catch {
                    // ignore non-json plaintext
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Save Envelope
              </button>
            )}
          </div>

          {e2eeOutput && (
            <pre
              className="p-3 rounded-md font-mono text-[11.5px] overflow-x-auto max-h-[180px]"
              style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            >
              {e2eeOutput}
            </pre>
          )}
        </div>

        {/* GDPR Data Subject Rights */}
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-5 flex flex-col justify-between gap-5">
          <div className="space-y-3">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              GDPR Data Subject Controls
            </h2>
            <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
              Signed in as <strong>{user?.name ?? 'Researcher'}</strong> ({user?.email ?? '—'}). Download a complete portable copy of your account profile, API key metadata, and audit history, or submit an irreversible account anonymization request.
            </p>
            <div className="p-3 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md text-[12px] text-[var(--ink-muted)] space-y-1">
              <div><strong className="text-[var(--ink-primary)]">Retention policy:</strong> Scientific project checksums and hash-chained audit logs retain pseudonymized actor hashes to preserve research reproducibility.</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => void handleGdprExport()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export My Data (Art. 20)
            </button>
            <button
              type="button"
              disabled={user?.isDemo}
              onClick={() => setEraseOpen(true)}
              title={user?.isDemo ? 'Sign in with a personal or Google account to erase it.' : 'Permanently anonymize account'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium border rounded-md cursor-pointer disabled:opacity-40"
              style={{
                borderColor: 'var(--status-invalid)',
                color: 'var(--status-invalid)',
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              Erase Account (Art. 17)
            </button>
          </div>
        </div>
      </section>

      {/* Immutable Hash-Chained Audit Log */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              Immutable Audit Log
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)]">
              Every row links to the previous row’s SHA-256 digest. SQLite triggers reject UPDATE and DELETE mutations.
            </p>
          </div>
          {verification && (
            <div
              className="inline-flex items-center gap-1.5 font-mono text-[12px]"
              style={{ color: verification.valid ? 'var(--status-valid)' : 'var(--status-invalid)' }}
            >
              <CheckCircle2 className="w-4 h-4" />
              {verification.valid
                ? `Chain verified · ${verification.totalEntries} entries · head ${truncateHashMiddle(verification.headHash, 6, 4)}`
                : `Integrity break detected at seq #${verification.brokenAtSeq}`}
            </div>
          )}
        </div>

        <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-md">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[var(--ink-muted)] whitespace-nowrap">
                <th className="py-2 px-3 font-medium">Seq</th>
                <th className="py-2 px-3 font-medium">Timestamp</th>
                <th className="py-2 px-3 font-medium">Actor</th>
                <th className="py-2 px-3 font-medium">Action</th>
                <th className="py-2 px-3 font-medium">Resource</th>
                <th className="py-2 px-3 font-medium">Entry Hash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {loadingAudit ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[var(--ink-muted)]">
                    Verifying audit ledger…
                  </td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[var(--ink-muted)]">
                    No immutable audit events recorded yet.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="py-2 px-3 font-mono text-[var(--ink-muted)] tabular-nums">#{entry.seq}</td>
                    <td className="py-2 px-3 font-mono text-[var(--ink-muted)] whitespace-nowrap">
                      {formatShortTime(entry.timestamp)}
                    </td>
                    <td className="py-2 px-3 text-[var(--ink-primary)] whitespace-nowrap">{entry.actorName}</td>
                    <td className="py-2 px-3 font-mono text-[var(--ink-primary)] whitespace-nowrap">{entry.action}</td>
                    <td className="py-2 px-3 font-mono text-[var(--ink-secondary)] whitespace-nowrap">{entry.resource}</td>
                    <td className="py-2 px-3 font-mono text-[var(--ink-muted)] whitespace-nowrap" title={entry.entryHash}>
                      {truncateHashMiddle(entry.entryHash, 6, 4)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {eraseOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm GDPR account erasure"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setEraseOpen(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              Confirm Account Erasure (GDPR Art. 17)
            </h3>
            <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
              Type <code className="font-mono font-semibold text-[var(--ink-primary)]">DELETE</code> to permanently anonymize your profile and revoke active API keys.
            </p>
            <input
              type="text"
              value={erasePhrase}
              onChange={(e) => setErasePhrase(e.target.value)}
              placeholder="DELETE"
              className="w-full px-3 py-1.5 font-mono text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)]"
            />
            {eraseError && (
              <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>
                {eraseError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEraseOpen(false)}
                className="px-3 py-1.5 text-[12.5px] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={eraseBusy || erasePhrase !== 'DELETE'}
                onClick={() => void handleConfirmErase()}
                className="px-3.5 py-1.5 text-[12.5px] font-medium text-white rounded-md cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: 'var(--status-invalid)' }}
              >
                {eraseBusy ? 'Processing…' : 'Confirm Erasure'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
