export type GraphNodeType =
  | 'project'
  | 'task'
  | 'dataset'
  | 'result'
  | 'publication'
  | 'claim';

export type GraphEdgeType = 'USED' | 'GENERATED' | 'CITED_BY' | 'DERIVED_FROM' | 'BELONGS_TO';

export type ActorType = 'user' | 'agent-suggested' | 'pipeline-runner';

export interface ProvenanceMeta {
  sourceFile?: string;
  parameters?: Record<string, string | number | boolean>;
  toolName?: string;
  toolVersion?: string;
  dockerImage?: string;
  codeSnippet?: string;
  checksumSha256?: string;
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
  steps: PipelineStepRun[];
  qcMetrics?: FastqQcMetrics;
  alignmentMetrics?: AlignmentMetrics;
  degRows?: DifferentialExpressionRow[];
  generatedNodeIds: string[];
}

export interface NotebookOutputTable {
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface NotebookCell {
  id: string;
  title: string;
  language: 'python';
  code: string;
  status: 'idle' | 'ran' | 'error';
  lastRunAt?: string;
  lastRunBy?: string;
  stdout: string;
  table?: NotebookOutputTable;
  chartKind?: 'volcano' | 'expression' | 'qc' | 'none';
  generatedNodeId?: string;
}

export interface DatasetFile {
  id: string;
  name: string;
  format: 'fastq' | 'csv' | 'tsv' | 'fasta' | 'json';
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  checksumSha256: string;
  contentPreview: string;
  rawContent: string;
  description: string;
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
  confidence?: 'High' | 'Medium' | 'Low' | 'Speculation';
  verification?: ClaimVerificationResult;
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
