import { verifyGeneratedClaims } from './provenance';
import { selectProjectStats } from './selectors';
import type { ResearchProject } from './types';

export function buildProjectReportMarkdown(project: ResearchProject): {
  markdown: string;
  verification: ReturnType<typeof verifyGeneratedClaims>;
} {
  const stats = selectProjectStats(project);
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
    project.isDemoFixture
      ? `Dataset provenance note: values reflect a SYNTHETIC DEMO FIXTURE for workflow verification only [${countDsId}].`
      : `Dataset provenance note: analysis executed on user-supplied datasets [${countDsId}].`,
    latestRun?.qcMetrics
      ? `FASTQ quality control evaluated ${latestRun.qcMetrics.totalReads} reads with mean Phred score ${latestRun.qcMetrics.meanPhredQuality} and GC content ${latestRun.qcMetrics.gcPercent}% [${fastqDsId}].`
      : `(Speculation) No FASTQ quality control metrics were attached at export time.`,
    latestRun?.alignmentMetrics
      ? `K-mer transcript pseudo-alignment (quant.sf) achieved a ${latestRun.alignmentMetrics.mappingRatePercent}% mapping rate (${latestRun.alignmentMetrics.uniquelyMappedReads} uniquely mapped reads) [${primaryResId}].`
      : `(Speculation) Transcript alignment metrics are pending pipeline execution.`,
    topUp.length > 0
      ? `Top upregulated genes (${stats.sigUpCount} Up / ${stats.sigDownCount} Down across ${stats.testedGenes} genes) include ${topUp.map((g) => `${g.gene} (log2FC=${g.log2FoldChange}, padj=${g.padj.toExponential(2)})`).join(', ')} [${countDsId}].`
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
    project.isDemoFixture
      ? `> **WARNING — SYNTHETIC DEMO FIXTURE:** Do not use these outputs for clinical or publication conclusions.`
      : ``,
    ``,
    `**Project:** ${project.title} (${project.shortCode})`,
    `**Project ID:** \`${project.id}\``,
    `**Organism / Assay:** ${project.organism} · ${project.assay}`,
    `**Active Statistical Lens:** \`${stats.activeMethod}\` (excluded replicates: ${(project.excludedReplicates ?? []).join(', ') || 'none'})`,
    `**Epistemic Claim Audit:** ${stats.validClaims} valid · ${stats.staleClaims} stale · ${stats.invalidatedClaims} invalidated`,
    `**Discarded Branches Logged:** ${stats.discardedCount}`,
    `**Generated:** ${new Date().toISOString()}`,
    `**Collaborators:** ${project.collaborators.map((c) => `${c.name} (${c.role})`).join(', ')}`,
    `**Claim Grounding Check:** ${verification.status} (${verification.coveragePercent}% coverage, ${verification.unverifiedSentences.length} unverified statements)`,
    ``,
    `## 1. Executive Summary`,
    ``,
    ...narrativeLines.map((l) => `- ${l}`),
    ``,
    `## 2. Multiverse Differential Expression Table (Welch log2-CPM vs. Wilcoxon Rank-Sum)`,
    ``,
    `_Note: Negative-binomial GLM inference (DESeq2 / edgeR) requires the containerized companion service in \`services/bio-engine/\`._`,
    ``,
    `| Gene | Chr | Pathway | Ctrl CPM | Trt CPM | log2FC | Welch padj | Wilcoxon p | Robustness | Evidence |`,
    `| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- | :--- |`,
    ...project.degResults
      .slice(0, 18)
      .map(
        (r) =>
          `| ${r.gene} | ${r.chromosome} | ${r.pathway} | ${r.controlMeanCpm.toFixed(1)} | ${r.treatedMeanCpm.toFixed(1)} | ${r.log2FoldChange.toFixed(3)} | ${r.padj.toExponential(2)} | ${(r.wilcoxonPValue ?? 1).toExponential(2)} | ${r.robustness ?? 'Robust'} | [${r.sourceDatasetId}] / [${r.resultNodeId}] |`
      ),
    ``,
    `## 3. Pipeline Definition (YAML)`,
    ``,
    '```yaml',
    project.pipelines[0]?.yaml ?? '# No pipeline configured',
    '```',
    ``,
    `## 4. Scientific Claims & Epistemic Verification Status`,
    ``,
    ...claims.map(
      (c) =>
        `- **[${c.id}]** \`${c.epistemic?.status ?? 'VALID'}\` — ${c.description} _(Reason: ${c.epistemic?.reason ?? 'Not yet re-evaluated'})_`
    ),
    ``,
    ...pubs.map(
      (p) =>
        `- **[${p.id}]** ${p.label} — ${p.doi ? `DOI:${p.doi}` : ''} ${p.pmid ? `PMID:${p.pmid}` : ''}`
    ),
    ``,
    `## 5. Negative-Result & Discarded-Branch Ledger`,
    ``,
    ...(project.discardedBranches && project.discardedBranches.length > 0
      ? project.discardedBranches.map(
          (nr) =>
            `- **[${nr.id}]** (\`${nr.kind}\`) **${nr.title}** — ${nr.rationale} _(Evidence: ${nr.evidenceIds.join(', ') || 'none'}; Archived by ${nr.archivedBy})_`
        )
      : [`- No discarded branches archived yet.`]),
    ``,
    `## 6. Immutable Provenance Appendix`,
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
