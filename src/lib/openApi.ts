export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
    license: { name: string; url: string };
  };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
  };
  security: Array<Record<string, string[]>>;
  paths: Record<string, unknown>;
}

export function buildOpenApiSpec(serverUrl: string): OpenApiDocument {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Bio-Research OS Open API',
      version: '1.0.0',
      description:
        'Programmable REST & SSE API for computational biology studies, immutable SHA-256 dataset ingestion, reproducible pipeline execution, Living Causal Evidence Graph provenance, and biological database lookups.',
      license: {
        name: 'Apache-2.0',
        url: 'https://www.apache.org/licenses/LICENSE-2.0',
      },
    },
    servers: [
      {
        url: serverUrl.replace(/\/+$/, ''),
        description: 'Active Bio-Research OS instance',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Session JWT or scoped Bio-Research OS API key (bios_...).',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Scoped API key generated under API & Sharing (read, write, export).',
        },
      },
    },
    security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
    paths: {
      '/api/health': {
        get: {
          summary: 'Runtime health and configured backend capabilities',
          security: [],
          responses: {
            '200': { description: 'OK status, storage engine, and configured AI model' },
          },
        },
      },
      '/api/projects': {
        get: {
          summary: 'List all accessible research projects',
          responses: { '200': { description: 'Array of ResearchProject objects' } },
        },
        post: {
          summary: 'Create a new research project (requires write scope)',
          responses: { '201': { description: 'Created ResearchProject' } },
        },
      },
      '/api/projects/{id}/files': {
        post: {
          summary: 'Ingest dataset file (FASTQ/FASTA/CSV/TSV/VCF/BED/GFF/GTF/SAM/BAM/H5AD/PDB) with SHA-256 digest and automatic DEG re-analysis for count matrices',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '201': { description: 'Dataset record, reanalyzedGenes, and invalidationSummary' },
          },
        },
      },
      '/api/projects/{id}/pipelines/run': {
        post: {
          summary: 'Execute reproducible 3-stage pipeline and propagate downstream claim invalidation',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'PipelineRun record and updated project graph' } },
        },
      },
      '/api/projects/{id}/multiverse': {
        post: {
          summary: 'Switch statistical lens (welch_log2cpm vs wilcoxon_ranksum) or exclude outlier replicates',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated differential expression results and claim statuses' } },
        },
      },
      '/api/projects/{id}/events': {
        get: {
          summary: 'Real-time Server-Sent Events (SSE) stream for live collaborative co-authoring updates',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'text/event-stream emitting project_updated events' } },
        },
      },
      '/api/connectors/lookup': {
        get: {
          summary: 'Read-only biological database lookup (PubMed, UniProt, Ensembl, STRING, QuickGO)',
          parameters: [
            {
              name: 'source',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['pubmed', 'uniprot', 'ensembl', 'string', 'quickgo'] },
            },
            { name: 'query', in: 'query', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Normalized BioConnectorResponse records' } },
        },
      },
      '/api/api-keys': {
        get: {
          summary: 'List API key metadata owned by the authenticated researcher (no secrets returned)',
          responses: { '200': { description: 'Array of ApiKeySummary objects' } },
        },
        post: {
          summary: 'Create a scoped API key (plaintext secret returned once only)',
          responses: { '201': { description: 'Created key metadata and one-time plaintext token' } },
        },
      },
      '/api/api-keys/{id}': {
        delete: {
          summary: 'Revoke an API key immediately',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Revocation confirmation' } },
        },
      },
      '/api/projects/{id}/drift': {
        get: {
          summary: 'Run automated drift detection comparing dataset hashes, tool versions, parameters, and claims against baseline',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'DriftReport object with severity-ranked findings' } },
        },
      },
      '/api/projects/{id}/drift/baseline': {
        post: {
          summary: 'Lock current project provenance snapshot as the canonical Published Baseline',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Updated project with locked baseline and drift report' } },
        },
      },
      '/api/projects/{id}/export': {
        get: {
          summary: 'Export living semantic manuscript (html, jsonld, turtle, or markdown; requires export scope for API keys)',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            {
              name: 'format',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['html', 'jsonld', 'turtle', 'markdown'] },
            },
          ],
          responses: { '200': { description: 'Standalone interactive HTML, JSON-LD PROV-O, RDF Turtle, or Markdown export' } },
        },
      },
      '/api/openapi.json': {
        get: {
          summary: 'Download this OpenAPI 3.1.0 specification',
          security: [],
          responses: { '200': { description: 'OpenAPI 3.1.0 JSON document' } },
        },
      },
    },
  };
}
