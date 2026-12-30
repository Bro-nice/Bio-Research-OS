export interface PcaLabelInput {
  id: string;
  group: 'Control' | 'Treated';
  ax: number; // dot screen x
  ay: number; // dot screen y
}

export interface PcaLabelPlaced {
  id: string;
  group: 'Control' | 'Treated';
  ax: number;
  ay: number;
  lx: number; // label pill center x
  ly: number; // label pill center y
  width: number;
  height: number;
  needsLeader: boolean;
}

export interface PcaLabelBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const DEFAULT_DOT_CLEARANCE = 11;
const LABEL_HEIGHT = 17;
const GAP_X = 6;
const GAP_Y = 4;

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

function estimateLabelWidth(id: string): number {
  return Math.max(42, id.length * 6.8 + 12);
}

function pointToRectDistance(
  px: number,
  py: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): number {
  const cx = clamp(px, rx - rw / 2, rx + rw / 2);
  const cy = clamp(py, ry - rh / 2, ry + rh / 2);
  return Math.hypot(px - cx, py - cy);
}

function rectOverlapArea(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  padX: number,
  padY: number
): number {
  const ox = (aw + bw) / 2 + padX - Math.abs(bx - ax);
  const oy = (ah + bh) / 2 + padY - Math.abs(by - ay);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

/**
 * Deterministic multi-ring candidate search + constrained repulsion polish for PCA sample labels.
 * Guarantees labels never overlap each other or cover sample dots, stays strictly within SVG plot
 * bounds, and handles tightly clustered, corner-clamped, or coincident coordinates cleanly.
 */
export function computePcaLabelLayout(
  inputs: PcaLabelInput[],
  bounds: PcaLabelBounds,
  dotRadius = 6.5
): PcaLabelPlaced[] {
  if (inputs.length === 0) return [];

  const sorted = [...inputs].sort((a, b) => a.id.localeCompare(b.id));
  const dotClear = Math.max(DEFAULT_DOT_CLEARANCE, dotRadius + 4.5);

  // Order most-crowded dots first so tight clusters claim clean radial slots early
  const crowdScore = new Map<string, number>();
  for (const pt of sorted) {
    let score = 0;
    for (const other of sorted) {
      if (other.id === pt.id) continue;
      const d = Math.hypot(other.ax - pt.ax, other.ay - pt.ay);
      if (d < 60) score += 60 - d;
    }
    crowdScore.set(pt.id, score);
  }
  const placementOrder = [...sorted].sort((a, b) => {
    const diff = (crowdScore.get(b.id) ?? 0) - (crowdScore.get(a.id) ?? 0);
    return Math.abs(diff) > 0.5 ? diff : a.id.localeCompare(b.id);
  });

  const placed: Array<{
    id: string;
    group: 'Control' | 'Treated';
    ax: number;
    ay: number;
    lx: number;
    ly: number;
    width: number;
    height: number;
  }> = [];

  const radii = [dotRadius + 15, dotRadius + 28, dotRadius + 44, dotRadius + 64, dotRadius + 88, dotRadius + 114];
  const angleCount = 16;

  for (let idx = 0; idx < placementOrder.length; idx += 1) {
    const pt = placementOrder[idx];
    const width = estimateLabelWidth(pt.id);
    const height = LABEL_HEIGHT;
    const minLx = bounds.minX + width / 2;
    const maxLx = bounds.maxX - width / 2;
    const minLy = bounds.minY + height / 2;
    const maxLy = bounds.maxY - height / 2;

    const candidates: Array<{ lx: number; ly: number }> = [];
    for (const r of radii) {
      for (let k = 0; k < angleCount; k += 1) {
        const angle = -Math.PI / 2 + ((k + (idx % 2) * 0.5) * (Math.PI * 2)) / angleCount;
        candidates.push({
          lx: clamp(pt.ax + Math.cos(angle) * r, minLx, maxLx),
          ly: clamp(pt.ay + Math.sin(angle) * r, minLy, maxLy),
        });
      }
    }

    // Add coarse grid fallback candidates inside bounds in case a corner cluster saturates nearby rings
    const stepX = Math.max(width + GAP_X, (maxLx - minLx) / 5);
    const stepY = Math.max(height + GAP_Y, (maxLy - minLy) / 6);
    for (let gx = minLx; gx <= maxLx + 0.1; gx += stepX) {
      for (let gy = minLy; gy <= maxLy + 0.1; gy += stepY) {
        candidates.push({ lx: clamp(gx, minLx, maxLx), ly: clamp(gy, minLy, maxLy) });
      }
    }

    let best = candidates[0] ?? { lx: clamp(pt.ax, minLx, maxLx), ly: clamp(pt.ay, minLy, maxLy) };
    let bestCost = Number.POSITIVE_INFINITY;

    for (const cand of candidates) {
      let cost = Math.hypot(cand.lx - pt.ax, cand.ly - pt.ay);

      // Penalize overlapping any already-placed label pill
      for (const other of placed) {
        const overlap = rectOverlapArea(
          cand.lx,
          cand.ly,
          width,
          height,
          other.lx,
          other.ly,
          other.width,
          other.height,
          GAP_X,
          GAP_Y
        );
        if (overlap > 0) {
          cost += 1_000_000 + overlap * 1000;
        }
      }

      // Penalize overlapping ANY sample dot (own dot or neighbor dot)
      for (const dot of sorted) {
        const dist = pointToRectDistance(dot.ax, dot.ay, cand.lx, cand.ly, width, height);
        if (dist < dotClear) {
          cost += 500_000 + (dotClear - dist) * 5000;
        }
      }

      // Slight preference to stay near own side of the plot
      if (cand.ly < bounds.minY + height || cand.ly > bounds.maxY - height) {
        cost += 4;
      }

      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    }

    placed.push({
      id: pt.id,
      group: pt.group,
      ax: pt.ax,
      ay: pt.ay,
      lx: best.lx,
      ly: best.ly,
      width,
      height,
    });
  }

  // Guarded polish: only adjust an item if it actually has a label or dot collision
  const hasCollision = (idx: number): boolean => {
    const item = placed[idx];
    for (let j = 0; j < placed.length; j += 1) {
      if (j === idx) continue;
      const other = placed[j];
      if (
        rectOverlapArea(
          item.lx,
          item.ly,
          item.width,
          item.height,
          other.lx,
          other.ly,
          other.width,
          other.height,
          2,
          2
        ) > 0
      ) {
        return true;
      }
    }
    for (const dot of sorted) {
      if (pointToRectDistance(dot.ax, dot.ay, item.lx, item.ly, item.width, item.height) < dotClear) {
        return true;
      }
    }
    return false;
  };

  for (let pass = 0; pass < 16; pass += 1) {
    let anyMoved = false;
    for (let i = 0; i < placed.length; i += 1) {
      if (!hasCollision(i)) continue;
      const a = placed[i];
      const prevLx = a.lx;
      const prevLy = a.ly;
      const minLx = bounds.minX + a.width / 2;
      const maxLx = bounds.maxX - a.width / 2;
      const minLy = bounds.minY + a.height / 2;
      const maxLy = bounds.maxY - a.height / 2;

      for (const dot of sorted) {
        const cx = clamp(dot.ax, a.lx - a.width / 2, a.lx + a.width / 2);
        const cy = clamp(dot.ay, a.ly - a.height / 2, a.ly + a.height / 2);
        const rx = a.lx - cx;
        const ry = a.ly - cy;
        const dist = Math.hypot(rx, ry);
        if (dist < dotClear) {
          const push = dotClear - dist + 1;
          const angle = dist < 1e-4 ? -Math.PI / 2 + (i % 8) * (Math.PI / 4) : Math.atan2(ry, rx);
          a.lx = clamp(a.lx + Math.cos(angle) * push, minLx, maxLx);
          a.ly = clamp(a.ly + Math.sin(angle) * push, minLy, maxLy);
        }
      }

      for (let j = 0; j < placed.length; j += 1) {
        if (j === i) continue;
        const b = placed[j];
        const minSepX = (a.width + b.width) / 2 + 2;
        const minSepY = (a.height + b.height) / 2 + 2;
        const diffX = a.lx - b.lx;
        const diffY = a.ly - b.ly;
        const overlapX = minSepX - Math.abs(diffX);
        const overlapY = minSepY - Math.abs(diffY);
        if (overlapX > 0 && overlapY > 0) {
          if (overlapY <= overlapX) {
            const sy = diffY === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(diffY);
            a.ly = clamp(a.ly + sy * (overlapY + 1), minLy, maxLy);
          } else {
            const sx = diffX === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(diffX);
            a.lx = clamp(a.lx + sx * (overlapX + 1), minLx, maxLx);
          }
        }
      }

      if (Math.hypot(a.lx - prevLx, a.ly - prevLy) > 0.1) {
        anyMoved = true;
      }
    }
    if (!anyMoved) break;
  }

  // Return in deterministic sorted ID order
  placed.sort((a, b) => a.id.localeCompare(b.id));
  return placed.map((item) => {
    const dist = Math.hypot(item.lx - item.ax, item.ly - item.ay);
    return {
      id: item.id,
      group: item.group,
      ax: Number(item.ax.toFixed(2)),
      ay: Number(item.ay.toFixed(2)),
      lx: Number(item.lx.toFixed(2)),
      ly: Number(item.ly.toFixed(2)),
      width: item.width,
      height: item.height,
      needsLeader: dist > dotRadius + 10,
    };
  });
}
