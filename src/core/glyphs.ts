// Font-agnostic glyph recognition. Everything is measured in staff spaces (sp),
// so the same rules work for MuseScore's Bravura, Leland, Emmentaler, etc.
import { bh, bw, colRuns, rowRuns, type SubPath } from './svgPath';

export type AccKind = 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'flat-flat';
export type ClefKind = 'G' | 'F' | 'C';
export type DurType = 'breve' | 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd' | '64th' | '128th';

export const DUR_ORDER: DurType[] = ['breve', 'whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th', '128th'];

/** Duration in quarter notes. */
export const DUR_QUARTERS: Record<DurType, number> = {
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
  '64th': 0.0625,
  '128th': 0.03125,
};

export const ALTER: Record<AccKind, number> = { sharp: 1, flat: -1, natural: 0, 'double-sharp': 2, 'flat-flat': -2 };

/** Notehead: is it hollow (half/whole) and is it small (grace/cue)? */
export function noteheadInfo(g: SubPath, sp: number) {
  const h = bh(g.bbox);
  const cy = (g.bbox.y1 + g.bbox.y2) / 2;
  const runs = rowRuns(g, cy, sp * 0.03);
  const hollow = runs.length >= 2 || g.contours > 0;
  return { hollow, small: h < 0.9 * sp, width: bw(g.bbox) };
}

export function classifyAccidental(g: SubPath, sp: number): AccKind {
  const w = bw(g.bbox);
  const h = bh(g.bbox);
  if (h < 1.5 * sp && w / h > 0.7) return 'double-sharp';
  if (w > 1.35 * sp && h > 2 * sp) return 'flat-flat';
  const top = rowRuns(g, g.bbox.y1 + 0.15 * h, sp * 0.05);
  if (top.length >= 2) return 'sharp';
  const low = rowRuns(g, g.bbox.y1 + 0.8 * h, sp * 0.05);
  if (!low.length) return 'flat';
  const extent = (low[low.length - 1][1] - low[0][0]) / w;
  const lowCenter = (low[0][0] + low[low.length - 1][1]) / 2;
  if (extent < 0.45 && lowCenter > g.bbox.x1 + 0.5 * w) return 'natural';
  return 'flat';
}

/** y that an accidental refers to (the line/space of its note). */
export function accidentalPitchY(g: SubPath, kind: AccKind, sp: number): number {
  if (kind === 'flat' || kind === 'flat-flat') return g.bbox.y2 - 0.65 * sp;
  return (g.bbox.y1 + g.bbox.y2) / 2;
}

export function classifyClef(g: SubPath): ClefKind {
  const r = bh(g.bbox) / bw(g.bbox);
  if (r > 2) return 'G';
  if (r < 1.38) return 'F';
  return 'C';
}

/** Number of flags in a Hook glyph (1 = eighth, 2 = 16th, ...). */
export function flagCount(g: SubPath, sp: number): number {
  // Stacked flags cross a vertical line through the middle of the glyph once
  // each. Near the stem they merge and near the tip an eighth flag curls back,
  // so take the median over a few central columns.
  const counts = [0.35, 0.45, 0.55].map(
    (f) => colRuns(g, g.bbox.x1 + f * bw(g.bbox), sp * 0.1).length,
  );
  counts.sort((a, b) => a - b);
  return Math.max(1, Math.min(counts[0], 5));
}

/**
 * Rest duration from its shape. Whole vs half (both small rectangles) is
 * decided by whether the rectangle hangs from a line or sits on one.
 */
export function classifyRest(g: SubPath, sp: number, staffTop: number): DurType | 'block' | 'dot' {
  const w = bw(g.bbox);
  const h = bh(g.bbox);
  if (w < 0.8 * sp && h < 0.8 * sp) return 'dot'; // older exports put a rest's dot in the Rest class
  if (h < 0.9 * sp) {
    if (w > 2.5 * sp) return 'block'; // multi-measure rest bar
    const topOnLine = Math.abs(((g.bbox.y1 - staffTop) / sp) % 1);
    const botOnLine = Math.abs(((g.bbox.y2 - staffTop) / sp) % 1);
    const dTop = Math.min(topOnLine, 1 - topOnLine);
    const dBot = Math.min(botOnLine, 1 - botOnLine);
    return dTop <= dBot ? 'whole' : 'half';
  }
  if (h < 2.35 * sp) return 'eighth';
  if (h < 3.4 * sp) {
    // A 16th rest is an eighth rest with a second blob: the blobs sit left of
    // the diagonal stem, so a column near the left edge crosses two of them.
    // A quarter rest's zig-zag is crossed once.
    const blobs = Math.max(
      colRuns(g, g.bbox.x1 + 0.15 * w, sp * 0.1).length,
      colRuns(g, g.bbox.x1 + 0.25 * w, sp * 0.1).length,
    );
    return blobs >= 2 && w > 1.15 * sp ? '16th' : 'quarter';
  }
  if (h < 4.4 * sp) return '32nd';
  if (h < 5.4 * sp) return '64th';
  return '128th';
}

/**
 * A "4" has a long vertical stroke right of centre (open or closed top);
 * no other wide digit does.
 */
export function looksLikeFour(g: SubPath): boolean {
  const w = bw(g.bbox);
  const h = bh(g.bbox);
  if (w < 0.5 * h) return false;
  for (const f of [0.6, 0.68, 0.76]) {
    const r = colRuns(g, g.bbox.x1 + f * w, h * 0.04);
    if (r.some(([a, b]) => b - a > 0.55 * h)) return true;
  }
  return false;
}

/** Possible digits for a time-signature/tuplet glyph from its shape. */
export function digitCandidates(g: SubPath): number[] {
  if (g.contours >= 2) return [8];
  if (looksLikeFour(g)) return [4];
  if (g.contours === 1) return [6, 9, 0, 4];
  return [1, 2, 3, 5, 7];
}
