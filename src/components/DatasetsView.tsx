import { useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Search, Upload, X } from 'lucide-react';
import { BIO_CONNECTORS } from '../lib/bioConnectors';
import { formatBytes, formatShortTime, truncateHashMiddle } from '../lib/format';
import { DATA_FORMAT_TIERS } from '../lib/phase8';
import type { BioConnectorResponse, BioConnectorSource, ResearchProject } from '../lib/types';
import { GoogleDrivePanel } from './GoogleDrivePanel';

interface DatasetsViewProps {
  project: ResearchProject;
  onUploadClick: () => void;
  onBatchUpload?: (payload: { name: string; description: string; content: string }) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  onLookupConnector: (source: BioConnectorSource, query: string) => Promise<BioConnectorResponse>;
  googleAccessToken?: string | null;
  googleEmail?: string | null;
  onConnectGoogle?: () => Promise<boolean | void>;
  onGoogleTokenExpired?: () => void;
  onNotify?: (msg: string) => void;
}

const PRIMARY_FORMATS = DATA_FORMAT_TIERS.filter((f) => f.tier === 'primary');
const PREVIEW_FORMATS = DATA_FORMAT_TIERS.filter((f) => f.tier === 'preview');
const ACCEPTED_EXTENSIONS = '.fastq,.fq,.fasta,.fa,.csv,.tsv,.vcf,.bed,.gff,.gff3,.gtf,.sam,.bam,.h5ad,.pdb,.json';
const BINARY_EXTENSIONS = new Set(['bam', 'h5ad']);

interface BatchIngestItem {
  id: string;
  name: string;
  format: string;
  sizeBytes: number;
  sha256: string;
  status: 'hashing' | 'uploading' | 'done' | 'skipped' | 'error';
  message: string;
}

function detectFormatFromName(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'fastq' || ext === 'fq') return 'FASTQ';
  if (ext === 'fasta' || ext === 'fa') return 'FASTA';
  if (ext === 'gff3') return 'GFF';
  if (['csv', 'tsv', 'vcf', 'bed', 'gff', 'gtf', 'sam', 'bam', 'h5ad', 'pdb', 'json'].includes(ext)) {
    return ext.toUpperCase();
  }
  return 'UNKNOWN';
}

async function computeBufferSha256(buffer: ArrayBuffer): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function DatasetsView({
  project,
  onUploadClick,
  onBatchUpload,
  onInspectNode,
  onLookupConnector,
  googleAccessToken = null,
  googleEmail = null,
  onConnectGoogle,
  onGoogleTokenExpired,
  onNotify,
}: DatasetsViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [connectorSource, setConnectorSource] = useState<BioConnectorSource>('pubmed');
  const [connectorQuery, setConnectorQuery] = useState('KRAS G12C DUSP6 resistance');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupResult, setLookupResult] = useState<BioConnectorResponse | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [batchItems, setBatchItems] = useState<BatchIngestItem[]>([]);
  const batchInputRef = useRef<HTMLInputElement | null>(null);

  const activeDescriptor = BIO_CONNECTORS.find((c) => c.id === connectorSource) ?? BIO_CONNECTORS[0];

  const handleBatchFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const initial: BatchIngestItem[] = files.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      name: file.name,
      format: detectFormatFromName(file.name),
      sizeBytes: file.size,
      sha256: '',
      status: 'hashing',
      message: 'Detecting format & computing SHA-256…',
    }));
    setBatchItems((prev) => [...initial, ...prev].slice(0, 12));

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const itemId = initial[i].id;
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const format = detectFormatFromName(file.name);

      try {
        const buffer = await file.arrayBuffer();
        const sha = await computeBufferSha256(buffer);

        if (format === 'UNKNOWN') {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? { ...it, sha256: sha, status: 'skipped', message: 'Unsupported extension; skipped upload.' }
                : it
            )
          );
          continue;
        }

        if (BINARY_EXTENSIONS.has(ext)) {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    sha256: sha,
                    status: 'skipped',
                    message: 'Binary container hashed locally (metadata only; use Nextflow for full compute).',
                  }
                : it
            )
          );
          continue;
        }

        if (file.size === 0) {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === itemId ? { ...it, sha256: sha, status: 'error', message: 'File is empty.' } : it
            )
          );
          continue;
        }

        if (!onBatchUpload) {
          setBatchItems((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? { ...it, sha256: sha, status: 'skipped', message: 'Verified locally (no upload handler).' }
                : it
            )
          );
          continue;
        }

        const content = new TextDecoder('utf-8').decode(buffer).slice(0, 500_000);
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === itemId ? { ...it, sha256: sha, status: 'uploading', message: 'Ingesting into project graph…' } : it
          )
        );
        await onBatchUpload({
          name: file.name,
          description: `Auto-ingested ${format} dataset via batch dropzone (${formatBytes(file.size)})`,
          content,
        });
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  sha256: sha,
                  status: 'done',
                  message:
                    format === 'CSV' || format === 'TSV'
                      ? 'Uploaded & auto-analyzed count matrix'
                      : 'Uploaded & checksummed in manifest',
                }
              : it
          )
        );
      } catch (err) {
        setBatchItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  status: 'error',
                  message: err instanceof Error ? err.message : 'Batch ingest failed.',
                }
              : it
          )
        );
      }
    }
  };

  const handleCopy = async (id: string, hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectorQuery.trim()) return;
    setLookupBusy(true);
    setLookupError('');
    try {
      const res = await onLookupConnector(connectorSource, connectorQuery.trim());
      setLookupResult(res);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Unable to execute biological DB lookup.');
      setLookupResult(null);
    } finally {
      setLookupBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1.5">
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Datasets Manifest
          </h1>
          <p className="text-[13px] text-[var(--ink-muted)]">
            Immutable raw files checksummed with SHA-256 at ingest.
          </p>
          <div className="space-y-1.5 pt-0.5" data-testid="dataset-format-tiers">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mr-1">
                Primary / Verified:
              </span>
              {PRIMARY_FORMATS.map((fmt) => (
                <span
                  key={fmt.id}
                  title={fmt.note}
                  className="font-mono text-[11px] px-1.5 py-0.5 border border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 rounded-[2px]"
                >
                  {fmt.label}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-muted)] mr-1">
                Preview / Header-Only:
              </span>
              {PREVIEW_FORMATS.map((fmt) => (
                <span
                  key={fmt.id}
                  title={fmt.note}
                  className="font-mono text-[11px] px-1.5 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--ink-muted)] rounded-[2px]"
                >
                  {fmt.label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onUploadClick}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          Register File
        </button>
      </header>

      {/* Google Drive Data Sync (real OAuth 2.0) */}
      {onConnectGoogle && onBatchUpload && (
        <GoogleDrivePanel
          project={project}
          googleAccessToken={googleAccessToken}
          googleEmail={googleEmail}
          onConnectGoogle={onConnectGoogle}
          onImportDataset={onBatchUpload}
          onTokenExpired={onGoogleTokenExpired ?? (() => undefined)}
          onNotify={onNotify ?? (() => undefined)}
        />
      )}

      {/* Automated Batch Ingestion Pipeline Dropzone */}
      <section
        aria-label="Automated batch dataset ingestion"
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files.length > 0) {
            void handleBatchFiles(e.dataTransfer.files);
          }
        }}
        className={`border border-dashed rounded-[2px] px-4 py-4 transition-colors ${
          dragActive
            ? 'border-[var(--accent-focus)] bg-[var(--bg-hover)]'
            : 'border-[var(--border-strong)] bg-[var(--bg-panel)]/60'
        }`}
      >
        <input
          ref={batchInputRef}
          type="file"
          multiple
          accept={ACCEPTED_EXTENSIONS}
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleBatchFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              Automated Batch Ingestion Pipeline
            </div>
            <div className="text-[12px] text-[var(--ink-muted)]">
              Drop one or more FASTQ, FASTA, CSV/TSV, VCF, BED, GFF/GTF, SAM, or PDB files to auto-detect format, compute SHA-256 locally, and re-run differential expression on count matrices. Binary BAM/H5AD files are checksummed locally for Nextflow handoff.
            </div>
          </div>
          <button
            type="button"
            onClick={() => batchInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Select Files
          </button>
        </div>

        {batchItems.length > 0 && (
          <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] font-mono text-[var(--ink-muted)]">
              <span>Ingestion Queue ({batchItems.length})</span>
              <button
                type="button"
                onClick={() => setBatchItems([])}
                className="inline-flex items-center gap-1 hover:text-[var(--ink-primary)] cursor-pointer"
              >
                <X className="w-3 h-3" />
                Clear
              </button>
            </div>
            <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px]">
              {batchItems.map((item) => (
                <div
                  key={item.id}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--ink-secondary)] rounded-[2px] shrink-0">
                      {item.format}
                    </span>
                    <span className="font-medium text-[var(--ink-primary)] truncate">{item.name}</span>
                    {item.sha256 && (
                      <span className="font-mono text-[11px] text-[var(--ink-muted)] shrink-0">
                        {truncateHashMiddle(item.sha256, 6, 4)}
                      </span>
                    )}
                  </div>
                  <span
                    className="font-mono text-[11px]"
                    style={{
                      color:
                        item.status === 'done'
                          ? 'var(--status-valid)'
                          : item.status === 'error'
                            ? 'var(--status-invalid)'
                            : item.status === 'skipped'
                              ? 'var(--status-stale)'
                              : 'var(--ink-muted)',
                    }}
                  >
                    {item.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {project.datasets.length === 0 ? (
        <div className="py-16 border border-[var(--border-hairline)] rounded-[2px] text-center space-y-3">
          <p className="text-[13px] text-[var(--ink-muted)]">
            No datasets registered in this project yet.
          </p>
          <button
            type="button"
            onClick={onUploadClick}
            className="px-3.5 py-1.5 text-[13px] font-medium border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Upload First Dataset
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-[2px]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)]">
                <th className="py-2.5 px-3.5 font-medium">ID</th>
                <th className="py-2.5 px-3.5 font-medium">File</th>
                <th className="py-2.5 px-3.5 font-medium">Format</th>
                <th className="py-2.5 px-3.5 font-medium text-right">Size</th>
                <th className="py-2.5 px-3.5 font-medium">SHA-256</th>
                <th className="py-2.5 px-3.5 font-medium">Uploaded</th>
                <th className="py-2.5 px-3.5 font-medium text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] text-[13px]">
              {project.datasets.map((ds) => (
                <tr
                  key={ds.id}
                  onClick={() => onInspectNode(ds.id)}
                  className="hover:bg-[var(--bg-hover)] instrument-ease cursor-pointer"
                >
                  <td className="py-2.5 px-3.5 font-mono text-[12px] font-medium text-[var(--ink-primary)] whitespace-nowrap">
                    {ds.id}
                  </td>
                  <td className="py-2.5 px-3.5 min-w-[220px]">
                    <div className="text-[var(--ink-primary)] font-medium">{ds.name}</div>
                    <div className="text-[12px] text-[var(--ink-muted)]">
                      {ds.description}
                      {ds.isSyntheticFixture ? ' · synthetic demo fixture' : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-3.5 font-mono text-[12px] uppercase text-[var(--ink-secondary)]">
                    {ds.format}
                  </td>
                  <td className="py-2.5 px-3.5 font-mono text-[12px] tabular-nums text-right text-[var(--ink-primary)] whitespace-nowrap">
                    {formatBytes(ds.sizeBytes)}
                  </td>
                  <td
                    className="py-2.5 px-3.5 whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => handleCopy(ds.id, ds.checksumSha256)}
                      title={`Copy SHA-256 for ${ds.id}: ${ds.checksumSha256}`}
                      className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] cursor-pointer"
                    >
                      <span>{truncateHashMiddle(ds.checksumSha256, 6, 4)}</span>
                      {copiedId === ds.id ? (
                        <Check className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                      )}
                    </button>
                  </td>
                  <td className="py-2.5 px-3.5 font-mono text-[12px] tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
                    {formatShortTime(ds.uploadedAt)}
                  </td>
                  <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                    <span className="text-[12px] font-medium" style={{ color: 'var(--accent-focus)' }}>
                      Inspect
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Read-Only External Biological Data Connectors */}
      <section className="pt-4 border-t border-[var(--border-hairline)] space-y-4">
        <div className="space-y-1">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)]">
            Biological Database Lookups
          </h2>
          <p className="text-[12px] text-[var(--ink-muted)]">
            Read-only live queries reporting source, version, retrieval timestamp, and offline status. Never fabricates records.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {BIO_CONNECTORS.map((c) => {
            const active = c.id === connectorSource;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setConnectorSource(c.id);
                  setLookupResult(null);
                  setLookupError('');
                  setConnectorQuery(
                    c.id === 'pubmed'
                      ? 'KRAS G12C DUSP6 resistance'
                      : c.id === 'uniprot'
                        ? 'EGFR'
                        : c.id === 'ensembl'
                          ? 'DUSP6'
                          : c.id === 'string'
                            ? 'KRAS'
                            : 'MAPK cascade'
                  );
                }}
                className={`px-2.5 py-1 text-[12px] font-medium rounded-[2px] border cursor-pointer instrument-ease ${
                  active
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                    : 'bg-[var(--bg-panel)] text-[var(--ink-muted)] border-[var(--border-hairline)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleLookup} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label={`Search ${activeDescriptor.label}`}
            value={connectorQuery}
            onChange={(e) => setConnectorQuery(e.target.value)}
            placeholder={activeDescriptor.placeholder}
            className="flex-1 min-w-[240px] px-3 py-1.5 text-[13px] font-mono bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:border-[var(--accent-focus)]"
          />
          <button
            type="submit"
            disabled={lookupBusy || !connectorQuery.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer instrument-ease"
          >
            <Search className="w-3.5 h-3.5" />
            {lookupBusy ? 'Querying…' : `Query ${activeDescriptor.label}`}
          </button>
        </form>

        {lookupError && (
          <div
            className="px-3.5 py-2.5 text-[12px] font-mono border rounded-[2px]"
            style={{
              color: 'var(--status-invalid)',
              backgroundColor: 'var(--status-invalid-bg)',
              borderColor: 'var(--status-invalid)',
            }}
          >
            {lookupError}
          </div>
        )}

        {lookupResult && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] overflow-hidden">
            <div className="px-3.5 py-2.5 bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 text-[12px] font-mono">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="px-1.5 py-0.5 rounded-[2px] uppercase"
                  style={{
                    color:
                      lookupResult.status === 'live'
                        ? 'var(--status-valid)'
                        : lookupResult.status === 'offline'
                          ? 'var(--status-stale)'
                          : 'var(--ink-secondary)',
                    backgroundColor:
                      lookupResult.status === 'live'
                        ? 'var(--status-valid-bg)'
                        : lookupResult.status === 'offline'
                          ? 'var(--status-stale-bg)'
                          : 'var(--bg-hover)',
                  }}
                >
                  {lookupResult.status}
                </span>
                <span className="text-[var(--ink-primary)]">{lookupResult.sourceLabel}</span>
                <span className="text-[var(--ink-muted)]">· {lookupResult.version}</span>
              </div>
              <span className="text-[var(--ink-muted)] tabular-nums">
                Retrieved {formatShortTime(lookupResult.retrievedAt)}
              </span>
            </div>

            <div className="px-3.5 py-2.5 text-[12px] text-[var(--ink-secondary)] border-b border-[var(--border-hairline)]">
              {lookupResult.notice}
            </div>

            {lookupResult.records.length > 0 && (
              <ul className="divide-y divide-[var(--border-hairline)]">
                {lookupResult.records.map((rec) => (
                  <li key={rec.id} className="px-3.5 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[12px] font-medium text-[var(--ink-primary)]">
                          {rec.id}
                        </span>
                        {rec.subtitle && (
                          <span className="text-[12px] text-[var(--ink-muted)]">{rec.subtitle}</span>
                        )}
                      </div>
                      <div className="text-[13px] text-[var(--ink-primary)] leading-snug">
                        {rec.title}
                      </div>
                      {rec.detail && (
                        <div className="text-[12px] text-[var(--ink-muted)]">{rec.detail}</div>
                      )}
                    </div>
                    <a
                      href={rec.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] font-mono shrink-0 hover:underline"
                      style={{ color: 'var(--accent-focus)' }}
                    >
                      Source
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
