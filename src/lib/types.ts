export type GraphNodeType =
  | 'project'
  | 'task'
  | 'dataset'
  | 'result'
  | 'publication'
  | 'claim';

export type GraphEdgeType = 'USED' | 'GENERATED' | 'CITED_BY' | 'DERIVED_FROM' | 'BELONGS_TO';

export type ActorType = 'user' | 'agent-suggested' | 'pipeline-runner';

export type EpistemicStatus = 'VALID' | 'STALE' | 'INVALIDATED';

export type EpistemicClass = 'ESTABLISHED' | 'COMPUTED' | 'PREDICTION' | 'AI_HYPOTHESIS';

export type CopilotMode = 'interpret' | 'critique' | 'next_experiment' | 'compare_literature';

export type BioConnectorSource = 'pubmed' | 'uniprot' | 'ensembl' | 'string' | 'quickgo';

export interface BioConnectorRecord {
  id: string;
  title: string;
  subtitle?: string;
  detail?: string;
  url: string;
}

export interface BioConnectorResponse {
  source: BioConnectorSource;
  sourceLabel: string;
  query: string;
  url: string;
  retrievedAt: string;
  version: string;
  status: 'live' | 'empty' | 'offline' | 'error';
  notice: string;
  records: BioConnectorRecord[];
}

export type StatisticalMethod = 'welch_log2cpm' | 'wilcoxon_ranksum';

export type RobustnessLabel = 'Robust' | 'Method-Sensitive';

export interface ClaimAssertion {
  target: string; // e.g., "DUSP6", "EGFR", "QC"
  metric: 'log2FC' | 'padj' | 'controlMeanCpm' | 'treatedMeanCpm' | 'meanPhred';
  op: '<' | '<=' | '>' | '>=';
  value: number;
  maxPadj?: number;
  direction?: 'Up' | 'Down';
}

export interface EpistemicEvaluation {
  status: EpistemicStatus;
  reason: string;
  evaluatedAt: string;
  previousValue?: number | string;
  currentValue?: number | string;
  delta?: number;
  triggerNodeId?: string;
}

export interface NegativeResultEntry {
  id: string;
  projectId: string;
  kind: 'failed_qc' | 'null_hypothesis' | 'rejected_branch';
  title: string;
  rationale: string;
  parameters: Record<string, string | number | boolean>;
  evidenceIds: string[];
  archivedAt: string;
  archivedBy: string;
}

export interface ProvenanceMeta {
  sourceFile?: string;
  parameters?: Record<string, string | number | boolean>;
  toolName?: string;
  toolVersion?: string;
  dockerImage?: string;
  containerDigest?: string;
  codeSnippet?: string;
  checksumSha256?: string;
  stdoutSha256?: string;
  exitCode?: number;
  actor: ActorType;
  actorName: string;
  recordedAt: string;
  immutable: boolean;
}

export interface GraphNode {
  id: string;
  projectId: string;
  type: GraphNodeType;
  label: string;
  description: string;
  createdAt: string;
  createdBy: string;
  tags: string[];
  doi?: string;
  pmid?: string;
  metrics?: Record<string, string | number>;
  assertion?: ClaimAssertion;
  epistemic?: EpistemicEvaluation;
  epistemicClass?: EpistemicClass;
  provenance: ProvenanceMeta;
}

export interface GraphEdge {
  id: string;
  projectId: string;
  sourceId: string;
  targetId: string;
  relation: GraphEdgeType;
  createdAt: string;
}

export interface FastqQcMetrics {
  totalReads: number;
  totalBases: number;
  gcPercent: number;
  meanPhredQuality: number;
  q30Percent: number;
  adapterRatePercent: number;
  meanReadLength: number;
  perBaseQuality: Array<{ position: number; meanQuality: number; q10: number }>;
  verdict: 'PASS' | 'WARN' | 'FAIL';
}

export interface AlignmentMetrics {
  totalReads: number;
  mappedReads: number;
  uniquelyMappedReads: number;
  multiMappedReads: number;
  unmappedReads: number;
  mappingRatePercent: number;
  transcriptCounts: Record<string, number>;
  sampleAlignments: Array<{
    readId: string;
    gene: string;
    position: number;
    strand: '+' | '-';
    mapq: number;
    cigar: string;
    kmerHits: number;
  }>;
}

export interface DifferentialExpressionRow {
  gene: string;
  chromosome: string;
  pathway: string;
  controlCounts: number[];
  treatedCounts: number[];
  controlMeanCpm: number;
  treatedMeanCpm: number;
  baseMean: number;
  log2FoldChange: number;
  tStat: number;
  pValue: number;
  padj: number;
  regulation: 'Up' | 'Down' | 'NS';
  // Method-robustness multiverse fields
  wilcoxonU?: number;
  wilcoxonPValue?: number;
  wilcoxonPadj?: number;
  wilcoxonRegulation?: 'Up' | 'Down' | 'NS';
  robustness?: RobustnessLabel;
  sourceDatasetId: string;
  resultNodeId: string;
  taskNodeId: string;
}

export interface PipelineStepDef {
  id: string;
  name: string;
  tool: string;
  version: string;
  dockerImage: string;
  inputDatasetId?: string;
  outputName: string;
  parameters: Record<string, string | number | boolean>;
  commandTemplate: string;
}

export interface PipelineDefinition {
  id: string;
  name: string;
  description: string;
  steps: PipelineStepDef[];
  yaml: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PipelineStepRun {
  stepId: string;
  name: string;
  tool: string;
  version: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  logs: string[];
  outputNodeId?: string;
  metricsSummary: Record<string, string | number>;
}

export interface PipelineRun {
  id: string;
  projectId: string;
  pipelineId: string;
  pipelineName: string;
  status: 'running' | 'completed' | 'failed';
  triggeredBy: string;
  actorType: ActorType;
  startedAt: string;
  completedAt?: string;
  inputDatasetId: string;
  statMethod?: StatisticalMethod;
  excludedReplicates?: string[];
  qcMetrics?: FastqQcMetrics;
  alignmentMetrics?: AlignmentMetrics;
  degRows?: DifferentialExpressionRow[];
  generatedNodeIds: string[];
  steps: PipelineStepRun[];
}

export interface NotebookOutputTable {
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface NotebookCell {
  id: string;
  title: string;
  language: 'python';
  runtime?: 'pyodide-wasm';
  code: string;
  codeHash?: string;
  randomSeed?: number;
  status: 'idle' | 'ran' | 'error';
  lastRunAt?: string;
  lastRunBy?: string;
  stdout: string;
  stderr?: string;
  table?: NotebookOutputTable;
  figureDataUrl?: string;
  chartKind?: 'volcano' | 'expression' | 'qc' | 'none';
  generatedNodeId?: string;
}

export interface DatasetFile {
  id: string;
  name: string;
  format:
    | 'fastq'
    | 'csv'
    | 'tsv'
    | 'fasta'
    | 'json'
    | 'bam'
    | 'sam'
    | 'vcf'
    | 'gff'
    | 'gtf'
    | 'bed'
    | 'h5ad'
    | 'pdb';
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  checksumSha256: string;
  contentPreview: string;
  rawContent: string;
  description: string;
  isSyntheticFixture?: boolean;
}

export interface Collaborator {
  userId: string;
  name: string;
  email: string;
  role: 'Lead Investigator' | 'Computational Biologist' | 'Reviewer';
  avatarUrl?: string;
  joinedAt: string;
  lastActiveAt: string;
}

export interface ActivityEvent {
  id: string;
  projectId: string;
  timestamp: string;
  actorName: string;
  actorType: ActorType;
  action: string;
  targetNodeId?: string;
}

export interface CitationItem {
  id: string;
  kind: 'dataset' | 'result' | 'task' | 'publication' | 'claim';
  label: string;
  detail: string;
}

export interface ClaimVerificationResult {
  totalSentences: number;
  groundedSentences: number;
  speculativeSentences: number;
  unverifiedSentences: string[];
  coveragePercent: number;
  status: 'VERIFIED' | 'FLAGGED';
  flaggedTerms: string[];
}

export interface PiiRedaction {
  kind: 'email' | 'phone' | 'ssn' | 'patient_id' | 'mrn';
  placeholder: string;
  count: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  authorName: string;
  citations?: CitationItem[];
  confidence?: 'Demo-Fixture' | 'Medium' | 'Low' | 'Speculation';
  verification?: ClaimVerificationResult;
  mode?: CopilotMode;
  piiRedactions?: PiiRedaction[];
  scrubbedPrompt?: string;
  error?: boolean;
}

export interface ResearchProject {
  id: string;
  title: string;
  shortCode: string;
  researchQuestion: string;
  organism: string;
  assay: string;
  isDemoFixture?: boolean;
  statMethod?: StatisticalMethod;
  excludedReplicates?: string[];
  goals: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  ownerId: string;
  inviteToken: string;
  collaborators: Collaborator[];
  datasets: DatasetFile[];
  pipelines: PipelineDefinition[];
  pipelineRuns: PipelineRun[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  notebookCells: NotebookCell[];
  degResults: DifferentialExpressionRow[];
  discardedBranches: NegativeResultEntry[];
  activityLog: ActivityEvent[];
  chatHistory: ChatMessage[];
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'Lead Investigator' | 'Computational Biologist' | 'Reviewer';
  avatarUrl?: string;
  isDemo?: boolean;
}

export interface GraphQueryResult {
  queryType:
    | 'project_datasets'
    | 'parent_task'
    | 'linked_publications'
    | 'all_claims'
    | 'full_lineage';
  label: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  summary: string;
}
