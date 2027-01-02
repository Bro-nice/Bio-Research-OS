import { expect, test } from '@playwright/test';
import JSZip from 'jszip';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMessyRnaSeqCsv(opts: { includeNa: boolean }): {
  countsCsv: string;
  metadataCsv: string;
  editedMetadataCsv: string;
  geneCount: number;
} {
  const rand = mulberry32(20270101);
  const lines: string[] = ['gene,ctrl_1,ctrl_2,ctrl_3,trt_1,trt_2,trt_3'];

  // 1) Constant zero-variance row
  lines.push('ZERO_VAR_CONST,42,42,42,42,42,42');

  // 2) Row with optional missing/NA cell
  lines.push(`MISSING_CELL_GENE,120,${opts.includeNa ? 'NA' : '125'},130,300,310,295`);

  // 518 realistic synthetic-free-named genes (total 520) with unbalanced depth (~5x higher in ctrl_3)
  for (let i = 1; i <= 518; i += 1) {
    const base = 30 + Math.floor(rand() * 1400);
    const fold = i <= 40 ? 2.8 + rand() * 1.5 : i <= 80 ? 0.25 + rand() * 0.2 : 0.85 + rand() * 0.3;
    const jitter = () => 0.88 + rand() * 0.24;
    const c1 = Math.max(1, Math.round(base * jitter()));
    const c2 = Math.max(1, Math.round(base * jitter()));
    // Unbalanced library size on ctrl_3 (5.2x sequencing depth)
    const c3 = Math.max(1, Math.round(base * 5.2 * jitter()));
    const t1 = Math.max(1, Math.round(base * fold * jitter()));
    const t2 = Math.max(1, Math.round(base * fold * jitter()));
    const t3 = Math.max(1, Math.round(base * fold * jitter()));
    lines.push(`GENE_${String(i).padStart(4, '0')},${c1},${c2},${c3},${t1},${t2},${t3}`);
  }

  const metadataCsv = [
    'sample,condition,replicate,batch',
    'ctrl_1,control,1,B1',
    'ctrl_2,control,2,B2',
    'ctrl_3,control,3,B1',
    'trt_1,treated,1,B1',
    'trt_2,treated,2,B2',
    'trt_3,treated,3,B1',
  ].join('\n');

  // Flip ctrl_2 condition from control -> treated
  const editedMetadataCsv = [
    'sample,condition,replicate,batch',
    'ctrl_1,control,1,B1',
    'ctrl_2,treated,2,B2',
    'ctrl_3,control,3,B1',
    'trt_1,treated,1,B1',
    'trt_2,treated,2,B2',
    'trt_3,treated,3,B1',
  ].join('\n');

  return {
    countsCsv: lines.join('\n'),
    metadataCsv,
    editedMetadataCsv,
    geneCount: lines.length - 1,
  };
}

test.describe('Real-User Bulk RNA-seq Acceptance Test (Zero Demo Fixtures)', () => {
  test('Full 7-step biotech scientist flow with 520 messy genes, guardrails, DE, plots, metadata STALE, RO-Crate 1.3, and PII-stripped share snapshot', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const messy = buildMessyRnaSeqCsv({ includeNa: true });
    const clean = buildMessyRnaSeqCsv({ includeNa: false });
    const piiEmail = 'founder@biotech.example';
    const fakeApiKey = 'bios_TestSecretKey1234567890';

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });

    // 1. Open clean real-data workspace wizard
    const startBtn = page.getByRole('button', { name: 'Start Real Project (Upload Counts)' });
    await expect(startBtn).toBeVisible();
    await startBtn.click();

    const modal = page.getByTestId('real-data-onboarding-modal');
    await expect(modal).toBeVisible();

    await modal.getByLabel('Project Title').fill('ACME Compound-X Bulk RNA-seq');
    await modal
      .getByLabel('Research Question')
      .fill(
        `Which genes shift under Compound-X? Contact ${piiEmail} key ${fakeApiKey} for details.`
      );

    // 2. Feed messy 520-gene CSV with zero-variance row, missing/NA cell, and unbalanced library sizes
    const textareas = modal.locator('textarea');
    await textareas.nth(0).fill(messy.countsCsv);
    await textareas.nth(1).fill(messy.metadataCsv);
    await modal.getByRole('button', { name: /Validate & Review Guardrails/i }).click();

    // Verify guardrails catch missing value, zero-variance gene, n=3 small-sample power, and library-size imbalance
    const modalTextMessy = await modal.innerText();
    expect(modalTextMessy).toMatch(/PyDESeq2 offline/i);
    expect(modalTextMessy).toMatch(/blocking validation errors/i);
    expect(modalTextMessy).toMatch(/missing\/non-numeric/i);
    expect(modalTextMessy).toMatch(/zero-variance/i);
    expect(modalTextMessy).toMatch(/small-sample detection power limit/i);
    expect(modalTextMessy).toMatch(/n=3 vs n=3/i);
    expect(modalTextMessy).toMatch(/library-size imbalance/i);
    await expect(modal.getByRole('button', { name: /Create Real Project & Run/i })).toBeDisabled();

    // Fix ONLY the single missing/NA cell -> clean upload
    await modal.getByRole('button', { name: /Back to Upload/i }).click();
    await modal.locator('textarea').nth(0).fill(clean.countsCsv);
    await modal.getByRole('button', { name: /Validate & Review Guardrails/i }).click();

    const createBtn = modal.getByRole('button', { name: /Create Real Project & Run/i });
    await expect(createBtn).toBeEnabled();

    // Capture API responses to verify real SHA-256 hashes, non-demo flag, and 520 DE rows
    const createProjectPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/projects') && res.request().method() === 'POST'
    );
    const pipelineRunPromise = page.waitForResponse(
      (res) => /\/api\/projects\/[^/]+\/pipelines\/run$/.test(res.url()) && res.request().method() === 'POST'
    );
    await createBtn.click();

    const createRes = await createProjectPromise;
    expect(createRes.status()).toBe(201);
    const { project: createdProject } = (await createRes.json()) as {
      project: { id: string; isDemoFixture: boolean };
    };
    expect(createdProject.isDemoFixture).toBe(false);

    const pipeRes = await pipelineRunPromise;
    expect(pipeRes.status()).toBe(201);
    const { project: afterRun } = (await pipeRes.json()) as {
      project: {
        id: string;
        isDemoFixture: boolean;
        datasets: Array<{ id: string; name: string; checksumSha256: string }>;
        degResults: Array<{ gene: string; log2FoldChange: number; padj: number; pValue: number; baseMean: number }>;
        nodes: Array<{ id: string; type: string; epistemic?: { status: string } }>;
      };
    };

    expect(afterRun.isDemoFixture).toBe(false);
    expect(afterRun.datasets.length).toBe(2);
    for (const ds of afterRun.datasets) {
      expect(ds.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(afterRun.degResults.length).toBe(520);
    for (const row of afterRun.degResults) {
      expect(Number.isFinite(row.log2FoldChange)).toBe(true);
      expect(Number.isFinite(row.padj)).toBe(true);
      expect(Number.isFinite(row.pValue)).toBe(true);
      expect(Number.isFinite(row.baseMean)).toBe(true);
    }
    expect(afterRun.nodes.some((n) => n.id === 'RES-QNT-R1')).toBe(true);

    // Step 3 confirmation displays explicit exploratory mode (since PyDESeq2 backend is offline in this env)
    await expect(modal.getByText(/ACME Compound-X Bulk RNA-seq/i)).toBeVisible();
    await expect(modal.getByText(/520 genes validated/i)).toBeVisible();
    await expect(modal.getByText(/SHA-256 provenance recorded/i)).toBeVisible();
    await expect(
      modal.getByText(/Exploratory local sensitivity check|FastAPI PyDESeq2/i)
    ).toBeVisible();

    // 4. Inspect Volcano, MA, PCA, Heatmap, and Pearson Matrix — zero NaN/Infinity & zero overlapping labels
    await modal.getByRole('button', { name: /Inspect Volcano \/ PCA \/ Multiverse/i }).click();
    await expect(modal).toBeHidden();

    // Demo sandbox banner must NOT show on a real non-demo project
    await expect(page.getByTestId('demo-sandbox-banner')).toBeHidden();

    const volcanoCanvas = page.locator('canvas[aria-label^="High-scale canvas volcano plot"]');
    await expect(volcanoCanvas).toBeVisible();
    await expect
      .poll(async () => volcanoCanvas.getAttribute('data-placed-labels'))
      .not.toBeNull();
    const volcanoLabels = JSON.parse(
      (await volcanoCanvas.getAttribute('data-placed-labels')) || '[]'
    ) as Array<{ gene: string; left: number; right: number; top: number; bottom: number }>;
    expect(volcanoLabels.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < volcanoLabels.length; i += 1) {
      for (let j = i + 1; j < volcanoLabels.length; j += 1) {
        const a = volcanoLabels[i];
        const b = volcanoLabels[j];
        expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top).toBe(
          false
        );
      }
    }

    await page.getByRole('tab', { name: 'Multivariate & QC' }).click();
    const maSvg = page.locator('svg[aria-label="MA plot of mean expression versus log2 fold change"]');
    const pcaSvg = page.locator('svg[aria-label="Sample PCA scatter plot"]');
    await expect(maSvg).toBeVisible();
    await expect(pcaSvg).toBeVisible();

    const visualsText = await page.locator('main, [role="tabpanel"], body').first().innerText();
    expect(visualsText).not.toMatch(/\bNaN\b|\bInfinity\b/);

    // Verify PCA labels have zero overlaps
    const pcaAudit = await pcaSvg.evaluate((svg) => {
      const pills = Array.from(svg.querySelectorAll<SVGGElement>('g[transform]'))
        .map((g) => {
          const text = g.querySelector('text')?.textContent?.trim() ?? '';
          const rect = g.querySelector('rect')?.getBoundingClientRect();
          if (!text || !rect) return null;
          return { id: text, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const overlaps: string[] = [];
      for (let i = 0; i < pills.length; i += 1) {
        for (let j = i + 1; j < pills.length; j += 1) {
          const a = pills[i];
          const b = pills[j];
          if (a.left < b.right - 0.5 && a.right - 0.5 > b.left && a.top < b.bottom - 0.5 && a.bottom - 0.5 > b.top) {
            overlaps.push(`${a.id}<->${b.id}`);
          }
        }
      }
      return { count: pills.length, overlaps };
    });
    expect(pcaAudit.count).toBe(6);
    expect(pcaAudit.overlaps).toEqual([]);

    // Verify Figure 6 Heatmap & Figure 7 Pearson Matrix render finite numeric cells
    const heatmapTable = page.locator('table', {
      has: page.locator('caption', { hasText: /row z-score heatmap/i }),
    });
    const corrTable = page.locator('table', {
      has: page.locator('caption', { hasText: /Pearson correlation matrix/i }),
    });
    await expect(heatmapTable).toBeVisible();
    await expect(corrTable).toBeVisible();
    const heatText = await heatmapTable.innerText();
    const corrText = await corrTable.innerText();
    expect(heatText).toMatch(/[+-]\d+\.\d/);
    expect(heatText).not.toMatch(/\bNaN\b|\bInfinity\b/);
    expect(corrText).toContain('1.00');
    expect(corrText).not.toMatch(/\bNaN\b|\bInfinity\b/);

    // 5. Edit one metadata condition (re-upload edited sample_metadata.csv) -> downstream results turn STALE
    const authHeader = createRes.request().headers()['authorization'];
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader) headers.Authorization = authHeader;
    const metaUpdateRes = await page.request.post(`/api/projects/${afterRun.id}/files`, {
      headers,
      data: {
        name: 'sample_metadata.csv',
        content: clean.editedMetadataCsv,
        description: 'Updated condition for ctrl_2 -> treated',
      },
    });
    expect(metaUpdateRes.status()).toBe(201);
    const metaUpdateJson = (await metaUpdateRes.json()) as {
      invalidationSummary?: string;
      project: { nodes: Array<{ id: string; type: string; epistemic?: { status: string; reason: string } }> };
    };
    expect(metaUpdateJson.invalidationSummary).toMatch(/STALE/i);
    const resNodeAfterMeta = metaUpdateJson.project.nodes.find((n) => n.id === 'RES-QNT-R1');
    expect(resNodeAfterMeta?.epistemic?.status).toBe('STALE');

    // Verify Evidence Graph UI reflects STALE status after reloading the project
    await page.reload({ waitUntil: 'load' });
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Evidence Graph"]')
      .click();
    const graphSvg = page.locator('svg[aria-label="Interactive Bio-Research OS Causal Evidence Graph"]');
    await expect(graphSvg).toBeVisible();
    await expect(graphSvg).toContainText('RES-QNT-R1');
    await expect(graphSvg).toContainText('STALE');

    // 6. Export RO-Crate 1.3 .zip and validate internally
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const reportDialog = page.getByRole('dialog', { name: /Semantic Export/i });
    await expect(reportDialog).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await reportDialog.getByRole('button', { name: /RO-Crate/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/_rocrate_1_3\.zip$/);
    const zipPath = await download.path();
    expect(zipPath).toBeTruthy();

    const fs = await import('node:fs');
    const zipBuf = fs.readFileSync(zipPath!);
    const zip = await JSZip.loadAsync(zipBuf);
    const metadataRaw = await zip.file('ro-crate-metadata.json')?.async('string');
    expect(metadataRaw).toBeTruthy();
    const metadata = JSON.parse(metadataRaw!) as {
      '@context': unknown[];
      '@graph': Array<Record<string, unknown>>;
    };
    const descriptor = metadata['@graph'].find((e) => e['@id'] === 'ro-crate-metadata.json');
    expect(descriptor).toBeTruthy();
    expect(JSON.stringify(descriptor?.conformsTo)).toContain('https://w3id.org/ro/crate/1.3');
    expect(JSON.stringify(metadata['@context'])).toContain('https://bioschemas.org/terms/ComputationalWorkflow');
    const root = metadata['@graph'].find((e) => e['@id'] === './');
    expect(root?.['bioos:roCrateVersion']).toBe('1.3');
    expect(String(root?.['bioos:ruoDisclaimer'] ?? '')).toMatch(/Research Use Only/i);
    expect(metadata['@graph'].some((e) => e['@id'] === '#minseqe-1.0-checklist')).toBe(true);
    const rawCountsEntity = metadata['@graph'].find((e) => e['@id'] === 'datasets/raw_counts.csv');
    expect(rawCountsEntity?.sha256).toMatch(/^[a-f0-9]{64}$/);

    // 7. Create read-only share snapshot & verify PII / API keys / private metadata stripped
    const snapResPromise = page.waitForResponse(
      (res) => /\/api\/projects\/[^/]+\/share-snapshots$/.test(res.url()) && res.request().method() === 'POST'
    );
    await reportDialog.getByRole('button', { name: 'Create Immutable Snapshot' }).click();
    const snapRes = await snapResPromise;
    expect(snapRes.status()).toBe(201);
    const { snapshot } = (await snapRes.json()) as { snapshot: { token: string } };
    expect(snapshot.token).toBeTruthy();

    const publicRes = await page.request.get(`/api/public/snapshots/${snapshot.token}`);
    expect(publicRes.status()).toBe(200);
    const publicText = await publicRes.text();
    const publicJson = JSON.parse(publicText) as {
      snapshot: {
        payload: Record<string, unknown>;
      };
    };
    expect(publicText).not.toContain(piiEmail);
    expect(publicText).not.toContain(fakeApiKey);
    expect(publicJson.snapshot.payload).not.toHaveProperty('collaborators');
    expect(publicJson.snapshot.payload).not.toHaveProperty('ownerId');
    expect(publicJson.snapshot.payload).not.toHaveProperty('inviteToken');
    expect(publicJson.snapshot.payload).not.toHaveProperty('chatHistory');
    expect(publicJson.snapshot.payload.rawReadsPreview).toBeUndefined();

    expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join('\n')}`).toEqual([]);
  });
});
