import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Globe,
  Link2,
  Package,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { buildPublicationBundleHtml } from '../lib/publicationBundle';
import { buildProjectReportMarkdown } from '../lib/reportGenerator';
import { buildRoCrateZip } from '../lib/roCrateExport';
import {
  buildInteractiveHtmlExport,
  buildJsonLdExport,
  buildProvTurtleExport,
} from '../lib/semanticExport';
import type { AuthUser, ResearchProject, ShareSnapshot } from '../lib/types';

type ExportPreviewTab = 'publication' | 'html' | 'markdown' | 'jsonld' | 'turtle';

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ReportModal({
  open,
  onClose,
  project,
  onCreateShareSnapshot,
  onListShareSnapshots,
  onRevokeShareSnapshot,
}: {
  open: boolean;
  onClose: () => void;
  project: ResearchProject;
  onCreateShareSnapshot?: (includeRawReads: boolean) => Promise<ShareSnapshot>;
  onListShareSnapshots?: () => Promise<Array<Omit<ShareSnapshot, 'payload'>>>;
  onRevokeShareSnapshot?: (snapshotId: string) => Promise<void>;
}) {
  const [exportingCrate, setExportingCrate] = useState(false);
  const [crateError, setCrateError] = useState('');
  const [tab, setTab] = useState<ExportPreviewTab>('publication');
  const [includeRawReads, setIncludeRawReads] = useState(false);
  const [creatingShare, setCreatingShare] = useState(false);
  const [shareError, setShareError] = useState('');
  const [snapshots, setSnapshots] = useState<Array<Omit<ShareSnapshot, 'payload'>>>([]);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !onListShareSnapshots) return;
    let cancelled = false;
    onListShareSnapshots()
      .then((list) => {
        if (!cancelled) setSnapshots(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, project.id, onListShareSnapshots]);

  const exports = useMemo(() => {
    if (!open) return null;
    return {
      publication: buildPublicationBundleHtml(project),
      report: buildProjectReportMarkdown(project),
      html: buildInteractiveHtmlExport(project),
      jsonld: JSON.stringify(buildJsonLdExport(project), null, 2),
      turtle: buildProvTurtleExport(project),
    };
  }, [open, project]);

  if (!open || !exports) return null;
  const { markdown, verification } = exports.report;
  const slug = project.shortCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'study';

  const handleDownloadRoCrate = async () => {
    setExportingCrate(true);
    setCrateError('');
    try {
      const zipBlob = await buildRoCrateZip(project);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}_rocrate_1_3.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setCrateError(err instanceof Error ? err.message : 'Failed to build RO-Crate 1.3 archive.');
    } finally {
      setExportingCrate(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Semantic Export and Living Document"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-serif text-[19px] font-medium text-[var(--ink-primary)]">
              Semantic Export &amp; Living Document
            </h2>
            <p className="text-[12px] text-[var(--ink-muted)] mt-0.5 inline-flex items-center gap-1.5 font-mono tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-valid)] shrink-0" />
              Claim audit: {verification.status} ({verification.coveragePercent}% sourced ·{' '}
              {verification.unverifiedSentences.length} unverified)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report modal"
            className="p-1.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] rounded-[2px] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)]/60 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'publication', label: 'Publication Bundle (HTML/PDF)' },
              { id: 'html', label: 'Living HTML (Interactive Graph)' },
              { id: 'jsonld', label: 'JSON-LD (PROV-O)' },
              { id: 'turtle', label: 'RDF Turtle (.ttl)' },
              { id: 'markdown', label: 'Markdown' },
            ] as Array<{ id: ExportPreviewTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-2.5 py-1 text-[12px] font-medium rounded-[2px] border cursor-pointer instrument-ease ${
                tab === item.id
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border-[var(--border-strong)]'
                  : 'bg-transparent text-[var(--ink-muted)] border-transparent hover:text-[var(--ink-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-[340px] overflow-y-auto bg-[var(--bg-canvas)]">
          {tab === 'publication' ? (
            <iframe
              title="Publication Bundle Preview"
              sandbox="allow-scripts allow-modals"
              srcDoc={exports.publication}
              className="w-full h-[56vh] border-0 bg-white"
            />
          ) : tab === 'html' ? (
            <iframe
              title="Interactive Living Manuscript Preview"
              sandbox="allow-scripts"
              srcDoc={exports.html}
              className="w-full h-[56vh] border-0 bg-[var(--bg-canvas)]"
            />
          ) : (
            <pre className="p-5 font-mono text-[12px] leading-[1.65] text-[var(--ink-primary)] whitespace-pre-wrap">
              {tab === 'jsonld' ? exports.jsonld : tab === 'turtle' ? exports.turtle : markdown}
            </pre>
          )}
        </div>

        {onCreateShareSnapshot && (
          <div className="px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)]/50 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--ink-primary)]">
                  <Link2 className="w-3.5 h-3.5" />
                  Read-Only Verifiable Share Link
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeRawReads}
                    onChange={(e) => setIncludeRawReads(e.target.checked)}
                    className="rounded-[2px]"
                  />
                  Include raw sequencing read excerpts (off by default)
                </label>
              </div>
              <button
                type="button"
                disabled={creatingShare}
                onClick={async () => {
                  setCreatingShare(true);
                  setShareError('');
                  try {
                    const created = await onCreateShareSnapshot(includeRawReads);
                    const { payload: _omit, ...summary } = created;
                    setSnapshots((prev) => [summary, ...prev]);
                  } catch (err) {
                    setShareError(err instanceof Error ? err.message : 'Failed to create snapshot.');
                  } finally {
                    setCreatingShare(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-[2px] cursor-pointer disabled:opacity-45"
              >
                <Link2 className="w-3 h-3" />
                {creatingShare ? 'Creating…' : 'Create Immutable Snapshot'}
              </button>
            </div>
            {shareError && (
              <p className="text-[11px] text-red-700 dark:text-red-300">{shareError}</p>
            )}
            {snapshots.length > 0 && (
              <ul className="space-y-1.5 max-h-28 overflow-y-auto">
                {snapshots.map((snap) => {
                  const shareUrl = `${window.location.origin}/?snapshot=${encodeURIComponent(snap.token)}`;
                  return (
                    <li
                      key={snap.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px] font-mono text-[10.5px]"
                    >
                      <div className="min-w-0 flex-1 truncate text-[var(--ink-secondary)]">
                        <span className="font-semibold text-[var(--ink-primary)]">{snap.id}</span> · sha:{snap.snapshotSha256.slice(0, 10)} · {snap.includeRawReads ? 'with raw reads' : 'PII & reads stripped'}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(shareUrl).catch(() => {});
                            setCopiedToken(snap.token);
                            setTimeout(() => setCopiedToken(null), 1600);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-primary)] hover:border-[var(--accent-primary)] cursor-pointer"
                        >
                          {copiedToken === snap.token ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {copiedToken === snap.token ? 'Copied' : 'Copy Link'}
                        </button>
                        {onRevokeShareSnapshot && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onRevokeShareSnapshot(snap.id);
                              setSnapshots((prev) => prev.filter((s) => s.id !== snap.id));
                            }}
                            aria-label={`Revoke ${snap.id}`}
                            className="p-1 text-[var(--ink-muted)] hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {crateError && (
          <div className="px-5 py-2 border-t border-red-500/30 bg-red-500/10 text-[12px] text-red-700 dark:text-red-300">
            {crateError}
          </div>
        )}

        <div className="px-5 py-3.5 border-t border-[var(--border-hairline)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(exports.jsonld, `${slug}_prov.jsonld`, 'application/ld+json;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            JSON-LD
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(exports.turtle, `${slug}_prov.ttl`, 'text/turtle;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Turtle (.ttl)
          </button>
          <button
            type="button"
            onClick={handleDownloadRoCrate}
            disabled={exportingCrate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-40 rounded-[2px] instrument-ease cursor-pointer"
          >
            <Package className="w-3.5 h-3.5" />
            {exportingCrate ? 'Bundling…' : 'RO-Crate 1.3 (.zip)'}
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(markdown, `${slug}_evidence_report.md`, 'text/markdown;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Markdown
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(exports.publication, `${slug}_publication_bundle.html`, 'text/html;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] rounded-[2px] instrument-ease cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Publication Bundle
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(exports.html, `${slug}_living_manuscript.html`, 'text/html;charset=utf-8')
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            Download Living HTML
          </button>
        </div>
      </div>
    </div>
  );
}

export function UploadModal({
  open,
  onClose,
  onUpload,
}: {
  open: boolean;
  onClose: () => void;
  onUpload: (payload: { name: string; description: string; content: string }) => Promise<void>;
}) {
  const [name, setName] = useState('cohort_sample_counts.csv');
  const [description, setDescription] = useState('Additional biological replicate matrix for validation.');
  const [content, setContent] = useState(
    `gene,chromosome,pathway,ctrl_1,ctrl_2,trt_1,trt_2\nEGFR,chr7,RTK/MAPK,150,162,740,790\nDUSP6,chr12,MAPK Feedback,820,860,180,195\nGAPDH,chr12,Housekeeping,1400,1425,1410,1430`
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  if (!open) return null;

  const loadLocalFile = (file: File) => {
    setName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setContent(reader.result);
    };
    reader.readAsText(file);
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadLocalFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadLocalFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onUpload({ name, description, content });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Upload Genomic Dataset"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <h2 className="font-serif text-[19px] font-medium text-[var(--ink-primary)]">Register Dataset File</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`block p-3 border border-dashed rounded-[2px] text-[12px] transition-colors cursor-pointer ${
            dragActive
              ? 'border-[var(--accent-focus)] bg-[var(--bg-hover)] text-[var(--ink-primary)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--ink-muted)]'
          }`}
        >
          Drag &amp; drop a local CSV/TSV count matrix or FASTQ file here, or click to select
          <input
            type="file"
            accept=".fastq,.fq,.csv,.tsv,.fasta,.fa,.vcf,.bed,.gff,.gff3,.gtf,.txt"
            onChange={handleFilePick}
            className="mt-2 block w-full text-[12px] text-[var(--ink-secondary)] file:mr-3 file:py-1 file:px-3 file:rounded-[2px] file:border file:border-[var(--border-hairline)] file:text-[12px] file:font-medium file:bg-[var(--bg-elevated)] file:text-[var(--ink-primary)] hover:file:border-[var(--border-strong)]"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Dataset Filename</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-1.5 text-[13px] font-mono bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
          <span>File Content Preview / Inline Data</span>
          <textarea
            rows={5}
            required
            spellCheck={false}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="p-3 font-mono text-[12px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>

        {error && <p className="text-[12px] text-[var(--status-invalid)]">{error}</p>}

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] instrument-ease cursor-pointer"
          >
            {busy ? 'Checksumming…' : 'Register Dataset'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function NewProjectModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    researchQuestion: string;
    organism: string;
    assay: string;
    tags: string[];
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [researchQuestion, setResearchQuestion] = useState('');
  const [organism, setOrganism] = useState('Homo sapiens (GRCh38)');
  const [assay, setAssay] = useState('Bulk RNA-seq');
  const [tagsText, setTagsText] = useState('genomics, differential-expression');
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await onCreate({
        title,
        researchQuestion,
        organism,
        assay,
        tags: tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setTitle('');
      setResearchQuestion('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create Research Project"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <h2 className="font-serif text-[19px] font-medium text-[var(--ink-primary)]">New Research Study</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new project modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
          <span>Study Title</span>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Immunotherapy Response Signatures in Melanoma"
            className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>

        <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
          <span>Primary Research Question</span>
          <textarea
            rows={3}
            required
            value={researchQuestion}
            onChange={(e) => setResearchQuestion(e.target.value)}
            placeholder="Define the core hypothesis or analytical objective…"
            className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Organism / Build</span>
            <input
              type="text"
              value={organism}
              onChange={(e) => setOrganism(e.target.value)}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Assay Type</span>
            <input
              type="text"
              value={assay}
              onChange={(e) => setAssay(e.target.value)}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
          <span>Keywords (comma separated)</span>
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>

        {error && <p className="text-[12px] text-[var(--status-invalid)]">{error}</p>}

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-[12px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
          >
            Create Study
          </button>
        </div>
      </form>
    </div>
  );
}

export function InviteModal({
  open,
  onClose,
  project,
  onInvite,
}: {
  open: boolean;
  onClose: () => void;
  project: ResearchProject;
  onInvite: (payload: { name: string; email: string; role: AuthUser['role'] }) => Promise<string>;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AuthUser['role']>('Computational Biologist');
  const [inviteLink, setInviteLink] = useState(
    `${window.location.origin}/?invite=${project.inviteToken}&project=${project.id}`
  );
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = await onInvite({ name, email, role });
    setInviteLink(`${window.location.origin}${url}`);
    setName('');
    setEmail('');
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Invite Collaborator"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <h2 className="font-serif text-[19px] font-medium text-[var(--ink-primary)]">Invite Investigator</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
          Updates sync live via Server-Sent Events across open collaborator sessions on{' '}
          <span className="font-mono text-[var(--ink-primary)]">{project.id}</span>.
        </p>

        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            aria-label="Shareable invite link"
            value={inviteLink}
            className="flex-1 px-3 py-1.5 text-[12px] font-mono bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-secondary)]"
          />
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] whitespace-nowrap cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[var(--status-valid)]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 pt-3 border-t border-[var(--border-hairline)]">
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Collaborator Name</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Priya Nair"
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya.nair@biolab.org"
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AuthUser['role'])}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            >
              <option value="Computational Biologist">Computational Biologist</option>
              <option value="Lead Investigator">Lead Investigator</option>
              <option value="Reviewer">Reviewer</option>
            </select>
          </label>
          <button
            type="submit"
            className="w-full py-2 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
          >
            Add Collaborator &amp; Generate Link
          </button>
        </form>
      </div>
    </div>
  );
}

export function AuthModal({
  open,
  onClose,
  user,
  onLogin,
  onRegister,
  onSwitchDemo,
  onGoogleLogin,
  onGoogleSignOut,
  googleEmail,
}: {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (name: string, email: string, password: string, role: AuthUser['role']) => Promise<void>;
  onSwitchDemo: (profile: 'elena' | 'marcus') => Promise<void>;
  onGoogleLogin?: () => Promise<boolean | void>;
  onGoogleSignOut?: () => Promise<void>;
  googleEmail?: string | null;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AuthUser['role']>('Computational Biologist');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (mode === 'login') {
        await onLogin(email, password);
      } else {
        await onRegister(name, email, password, role);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Researcher Authentication"
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/Glassy_DNA_Microscope_Icon_5c73fa5c.png"
              alt="Bio-Research OS logo"
              width={24}
              height={24}
              className="w-6 h-6 rounded-[4px] object-cover border border-[var(--border-hairline)] bg-[#060911] shrink-0"
            />
            <h2 className="font-serif text-[19px] font-medium text-[var(--ink-primary)]">Investigator Account</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auth modal"
            className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {user && (
          <div className="p-3 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px] text-[var(--ink-secondary)]">
            Signed in as <span className="font-medium text-[var(--ink-primary)]">{user.name}</span> ({user.role})
          </div>
        )}

        {onGoogleLogin && (
          <div className="space-y-2">
            <button
              type="button"
              disabled={googleBusy}
              onClick={async () => {
                setError('');
                setGoogleBusy(true);
                try {
                  const signedIn = await onGoogleLogin();
                  if (signedIn !== false) {
                    onClose();
                  }
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Google sign-in failed.');
                } finally {
                  setGoogleBusy(false);
                }
              }}
              className="gsi-material-button w-full"
            >
              <span className="gsi-material-button-content-wrapper">
                <svg className="gsi-material-button-icon" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{googleBusy ? 'Connecting Google…' : 'Sign in with Google'}</span>
              </span>
            </button>
            {googleEmail && onGoogleSignOut && (
              <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-muted)] px-1">
                <span>Google Drive linked: {googleEmail}</span>
                <button
                  type="button"
                  onClick={() => void onGoogleSignOut()}
                  className="text-[var(--accent-focus)] hover:underline cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            )}
            <div className="flex items-center gap-2 text-[11px] text-[var(--ink-muted)]">
              <span className="flex-1 h-px bg-[var(--border-hairline)]" />
              <span>or use email</span>
              <span className="flex-1 h-px bg-[var(--border-hairline)]" />
            </div>
          </div>
        )}

        <div className="flex gap-0.5 p-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px]">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 py-1.5 text-[12px] font-medium rounded-[1px] cursor-pointer instrument-ease ${
              mode === 'login'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 py-1.5 text-[12px] font-medium rounded-[1px] cursor-pointer instrument-ease ${
              mode === 'register'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <>
              <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
                <span>Full Name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
                />
              </label>
              <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
                <span>Role</span>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as AuthUser['role'])}
                  className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
                >
                  <option value="Lead Investigator">Lead Investigator</option>
                  <option value="Computational Biologist">Computational Biologist</option>
                  <option value="Reviewer">Reviewer</option>
                </select>
              </label>
            </>
          )}
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--ink-muted)]">
            <span>Password</span>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="px-3 py-1.5 text-[13px] bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:border-[var(--accent-focus)] focus:outline-none rounded-[2px] text-[var(--ink-primary)]"
            />
          </label>
          {error && <p className="text-[12px] text-[var(--status-invalid)]">{error}</p>}
          <button
            type="submit"
            className="w-full py-2 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 rounded-[2px] instrument-ease cursor-pointer"
          >
            {mode === 'login' ? 'Sign In' : 'Register Researcher Account'}
          </button>
        </form>

        <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
          <p className="text-[12px] text-[var(--ink-muted)]">Switch collaborator session:</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                await onSwitchDemo('elena');
                onClose();
              }}
              className="py-1.5 px-2 text-[12px] font-medium bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] cursor-pointer instrument-ease"
            >
              Dr. Elena Vance
            </button>
            <button
              type="button"
              onClick={async () => {
                await onSwitchDemo('marcus');
                onClose();
              }}
              className="py-1.5 px-2 text-[12px] font-medium bg-[var(--bg-panel)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] cursor-pointer instrument-ease"
            >
              Dr. Marcus Chen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
