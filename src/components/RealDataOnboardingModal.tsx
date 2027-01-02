import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FlaskConical,
  Loader2,
  Play,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { validateRealCountUpload, type ParsedRealCountUpload } from '../lib/phase8';
import type { ResearchProject } from '../lib/types';

interface RealDataOnboardingModalProps {
  open: boolean;
  onClose: () => void;
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>;
  onProjectCreated: (project: ResearchProject) => void;
  onOpenVisuals: () => void;
  onOpenExport: () => void;
}

const EXAMPLE_COUNTS_CSV = `gene,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3
TP53,120,134,128,412,398,425
MYC,540,515,528,192,205,184
CDKN1A,42,38,45,310,295,322
VEGFA,180,192,175,188,179,190
BRCA1,95,88,92,164,172,158`;

const EXAMPLE_META_CSV = `sample,condition,replicate,batch
ctrl_1,control,1,B1
ctrl_2,control,2,B2
ctrl_3,control,3,B1
trt_1,treated,1,B1
trt_2,treated,2,B2
trt_3,treated,3,B1`;

export function RealDataOnboardingModal({
  open,
  onClose,
  apiFetch,
  onProjectCreated,
  onOpenVisuals,
  onOpenExport,
}: RealDataOnboardingModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [title, setTitle] = useState('');
  const [researchQuestion, setResearchQuestion] = useState('');
  const [organism, setOrganism] = useState('Homo sapiens');
  const [countsRaw, setCountsRaw] = useState('');
  const [metadataRaw, setMetadataRaw] = useState('');
  const [engineStatus, setEngineStatus] = useState<{
    checked: boolean;
    reachable: boolean;
    label: string;
  }>({ checked: false, reachable: false, label: 'Checking bio-engine...' });
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [createdProject, setCreatedProject] = useState<ResearchProject | null>(null);
  const [executionModeLabel, setExecutionModeLabel] = useState('');

  const countsFileRef = useRef<HTMLInputElement>(null);
  const metaFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSubmitError('');
    apiFetch('/api/bio-engine/health?probe=1')
      .then(async (res) => {
        if (cancelled) return;
        const payload = (await res.json().catch(() => null)) as { reachable?: boolean } | null;
        if (res.ok && payload?.reachable === true) {
          setEngineStatus({
            checked: true,
            reachable: true,
            label: 'FastAPI + PyDESeq2 (NB-GLM) online',
          });
        } else {
          setEngineStatus({
            checked: true,
            reachable: false,
            label: 'PyDESeq2 offline — will run clearly flagged local exploratory check (Welch/Wilcoxon)',
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        setEngineStatus({
          checked: true,
          reachable: false,
          label: 'PyDESeq2 offline — will run clearly flagged local exploratory check (Welch/Wilcoxon)',
        });
      });
    return () => {
      cancelled = true;
    };
  }, [open, apiFetch]);

  const validation: ParsedRealCountUpload = useMemo(
    () => validateRealCountUpload(countsRaw, metadataRaw),
    [countsRaw, metadataRaw]
  );

  if (!open) return null;

  const readFileInto = (file: File | undefined, setter: (v: string) => void) => {
    if (!file) return;
    if (file.size > 4_500_000) {
      setSubmitError('Uploaded file exceeds the 4.5 MB browser ingestion cap. Use presigned S3 upload for larger matrices.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setter(typeof reader.result === 'string' ? reader.result : '');
      setSubmitError('');
    };
    reader.onerror = () => setSubmitError(`Failed to read file "${file.name}".`);
    reader.readAsText(file);
  };

  const canProceedToStep2 =
    title.trim().length >= 3 &&
    researchQuestion.trim().length >= 10 &&
    countsRaw.trim().length > 0 &&
    metadataRaw.trim().length > 0;

  const handleRunCreate = async () => {
    if (!validation.ok) {
      setSubmitError('Resolve blocking validation errors before creating the project.');
      return;
    }
    setBusy(true);
    setSubmitError('');
    try {
      const createRes = await apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          researchQuestion: researchQuestion.trim(),
          organism: organism.trim() || 'Homo sapiens',
          assay: 'Bulk RNA-seq',
          tags: ['real-data', 'bulk-rna-seq'],
        }),
      });
      const createData = (await createRes.json().catch(() => ({}))) as {
        project?: ResearchProject;
        error?: string;
      };
      if (!createRes.ok || !createData.project) {
        throw new Error(createData.error || 'Failed to create project.');
      }

      const projectId = createData.project.id;

      // Upload normalized raw count matrix CSV (never injects synthetic fallback rows)
      const uploadRes = await apiFetch(`/api/projects/${projectId}/files`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'raw_counts.csv',
          content: validation.normalizedCsv,
          description: `Uploaded raw count matrix (${validation.genes} genes, ${validation.controlColumns.length} control, ${validation.treatedColumns.length} treated).`,
        }),
      });
      const uploadData = (await uploadRes.json().catch(() => ({}))) as {
        project?: ResearchProject;
        error?: string;
      };
      if (!uploadRes.ok) {
        throw new Error(uploadData.error || 'Count matrix upload failed.');
      }

      // Upload sample metadata sheet as separate tracked CSV artifact
      const metaRes = await apiFetch(`/api/projects/${projectId}/files`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'sample_metadata.csv',
          content: metadataRaw.trim(),
          description: `Sample metadata sheet (${validation.metadata.length} samples).`,
        }),
      });
      const metaData = (await metaRes.json().catch(() => ({}))) as {
        project?: ResearchProject;
        error?: string;
      };
      if (!metaRes.ok) {
        throw new Error(metaData.error || 'Sample metadata upload failed.');
      }

      let latestProject: ResearchProject = metaData.project ?? uploadData.project ?? createData.project;

      // Execute DE analysis — never silently fakes PyDESeq2 if backend is offline
      if (engineStatus.reachable) {
        const jobRes = await apiFetch(`/api/projects/${projectId}/jobs`, {
          method: 'POST',
          body: JSON.stringify({
            kind: 'pydeseq2_deg',
            method: 'pydeseq2',
            rows: validation.previewRows.map((r) => ({
              gene: r.gene,
              controlCounts: r.controlCounts,
              treatedCounts: r.treatedCounts,
            })),
          }),
        });
        if (jobRes.ok) {
          setExecutionModeLabel('Dispatched to FastAPI PyDESeq2 (NB-GLM) background job queue');
        } else {
          const errJson = (await jobRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || 'PyDESeq2 job submission failed.');
        }
      } else {
        const pipeRes = await apiFetch(`/api/projects/${projectId}/pipelines/run`, {
          method: 'POST',
          body: JSON.stringify({ pipelineId: 'PIPE-DEG', method: 'welch_log2cpm' }),
        });
        const pipeData = (await pipeRes.json().catch(() => ({}))) as {
          project?: ResearchProject;
          error?: string;
        };
        if (pipeRes.ok && pipeData.project) {
          latestProject = pipeData.project;
          setExecutionModeLabel('Exploratory local sensitivity check (Welch log2-CPM — PyDESeq2 backend offline)');
        } else {
          throw new Error(pipeData.error || `Exploratory DE pipeline run failed (HTTP ${pipeRes.status}).`);
        }
      }

      setCreatedProject(latestProject);
      onProjectCreated(latestProject);
      setStep(3);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unexpected onboarding error.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="real-data-onboarding-title"
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-2xl"
        data-testid="real-data-onboarding-modal"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-5 py-3.5">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--accent-focus)] font-medium">
              Guided Bulk RNA-seq Onboarding · Step {step} of 3
            </p>
            <h2
              id="real-data-onboarding-title"
              className="font-serif text-lg font-medium text-[var(--ink-primary)]"
            >
              Start Real Project (Upload Raw Counts)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close onboarding modal"
            className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-3 border-b border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[11.5px] font-mono">
          {[
            { num: 1, label: '1. Upload Counts & Sheet' },
            { num: 2, label: '2. Pre-Flight Guardrails' },
            { num: 3, label: '3. Inspect & Export' },
          ].map((s) => (
            <div
              key={s.num}
              className={`px-4 py-2.5 text-center border-r last:border-r-0 border-[var(--border-hairline)] ${
                step === s.num
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-focus)] font-semibold border-b-2 border-b-[var(--accent-focus)]'
                  : step > s.num
                    ? 'text-[var(--status-valid)] font-medium'
                    : 'text-[var(--ink-secondary)]'
              }`}
            >
              {s.label}
            </div>
          ))}
        </div>

        <div className="space-y-4 p-5">
          {submitError && (
            <div className="flex items-start gap-2.5 rounded-[4px] border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {step === 1 && (
            <>
              <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                Upload raw, unnormalized integer gene counts (CSV/TSV) and a sample metadata sheet.
                No synthetic fallback rows are ever injected if validation fails.
              </p>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                    Project Title
                  </span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Drug-X Acute Response (Batch 1)"
                    className="w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-focus)] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                    Organism
                  </span>
                  <input
                    type="text"
                    value={organism}
                    onChange={(e) => setOrganism(e.target.value)}
                    placeholder="Homo sapiens"
                    className="w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-focus)] focus:outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                  Research Question
                </span>
                <input
                  type="text"
                  value={researchQuestion}
                  onChange={(e) => setResearchQuestion(e.target.value)}
                  placeholder="Which pathways show differential expression between treated and control replicates?"
                  className="w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-focus)] focus:outline-none"
                />
              </label>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                      <FileSpreadsheet className="h-3.5 w-3.5" /> Raw Integer Counts (CSV/TSV)
                    </span>
                    <button
                      type="button"
                      onClick={() => countsFileRef.current?.click()}
                      className="flex items-center gap-1 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--accent-focus)] cursor-pointer"
                    >
                      <Upload className="h-3 w-3" /> Upload File
                    </button>
                    <input
                      ref={countsFileRef}
                      type="file"
                      accept=".csv,.tsv,.txt"
                      className="hidden"
                      onChange={(e) => readFileInto(e.target.files?.[0], setCountsRaw)}
                    />
                  </div>
                  <textarea
                    value={countsRaw}
                    onChange={(e) => setCountsRaw(e.target.value)}
                    rows={7}
                    placeholder={'gene,ctrl_1,ctrl_2,trt_1,trt_2\nTP53,120,134,412,398'}
                    className="w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] p-2.5 font-mono text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-focus)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                      <Database className="h-3.5 w-3.5" /> Sample Metadata Sheet
                    </span>
                    <button
                      type="button"
                      onClick={() => metaFileRef.current?.click()}
                      className="flex items-center gap-1 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--accent-focus)] cursor-pointer"
                    >
                      <Upload className="h-3 w-3" /> Upload File
                    </button>
                    <input
                      ref={metaFileRef}
                      type="file"
                      accept=".csv,.tsv,.txt"
                      className="hidden"
                      onChange={(e) => readFileInto(e.target.files?.[0], setMetadataRaw)}
                    />
                  </div>
                  <textarea
                    value={metadataRaw}
                    onChange={(e) => setMetadataRaw(e.target.value)}
                    rows={7}
                    placeholder={'sample,condition,replicate,batch\nctrl_1,control,1,B1'}
                    className="w-full rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] p-2.5 font-mono text-[11px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-focus)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => {
                    if (!title) setTitle('Example Format Validation Run');
                    if (!researchQuestion) {
                      setResearchQuestion('Which genes change significantly between control and treated replicates?');
                    }
                    setCountsRaw(EXAMPLE_COUNTS_CSV);
                    setMetadataRaw(EXAMPLE_META_CSV);
                  }}
                  className="font-mono text-[10.5px] text-[var(--ink-secondary)] underline underline-offset-2 hover:text-[var(--accent-focus)] cursor-pointer"
                >
                  Load example format template (optional)
                </button>

                <button
                  type="button"
                  disabled={!canProceedToStep2}
                  onClick={() => setStep(2)}
                  className="flex items-center gap-1.5 rounded-[4px] bg-[var(--ink-primary)] px-4 py-2 font-mono text-xs font-medium text-[var(--bg-canvas)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                >
                  Validate &amp; Review Guardrails <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
                  <div className="font-mono text-[10px] uppercase text-[var(--ink-secondary)]">Genes</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                    {validation.genes}
                  </div>
                </div>
                <div className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
                  <div className="font-mono text-[10px] uppercase text-[var(--ink-secondary)]">Control Reps</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                    {validation.controlColumns.length}
                  </div>
                </div>
                <div className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
                  <div className="font-mono text-[10px] uppercase text-[var(--ink-secondary)]">Treated Reps</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                    {validation.treatedColumns.length}
                  </div>
                </div>
                <div className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3">
                  <div className="font-mono text-[10px] uppercase text-[var(--ink-secondary)]">Delimiter</div>
                  <div className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                    {validation.delimiter === '\t' ? 'TSV' : 'CSV'}
                  </div>
                </div>
              </div>

              <div className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-panel)] p-3 text-xs">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-secondary)]">
                  Compute Backend Status
                </div>
                <div className="mt-1 flex items-center gap-2 font-medium text-[var(--ink-primary)]">
                  {engineStatus.reachable ? (
                    <CheckCircle2 className="h-4 w-4 text-[var(--status-valid)]" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-[var(--status-stale)]" />
                  )}
                  <span>{engineStatus.label}</span>
                </div>
              </div>

              {validation.errors.length > 0 && (
                <div className="space-y-1.5 rounded-[4px] border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                  <div className="font-mono text-[10px] uppercase font-semibold">
                    Blocking Validation Errors ({validation.errors.length})
                  </div>
                  <ul className="list-disc pl-4 space-y-1">
                    {validation.errors.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(validation.warnings.length > 0 || validation.guardrails.length > 0) && (
                <div className="space-y-2 rounded-[4px] border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                  <div className="font-mono text-[10px] uppercase font-semibold">
                    Pre-Flight Statistical Guardrails
                  </div>
                  {validation.warnings.map((w, i) => (
                    <div key={`w-${i}`} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                  {validation.guardrails.map((g) => (
                    <div key={g.id} className="flex items-start gap-2">
                      <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <div>
                        <span className="font-semibold">{g.title}:</span> {g.explanation}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-[var(--border-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3.5 py-2 font-mono text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  Back to Upload
                </button>
                <button
                  type="button"
                  disabled={!validation.ok || busy}
                  onClick={handleRunCreate}
                  className="flex items-center gap-1.5 rounded-[4px] bg-[var(--ink-primary)] px-4 py-2 font-mono text-xs font-medium text-[var(--bg-canvas)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                >
                  {busy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Creating Project...
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" /> Create Real Project &amp; Run
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {step === 3 && createdProject && (
            <div className="space-y-4 py-2 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--status-valid)]" />
              <div>
                <h3 className="font-serif text-xl font-medium text-[var(--ink-primary)]">
                  {createdProject.title}
                </h3>
                <p className="mt-1 font-mono text-xs text-[var(--ink-secondary)]">
                  Project ID: {createdProject.id} · {validation.genes} genes validated · SHA-256 provenance recorded
                </p>
                <p className="mt-2 text-xs text-[var(--ink-secondary)]">{executionModeLabel}</p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenVisuals();
                  }}
                  className="rounded-[4px] bg-[var(--ink-primary)] px-4 py-2 font-mono text-xs font-medium text-[var(--bg-canvas)] hover:opacity-90 cursor-pointer"
                >
                  Inspect Volcano / PCA / Multiverse
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenExport();
                  }}
                  className="rounded-[4px] border border-[var(--border-strong)] bg-[var(--bg-panel)] px-4 py-2 font-mono text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] hover:border-[var(--accent-focus)] cursor-pointer"
                >
                  Export Verified RO-Crate 1.3
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
