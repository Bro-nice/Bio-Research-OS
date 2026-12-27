import { verifyGeneratedClaims } from './provenance';
import type { ResearchProject } from './types';

export function buildProjectReportMarkdown(project: ResearchProject): {
  markdown: string;
  verification: ReturnType<typeof verifyGeneratedClaims>;
} {
  const latestRun = project.pipelineRuns[0];
  const topUp = project.degResults.filter((r) => r.regulation === 'Up').slice(0, 5);
  const topDown = project.degResults.filter((r) => r.regulation === 'Down').slice(0, 5);
  const pubs = project.nodes.filter((n) => n.type === 'publication');
  const claims = project.nodes.filter((n) => n.type === 'claim');
  const primaryResId = project.nodes.find((n) => n.type === 'result')?.id ?? 'RES-003';
  const fastqDsId = project.datasets.find((d) => d.format === 'fastq')?.id ?? 'DS-001';
  const countDsId = project.datasets.find((d) => d.format === 'csv')?.id ?? 'DS-002';

  const narrativeLines = [
    `This report summarizes computational analysis for "${project.title}" [${project.id}].`,
    `Study objective: "${project.researchQuestion.replace(/\?+$/, '')}" [${project.id}].`,
    latestRun?.qcMetrics
      ? `FASTQ quality control evaluated ${latestRun.qcMetrics.totalReads} reads with mean Phred score ${latestRun.qcMetrics.meanPhredQuality} and GC content ${latestRun.qcMetrics.gcPercent}% [${fastqDsId}].`
      : `(Speculation) No FASTQ quality control metrics were attached at export time.`,
    latestRun?.alignmentMetrics
      ? `K-mer transcript alignment achieved a ${latestRun.alignmentMetrics.mappingRatePercent}% mapping rate (${latestRun.alignmentMetrics.uniquelyMappedReads} uniquely mapped reads) [${primaryResId}].`
      : `(Speculation) Transcript alignment metrics are pending pipeline execution.`,
    topUp.length > 0
      ? `Top upregulated genes include ${topUp.map((g) => `${g.gene} (log2FC=${g.log2FoldChange}, padj=${g.padj.toExponential(2)})`).join(', ')} [${countDsId}].`
      : `Not available in current data: no significantly upregulated genes met thresholds.`,
    topDown.length > 0
      ? `Top downregulated genes include ${topDown.map((g) => `${g.gene} (log2FC=${g.log2FoldChange}, padj=${g.padj.toExponential(2)})`).join(', ')} [${countDsId}].`
      : `Not available in current data: no significantly downregulated genes met thresholds.`,
  ];

  const validNodeIds = [
    project.id,
    ...project.nodes.map((n) => n.id),
    ...project.datasets.map((d) => d.id),
  ];
  const verification = verifyGeneratedClaims(narrativeLines.join(' '), validNodeIds);

  const md = [
    `# Bio-Research OS — Evidence-Linked Analysis Report`,
    ``,
    `**Project:** ${project.title} (${project.shortCode})`,
    `**Project ID:** \`${project.id}\``,
    `**Organism / Assay:** ${project.organism} · ${project.assay}`,
    `**Generated:** ${new Date().toISOString()}`,
    `**Collaborators:** ${project.collaborators.map((c) => `${c.name} (${c.role})`).join(', ')}`,
    `**Claim Grounding Check:** ${verification.status} (${verification.coveragePercent}% coverage, ${verification.unverifiedSentences.length} unverified statements)`,
    ``,
    `## 1. Executive Summary`,
    ``,
    ...narrativeLines.map((l) => `- ${l}`),
    ``,
    `## 2. Figures & Evidence Links`,
    ``,
    `- **Figure 1** — Volcano Plot of Differential Expression [\`${primaryResId}\` ← \`${countDsId}\`]`,
    `- **Figure 2** — Per-Base Sequencing Quality Profile [\`${fastqDsId}\`]`,
    `- **Table 1** — Top Differentially Expressed Genes [\`${countDsId}\`]`,
    ``,
    `| Gene | Chromosome | Pathway | Control CPM | Treated CPM | log2FC | padj | Direction | Evidence |`,
    `| :--- | :--- | :--- | ---: | ---: | ---: | ---: | :--- | :--- |`,
    ...project.degResults
      .slice(0, 12)
      .map(
        (r) =>
          `| ${r.gene} | ${r.chromosome} | ${r.pathway} | ${r.controlMeanCpm.toFixed(1)} | ${r.treatedMeanCpm.toFixed(1)} | ${r.log2FoldChange.toFixed(3)} | ${r.padj.toExponential(2)} | ${r.regulation} | [${r.sourceDatasetId}] / [${r.resultNodeId}] |`
      ),
    ``,
    `## 3. Pipeline Definition (YAML)`,
    ``,
    '```yaml',
    project.pipelines[0]?.yaml ?? '# No pipeline configured',
    '```',
    ``,
    `## 4. Scientific Claims & Linked Literature`,
    ``,
    ...claims.map((c) => `- **[${c.id}]** ${c.description} _(Actor: ${c.provenance.actorName}, ${c.provenance.actor})_`),
    ``,
    ...pubs.map((p) => `- **[${p.id}]** ${p.label} — ${p.doi ? `DOI:${p.doi}` : ''} ${p.pmid ? `PMID:${p.pmid}` : ''}`),
    ``,
    `## 5. Immutable Provenance Appendix`,
    ``,
    `| Node ID | Type | Tool / Version | Source File | SHA-256 Prefix | Actor |`,
    `| :--- | :--- | :--- | :--- | :--- | :--- |`,
    ...project.nodes.map(
      (n) =>
        `| ${n.id} | ${n.type} | ${n.provenance.toolName ?? '—'} ${n.provenance.toolVersion ?? ''} | ${n.provenance.sourceFile ?? '—'} | \`${(n.provenance.checksumSha256 ?? 'n/a').slice(0, 12)}\` | ${n.provenance.actorName} (${n.provenance.actor}) |`
    ),
    ``,
  ].join('\n');

  return { markdown: md, verification };
}
