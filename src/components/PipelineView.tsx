import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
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

  // Local Biowasm WebAssembly execution state (zero cloud upload)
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
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <p className="text-sm text-slate-600">No pipeline configured for this project.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="font-mono">{pipe.id}</span>
            <span aria-hidden="true">·</span>
            <span>{pipe.steps.length} stages</span>
            <span aria-hidden="true">·</span>
            <span>Updated by {pipe.updatedBy}</span>
          </div>
          <h1 className="text-xl font-semibold text-slate-900 mt-1">{pipe.name}</h1>
          <p className="text-sm text-slate-600 mt-0.5">{pipe.description}</p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setEditorMode('dag')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'dag' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Visual Workflow
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('yaml')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'yaml' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              YAML Spec
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('nextflow')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editorMode === 'nextflow' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              nf-core Config
            </button>
          </div>

          <button
            type="button"
            onClick={handleRun}
            disabled={busy || project.datasets.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            {busy ? 'Executing…' : 'Run Pipeline'}
          </button>
        </div>
      </div>

      {/* Parameter Strip */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-end gap-5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 pb-2">
          <SlidersHorizontal className="w-4 h-4 text-slate-500" />
          Run Parameters
        </div>
        <label className="flex flex-col gap-1 text-xs text-slate-600">
          <span>Input FASTQ Dataset</span>
          <select
            value={selectedFastq}
            onChange={(e) => setSelectedFastq(e.target.value)}
            className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 min-w-[210px]"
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

        <label className="flex flex-col gap-1 text-xs text-slate-600">
          <span>|log2FC| Threshold</span>
          <input
            type="number"
            step="0.1"
            min="0.2"
            max="5"
            value={lfcThreshold}
            onChange={(e) => setLfcThreshold(Math.max(0.2, Number(e.target.value) || 1.0))}
            className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900 w-28"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs text-slate-600">
          <span>Adjusted p-value (FDR)</span>
          <input
            type="number"
            step="0.01"
            min="0.001"
            max="0.5"
            value={padjThreshold}
            onChange={(e) => setPadjThreshold(Math.max(0.001, Number(e.target.value) || 0.05))}
            className="px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md text-slate-900 w-28"
          />
        </label>
      </div>

      {/* Local Browser-Native Biowasm WebAssembly Runner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-[#0F766E]">
              <Cpu className="w-3.5 h-3.5" />
              <span>Local WebAssembly Compute · Zero Cloud Upload</span>
            </div>
            <h2 className="text-sm font-semibold text-slate-900 mt-1">
              Biowasm Runner (<code className="font-mono text-xs">seqtk fqchk</code> / <code className="font-mono text-xs">samtools flagstat</code>)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Executes genuine compiled C bioinformatics binaries inside an isolated WebWorker via <code className="font-mono">@biowasm/aioli</code> and records tool version, command, exit code, and input/stdout SHA-256 digests directly in the provenance graph.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap">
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {wasmBusy ? 'Running WASM…' : 'Run seqtk on Active FASTQ'}
            </button>
          </div>
        </div>

        {wasmProgress && (
          <div className="text-xs font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
            {wasmProgress}
          </div>
        )}

        {wasmResult && (
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <span className={wasmResult.status === 'completed' ? 'text-[#0F766E] font-semibold' : 'text-rose-700 font-semibold'}>
                {wasmResult.toolName} v{wasmResult.toolVersion} · exit {wasmResult.exitCode} · {wasmResult.durationMs}ms
              </span>
              <span className="text-slate-500">
                file: {wasmFileName} · in:{wasmResult.inputSha256.slice(0, 10)} · out:{wasmResult.stdoutSha256.slice(0, 10)}
              </span>
            </div>
            <pre className="p-3 bg-[#0F172A] text-slate-200 font-mono text-[11px] overflow-x-auto max-h-[200px] whitespace-pre-wrap">
              $ {wasmResult.command}
              {'\n'}
              {wasmResult.status === 'completed' ? wasmResult.stdout : wasmResult.stderr}
            </pre>
          </div>
        )}
      </div>

      {/* DAG / YAML / Nextflow View */}
      {editorMode === 'dag' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-slate-900">Pipeline Stage Architecture</h2>
            <span className="text-xs text-slate-500 font-mono">
              Note: Salmon outputs transcript abundance <code className="text-slate-700">quant.sf</code> (not BAM)
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch relative">
            {pipe.steps.map((step, idx) => {
              const stepRun = activeRun?.steps.find((s) => s.stepId === step.id);
              return (
                <div key={step.id} className="relative flex flex-col">
                  <div className="flex-1 bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-4">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-mono">Stage 0{idx + 1}</span>
                        {stepRun ? (
                          <span className="inline-flex items-center gap-1 font-medium text-[#0F766E]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {stepRun.status}
                          </span>
                        ) : (
                          <span>ready</span>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 mt-1.5">{step.name}</h3>
                      <p className="text-xs text-slate-600 font-mono mt-1">
                        {step.tool} · v{step.version}
                      </p>
                      <p className="text-xs text-slate-500 font-mono truncate mt-0.5" title={step.dockerImage}>
                        {step.dockerImage}
                      </p>
                    </div>

                    <div className="space-y-2 pt-3 border-t border-slate-200">
                      <div className="text-xs text-slate-600 font-mono">out → {step.outputName}</div>
                      {stepRun && (
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          {Object.entries(stepRun.metricsSummary).map(([k, v]) => (
                            <div key={k} className="bg-white border border-slate-200 rounded px-2 py-1">
                              <div className="text-[11px] text-slate-500">{k}</div>
                              <div className="font-mono font-medium tabular-nums text-slate-900 truncate">
                                {String(v)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {stepRun?.outputNodeId && (
                        <button
                          type="button"
                          onClick={() => onInspectNode(stepRun.outputNodeId!)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                        >
                          Trace {stepRun.outputNodeId}
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : editorMode === 'yaml' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Editable Workflow YAML</h2>
              <p className="text-xs text-slate-500">
                Modify parameters (
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-700">min_phred</code>,{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-700">kmer_size</code>,{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-700">lfc_threshold</code>,{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded text-slate-700">padj_threshold</code>
                ). Saving automatically re-evaluates downstream claims in the Living Graph.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveYaml}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
            className="w-full p-4 font-mono text-xs leading-relaxed bg-[#0F172A] text-slate-100 rounded-md border border-slate-700 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
          {yamlError && <p className="text-xs text-rose-700 font-medium">{yamlError}</p>}
          {saveMessage && <p className="text-xs text-[#0F766E] font-medium">{saveMessage}</p>}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Generated <code className="font-mono text-xs">nf-core/rnaseq</code> Configuration
              </h2>
              <p className="text-xs text-slate-500">
                Parameterized Nextflow config ready for HPC / Docker / Singularity execution alongside <code className="font-mono">services/bio-engine/</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyNextflow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              {copiedNf ? <Check className="w-3.5 h-3.5 text-[#0F766E]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedNf ? 'Copied Config' : 'Copy Config'}
            </button>
          </div>
          <pre className="w-full p-4 font-mono text-xs leading-relaxed bg-[#0F172A] text-slate-100 rounded-md overflow-x-auto">
            {nextflowText}
          </pre>
        </div>
      )}

      {/* Execution History & Live Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
            <h2 className="text-sm font-semibold text-slate-900">
              Execution History ({project.pipelineRuns.length})
            </h2>
          </div>
          {project.pipelineRuns.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No pipeline runs yet. Click Run Pipeline above to execute all 3 stages.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {project.pipelineRuns.map((run) => (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => setSelectedRunId(run.id)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    activeRun?.id === run.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-900">{run.id}</span>
                    <span className="font-medium text-[#0F766E]">{run.status}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {run.triggeredBy} · {run.steps.length} steps
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
                    {new Date(run.startedAt).toLocaleString()}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Terminal className="w-4 h-4 text-slate-500" />
              Stage Execution Logs {activeRun ? `· ${activeRun.id}` : ''}
            </div>
            {activeRun && (
              <span className="text-xs font-mono text-slate-500">
                Generated: {activeRun.generatedNodeIds.join(', ')}
              </span>
            )}
          </div>
          {!activeRun ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Run the pipeline to inspect stdout logs from FastQC, Salmon-KmerAlign (quant.sf), and Exact-WelchT-BH.
            </div>
          ) : (
            <div className="p-4 bg-[#0F172A] text-slate-200 font-mono text-xs space-y-4 overflow-x-auto max-h-[340px] overflow-y-auto">
              {activeRun.steps.map((step) => (
                <div key={step.stepId} className="space-y-1">
                  <div className="text-sky-300 font-semibold">
                    --- {step.name} ({step.tool} {step.version}) · {step.durationMs ?? 0}ms ---
                  </div>
                  {step.logs.map((line, i) => (
                    <div key={i} className="text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {line}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
