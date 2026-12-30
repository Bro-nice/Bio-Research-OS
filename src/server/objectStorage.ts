import crypto from 'node:crypto';
import path from 'node:path';

export interface ObjectStorageConfig {
  provider: 's3' | 'gcs';
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicEndpoint?: string;
}

const ALLOWED_GENOMIC_EXTENSIONS = new Set([
  'fastq',
  'fq',
  'gz',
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

export function loadObjectStorageConfig(): ObjectStorageConfig | null {
  const endpoint = process.env.S3_ENDPOINT?.trim() || '';
  const bucket = process.env.S3_BUCKET?.trim() || '';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }
  const provider: 's3' | 'gcs' =
    (process.env.OBJECT_STORAGE_PROVIDER || 's3').toLowerCase() === 'gcs' ? 'gcs' : 's3';
  const region = process.env.S3_REGION?.trim() || 'us-east-1';
  const publicEndpoint = process.env.S3_PUBLIC_ENDPOINT?.trim() || undefined;
  return { provider, endpoint, bucket, region, accessKeyId, secretAccessKey, publicEndpoint };
}

export function sanitizeObjectFileName(rawName: string): { safeName: string; ext: string } {
  const base = path.basename(rawName.trim()).replace(/^\.+/, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base.length > 140) {
    throw new Error('Invalid object filename.');
  }
  const ext = base.split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_GENOMIC_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file extension ".${ext}". Allowed: FASTQ, BAM, H5AD, VCF, CSV, TSV, FASTA, GTF, BED, JSON.`);
  }
  return { safeName: base, ext };
}

export function validateProjectObjectKey(projectId: string, objectKey: string): string {
  const safeProject = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
  const expectedPrefix = `projects/${safeProject}/`;
  if (!safeProject || objectKey.includes('..') || objectKey.includes('\\') || !objectKey.startsWith(expectedPrefix)) {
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
 * Generates an AWS SigV4 / GCS XML S3-compatible presigned URL with zero SDK bloat.
 * Large FASTQ/BAM/H5AD uploads go directly from browser to S3/MinIO/GCS without buffering in Express.
 */
export function signPresignedS3Url(params: {
  config: ObjectStorageConfig;
  method: 'PUT' | 'GET';
  objectKey: string;
  expiresInSeconds?: number;
  contentType?: string;
  sha256Checksum?: string;
  now?: Date;
}): { url: string; method: 'PUT' | 'GET'; expiresAt: string; requiredHeaders: Record<string, string> } {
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
