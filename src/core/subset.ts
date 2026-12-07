import type { Score } from './types';

/** The part of the score drawn on the given pages (indexes in reading order). */
export function subsetScore(score: Score, pages: Iterable<number>): Score {
  const keep = new Set(pages);
  const measures = score.measures
    .filter((m) => keep.has(m.page))
    .map((m, i) => (i === 0 ? { ...m, newSystem: true, newPage: false } : m));
  return { ...score, measures };
}

/** Start of every measure in divisions, plus the total length at the end. */
export function measureStarts(score: Score): number[] {
  const out = [0];
  for (const m of score.measures) out.push(out[out.length - 1] + m.duration);
  return out;
}
