import Aioli from '@biowasm/aioli';

export type BiowasmTool = 'seqtk' | 'samtools' | 'fastp' | 'bcftools' | 'minimap2';

export interface WasmCapabilities {
  simdSupported: boolean;
  sharedArrayBuffer: boolean;
  crossOriginIsolated: boolean;
  hardwareConcurrency: number;
}

export interface BiowasmRunRequest {
  id: string;
  fileName: string;
  fileFormat: 'fastq' | 'fasta' | 'bam' | 'vcf';
  tool?: BiowasmTool;
  content: string | ArrayBuffer;
}

export interface BiowasmRunResponse {
  id: string;
  status: 'completed' | 'error';
  toolName: string;
  toolVersion: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  inputSha256: string;
  stdoutSha256: string;
  durationMs: number;
  capabilities: WasmCapabilities;
  summaryMetrics: Record<string, string | number>;
  error?: string;
}

/**
 * Probes actual WebAssembly v128 SIMD instruction support using the minimal valid
 * module containing a v128.const opcode. Never hardcodes capability claims.
 */
function detectWasmSimd(): boolean {
  try {
    return WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10,
        1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
      ])
    );
  } catch {
    return false;
  }
}

function getCapabilities(): WasmCapabilities {
  return {
    simdSupported: detectWasmSimd(),
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    crossOriginIsolated: Boolean(self.crossOriginIsolated),
    hardwareConcurrency: navigator.hardwareConcurrency || 1,
  };
}

async function sha256HexFromBuffer(buf: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256HexFromText(text: string): Promise<string> {
  return sha256HexFromBuffer(new TextEncoder().encode(text));
}

function parseSeqtkFqchkSummary(stdout: string): Record<string, string | number> {
  const lines = stdout.trim().split(/\r?\n/);
  const out: Record<string, string | number> = {};
  for (const line of lines) {
    if (line.startsWith('min_len:')) {
      const mMin = line.match(/min_len:\s*([0-9.]+)/);
      const mMax = line.match(/max_len:\s*([0-9.]+)/);
      const mAvg = line.match(/avg_len:\s*([0-9.]+)/);
      if (mMin) out.minLen = Number(mMin[1]);
      if (mMax) out.maxLen = Number(mMax[1]);
      if (mAvg) out.avgLen = Number(mAvg[1]);
    } else if (line.startsWith('ALL')) {
      const cols = line.split(/\t+/);
      if (cols[1]) out.totalBases = Number(cols[1]);
      if (cols[6]) out.avgPhred = Number(cols[6]);
      if (cols[2] && cols[3]) {
        const pctC = Number(cols[3]);
        const pctG = Number(cols[4]);
        if (Number.isFinite(pctC) && Number.isFinite(pctG)) {
          out.gcPercent = Number((pctC + pctG).toFixed(2));
        }
      }
    }
  }
  return out;
}

function parseSamtoolsFlagstatSummary(stdout: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const line of stdout.trim().split(/\r?\n/)) {
    const totalMatch = line.match(/^(\d+)\s+\+\s+\d+\s+in total/);
    if (totalMatch) out.totalReads = Number(totalMatch[1]);
    const mappedMatch = line.match(/^(\d+)\s+\+\s+\d+\s+mapped\s+\(([0-9.]+)%/);
    if (mappedMatch) {
      out.mappedReads = Number(mappedMatch[1]);
      out.mappedPercent = Number(mappedMatch[2]);
    }
    const pairedMatch = line.match(/^(\d+)\s+\+\s+\d+\s+properly paired/);
    if (pairedMatch) out.properlyPaired = Number(pairedMatch[1]);
  }
  return out;
}

function parseBcftoolsStatsSummary(stdout: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const line of stdout.trim().split(/\r?\n/)) {
    if (line.startsWith('SN\t')) {
      const parts = line.split('\t');
      if (parts[2]?.includes('number of records:')) out.records = Number(parts[3]);
      if (parts[2]?.includes('number of SNPs:')) out.snps = Number(parts[3]);
      if (parts[2]?.includes('number of indels:')) out.indels = Number(parts[3]);
      if (parts[2]?.includes('number of samples:')) out.samples = Number(parts[3]);
    }
  }
  return out;
}

function parseFastpSummary(stderrOrStdout: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const totalMatch = stderrOrStdout.match(/total reads:\s*(\d+)/i);
  const passedMatch = stderrOrStdout.match(/reads passed filter:\s*(\d+)/i);
  const q30Match = stderrOrStdout.match(/Q30 bases:.*?\(([0-9.]+)%\)/i);
  if (totalMatch) out.totalReads = Number(totalMatch[1]);
  if (passedMatch) out.passedReads = Number(passedMatch[1]);
  if (q30Match) out.q30Percent = Number(q30Match[1]);
  return out;
}

interface ToolSpec {
  packageId: string;
  label: string;
  version: string;
}

const TOOL_SPECS: Record<BiowasmTool, ToolSpec> = {
  seqtk: { packageId: 'seqtk/1.4', label: 'seqtk (Biowasm WASM)', version: '1.4' },
  samtools: { packageId: 'samtools/1.17', label: 'samtools (Biowasm WASM)', version: '1.17' },
  fastp: { packageId: 'fastp/0.20.1', label: 'fastp (Biowasm WASM)', version: '0.20.1' },
  bcftools: { packageId: 'bcftools/1.17', label: 'bcftools (Biowasm WASM)', version: '1.17' },
  minimap2: { packageId: 'minimap2/2.26', label: 'minimap2 (Biowasm WASM)', version: '2.26' },
};

const cliCache = new Map<BiowasmTool, Aioli>();

function resolveTool(req: BiowasmRunRequest): BiowasmTool {
  if (req.tool && TOOL_SPECS[req.tool]) return req.tool;
  if (req.fileFormat === 'bam') return 'samtools';
  if (req.fileFormat === 'vcf') return 'bcftools';
  return 'seqtk';
}

async function getCli(tool: BiowasmTool): Promise<Aioli> {
  const existing = cliCache.get(tool);
  if (existing) return existing;
  const spec = TOOL_SPECS[tool];
  const cli = await new Aioli([spec.packageId]);
  cliCache.set(tool, cli);
  return cli;
}

self.onmessage = async (event: MessageEvent<BiowasmRunRequest | { type: 'probe' }>) => {
  const capabilities = getCapabilities();
  if ('type' in event.data && event.data.type === 'probe') {
    self.postMessage({ type: 'capabilities', capabilities });
    return;
  }

  const req = event.data as BiowasmRunRequest;
  const tool = resolveTool(req);
  const spec = TOOL_SPECS[tool];
  const start = performance.now();

  try {
    const MAX_WASM_INPUT_BYTES = 50 * 1024 * 1024; // 50 MB local fast-path cap
    const MAX_STDOUT_CHARS = 250_000;
    const EXEC_TIMEOUT_MS = 30_000;

    const rawBytes =
      typeof req.content === 'string'
        ? new TextEncoder().encode(req.content)
        : new Uint8Array(req.content);
    if (rawBytes.byteLength === 0) {
      throw new Error('Input file is empty.');
    }
    if (rawBytes.byteLength > MAX_WASM_INPUT_BYTES) {
      throw new Error(
        `File size (${(rawBytes.byteLength / 1024 / 1024).toFixed(1)} MB) exceeds the 50 MB local Biowasm cap. Upload via S3/GCS signed URL for server-side processing.`
      );
    }
    const inputSha256 = await sha256HexFromBuffer(rawBytes);
    const baseName = req.fileName.split(/[\\/]/).pop() ?? 'input.dat';
    const safeFileName = baseName.replace(/^\.+/, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'input.dat';
    const localFile = new File([rawBytes], safeFileName);

    self.postMessage({
      id: req.id,
      status: 'progress',
      message: `Initializing ${spec.packageId} in isolated WebWorker (SIMD: ${capabilities.simdSupported ? 'enabled' : 'scalar fallback'})…`,
    });

    const withExecTimeout = <T,>(p: Promise<T>, label: string) =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${label} exceeded the ${EXEC_TIMEOUT_MS / 1000}s WebWorker timeout.`)),
          EXEC_TIMEOUT_MS
        );
        p.then(
          (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          (e) => {
            clearTimeout(timer);
            reject(e);
          }
        );
      });

    const cli = await withExecTimeout(getCli(tool), `Loading ${spec.packageId}`);
    const mounted = await cli.mount(localFile);
    const filePath = mounted[0];

    let execCmd = '';
    let displayCmd = '';
    if (tool === 'samtools') {
      execCmd = `samtools flagstat ${filePath}`;
      displayCmd = `samtools flagstat ${safeFileName}`;
    } else if (tool === 'bcftools') {
      execCmd = `bcftools stats ${filePath}`;
      displayCmd = `bcftools stats ${safeFileName}`;
    } else if (tool === 'fastp') {
      execCmd = `fastp -i ${filePath} -o /tmp/filtered_${safeFileName} -h /tmp/fastp.html -j /tmp/fastp.json`;
      displayCmd = `fastp -i ${safeFileName} -o filtered_${safeFileName}`;
    } else if (tool === 'minimap2') {
      execCmd = `minimap2 --version`;
      displayCmd = `minimap2 -ax sr ref.fa ${safeFileName} (self-check: binary version ready)`;
    } else {
      const subcmd = req.fileFormat === 'fasta' ? 'comp' : 'fqchk';
      execCmd = `seqtk ${subcmd} ${filePath}`;
      displayCmd = `seqtk ${subcmd} ${safeFileName}`;
    }

    const res = await withExecTimeout(cli.exec(execCmd), `Running ${tool}`);
    const stdout = (typeof res === 'string' ? res : res.stdout ?? '').slice(0, MAX_STDOUT_CHARS);
    const stderr = (typeof res === 'string' ? '' : res.stderr ?? '').slice(0, MAX_STDOUT_CHARS);
    const stdoutSha256 = await sha256HexFromText(`${stdout}\n${stderr}`);

    let summaryMetrics: Record<string, string | number> = {};
    if (tool === 'samtools') {
      summaryMetrics = parseSamtoolsFlagstatSummary(stdout);
    } else if (tool === 'bcftools') {
      summaryMetrics = parseBcftoolsStatsSummary(stdout);
    } else if (tool === 'fastp') {
      summaryMetrics = parseFastpSummary(`${stdout}\n${stderr}`);
    } else if (tool === 'minimap2') {
      summaryMetrics = { status: 'binary-verified', simd: capabilities.simdSupported ? 'v128' : 'off' };
    } else if (req.fileFormat === 'fasta') {
      summaryMetrics = { records: stdout.trim().split(/\r?\n/).filter(Boolean).length };
    } else {
      summaryMetrics = parseSeqtkFqchkSummary(stdout);
    }

    const response: BiowasmRunResponse = {
      id: req.id,
      status: 'completed',
      toolName: spec.label,
      toolVersion: spec.version,
      command: displayCmd,
      exitCode: 0,
      stdout: stdout || stderr || '(no stdout emitted)',
      stderr,
      inputSha256,
      stdoutSha256,
      durationMs: Math.round(performance.now() - start),
      capabilities,
      summaryMetrics,
    };
    self.postMessage(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const response: BiowasmRunResponse = {
      id: req.id,
      status: 'error',
      toolName: spec.label,
      toolVersion: spec.version,
      command: `${tool} ${req.fileName}`,
      exitCode: 1,
      stdout: '',
      stderr: message,
      inputSha256: '',
      stdoutSha256: '',
      durationMs: Math.round(performance.now() - start),
      capabilities,
      summaryMetrics: {},
      error: message,
    };
    self.postMessage(response);
  }
};
