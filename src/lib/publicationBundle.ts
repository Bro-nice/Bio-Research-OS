import { STAT_FORMULAS, computeSamplePca } from './bioinformatics';
import { computePcaLabelLayout } from './pcaLayout';
import {
  BIOSCHEMAS_TERMS,
  FORMAT_SPEC_VERSIONS,
  MINSEQE_VERSION,
  RO_CRATE_VERSION,
  RUO_DISCLAIMER,
} from './provenance';
import { selectProjectStats } from './selectors';
import type { ResearchProject } from './types';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildVolcanoSvg(project: ResearchProject): string {
  const rows = project.degResults;
  if (rows.length === 0) {
    return `<svg viewBox="0 0 560 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Volcano plot unavailable"><rect width="560" height="120" fill="#f8fafc" stroke="#cbd5e1"/><text x="280" y="64" text-anchor="middle" font-size="12" fill="#475569">No differential expression rows recorded.</text></svg>`;
  }
  const w = 560;
  const h = 280;
  const pad = { l: 54, r: 22, t: 24, b: 44 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;

  const maxAbsX = Math.max(2.5, ...rows.map((r) => Math.abs(r.log2FoldChange)));
  const negLogs = rows.map((r) => -Math.log10(Math.max(1e-12, r.padj)));
  const maxY = Math.max(2.5, ...negLogs);

  const sx = (x: number) => pad.l + ((x + maxAbsX) / (2 * maxAbsX)) * iw;
  const sy = (y: number) => pad.t + ih - (y / maxY) * ih;

  const pipe = project.pipelines[0];
  const lfcThr = Number(pipe?.steps[2]?.parameters?.lfc_threshold ?? 1.0);
  const fdrThr = Number(pipe?.steps[2]?.parameters?.padj_threshold ?? 0.05);
  const fdrLineY = sy(-Math.log10(Math.max(1e-12, fdrThr)));

  const circles = rows
    .map((r, i) => {
      const cx = sx(r.log2FoldChange).toFixed(1);
      const cy = sy(negLogs[i]).toFixed(1);
      const fill =
        r.regulation === 'Up' ? '#b91c1c' : r.regulation === 'Down' ? '#1d4ed8' : '#64748b';
      const label =
        r.regulation !== 'NS'
          ? `<text x="${(Number(cx) + 5).toFixed(1)}" y="${(Number(cy) - 4).toFixed(1)}" font-size="9" fill="#0f172a">${esc(r.gene)}</text>`
          : '';
      return `<circle cx="${cx}" cy="${cy}" r="${r.regulation === 'NS' ? 3 : 4}" fill="${fill}" fill-opacity="0.85"><title>${esc(r.gene)}: log2FC=${r.log2FoldChange}, padj=${r.padj}</title></circle>${label}`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Figure 1 Volcano Plot">
    <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0"/>
    <line x1="${pad.l}" y1="${pad.t + ih}" x2="${w - pad.r}" y2="${pad.t + ih}" stroke="#334155" stroke-width="1"/>
    <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ih}" stroke="#334155" stroke-width="1"/>
    <line x1="${sx(-lfcThr).toFixed(1)}" y1="${pad.t}" x2="${sx(-lfcThr).toFixed(1)}" y2="${pad.t + ih}" stroke="#94a3b8" stroke-dasharray="4 3"/>
    <line x1="${sx(lfcThr).toFixed(1)}" y1="${pad.t}" x2="${sx(lfcThr).toFixed(1)}" y2="${pad.t + ih}" stroke="#94a3b8" stroke-dasharray="4 3"/>
    <line x1="${pad.l}" y1="${fdrLineY.toFixed(1)}" x2="${w - pad.r}" y2="${fdrLineY.toFixed(1)}" stroke="#94a3b8" stroke-dasharray="4 3"/>
    ${circles}
    <text x="${w / 2}" y="${h - 10}" text-anchor="middle" font-size="11" fill="#334155">log2 Fold Change (Treated vs Control)</text>
    <text x="16" y="${h / 2}" text-anchor="middle" font-size="11" fill="#334155" transform="rotate(-90 16 ${h / 2})">−log10(BH adjusted p)</text>
  </svg>`;
}

function buildPhredSvg(project: ResearchProject): string {
  const qc = project.pipelineRuns.find((r) => r.qcMetrics)?.qcMetrics;
  if (!qc || qc.perBaseQuality.length === 0) {
    return '';
  }
  const w = 560;
  const h = 210;
  const pad = { l: 50, r: 20, t: 20, b: 38 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;
  const maxPos = Math.max(1, ...qc.perBaseQuality.map((p) => p.position));
  const sx = (pos: number) => pad.l + (pos / maxPos) * iw;
  const sy = (q: number) => pad.t + ih - (Math.min(42, Math.max(0, q)) / 42) * ih;

  const polyline = qc.perBaseQuality
    .map((p) => `${sx(p.position).toFixed(1)},${sy(p.meanQuality).toFixed(1)}`)
    .join(' ');
  const q30Y = sy(30).toFixed(1);

  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Figure 2 Per-Base Phred Quality">
    <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0"/>
    <line x1="${pad.l}" y1="${q30Y}" x2="${w - pad.r}" y2="${q30Y}" stroke="#059669" stroke-dasharray="4 3"/>
    <text x="${w - pad.r - 4}" y="${Number(q30Y) - 4}" text-anchor="end" font-size="9" fill="#059669">Q30 threshold</text>
    <line x1="${pad.l}" y1="${pad.t + ih}" x2="${w - pad.r}" y2="${pad.t + ih}" stroke="#334155"/>
    <line x1="${pad.l}" y1="${pad.t}" x2="${pad.l}" y2="${pad.t + ih}" stroke="#334155"/>
    <polyline fill="none" stroke="#0f766e" stroke-width="2" points="${polyline}"/>
    <text x="${w / 2}" y="${h - 8}" text-anchor="middle" font-size="11" fill="#334155">Read Position (bp)</text>
    <text x="15" y="${h / 2}" text-anchor="middle" font-size="11" fill="#334155" transform="rotate(-90 15 ${h / 2})">Mean Phred Q</text>
  </svg>`;
}

function buildPcaSvg(project: ResearchProject): string {
  const pca = computeSamplePca(project.degResults, project.excludedReplicates ?? []);
  if (pca.points.length < 2) return '';
  const w = 560;
  const h = 230;
  const pad = { l: 54, r: 28, t: 22, b: 40 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;

  const maxX = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc1)));
  const maxY = Math.max(1, ...pca.points.map((p) => Math.abs(p.pc2)));
  const sx = (x: number) => pad.l + ((x + maxX * 1.2) / (2.4 * maxX)) * iw;
  const sy = (y: number) => pad.t + ih - ((y + maxY * 1.2) / (2.4 * maxY)) * ih;

  const labels = computePcaLabelLayout(
    pca.points.map((p) => ({
      id: p.id,
      group: p.group,
      ax: sx(p.pc1),
      ay: sy(p.pc2),
    })),
    {
      minX: pad.l + 6,
      maxX: pad.l + iw - 6,
      minY: pad.t + 6,
      maxY: pad.t + ih - 6,
    },
    5
  );

  const leaders = labels
    .filter((l) => l.needsLeader)
    .map(
      (l) =>
        `<line x1="${l.ax.toFixed(1)}" y1="${l.ay.toFixed(1)}" x2="${l.lx.toFixed(1)}" y2="${l.ly.toFixed(1)}" stroke="#94a3b8" stroke-width="0.9"/>`
    )
    .join('');

  const dots = labels
    .map((l) => {
      const fill = l.group === 'Treated' ? '#b91c1c' : '#1d4ed8';
      return `<circle cx="${l.ax.toFixed(1)}" cy="${l.ay.toFixed(1)}" r="5" fill="${fill}" stroke="#ffffff" stroke-width="1.2"/>`;
    })
    .join('');

  const pills = labels
    .map(
      (l) =>
        `<g transform="translate(${l.lx.toFixed(1)}, ${l.ly.toFixed(1)})"><rect x="${(-l.width / 2).toFixed(1)}" y="${(-l.height / 2).toFixed(1)}" width="${l.width.toFixed(1)}" height="${l.height.toFixed(1)}" rx="3" fill="#ffffff" fill-opacity="0.95" stroke="#cbd5e1" stroke-width="0.8"/><text x="0" y="3.5" text-anchor="middle" font-family="monospace" font-size="9.5" fill="#0f172a">${esc(l.id)}</text></g>`
    )
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Figure 3 Sample PCA">
    <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0"/>
    <line x1="${sx(0).toFixed(1)}" y1="${pad.t}" x2="${sx(0).toFixed(1)}" y2="${pad.t + ih}" stroke="#cbd5e1" stroke-dasharray="3 3"/>
    <line x1="${pad.l}" y1="${sy(0).toFixed(1)}" x2="${w - pad.r}" y2="${sy(0).toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3"/>
    <rect x="${pad.l}" y="${pad.t}" width="${iw}" height="${ih}" fill="none" stroke="#334155"/>
    ${leaders}
    ${dots}
    ${pills}
    <text x="${w / 2}" y="${h - 10}" text-anchor="middle" font-size="11" fill="#334155">PC1 (${pca.pc1VariancePct}% variance)</text>
    <text x="16" y="${h / 2}" text-anchor="middle" font-size="11" fill="#334155" transform="rotate(-90 16 ${h / 2})">PC2 (${pca.pc2VariancePct}% variance)</text>
  </svg>`;
}

/**
 * Compiles a journal-ready, print-to-PDF HTML publication bundle containing:
 * - Study metadata & Manuscript claims with epistemic verification status
 * - Inline cited vector SVG figures (Volcano, Per-Base Phred QC, Sample PCA)
 * - Method versions, container images, and exact STAT_FORMULAS
 * - Negative-Result & Discarded-Branch Ledger
 * - Embedded machine-readable provenance JSON (bioos-provenance-v1)
 */
export function buildPublicationBundleHtml(project: ResearchProject): string {
  const stats = selectProjectStats(project);
  const claims = project.nodes.filter((n) => n.type === 'claim');
  const publications = project.nodes.filter((n) => n.type === 'publication');
  const negativeEntries = project.discardedBranches ?? [];
  const pipe = project.pipelines[0];
  const volcanoSvg = buildVolcanoSvg(project);
  const phredSvg = buildPhredSvg(project);
  const pcaSvg = buildPcaSvg(project);

  const provenancePayload = {
    schema: 'bioos-provenance-v1',
    roCrateVersion: RO_CRATE_VERSION,
    bioschemasTerms: BIOSCHEMAS_TERMS,
    license: 'https://spdx.org/licenses/Apache-2.0.html',
    ruoDisclaimer: RUO_DISCLAIMER,
    minseqe: {
      version: MINSEQE_VERSION,
      organism: project.organism,
      assay: project.assay,
      replicatesControl: project.degResults[0]?.controlCounts.length ?? 0,
      replicatesTreated: project.degResults[0]?.treatedCounts.length ?? 0,
      formatSpecs: FORMAT_SPEC_VERSIONS,
    },
    exportedAt: new Date().toISOString(),
    projectId: project.id,
    shortCode: project.shortCode,
    title: project.title,
    organism: project.organism,
    assay: project.assay,
    isDemoFixture: Boolean(project.isDemoFixture),
    statMethod: project.statMethod ?? 'welch_log2cpm',
    excludedReplicates: project.excludedReplicates ?? [],
    formulas: STAT_FORMULAS,
    datasets: project.datasets.map((d) => ({
      id: d.id,
      name: d.name,
      format: d.format,
      sha256: d.checksumSha256,
      synthetic: Boolean(d.isSyntheticFixture),
    })),
    pipelineSteps: (pipe?.steps ?? []).map((s) => ({
      id: s.id,
      tool: s.tool,
      version: s.version,
      dockerImage: s.dockerImage,
      parameters: s.parameters,
    })),
    claims: claims.map((c) => ({
      id: c.id,
      label: c.label,
      description: c.description,
      status: c.epistemic?.status ?? 'UNSCORED',
      reason: c.epistemic?.reason,
      assertion: c.assertion,
    })),
    negativeResults: negativeEntries.map((e) => ({
      id: e.id,
      kind: e.kind,
      title: e.title,
      rationale: e.rationale,
      parameters: e.parameters,
      evidenceIds: e.evidenceIds,
      archivedAt: e.archivedAt,
    })),
  };

  const claimsHtml = claims.length
    ? claims
        .map(
          (c) => `<tr>
            <td class="mono">${esc(c.id)}</td>
            <td><strong>${esc(c.label)}</strong><div class="muted">${esc(c.description)}</div></td>
            <td class="mono">${esc(c.epistemic?.status ?? 'VALID')}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No claims recorded.</td></tr>`;

  const methodsHtml = (pipe?.steps ?? [])
    .map(
      (s) => `<tr>
        <td class="mono">${esc(s.name)}</td>
        <td class="mono">${esc(s.tool)} v${esc(s.version)}</td>
        <td class="mono">${esc(s.dockerImage ?? 'local')}</td>
      </tr>`
    )
    .join('');

  const formulasHtml = Object.entries(STAT_FORMULAS)
    .map(
      ([k, v]) => `<div class="formula-row"><span class="mono key">${esc(k)}</span><span class="mono eq">${esc(v)}</span></div>`
    )
    .join('');

  const negHtml = negativeEntries.length
    ? negativeEntries
        .map(
          (e) => `<div class="neg-item">
            <div class="neg-head"><span class="mono">[${esc(e.id)}] ${esc(e.kind)}</span><span class="muted">${esc(e.archivedAt.slice(0, 10))}</span></div>
            <div><strong>${esc(e.title)}</strong></div>
            <p class="muted">${esc(e.rationale)}</p>
          </div>`
        )
        .join('')
    : `<p class="muted">No discarded branches or failed QC alerts archived.</p>`;

  const refsHtml = publications.length
    ? `<ol>${publications
        .map(
          (p) => `<li>${esc(p.label)}${p.doi ? ` · DOI: <span class="mono">${esc(p.doi)}</span>` : ''}${p.pmid ? ` · PMID: <span class="mono">${esc(p.pmid)}</span>` : ''}</li>`
        )
        .join('')}</ol>`
    : `<p class="muted">No external references linked.</p>`;

  const demoBanner = project.isDemoFixture
    ? `<div class="banner">SYNTHETIC DEMO FIXTURE — Generated for verification only. Do not cite as clinical or empirical evidence.</div>`
    : '';
  const ruoBanner = `<div class="muted" style="font-family:system-ui,sans-serif;font-size:11px;margin:0 0 12px;">${esc(RUO_DISCLAIMER)} · RO-Crate ${esc(RO_CRATE_VERSION)} · ${esc(MINSEQE_VERSION)} · License: Apache-2.0</div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${esc(project.title)} — Publication &amp; Provenance Bundle</title>
<style>
  :root { color-scheme: light; }
  body { font-family: Georgia, "Times New Roman", serif; color: #0f172a; background: #ffffff; max-width: 820px; margin: 0 auto; padding: 36px 28px 64px; line-height: 1.55; }
  h1 { font-size: 26px; margin: 4px 0 8px; line-height: 1.2; }
  h2 { font-size: 16px; margin: 28px 0 10px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; text-transform: uppercase; letter-spacing: 0.04em; font-family: system-ui, sans-serif; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .muted { color: #475569; font-size: 13px; }
  .meta { font-family: system-ui, sans-serif; font-size: 12px; color: #475569; display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 16px; }
  .banner { background: #fef3c7; border: 1px solid #f59e0b; padding: 10px 12px; font-family: system-ui, sans-serif; font-size: 12px; margin: 12px 0 20px; }
  .toolbar { display: flex; justify-content: flex-end; margin-bottom: 16px; }
  .print-btn { font-family: system-ui, sans-serif; font-size: 12px; padding: 6px 14px; border: 1px solid #0f172a; background: #0f172a; color: #fff; cursor: pointer; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-family: system-ui, sans-serif; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-weight: 600; }
  figure { margin: 16px 0 22px; page-break-inside: avoid; }
  figure svg { width: 100%; height: auto; display: block; }
  figcaption { font-family: system-ui, sans-serif; font-size: 12px; color: #475569; margin-top: 6px; }
  .formula-row { border: 1px solid #e2e8f0; padding: 7px 10px; margin-bottom: 6px; display: flex; flex-direction: column; gap: 2px; background: #f8fafc; page-break-inside: avoid; }
  .formula-row .key { font-weight: 600; color: #0f172a; }
  .formula-row .eq { color: #334155; }
  .neg-item { border-left: 3px solid #b45309; padding: 6px 12px; margin-bottom: 10px; background: #fffbeb; page-break-inside: avoid; }
  .neg-head { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 2px; }
  @media print { .toolbar { display: none; } body { padding: 0; max-width: none; } }
</style>
</head>
<body>
  <div class="toolbar"><button class="print-btn" onclick="window.print()">Print / Save as PDF</button></div>
  ${demoBanner}
  ${ruoBanner}
  <div class="mono muted">${esc(project.id)} · ${esc(project.shortCode)} · ${esc(project.organism)} · ${esc(project.assay)}</div>
  <h1>${esc(project.title)}</h1>
  <div class="meta">
    <span><strong>Genes tested:</strong> ${stats.testedGenes}</span>
    <span><strong>Up-regulated:</strong> ${stats.sigUpCount}</span>
    <span><strong>Down-regulated:</strong> ${stats.sigDownCount}</span>
    <span><strong>Claims:</strong> ${claims.length}</span>
    <span><strong>Method:</strong> ${esc(project.statMethod ?? 'welch_log2cpm')}</span>
  </div>
  <p>${esc(project.researchQuestion)}</p>

  <h2>1. Evidence Claims</h2>
  <table>
    <thead><tr><th style="width:92px">ID</th><th>Statement &amp; Evidence Link</th><th style="width:110px">Status</th></tr></thead>
    <tbody>${claimsHtml}</tbody>
  </table>

  <h2>2. Cited Figures</h2>
  <figure>
    ${volcanoSvg}
    <figcaption><strong>Figure 1.</strong> Differential expression volcano plot (BH-adjusted p vs. log2 fold change, method: ${esc(project.statMethod ?? 'welch_log2cpm')}).</figcaption>
  </figure>
  ${phredSvg ? `<figure>${phredSvg}<figcaption><strong>Figure 2.</strong> Per-base FASTQ sequencing quality (Phred Q score profile with Q30 reference threshold).</figcaption></figure>` : ''}
  ${pcaSvg ? `<figure>${pcaSvg}<figcaption><strong>Figure 3.</strong> Sample PCA computed via exact Jacobi eigendecomposition of gene-centered log2(CPM+1) counts.</figcaption></figure>` : ''}

  <h2>3. Computational Methods &amp; Versions</h2>
  <table>
    <thead><tr><th>Stage</th><th>Tool &amp; Version</th><th>Container Image</th></tr></thead>
    <tbody>${methodsHtml}</tbody>
  </table>

  <h2>4. Exact Statistical Formulas</h2>
  ${formulasHtml}

  <h2>5. Negative-Result &amp; Discarded-Branch Ledger</h2>
  ${negHtml}

  <h2>6. References</h2>
  ${refsHtml}

  <script type="application/json" id="bioos-provenance-json">${safeJsonForScript(provenancePayload)}</script>
</body>
</html>`;
}
