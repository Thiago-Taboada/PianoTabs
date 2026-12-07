import { parseSubpath, splitSubpaths, type SubPath } from './svgPath';

/** One drawn element: one sub-path of a `<path class="...">` in the page. */
export interface Elem extends SubPath {
  cls: string;
  /** Index of the `<path>` element it came from (sub-paths of one path share it). */
  pathIndex: number;
}

export interface Page {
  index: number;
  width: number;
  height: number;
  elems: Elem[];
}

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : undefined;
};

/** Read a MuseScore SVG page. Works on the raw text, so it runs in the browser and in Node. */
export function parsePage(svg: string, index = 0): Page {
  const root = svg.match(/<svg\b[^>]*>/)?.[0] ?? '';
  const width = parseFloat(attr(root, 'width') ?? '0');
  const height = parseFloat(attr(root, 'height') ?? '0');
  const elems: Elem[] = [];
  const re = /<path\b[^>]*>/g;
  let m: RegExpExecArray | null;
  let pathIndex = 0;
  while ((m = re.exec(svg))) {
    const tag = m[0];
    const cls = attr(tag, 'class');
    const d = attr(tag, 'd');
    pathIndex++;
    if (!cls || !d) continue;
    elems.push(...mergeInner(splitSubpaths(d).map((part) => ({ ...parseSubpath(part), cls, pathIndex }))));
  }
  return { index, width, height, elems: dedupe(elems) };
}

// Lines, beams and bar lines are never holes of something else.
const NO_HOLES = new Set(['StaffLines', 'BarLine', 'Stem', 'Beam', 'LedgerLine', 'Bracket', 'TieSegment', 'SlurSegment']);

/**
 * A glyph's inner contour (the hole of a half note, a sharp...) is sometimes
 * written with an absolute `M`, which makes it look like a separate sub-path.
 * Fold every sub-path that lies inside another one of the same path into it.
 */
function mergeInner(parts: Elem[]): Elem[] {
  if (parts.length < 2 || NO_HOLES.has(parts[0].cls)) return parts;
  const inside = (a: Elem, b: Elem) =>
    a !== b &&
    a.bbox.x1 >= b.bbox.x1 - 0.01 &&
    a.bbox.x2 <= b.bbox.x2 + 0.01 &&
    a.bbox.y1 >= b.bbox.y1 - 0.01 &&
    a.bbox.y2 <= b.bbox.y2 + 0.01 &&
    (a.bbox.x2 - a.bbox.x1) * (a.bbox.y2 - a.bbox.y1) < (b.bbox.x2 - b.bbox.x1) * (b.bbox.y2 - b.bbox.y1);
  const out: Elem[] = [];
  const absorbed = new Set<Elem>();
  // biggest first, so holes go into their outline
  const order = [...parts].sort(
    (a, b) => (b.bbox.x2 - b.bbox.x1) * (b.bbox.y2 - b.bbox.y1) - (a.bbox.x2 - a.bbox.x1) * (a.bbox.y2 - a.bbox.y1),
  );
  for (const outer of order) {
    if (absorbed.has(outer)) continue;
    const merged: Elem = { ...outer, polys: [...outer.polys], points: [...outer.points] };
    for (const inner of order) {
      if (absorbed.has(inner) || inner === outer || !inside(inner, outer)) continue;
      absorbed.add(inner);
      merged.d += inner.d;
      merged.polys.push(...inner.polys);
      merged.points.push(...inner.points);
      merged.contours += 1 + inner.contours;
      merged.commands += inner.commands;
    }
    out.push(merged);
  }
  return out;
}

/** Some exports draw the same rest twice on top of itself; keep one. */
function dedupe(elems: Elem[]): Elem[] {
  const seen = new Set<string>();
  return elems.filter((e) => {
    if (e.cls !== 'Rest') return true;
    const k = [e.bbox.x1, e.bbox.y1, e.bbox.x2, e.bbox.y2].map((v) => v.toFixed(1)).join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function isMuseScoreSvg(svg: string): boolean {
  return /class="StaffLines"/.test(svg);
}
