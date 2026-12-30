import JSZip from 'jszip';
import { generateNextflowConfig, generateNextflowSamplesheet } from './bioinformatics';
import { generateContainerBundleFiles } from './containerize';
import { analyzeProjectDrift } from './driftDetection';
import { buildInteractiveHtmlExport } from './semanticExport';
import type { ResearchProject } from './types';

function buildRoCrateMetadata(project: ResearchProject) {
  const rootDatasetId = './';
  const now = new Date().toISOString();

  const graph: Array<Record<string, unknown>> = [
    {
      '@id': 'ro-crate-metadata.json',
      '@type': 'CreativeWork',
      conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' },
      about: { '@id': rootDatasetId },
    },
    {
      '@id': rootDatasetId,
      '@type': 'Dataset',
      name: `${project.title} (${project.shortCode})`,
      description: project.researchQuestion,
      datePublished: now,
      license: 'https://spdx.org/licenses/Apache-2.0.html',
      keywords: [...project.tags, project.organism, project.assay],
      hasPart: [
        { '@id': 'pipeline/workflow.yaml' },
        { '@id': 'pipeline/nextflow.config' },
        { '@id': 'pipeline/samplesheet.csv' },
        { '@id': 'manifest/sha256_manifest.txt' },
        { '@id': 'notebook/analysis.py' },
        { '@id': 'audit/claims_and_negative_results.json' },
        { '@id': 'audit/drift_report.json' },
        { '@id': 'living_manuscript.html' },
        { '@id': 'container/Dockerfile' },
        { '@id': 'container/Singularity.def' },
        { '@id': 'container/environment.yml' },
        { '@id': 'container/docker-compose.yml' },
        { '@id': 'container/reproduce.sh' },
      ],
    },
    {
      '@id': 'pipeline/workflow.yaml',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: project.pipelines[0]?.name ?? 'workflow.yaml',
      encodingFormat: 'application/x-yaml',
    },
    {
      '@id': 'pipeline/nextflow.config',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Parameterized nf-core/rnaseq configuration (Docker, SLURM, Cloud Batch)',
      encodingFormat: 'text/plain',
    },
    {
      '@id': 'pipeline/samplesheet.csv',
      '@type': ['File', 'prov:Entity'],
      name: 'nf-core/rnaseq samplesheet',
      encodingFormat: 'text/csv',
    },
    {
      '@id': 'manifest/sha256_manifest.txt',
      '@type': ['File', 'prov:Entity'],
      name: 'SHA-256 checksum manifest',
      encodingFormat: 'text/plain',
    },
    {
      '@id': 'notebook/analysis.py',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Pyodide CPython analysis notebook export',
      programmingLanguage: 'Python 3.12 (Pyodide WASM)',
    },
    {
      '@id': 'audit/claims_and_negative_results.json',
      '@type': ['File', 'prov:Entity'],
      name: 'Epistemic claims and discarded-branch ledger',
      encodingFormat: 'application/json',
    },
    {
      '@id': 'audit/drift_report.json',
      '@type': ['File', 'prov:Entity'],
      name: 'Automated source/tool/parameter drift detection audit',
      encodingFormat: 'application/json',
    },
    {
      '@id': 'living_manuscript.html',
      '@type': ['File', 'CreativeWork', 'prov:Entity'],
      name: 'Standalone interactive Living Manuscript with embedded evidence graph',
      encodingFormat: 'text/html',
    },
    {
      '@id': 'container/Dockerfile',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Reproducible OCI container definition (Docker)',
      encodingFormat: 'text/plain',
    },
    {
      '@id': 'container/Singularity.def',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Reproducible HPC container definition (Singularity/Apptainer)',
      encodingFormat: 'text/plain',
    },
    {
      '@id': 'container/environment.yml',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Pinned Conda/Micromamba environment specification',
      encodingFormat: 'application/x-yaml',
    },
    {
      '@id': 'container/docker-compose.yml',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Docker Compose configuration for reproducible replay',
      encodingFormat: 'application/x-yaml',
    },
    {
      '@id': 'container/reproduce.sh',
      '@type': ['File', 'SoftwareSourceCode', 'prov:Entity'],
      name: 'Containerized end-to-end replay entrypoint script',
      encodingFormat: 'text/x-shellscript',
    },
  ];

  for (const node of project.nodes) {
    const provType =
      node.type === 'task'
        ? ['prov:Activity', 'CreateAction']
        : ['prov:Entity', 'CreativeWork'];
    const incomingUsed = project.edges
      .filter((e) => e.targetId === node.id && (e.relation === 'USED' || e.relation === 'DERIVED_FROM'))
      .map((e) => ({ '@id': `#${e.sourceId}` }));
    const incomingGen = project.edges
      .filter((e) => e.targetId === node.id && e.relation === 'GENERATED')
      .map((e) => ({ '@id': `#${e.sourceId}` }));

    graph.push({
      '@id': `#${node.id}`,
      '@type': provType,
      name: node.label,
      description: node.description,
      dateCreated: node.createdAt,
      creator: node.createdBy,
      'prov:generatedAtTime': node.provenance.recordedAt,
      'prov:used': incomingUsed.length > 0 ? incomingUsed : undefined,
      'prov:wasGeneratedBy': incomingGen.length > 0 ? incomingGen : undefined,
      'bioos:nodeType': node.type,
      'bioos:sha256': node.provenance.checksumSha256,
      'bioos:stdoutSha256': node.provenance.stdoutSha256,
      'bioos:toolName': node.provenance.toolName,
      'bioos:toolVersion': node.provenance.toolVersion,
      'bioos:containerDigest': node.provenance.containerDigest,
      'bioos:epistemicStatus': node.epistemic?.status ?? (node.type === 'claim' ? 'VALID' : undefined),
      'bioos:epistemicReason': node.epistemic?.reason,
      'bioos:assertion': node.assertion,
    });
  }

  return {
    '@context': [
      'https://w3id.org/ro/crate/1.1/context',
      {
        prov: 'http://www.w3.org/ns/prov#',
        bioos: 'https://bio-research-os.local/vocab/',
      },
    ],
    '@graph': graph,
  };
}

export async function buildRoCrateZip(project: ResearchProject): Promise<Blob> {
  const zip = new JSZip();

  zip.file('ro-crate-metadata.json', JSON.stringify(buildRoCrateMetadata(project), null, 2));

  zip.file('pipeline/workflow.yaml', project.pipelines[0]?.yaml ?? '# No pipeline YAML defined\n');
  zip.file('pipeline/nextflow.config', generateNextflowConfig(project, 'all'));
  zip.file('pipeline/samplesheet.csv', generateNextflowSamplesheet(project));

  const manifestLines = [
    `# Bio-Research OS SHA-256 Manifest — ${project.id} (${project.shortCode})`,
    `# Generated: ${new Date().toISOString()}`,
    `# Fixture Flag: ${project.isDemoFixture ? 'SYNTHETIC_DEMO_FIXTURE' : 'USER_DATA'}`,
    '',
    '## Datasets',
    ...project.datasets.map((d) => `${d.checksumSha256}  datasets/${d.name}  (${d.id})`),
    '',
    '## Graph Nodes & Tool Digests',
    ...project.nodes
      .filter((n) => n.provenance.checksumSha256)
      .map(
        (n) =>
          `${n.provenance.checksumSha256}  node:${n.id}  [${n.provenance.toolName ?? 'unknown'} ${n.provenance.toolVersion ?? ''}]`
      ),
  ];
  zip.file('manifest/sha256_manifest.txt', manifestLines.join('\n') + '\n');

  const notebookExport = [
    `# Bio-Research OS — Pyodide CPython Notebook Export`,
    `# Project: ${project.id} — ${project.title}`,
    `# Stat method: ${project.statMethod ?? 'welch_log2cpm'}`,
    `# Excluded replicates: ${(project.excludedReplicates ?? []).join(', ') || 'none'}`,
    '',
    ...project.notebookCells.flatMap((c, idx) => [
      `# %% [Cell ${idx + 1}: ${c.title}] (seed=${c.randomSeed ?? 42}, codeHash=${c.codeHash ?? 'unrun'})`,
      c.code,
      '',
    ]),
  ].join('\n');
  zip.file('notebook/analysis.py', notebookExport);

  const auditPayload = {
    projectId: project.id,
    shortCode: project.shortCode,
    isDemoFixture: Boolean(project.isDemoFixture),
    statMethod: project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: project.excludedReplicates ?? [],
    exportedAt: new Date().toISOString(),
    claims: project.nodes
      .filter((n) => n.type === 'claim')
      .map((n) => ({
        id: n.id,
        label: n.label,
        description: n.description,
        assertion: n.assertion ?? null,
        epistemic: n.epistemic ?? { status: 'VALID', reason: 'Not yet re-evaluated.' },
        provenance: n.provenance,
      })),
    discardedBranches: project.discardedBranches ?? [],
    edgeCount: project.edges.length,
    nodeCount: project.nodes.length,
  };
  zip.file('audit/claims_and_negative_results.json', JSON.stringify(auditPayload, null, 2));
  zip.file('audit/drift_report.json', JSON.stringify(analyzeProjectDrift(project), null, 2));
  zip.file('living_manuscript.html', buildInteractiveHtmlExport(project));

  const containerFiles = generateContainerBundleFiles(project);
  zip.file('container/Dockerfile', containerFiles.dockerfile);
  zip.file('container/Singularity.def', containerFiles.singularityDef);
  zip.file('container/environment.yml', containerFiles.environmentYml);
  zip.file('container/docker-compose.yml', containerFiles.dockerCompose);
  zip.file('container/reproduce.sh', containerFiles.reproduceSh);

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
