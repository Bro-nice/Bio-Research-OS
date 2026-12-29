import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Code2,
  Copy,
  Cpu,
  Play,
  Save,
  SlidersHorizontal,
  Terminal,
  Upload,
} from 'lucide-react';
import { generateNextflowConfig } from '../lib/bioinformatics';
import type { PipelineRun, ResearchProject } from '../lib/types';
import type { BiowasmRunResponse } from '../workers/biowasmWorker';

interface PipelineViewProps {
  project: ResearchProject;
  onRunPipeline: (params: {
    inputDatasetId?: string;
    lfcThreshold: number;
    padjThreshold: number;
  }) => Promise<void>;
  onSaveYaml: (pipeId: string, yaml: string) => Promise<void>;
  onIngestClientRun: (payload: Record<string, unknown>) => Promise<void>;
  onInspectNode: (nodeId: string) => void;
  busy: boolean;
}

export function PipelineView({
  project,
  onRunPipeline,
  onSaveYaml,
  onIngestClientRun,
  onInspectNode,
  busy,
}: PipelineViewProps) {
  const pipe = project.pipelines[0];
  const [editorMode, setEditorMode] = useState<'dag' | 'yaml' | 'nextflow'>('dag');
  const [yamlDraft, setYamlDraft] = useState(pipe?.yaml ?? '');
  const [selectedRunId, setSelectedRunId] = useState<string>(project.pipelineRuns[0]?.id ?? '');
  const [lfcThreshold, setLfcThreshold] = useState<number>(1.0);
  const [padjThreshold, setPadjThreshold] = useState<number>(0.05);
  const [selectedFastq, setSelectedFastq] = useState<string>(
    project.datasets.find((d) => d.format === 'fastq')?.id ?? ''
  );
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [yamlError, setYamlError] = useState<string>('');
  const [copiedNf, setCopiedNf] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const [wasmBusy, setWasmBusy] = useState(false);
  const [wasmProgress, setWasmProgress] = useState('');
  const [wasmResult, setWasmResult] = useState<BiowasmRunResponse | null>(null);
  const [wasmFileName, setWasmFileName] = useState('');

  useEffect(() => {
    setYamlDraft(pipe?.yaml ?? '');
  }, [pipe?.yaml, project.id]);

  useEffect(() => {
    if (project.pipelineRuns.length > 0 && !project.pipelineRuns.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(project.pipelineRuns[0].id);
    }
  }, [project.pipelineRuns, selectedRunId]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  const activeRun: PipelineRun | undefined =
    project.pipelineRuns.find((r) => r.id === selectedRunId) ?? project.pipelineRuns[0];
  const fastqFiles = project.datasets.filter((d) => d.format === 'fastq');
  const nextflowText = generateNextflowConfig(project);

  const handleSaveYaml = async () => {
    if (!pipe) return;
    setYamlError('');
    setSaveMessage('');
    try {
      await onSaveYaml(pipe.id, yamlDraft);
      setSaveMessage('Pipeline YAML saved, synced to DAG, and propagated across downstream claims.');
    } catch (err) {
      setYamlError(err instanceof Error ? err.message : 'Failed to parse pipeline YAML.');
    }
  };

  const handleRun = async () => {
    await onRunPipeline({
      inputDatasetId: selectedFastq || undefined,
      lfcThreshold,
      padjThreshold,
    });
  };

  const runBiowasmOnPayload = (fileName: string, fileFormat: 'fastq' | 'fasta' | 'bam', content: string | ArrayBuffer) => {
    setWasmBusy(true);
    setWasmProgress('Starting isolated Biowasm WebWorker…');
    setWasmFileName(fileName);
    setWasmResult(null);

    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('../workers/biowasmWorker.ts', import.meta.url), {
        type: 'module',
      });
    }

    const worker = workerRef.current;
    const reqId = `wasm-${Date.now()}`;

    const handleMsg = async (event: MessageEvent<BiowasmRunResponse | { id: string; status: 'progress'; message: string }>) => {
      if (event.data.id !== reqId) return;
      if (event.data.status === 'progress') {
        setWasmProgress((event.data as { message: string }).message);
        return;
      }
      worker.removeEventListener('message', handleMsg);
      const res = event.data as BiowasmRunResponse;
      setWasmResult(res);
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

    worker.addEventListener('message', handleMsg);
    worker.postMessage({ id: reqId, fileName, fileFormat, content });
  };

  const handleLocalWasmFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    const fmt: 'fastq' | 'fasta' | 'bam' = lower.endsWith('.bam')
      ? 'bam'
      : lower.endsWith('.fa') || lower.endsWith('.fasta')
        ? 'fasta'
        : 'fastq';

    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result) {
        runBiowasmOnPayload(file.name, fmt, reader.result);
      }
    };
    if (fmt === 'bam') reader.readAsArrayBuffer(file);
    else reader.readAsText(file);
  };

  const handleRunBiowasmOnFixture = () => {
    const ds = project.datasets.find((d) => d.id === selectedFastq) ?? fastqFiles[0];
    if (!ds) return;
    runBiowasmOnPayload(ds.name, 'fastq', ds.rawContent);
  };

  const handleCopyNextflow = async () => {
    try {
      await navigator.clipboard.writeText(nextflowText);
      setCopiedNf(true);
      window.setTimeout(() => setCopiedNf(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  if (!pipe) {
    return (
      <div className="border-t border-b border-[#DCD7CC] py-16 text-center">
        <p className="font-display text-lg text-[#43413D]">No pipeline configured for this folio.</p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {/* Editorial Section Masthead */}
      <header className="pb-6 border-b border-[#141413] flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-[#6E6A62]">
            <span className="font-mono text-[#141413]">{pipe.id}</span>
            <span aria-hidden="true">·</span>
            <span>{pipe.steps.length} sequential stages</span>
            <span aria-hidden="true">·</span>
            <span>Curated by {pipe.updatedBy}</span>
          </div>
          <h1 className="font-display text-[clamp(1.75rem,3vw,2.4rem)] font-medium tracking-[-0.02em] leading-[1.1] text-[#141413]">
            {pipe.name}
          </h1>
          <p className="text-sm text-[#43413D] leading-relaxed">{pipe.description}</p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-3 shrink-0">
          <div className="inline-flex items-center p-0.5 bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px]">
            <button
              type="button"
              onClick={() => setEditorMode('dag')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[1px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'dag' ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]' : 'text-[#6E6A62] hover:text-[#141413] border border-transparent'
              }`}
            >
              Visual Workflow
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('yaml')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[1px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'yaml' ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]' : 'text-[#6E6A62] hover:text-[#141413] border border-transparent'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              YAML Spec
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('nextflow')}
              className={`px-3 py-1.5 text-xs font-medium rounded-[1px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'nextflow' ? 'bg-[#FFFEFC] text-[#141413] border border-[#C8C1B2]' : 'text-[#6E6A62] hover:text-[#141413] border border-transparent'
              }`}
            >
              nf-core Config
            </button>
          </div>

          <button
            type="button"
            onClick={handleRun}
            disabled={busy || project.datasets.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium tracking-[0.01em] text-[#FFFEFC] bg-[#1B3F6E] hover:bg-[#132F54] disabled:bg-[#C8C1B2] rounded-[2px] transition-colors monograph-ease whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Executing…' : 'Run Pipeline'}
          </button>
        </div>
      </header>

      {/* Parameter Calibration Strip */}
      <section className="flex flex-wrap items-end gap-x-8 gap-y-4 pb-6 border-b border-[#DCD7CC]">
        <div className="flex items-center gap-2 text-xs font-medium text-[#141413] pb-2">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#6E6A62]" />
          Calibration Parameters
        </div>

        <label className="flex flex-col gap-1.5 text-xs text-[#6E6A62]">
          <span>Input FASTQ Dataset</span>
          <select
            value={selectedFastq}
            onChange={(e) => setSelectedFastq(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] text-[#141413] min-w-[230px]"
          >
            {fastqFiles.length === 0 ? (
              <option value="">No FASTQ uploaded</option>
            ) : (
              fastqFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.id} · {f.name}
                </option>
              ))
            )}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-[#6E6A62]">
          <span>|log2FC| Threshold</span>
          <input
            type="number"
            step="0.1"
            min="0.2"
            max="5"
            value={lfcThreshold}
            onChange={(e) => setLfcThreshold(Math.max(0.2, Number(e.target.value) || 1.0))}
            className="px-3 py-1.5 text-xs font-mono tabular-nums bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] text-[#141413] w-28"
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs text-[#6E6A62]">
          <span>Adjusted p-value (FDR)</span>
          <input
            type="number"
            step="0.01"
            min="0.001"
            max="0.5"
            value={padjThreshold}
            onChange={(e) => setPadjThreshold(Math.max(0.001, Number(e.target.value) || 0.05))}
            className="px-3 py-1.5 text-xs font-mono tabular-nums bg-[#FFFEFC] border border-[#C8C1B2] rounded-[2px] text-[#141413] w-28"
          />
        </label>
      </section>

      {/* Biowasm Browser-Native Runner Instrument Bar */}
      <section className="bg-[#F0EDE6] border border-[#DCD7CC] rounded-[2px] p-5 lg:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-mono text-[#115E49]">
              <Cpu className="w-3.5 h-3.5" />
              <span>Local WebAssembly Compute · Zero cloud upload</span>
            </div>
            <h2 className="font-display text-lg font-medium text-[#141413]">
              Biowasm Runner (<span className="font-mono text-sm">seqtk fqchk</span> / <span className="font-mono text-sm">samtools flagstat</span>)
            </h2>
            <p className="text-xs text-[#43413D] leading-relaxed">
              Executes compiled C bioinformatics binaries inside an isolated WebWorker via <code className="font-mono text-[#141413]">@biowasm/aioli</code>, committing tool version, command, exit code, and SHA-256 digests directly to the provenance graph.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] cursor-pointer whitespace-nowrap transition-colors">
              <Upload className="w-3.5 h-3.5" />
              Run Local FASTQ/FASTA/BAM
              <input
                type="file"
                accept=".fastq,.fq,.fasta,.fa,.bam"
                onChange={handleLocalWasmFile}
                disabled={wasmBusy}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={handleRunBiowasmOnFixture}
              disabled={wasmBusy || fastqFiles.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] disabled:bg-[#C8C1B2] rounded-[2px] cursor-pointer whitespace-nowrap transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              {wasmBusy ? 'Running WASM…' : 'Run seqtk on Active FASTQ'}
            </button>
          </div>
        </div>

        {wasmProgress && (
          <div className="text-xs font-mono text-[#43413D] bg-[#FFFEFC] border border-[#DCD7CC] rounded-[2px] px-3.5 py-2">
            {wasmProgress}
          </div>
        )}

        {wasmResult && (
          <div className="border border-[#141413] rounded-[2px] overflow-hidden">
            <div className="px-4 py-2 bg-[#FFFEFC] border-b border-[#DCD7CC] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <span className={wasmResult.status === 'completed' ? 'text-[#115E49] font-semibold' : 'text-[#9B2C2C] font-semibold'}>
                {wasmResult.toolName} v{wasmResult.toolVersion} · exit {wasmResult.exitCode} · {wasmResult.durationMs}ms
              </span>
              <span className="text-[#6E6A62]">
                file: {wasmFileName} · in:{wasmResult.inputSha256.slice(0, 10)} · out:{wasmResult.stdoutSha256.slice(0, 10)}
              </span>
            </div>
            <pre className="p-4 bg-[#141413] text-[#F0EDE6] font-mono text-[11.5px] leading-relaxed overflow-x-auto max-h-[220px] whitespace-pre-wrap">
              $ {wasmResult.command}
              {'\n'}
              {wasmResult.status === 'completed' ? wasmResult.stdout : wasmResult.stderr}
            </pre>
          </div>
        )}
      </section>

      {/* Primary Stage Sheet / YAML Spec / nf-core Config */}
      {editorMode === 'dag' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-[22px] font-medium text-[#141413]">
              Workflow Stage Architecture
            </h2>
            <span className="text-xs text-[#6E6A62] font-mono">
              Salmon emits transcript abundance <code className="text-[#141413]">quant.sf</code> (not BAM)
            </span>
          </div>

          <div className="bg-[#FFFEFC] border-t border-b border-[#DCD7CC] grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#DCD7CC]">
            {pipe.steps.map((step, idx) => {
              const stepRun = activeRun?.steps.find((s) => s.stepId === step.id);
              return (
                <article key={step.id} className="p-6 flex flex-col justify-between gap-6">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-display italic text-[#6E6A62]">Stage 0{idx + 1}</span>
                      {stepRun ? (
                        <span className="font-mono text-[11px] font-medium text-[#115E49]">
                          ✓ {stepRun.status}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-[#8F897D]">ready</span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-display text-lg font-medium text-[#141413] leading-snug">
                        {step.name}
                      </h3>
                      <p className="text-xs font-mono text-[#43413D] mt-1.5">
                        {step.tool} · v{step.version}
                      </p>
                      <p className="text-[11px] font-mono text-[#6E6A62] truncate mt-0.5" title={step.dockerImage}>
                        {step.dockerImage}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4 pt-4 border-t border-[#DCD7CC]">
                    <div className="text-xs font-mono text-[#6E6A62]">
                      output → <span className="text-[#141413]">{step.outputName}</span>
                    </div>

                    {stepRun && (
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                        {Object.entries(stepRun.metricsSummary).map(([k, v]) => (
                          <div key={k} className="border-t border-[#DCD7CC]/80 pt-1.5">
                            <dt className="text-[11px] text-[#6E6A62]">{k}</dt>
                            <dd className="font-mono text-[13px] font-medium tabular-nums text-[#141413] truncate mt-0.5">
                              {String(v)}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    {stepRun?.outputNodeId && (
                      <button
                        type="button"
                        onClick={() => onInspectNode(stepRun.outputNodeId!)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B3F6E] hover:underline cursor-pointer pt-1"
                      >
                        Trace {stepRun.outputNodeId}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : editorMode === 'yaml' ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="font-display text-[22px] font-medium text-[#141413]">Editable Workflow YAML</h2>
              <p className="text-xs text-[#6E6A62] leading-relaxed">
                Modify <code className="font-mono text-[#141413]">min_phred</code>,{' '}
                <code className="font-mono text-[#141413]">kmer_size</code>,{' '}
                <code className="font-mono text-[#141413]">lfc_threshold</code>, or{' '}
                <code className="font-mono text-[#141413]">padj_threshold</code>. Saving re-evaluates downstream claims in the Living Graph.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveYaml}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#FFFEFC] bg-[#141413] hover:bg-[#1B3F6E] rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
            className="w-full p-5 font-mono text-xs leading-[1.7] bg-[#141413] text-[#F7F5F0] rounded-[2px] border border-[#141413] focus:outline-none focus:ring-2 focus:ring-[#1B3F6E]"
          />
          {yamlError && <p className="text-xs text-[#9B2C2C] font-medium">{yamlError}</p>}
          {saveMessage && <p className="text-xs text-[#115E49] font-medium">{saveMessage}</p>}
        </section>
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <h2 className="font-display text-[22px] font-medium text-[#141413]">
                Generated <span className="font-mono text-base">nf-core/rnaseq</span> Configuration
              </h2>
              <p className="text-xs text-[#6E6A62]">
                Parameterized Nextflow config ready for HPC, Docker, or Singularity execution alongside <code className="font-mono text-[#141413]">services/bio-engine/</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyNextflow}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#141413] bg-[#FFFEFC] border border-[#C8C1B2] hover:border-[#141413] rounded-[2px] cursor-pointer whitespace-nowrap transition-colors"
            >
              {copiedNf ? <Check className="w-3.5 h-3.5 text-[#115E49]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedNf ? 'Copied Config' : 'Copy Config'}
            </button>
          </div>
          <pre className="w-full p-5 font-mono text-xs leading-[1.7] bg-[#141413] text-[#F7F5F0] rounded-[2px] overflow-x-auto">
            {nextflowText}
          </pre>
        </section>
      )}

      {/* Execution History & Stage Logs */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-4 border-t border-[#DCD7CC]">
        <div className="lg:col-span-4 space-y-3">
          <h2 className="font-display text-lg font-medium text-[#141413] pb-2 border-b border-[#141413]">
            Execution Runs ({project.pipelineRuns.length})
          </h2>
          {project.pipelineRuns.length === 0 ? (
            <p className="py-6 text-xs text-[#6E6A62]">
              No pipeline runs yet. Execute the workflow above to generate verifiable stage logs.
            </p>
          ) : (
            <div className="divide-y divide-[#DCD7CC]">
              {project.pipelineRuns.map((run) => {
                const selected = activeRun?.id === run.id;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className={`w-full text-left py-3.5 px-3 transition-colors cursor-pointer rounded-[2px] ${
                      selected ? 'bg-[#FFFEFC] border border-[#C8C1B2]' : 'hover:bg-[#F0EDE6]/70 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-[#141413]">{run.id}</span>
                      <span className="font-mono text-[11px] text-[#115E49]">✓ {run.status}</span>
                    </div>
                    <div className="text-xs text-[#6E6A62] mt-1">
                      {run.triggeredBy} · {run.steps.length} stages
                    </div>
                    <div className="text-[11px] font-mono text-[#8F897D] mt-0.5 tabular-nums">
                      {new Date(run.startedAt).toLocaleString()}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-[#141413]">
            <h2 className="font-display text-lg font-medium text-[#141413] inline-flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#6E6A62]" />
              Stage Execution Logs {activeRun ? `· ${activeRun.id}` : ''}
            </h2>
            {activeRun && (
              <span className="text-xs font-mono text-[#6E6A62]">
                Emitted: {activeRun.generatedNodeIds.join(', ')}
              </span>
            )}
          </div>
          {!activeRun ? (
            <div className="py-12 border border-[#DCD7CC] bg-[#FFFEFC] text-center text-xs text-[#6E6A62] rounded-[2px]">
              Run the pipeline to inspect stdout logs from FastQC, Salmon-KmerAlign (quant.sf), and Exact-WelchT-BH.
            </div>
          ) : (
            <div className="p-5 bg-[#141413] text-[#F0EDE6] font-mono text-xs space-y-5 overflow-x-auto max-h-[360px] overflow-y-auto rounded-[2px]">
              {activeRun.steps.map((step) => (
                <div key={step.stepId} className="space-y-1.5">
                  <div className="text-[#93C5FD] font-medium">
                    — {step.name} ({step.tool} {step.version}) · {step.durationMs ?? 0}ms —
                  </div>
                  {step.logs.map((line, i) => (
                    <div key={i} className="text-[#E6E2D8] leading-relaxed whitespace-pre-wrap">
                      {line}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
