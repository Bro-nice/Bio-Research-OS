import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Package,
  Play,
  Save,
  ShieldAlert,
  Terminal,
  Upload,
} from 'lucide-react';
import {
  generateNextflowConfig,
  generateNextflowRunCommand,
  generateNextflowSamplesheet,
  type NextflowTargetProfile,
} from '../lib/bioinformatics';
import { runStatisticalGuardrails, type GuardrailFixAction } from '../lib/bioGuardrails';
import { buildContainerBundleZip, generateContainerBundleFiles } from '../lib/containerize';
import { selectProjectStats } from '../lib/selectors';
import type { PipelineRun, ResearchProject, StatisticalMethod } from '../lib/types';
import type { BiowasmRunResponse, BiowasmTool, WasmCapabilities } from '../workers/biowasmWorker';
import { ReproDiffView } from './ReproDiffView';

interface PipelineViewProps {
  project: ResearchProject;
  onRunPipeline: (params: {
    inputDatasetId?: string;
    lfcThreshold: number;
    padjThreshold: number;
    minPhred?: number;
  }) => Promise<void>;
  onSaveYaml: (pipeId: string, yaml: string) => Promise<void>;
  onIngestClientRun: (payload: Record<string, unknown>) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  onMultiverseUpdate?: (payload: {
    statMethod: StatisticalMethod;
    excludedReplicates: string[];
  }) => Promise<void>;
  onOpenDatasets?: () => void;
  busy: boolean;
}

const BIOWASM_TOOLS: Array<{ id: BiowasmTool; label: string; hint: string }> = [
  { id: 'seqtk', label: 'seqtk', hint: 'fqchk' },
  { id: 'samtools', label: 'samtools', hint: 'flagstat' },
  { id: 'fastp', label: 'fastp', hint: 'filter' },
  { id: 'bcftools', label: 'bcftools', hint: 'stats' },
  { id: 'minimap2', label: 'minimap2', hint: 'check' },
];

const NF_PROFILES: Array<{ id: NextflowTargetProfile; label: string }> = [
  { id: 'all', label: 'All Profiles' },
  { id: 'docker', label: 'Docker' },
  { id: 'slurm', label: 'SLURM' },
  { id: 'cloud', label: 'Batch' },
];

export function PipelineView({
  project,
  onRunPipeline,
  onSaveYaml,
  onIngestClientRun,
  onInspectNode,
  onMultiverseUpdate,
  onOpenDatasets,
  busy,
}: PipelineViewProps) {
  const pipe = project.pipelines[0];
  const stats = selectProjectStats(project);

  const [editorMode, setEditorMode] = useState<'dag' | 'diff' | 'yaml' | 'nextflow' | 'container'>('dag');
  const [containerFileTab, setContainerFileTab] = useState<'dockerfile' | 'singularity' | 'conda' | 'reproduce'>('dockerfile');
  const [exportingContainer, setExportingContainer] = useState(false);
  const [nfProfile, setNfProfile] = useState<NextflowTargetProfile>('all');
  const [yamlDraft, setYamlDraft] = useState(pipe?.yaml ?? '');
  const [selectedRunId, setSelectedRunId] = useState<string>(project.pipelineRuns[0]?.id ?? '');
  const [lfcThreshold, setLfcThreshold] = useState<number>(
    Number(pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0)
  );
  const [padjThreshold, setPadjThreshold] = useState<number>(
    Number(pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05)
  );
  const [minPhred, setMinPhred] = useState<number>(stats.minPhredGoal);
  const [selectedFastq, setSelectedFastq] = useState<string>(
    project.datasets.find((d) => d.format === 'fastq')?.id ?? ''
  );
  const [saveMessage, setSaveMessage] = useState('');
  const [yamlError, setYamlError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const wasmWatchdogRef = useRef<number | null>(null);
  const [selectedTool, setSelectedTool] = useState<BiowasmTool>('seqtk');
  const [wasmCaps, setWasmCaps] = useState<WasmCapabilities | null>(null);
  const [wasmBusy, setWasmBusy] = useState(false);
  const [wasmProgress, setWasmProgress] = useState('');
  const [wasmResult, setWasmResult] = useState<BiowasmRunResponse | null>(null);

  const clearWasmWatchdog = () => {
    if (wasmWatchdogRef.current !== null) {
      window.clearTimeout(wasmWatchdogRef.current);
      wasmWatchdogRef.current = null;
    }
  };

  useEffect(() => {
    setYamlDraft(pipe?.yaml ?? '');
    setMinPhred(stats.minPhredGoal);
  }, [pipe?.yaml, project.id, stats.minPhredGoal]);

  useEffect(() => {
    if (project.pipelineRuns.length > 0 && !project.pipelineRuns.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(project.pipelineRuns[0].id);
    }
  }, [project.pipelineRuns, selectedRunId]);

  useEffect(() => {
    let mounted = true;
    try {
      const worker = new Worker(new URL('../workers/biowasmWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;
      const onProbe = (event: MessageEvent<{ type?: string; capabilities?: WasmCapabilities }>) => {
        if (mounted && event.data?.type === 'capabilities' && event.data.capabilities) {
          setWasmCaps(event.data.capabilities);
        }
      };
      worker.addEventListener('message', onProbe);
      worker.postMessage({ type: 'probe' });
      return () => {
        mounted = false;
        clearWasmWatchdog();
        worker.removeEventListener('message', onProbe);
        worker.terminate();
        workerRef.current = null;
      };
    } catch {
      return undefined;
    }
  }, []);

  const guardrails = runStatisticalGuardrails(project, project.degResults, {
    lfcThreshold,
    padjThreshold,
  });

  const handleApplyGuardrailFix = async (action: GuardrailFixAction) => {
    if (action.type === 'open_datasets') {
      onOpenDatasets?.();
      return;
    }
    if (action.type === 'set_thresholds') {
      setLfcThreshold(action.lfcThreshold);
      setPadjThreshold(action.padjThreshold);
      return;
    }
    if (action.type === 'switch_method' && onMultiverseUpdate) {
      await onMultiverseUpdate({
        statMethod: action.method,
        excludedReplicates: project.excludedReplicates ?? [],
      });
      return;
    }
    if (action.type === 'exclude_replicate' && onMultiverseUpdate) {
      const next = Array.from(new Set([...(project.excludedReplicates ?? []), action.replicateId]));
      await onMultiverseUpdate({
        statMethod: project.statMethod ?? 'welch_log2cpm',
        excludedReplicates: next,
      });
    }
  };

  const activeRun: PipelineRun | undefined =
    project.pipelineRuns.find((r) => r.id === selectedRunId) ?? project.pipelineRuns[0];
  const fastqFiles = project.datasets.filter((d) => d.format === 'fastq');
  const nextflowText = generateNextflowConfig(project, nfProfile);
  const nextflowCommand = generateNextflowRunCommand(project, nfProfile === 'all' ? 'docker' : nfProfile);
  const samplesheetText = generateNextflowSamplesheet(project);
  const containerFiles = generateContainerBundleFiles(project);

  const handleDownloadContainerZip = async () => {
    setExportingContainer(true);
    try {
      const blob = await buildContainerBundleZip(project);
      const slug = project.shortCode.toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'study';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}_container_bundle.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExportingContainer(false);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleSaveYaml = async () => {
    if (!pipe) return;
    setYamlError('');
    setSaveMessage('');
    try {
      await onSaveYaml(pipe.id, yamlDraft);
      setSaveMessage('YAML saved and propagated to Living Evidence Graph.');
    } catch (err) {
      setYamlError(err instanceof Error ? err.message : 'Invalid YAML specification.');
    }
  };

  const handleSyncMinPhred = async (nextVal: number) => {
    setMinPhred(nextVal);
    if (!pipe) return;
    const updated = yamlDraft.replace(/min_phred:\s*\d+/g, `min_phred: ${nextVal}`);
    setYamlDraft(updated);
    try {
      await onSaveYaml(pipe.id, updated);
    } catch {
      // Keep draft editable if save fails
    }
  };

  const runBiowasm = (
    fileName: string,
    fileFormat: 'fastq' | 'fasta' | 'bam' | 'vcf',
    content: string | ArrayBuffer,
    toolOverride?: BiowasmTool
  ) => {
    setWasmBusy(true);
    setWasmProgress('Starting isolated Biowasm WebWorker…');
    setWasmResult(null);
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('../workers/biowasmWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    const worker = workerRef.current;
    const reqId = `wasm-${Date.now()}`;
    const tool = toolOverride ?? selectedTool;
    const onMsg = async (
      event: MessageEvent<
        BiowasmRunResponse | { id: string; status: 'progress'; message: string } | { type?: string }
      >
    ) => {
      if (!('id' in event.data) || event.data.id !== reqId) return;
      if (event.data.status === 'progress') {
        setWasmProgress(event.data.message);
        return;
      }
      worker.removeEventListener('message', onMsg);
      const res = event.data as BiowasmRunResponse;
      setWasmResult(res);
      setWasmCaps(res.capabilities);
      setWasmBusy(false);
      setWasmProgress('');
      if (res.status === 'completed') {
        await onIngestClientRun({
          engine: 'biowasm',
          fileName,
          toolName: res.toolName,
          toolVersion: res.toolVersion,
          command: res.command,
          exitCode: res.exitCode,
          inputSha256: res.inputSha256,
          stdoutSha256: res.stdoutSha256,
          summaryMetrics: res.summaryMetrics,
        });
      }
    };
    clearWasmWatchdog();
    worker.addEventListener('message', onMsg);
    wasmWatchdogRef.current = window.setTimeout(() => {
      worker.removeEventListener('message', onMsg);
      worker.terminate();
      workerRef.current = null;
      setWasmBusy(false);
      setWasmProgress('Biowasm worker timed out after 45s and was terminated.');
    }, 45_000);
    worker.postMessage({ id: reqId, fileName, fileFormat, tool, content });
  };

  const handleLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const fmt: 'fastq' | 'fasta' | 'bam' | 'vcf' = lower.endsWith('.bam')
      ? 'bam'
      : lower.endsWith('.vcf') || lower.endsWith('.bcf')
        ? 'vcf'
        : lower.endsWith('.fa') || lower.endsWith('.fasta')
          ? 'fasta'
          : 'fastq';
    const inferred: BiowasmTool = fmt === 'bam' ? 'samtools' : fmt === 'vcf' ? 'bcftools' : selectedTool;
    setSelectedTool(inferred);
    const reader = new FileReader();
    reader.onload = () => reader.result && runBiowasm(file.name, fmt, reader.result, inferred);
    if (fmt === 'bam') reader.readAsArrayBuffer(file);
    else reader.readAsText(file);
  };

  if (!pipe) {
    return (
      <div className="p-12 text-center text-[13px] text-[var(--ink-muted)]">
        No pipeline configured for this project.
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-6 lg:px-10 py-8 space-y-7 bg-[var(--bg-canvas)]">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--border-hairline)]">
        <div className="space-y-1">
          <div className="font-mono text-[12px] text-[var(--ink-muted)]">{pipe.id} · {pipe.steps.length} stages</div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            {pipe.name}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] p-0.5 text-[12px]">
            {(
              [
                ['dag', 'Stage Rail'],
                ['diff', 'Diff'],
                ['yaml', 'YAML Spec'],
                ['nextflow', 'nf-core'],
                ['container', 'Container'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setEditorMode(id)}
                className={`px-3 py-1 rounded-[2px] font-medium cursor-pointer instrument-ease ${
                  editorMode === id
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || project.datasets.length === 0}
            onClick={() =>
              onRunPipeline({
                inputDatasetId: selectedFastq || undefined,
                lfcThreshold,
                padjThreshold,
                minPhred,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-40 rounded-[2px] cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Running…' : 'Run'}
          </button>
        </div>
      </header>

      {/* Responsive Parameter Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(220px,1.4fr)_minmax(190px,1fr)_minmax(190px,1fr)_minmax(145px,0.75fr)] gap-3 pb-5 border-b border-[var(--border-hairline)] text-[12px] items-center">
        <label className="flex items-center gap-2 text-[var(--ink-muted)] min-w-0">
          <span className="shrink-0">Input</span>
          <select
            value={selectedFastq}
            onChange={(e) => setSelectedFastq(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-1 font-mono bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] truncate"
          >
            {fastqFiles.length === 0 ? (
              <option value="">None</option>
            ) : (
              fastqFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.id} · {f.name}
                </option>
              ))
            )}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[var(--ink-muted)] min-w-0">
          <span className="shrink-0">|log2FC|</span>
          <input
            type="range"
            aria-label="log2FC threshold slider"
            step="0.1"
            min="0.2"
            max="4"
            value={lfcThreshold}
            onChange={(e) => setLfcThreshold(Math.max(0.2, Number(e.target.value) || 1.0))}
            className="flex-1 min-w-[48px] accent-[var(--accent-focus)]"
          />
          <input
            type="number"
            step="0.1"
            min="0.2"
            max="5"
            value={lfcThreshold}
            onChange={(e) => setLfcThreshold(Math.max(0.2, Number(e.target.value) || 1.0))}
            className="w-16 shrink-0 px-2 py-1 font-mono tabular-nums bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>
        <label className="flex items-center gap-2 text-[var(--ink-muted)] min-w-0">
          <span className="shrink-0">FDR</span>
          <input
            type="range"
            aria-label="FDR threshold slider"
            step="0.001"
            min="0.001"
            max="0.2"
            value={Math.min(0.2, padjThreshold)}
            onChange={(e) => setPadjThreshold(Math.max(0.001, Number(e.target.value) || 0.05))}
            className="flex-1 min-w-[48px] accent-[var(--accent-focus)]"
          />
          <input
            type="number"
            step="0.01"
            min="0.001"
            max="0.5"
            value={padjThreshold}
            onChange={(e) => setPadjThreshold(Math.max(0.001, Number(e.target.value) || 0.05))}
            className="w-16 shrink-0 px-2 py-1 font-mono tabular-nums bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>
        <label className="flex items-center gap-2 text-[var(--ink-muted)] min-w-0">
          <span className="shrink-0">min_phred</span>
          <input
            type="number"
            min="10"
            max="42"
            value={minPhred}
            onChange={(e) => handleSyncMinPhred(Math.max(10, Math.min(42, Number(e.target.value) || 30)))}
            className="flex-1 min-w-[60px] max-w-[84px] px-2 py-1 font-mono tabular-nums bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)]"
          />
        </label>
      </section>

      {/* Guided Statistical Guardrails Pre-Flight Strip */}
      <section className="space-y-2" aria-label="Pre-flight statistical guardrails">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--ink-muted)]">
          <span>Pre-flight statistical guardrails · PyDESeq2 (NB-GLM) requires raw integer counts</span>
          <span>Local Welch / Wilcoxon = exploratory sensitivity checks only</span>
        </div>
        <div
          className={`grid gap-2 ${
            guardrails.length === 1
              ? 'grid-cols-1'
              : guardrails.length === 3
                ? 'grid-cols-1 md:grid-cols-3'
                : 'grid-cols-1 md:grid-cols-2'
          }`}
        >
          {guardrails.map((g, idx) => (
            <div
              key={g.id}
              data-testid="preflight-guardrail-card"
              className={`px-3.5 py-2.5 border rounded-[2px] bg-[var(--bg-elevated)] flex items-start justify-between gap-3 text-[12px] ${
                guardrails.length > 3 && guardrails.length % 2 === 1 && idx === guardrails.length - 1
                  ? 'md:col-span-2'
                  : ''
              }`}
              style={{
                borderColor:
                  g.severity === 'critical'
                    ? 'var(--status-invalid)'
                    : g.severity === 'warning'
                      ? 'var(--status-stale)'
                      : 'var(--border-hairline)',
              }}
            >
              <div className="flex items-start gap-2 min-w-0">
                {g.severity === 'critical' ? (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--status-invalid)' }} />
                ) : g.severity === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--status-stale)' }} />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--status-valid)' }} />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium text-[var(--ink-primary)] flex items-center gap-2">
                    <span>{g.title}</span>
                    {g.metric && (
                      <span className="font-mono text-[11px] text-[var(--ink-muted)]">{g.metric}</span>
                    )}
                  </div>
                  <p className="text-[var(--ink-secondary)] leading-snug">{g.explanation}</p>
                </div>
              </div>
              {g.fixLabel && g.fixAction && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApplyGuardrailFix(g.fixAction!)}
                  className="px-2.5 py-1 text-[11px] font-medium border border-[var(--border-strong)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-[2px] shrink-0 cursor-pointer disabled:opacity-40"
                >
                  {g.fixLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Primary View: Horizontal Stage Rail / Diff / YAML Spec / nf-core */}
      {editorMode === 'diff' ? (
        <ReproDiffView project={project} />
      ) : editorMode === 'dag' ? (
        <section className="space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-stretch gap-3">
            {pipe.steps.map((step, idx) => {
              const run = activeRun?.steps.find((s) => s.stepId === step.id);
              return (
                <div key={step.id} className="flex-1 flex items-center gap-3 min-w-0">
                  <div className="flex-1 h-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] rounded-[2px] p-4 flex flex-col justify-between gap-4 min-w-0">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[12px]">
                        <span className="text-[var(--ink-muted)]">0{idx + 1}</span>
                        <span style={{ color: run ? 'var(--status-valid)' : 'var(--ink-muted)' }}>
                          {run ? run.status : 'ready'}
                        </span>
                      </div>
                      <h2 className="text-[14px] font-semibold text-[var(--ink-primary)] leading-snug">
                        {step.name}
                      </h2>
                      <div className="font-mono text-[12px] text-[var(--ink-secondary)]">
                        {step.tool} v{step.version}
                      </div>
                      <div className="font-mono text-[12px] text-[var(--ink-muted)] truncate">
                        → {step.outputName}
                      </div>
                    </div>

                    {run?.outputNodeId && (
                      <button
                        type="button"
                        onClick={() => onInspectNode(run.outputNodeId!)}
                        style={{ color: 'var(--accent-focus)' }}
                        className="inline-flex items-center gap-1 text-[12px] font-mono hover:underline cursor-pointer w-fit"
                      >
                        {run.outputNodeId}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {idx < pipe.steps.length - 1 && (
                    <ArrowRight className="hidden lg:block w-4 h-4 text-[var(--border-strong)] shrink-0" />
                  )}
                </div>
              );
            })}
          </div>

          {/* Local Biowasm SIMD Instrument Bar */}
          <div className="p-4 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[12px] font-mono">
                <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} />
                <span className="text-[var(--ink-primary)] font-medium">Biowasm / Aioli</span>
                <span className="text-[var(--ink-muted)]">
                  · SIMD v128: {wasmCaps ? (wasmCaps.simdSupported ? 'enabled' : 'scalar') : 'probing'} · {wasmCaps?.hardwareConcurrency ?? '—'} cores
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium text-[var(--ink-primary)] bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-[2px] cursor-pointer">
                  <Upload className="w-3 h-3" />
                  Local File
                  <input
                    type="file"
                    accept=".fastq,.fq,.fasta,.fa,.bam,.vcf,.bcf"
                    onChange={handleLocalFile}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  disabled={wasmBusy || fastqFiles.length === 0}
                  onClick={() => {
                    const ds = project.datasets.find((d) => d.id === selectedFastq) ?? fastqFiles[0];
                    if (ds) runBiowasm(ds.name, 'fastq', ds.rawContent, selectedTool);
                  }}
                  className="px-2.5 py-1 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] rounded-[2px] cursor-pointer disabled:opacity-40"
                >
                  {wasmBusy ? 'Running…' : `Run ${selectedTool}`}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {BIOWASM_TOOLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTool(t.id)}
                  className={`px-2 py-1 text-[12px] font-mono rounded-[2px] border cursor-pointer instrument-ease ${
                    selectedTool === t.id
                      ? 'bg-[var(--bg-elevated)] border-[var(--accent-focus)] text-[var(--ink-primary)]'
                      : 'border-[var(--border-hairline)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {wasmProgress && (
              <div className="text-[12px] font-mono text-[var(--ink-secondary)]">{wasmProgress}</div>
            )}
            {wasmResult && (
              <pre
                className="p-3 rounded-[2px] text-[12px] font-mono overflow-x-auto max-h-[180px]"
                style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
              >
                $ {wasmResult.command}
                {'\n'}
                {wasmResult.status === 'completed' ? wasmResult.stdout : wasmResult.stderr}
              </pre>
            )}
          </div>
        </section>
      ) : editorMode === 'yaml' ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-[13px] text-[var(--ink-secondary)]">
              Edit <code className="px-1 py-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px]">min_phred</code>,{' '}
              <code className="px-1 py-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px]">kmer_size</code>,{' '}
              <code className="px-1 py-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px]">lfc_threshold</code>, or{' '}
              <code className="px-1 py-0.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] text-[12px]">padj_threshold</code>. Saving re-evaluates linked claims.
            </p>
            <button
              type="button"
              onClick={handleSaveYaml}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] rounded-[2px] cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save &amp; Propagate
            </button>
          </div>
          <textarea
            aria-label="Pipeline YAML editor"
            value={yamlDraft}
            onChange={(e) => setYamlDraft(e.target.value)}
            rows={16}
            spellCheck={false}
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            className="dark-scrollbar w-full p-4 font-mono text-[12px] leading-relaxed rounded-[2px] border border-[var(--border-hairline)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-focus)]"
          />
          {yamlError && <p className="text-[12px]" style={{ color: 'var(--status-invalid)' }}>{yamlError}</p>}
          {saveMessage && <p className="text-[12px]" style={{ color: 'var(--status-valid)' }}>{saveMessage}</p>}
        </section>
      ) : editorMode === 'nextflow' ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] p-0.5 text-[12px]">
              {NF_PROFILES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setNfProfile(p.id)}
                  className={`px-2.5 py-1 rounded-[2px] cursor-pointer ${
                    nfProfile === p.id
                      ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => handleCopy(nextflowText, 'nf')}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[12px] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] cursor-pointer"
            >
              {copiedKey === 'nf' ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'nf' ? 'Copied' : 'Copy Config'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-3 px-3 py-2 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] font-mono text-[12px]">
            <code className="overflow-x-auto text-[var(--ink-primary)]">{nextflowCommand}</code>
            <button
              type="button"
              onClick={() => handleCopy(nextflowCommand, 'cmd')}
              style={{ color: 'var(--accent-focus)' }}
              className="shrink-0 cursor-pointer hover:underline"
            >
              {copiedKey === 'cmd' ? 'Copied' : 'Copy CLI'}
            </button>
          </div>
          <pre
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            className="dark-scrollbar p-4 rounded-[2px] font-mono text-[12px] leading-relaxed overflow-x-auto"
          >
            {nextflowText}
          </pre>
          <pre className="p-3 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-[2px] font-mono text-[12px] text-[var(--ink-primary)] overflow-x-auto">
            {samplesheetText}
          </pre>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--ink-primary)]">
                <Package className="w-4 h-4 text-[var(--accent-focus)]" />
                <span>One-Click Reproducible Container Bundle</span>
              </div>
              <p className="text-[12px] text-[var(--ink-muted)]">
                Exports pinned Docker, Singularity/Apptainer, Conda/Micromamba, Nextflow config, samplesheet, and SHA-256 manifest so anyone can re-run this exact workflow years later.
              </p>
            </div>
            <button
              type="button"
              disabled={exportingContainer}
              onClick={() => void handleDownloadContainerZip()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-medium text-[var(--bg-canvas)] bg-[var(--ink-primary)] hover:opacity-90 disabled:opacity-50 rounded-md cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingContainer ? 'Packaging…' : 'Download Container Bundle (.zip)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-md p-0.5 text-[12px]">
              {(
                [
                  ['dockerfile', 'Dockerfile'],
                  ['singularity', 'Singularity.def'],
                  ['conda', 'environment.yml'],
                  ['reproduce', 'reproduce.sh'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setContainerFileTab(id)}
                  className={`px-2.5 py-1 rounded-sm cursor-pointer font-mono ${
                    containerFileTab === id
                      ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] border border-[var(--border-strong)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)] border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const text =
                  containerFileTab === 'dockerfile'
                    ? containerFiles.dockerfile
                    : containerFileTab === 'singularity'
                      ? containerFiles.singularityDef
                      : containerFileTab === 'conda'
                        ? containerFiles.environmentYml
                        : containerFiles.reproduceSh;
                void handleCopy(text, `ctr-${containerFileTab}`);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] border border-[var(--border-strong)] rounded-md text-[var(--ink-primary)] cursor-pointer"
            >
              {copiedKey === `ctr-${containerFileTab}` ? (
                <Check className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedKey === `ctr-${containerFileTab}` ? 'Copied' : 'Copy file'}
            </button>
          </div>

          <pre
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            className="dark-scrollbar p-4 rounded-md font-mono text-[12px] leading-relaxed overflow-x-auto max-h-[340px]"
          >
            {containerFileTab === 'dockerfile'
              ? containerFiles.dockerfile
              : containerFileTab === 'singularity'
                ? containerFiles.singularityDef
                : containerFileTab === 'conda'
                  ? containerFiles.environmentYml
                  : containerFiles.reproduceSh}
          </pre>
        </section>
      )}

      {/* Quiet Monospace Execution Logs Drawer */}
      <section className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-primary)]">
            <Terminal className="w-4 h-4 text-[var(--ink-muted)]" />
            <span>Execution Logs</span>
            {project.pipelineRuns.length > 0 && (
              <select
                value={activeRun?.id ?? ''}
                onChange={(e) => setSelectedRunId(e.target.value)}
                className="ml-2 px-2 py-0.5 text-[12px] font-mono font-normal bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-[2px] text-[var(--ink-primary)]"
              >
                {project.pipelineRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.status}
                  </option>
                ))}
              </select>
            )}
          </div>
          {activeRun && (
            <button
              type="button"
              onClick={() =>
                handleCopy(
                  activeRun.steps.flatMap((s) => [`[${s.name}]`, ...s.logs]).join('\n'),
                  'logs'
                )
              }
              className="inline-flex items-center gap-1 text-[12px] font-mono text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              {copiedKey === 'logs' ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--status-valid)' }} /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'logs' ? 'Copied' : 'Copy logs'}
            </button>
          )}
        </div>

        {!activeRun ? (
          <div className="p-6 border border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
            Run the pipeline to inspect execution stdout logs.
          </div>
        ) : (
          <pre
            style={{ backgroundColor: 'var(--code-bg)', color: 'var(--code-fg)' }}
            className="dark-scrollbar p-4 rounded-[2px] font-mono text-[12px] leading-relaxed overflow-x-auto max-h-[260px]"
          >
            {activeRun.steps.map((s) => `— ${s.name} (${s.tool} v${s.version}) · ${s.durationMs ?? 0}ms —\n${s.logs.join('\n')}`).join('\n\n')}
          </pre>
        )}
      </section>
    </div>
  );
}
