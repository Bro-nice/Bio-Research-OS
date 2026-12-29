import { useState } from 'react';
import { CheckCircle2, Copy, Download, Package, Printer, X } from 'lucide-react';
import { buildProjectReportMarkdown } from '../lib/reportGenerator';
import { buildRoCrateZip } from '../lib/roCrateExport';
import type { AuthUser, ResearchProject } from '../lib/types';

export function ReportModal({
  open,
  onClose,
  project,
}: {
  open: boolean;
  onClose: () => void;
  project: ResearchProject;
}) {
  const [exportingCrate, setExportingCrate] = useState(false);

  if (!open) return null;
  const { markdown, verification } = buildProjectReportMarkdown(project);

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.shortCode.toLowerCase()}_evidence_report.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadRoCrate = async () => {
    setExportingCrate(true);
    try {
      const zipBlob = await buildRoCrateZip(project);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.shortCode.toLowerCase()}_rocrate_1_1.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExportingCrate(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Evidence-Linked Report"
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-[#DCD7CC] bg-[#F0EDE6] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-medium text-[#141413]">
              Evidence-Linked Report &amp; RO-Crate 1.1
            </h2>
            <p className="text-xs text-[#6E6A62] mt-0.5 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#115E49]" />
              Claim audit: {verification.status} ({verification.coveragePercent}% sourced ·{' '}
              {verification.unverifiedSentences.length} unverified)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report modal"
            className="p-1.5 text-[#6E6A62] hover:text-[#141413] rounded-[2px] hover:bg-[#DCD7CC]/50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 bg-[#FCFBF8]">
          <pre className="font-mono text-xs leading-[1.7] text-[#141413] whitespace-pre-wrap">
            {markdown}
          </pre>
        </div>

        <div className="px-6 py-4 border-t border-[#DCD7CC] bg-[#FFFEFC] flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#141413] bg-[#F7F5F0] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={handleDownloadRoCrate}
            disabled={exportingCrate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] disabled:bg-[#C8C1B2] rounded-[2px] cursor-pointer"
          >
            <Package className="w-3.5 h-3.5" />
            {exportingCrate ? 'Bundling RO-Crate…' : 'Download RO-Crate 1.1 (.zip)'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download Markdown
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

  if (!open) return null;

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setContent(reader.result);
    };
    reader.readAsText(file);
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
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#DCD7CC]">
          <h2 className="font-display text-xl font-medium text-[#141413]">Register Dataset File</h2>
          <button type="button" onClick={onClose} aria-label="Close upload modal" className="text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="block text-xs text-[#6E6A62]">
          Select local file (.fastq, .csv, .tsv, .fasta) or edit inline below
          <input
            type="file"
            accept=".fastq,.fq,.csv,.tsv,.fasta,.fa,.txt"
            onChange={handleFilePick}
            className="mt-1.5 block w-full text-xs text-[#43413D] file:mr-3 file:py-1.5 file:px-3 file:rounded-[2px] file:border file:border-[#C8C1B2] file:text-xs file:font-medium file:bg-[#F0EDE6] file:text-[#141413] hover:file:border-[#141413]"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Dataset Filename</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-2 text-sm font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
          <span>File Content Preview / Inline Data</span>
          <textarea
            rows={5}
            required
            spellCheck={false}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="p-3 font-mono text-xs bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
          />
        </label>

        {error && <p className="text-xs text-[#9B2C2C]">{error}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] cursor-pointer"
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
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#DCD7CC]">
          <h2 className="font-display text-xl font-medium text-[#141413]">New Research Folio</h2>
          <button type="button" onClick={onClose} aria-label="Close new project modal" className="text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
          <span>Study Title</span>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Immunotherapy Response Signatures in Melanoma"
            className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
          <span>Primary Research Question</span>
          <textarea
            rows={3}
            required
            value={researchQuestion}
            onChange={(e) => setResearchQuestion(e.target.value)}
            placeholder="Define the core hypothesis or analytical objective…"
            className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Organism / Build</span>
            <input
              type="text"
              value={organism}
              onChange={(e) => setOrganism(e.target.value)}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Assay Type</span>
            <input
              type="text"
              value={assay}
              onChange={(e) => setAssay(e.target.value)}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
          <span>Keywords (comma separated)</span>
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
          />
        </label>

        {error && <p className="text-xs text-[#9B2C2C]">{error}</p>}

        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] cursor-pointer"
          >
            Create Folio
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
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#DCD7CC]">
          <h2 className="font-display text-xl font-medium text-[#141413]">Invite Investigator</h2>
          <button type="button" onClick={onClose} aria-label="Close invite modal" className="text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#6E6A62] leading-relaxed">
          Updates sync live via Server-Sent Events across all open collaborator sessions on{' '}
          <span className="font-mono text-[#141413]">{project.id}</span>.
        </p>

        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            aria-label="Shareable invite link"
            value={inviteLink}
            className="flex-1 px-3 py-2 text-xs font-mono bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#43413D]"
          />
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-[#F0EDE6] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] text-[#141413] whitespace-nowrap cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 pt-3 border-t border-[#DCD7CC]">
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Collaborator Name</span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Priya Nair"
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="priya.nair@biolab.org"
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Role</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AuthUser['role'])}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            >
              <option value="Computational Biologist">Computational Biologist</option>
              <option value="Lead Investigator">Lead Investigator</option>
              <option value="Reviewer">Reviewer</option>
            </select>
          </label>
          <button
            type="submit"
            className="w-full py-2.5 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] rounded-[2px] cursor-pointer"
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
}: {
  open: boolean;
  onClose: () => void;
  user: AuthUser | null;
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (name: string, email: string, password: string, role: AuthUser['role']) => Promise<void>;
  onSwitchDemo: (profile: 'elena' | 'marcus') => Promise<void>;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<AuthUser['role']>('Computational Biologist');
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
      className="fixed inset-0 z-50 bg-[#141413]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-[#FFFEFC] border border-[#141413] rounded-[2px] shadow-2xl p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#DCD7CC]">
          <h2 className="font-display text-xl font-medium text-[#141413]">Investigator Account</h2>
          <button type="button" onClick={onClose} aria-label="Close auth modal" className="text-[#6E6A62] hover:text-[#141413] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {user && (
          <div className="p-3 bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px] text-xs text-[#43413D]">
            Signed in as <span className="font-semibold text-[#141413]">{user.name}</span> ({user.role})
          </div>
        )}

        <div className="flex gap-0.5 p-0.5 bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px]">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-[1px] cursor-pointer ${
              mode === 'login' ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]' : 'text-[#6E6A62]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-[1px] cursor-pointer ${
              mode === 'register' ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]' : 'text-[#6E6A62]'
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <>
              <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
                <span>Full Name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
                <span>Role</span>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as AuthUser['role'])}
                  className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
                >
                  <option value="Lead Investigator">Lead Investigator</option>
                  <option value="Computational Biologist">Computational Biologist</option>
                  <option value="Reviewer">Reviewer</option>
                </select>
              </label>
            </>
          )}
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[#6E6A62]">
            <span>Password</span>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="px-3 py-2 text-sm bg-[#F7F5F0] border border-[#C8C1B2] rounded-[2px] text-[#141413]"
            />
          </label>
          {error && <p className="text-xs text-[#9B2C2C]">{error}</p>}
          <button
            type="submit"
            className="w-full py-2.5 text-xs font-medium text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] rounded-[2px] cursor-pointer"
          >
            {mode === 'login' ? 'Sign In' : 'Register Researcher Account'}
          </button>
        </form>

        <div className="pt-3 border-t border-[#DCD7CC] space-y-2">
          <p className="text-[11px] text-[#6E6A62]">Switch collaborator workspace session:</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                await onSwitchDemo('elena');
                onClose();
              }}
              className="py-1.5 px-2 text-xs font-medium bg-[#F0EDE6] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] text-[#141413] cursor-pointer"
            >
              Dr. Elena Vance
            </button>
            <button
              type="button"
              onClick={async () => {
                await onSwitchDemo('marcus');
                onClose();
              }}
              className="py-1.5 px-2 text-xs font-medium bg-[#F0EDE6] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] text-[#141413] cursor-pointer"
            >
              Dr. Marcus Chen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
