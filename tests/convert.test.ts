import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildScore } from '../src/core/build';
import { toMidi } from '../src/core/midi';
import { toMusicXML } from '../src/core/musicxml';
import { sortPages } from '../src/core/pages';
import { parseSubpath, rowRuns } from '../src/core/svgPath';
import type { Score } from '../src/core/types';

const load = (folder: string) => {
  const dir = join('Tabs', folder);
  const files = sortPages(readdirSync(dir).filter((f) => f.endsWith('.svg')));
  return buildScore(files.map((f) => readFileSync(join(dir, f), 'utf8')), { title: folder });
};

/** Measures where some voice doesn't add up to the measure length. */
const irregular = (s: Score) =>
  s.measures
    .filter((m) => m.staves.some((st) => st.voices.some((v) => v.reduce((a, e) => a + e.duration, 0) !== m.duration)))
    .map((m) => m.number);

describe('svg path reader', () => {
  it('reads glued arc flags', () => {
    const p = parseSubpath('M10 10a1.772 1.772 0 01-.639-1.393');
    // end point 10-.639, 10-1.393 must be reached
    expect(p.bbox.x1).toBeCloseTo(9.361, 2);
    expect(p.bbox.y1).toBeCloseTo(8.607, 2);
  });
  it('sees the hole of a ring with the non-zero rule', () => {
    // outer square clockwise, inner square counter-clockwise
    const p = parseSubpath('M0 0h10v10H0zm3 3v4h4V3z');
    expect(rowRuns(p, 5)).toHaveLength(2);
  });
});

const songs = existsSync('Tabs') ? readdirSync('Tabs') : [];
describe.runIf(songs.length > 0)('sample scores', () => {
  it('Imagine: 23 measures of 4/4 in C, all complete', () => {
    const s = load('John Lennon - Imagine');
    expect(s.measures).toHaveLength(23);
    expect(s.measures[0].time).toMatchObject({ beats: 4, beatType: 4 });
    expect(s.measures.every((m) => m.key === 0)).toBe(true);
    expect(irregular(s)).toEqual([]);
    expect(s.measures.some((m) => m.repeatEnd)).toBe(true);
  });

  it('21 Guns: one flat, 100 complete measures', () => {
    const s = load('Green day - 21 Guns');
    expect(s.measures).toHaveLength(100);
    expect(s.measures[0].key).toBe(-1);
    expect(irregular(s)).toEqual([]);
    // m2 bass: F2 half + C3 half (the half note whose hole is a separate sub-path)
    const bass = s.measures[1].staves[1].voices[0];
    expect(bass.map((e) => `${e.notes[0].step}${e.notes[0].octave}:${e.type}`)).toEqual(['F2:half', 'C3:half']);
  });

  it('Fly me to the moon: pickup, triplets, only m7 short (hidden rests in the source)', () => {
    const s = load('Frank Sinatra - Fly me to the moon');
    expect(s.measures[0].implicit).toBe(true);
    expect(s.measures[0].staves[0].voices[0][0].notes[0]).toMatchObject({ step: 'C', alter: 1, octave: 4 });
    expect(irregular(s)).toEqual([7]);
    const m23 = s.measures.find((m) => m.number === 23)!;
    expect(m23.staves[0].voices[0].filter((e) => e.tuplet)).toHaveLength(6);
  });

  it('writes MusicXML and a structurally valid MIDI file', () => {
    const s = load('John Lennon - Imagine');
    const xml = toMusicXML(s);
    expect(xml.match(/<measure /g)).toHaveLength(23);
    const midi = toMidi(s, { bpm: 70 });
    const text = (a: number, b: number) => String.fromCharCode(...midi.slice(a, b));
    expect(text(0, 4)).toBe('MThd');
    let pos = 14;
    let tracks = 0;
    while (pos < midi.length) {
      expect(text(pos, pos + 4)).toBe('MTrk');
      const len = (midi[pos + 4] << 24) | (midi[pos + 5] << 16) | (midi[pos + 6] << 8) | midi[pos + 7];
      pos += 8 + len;
      tracks++;
    }
    expect(pos).toBe(midi.length);
    expect(tracks).toBe(1 + s.staffCount);
  });
});

describe.runIf(songs.length > 0)('page management', () => {
  const page = (folder: string, i: number) => readFileSync(join('Tabs', folder, `score_${i}.svg`), 'utf8');
  const sin = 'Frank Sinatra - Fly me to the moon';

  it('accepts pages of the same song and rejects foreign or duplicate ones', async () => {
    const { pageInfo, checkCompatible } = await import('../src/core/pageInfo');
    const have = [pageInfo(page(sin, 0)), pageInfo(page(sin, 1))];
    expect(checkCompatible(have, pageInfo(page(sin, 2))).errors).toHaveLength(0);
    expect(checkCompatible(have, pageInfo(page(sin, 1))).errors.length).toBeGreaterThan(0);
    expect(checkCompatible(have, pageInfo(page('John Lennon - Imagine', 1))).errors.length).toBeGreaterThan(0);
    const gd = [pageInfo(page('Green day - 21 Guns', 0))];
    expect(checkCompatible(gd, pageInfo(page('John Lennon - Imagine', 1))).errors.length).toBeGreaterThan(0);
  });

  it('subsets a score by page', async () => {
    const { subsetScore } = await import('../src/core/subset');
    const s = load(sin);
    const sub = subsetScore(s, [1, 2]);
    expect(sub.measures.length).toBeGreaterThan(0);
    expect(sub.measures.length).toBeLessThan(s.measures.length);
    expect(sub.measures.every((m) => m.region.page === 1 || m.region.page === 2)).toBe(true);
    expect(toMusicXML(sub)).toContain('<score-partwise');
  });
});
