import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { DifferentialExpressionRow, StatisticalMethod } from '../lib/types';

interface CanvasVolcanoPlotProps {
  degRows: DifferentialExpressionRow[];
  activeMethod: StatisticalMethod;
  lfcLine: number;
  alphaLine: number;
  selectedGene?: string | null;
  onInspectGene: (gene: string) => void;
}

interface PlotPoint {
  row: DifferentialExpressionRow;
  pVal: number;
  reg: 'Up' | 'Down' | 'NS';
  negLogP: number;
  sx: number;
  sy: number;
  isSelected: boolean;
}

interface ViewTransform {
  scale: number;
  panX: number;
  panY: number;
}

const PAD_L = 56;
const PAD_R = 24;
const PAD_T = 22;
const PAD_B = 46;
const LOGICAL_H = 360;
const GRID_CELL = 14;

function cssVar(style: CSSStyleDeclaration, name: string, fallback: string): string {
  const value = style.getPropertyValue(name).trim();
  return value || fallback;
}

function classifyLive(lfc: number, pVal: number, lfcCutoff: number, alphaCutoff: number): 'Up' | 'Down' | 'NS' {
  if (pVal <= alphaCutoff && lfc >= lfcCutoff) return 'Up';
  if (pVal <= alphaCutoff && lfc <= -lfcCutoff) return 'Down';
  return 'NS';
}

function clampPan(pan: number, plotSpan: number, scale: number): number {
  const limit = Math.max(plotSpan * 0.6, (plotSpan * (scale - 1)) / 2 + plotSpan * 0.35);
  return Math.max(-limit, Math.min(limit, pan));
}

export function CanvasVolcanoPlot({
  degRows,
  activeMethod,
  lfcLine,
  alphaLine,
  selectedGene,
  onInspectGene,
}: CanvasVolcanoPlotProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(760);
  const [themeRev, setThemeRev] = useState(0);
  const [transform, setTransform] = useState<ViewTransform>({ scale: 1, panX: 0, panY: 0 });
  const [hoverPt, setHoverPt] = useState<PlotPoint | null>(null);
  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; origPanX: number; origPanY: number }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origPanX: 0,
    origPanY: 0,
  });

  const getPVal = (row: DifferentialExpressionRow) =>
    activeMethod === 'wilcoxon_ranksum' ? (row.wilcoxonPValue ?? row.padj) : row.padj;

  // Track responsive container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 120) setContainerWidth(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Repaint cleanly when Vellum/Graphite theme flips
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeRev((r) => r + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const geometry = useMemo(() => {
    const w = Math.max(320, containerWidth);
    const h = LOGICAL_H;
    const plotW = w - PAD_L - PAD_R;
    const plotH = h - PAD_T - PAD_B;
    const maxAbsX = Math.max(
      2.5,
      Math.ceil(Math.max(...degRows.map((d) => Math.abs(d.log2FoldChange)), 2) * 1.15)
    );
    const negLogP = (p: number) => Math.min(30, -Math.log10(Math.max(1e-30, p)));
    const rawMaxY = Math.max(...degRows.map((d) => negLogP(getPVal(d))), 3);
    const maxY = Math.max(4, Math.ceil(rawMaxY * 1.12));

    const centerX = PAD_L + plotW / 2;
    const centerY = PAD_T + plotH / 2;

    const toScreenX = (lfc: number) => {
      const base = PAD_L + ((lfc + maxAbsX) / (2 * maxAbsX)) * plotW;
      return centerX + (base - centerX) * transform.scale + transform.panX;
    };
    const toScreenY = (nlp: number) => {
      const base = PAD_T + plotH - (nlp / maxY) * plotH;
      return centerY + (base - centerY) * transform.scale + transform.panY;
    };

    const tickStep = maxY > 14 ? 4 : maxY > 8 ? 2 : 1;
    const yTicks: number[] = [];
    for (let t = 0; t <= maxY; t += tickStep) yTicks.push(t);

    let upCount = 0;
    let downCount = 0;
    let nsCount = 0;

    const points: PlotPoint[] = degRows.map((row) => {
      const pVal = getPVal(row);
      const nlp = negLogP(pVal);
      const reg = classifyLive(row.log2FoldChange, pVal, lfcLine, alphaLine);
      if (reg === 'Up') upCount += 1;
      else if (reg === 'Down') downCount += 1;
      else nsCount += 1;
      return {
        row,
        pVal,
        reg,
        negLogP: nlp,
        sx: toScreenX(row.log2FoldChange),
        sy: toScreenY(nlp),
        isSelected: selectedGene === row.gene,
      };
    });

    // O(1) spatial hash grid for fast hover/click even at 50k+ genes
    const grid = new Map<string, PlotPoint[]>();
    for (const pt of points) {
      if (pt.sx < PAD_L - 8 || pt.sx > PAD_L + plotW + 8 || pt.sy < PAD_T - 8 || pt.sy > PAD_T + plotH + 8) {
        continue;
      }
      const gx = Math.floor(pt.sx / GRID_CELL);
      const gy = Math.floor(pt.sy / GRID_CELL);
      const key = `${gx}:${gy}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(pt);
      else grid.set(key, [pt]);
    }

    return {
      w,
      h,
      plotW,
      plotH,
      maxAbsX,
      maxY,
      yTicks,
      toScreenX,
      toScreenY,
      points,
      grid,
      upCount,
      downCount,
      nsCount,
    };
  }, [degRows, activeMethod, lfcLine, alphaLine, selectedGene, containerWidth, transform]);

  // Paint high-DPI canvas frame
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || degRows.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(geometry.w * dpr);
    canvas.height = Math.round(geometry.h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const style = getComputedStyle(document.documentElement);
    const bgElevated = cssVar(style, '--bg-elevated', '#FFFFFF');
    const chartGrid = cssVar(style, '--chart-grid', '#E6E4DD');
    const borderStrong = cssVar(style, '--border-strong', '#CFCBC1');
    const inkPrimary = cssVar(style, '--ink-primary', '#16181A');
    const inkSecondary = cssVar(style, '--ink-secondary', '#4B5056');
    const inkMuted = cssVar(style, '--ink-muted', '#6F757C');
    const validColor = cssVar(style, '--status-valid', '#0D6E62');
    const staleColor = cssVar(style, '--status-stale', '#B45309');
    const neutralColor = cssVar(style, '--chart-neutral', '#94A3B8');
    const accentColor = cssVar(style, '--accent-focus', '#0D6E62');

    ctx.clearRect(0, 0, geometry.w, geometry.h);
    ctx.fillStyle = bgElevated;
    ctx.fillRect(0, 0, geometry.w, geometry.h);

    // Clip region for grid & points inside plot frame
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD_L, PAD_T, geometry.plotW, geometry.plotH);
    ctx.clip();

    // Horizontal gridlines
    ctx.strokeStyle = chartGrid;
    ctx.lineWidth = 1;
    for (const t of geometry.yTicks) {
      const y = geometry.toScreenY(t);
      ctx.beginPath();
      ctx.moveTo(PAD_L, y);
      ctx.lineTo(PAD_L + geometry.plotW, y);
      ctx.stroke();
    }

    // Vertical gridlines
    const xStep = geometry.maxAbsX > 5 ? 2 : 1;
    for (let t = -Math.floor(geometry.maxAbsX); t <= Math.floor(geometry.maxAbsX); t += xStep) {
      const x = geometry.toScreenX(t);
      ctx.strokeStyle = t === 0 ? borderStrong : chartGrid;
      ctx.beginPath();
      ctx.moveTo(x, PAD_T);
      ctx.lineTo(x, PAD_T + geometry.plotH);
      ctx.stroke();
    }

    // Dynamic threshold lines (|log2FC| and FDR/alpha)
    ctx.setLineDash([4, 3]);
    ctx.globalAlpha = 0.72;
    ctx.strokeStyle = staleColor;
    const leftLfcX = geometry.toScreenX(-lfcLine);
    ctx.beginPath();
    ctx.moveTo(leftLfcX, PAD_T);
    ctx.lineTo(leftLfcX, PAD_T + geometry.plotH);
    ctx.stroke();

    ctx.strokeStyle = validColor;
    const rightLfcX = geometry.toScreenX(lfcLine);
    ctx.beginPath();
    ctx.moveTo(rightLfcX, PAD_T);
    ctx.lineTo(rightLfcX, PAD_T + geometry.plotH);
    ctx.stroke();

    const fdrY = geometry.toScreenY(-Math.log10(alphaLine));
    ctx.strokeStyle = borderStrong;
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_L, fdrY);
    ctx.lineTo(PAD_L + geometry.plotW, fdrY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Hover crosshair
    if (hoverPt) {
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 0.85;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.moveTo(hoverPt.sx, PAD_T);
      ctx.lineTo(hoverPt.sx, PAD_T + geometry.plotH);
      ctx.moveTo(PAD_L, hoverPt.sy);
      ctx.lineTo(PAD_L + geometry.plotW, hoverPt.sy);
      ctx.stroke();
      ctx.restore();
    }

    // Draw NS points first so significant genes stay crisp on top
    const pointRadiusNS = geometry.points.length > 5000 ? 1.8 : 3.2;
    ctx.fillStyle = neutralColor;
    ctx.globalAlpha = geometry.points.length > 5000 ? 0.35 : 0.5;
    for (const pt of geometry.points) {
      if (pt.reg !== 'NS' || pt.isSelected) continue;
      if (pt.sx < PAD_L - 8 || pt.sx > PAD_L + geometry.plotW + 8 || pt.sy < PAD_T - 8 || pt.sy > PAD_T + geometry.plotH + 8) {
        continue;
      }
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, pointRadiusNS, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw Up / Down / Selected points using live threshold classification
    ctx.globalAlpha = 0.94;
    for (const pt of geometry.points) {
      if (pt.reg === 'NS' && !pt.isSelected) continue;
      const r = pt.isSelected ? 7 : hoverPt?.row.gene === pt.row.gene ? 6.5 : 4.8;
      ctx.fillStyle = pt.reg === 'Up' ? validColor : pt.reg === 'Down' ? staleColor : neutralColor;
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = pt.isSelected ? 2 : 0.9;
      ctx.strokeStyle = pt.isSelected ? inkPrimary : bgElevated;
      ctx.stroke();
    }

    // Collision-free halo-outlined gene labels with threshold-line clearance
    const placedBoxes: Array<{ gene: string; left: number; right: number; top: number; bottom: number }> = [];
    const labelPadX = 10;
    const labelPadY = 7;
    const labelCandidates = [...geometry.points]
      .sort(
        (a, b) =>
          (b.isSelected ? 1 : 0) - (a.isSelected ? 1 : 0) ||
          (b.reg !== 'NS' ? 1 : 0) - (a.reg !== 'NS' ? 1 : 0) ||
          Math.abs(b.row.log2FoldChange) - Math.abs(a.row.log2FoldChange)
      )
      .slice(0, 60);

    const geneOffsets: Record<string, Array<{ dx: number; dy: number }>> = {
      VEGFA: [
        { dx: 20, dy: -18 },
        { dx: 0, dy: -22 },
        { dx: 28, dy: 18 },
      ],
      CDK4: [
        { dx: -20, dy: 20 },
        { dx: -28, dy: -16 },
        { dx: 0, dy: 26 },
      ],
      CCND1: [
        { dx: -16, dy: -18 },
        { dx: -24, dy: 18 },
        { dx: 0, dy: 22 },
      ],
      MYC: [
        { dx: 24, dy: -12 },
        { dx: 0, dy: -22 },
        { dx: 20, dy: 18 },
      ],
      PTEN: [
        { dx: -28, dy: -12 },
        { dx: -30, dy: 16 },
        { dx: -18, dy: -20 },
      ],
    };

    const crossesThreshold = (left: number, right: number) =>
      [leftLfcX, rightLfcX].some((tx) => tx >= left - 4 && tx <= right + 4);

    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const pt of labelCandidates) {
      if (pt.reg === 'NS' && !pt.isSelected) continue;
      const textW = Math.max(24, ctx.measureText(pt.row.gene).width);
      const halfW = textW / 2 + 4;
      const textH = 12;

      const baseOffsets = [
        { dx: 0, dy: -13 },
        { dx: 0, dy: 19 },
        { dx: -Math.max(24, halfW * 0.8), dy: -16 },
        { dx: Math.max(24, halfW * 0.8), dy: -16 },
        { dx: -Math.max(28, halfW * 0.95), dy: 18 },
        { dx: Math.max(28, halfW * 0.95), dy: 18 },
        { dx: 0, dy: -30 },
        { dx: 0, dy: 34 },
        { dx: -Math.max(40, halfW + 14), dy: 4 },
        { dx: Math.max(40, halfW + 14), dy: 4 },
        { dx: -Math.max(36, halfW + 10), dy: -28 },
        { dx: Math.max(36, halfW + 10), dy: -28 },
        { dx: -Math.max(36, halfW + 10), dy: 32 },
        { dx: Math.max(36, halfW + 10), dy: 32 },
      ];
      const candidates = [...(geneOffsets[pt.row.gene] ?? []), ...baseOffsets].map((o) => ({
        x: pt.sx + o.dx,
        y: pt.sy + o.dy,
        dist: Math.hypot(o.dx, o.dy),
      }));

      const makeBox = (cx: number, cy: number) => ({
        gene: pt.row.gene,
        left: cx - halfW,
        right: cx + halfW,
        top: cy - textH,
        bottom: cy + 3,
      });

      const inBounds = (box: { left: number; right: number; top: number; bottom: number }) =>
        box.top >= PAD_T + 3 &&
        box.bottom <= PAD_T + geometry.plotH - 3 &&
        box.left >= PAD_L + 3 &&
        box.right <= PAD_L + geometry.plotW - 3;

      const collides = (box: { left: number; right: number; top: number; bottom: number }) =>
        placedBoxes.some(
          (p) =>
            box.left < p.right + labelPadX &&
            box.right + labelPadX > p.left &&
            box.top < p.bottom + labelPadY &&
            box.bottom + labelPadY > p.top
        );

      const fit =
        candidates.find((c) => {
          const box = makeBox(c.x, c.y);
          return inBounds(box) && !collides(box) && !crossesThreshold(box.left, box.right);
        }) ??
        candidates.find((c) => {
          const box = makeBox(c.x, c.y);
          return inBounds(box) && !collides(box);
        });

      if (!fit) continue;
      placedBoxes.push(makeBox(fit.x, fit.y));
      if (fit.dist > 19) {
        ctx.save();
        ctx.strokeStyle = borderStrong;
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(pt.sx, pt.sy);
        ctx.lineTo(fit.x, fit.y - 3);
        ctx.stroke();
        ctx.restore();
      }
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = bgElevated;
      ctx.strokeText(pt.row.gene, fit.x, fit.y);
      ctx.fillStyle = inkPrimary;
      ctx.fillText(pt.row.gene, fit.x, fit.y);
    }
    canvas.dataset.placedLabels = JSON.stringify(
      placedBoxes.map((b) => ({
        gene: b.gene,
        left: Number(b.left.toFixed(1)),
        right: Number(b.right.toFixed(1)),
        top: Number(b.top.toFixed(1)),
        bottom: Number(b.bottom.toFixed(1)),
      }))
    );

    // Threshold label
    ctx.font = '400 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillStyle = inkMuted;
    ctx.fillText(
      activeMethod === 'wilcoxon_ranksum' ? `p = ${alphaLine.toFixed(2)}` : `padj = ${alphaLine.toFixed(2)}`,
      PAD_L + geometry.plotW - 6,
      Math.max(PAD_T + 12, fdrY - 5)
    );

    ctx.restore();

    // Axes frame
    ctx.strokeStyle = borderStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_L, PAD_T);
    ctx.lineTo(PAD_L, PAD_T + geometry.plotH);
    ctx.lineTo(PAD_L + geometry.plotW, PAD_T + geometry.plotH);
    ctx.stroke();

    // Axis ticks
    ctx.fillStyle = inkMuted;
    ctx.font = '400 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const t of geometry.yTicks) {
      const y = geometry.toScreenY(t);
      if (y >= PAD_T && y <= PAD_T + geometry.plotH) {
        ctx.fillText(String(t), PAD_L - 8, y);
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = -Math.floor(geometry.maxAbsX); t <= Math.floor(geometry.maxAbsX); t += xStep) {
      const x = geometry.toScreenX(t);
      if (x >= PAD_L && x <= PAD_L + geometry.plotW) {
        ctx.fillText(String(t), x, PAD_T + geometry.plotH + 6);
      }
    }

    // Axis labels
    ctx.fillStyle = inkSecondary;
    ctx.font = '400 12px "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('log2 Fold Change (Treated / Control)', PAD_L + geometry.plotW / 2, geometry.h - 20);

    ctx.save();
    ctx.translate(16, PAD_T + geometry.plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      activeMethod === 'wilcoxon_ranksum' ? '−log10 (exact Wilcoxon p · exploratory)' : '−log10 (BH padj · exploratory)',
      0,
      0
    );
    ctx.restore();
  }, [geometry, degRows.length, lfcLine, alphaLine, hoverPt, activeMethod, themeRev]);

  const findNearestPoint = (mx: number, my: number): PlotPoint | null => {
    const gx = Math.floor(mx / GRID_CELL);
    const gy = Math.floor(my / GRID_CELL);
    let best: PlotPoint | null = null;
    let bestDistSq = 12 * 12;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = geometry.grid.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const pt of bucket) {
          const ddx = pt.sx - mx;
          const ddy = pt.sy - my;
          const distSq = ddx * ddx + ddy * ddy;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = pt;
          }
        }
      }
    }
    return best;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (dragRef.current.active) {
      const dx = mx - dragRef.current.startX;
      const dy = my - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
      setTransform((prev) => ({
        ...prev,
        panX: clampPan(dragRef.current.origPanX + dx, geometry.plotW, prev.scale),
        panY: clampPan(dragRef.current.origPanY + dy, geometry.plotH, prev.scale),
      }));
      return;
    }

    setHoverPt(findNearestPoint(mx, my));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX - rect.left,
      startY: e.clientY - rect.top,
      origPanX: transform.panX,
      origPanY: transform.panY,
    };
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (!wasMoved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const pt = findNearestPoint(e.clientX - rect.left, e.clientY - rect.top);
      if (pt) onInspectGene(pt.row.gene);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const centerX = PAD_L + geometry.plotW / 2;
      const centerY = PAD_T + geometry.plotH / 2;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;

      setTransform((prev) => {
        const nextScale = Math.max(0.75, Math.min(8, prev.scale * factor));
        const ratio = nextScale / prev.scale;
        const rawPanX = mx - centerX - (mx - centerX - prev.panX) * ratio;
        const rawPanY = my - centerY - (my - centerY - prev.panY) * ratio;
        return {
          scale: nextScale,
          panX: clampPan(rawPanX, geometry.plotW, nextScale),
          panY: clampPan(rawPanY, geometry.plotH, nextScale),
        };
      });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [geometry.plotW, geometry.plotH]);

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `volcano_${activeMethod}_lfc${lfcLine.toFixed(1)}.png`;
    a.click();
  };

  const isTransformed = transform.scale !== 1 || transform.panX !== 0 || transform.panY !== 0;

  if (degRows.length === 0) {
    return (
      <div className="py-16 border border-dashed border-[var(--border-hairline)] rounded-[2px] text-center text-[13px] text-[var(--ink-muted)]">
        No differential expression loci loaded for plotting.
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full select-none">
      <canvas
        ref={canvasRef}
        style={{ width: `${geometry.w}px`, height: `${geometry.h}px` }}
        className={`block w-full ${hoverPt ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'}`}
        aria-label={`High-scale canvas volcano plot of ${degRows.length} genes`}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => setTransform({ scale: 1, panX: 0, panY: 0 })}
        onPointerLeave={() => {
          dragRef.current.active = false;
          setHoverPt(null);
        }}
      />

      {isTransformed && (
        <button
          type="button"
          onClick={() => setTransform({ scale: 1, panX: 0, panY: 0 })}
          className="absolute top-2 left-16 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Reset ({transform.scale.toFixed(1)}×)
        </button>
      )}

      {hoverPt && (
        <div className="pointer-events-none absolute top-2 right-2 px-2.5 py-1.5 bg-[var(--bg-canvas)] border border-[var(--border-strong)] rounded-[2px] font-mono text-[12px] tabular-nums text-[var(--ink-primary)]">
          {hoverPt.row.gene} · {hoverPt.reg} · {hoverPt.row.log2FoldChange >= 0 ? '+' : ''}
          {hoverPt.row.log2FoldChange.toFixed(2)} · p {hoverPt.pVal.toExponential(1)} ·{' '}
          {hoverPt.row.controlMeanCpm.toFixed(0)}→{hoverPt.row.treatedMeanCpm.toFixed(0)} CPM
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[var(--ink-muted)]">
        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          <span>
            <strong style={{ color: 'var(--status-valid)' }}>{geometry.upCount}</strong> Up ·{' '}
            <strong style={{ color: 'var(--status-stale)' }}>{geometry.downCount}</strong> Down ·{' '}
            <span>{geometry.nsCount}</span> NS at |log2FC| ≥ {lfcLine.toFixed(1)}
          </span>
          <span className="hidden md:inline">Scroll to zoom · Drag or use buttons to pan</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Volcano plot zoom controls"
            className="inline-flex items-center border border-[var(--border-hairline)] bg-[var(--bg-panel)] rounded-[2px] divide-x divide-[var(--border-hairline)]"
          >
            <button
              type="button"
              aria-label="Zoom out volcano plot"
              onClick={() =>
                setTransform((prev) => {
                  const nextScale = Math.max(0.75, Number((prev.scale / 1.25).toFixed(2)));
                  return {
                    scale: nextScale,
                    panX: clampPan(prev.panX, geometry.plotW, nextScale),
                    panY: clampPan(prev.panY, geometry.plotH, nextScale),
                  };
                })
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Zoom in volcano plot"
              onClick={() =>
                setTransform((prev) => {
                  const nextScale = Math.min(8, Number((prev.scale * 1.25).toFixed(2)));
                  return {
                    scale: nextScale,
                    panX: clampPan(prev.panX, geometry.plotW, nextScale),
                    panY: clampPan(prev.panY, geometry.plotH, nextScale),
                  };
                })
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Pan volcano plot left"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  panX: clampPan(prev.panX + 56, geometry.plotW, prev.scale),
                }))
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Pan volcano plot up"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  panY: clampPan(prev.panY + 42, geometry.plotH, prev.scale),
                }))
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Pan volcano plot down"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  panY: clampPan(prev.panY - 42, geometry.plotH, prev.scale),
                }))
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Pan volcano plot right"
              onClick={() =>
                setTransform((prev) => ({
                  ...prev,
                  panX: clampPan(prev.panX - 56, geometry.plotW, prev.scale),
                }))
              }
              className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] cursor-pointer"
            >
              <ArrowRight className="w-3 h-3" />
            </button>
            {isTransformed && (
              <button
                type="button"
                aria-label="Reset volcano plot view"
                onClick={() => setTransform({ scale: 1, panX: 0, panY: 0 })}
                className="min-w-[26px] min-h-[26px] inline-flex items-center justify-center px-1.5 text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleDownloadPng}
            className="min-h-[26px] inline-flex items-center gap-1.5 px-2.5 py-1 border border-[var(--border-hairline)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-[var(--ink-primary)] rounded-[2px] cursor-pointer instrument-ease"
          >
            <Download className="w-3 h-3" />
            Download PNG
          </button>
        </div>
      </div>
    </div>
  );
}

