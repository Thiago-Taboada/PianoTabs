import type { Elem, Page } from './extract';
import { bcy, bh } from './svgPath';

export interface Staff {
  page: number;
  /** y of the five lines, top to bottom */
  lines: number[];
  top: number;
  bottom: number;
  /** staff space: distance between two lines */
  sp: number;
  x1: number;
  x2: number;
}

export interface System {
  page: number;
  staves: Staff[];
  top: number;
  bottom: number;
  x1: number;
  x2: number;
  /** x of the bar lines that split the system into measures (start and end included) */
  bars: number[];
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
};

export function findStaves(page: Page): Staff[] {
  const lines = page.elems
    .filter((e) => e.cls === 'StaffLines' && bh(e.bbox) < 1)
    .map((e) => ({ y: bcy(e.bbox), x1: e.bbox.x1, x2: e.bbox.x2 }))
    .sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const staves: Staff[] = [];
  let i = 0;
  while (i < lines.length) {
    // Take the next 5 lines that share the same horizontal extent and spacing.
    const group = [lines[i]];
    let j = i + 1;
    while (j < lines.length && group.length < 5) {
      const prev = group[group.length - 1];
      const l = lines[j];
      const sameX = Math.abs(l.x1 - prev.x1) < 1 && Math.abs(l.x2 - prev.x2) < 1;
      const gap = l.y - prev.y;
      const firstGap = group.length > 1 ? group[1].y - group[0].y : gap;
      if (sameX && gap > 0 && Math.abs(gap - firstGap) < firstGap * 0.15) group.push(l);
      else if (group.length === 1 && sameX) {
        group[0] = l; // unexpected spacing: restart from here
      } else break;
      j++;
    }
    if (group.length === 5) {
      const ys = group.map((g) => g.y);
      staves.push({
        page: page.index,
        lines: ys,
        top: ys[0],
        bottom: ys[4],
        sp: (ys[4] - ys[0]) / 4,
        x1: group[0].x1,
        x2: group[0].x2,
      });
      i = i + 5;
    } else {
      i++;
    }
  }
  return staves;
}

/** Group staves into systems using bar lines and brackets/braces that join them. */
export function findSystems(page: Page, staves: Staff[]): System[] {
  const parent = staves.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const sp = median(staves.map((s) => s.sp)) || 1;

  const connectors = page.elems.filter(
    (e) => (e.cls === 'BarLine' || e.cls === 'Bracket') && bh(e.bbox) > 2 * sp,
  );
  for (const c of connectors) {
    const touched: number[] = [];
    staves.forEach((s, i) => {
      const tol = s.sp * 0.6;
      const xIn = c.bbox.x2 >= s.x1 - 3 * s.sp && c.bbox.x1 <= s.x2 + s.sp;
      if (xIn && c.bbox.y1 <= s.bottom + tol && c.bbox.y2 >= s.top - tol) touched.push(i);
    });
    for (let k = 1; k < touched.length; k++) join(touched[0], touched[k]);
  }
  const groups = new Map<number, Staff[]>();
  staves.forEach((s, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(s);
  });
  const systems: System[] = [...groups.values()].map((st) => {
    st.sort((a, b) => a.top - b.top);
    return {
      page: page.index,
      staves: st,
      top: st[0].top,
      bottom: st[st.length - 1].bottom,
      x1: Math.min(...st.map((s) => s.x1)),
      x2: Math.max(...st.map((s) => s.x2)),
      bars: [],
    };
  });
  systems.sort((a, b) => a.top - b.top);
  for (const sys of systems) sys.bars = findBars(page, sys);
  return systems;
}

function findBars(page: Page, sys: System): number[] {
  const sp = sys.staves[0].sp;
  const xs = page.elems
    .filter(
      (e) =>
        e.cls === 'BarLine' &&
        bh(e.bbox) > 2 * sp &&
        e.bbox.y1 <= sys.bottom + sp &&
        e.bbox.y2 >= sys.top - sp &&
        e.bbox.x1 >= sys.x1 - sp &&
        e.bbox.x2 <= sys.x2 + sp,
    )
    .map((e) => (e.bbox.x1 + e.bbox.x2) / 2)
    .sort((a, b) => a - b);
  // Thin+thick double bars and repeat bars become one bar.
  const bars: number[] = [];
  for (const x of xs) {
    if (bars.length && x - bars[bars.length - 1] < 1.5 * sp) bars[bars.length - 1] = x;
    else bars.push(x);
  }
  const out = [sys.x1];
  for (const x of bars) if (x - out[out.length - 1] > 1.5 * sp) out.push(x);
  if (sys.x2 - out[out.length - 1] > 1.5 * sp) out.push(sys.x2);
  else out[out.length - 1] = Math.max(out[out.length - 1], sys.x2);
  return out;
}

export function pageLayout(page: Page) {
  const staves = findStaves(page);
  const systems = findSystems(page, staves);
  return { staves, systems, sp: median(staves.map((s) => s.sp)) };
}

export function nearestStaff(staves: Staff[], y: number): { staff: Staff; dist: number } | null {
  let best: Staff | null = null;
  let bd = Infinity;
  for (const s of staves) {
    const d = y < s.top ? s.top - y : y > s.bottom ? y - s.bottom : 0;
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best ? { staff: best, dist: bd } : null;
}

export type { Elem };
