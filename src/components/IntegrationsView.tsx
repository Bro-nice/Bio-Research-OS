import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, Plus, Trash2, UserPlus } from 'lucide-react';
import { formatShortTime } from '../lib/format';
import type { ApiKeyScope, ApiKeySummary, AuthUser, ResearchProject } from '../lib/types';

interface IntegrationsViewProps {
  project: ResearchProject;
  user: AuthUser | null;
  syncState: 'connecting' | 'live' | 'offline';
  onOpenInvite: () => void;
  onListApiKeys: () => Promise<ApiKeySummary[]>;
  onCreateApiKey: (payload: { name: string; scopes: ApiKeyScope[] }) => Promise<{ summary: ApiKeySummary; secret: string }>;
  onRevokeApiKey: (keyId: string) => Promise<void>;
}

const SCOPE_OPTIONS: Array<{ id: ApiKeyScope; label: string; desc: string }> = [
  { id: 'read', label: 'read', desc: 'List projects, inspect datasets, and run DB lookups' },
  { id: 'write', label: 'write', desc: 'Upload datasets, run pipelines, update claims' },
  { id: 'export', label: 'export', desc: 'Access export metadata & audit reports' },
];

export function IntegrationsView({
  project,
  user,
  syncState,
  onOpenInvite,
  onListApiKeys,
  onCreateApiKey,
  onRevokeApiKey,
}: IntegrationsViewProps) {
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [keyName, setKeyName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<ApiKeyScope[]>(['read']);
  const [creating, setCreating] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  useEffect(() => {
    let active = true;
    setLoadingKeys(true);
    onListApiKeys()
      .then((list) => {
        if (active) setKeys(list);
      })
      .catch(() => {
        if (active) setKeys([]);
      })
      .finally(() => {
        if (active) setLoadingKeys(false);
      });
    return () => {
      active = false;
    };
  }, [onListApiKeys, user?.id]);

  const copyText = async (value: string, id: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const toggleScope = (scope: ApiKeyScope) => {
    setSelectedScopes((prev) => {
      if (prev.includes(scope)) {
        const next = prev.filter((s) => s !== scope);
        return next.length > 0 ? next : ['read'];
      }
      return [...prev, scope];
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = keyName.trim();
    if (!trimmed) {
      setError('Enter a descriptive name for this API key.');
      return;
    }
    setError('');
    setCreating(true);
    try {
      const res = await onCreateApiKey({ name: trimmed, scopes: selectedScopes });
      setKeys((prev) => [res.summary, ...prev]);
      setRevealedSecret(res.secret);
      setKeyName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    setError('');
    try {
      await onRevokeApiKey(keyId);
      setKeys((prev) =>
        prev.map((k) => (k.id === keyId ? { ...k, revokedAt: new Date().toISOString() } : k))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke API key.');
    }
  };

  const curlSnippet = `curl -H "X-API-Key: ${revealedSecret ?? 'bios_YOUR_KEY'}" "${origin}/api/projects"`;
  const pythonSnippet = `import requests\n\nresp = requests.get(\n    "${origin}/api/projects",\n    headers={"X-API-Key": "${revealedSecret ?? 'bios_YOUR_KEY'}"},\n    timeout=10,\n)\nprint(resp.json())`;

  const syncColor =
    syncState === 'live'
      ? 'var(--status-valid)'
      : syncState === 'connecting'
        ? 'var(--status-stale)'
        : 'var(--status-invalid)';

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-8 bg-[var(--bg-canvas)]">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Open API, Collaboration &amp; Compute
          </h1>
          <p className="text-[13px] text-[var(--ink-muted)]">
            Manage scoped API keys, real-time co-authoring access, OpenAPI 3.1 integration docs, and distributed execution profiles.
          </p>
        </div>
        <a
          href="/api/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease whitespace-nowrap"
        >
          OpenAPI 3.1 Spec
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </header>

      {/* Section 1: Real-Time Collaboration & Secure Sharing */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                Real-Time Co-Authoring &amp; Sharing
              </h2>
              <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
                Header-authenticated SSE channel broadcasts graph &amp; claim updates live across sessions.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] px-2 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: syncColor }} />
              {syncState}
            </span>
          </div>

          <div className="divide-y divide-[var(--border-hairline)] border-t border-b border-[var(--border-hairline)] text-[12.5px]">
            {project.collaborators.map((c) => (
              <div key={c.userId} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--ink-primary)] truncate">{c.name}</div>
                  <div className="font-mono text-[11.5px] text-[var(--ink-muted)] truncate">{c.email}</div>
                </div>
                <span className="font-mono text-[11px] px-2 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--ink-secondary)] rounded-[2px] whitespace-nowrap shrink-0">
                  {c.role}
                </span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenInvite}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Invite Collaborator &amp; Share Link
          </button>
        </div>

        {/* Section 2: Cloud-Native Compute Profiles */}
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-5 space-y-4">
          <div>
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
              Cloud-Native Distributed Compute Profiles
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)] mt-0.5">
              Heavy sequencing &amp; genome-wide DESeq2/edgeR workloads run outside the browser via exported Nextflow configs.
            </p>
          </div>
          <div className="divide-y divide-[var(--border-hairline)] border-t border-b border-[var(--border-hairline)] text-[12.5px]">
            {[
              {
                name: 'Browser Canvas 2D + Biowasm/Pyodide',
                badge: 'ACTIVE',
                detail: 'Spatial-indexed volcano rendering, local FASTQ inspection, and CPython WASM cells with zero upload latency.',
              },
              {
                name: 'Nextflow nf-core/rnaseq · Docker / Singularity',
                badge: 'EXPORTABLE',
                detail: 'Containerized local/workstation execution bundled in Pipelines and RO-Crate 1.3 exports.',
              },
              {
                name: 'SLURM & Cloud Batch (GCP / AWS)',
                badge: 'EXPORTABLE',
                detail: 'Parameterized multi-profile nextflow.config & samplesheet.csv ready for HPC cluster queues.',
              },
              {
                name: 'PostgreSQL 16 Adapter (src/server/repository.ts)',
                badge: 'WIRED*',
                detail: 'pg.Pool + SQL migrations wired for users/projects. API keys, audit log, and share snapshots remain SQLite WAL-only; mock-pool unit tested.',
              },
              {
                name: 'Cloudflare R2 / S3 Presigned Storage (objectStorage.ts)',
                badge: 'PARTIAL',
                detail: 'Server SigV4 PUT/GET/HEAD routes and checksum verification wired. No frontend upload UI callers yet; untested against a live bucket.',
              },
              {
                name: 'BullMQ + Redis Job Queue (src/server/jobQueue.ts)',
                badge: 'PARTIAL',
                detail: 'bullmq + ioredis wired when REDIS_URL is set, but job/payload Maps are in-memory (single-API-node); prod falls back to in-memory if unset.',
              },
            ].map((item) => (
              <div key={item.name} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-[var(--ink-primary)]">{item.name}</div>
                  <div className="text-[12px] text-[var(--ink-muted)] mt-0.5">{item.detail}</div>
                </div>
                <span className="font-mono text-[10.5px] px-1.5 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--ink-secondary)] rounded-[2px] whitespace-nowrap shrink-0">
                  {item.badge}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3: Scoped Open API Key Manager */}
      <section className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-[14px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--ink-muted)]" />
              Scoped API Keys
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)]">
              Keys are stored strictly as SHA-256 hashes on the server and authenticated via <code className="font-mono text-[11.5px]">X-API-Key</code> or <code className="font-mono text-[11.5px]">Authorization: Bearer</code>.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreate} className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 pb-4 border-b border-[var(--border-hairline)]">
          <div className="space-y-2.5">
            <input
              type="text"
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              maxLength={80}
              placeholder="Key name (e.g., HPC Airflow Ingest, Lab Jupyter Hub)"
              className="w-full px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-focus)]"
            />
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-[var(--ink-muted)] font-mono">Scopes:</span>
              {SCOPE_OPTIONS.map((scope) => {
                const active = selectedScopes.includes(scope.id);
                return (
                  <button
                    key={scope.id}
                    type="button"
                    title={scope.desc}
                    onClick={() => toggleScope(scope.id)}
                    className={`px-2 py-0.5 font-mono rounded-[2px] border cursor-pointer instrument-ease ${
                      active
                        ? 'border-[var(--accent-focus)] bg-[var(--bg-hover)] text-[var(--ink-primary)]'
                        : 'border-[var(--border-hairline)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {scope.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-start">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              {creating ? 'Generating…' : 'Create API Key'}
            </button>
          </div>
        </form>

        {error && (
          <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>
            {error}
          </p>
        )}

        {revealedSecret && (
          <div className="p-3.5 border border-[var(--status-valid)] bg-[var(--status-valid-bg)] rounded-[2px] space-y-2">
            <div className="text-[12px] font-medium text-[var(--ink-primary)]">
              Copy this API key now — for security, the full token will not be shown again.
            </div>
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-[2px] font-mono text-[12px]">
              <code className="overflow-x-auto text-[var(--ink-primary)]">{revealedSecret}</code>
              <button
                type="button"
                onClick={() => copyText(revealedSecret, 'secret')}
                className="inline-flex items-center gap-1 text-[11.5px] px-2 py-0.5 border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] cursor-pointer shrink-0"
              >
                {copiedId === 'secret' ? <Check className="w-3 h-3" style={{ color: 'var(--status-valid)' }} /> : <Copy className="w-3 h-3" />}
                {copiedId === 'secret' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        )}

        {loadingKeys ? (
          <p className="text-[12.5px] text-[var(--ink-muted)] font-mono">Loading keys…</p>
        ) : keys.length === 0 ? (
          <p className="text-[12.5px] text-[var(--ink-muted)]">
            No API keys issued for this researcher account yet.
          </p>
        ) : (
          <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-[2px]">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)] whitespace-nowrap">
                  <th className="py-2 px-3 font-medium">Name</th>
                  <th className="py-2 px-3 font-medium">Prefix</th>
                  <th className="py-2 px-3 font-medium">Scopes</th>
                  <th className="py-2 px-3 font-medium">Created</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2 px-3 font-medium text-[var(--ink-primary)]">{k.name}</td>
                    <td className="py-2 px-3 font-mono text-[12px] text-[var(--ink-secondary)] whitespace-nowrap">
                      {k.prefix}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11.5px] text-[var(--ink-secondary)] whitespace-nowrap">
                      {k.scopes.join(', ')}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11.5px] text-[var(--ink-muted)] whitespace-nowrap">
                      {formatShortTime(k.createdAt)}
                    </td>
                    <td className="py-2 px-3 font-mono text-[11.5px] whitespace-nowrap">
                      {k.revokedAt ? (
                        <span style={{ color: 'var(--status-invalid)' }}>Revoked</span>
                      ) : (
                        <span style={{ color: 'var(--status-valid)' }}>Active</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      {!k.revokedAt && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(k.id)}
                          className="inline-flex items-center gap-1 text-[11.5px] text-[var(--ink-muted)] hover:text-[var(--status-invalid)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 4: Ready-to-Run Integration Snippets */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">cURL Quickstart</h3>
            <button
              type="button"
              onClick={() => copyText(curlSnippet, 'curl')}
              className="inline-flex items-center gap-1 text-[11.5px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {copiedId === 'curl' ? <Check className="w-3 h-3" style={{ color: 'var(--status-valid)' }} /> : <Copy className="w-3 h-3" />}
              {copiedId === 'curl' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre
            className="p-3 rounded-[2px] font-mono text-[11.5px] overflow-x-auto leading-relaxed"
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
          >
            {curlSnippet}
          </pre>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--ink-primary)]">Python Integration</h3>
            <button
              type="button"
              onClick={() => copyText(pythonSnippet, 'py')}
              className="inline-flex items-center gap-1 text-[11.5px] font-mono text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {copiedId === 'py' ? <Check className="w-3 h-3" style={{ color: 'var(--status-valid)' }} /> : <Copy className="w-3 h-3" />}
              {copiedId === 'py' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre
            className="p-3 rounded-[2px] font-mono text-[11.5px] overflow-x-auto leading-relaxed"
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
          >
            {pythonSnippet}
          </pre>
        </div>
      </section>
    </div>
  );
}
