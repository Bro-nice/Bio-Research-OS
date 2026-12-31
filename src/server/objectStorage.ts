import crypto from 'node:crypto';
import path from 'node:path';

export type ObjectStorageProvider = 'r2' | 's3' | 'gcs';

export interface ObjectStorageConfig {
  provider: ObjectStorageProvider;
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicEndpoint?: string;
  maxFileSizeBytes: number;
}

export const DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB per-tenant default cap

// Compound extensions checked first so disguised filenames like payload.exe.gz are rejected.
const ALLOWED_COMPOUND_EXTENSIONS = new Set([
  'fastq.gz',
  'fq.gz',
  'fasta.gz',
  'fa.gz',
  'vcf.gz',
  'bcf.gz',
  'gff.gz',
  'gff3.gz',
  'gtf.gz',
  'bed.gz',
  'csv.gz',
  'tsv.gz',
]);

const ALLOWED_GENOMIC_EXTENSIONS = new Set([
  'fastq',
  'fq',
  'bam',
  'bai',
  'sam',
  'cram',
  'vcf',
  'bcf',
  'tbi',
  'h5ad',
  'csv',
  'tsv',
  'fasta',
  'fa',
  'gff',
  'gff3',
  'gtf',
  'bed',
  'pdb',
  'json',
]);

const EXTENSION_MIME_ALLOWLIST: Record<string, ReadonlySet<string>> = {
  fastq: new Set(['text/plain', 'application/octet-stream', 'chemical/x-fastq']),
  fq: new Set(['text/plain', 'application/octet-stream', 'chemical/x-fastq']),
  'fastq.gz': new Set(['application/gzip', 'application/x-gzip', 'application/octet-stream']),
  'fq.gz': new Set(['application/gzip', 'application/x-gzip', 'application/octet-stream']),
  csv: new Set(['text/csv', 'text/plain', 'application/csv', 'application/octet-stream']),
  tsv: new Set(['text/tab-separated-values', 'text/plain', 'application/octet-stream']),
  h5ad: new Set(['application/octet-stream', 'application/x-hdf', 'application/x-hdf5']),
  json: new Set(['application/json', 'text/plain', 'application/octet-stream']),
};

const DEFAULT_BINARY_MIMES = new Set([
  'application/octet-stream',
  'application/gzip',
  'application/x-gzip',
  'text/plain',
  'text/csv',
  'text/tab-separated-values',
  'application/json',
]);

export function loadObjectStorageConfig(
  env: NodeJS.ProcessEnv = process.env
): ObjectStorageConfig | null {
  const r2AccountId = env.R2_ACCOUNT_ID?.trim() || '';
  const r2Endpoint =
    env.R2_ENDPOINT?.trim() ||
    (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '');
  const s3Endpoint = env.S3_ENDPOINT?.trim() || '';

  const endpoint = r2Endpoint || s3Endpoint;
  const bucket = env.R2_BUCKET?.trim() || env.S3_BUCKET?.trim() || '';
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() || env.S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey =
    env.R2_SECRET_ACCESS_KEY?.trim() || env.S3_SECRET_ACCESS_KEY?.trim() || '';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  const rawProvider = (env.OBJECT_STORAGE_PROVIDER || '').trim().toLowerCase();
  const provider: ObjectStorageProvider =
    rawProvider === 'gcs'
      ? 'gcs'
      : rawProvider === 's3'
        ? 's3'
        : rawProvider === 'r2' || Boolean(r2Endpoint) || endpoint.includes('.r2.cloudflarestorage.com')
          ? 'r2'
          : 's3';

  const region =
    env.S3_REGION?.trim() || (provider === 'r2' ? 'auto' : 'us-east-1');
  const publicEndpoint =
    env.R2_PUBLIC_ENDPOINT?.trim() || env.S3_PUBLIC_ENDPOINT?.trim() || undefined;

  const parsedCap = Number(env.OBJECT_STORAGE_MAX_FILE_BYTES);
  const maxFileSizeBytes =
    Number.isFinite(parsedCap) && parsedCap > 0
      ? Math.floor(parsedCap)
      : DEFAULT_MAX_UPLOAD_BYTES;

  return {
    provider,
    endpoint,
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    publicEndpoint,
    maxFileSizeBytes,
  };
}

export function extractAllowedExtension(fileName: string): string {
  const lower = fileName.toLowerCase();
  const parts = lower.split('.');
  if (parts.length >= 3) {
    const compound = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (ALLOWED_COMPOUND_EXTENSIONS.has(compound)) {
      return compound;
    }
    if (parts[parts.length - 1] === 'gz') {
      throw new Error(
        `Unsupported compressed file extension ".${compound}". Allowed: .fastq.gz, .fq.gz, .fasta.gz, .vcf.gz, .csv.gz, .tsv.gz.`
      );
    }
  }
  const single = parts.pop() || '';
  if (!ALLOWED_GENOMIC_EXTENSIONS.has(single)) {
    throw new Error(
      `Unsupported file extension ".${single}". Allowed: .fastq, .fastq.gz, .fq.gz, .csv, .tsv, .h5ad, .bam, .vcf, .fasta, .gtf, .bed, .json.`
    );
  }
  return single;
}

export function sanitizeObjectFileName(rawName: string): { safeName: string; ext: string } {
  const base = path.basename(rawName.trim()).replace(/^\.+/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base.length > 140) {
    throw new Error('Invalid object filename.');
  }
  const ext = extractAllowedExtension(base);
  return { safeName: base, ext };
}

export function validatePresignUploadPolicy(params: {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  maxFileSizeBytes?: number;
  sha256?: string;
}): { safeName: string; ext: string; normalizedContentType: string; normalizedSha256?: string } {
  const { safeName, ext } = sanitizeObjectFileName(params.fileName);

  const normalizedContentType = params.contentType.split(';')[0].trim().toLowerCase();
  const allowedMimes = EXTENSION_MIME_ALLOWLIST[ext] ?? DEFAULT_BINARY_MIMES;
  if (!normalizedContentType || !allowedMimes.has(normalizedContentType)) {
    throw new Error(
      `Unsupported MIME type "${normalizedContentType || 'empty'}" for .${ext} upload.`
    );
  }

  const cap = params.maxFileSizeBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    throw new Error('Upload sizeBytes must be a positive integer.');
  }
  if (params.sizeBytes > cap) {
    throw new Error(
      `Upload size (${params.sizeBytes} bytes) exceeds tenant limit (${cap} bytes).`
    );
  }

  let normalizedSha256: string | undefined;
  if (params.sha256 !== undefined && params.sha256 !== '') {
    const cleaned = params.sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(cleaned)) {
      throw new Error('SHA-256 checksum must be a 64-character hexadecimal string.');
    }
    normalizedSha256 = cleaned;
  }

  return { safeName, ext, normalizedContentType, normalizedSha256 };
}

export function verifyObjectUploadChecksum(params: {
  expectedSha256: string;
  actualSha256: string;
}): { ok: boolean; error?: string } {
  const expected = params.expectedSha256.trim().toLowerCase();
  const actual = params.actualSha256.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    return { ok: false, error: 'Expected SHA-256 checksum is invalid.' };
  }
  if (!/^[a-f0-9]{64}$/.test(actual)) {
    return { ok: false, error: 'Object storage did not return a valid SHA-256 checksum header.' };
  }
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(actual, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Uploaded object SHA-256 checksum mismatch.' };
  }
  return { ok: true };
}

export function validateProjectObjectKey(projectId: string, objectKey: string): string {
  const safeProject = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
  const expectedPrefix = `projects/${safeProject}/`;
  if (
    !safeProject ||
    objectKey.includes('..') ||
    objectKey.includes('\\') ||
    !objectKey.startsWith(expectedPrefix)
  ) {
    throw new Error('Object key is outside the authorized project namespace.');
  }
  return objectKey;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, msg: string): Buffer {
  return crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Generates an AWS SigV4 S3-compatible presigned URL targeting Cloudflare R2, S3, or GCS.
 * Large FASTQ/BAM/H5AD uploads go directly from browser to object storage without buffering in Express.
 */
export function signPresignedS3Url(params: {
  config: ObjectStorageConfig;
  method: 'PUT' | 'GET' | 'HEAD';
  objectKey: string;
  expiresInSeconds?: number;
  contentType?: string;
  sha256Checksum?: string;
  now?: Date;
}): { url: string; method: 'PUT' | 'GET' | 'HEAD'; expiresAt: string; requiredHeaders: Record<string, string> } {
  const {
    config,
    method,
    objectKey,
    expiresInSeconds = 900,
    contentType,
    sha256Checksum,
    now = new Date(),
  } = params;

  const clampedExpires = Math.max(60, Math.min(3600, Math.floor(expiresInSeconds)));
  const baseUrl = new URL(config.publicEndpoint || config.endpoint);
  const service = 's3';
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${config.region}/${service}/aws4_request`;

  const cleanKey = objectKey.replace(/^\/+/, '');
  const canonicalUri = `/${encodeRfc3986(config.bucket)}/${cleanKey.split('/').map(encodeRfc3986).join('/')}`;

  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(clampedExpires),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalHeaders = `host:${baseUrl.host}\n`;
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const signedUrl = `${baseUrl.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;

  const requiredHeaders: Record<string, string> = {};
  if (method === 'PUT' && contentType) {
    requiredHeaders['Content-Type'] = contentType;
  }
  if (method === 'PUT' && sha256Checksum) {
    requiredHeaders['x-amz-meta-sha256'] = sha256Checksum;
  }

  return {
    url: signedUrl,
    method,
    expiresAt: new Date(now.getTime() + clampedExpires * 1000).toISOString(),
    requiredHeaders,
  };
}
