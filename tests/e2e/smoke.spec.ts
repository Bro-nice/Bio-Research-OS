import { expect, test } from '@playwright/test';

const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
] as const;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

function boxesOverlap(a: Box, b: Box, padding = 0): boolean {
  return (
    a.left < b.right + padding &&
    a.right + padding > b.left &&
    a.top < b.bottom + padding &&
    a.bottom + padding > b.top
  );
}

test.describe('Bio-Research OS Stabilization Smoke Suite', () => {
  test('1. App boots with zero console/network errors and shows build provenance in Command Search', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedResponses: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        failedResponses.push(`${res.status()} ${res.url()}`);
      }
    });
    page.on('requestfailed', (req) => {
      failedResponses.push(`FAILED ${req.url()}: ${req.failure()?.errorText ?? 'unknown'}`);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });

    await expect(
      page.getByRole('heading', { name: 'KRAS G12C Inhibitor Resistance in NSCLC' })
    ).toBeVisible();
    await expect(
      page.locator('aside[aria-label="Primary workspace navigation"] button[title="Compliance & Security"]')
    ).toBeVisible();

    // Wait briefly for initial bootstrap / SSE sync heartbeat to settle
    await expect(page.getByText('Sync:')).toBeVisible();

    // Open Command Palette (⌘K) and verify build provenance footer matches /health exactly
    const healthRes = await page.request.get('/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { buildSha: string };
    await page.locator('button[title="Command Palette (⌘K)"]').click();
    const provenance = page.getByTestId('build-provenance');
    await expect(provenance).toBeVisible();
    await expect(provenance).toContainText(`build ${healthJson.buildSha} ·`);
    await page.keyboard.press('Escape');

    expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([]);
    expect(pageErrors, `Page errors: ${pageErrors.join('\n')}`).toEqual([]);
    expect(failedResponses, `Failed HTTP requests: ${failedResponses.join('\n')}`).toEqual([]);
  });

  test('2. Sidebar label Compliance & Security never truncates or overlaps G C at 1440x900 and 1280x720', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'load' });
    await expect(
      page.locator('aside[aria-label="Primary workspace navigation"] button[title="Compliance & Security"]')
    ).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      const metrics = await page.evaluate(() => {
        const aside = document.querySelector<HTMLElement>(
          'aside[aria-label="Primary workspace navigation"]'
        );
        const btn = aside?.querySelector<HTMLButtonElement>('button[title="Compliance & Security"]');
        if (!aside || !btn) {
          return { found: false as const };
        }
        const spans = Array.from(btn.querySelectorAll<HTMLSpanElement>('span'));
        const labelSpan = spans.find((s) => s.textContent?.trim() === 'Compliance & Security');
        const shortcutSpan = spans.find((s) => s.textContent?.trim() === 'G C');
        if (!labelSpan || !shortcutSpan) {
          return { found: false as const };
        }
        const asideRect = aside.getBoundingClientRect();
        const labelRect = labelSpan.getBoundingClientRect();
        const shortcutRect = shortcutSpan.getBoundingClientRect();
        return {
          found: true as const,
          scrollWidth: Math.ceil(labelSpan.scrollWidth),
          clientWidth: Math.ceil(labelSpan.clientWidth),
          labelRight: labelRect.right,
          shortcutLeft: shortcutRect.left,
          shortcutRight: shortcutRect.right,
          asideRight: asideRect.right,
        };
      });

      expect(metrics.found, `Compliance button missing at ${vp.name}`).toBe(true);
      if (metrics.found) {
        expect(
          metrics.scrollWidth,
          `Sidebar label clipped at ${vp.name}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
        ).toBeLessThanOrEqual(metrics.clientWidth);
        expect(
          metrics.labelRight,
          `Sidebar label overlaps shortcut G C at ${vp.name}`
        ).toBeLessThanOrEqual(metrics.shortcutLeft);
        expect(
          metrics.shortcutRight,
          `Shortcut G C extends beyond sidebar right edge at ${vp.name}`
        ).toBeLessThanOrEqual(metrics.asideRight);
      }
    }
  });

  test('3. Evidence Graph filter mode dims text only without card background opacity bleed-through', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'load' });

    const healthPill = page.locator('button[title*="filter Evidence Graph"]');
    await expect(healthPill).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      await healthPill.click();
      await expect(
        page.locator('svg[aria-label="Interactive Bio-Research OS Causal Evidence Graph"]')
      ).toBeVisible();

      const filterBadge = page.getByRole('button', { name: /Filtering drifted\/broken/i });
      await expect(filterBadge).toBeVisible();

      const cardAudit = await page.evaluate(() => {
        const svg = document.querySelector<SVGSVGElement>(
          'svg[aria-label="Interactive Bio-Research OS Causal Evidence Graph"]'
        );
        if (!svg) return [];
        const nodeGroups = Array.from(svg.querySelectorAll<SVGGElement>('g[role="button"]'));
        return nodeGroups
          .map((nodeGroup) => {
            const rect = nodeGroup.querySelector<SVGRectElement>('rect');
            if (!rect) return null;
            const rectStyle = window.getComputedStyle(rect);
            let ancestorHasOpacity = false;
            let cur: Element | null = rect.parentElement;
            while (cur && cur !== svg) {
              const op = parseFloat(window.getComputedStyle(cur).opacity || '1');
              if (op < 0.99) ancestorHasOpacity = true;
              cur = cur.parentElement;
            }
            const siblingTextGroup = nodeGroup.querySelector<SVGGElement>('g');
            const textGroupOpacity = siblingTextGroup
              ? parseFloat(window.getComputedStyle(siblingTextGroup).opacity || '1')
              : 1;
            return {
              fill: rectStyle.fill,
              fillOpacity: parseFloat(rectStyle.fillOpacity || '1'),
              rectOpacity: parseFloat(rectStyle.opacity || '1'),
              ancestorHasOpacity,
              textGroupOpacity,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
      });

      expect(cardAudit.length, `Expected Evidence Graph node cards at ${vp.name}`).toBeGreaterThanOrEqual(6);
      for (const card of cardAudit) {
        expect(card.fill).not.toBe('none');
        expect(card.fill).not.toBe('rgba(0, 0, 0, 0)');
        expect(card.fillOpacity, `Card background became transparent at ${vp.name}`).toBe(1);
        expect(card.rectOpacity, `Card rect opacity dropped at ${vp.name}`).toBe(1);
        expect(
          card.ancestorHasOpacity,
          `Ancestor <g> dimmed whole card surface at ${vp.name}`
        ).toBe(false);
        expect(card.textGroupOpacity, `Text group used low parent opacity at ${vp.name}`).toBe(1);
      }

      const emptyBanner = page.getByText(/0 drifted or broken nodes/i);
      const hasEmptyBanner = await emptyBanner.isVisible().catch(() => false);
      if (hasEmptyBanner) {
        await expect(emptyBanner).toContainText(/all \d+ nodes are valid/i);
      }

      await filterBadge.click();
      await expect(filterBadge).toBeHidden();
    }
  });

  test('4. Figure 5 PCA SVG sample labels have zero overlaps and stay inside plot bounds', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'load' });
    const visualsBtn = page.locator(
      'aside[aria-label="Primary workspace navigation"] button[title="Visuals"]'
    );
    await expect(visualsBtn).toBeVisible();
    await visualsBtn.click();

    const multivariateTab = page.getByRole('tab', { name: 'Multivariate & QC' });
    await expect(multivariateTab).toBeVisible();
    await multivariateTab.click();

    const pcaSvg = page.locator('svg[aria-label="Sample PCA scatter plot"]');
    await expect(pcaSvg).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      const pcaBoxes = await page.evaluate(() => {
        const svg = document.querySelector<SVGSVGElement>('svg[aria-label="Sample PCA scatter plot"]');
        if (!svg) return null;

        const allRects = Array.from(svg.querySelectorAll<SVGRectElement>('rect'));
        const frameRectEl = allRects.find((r) => r.getAttribute('fill') === 'none');
        if (!frameRectEl) return null;

        const toBox = (el: Element): Box => {
          const r = el.getBoundingClientRect();
          return {
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        };

        const frame = toBox(frameRectEl);
        const dots = Array.from(svg.querySelectorAll<SVGCircleElement>('circle')).map(toBox);

        const pillGroups = Array.from(svg.querySelectorAll<SVGGElement>('g[transform]'));
        const pills = pillGroups
          .map((g) => {
            const textEl = g.querySelector('text');
            const text = textEl?.textContent?.trim() ?? '';
            const bgRect = g.querySelector('rect');
            if (!text || !textEl || !bgRect) return null;
            return {
              id: text,
              box: toBox(bgRect),
              textBox: toBox(textEl),
            };
          })
          .filter((item): item is { id: string; box: Box; textBox: Box } => item !== null);

        return { frame, dots, pills };
      });

      expect(pcaBoxes, `PCA SVG geometry missing at ${vp.name}`).not.toBeNull();
      if (pcaBoxes) {
        expect(pcaBoxes.pills.map((p) => p.id).sort()).toEqual([
          'ctrl_1',
          'ctrl_2',
          'ctrl_3',
          'trt_1',
          'trt_2',
          'trt_3',
        ]);

        for (let i = 0; i < pcaBoxes.pills.length; i++) {
          const p = pcaBoxes.pills[i];
          expect(
            p.box.left,
            `${p.id} clipped left frame at ${vp.name}`
          ).toBeGreaterThanOrEqual(pcaBoxes.frame.left - 0.5);
          expect(
            p.box.right,
            `${p.id} clipped right frame at ${vp.name}`
          ).toBeLessThanOrEqual(pcaBoxes.frame.right + 0.5);
          expect(
            p.box.top,
            `${p.id} clipped top frame at ${vp.name}`
          ).toBeGreaterThanOrEqual(pcaBoxes.frame.top - 0.5);
          expect(
            p.box.bottom,
            `${p.id} clipped bottom frame at ${vp.name}`
          ).toBeLessThanOrEqual(pcaBoxes.frame.bottom + 0.5);

          for (let j = i + 1; j < pcaBoxes.pills.length; j++) {
            const q = pcaBoxes.pills[j];
            expect(
              boxesOverlap(p.box, q.box, -0.5),
              `PCA pill overlap at ${vp.name} between ${p.id} and ${q.id}`
            ).toBe(false);
            expect(
              boxesOverlap(p.textBox, q.textBox, -0.5),
              `PCA SVG text overlap at ${vp.name} between ${p.id} and ${q.id}`
            ).toBe(false);
          }

          for (let d = 0; d < pcaBoxes.dots.length; d++) {
            expect(
              boxesOverlap(p.box, pcaBoxes.dots[d], -0.5),
              `PCA label ${p.id} overlaps dot #${d} at ${vp.name}`
            ).toBe(false);
          }
        }
      }

      const pcaTickCount = await pcaSvg.locator('text').evaluateAll((nodes) =>
        nodes.filter((n) => /^-?\d+(\.\d+)?$/.test((n.textContent ?? '').trim())).length
      );
      expect(pcaTickCount, `Expected numeric PC1/PC2 ticks at ${vp.name}`).toBeGreaterThanOrEqual(6);
    }
  });

  test('5. Notebook distinguishes pre-computed snapshot and transitions cleanly on Run Cell', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    const nbBtn = page.locator(
      'aside[aria-label="Primary workspace navigation"] button[title="Notebook"]'
    );
    await expect(nbBtn).toBeVisible();
    await nbBtn.click();

    await expect(page.getByRole('heading', { name: 'Executable Notebook' })).toBeVisible();

    const firstCell = page.locator('article').first();
    await expect(firstCell).toContainText('PRE-COMPUTED SNAPSHOT');

    const runButton = firstCell.getByRole('button', { name: 'Run Cell' });
    await expect(runButton).toBeEnabled();
    await runButton.click();

    await expect(firstCell).not.toContainText('PRE-COMPUTED SNAPSHOT', { timeout: 48_000 });

    const finalBadgeText = await firstCell.innerText();
    const isLiveVerified = finalBadgeText.includes('LIVE EXECUTED (SHA-256 verified)');
    const isExplicitError = finalBadgeText.includes('EXECUTION ERROR');
    expect(
      isLiveVerified || isExplicitError,
      `Expected LIVE EXECUTED (SHA-256 verified) or EXECUTION ERROR after Run Cell, got:\n${finalBadgeText}`
    ).toBe(true);

    if (isLiveVerified) {
      expect(finalBadgeText).toMatch(/sha:[a-f0-9]+/i);
    }
  });

  test('6. Zero horizontal page overflow at 375px, 768px, 1280px, and 1440px', async ({ page }) => {
    const widths = [375, 768, 1280, 1440];
    await page.goto('/', { waitUntil: 'load' });
    await expect(
      page.getByRole('heading', { name: 'KRAS G12C Inhibitor Resistance in NSCLC' })
    ).toBeVisible();

    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `Horizontal overflow of ${overflow}px at width ${width}px`).toBeLessThanOrEqual(1);
    }
  });

  test('7. Co-Pilot drawer docks below header bar and dismisses with Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('header').first()).toBeVisible();

    await page.keyboard.press('Control+/');
    const drawer = page.locator('aside[aria-label="Bio-Research Co-Pilot"]');
    await expect(drawer).toBeVisible();

    const geometry = await page.evaluate(() => {
      const header = document.querySelector('header')?.getBoundingClientRect();
      const panel = document
        .querySelector('aside[aria-label="Bio-Research Co-Pilot"]')
        ?.getBoundingClientRect();
      return {
        headerBottom: header?.bottom ?? 0,
        drawerTop: panel?.top ?? 0,
      };
    });
    expect(
      geometry.drawerTop,
      `Co-Pilot drawer overlaps header (${geometry.drawerTop} < ${geometry.headerBottom})`
    ).toBeGreaterThanOrEqual(geometry.headerBottom - 1);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('8. Manuscript Volcano Y-axis label and semantic table markup render cleanly', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });

    const volcanoSvg = page.locator('svg[aria-label="Synchronized volcano plot"]');
    await expect(volcanoSvg).toBeVisible();
    await expect(volcanoSvg).toContainText(/-log10\((padj|p)\)/);

    const hasCaptionAndScopes = await page.evaluate(() => {
      const table = document.querySelector('table');
      if (!table) return false;
      const caption = table.querySelector('caption');
      const colTh = table.querySelector('thead th[scope="col"]');
      const rowTh = table.querySelector('tbody th[scope="row"]');
      return Boolean(caption && colTh && rowTh);
    });
    expect(hasCaptionAndScopes).toBe(true);
  });

  test('9. Phase 8 safeguards: demo sandbox banner, format tiers, community plugin freeze, and Pyodide upgrade path', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });

    const demoBanner = page.getByTestId('demo-sandbox-banner');
    await expect(demoBanner).toBeVisible();
    await expect(demoBanner).toContainText('SYNTHETIC DEMO FIXTURE');
    await expect(
      demoBanner.getByRole('button', { name: 'Start Real Project (Upload Counts)' })
    ).toBeVisible();

    // Datasets format tiers
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Datasets"]')
      .click();
    const formatTiers = page.getByTestId('dataset-format-tiers');
    await expect(formatTiers).toBeVisible();
    await expect(formatTiers).toContainText('Primary / Verified');
    await expect(formatTiers).toContainText('Preview / Header-Only');

    // Marketplace community plugin freeze
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Plugins"]')
      .click();
    await expect(page.getByTestId('community-plugins-frozen-banner')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Publish Custom Widget' })
    ).toBeDisabled();

    // Notebook Pyodide upgrade path doc
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Notebook"]')
      .click();
    await expect(page.getByTestId('pyodide-upgrade-path')).toBeVisible();
  });

  test('10. Phase 10 UI polish: Volcano label clearance, MA nice ticks, balanced Pipelines guardrails, and Top Loci Status padding', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'load' });
    await expect(page.locator('table').first()).toBeVisible();

    // Manuscript Top Regulated Loci Status column has >= 12px right padding (pr-3)
    const statusPadding = await page.evaluate(() => {
      const table = document.querySelector('table');
      if (!table) return null;
      const th = Array.from(table.querySelectorAll('thead th')).find(
        (el) => el.textContent?.trim() === 'Status'
      );
      const td = table.querySelector('tbody tr td:last-child');
      if (!th || !td) return null;
      return {
        thPadRight: parseFloat(window.getComputedStyle(th).paddingRight || '0'),
        tdPadRight: parseFloat(window.getComputedStyle(td).paddingRight || '0'),
      };
    });
    expect(statusPadding).not.toBeNull();
    expect(statusPadding!.thPadRight).toBeGreaterThanOrEqual(12);
    expect(statusPadding!.tdPadRight).toBeGreaterThanOrEqual(12);

    // Pipelines Pre-flight guardrail grid has zero orphan space
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Pipelines"]')
      .click();
    const guardrailSection = page.locator('section[aria-label="Pre-flight statistical guardrails"]');
    await expect(guardrailSection).toBeVisible();
    const gridMetrics = await guardrailSection.evaluate((section) => {
      const cards = Array.from(
        section.querySelectorAll<HTMLElement>('[data-testid="preflight-guardrail-card"]')
      );
      const grid = cards[0]?.parentElement;
      if (!grid || cards.length === 0) return null;
      const gridRect = grid.getBoundingClientRect();
      const rows = new Map<number, DOMRect[]>();
      for (const c of cards) {
        const r = c.getBoundingClientRect();
        const key = Math.round(r.top);
        const list = rows.get(key) ?? [];
        list.push(r);
        rows.set(key, list);
      }
      const rowSummaries = Array.from(rows.values()).map((rects) => ({
        count: rects.length,
        minLeft: Math.min(...rects.map((r) => r.left)),
        maxRight: Math.max(...rects.map((r) => r.right)),
      }));
      return {
        cardCount: cards.length,
        gridLeft: gridRect.left,
        gridRight: gridRect.right,
        rowSummaries,
      };
    });
    expect(gridMetrics).not.toBeNull();
    expect(gridMetrics!.cardCount).toBeGreaterThanOrEqual(1);
    for (const row of gridMetrics!.rowSummaries) {
      expect(
        gridMetrics!.gridRight - row.maxRight,
        `Orphan space on Pipelines guardrail row (${row.count} cards)`
      ).toBeLessThanOrEqual(2);
    }

    // Visuals: Figure 1 Volcano zero overlapping label boxes at 1440x900 and 1280x720
    await page
      .locator('aside[aria-label="Primary workspace navigation"] button[title="Visuals"]')
      .click();
    const volcanoCanvas = page.locator('canvas[aria-label^="High-scale canvas volcano plot"]');
    await expect(volcanoCanvas).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expect
        .poll(async () => volcanoCanvas.getAttribute('data-placed-labels'))
        .not.toBeNull();
      const rawLabels = await volcanoCanvas.getAttribute('data-placed-labels');
      const labels = JSON.parse(rawLabels || '[]') as Array<{
        gene: string;
        left: number;
        right: number;
        top: number;
        bottom: number;
      }>;
      expect(labels.length, `Expected placed Volcano labels at ${vp.name}`).toBeGreaterThanOrEqual(4);
      for (let i = 0; i < labels.length; i += 1) {
        for (let j = i + 1; j < labels.length; j += 1) {
          const a = labels[i];
          const b = labels[j];
          const overlaps =
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          expect(
            overlaps,
            `Volcano label overlap at ${vp.name} between ${a.gene} and ${b.gene}`
          ).toBe(false);
        }
      }
    }

    // Figure 4 MA Plot X-axis uses deterministic nice-number ticks
    const multivariateTab = page.getByRole('tab', { name: 'Multivariate & QC' });
    await multivariateTab.click();
    const maSvg = page.locator('svg[aria-label="MA plot of mean expression versus log2 fold change"]');
    await expect(maSvg).toBeVisible();
    const xTickLabels = await maSvg.locator('text').evaluateAll((nodes) => {
      const svgRect = nodes[0]?.closest('svg')?.getBoundingClientRect();
      if (!svgRect) return [];
      return nodes
        .filter((n) => {
          const r = n.getBoundingClientRect();
          const txt = (n.textContent ?? '').trim();
          return (
            /^\d+(\.\d+)?$/.test(txt) &&
            r.top > svgRect.top + svgRect.height * 0.72 &&
            r.bottom < svgRect.bottom - 14
          );
        })
        .map((n) => Number((n.textContent ?? '').trim()));
    });
    expect(xTickLabels.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < xTickLabels.length; i += 1) {
      const step = Number((xTickLabels[i] - xTickLabels[i - 1]).toFixed(4));
      expect([0.25, 0.5, 1, 2, 5], `Non-nice MA X-axis step: ${step} (${xTickLabels.join(', ')})`).toContain(
        step
      );
    }
  });
});
