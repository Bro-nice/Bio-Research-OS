import Aioli from '@biowasm/aioli';

export interface BiowasmRunRequest {
  id: string;
  fileName: string;
  fileFormat: 'fastq' | 'fasta' | 'bam';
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
  summaryMetrics: Record<string, string | number>;
  error?: string;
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
  const encoded = new TextEncoder().encode(text);
  return sha256HexFromBuffer(encoded);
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
  const lines = stdout.trim().split(/\r?\n/);
  for (const line of lines) {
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

let cachedSeqtkCli: Aioli | null = null;
let cachedSamtoolsCli: Aioli | null = null;

self.onmessage = async (event: MessageEvent<BiowasmRunRequest>) => {
  const req = event.data;
  const start = performance.now();

  try {
    const rawBytes =
      typeof req.content === 'string'
        ? new TextEncoder().encode(req.content)
        : new Uint8Array(req.content);
    const inputSha256 = await sha256HexFromBuffer(rawBytes);

    const safeFileName = req.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const localFile = new File([rawBytes], safeFileName);

    if (req.fileFormat === 'bam') {
      self.postMessage({ id: req.id, status: 'progress', message: 'Initializing samtools WebAssembly (Biowasm)...' });
      if (!cachedSamtoolsCli) {
        cachedSamtoolsCli = await new Aioli(['samtools/1.17']);
      }
      const mounted = await cachedSamtoolsCli.mount(localFile);
      const filePath = mounted[0];
      const command = `samtools flagstat ${filePath}`;
      const res = await cachedSamtoolsCli.exec(command);
      const stdout = typeof res === 'string' ? res : res.stdout ?? '';
      const stderr = typeof res === 'string' ? '' : res.stderr ?? '';
      const stdoutSha256 = await sha256HexFromText(`${stdout}\n${stderr}`);

      const response: BiowasmRunResponse = {
        id: req.id,
        status: 'completed',
        toolName: 'samtools (Biowasm WASM)',
        toolVersion: '1.17',
        command: `samtools flagstat ${safeFileName}`,
        exitCode: 0,
        stdout: stdout || '(no stdout emitted)',
        stderr,
        inputSha256,
        stdoutSha256,
        durationMs: Math.round(performance.now() - start),
        summaryMetrics: parseSamtoolsFlagstatSummary(stdout),
      };
      self.postMessage(response);
      return;
    }

    // FASTQ or FASTA via real seqtk WASM binary
    self.postMessage({ id: req.id, status: 'progress', message: 'Initializing seqtk WebAssembly (Biowasm)...' });
    if (!cachedSeqtkCli) {
      cachedSeqtkCli = await new Aioli(['seqtk/1.4']);
    }
    const mounted = await cachedSeqtkCli.mount(localFile);
    const filePath = mounted[0];
    const subcmd = req.fileFormat === 'fasta' ? 'comp' : 'fqchk';
    const command = `seqtk ${subcmd} ${filePath}`;
    const res = await cachedSeqtkCli.exec(command);
    const stdout = typeof res === 'string' ? res : res.stdout ?? '';
    const stderr = typeof res === 'string' ? '' : res.stderr ?? '';
    const stdoutSha256 = await sha256HexFromText(`${stdout}\n${stderr}`);

    const summaryMetrics =
      req.fileFormat === 'fasta'
        ? { records: stdout.trim().split(/\r?\n/).filter(Boolean).length }
        : parseSeqtkFqchkSummary(stdout);

    const response: BiowasmRunResponse = {
      id: req.id,
      status: 'completed',
      toolName: 'seqtk (Biowasm WASM)',
      toolVersion: '1.4',
      command: `seqtk ${subcmd} ${safeFileName}`,
      exitCode: 0,
      stdout: stdout || '(no stdout emitted)',
      stderr,
      inputSha256,
      stdoutSha256,
      durationMs: Math.round(performance.now() - start),
      summaryMetrics,
    };
    self.postMessage(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const response: BiowasmRunResponse = {
      id: req.id,
      status: 'error',
      toolName: req.fileFormat === 'bam' ? 'samtools (Biowasm WASM)' : 'seqtk (Biowasm WASM)',
      toolVersion: req.fileFormat === 'bam' ? '1.17' : '1.4',
      command: req.fileFormat === 'bam' ? `samtools flagstat ${req.fileName}` : `seqtk fqchk ${req.fileName}`,
      exitCode: 1,
      stdout: '',
      stderr: message,
      inputSha256: '',
      stdoutSha256: '',
      durationMs: Math.round(performance.now() - start),
      summaryMetrics: {},
      error: message,
    };
    self.postMessage(response);
  }
};
