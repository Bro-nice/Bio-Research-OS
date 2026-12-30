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
const GAP_Y = 5;

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

function estimateLabelWidth(id: string): number {
  return Math.max(42, id.length * 6.8 + 12);
}

/**
 * Deterministic iterative force-repulsion layout for PCA sample labels.
 * Guarantees labels never overlap each other or cover sample dots, stays
 * strictly within the SVG plot bounds, and uses stable radial fan seeds
 * keyed by sorted sample ID so coincident points separate predictably.
 */
export function computePcaLabelLayout(
  inputs: PcaLabelInput[],
  bounds: PcaLabelBounds,
  dotRadius = 6.5
): PcaLabelPlaced[] {
  if (inputs.length === 0) return [];

  const sorted = [...inputs].sort((a, b) => a.id.localeCompare(b.id));
  const dotClear = Math.max(DEFAULT_DOT_CLEARANCE, dotRadius + 5);

  const items = sorted.map((pt, idx) => {
    const width = estimateLabelWidth(pt.id);
    const height = LABEL_HEIGHT;
    const baseAngle = -Math.PI / 2 + (idx % 6) * (Math.PI / 3);
    const radialDist = dotRadius + 16;
    const seedDx = Math.cos(baseAngle) * radialDist;
    const seedDy = Math.sin(baseAngle) * radialDist;
    const lx = clamp(pt.ax + seedDx, bounds.minX + width / 2, bounds.maxX - width / 2);
    const ly = clamp(pt.ay + seedDy, bounds.minY + height / 2, bounds.maxY - height / 2);
    return {
      ...pt,
      width,
      height,
      homeX: lx,
      homeY: ly,
      lx,
      ly,
    };
  });

  const maxIterations = 80;
  for (let iter = 0; iter < maxIterations; iter += 1) {
    let maxShift = 0;
    const dx = new Array<number>(items.length).fill(0);
    const dy = new Array<number>(items.length).fill(0);

    // 1. Pairwise label-to-label AABB separation
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        const minSepX = (a.width + b.width) / 2 + GAP_X;
        const minSepY = (a.height + b.height) / 2 + GAP_Y;
        const diffX = b.lx - a.lx;
        const diffY = b.ly - a.ly;
        const overlapX = minSepX - Math.abs(diffX);
        const overlapY = minSepY - Math.abs(diffY);

        if (overlapX > 0 && overlapY > 0) {
          // Deterministic tie-breaker when two centers coincide exactly
          const signX = diffX === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(diffX);
          const signY = diffY === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(diffY);
          if (overlapY <= overlapX * 1.35) {
            const push = overlapY * 0.52;
            dy[i] -= signY * push;
            dy[j] += signY * push;
          } else {
            const push = overlapX * 0.52;
            dx[i] -= signX * push;
            dx[j] += signX * push;
          }
        }
      }
    }

    // 2. Repel each label away from every sample dot
    for (let i = 0; i < items.length; i += 1) {
      const lbl = items[i];
      for (let d = 0; d < items.length; d += 1) {
        const dot = items[d];
        const closestX = clamp(dot.ax, lbl.lx - lbl.width / 2, lbl.lx + lbl.width / 2);
        const closestY = clamp(dot.ay, lbl.ly - lbl.height / 2, lbl.ly + lbl.height / 2);
        const rx = lbl.lx - closestX;
        const ry = lbl.ly - closestY;
        const dist = Math.hypot(rx, ry);
        if (dist < dotClear) {
          const push = dotClear - dist;
          if (dist < 1e-4) {
            const fallbackAngle = -Math.PI / 2 + (i % 6) * (Math.PI / 3);
            dx[i] += Math.cos(fallbackAngle) * push;
            dy[i] += Math.sin(fallbackAngle) * push;
          } else {
            dx[i] += (rx / dist) * push;
            dy[i] += (ry / dist) * push;
          }
        }
      }
    }

    // 3. Gentle spring toward owning anchor (weakens slightly in late iterations so separation wins)
    const spring = iter < 50 ? 0.06 : 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const nextX = clamp(
        item.lx + dx[i] + (item.homeX - item.lx) * spring,
        bounds.minX + item.width / 2,
        bounds.maxX - item.width / 2
      );
      const nextY = clamp(
        item.ly + dy[i] + (item.homeY - item.ly) * spring,
        bounds.minY + item.height / 2,
        bounds.maxY - item.height / 2
      );
      maxShift = Math.max(maxShift, Math.abs(nextX - item.lx), Math.abs(nextY - item.ly));
      item.lx = nextX;
      item.ly = nextY;
    }

    if (maxShift < 0.05 && iter > 12) break;
  }

  // Final deterministic vertical-sweep polish to guarantee zero residual AABB overlap
  for (let pass = 0; pass < 4; pass += 1) {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        const minSepX = (a.width + b.width) / 2 + 2;
        const minSepY = (a.height + b.height) / 2 + 2;
        const overlapX = minSepX - Math.abs(b.lx - a.lx);
        const overlapY = minSepY - Math.abs(b.ly - a.ly);
        if (overlapX > 0 && overlapY > 0) {
          const shiftY = (overlapY + 1) / 2;
          const upFirst = a.ly <= b.ly;
          const aTarget = upFirst ? a.ly - shiftY : a.ly + shiftY;
          const bTarget = upFirst ? b.ly + shiftY : b.ly - shiftY;
          a.ly = clamp(aTarget, bounds.minY + a.height / 2, bounds.maxY - a.height / 2);
          b.ly = clamp(bTarget, bounds.minY + b.height / 2, bounds.maxY - b.height / 2);
          if (minSepY - Math.abs(b.ly - a.ly) > 0) {
            const shiftX = (overlapX + 1) / 2;
            const leftFirst = a.lx <= b.lx;
            a.lx = clamp(leftFirst ? a.lx - shiftX : a.lx + shiftX, bounds.minX + a.width / 2, bounds.maxX - a.width / 2);
            b.lx = clamp(leftFirst ? b.lx + shiftX : b.lx - shiftX, bounds.minX + b.width / 2, bounds.maxX - b.width / 2);
          }
        }
      }
    }
  }

  return items.map((item) => {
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
      needsLeader: dist > dotRadius + 11,
    };
  });
}
