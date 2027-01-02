import { useCallback, useEffect, useState } from 'react';
import { Cloud, Download, ExternalLink, RefreshCw, Search, Trash2, UploadCloud } from 'lucide-react';
import {
  deleteGoogleDriveFile,
  downloadGoogleDriveFileText,
  listGoogleDriveFiles,
  uploadFileToGoogleDrive,
  type GoogleDriveFileItem,
} from '../lib/googleAuth';
import { formatBytes, formatShortTime } from '../lib/format';
import { buildProjectReportMarkdown } from '../lib/reportGenerator';
import type { ResearchProject } from '../lib/types';

interface GoogleDrivePanelProps {
  project: ResearchProject;
  googleAccessToken: string | null;
  googleEmail?: string | null;
  onConnectGoogle: () => Promise<boolean | void>;
  onImportDataset: (payload: { name: string; description: string; content: string }) => Promise<void>;
  onTokenExpired: () => void;
  onNotify: (msg: string) => void;
}

export function GoogleDrivePanel({
  project,
  googleAccessToken,
  googleEmail,
  onConnectGoogle,
  onImportDataset,
  onTokenExpired,
  onNotify,
}: GoogleDrivePanelProps) {
  const [files, setFiles] = useState<GoogleDriveFileItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingBackup, setSavingBackup] = useState(false);
  const [error, setError] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<GoogleDriveFileItem | null>(null);

  const loadFiles = useCallback(
    async (searchText?: string) => {
      if (!googleAccessToken) return;
      setLoading(true);
      setError('');
      try {
        const list = await listGoogleDriveFiles(googleAccessToken, searchText);
        setFiles(list);
      } catch (err) {
        if (err instanceof Error && err.message === 'GOOGLE_TOKEN_EXPIRED') {
          onTokenExpired();
          setError('Your Google Drive session expired. Please reconnect.');
        } else {
          setError(err instanceof Error ? err.message : 'Unable to list Google Drive files.');
        }
      } finally {
        setLoading(false);
      }
    },
    [googleAccessToken, onTokenExpired]
  );

  useEffect(() => {
    if (googleAccessToken) {
      void loadFiles();
    } else {
      setFiles([]);
    }
  }, [googleAccessToken, loadFiles]);

  const handleImport = async (file: GoogleDriveFileItem) => {
    if (!googleAccessToken) return;
    setBusyId(file.id);
    setError('');
    try {
      const content = await downloadGoogleDriveFileText(googleAccessToken, file);
      if (!content.trim()) {
        throw new Error(`"${file.name}" is empty and cannot be imported.`);
      }
      const normalizedName =
        file.mimeType === 'application/vnd.google-apps.spreadsheet' && !file.name.endsWith('.csv')
          ? `${file.name}.csv`
          : file.mimeType === 'application/vnd.google-apps.document' && !file.name.endsWith('.txt')
            ? `${file.name}.txt`
            : file.name;
      await onImportDataset({
        name: normalizedName,
        description: `Imported from Google Drive (${file.id})`,
        content: content.slice(0, 500_000),
      });
      onNotify(`Imported "${normalizedName}" from Google Drive`);
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_TOKEN_EXPIRED') {
        onTokenExpired();
        setError('Your Google Drive session expired. Please reconnect.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to import file from Google Drive.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSaveBackup = async () => {
    if (!googleAccessToken) return;
    setConfirmSaveOpen(false);
    setSavingBackup(true);
    setError('');
    try {
      const { markdown } = buildProjectReportMarkdown(project);
      const slug = project.shortCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'study';
      const saved = await uploadFileToGoogleDrive(googleAccessToken, {
        name: `${slug}_evidence_report.md`,
        mimeType: 'text/markdown',
        content: markdown,
        description: `Bio-Research OS evidence report backup for ${project.id}`,
      });
      onNotify(`Saved "${saved.name}" to Google Drive`);
      await loadFiles(query);
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_TOKEN_EXPIRED') {
        onTokenExpired();
        setError('Your Google Drive session expired. Please reconnect.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save backup to Google Drive.');
      }
    } finally {
      setSavingBackup(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!googleAccessToken || !confirmDeleteFile) return;
    const target = confirmDeleteFile;
    setConfirmDeleteFile(null);
    setBusyId(target.id);
    setError('');
    try {
      await deleteGoogleDriveFile(googleAccessToken, target.id);
      setFiles((prev) => prev.filter((f) => f.id !== target.id));
      onNotify(`Deleted "${target.name}" from Google Drive`);
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_TOKEN_EXPIRED') {
        onTokenExpired();
        setError('Your Google Drive session expired. Please reconnect.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to delete file from Google Drive.');
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-md p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="text-[14px] font-semibold text-[var(--ink-primary)] inline-flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[var(--accent-focus)]" />
            Google Drive Data Sync
          </h2>
          <p className="text-[12.5px] text-[var(--ink-muted)]">
            {googleAccessToken
              ? `Connected${googleEmail ? ` as ${googleEmail}` : ''}. Import datasets into ${project.shortCode} or save study backups to Drive.`
              : 'Sign in with Google to browse, import, and back up research datasets directly to Google Drive.'}
          </p>
        </div>

        {googleAccessToken ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingBackup}
              onClick={() => setConfirmSaveOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md hover:opacity-90 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              {savingBackup ? 'Saving…' : 'Save Report to Drive'}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadFiles(query)}
              aria-label="Refresh Google Drive files"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={async () => {
              setError('');
              try {
                await onConnectGoogle();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Google sign-in failed.');
              }
            }}
            className="gsi-material-button !w-auto !px-4 disabled:opacity-60"
          >
            <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            <span>Connect Google Drive</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="px-3 py-2 text-[12px] border rounded-md"
          style={{
            color: 'var(--status-invalid)',
            borderColor: 'var(--status-invalid)',
            backgroundColor: 'var(--status-invalid-bg)',
          }}
        >
          {error}
        </div>
      )}

      {googleAccessToken && (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadFiles(query);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter Drive files by name…"
              aria-label="Filter Google Drive files"
              className="flex-1 px-3 py-1.5 text-[12.5px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium border border-[var(--border-strong)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-md cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              Search
            </button>
          </form>

          {loading ? (
            <div className="space-y-2 py-2">
              <div className="skeleton-line h-8 rounded-md" />
              <div className="skeleton-line h-8 rounded-md" />
              <div className="skeleton-line h-8 rounded-md" />
            </div>
          ) : files.length === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-[var(--ink-muted)] border border-dashed border-[var(--border-hairline)] rounded-md">
              No matching files found in your Google Drive. Save a report or upload a dataset to Drive first.
            </p>
          ) : (
            <div className="overflow-x-auto border border-[var(--border-hairline)] rounded-md">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[var(--bg-panel)] border-b border-[var(--border-hairline)] text-[12px] text-[var(--ink-muted)]">
                    <th className="py-2 px-3 font-medium">File</th>
                    <th className="py-2 px-3 font-medium">Modified</th>
                    <th className="py-2 px-3 font-medium text-right">Size</th>
                    <th className="py-2 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {files.map((f) => (
                    <tr key={f.id} className="hover:bg-[var(--bg-hover)]/50">
                      <td className="py-2 px-3 font-medium text-[var(--ink-primary)] truncate max-w-[280px]">
                        {f.name}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11.5px] text-[var(--ink-muted)] whitespace-nowrap">
                        {f.modifiedTime ? formatShortTime(f.modifiedTime) : '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11.5px] text-[var(--ink-muted)] text-right whitespace-nowrap">
                        {f.size ? formatBytes(Number(f.size)) : 'Google Doc'}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === f.id}
                            onClick={() => void handleImport(f)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                          >
                            <Download className="w-3 h-3" />
                            {busyId === f.id ? 'Importing…' : 'Import'}
                          </button>
                          {f.webViewLink && (
                            <a
                              href={f.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`Open ${f.name} in Google Drive`}
                              className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={busyId === f.id}
                            onClick={() => setConfirmDeleteFile(f)}
                            aria-label={`Delete ${f.name} from Google Drive`}
                            className="p-1 text-[var(--ink-muted)] hover:text-[var(--status-invalid)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* Explicit Confirmation Modal for Saving to Google Drive */}
      {confirmSaveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm save to Google Drive"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setConfirmSaveOpen(false)}
        >
          <div
            className="w-full max-w-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              Save Report to Google Drive?
            </h3>
            <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
              This will create a new Markdown report file for <strong>{project.title}</strong> in your Google Drive account.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSaveOpen(false)}
                className="px-3 py-1.5 text-[12.5px] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSaveBackup()}
                className="px-3.5 py-1.5 text-[12.5px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md cursor-pointer"
              >
                Confirm Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal for Deleting from Google Drive */}
      {confirmDeleteFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete from Google Drive"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteFile(null)}
        >
          <div
            className="w-full max-w-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
              Delete File from Google Drive?
            </h3>
            <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
              Are you sure you want to permanently delete <strong>{confirmDeleteFile.name}</strong> from your Google Drive?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteFile(null)}
                className="px-3 py-1.5 text-[12.5px] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 text-[12.5px] font-medium text-white rounded-md cursor-pointer"
                style={{ backgroundColor: 'var(--status-invalid)' }}
              >
                Delete File
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
