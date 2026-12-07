// Minimal SVG path-data reader: enough geometry (bounding boxes, start point,
// contour count) to recognise the glyphs MuseScore writes into its SVG pages.

export interface Pt {
  x: number;
  y: number;
}

export interface BBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SubPath {
  d: string;
  start: Pt;
  bbox: BBox;
  /** Number of extra contours (lowercase `m`) - noteheads with a hole, etc. */
  contours: number;
  /** Number of drawing commands; a rough complexity measure. */
  commands: number;
  /** Every on-curve and control point, absolute. */
  points: Pt[];
  /** Outline flattened to polygons (curves sampled), one per contour. */
  polys: Pt[][];
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function readArgs(cmd: string, body: string): number[] {
  const out: number[] = [];
  const arc = cmd === 'A' || cmd === 'a';
  let i = 0;
  let k = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === ' ' || ch === ',' || ch === '\n' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    // Arc flags are single characters and are often glued: "a1 1 0 01-.6-1.3"
    if (arc && (k % 7 === 3 || k % 7 === 4)) {
      out.push(ch === '1' ? 1 : 0);
      i++;
      k++;
      continue;
    }
    NUM.lastIndex = i;
    const m = NUM.exec(body);
    if (!m) {
      i++;
      continue;
    }
    out.push(parseFloat(m[0]));
    i = NUM.lastIndex;
    k++;
  }
  return out;
}

/** Split path data into sub-paths at every absolute `M`. */
export function splitSubpaths(d: string): string[] {
  return d.split(/(?=M)/).map((s) => s.trim()).filter(Boolean);
}

export function parseSubpath(d: string): SubPath {
  const pts: Pt[] = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let start: Pt | null = null;
  let contours = 0;
  let commands = 0;
  const polys: Pt[][] = [];
  let poly: Pt[] = [];
  let lastCtrl: Pt | null = null; // for S/T reflection
  const segs = d.match(/[A-Za-z][^A-Za-z]*/g) ?? [];
  const STEPS = 8;
  const cubic = (p0: Pt, p1: Pt, p2: Pt, p3: Pt) => {
    for (let s = 1; s <= STEPS; s++) {
      const t = s / STEPS;
      const u = 1 - t;
      poly.push({
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      });
    }
  };
  for (const seg of segs) {
    const c = seg[0];
    const C = c.toUpperCase();
    const rel = c !== C;
    const args = readArgs(c, seg.slice(1));
    const n = ARITY[C];
    commands++;
    if (n === undefined) continue;
    if (n === 0) {
      x = sx;
      y = sy;
      lastCtrl = null;
      continue;
    }
    for (let i = 0; i + n <= args.length; i += n) {
      const g = args.slice(i, i + n);
      const p0 = { x, y };
      let ctrl: Pt | null = null;
      if (C === 'H') {
        x = rel ? x + g[0] : g[0];
      } else if (C === 'V') {
        y = rel ? y + g[0] : g[0];
      } else if (C === 'A') {
        x = rel ? x + g[5] : g[5];
        y = rel ? y + g[6] : g[6];
        // Approximate the arc by a half-circle bulge so dots get an area.
        const mx = (p0.x + x) / 2;
        const my = (p0.y + y) / 2;
        const dx = x - p0.x;
        const dy = y - p0.y;
        const sweep = g[4] ? 1 : -1;
        const bulge = { x: mx - (dy / 2) * sweep, y: my + (dx / 2) * sweep };
        pts.push(bulge);
        poly.push(bulge);
      } else {
        const bx = x;
        const by = y;
        const abs: Pt[] = [];
        for (let j = 0; j < n; j += 2) {
          abs.push(rel ? { x: bx + g[j], y: by + g[j + 1] } : { x: g[j], y: g[j + 1] });
        }
        pts.push(...abs);
        const last = abs[abs.length - 1];
        x = last.x;
        y = last.y;
        const refl: Pt = lastCtrl ? { x: 2 * p0.x - lastCtrl.x, y: 2 * p0.y - lastCtrl.y } : p0;
        if (C === 'C') {
          cubic(p0, abs[0], abs[1], abs[2]);
          ctrl = abs[1];
        } else if (C === 'S') {
          cubic(p0, refl, abs[0], abs[1]);
          ctrl = abs[0];
        } else if (C === 'Q' || C === 'T') {
          const q: Pt = C === 'Q' ? abs[0] : refl;
          cubic(
            p0,
            { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
            { x: last.x + (2 / 3) * (q.x - last.x), y: last.y + (2 / 3) * (q.y - last.y) },
            last,
          );
          ctrl = q;
        }
      }
      lastCtrl = ctrl;
      if (C === 'M' && i === 0) {
        if (start) contours++;
        else start = { x, y };
        sx = x;
        sy = y;
        if (poly.length > 1) polys.push(poly);
        poly = [{ x, y }];
      } else if (C !== 'C' && C !== 'S' && C !== 'Q' && C !== 'T') {
        poly.push({ x, y });
      }
      pts.push({ x, y });
    }
  }
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of pts) {
    if (p.x < x1) x1 = p.x;
    if (p.y < y1) y1 = p.y;
    if (p.x > x2) x2 = p.x;
    if (p.y > y2) y2 = p.y;
  }
  if (!start) start = { x: 0, y: 0 };
  if (!pts.length) x1 = y1 = x2 = y2 = 0;
  if (poly.length > 1) polys.push(poly);
  return { d, start, bbox: { x1, y1, x2, y2 }, contours, commands, points: pts, polys };
}

/**
 * Filled runs crossed by a horizontal line at `y` (even-odd rule).
 * Returns [x_in, x_out] pairs, merged when closer than `gap`.
 */
export function rowRuns(sp: SubPath, y: number, gap = 0): [number, number][] {
  return runs(sp.polys, y, true, gap);
}

/** Filled runs crossed by a vertical line at `x`. */
export function colRuns(sp: SubPath, x: number, gap = 0): [number, number][] {
  return runs(sp.polys, x, false, gap);
}

/** Scanline crossings with the non-zero winding rule (what music fonts use). */
function runs(polys: Pt[][], v: number, horizontal: boolean, gap: number): [number, number][] {
  const xs: { p: number; dir: number }[] = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const av = horizontal ? a.y : a.x;
      const bv = horizontal ? b.y : b.x;
      if (av === bv) continue;
      if ((v >= av && v < bv) || (v >= bv && v < av)) {
        const t = (v - av) / (bv - av);
        xs.push({ p: horizontal ? a.x + t * (b.x - a.x) : a.y + t * (b.y - a.y), dir: bv > av ? 1 : -1 });
      }
    }
  }
  xs.sort((p, q) => p.p - q.p);
  const out: [number, number][] = [];
  let wind = 0;
  let startP = 0;
  for (const c of xs) {
    const before = wind;
    wind += c.dir;
    if (before === 0 && wind !== 0) startP = c.p;
    else if (before !== 0 && wind === 0) {
      if (out.length && startP - out[out.length - 1][1] <= gap) out[out.length - 1][1] = c.p;
      else out.push([startP, c.p]);
    }
  }
  return out;
}

export const bw = (b: BBox) => b.x2 - b.x1;
export const bh = (b: BBox) => b.y2 - b.y1;
export const bcx = (b: BBox) => (b.x1 + b.x2) / 2;
export const bcy = (b: BBox) => (b.y1 + b.y2) / 2;

export function union(a: BBox, b: BBox): BBox {
  return { x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) };
}
