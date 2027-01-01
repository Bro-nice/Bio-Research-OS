import type {
  BioConnectorRateLimitInfo,
  BioConnectorRecord,
  BioConnectorResponse,
  BioConnectorSource,
} from './types';

export const NCBI_EUTILS_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
export const NCBI_ESEARCH_MAX_RECORDS = 10_000;
export const NCBI_EFETCH_BATCH_SIZE = 200;
export const NCBI_RATE_LIMIT_KEYLESS_RPS = 3;
export const NCBI_RATE_LIMIT_WITH_KEY_RPS = 10;

export const ENSEMBL_REST_BASE = 'https://rest.ensembl.org';
export const ENSEMBL_DEFAULT_MAX_RPS = 15;

export const UNIPROT_API_BASE = 'https://rest.uniprot.org/uniprotkb';
export const UNIPROT_PAGE_SIZE = 500;

export const STRING_API_BASE = 'https://version-12-5.string-db.org/api';
export const STRING_CALLER_IDENTITY = 'bio_research_os';

export const RCSB_SEARCH_URL = 'https://search.rcsb.org/rcsbsearch/v2/query';
export const RCSB_GRAPHQL_URL = 'https://data.rcsb.org/graphql';
export const RCSB_MAX_BATCH_SIZE = 1000;

export interface ConnectorDescriptor {
  id: BioConnectorSource;
  label: string;
  version: string;
  placeholder: string;
  description: string;
  baseUrl: string;
}

export const BIO_CONNECTORS: ConnectorDescriptor[] = [
  {
    id: 'pubmed',
    label: 'PubMed (NCBI)',
    version: 'E-utilities v2.0',
    placeholder: 'e.g. KRAS G12C DUSP6 resistance',
    description: 'Peer-reviewed biomedical literature records via NCBI E-utilities (3 req/s keyless, 10 req/s with NCBI_API_KEY).',
    baseUrl: NCBI_EUTILS_BASE,
  },
  {
    id: 'geo',
    label: 'GEO (NCBI)',
    version: 'E-utilities v2.0 (db=gds)',
    placeholder: 'e.g. KRAS RNA-seq GSE',
    description: 'Gene Expression Omnibus series & dataset metadata via NCBI E-utilities.',
    baseUrl: NCBI_EUTILS_BASE,
  },
  {
    id: 'uniprot',
    label: 'UniProtKB',
    version: 'REST API v2025',
    placeholder: 'e.g. EGFR or P00533',
    description: 'Curated protein sequences distinguishing Swiss-Prot (reviewed) vs. TrEMBL (unreviewed) with cursor pagination.',
    baseUrl: UNIPROT_API_BASE,
  },
  {
    id: 'ensembl',
    label: 'Ensembl',
    version: 'REST API v15',
    placeholder: 'e.g. DUSP6',
    description: 'GRCh38 locus coordinates, biotype, and stable ENSG identifiers (runtime X-RateLimit-* aware).',
    baseUrl: ENSEMBL_REST_BASE,
  },
  {
    id: 'string',
    label: 'STRING',
    version: 'API v12.5 (pinned)',
    placeholder: 'e.g. KRAS',
    description: 'Protein–protein functional interaction partners pinned to version-12-5.string-db.org (taxon 9606).',
    baseUrl: STRING_API_BASE,
  },
  {
    id: 'rcsb_pdb',
    label: 'RCSB PDB',
    version: 'Search/Data API v2',
    placeholder: 'e.g. 6OIM or KRAS G12C',
    description: 'Experimentally determined macromolecular 3D structures (batched <= 1,000 IDs/request).',
    baseUrl: RCSB_SEARCH_URL,
  },
  {
    id: 'quickgo',
    label: 'Gene Ontology',
    version: 'QuickGO REST',
    placeholder: 'e.g. MAPK cascade',
    description: 'Controlled ontology terms from EMBL-EBI QuickGO.',
    baseUrl: 'https://www.ebi.ac.uk/QuickGO/services',
  },
];

function getEnvVar(key: string): string {
  if (typeof process === 'undefined' || !process.env) return '';
  return (process.env[key] ?? '').trim();
}

export interface NcbiConfig {
  apiKey?: string;
  tool: string;
  email: string;
  maxRequestsPerSecond: number;
}

export function getNcbiConfig(envOverride?: Record<string, string | undefined>): NcbiConfig {
  const apiKey = (envOverride?.NCBI_API_KEY ?? getEnvVar('NCBI_API_KEY')).trim() || undefined;
  const tool = (envOverride?.NCBI_TOOL ?? getEnvVar('NCBI_TOOL')).trim() || 'bio-research-os';
  const email =
    (envOverride?.NCBI_EMAIL ?? getEnvVar('NCBI_EMAIL')).trim() || 'contact@bio-research-os.org';
  return {
    apiKey,
    tool,
    email,
    maxRequestsPerSecond: apiKey ? NCBI_RATE_LIMIT_WITH_KEY_RPS : NCBI_RATE_LIMIT_KEYLESS_RPS,
  };
}

export function maskSecretParams(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('api_key')) {
      parsed.searchParams.set('api_key', 'REDACTED');
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/api_key=[^&]+/gi, 'api_key=REDACTED');
  }
}

export function sanitizeConnectorQuery(raw: string): string {
  return raw.replace(/[^\w\s\-.:()/]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function getConnectorDescriptor(source: BioConnectorSource): ConnectorDescriptor {
  return BIO_CONNECTORS.find((c) => c.id === source) ?? BIO_CONNECTORS[0];
}

export function batchIds(ids: ReadonlyArray<string>, maxBatchSize: number): string[][] {
  const size = Math.max(1, Math.floor(maxBatchSize));
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(ids.slice(i, i + size));
  }
  return out;
}

export function clampNcbiPagination(retstart: number, retmax: number): { retstart: number; retmax: number } {
  const safeStart = Math.max(0, Math.min(NCBI_ESEARCH_MAX_RECORDS - 1, Math.floor(retstart || 0)));
  const remaining = Math.max(1, NCBI_ESEARCH_MAX_RECORDS - safeStart);
  const safeMax = Math.max(1, Math.min(remaining, Math.floor(retmax || 5)));
  return { retstart: safeStart, retmax: safeMax };
}

export function assertNoUnboundedUniProtStream(url: string): void {
  if (/\/uniprotkb\/stream\b/i.test(url)) {
    throw new Error(
      'Unbounded UniProtKB /stream endpoints are forbidden for UI lookups. Use cursor-paginated /search with size<=500.'
    );
  }
}

export function extractNextCursor(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<[^>]*[?&]cursor=([^&>]+)[^>]*>;\s*rel="next"/i);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function buildUniProtSearchUrl(
  query: string,
  options?: { reviewedOnly?: boolean; size?: number; cursor?: string }
): string {
  const safeSize = Math.max(1, Math.min(UNIPROT_PAGE_SIZE, Math.floor(options?.size ?? UNIPROT_PAGE_SIZE)));
  const clauses = [`(${query})`, 'organism_id:9606'];
  if (options?.reviewedOnly) clauses.push('reviewed:true');
  const params = new URLSearchParams({
    query: clauses.join(' AND '),
    size: String(safeSize),
    format: 'json',
  });
  if (options?.cursor) params.set('cursor', options.cursor);
  const url = `${UNIPROT_API_BASE}/search?${params.toString()}`;
  assertNoUnboundedUniProtStream(url);
  return url;
}

export function buildNcbiUrl(
  endpoint: 'esearch.fcgi' | 'esummary.fcgi' | 'efetch.fcgi',
  params: Record<string, string | number>,
  envOverride?: Record<string, string | undefined>
): string {
  const cfg = getNcbiConfig(envOverride);
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    search.set(k, String(v));
  }
  search.set('tool', cfg.tool);
  search.set('email', cfg.email);
  if (cfg.apiKey) search.set('api_key', cfg.apiKey);
  return `${NCBI_EUTILS_BASE}/${endpoint}?${search.toString()}`;
}

export function parseRetryAfterMs(headerValue: string | null, nowMs = Date.now()): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.round(secs * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return undefined;
}

export function parseRateLimitHeaders(headers: Headers): BioConnectorRateLimitInfo | undefined {
  const parseNum = (name: string): number | undefined => {
    const raw = headers.get(name);
    if (raw === null) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };
  const limit = parseNum('x-ratelimit-limit');
  const remaining = parseNum('x-ratelimit-remaining');
  const resetSeconds = parseNum('x-ratelimit-reset');
  const periodSeconds = parseNum('x-ratelimit-period');
  if (
    limit === undefined &&
    remaining === undefined &&
    resetSeconds === undefined &&
    periodSeconds === undefined
  ) {
    return undefined;
  }
  return { limit, remaining, resetSeconds, periodSeconds };
}

/**
 * Per-host interval throttle enforcing upstream biological API rate limits
 * (e.g. NCBI 3 req/s keyless / 10 req/s keyed; Ensembl <= 15 req/s + X-RateLimit-* awareness).
 */
export class ConnectorRateLimiter {
  private readonly lastRequestAt = new Map<string, number>();
  private readonly minIntervalMs = new Map<string, number>();
  private readonly blockedUntil = new Map<string, number>();
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options?: { nowFn?: () => number; sleepFn?: (ms: number) => Promise<void> }) {
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.sleepFn = options?.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  setMaxRps(host: string, rps: number): void {
    const safeRps = Math.max(0.5, rps);
    this.minIntervalMs.set(host, Math.ceil(1000 / safeRps));
  }

  updateFromRateLimit(host: string, info?: BioConnectorRateLimitInfo): void {
    if (!info) return;
    if (info.limit && info.periodSeconds && info.limit > 0 && info.periodSeconds > 0) {
      this.setMaxRps(host, info.limit / info.periodSeconds);
    }
    if (info.remaining !== undefined && info.remaining <= 0 && info.resetSeconds && info.resetSeconds > 0) {
      this.blockedUntil.set(host, this.nowFn() + Math.ceil(info.resetSeconds * 1000));
    }
  }

  blockFor(host: string, durationMs: number): void {
    if (durationMs > 0) {
      const next = this.nowFn() + durationMs;
      const prev = this.blockedUntil.get(host) ?? 0;
      this.blockedUntil.set(host, Math.max(prev, next));
    }
  }

  async waitForSlot(host: string, defaultMaxRps = 10): Promise<number> {
    const interval = this.minIntervalMs.get(host) ?? Math.ceil(1000 / Math.max(0.5, defaultMaxRps));
    const now = this.nowFn();
    const blocked = this.blockedUntil.get(host) ?? 0;
    const last = this.lastRequestAt.get(host) ?? 0;
    const nextAllowed = Math.max(blocked, last + interval);
    const delayMs = Math.max(0, nextAllowed - now);
    if (delayMs > 0) {
      await this.sleepFn(delayMs);
    }
    this.lastRequestAt.set(host, this.nowFn());
    return delayMs;
  }
}

const defaultRateLimiter = new ConnectorRateLimiter();

export interface FetchWithBackoffResult {
  response: Response;
  attempts: number;
  retryAfterMs?: number;
  rateLimitInfo?: BioConnectorRateLimitInfo;
  totalWaitedMs: number;
}

export async function fetchWithBackoff(
  url: string,
  init: RequestInit,
  options?: {
    fetchFn?: typeof fetch;
    sleepFn?: (ms: number) => Promise<void>;
    nowFn?: () => number;
    maxRetries?: number;
    defaultMaxRps?: number;
    maxRetryWaitMs?: number;
    rateLimiter?: ConnectorRateLimiter;
  }
): Promise<FetchWithBackoffResult> {
  assertNoUnboundedUniProtStream(url);
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const sleepFn = options?.sleepFn ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const limiter = options?.rateLimiter ?? defaultRateLimiter;
  const maxRetries = Math.max(0, options?.maxRetries ?? 2);
  const maxRetryWaitMs = Math.max(100, options?.maxRetryWaitMs ?? 5000);
  const defaultMaxRps = options?.defaultMaxRps ?? 10;

  let host = 'default';
  try {
    host = new URL(url).host;
  } catch {
    host = 'default';
  }

  let attempts = 0;
  let totalWaitedMs = 0;
  let lastRetryAfterMs: number | undefined;
  let lastRateLimit: BioConnectorRateLimitInfo | undefined;

  while (true) {
    attempts += 1;
    totalWaitedMs += await limiter.waitForSlot(host, defaultMaxRps);
    const response = await fetchFn(url, init);
    lastRateLimit = parseRateLimitHeaders(response.headers) ?? lastRateLimit;
    limiter.updateFromRateLimit(host, lastRateLimit);

    const isRetryableStatus =
      response.status === 429 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504;

    if (!isRetryableStatus || attempts > maxRetries) {
      if (response.status === 429) {
        lastRetryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), options?.nowFn?.());
        if (lastRetryAfterMs !== undefined) limiter.blockFor(host, lastRetryAfterMs);
      }
      return {
        response,
        attempts,
        retryAfterMs: lastRetryAfterMs,
        rateLimitInfo: lastRateLimit,
        totalWaitedMs,
      };
    }

    const headerWait = parseRetryAfterMs(response.headers.get('retry-after'), options?.nowFn?.());
    const backoffWait = Math.min(maxRetryWaitMs, 250 * Math.pow(2, attempts - 1));
    const waitMs = Math.min(maxRetryWaitMs, headerWait ?? backoffWait);
    lastRetryAfterMs = waitMs;
    limiter.blockFor(host, waitMs);
    await sleepFn(waitMs);
    totalWaitedMs += waitMs;
  }
}

export function buildConnectorLookupUrl(
  source: BioConnectorSource,
  query: string,
  envOverride?: Record<string, string | undefined>
): string {
  const q = encodeURIComponent(query);
  switch (source) {
    case 'pubmed': {
      const { retstart, retmax } = clampNcbiPagination(0, 5);
      return buildNcbiUrl(
        'esearch.fcgi',
        { db: 'pubmed', term: query, retstart, retmax, retmode: 'json' },
        envOverride
      );
    }
    case 'geo': {
      const { retstart, retmax } = clampNcbiPagination(0, 5);
      return buildNcbiUrl(
        'esearch.fcgi',
        { db: 'gds', term: query, retstart, retmax, retmode: 'json' },
        envOverride
      );
    }
    case 'uniprot':
      return buildUniProtSearchUrl(query, { size: 5 });
    case 'ensembl':
      return `${ENSEMBL_REST_BASE}/lookup/symbol/homo_sapiens/${q}?content-type=application/json`;
    case 'string':
      return `${STRING_API_BASE}/json/network?identifiers=${q}&species=9606&limit=6&caller_identity=${encodeURIComponent(STRING_CALLER_IDENTITY)}`;
    case 'rcsb_pdb':
      return RCSB_SEARCH_URL;
    case 'quickgo':
      return `https://www.ebi.ac.uk/QuickGO/services/ontology/go/search?query=${q}&limit=5`;
  }
}

/**
 * Preferred Ensembl batch POST lookup (`/lookup/symbol/homo_sapiens`) honoring runtime X-RateLimit-*.
 */
export async function performEnsemblBatchLookup(
  symbols: ReadonlyArray<string>,
  options?: { fetchFn?: typeof fetch; sleepFn?: (ms: number) => Promise<void>; maxRetries?: number }
): Promise<Record<string, Record<string, unknown>>> {
  const cleaned = Array.from(new Set(symbols.map((s) => sanitizeConnectorQuery(s)).filter(Boolean)));
  if (cleaned.length === 0) return {};
  const chunks = batchIds(cleaned, 1000);
  const merged: Record<string, Record<string, unknown>> = {};
  for (const chunk of chunks) {
    const { response } = await fetchWithBackoff(
      `${ENSEMBL_REST_BASE}/lookup/symbol/homo_sapiens`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Bio-Research-OS/1.3',
        },
        body: JSON.stringify({ symbols: chunk }),
      },
      {
        fetchFn: options?.fetchFn,
        sleepFn: options?.sleepFn,
        maxRetries: options?.maxRetries ?? 2,
        defaultMaxRps: ENSEMBL_DEFAULT_MAX_RPS,
      }
    );
    if (!response.ok) {
      throw new Error(`Ensembl batch POST returned HTTP ${response.status}.`);
    }
    const json = (await response.json()) as Record<string, Record<string, unknown>>;
    Object.assign(merged, json);
  }
  return merged;
}

/**
 * Batched RCSB PDB GraphQL metadata lookup enforcing <= 1,000 IDs per request.
 */
export async function performRcsbBatchFetch(
  pdbIds: ReadonlyArray<string>,
  options?: { fetchFn?: typeof fetch; sleepFn?: (ms: number) => Promise<void>; maxRetries?: number }
): Promise<Array<Record<string, unknown>>> {
  const cleaned = Array.from(
    new Set(pdbIds.map((id) => id.trim().toUpperCase()).filter((id) => /^[A-Z0-9]{4}$/.test(id)))
  );
  if (cleaned.length === 0) return [];
  const batches = batchIds(cleaned, RCSB_MAX_BATCH_SIZE);
  const entries: Array<Record<string, unknown>> = [];
  for (const batch of batches) {
    const query = `query ($ids: [String!]!) { entries(entry_ids: $ids) { rcsb_id struct { title } rcsb_entry_info { resolution_combined experimental_method } } }`;
    const { response } = await fetchWithBackoff(
      RCSB_GRAPHQL_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'Bio-Research-OS/1.3',
        },
        body: JSON.stringify({ query, variables: { ids: batch } }),
      },
      {
        fetchFn: options?.fetchFn,
        sleepFn: options?.sleepFn,
        maxRetries: options?.maxRetries ?? 2,
        defaultMaxRps: 10,
      }
    );
    if (!response.ok) {
      throw new Error(`RCSB PDB batch lookup returned HTTP ${response.status}.`);
    }
    const json = (await response.json()) as { data?: { entries?: Array<Record<string, unknown>> } };
    if (Array.isArray(json?.data?.entries)) {
      entries.push(...json.data.entries);
    }
  }
  return entries;
}

export async function performBioConnectorLookup(
  source: BioConnectorSource,
  rawQuery: string,
  timeoutMs = 5500,
  options?: {
    fetchFn?: typeof fetch;
    sleepFn?: (ms: number) => Promise<void>;
    rateLimiter?: ConnectorRateLimiter;
    maxRetries?: number;
    envOverride?: Record<string, string | undefined>;
  }
): Promise<BioConnectorResponse> {
  const desc = getConnectorDescriptor(source);
  const query = sanitizeConnectorQuery(rawQuery);
  const retrievedAt = new Date().toISOString();

  if (!query) {
    return {
      source,
      sourceLabel: desc.label,
      query: '',
      url: desc.baseUrl,
      retrievedAt,
      version: desc.version,
      status: 'error',
      retryable: false,
      notice: 'Enter a valid gene symbol, protein ID, PDB ID, or search phrase.',
      records: [],
    };
  }

  const ncbiCfg = getNcbiConfig(options?.envOverride);
  const rawUrl = buildConnectorLookupUrl(source, query, options?.envOverride);
  const publicUrl = maskSecretParams(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const defaultMaxRps =
    source === 'pubmed' || source === 'geo'
      ? ncbiCfg.maxRequestsPerSecond
      : source === 'ensembl'
        ? ENSEMBL_DEFAULT_MAX_RPS
        : 10;

  try {
    const fetchInit: RequestInit =
      source === 'rcsb_pdb'
        ? {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'User-Agent': 'Bio-Research-OS/1.3',
            },
            body: JSON.stringify({
              query: {
                type: 'terminal',
                service: 'full_text',
                parameters: { value: query },
              },
              return_type: 'entry',
              request_options: { paginate: { start: 0, rows: 5 } },
            }),
            signal: controller.signal,
          }
        : {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Bio-Research-OS/1.3',
            },
            signal: controller.signal,
          };

    const { response: res, retryAfterMs, rateLimitInfo } = await fetchWithBackoff(rawUrl, fetchInit, {
      fetchFn: options?.fetchFn,
      sleepFn: options?.sleepFn,
      rateLimiter: options?.rateLimiter,
      maxRetries: options?.maxRetries ?? 2,
      defaultMaxRps,
    });

    if (res.status === 404) {
      return {
        source,
        sourceLabel: desc.label,
        query,
        url: publicUrl,
        retrievedAt,
        version: desc.version,
        status: 'empty',
        httpStatus: 404,
        retryable: false,
        rateLimitInfo,
        notice: `No matching record found in ${desc.label} for "${query}".`,
        records: [],
      };
    }

    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      const waitHint =
        res.status === 429 && retryAfterMs !== undefined
          ? ` Retry after ~${Math.ceil(retryAfterMs / 1000)}s.`
          : retryable
            ? ' Transient upstream error — retry shortly.'
            : '';
      return {
        source,
        sourceLabel: desc.label,
        query,
        url: publicUrl,
        retrievedAt,
        version: desc.version,
        status: 'error',
        httpStatus: res.status,
        retryable,
        retryAfterMs,
        rateLimitInfo,
        notice: `${desc.label} returned HTTP ${res.status}.${waitHint} No mock or fallback records were fabricated.`,
        records: [],
      };
    }

    const data = await res.json();
    let records: BioConnectorRecord[] = [];

    if (source === 'pubmed' || source === 'geo') {
      const db = source === 'geo' ? 'gds' : 'pubmed';
      const idList: string[] = Array.isArray(data?.esearchresult?.idlist)
        ? data.esearchresult.idlist.slice(0, NCBI_EFETCH_BATCH_SIZE)
        : [];
      const batches = batchIds(idList, NCBI_EFETCH_BATCH_SIZE);
      for (const batch of batches) {
        if (batch.length === 0) continue;
        const sumUrl = buildNcbiUrl(
          'esummary.fcgi',
          { db, id: batch.join(','), retmode: 'json' },
          options?.envOverride
        );
        const { response: sumRes } = await fetchWithBackoff(
          sumUrl,
          {
            headers: { Accept: 'application/json', 'User-Agent': 'Bio-Research-OS/1.3' },
            signal: controller.signal,
          },
          {
            fetchFn: options?.fetchFn,
            sleepFn: options?.sleepFn,
            rateLimiter: options?.rateLimiter,
            maxRetries: options?.maxRetries ?? 2,
            defaultMaxRps: ncbiCfg.maxRequestsPerSecond,
          }
        );
        if (sumRes.ok) {
          const sumJson = await sumRes.json();
          for (const id of batch) {
            const item = sumJson?.result?.[id];
            if (source === 'geo') {
              const accession = typeof item?.accession === 'string' ? item.accession : `GDS:${id}`;
              records.push({
                id: accession,
                title: typeof item?.title === 'string' ? item.title : `GEO Record ${accession}`,
                subtitle: [item?.gdsType || item?.entrytype, item?.taxon].filter(Boolean).join(' · '),
                detail: item?.n_samples ? `Samples: ${item.n_samples}` : undefined,
                url: `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${encodeURIComponent(accession)}`,
              });
            } else {
              records.push({
                id: `PMID:${id}`,
                title: typeof item?.title === 'string' ? item.title : `PubMed Article ${id}`,
                subtitle: [item?.fulljournalname || item?.source, item?.pubdate].filter(Boolean).join(' · '),
                detail: Array.isArray(item?.authors)
                  ? item.authors
                      .slice(0, 3)
                      .map((a: { name?: string }) => a?.name)
                      .filter(Boolean)
                      .join(', ')
                  : undefined,
                url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
              });
            }
          }
        }
      }
    } else if (source === 'uniprot') {
      const results = Array.isArray(data?.results) ? data.results.slice(0, UNIPROT_PAGE_SIZE) : [];
      records = results.map((entry: Record<string, unknown>) => {
        const acc = String(entry.primaryAccession ?? '');
        const entryType = String(entry.entryType ?? '');
        const isReviewed = /swiss-?prot|reviewed/i.test(entryType) && !/unreviewed|trembl/i.test(entryType);
        const reviewBadge = isReviewed ? 'Swiss-Prot (reviewed)' : 'TrEMBL (unreviewed)';
        const pDesc = entry.proteinDescription as
          | { recommendedName?: { fullName?: { value?: string } } }
          | undefined;
        const genes = entry.genes as Array<{ geneName?: { value?: string } }> | undefined;
        const geneSym = genes?.[0]?.geneName?.value;
        const recName = pDesc?.recommendedName?.fullName?.value ?? String(entry.uniProtkbId ?? acc);
        const seq = entry.sequence as { length?: number } | undefined;
        return {
          id: acc || 'UniProt',
          title: recName,
          subtitle: [geneSym ? `Gene: ${geneSym}` : null, reviewBadge, 'Homo sapiens']
            .filter(Boolean)
            .join(' · '),
          detail: seq?.length ? `Length: ${seq.length} aa` : undefined,
          url: `https://www.uniprot.org/uniprotkb/${acc}`,
        };
      });
    } else if (source === 'ensembl') {
      if (data?.id) {
        records = [
          {
            id: String(data.id),
            title: String(data.display_name ?? query),
            subtitle: `${String(data.biotype ?? 'feature')} · ${String(data.assembly_name ?? 'GRCh38')}`,
            detail: `chr${data.seq_region_name}:${data.start}-${data.end} (${data.strand === -1 ? '-' : '+'} strand)`,
            url: `https://www.ensembl.org/Homo_sapiens/Gene/Summary?g=${data.id}`,
          },
        ];
      }
    } else if (source === 'string') {
      const edges = Array.isArray(data) ? data.slice(0, 6) : [];
      records = edges.map((e: Record<string, unknown>, i: number) => {
        const a = String(e.preferredName_A ?? e.stringId_A ?? query);
        const b = String(e.preferredName_B ?? e.stringId_B ?? `Partner-${i + 1}`);
        const score = typeof e.score === 'number' ? e.score.toFixed(3) : 'n/a';
        return {
          id: `${a}–${b}`,
          title: `${a} interacts with ${b}`,
          subtitle: `Combined score: ${score} · STRING v12.5`,
          detail: 'Homo sapiens (taxon 9606)',
          url: `https://version-12-5.string-db.org/network/9606.${encodeURIComponent(a)}`,
        };
      });
    } else if (source === 'rcsb_pdb') {
      const hits: string[] = Array.isArray(data?.result_set)
        ? data.result_set
            .map((r: { identifier?: string }) => String(r?.identifier ?? '').trim().toUpperCase())
            .filter(Boolean)
            .slice(0, RCSB_MAX_BATCH_SIZE)
        : [];
      if (hits.length > 0) {
        const entries = await performRcsbBatchFetch(hits, {
          fetchFn: options?.fetchFn,
          sleepFn: options?.sleepFn,
          maxRetries: options?.maxRetries ?? 2,
        });
        records = entries.map((entry) => {
          const pdbId = String(entry.rcsb_id ?? '');
          const structObj = entry.struct as { title?: string } | undefined;
          const info = entry.rcsb_entry_info as
            | { resolution_combined?: number[]; experimental_method?: string }
            | undefined;
          const resVal = info?.resolution_combined?.[0];
          return {
            id: pdbId,
            title: structObj?.title ?? `PDB Structure ${pdbId}`,
            subtitle: [info?.experimental_method, typeof resVal === 'number' ? `${resVal.toFixed(2)} Å` : null]
              .filter(Boolean)
              .join(' · '),
            url: `https://www.rcsb.org/structure/${encodeURIComponent(pdbId)}`,
          };
        });
      }
    } else if (source === 'quickgo') {
      const results = Array.isArray(data?.results) ? data.results.slice(0, 5) : [];
      records = results.map((item: Record<string, unknown>) => {
        const goId = String(item.id ?? '');
        return {
          id: goId,
          title: String(item.name ?? goId),
          subtitle: String(item.aspect ?? 'gene_ontology').replace(/_/g, ' '),
          detail:
            typeof item.definition === 'object' && item.definition
              ? String((item.definition as { text?: string }).text ?? '').slice(0, 140)
              : undefined,
          url: `https://www.ebi.ac.uk/QuickGO/term/${goId}`,
        };
      });
    }

    return {
      source,
      sourceLabel: desc.label,
      query,
      url: publicUrl,
      retrievedAt,
      version: desc.version,
      status: records.length > 0 ? 'live' : 'empty',
      httpStatus: res.status,
      retryable: false,
      rateLimitInfo,
      notice:
        records.length > 0
          ? `Live response from ${desc.label} (${desc.version}).`
          : `No matching records returned by ${desc.label}.`,
      records,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.name === 'AbortError'
        ? `Timed out contacting ${desc.label} after ${timeoutMs}ms.`
        : `${desc.label} is unreachable in this environment (offline/network blocked).`;
    return {
      source,
      sourceLabel: desc.label,
      query,
      url: publicUrl,
      retrievedAt,
      version: desc.version,
      status: 'offline',
      retryable: true,
      notice: `${reason} No fallback or fabricated records were inserted.`,
      records: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
