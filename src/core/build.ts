// Turns the labelled geometry of MuseScore SVG pages into a Score.
import { parsePage, type Elem } from './extract';
import { findStaves, findSystems, type Staff, type System } from './layout';
import { bcx, bcy, bh, bw, union, type BBox } from './svgPath';
import {
  ALTER,
  DUR_ORDER,
  DUR_QUARTERS,
  accidentalPitchY,
  classifyAccidental,
  classifyClef,
  classifyRest,
  digitCandidates,
  flagCount,
  noteheadInfo,
  type AccKind,
  type ClefKind,
  type DurType,
} from './glyphs';
import { STEPS, type BeamValue, type Measure, type MusicEvent, type Note, type Score, type Step } from './types';

export const DIVISIONS = 48;

// ---------------------------------------------------------------- page model

interface Sys {
  sys: System;
  sp: number;
  clefs: { x: number; staff: number; kind: ClefKind }[];
  keys: { x: number; fifths: number }[];
  times: { x: number; staff: number; glyphs: Elem[] }[];
  /** repeat dots: bar x and side */
  repeats: { x: number; side: 'left' | 'right' }[];
}

interface Head {
  e: Elem;
  sys: Sys;
  staff: number; // index in system
  x1: number;
  x2: number;
  cx: number;
  cy: number;
  hollow: boolean;
  small: boolean;
  chord?: Chord;
  acc?: AccKind;
  tieStart?: boolean;
  tieStop?: boolean;
  tieFrom?: Head;
  /** x of the augmentation dots next to this head */
  dotXs: number[];
  octaveShift: number;
  note?: Note;
}

interface StemL {
  x: number;
  y1: number;
  y2: number;
  sys: Sys;
  slash?: boolean;
}

interface BeamL {
  sys: Sys;
  bbox: BBox;
  yl: number;
  yr: number;
  chords: Chord[];
}

interface TupletRef {
  id: number;
  actual: number;
  normal: number;
}

interface Chord {
  heads: Head[];
  stem?: StemL;
  sys: Sys;
  staff: number;
  up: boolean;
  anchor: number;
  beams: BeamL[];
  flags: number;
  grace: boolean;
  tuplet?: TupletRef;
}

interface RestL {
  e: Elem;
  sys: Sys;
  staff: number;
  type: DurType | 'block';
  cx: number;
  cy: number;
  dotXs: number[];
  tuplet?: TupletRef;
}

const beamY = (b: BeamL, x: number) => {
  const w = b.bbox.x2 - b.bbox.x1;
  return w <= 0 ? b.yl : b.yl + ((b.yr - b.yl) * (x - b.bbox.x1)) / w;
};

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
}

function mode(a: number[]): number | undefined {
  const m = new Map<number, number>();
  for (const v of a) m.set(v, (m.get(v) ?? 0) + 1);
  let best: number | undefined;
  let bn = 0;
  for (const [v, n] of m) if (n > bn || (n === bn && best !== undefined && v > best)) [best, bn] = [v, n];
  return best;
}

/** Group sub-paths whose boxes are within `tol` of each other. */
function cluster(items: Elem[], tolX: number, tolY: number): Elem[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i].bbox;
      const b = items[j].bbox;
      if (a.x1 - tolX <= b.x2 && b.x1 - tolX <= a.x2 && a.y1 - tolY <= b.y2 && b.y1 - tolY <= a.y2)
        parent[find(i)] = find(j);
    }
  const g = new Map<number, Elem[]>();
  items.forEach((e, i) => {
    const r = find(i);
    if (!g.has(r)) g.set(r, []);
    g.get(r)!.push(e);
  });
  return [...g.values()];
}

const groupBox = (g: Elem[]) => g.map((e) => e.bbox).reduce(union);

// ---------------------------------------------------------------- pitch

const CLEF_TOP_LINE: Record<ClefKind, number> = {
  G: 5 * 7 + 3, // F5
  F: 3 * 7 + 5, // A3
  C: 4 * 7 + 4, // G4 (alto clef)
};
const SHARP_ORDER: Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER: Step[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
const SEMI: Record<Step, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function keyAlter(fifths: number, step: Step): number {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(step) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, -fifths).includes(step) ? -1 : 0;
  return 0;
}

// ---------------------------------------------------------------- main

export interface BuildOptions {
  title?: string;
  composer?: string;
}

export function buildScore(svgs: string[], opts: BuildOptions = {}): Score {
  const warnings: string[] = [];
  const pages = svgs.map((s, i) => parsePage(s, i));

  const allSys: Sys[] = [];
  const heads: Head[] = [];
  const chords: Chord[] = [];
  const rests: RestL[] = [];
  let tupletId = 0;

  for (const page of pages) {
    const staves = findStaves(page);
    if (!staves.length) {
      warnings.push(`Página ${page.index + 1}: no se encontraron pentagramas.`);
      continue;
    }
    const systems = findSystems(page, staves);
    const pageSys: Sys[] = systems.map((sys) => ({
      sys,
      sp: median(sys.staves.map((s) => s.sp)),
      clefs: [],
      keys: [],
      times: [],
      repeats: [],
    }));
    allSys.push(...pageSys);

    /** System and staff index for a y position (nearest staff on the page). */
    const locate = (y: number): { s: Sys; staff: number; st: Staff } => {
      let best = { s: pageSys[0], staff: 0, st: pageSys[0].sys.staves[0] };
      let bd = Infinity;
      for (const s of pageSys)
        s.sys.staves.forEach((st, i) => {
          const d = y < st.top ? st.top - y : y > st.bottom ? y - st.bottom : 0;
          if (d < bd) {
            bd = d;
            best = { s, staff: i, st };
          }
        });
      return best;
    };

    const byCls = (c: string) => page.elems.filter((e) => e.cls === c);

    // --- noteheads
    const pageHeads: Head[] = [];
    for (const e of byCls('Note')) {
      const sp = locate(bcy(e.bbox)).s.sp;
      const info = noteheadInfo(e, sp);
      const loc = locate(bcy(e.bbox));
      pageHeads.push({
        e,
        sys: loc.s,
        staff: loc.staff,
        x1: e.bbox.x1,
        x2: e.bbox.x2,
        cx: bcx(e.bbox),
        cy: bcy(e.bbox),
        hollow: info.hollow,
        small: info.small,
        dotXs: [],
        octaveShift: 0,
      });
    }
    heads.push(...pageHeads);

    // --- stems
    const stems: StemL[] = byCls('Stem')
      .filter((e) => bh(e.bbox) > 0)
      .map((e) => ({ x: bcx(e.bbox), y1: e.bbox.y1, y2: e.bbox.y2, sys: locate(bcy(e.bbox)).s }));
    for (const e of byCls('StemSlash')) {
      const st = stems.find((s) => e.bbox.x1 <= s.x && e.bbox.x2 >= s.x && e.bbox.y1 <= s.y2 && e.bbox.y2 >= s.y1);
      if (st) st.slash = true;
    }

    // --- heads -> stems
    const stemHeads = new Map<StemL, Head[]>();
    const loose: Head[] = [];
    for (const h of pageHeads) {
      const sp = h.sys.sp;
      let best: StemL | undefined;
      let bd = Infinity;
      for (const s of stems) {
        if (s.sys !== h.sys) continue;
        if (h.cy < s.y1 - 0.75 * sp || h.cy > s.y2 + 0.75 * sp) continue;
        const d = Math.min(Math.abs(s.x - h.x1), Math.abs(s.x - h.x2));
        if (d < 0.35 * sp && d < bd) {
          bd = d;
          best = s;
        }
      }
      if (best) {
        if (!stemHeads.has(best)) stemHeads.set(best, []);
        stemHeads.get(best)!.push(h);
      } else loose.push(h);
    }

    const pageChords: Chord[] = [];
    const newChord = (hs: Head[], stem?: StemL): Chord => {
      const sys = hs[0].sys;
      const meanY = hs.reduce((a, h) => a + h.cy, 0) / hs.length;
      const up = stem ? Math.abs(meanY - stem.y2) < Math.abs(meanY - stem.y1) : true;
      // The "main" column of a chord is on the left of an up stem / right of a down stem.
      const w = median(hs.map((h) => h.x2 - h.x1));
      const anchor = stem ? (up ? stem.x - w / 2 : stem.x + w / 2) : median(hs.map((h) => h.cx));
      const staff = mode(hs.map((h) => h.staff)) ?? 0;
      const c: Chord = {
        heads: hs.sort((a, b) => b.cy - a.cy),
        stem,
        sys,
        staff,
        up,
        anchor,
        beams: [],
        flags: 0,
        grace: hs.every((h) => h.small),
      };
      hs.forEach((h) => (h.chord = c));
      return c;
    };
    for (const [s, hs] of stemHeads) pageChords.push(newChord(hs, s));
    // Stemless heads (whole notes): group the ones stacked at the same x.
    loose.sort((a, b) => a.cx - b.cx);
    const used = new Set<Head>();
    for (const h of loose) {
      if (used.has(h)) continue;
      const grp = loose.filter(
        (o) => !used.has(o) && o.sys === h.sys && o.staff === h.staff && Math.abs(o.cx - h.cx) < 0.8 * h.sys.sp,
      );
      grp.forEach((o) => used.add(o));
      pageChords.push(newChord(grp));
    }
    chords.push(...pageChords);

    // --- beams
    const beams: BeamL[] = byCls('Beam').map((e) => {
      const tol = (e.bbox.x2 - e.bbox.x1) * 0.02 + 0.01;
      const left = e.points.filter((p) => p.x <= e.bbox.x1 + tol).map((p) => p.y);
      const right = e.points.filter((p) => p.x >= e.bbox.x2 - tol).map((p) => p.y);
      const yl = left.length ? left.reduce((a, b) => a + b, 0) / left.length : bcy(e.bbox);
      const yr = right.length ? right.reduce((a, b) => a + b, 0) / right.length : bcy(e.bbox);
      return { sys: locate(bcy(e.bbox)).s, bbox: e.bbox, yl, yr, chords: [] };
    });
    for (const c of pageChords) {
      if (!c.stem) continue;
      const sp = c.sys.sp;
      const s = c.stem;
      for (const b of beams) {
        if (b.sys !== c.sys) continue;
        if (s.x < b.bbox.x1 - 0.25 * sp || s.x > b.bbox.x2 + 0.25 * sp) continue;
        const y = beamY(b, s.x);
        if (y < s.y1 - 0.5 * sp || y > s.y2 + 0.5 * sp) continue;
        c.beams.push(b);
        b.chords.push(c);
      }
      const free = c.up ? s.y1 : s.y2;
      c.beams.sort((a, b) => Math.abs(beamY(a, s.x) - free) - Math.abs(beamY(b, s.x) - free));
    }
    for (const b of beams) b.chords.sort((p, q) => p.anchor - q.anchor);

    // --- flags
    for (const e of byCls('Hook')) {
      const sp = locate(bcy(e.bbox)).s.sp;
      let best: Chord | undefined;
      let bd = Infinity;
      for (const c of pageChords) {
        if (!c.stem) continue;
        const free = c.up ? c.stem.y1 : c.stem.y2;
        if (free < e.bbox.y1 - sp || free > e.bbox.y2 + sp) continue;
        const d = Math.abs(e.bbox.x1 - c.stem.x);
        if (d < 0.6 * sp && d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best) best.flags = Math.max(best.flags, flagCount(e, sp));
    }

    // --- rests
    const pageRests: RestL[] = [];
    const restDots: Elem[] = [];
    for (const e of byCls('Rest')) {
      const loc = locate(bcy(e.bbox));
      const type = classifyRest(e, loc.s.sp, loc.st.top);
      if (type === 'dot') {
        restDots.push(e);
        continue;
      }
      pageRests.push({ e, sys: loc.s, staff: loc.staff, type, cx: bcx(e.bbox), cy: bcy(e.bbox), dotXs: [] });
    }
    rests.push(...pageRests);

    // --- augmentation dots: each dot goes to the nearest head/rest on its left
    for (const e of [...byCls('NoteDot'), ...restDots]) {
      const x = bcx(e.bbox);
      const y = bcy(e.bbox);
      const sp = locate(y).s.sp;
      let best: { dotXs: number[] } | undefined;
      let bd = Infinity;
      for (const h of pageHeads) {
        const dx = x - h.x2;
        if (dx < -0.1 * sp || dx > 2.4 * sp || Math.abs(y - h.cy) > 0.75 * sp) continue;
        if (dx < bd) {
          bd = dx;
          best = h;
        }
      }
      for (const r of pageRests) {
        const dx = x - r.e.bbox.x2;
        if (dx < -0.1 * sp || dx > 2 * sp || y < r.e.bbox.y1 - 0.6 * sp || y > r.e.bbox.y2 + 0.6 * sp) continue;
        if (dx < bd) {
          bd = dx;
          best = r;
        }
      }
      if (best) best.dotXs.push(x);
    }

    // --- accidentals -> heads
    const accs = byCls('Accidental').map((e) => {
      const sp = locate(bcy(e.bbox)).s.sp;
      const kind = classifyAccidental(e, sp);
      return { e, kind, py: accidentalPitchY(e, kind, sp), sp };
    });
    const pairs: { a: (typeof accs)[number]; h: Head; score: number }[] = [];
    for (const a of accs)
      for (const h of pageHeads) {
        const dx = h.x1 - a.e.bbox.x2;
        if (dx < -0.4 * a.sp || dx > 5 * a.sp) continue;
        const dy = Math.abs(h.cy - a.py);
        if (dy > 0.45 * a.sp) continue;
        pairs.push({ a, h, score: dy / a.sp + 0.15 * (dx / a.sp) });
      }
    pairs.sort((p, q) => p.score - q.score);
    const accUsed = new Set<unknown>();
    for (const p of pairs) {
      if (accUsed.has(p.a) || p.h.acc) continue;
      accUsed.add(p.a);
      p.h.acc = p.a.kind;
    }
    if (accUsed.size < accs.length)
      warnings.push(`Página ${page.index + 1}: ${accs.length - accUsed.size} alteración(es) sin nota asociada.`);

    // --- ties
    for (const e of byCls('TieSegment')) {
      const loc = locate(e.start.y);
      const sp = loc.s.sp;
      const y = e.start.y;
      const near = (h: Head) => h.sys === loc.s && Math.abs(h.cy - y) < 1.1 * sp;
      let from: Head | undefined;
      let to: Head | undefined;
      let bf = Infinity;
      let bt = Infinity;
      for (const h of pageHeads) {
        if (!near(h)) continue;
        const df = Math.abs(e.bbox.x1 - h.x2) + 0.5 * Math.abs(h.cy - y);
        if (h.cx < e.bbox.x1 + 0.3 * sp && df < 1.4 * sp && df < bf) {
          bf = df;
          from = h;
        }
        const dt = Math.abs(h.x1 - e.bbox.x2) + 0.5 * Math.abs(h.cy - y);
        if (h.cx > e.bbox.x2 - 0.3 * sp && dt < 1.4 * sp && dt < bt) {
          bt = dt;
          to = h;
        }
      }
      if (from) from.tieStart = true;
      if (to) {
        to.tieStop = true;
        if (from) to.tieFrom = from;
      }
    }

    // --- tuplets
    const tupEls = byCls('Tuplet');
    const sp0 = median(staves.map((s) => s.sp));
    for (const g of cluster(tupEls, 1.5 * sp0, 0.8 * sp0)) {
      const box = groupBox(g);
      const loc = locate(bcy(box));
      const sp = loc.s.sp;
      // digits are filled outlines with curves; the bracket is straight strokes
      const isLines = (e: Elem) => !/[CcSsQqTtAa]/.test(e.d);
      const digits = g.filter((e) => !isLines(e)).sort((a, b) => a.bbox.x1 - b.bbox.x1);
      const hasBracket = g.some((e) => isLines(e) && bw(e.bbox) > 0.8 * sp);
      let actual = 3;
      let normal = 2;
      if (digits.length === 1 && !digitCandidates(digits[0]).includes(3)) {
        if (digits[0].contours >= 1) [actual, normal] = [6, 4];
      } else if (digits.length > 1) warnings.push(`Página ${page.index + 1}: grupo irregular con número de varias cifras; se trató como tresillo.`);
      const ref: TupletRef = { id: ++tupletId, actual, normal };
      const numY = digits.length ? bcy(groupBox(digits)) : bcy(box);
      const sameSide = (c: Chord) => {
        const top = Math.min(...c.heads.map((h) => h.cy));
        return numY < top ? c.up || !c.stem : !c.up || !c.stem;
      };
      let members: Chord[] = [];
      if (hasBracket) {
        // brackets run from the first note to the last note's stem, which for a
        // down stem is the head's left edge: test the heads' extent
        const inBox = (c: Chord) => {
          const x1 = Math.min(...c.heads.map((h) => h.x1));
          const x2 = Math.max(...c.heads.map((h) => h.x2));
          return x2 >= box.x1 - 0.3 * sp && x1 <= box.x2 + 0.3 * sp;
        };
        members = pageChords.filter((c) => c.sys === loc.s && c.staff === loc.staff && !c.grace && inBox(c));
        // two voices under one bracket: keep the voice on the bracket's side
        const ups = members.filter((c) => c.stem && c.up);
        const downs = members.filter((c) => c.stem && !c.up);
        if (ups.some((u) => downs.some((d) => Math.abs(u.anchor - d.anchor) < 0.8 * sp))) {
          const side = members.filter(sameSide);
          if (side.length) members = side;
        }
        for (const r of pageRests)
          if (r.sys === loc.s && r.staff === loc.staff && r.cx >= box.x1 - 0.5 * sp && r.cx <= box.x2 + 0.5 * sp) r.tuplet = ref;
      } else {
        const cx = digits.length ? bcx(groupBox(digits)) : bcx(box);
        const cand = pageChords
          .filter((c) => c.sys === loc.s && c.staff === loc.staff && !c.grace && sameSide(c))
          .sort((a, b) => Math.abs(a.anchor - cx) - Math.abs(b.anchor - cx));
        const first = cand[0];
        if (first) {
          members = [first];
          const primary = first.beams[0];
          if (primary) members = [...primary.chords];
        }
      }
      if (!members.length) warnings.push(`Página ${page.index + 1}: no se pudo asociar un tresillo a sus notas.`);
      for (const c of members) c.tuplet = ref;
    }

    // --- ottava lines
    const ott = byCls('OttavaSegment');
    for (const g of cluster(ott, 1.5 * sp0, 0.5 * sp0)) {
      const box = groupBox(g);
      const loc = locate(bcy(box));
      const shift = bcy(box) < loc.st.top ? 1 : -1;
      for (const h of pageHeads)
        if (h.sys === loc.s && h.staff === loc.staff && h.cx >= box.x1 && h.cx <= box.x2 + loc.s.sp) h.octaveShift = shift;
    }
    if (ott.length) warnings.push(`Página ${page.index + 1}: hay líneas de octava (8va/8vb); se asumió 8va arriba / 8vb abajo.`);

    // --- clefs, key and time signatures
    for (const e of byCls('Clef')) {
      const loc = locate(bcy(e.bbox));
      loc.s.clefs.push({ x: e.bbox.x2, staff: loc.staff, kind: classifyClef(e) });
    }
    for (const s of pageSys) s.clefs.sort((a, b) => a.x - b.x);

    const keyEls = byCls('KeySig');
    for (const g of cluster(keyEls, 0.8 * sp0, 0.1 * sp0)) {
      const box = groupBox(g);
      const loc = locate(bcy(box));
      if (loc.staff !== 0) continue; // all staves share the key; read the top one
      let sharps = 0;
      let flats = 0;
      for (const e of g) {
        const k = classifyAccidental(e, loc.s.sp);
        if (k === 'sharp') sharps++;
        else if (k === 'flat') flats++;
      }
      loc.s.keys.push({ x: box.x1, fifths: sharps >= flats ? sharps : -flats });
    }
    for (const s of pageSys) s.keys.sort((a, b) => a.x - b.x);

    for (const g of cluster(byCls('TimeSig'), 0.5 * sp0, 0.3 * sp0)) {
      const box = groupBox(g);
      const loc = locate(bcy(box));
      loc.s.times.push({ x: box.x1, staff: loc.staff, glyphs: g });
    }

    // --- repeat dots (small blobs drawn with the bar lines)
    for (const e of byCls('BarLine')) {
      if (bh(e.bbox) > 0.8 * sp0 || bw(e.bbox) > 0.8 * sp0) continue;
      const loc = locate(bcy(e.bbox));
      const x = bcx(e.bbox);
      const bar = loc.s.sys.bars.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
      const side = x < bar ? 'left' : 'right';
      if (!loc.s.repeats.some((r) => r.x === bar && r.side === side)) loc.s.repeats.push({ x: bar, side });
    }
  }

  if (!allSys.length) throw new Error('No se reconoció ninguna partitura en los SVG.');

  const staffCount = mode(allSys.map((s) => s.sys.staves.length)) ?? 1;
  if (allSys.some((s) => s.sys.staves.length !== staffCount))
    warnings.push(`Algunos sistemas no tienen ${staffCount} pentagramas; el resultado puede estar desalineado.`);

  // ------------------------------------------------------------ durations
  const blackWidth = median(heads.filter((h) => !h.hollow && !h.small).map((h) => h.x2 - h.x1)) || 1;
  const chordType = (c: Chord): DurType => {
    if (c.heads.some((x) => x.hollow)) {
      if (!c.stem) return median(c.heads.map((x) => x.x2 - x.x1)) > 1.8 * blackWidth ? 'breve' : 'whole';
      return 'half';
    }
    const levels = Math.max(c.beams.length, c.flags);
    return DUR_ORDER[Math.min(DUR_ORDER.indexOf('quarter') + levels, DUR_ORDER.length - 1)];
  };
  const ticks = (type: DurType, dots: number, tup?: TupletRef) => {
    let q = DUR_QUARTERS[type];
    let add = q;
    for (let i = 0; i < dots; i++) {
      add /= 2;
      q += add;
    }
    let t = q * DIVISIONS;
    if (tup) t = (t * tup.normal) / tup.actual;
    return Math.round(t);
  };

  // ------------------------------------------------------------ measures
  interface RawMeasure {
    s: Sys;
    x1: number;
    x2: number;
    chords: Chord[][]; // per staff
    rests: RestL[][];
    newSystem: boolean;
    newPage: boolean;
    repeatStart: boolean;
    repeatEnd: boolean;
  }
  const raw: RawMeasure[] = [];
  let lastPage = -1;
  for (const s of allSys) {
    const bars = s.sys.bars;
    let first = true;
    for (let k = 0; k + 1 < bars.length; k++) {
      const x1 = bars[k];
      const x2 = bars[k + 1];
      const inM = (x: number) => x >= x1 && x < x2;
      const cs: Chord[][] = Array.from({ length: staffCount }, () => []);
      const rs: RestL[][] = Array.from({ length: staffCount }, () => []);
      for (const c of chords) if (c.sys === s && inM(c.anchor)) cs[Math.min(c.staff, staffCount - 1)].push(c);
      for (const r of rests) if (r.sys === s && inM(r.cx)) rs[Math.min(r.staff, staffCount - 1)].push(r);
      if (cs.every((a) => !a.length) && rs.every((a) => !a.length)) continue;
      raw.push({
        s,
        x1,
        x2,
        chords: cs,
        rests: rs,
        newSystem: first,
        newPage: first && s.sys.page !== lastPage,
        repeatStart: s.repeats.some((r) => r.side === 'right' && Math.abs(r.x - x1) < 2 * s.sp),
        repeatEnd: s.repeats.some((r) => r.side === 'left' && Math.abs(r.x - x2) < 2 * s.sp),
      });
      first = false;
      lastPage = s.sys.page;
    }
  }

  // ------------------------------------------------------------ events & voices
  const clefState: ClefKind[] = Array.from({ length: staffCount }, (_, i) => (i === staffCount - 1 && staffCount > 1 ? 'F' : 'G'));
  let keyState = 0;
  const lastSysClef = new Map<Sys, ClefKind[]>();

  const measures: Measure[] = [];
  const sums: number[] = [];
  for (const rm of raw) {
    const s = rm.s;
    // clef at the start of each staff in this measure
    if (rm.newSystem) {
      const start = clefState.slice();
      for (const c of s.clefs) {
        const firstEvent = Math.min(
          ...chords.filter((x) => x.sys === s && x.staff === c.staff).map((x) => x.anchor),
          ...rests.filter((x) => x.sys === s && x.staff === c.staff).map((x) => x.cx),
        );
        if (c.x < firstEvent && c.staff < staffCount) start[c.staff] = c.kind;
      }
      lastSysClef.set(s, start);
      clefState.splice(0, clefState.length, ...start);
      // key at the start of the system (MuseScore repeats it on every system)
      const firstX = Math.min(...chords.filter((x) => x.sys === s).map((x) => x.anchor), ...rests.filter((x) => x.sys === s).map((x) => x.cx));
      const k = s.keys.filter((k) => k.x < firstX);
      keyState = k.length ? k[k.length - 1].fifths : 0;
    }
    for (const k of s.keys) if (k.x >= rm.x1 && k.x < rm.x2 && !rm.newSystem) keyState = k.fifths;

    const clefAt = (staff: number, x: number): ClefKind => {
      let kind = lastSysClef.get(s)?.[staff] ?? clefState[staff];
      for (const c of s.clefs) if (c.staff === staff && c.x < x) kind = c.kind;
      return kind;
    };
    const measureClefs = clefState.map((_, i) => clefAt(i, rm.x1 + 0.01));

    const staves = [];
    let maxSum = 0;
    for (let st = 0; st < staffCount; st++) {
      const items: { x: number; c?: Chord; r?: RestL }[] = [
        ...rm.chords[st].map((c) => ({ x: c.anchor, c })),
        ...rm.rests[st].map((r) => ({ x: r.cx, r })),
      ].sort((a, b) => a.x - b.x);

      // pitch spelling, in time order
      const accState = new Map<number, number>();
      for (const it of items) {
        if (!it.c) continue;
        for (const h of it.c.heads) {
          const staffObj = s.sys.staves[h.staff] ?? s.sys.staves[0];
          const half = staffObj.sp / 2;
          const pos = Math.round((h.cy - staffObj.top) / half);
          const clef = clefAt(h.staff, h.cx);
          const dn = CLEF_TOP_LINE[clef] - pos + 7 * h.octaveShift;
          const step = STEPS[((dn % 7) + 7) % 7];
          const octave = Math.floor(dn / 7);
          let alter: number;
          if (h.acc) {
            alter = ALTER[h.acc];
            accState.set(dn, alter);
          } else if (accState.has(dn)) alter = accState.get(dn)!;
          else if (h.tieFrom?.note && h.tieFrom.note.step === step && h.tieFrom.note.octave === octave) alter = h.tieFrom.note.alter;
          else alter = keyAlter(keyState, step);
          h.note = {
            step,
            octave,
            alter,
            accidental: h.acc,
            staff: st + 1,
            midi: (octave + 1) * 12 + SEMI[step] + alter,
          };
        }
      }
      // tie sanity: both ends must have the same pitch
      for (const it of items)
        for (const h of it.c?.heads ?? []) {
          if (h.tieStop && h.tieFrom?.note && h.note && h.tieFrom.note.midi !== h.note.midi) {
            h.tieStop = false;
            h.tieFrom.tieStart = false;
          }
          if (h.note) {
            h.note.tieStart = h.tieStart;
            h.note.tieStop = h.tieStop;
          }
        }

      // voices: if two things happen at the same x, split by stem direction
      const tol = 0.8 * s.sp;
      let multi = false;
      for (let i = 0; i + 1 < items.length; i++) {
        const a = items[i];
        const b = items[i + 1];
        if (Math.abs(a.x - b.x) < tol && !(a.c?.grace || b.c?.grace)) {
          if (a.c && b.c && a.c.up === b.c.up && a.c.stem && b.c.stem) continue;
          multi = true;
        }
      }
      const mid = (s.sys.staves[st].top + s.sys.staves[st].bottom) / 2;
      const voiceOf = (it: (typeof items)[number]): number => {
        if (!multi) return 0;
        if (it.c) return it.c.stem ? (it.c.up ? 0 : 1) : 0;
        // a rest sharing its column with a chord takes the other voice
        const partner = items.find((o) => o !== it && o.c && Math.abs(o.x - it.x) < tol);
        if (partner?.c) return partner.c.up ? 1 : 0;
        return it.r!.cy > mid + 0.5 * s.sp ? 1 : 0;
      };
      const voices: MusicEvent[][] = [[], []];
      for (const it of items) {
        const v = voiceOf(it);
        let ev: MusicEvent;
        if (it.c) {
          const c = it.c;
          const type = chordType(c);
          // dots of different heads share a column; a second column = double dot
          const dots = columns(c.heads.flatMap((h) => h.dotXs), 0.3 * s.sp);
          ev = {
            kind: 'chord',
            x: it.x,
            notes: c.heads.map((h) => h.note!).filter(Boolean),
            type,
            dots,
            duration: c.grace ? 0 : ticks(type, dots, c.tuplet),
            tuplet: c.tuplet && !c.grace ? { actual: c.tuplet.actual, normal: c.tuplet.normal } : undefined,
            grace: c.grace ? { slash: !!c.stem?.slash } : undefined,
            stem: c.stem ? (c.up ? 'up' : 'down') : undefined,
            beams: beamValues(c),
            clef: clefAt(st, it.x),
            staff: st + 1,
            voice: v,
          };
          (ev as MusicEvent & { _tid?: number })._tid = c.tuplet?.id;
        } else {
          const r = it.r!;
          const type: DurType = r.type === 'block' ? 'whole' : r.type;
          ev = {
            kind: 'rest',
            x: it.x,
            notes: [],
            type,
            dots: columns(r.dotXs, 0.3 * s.sp),
            duration: ticks(type, columns(r.dotXs, 0.3 * s.sp), r.tuplet),
            tuplet: r.tuplet ? { actual: r.tuplet.actual, normal: r.tuplet.normal } : undefined,
            clef: clefAt(st, it.x),
            staff: st + 1,
            voice: v,
          };
          (ev as MusicEvent & { _tid?: number; _whole?: boolean })._tid = r.tuplet?.id;
          (ev as MusicEvent & { _whole?: boolean })._whole = r.type === 'whole' || r.type === 'block';
        }
        voices[v].push(ev);
      }
      for (const voice of voices) markTuplets(voice);
      const used = voices.filter((v) => v.length);
      for (const v of used) {
        const onlyWhole = v.length === 1 && (v[0] as MusicEvent & { _whole?: boolean })._whole;
        if (!onlyWhole) maxSum = Math.max(maxSum, v.reduce((a, e) => a + e.duration, 0));
      }
      staves.push({ voices: used.length ? used : [[]] });
    }
    sums.push(maxSum);
    measures.push({
      number: 0,
      implicit: false,
      duration: 0,
      key: keyState,
      time: { beats: 4, beatType: 4 },
      clefs: measureClefs,
      staves,
      newSystem: rm.newSystem,
      newPage: rm.newPage,
      page: s.sys.page,
      repeatStart: rm.repeatStart,
      repeatEnd: rm.repeatEnd,
      region: { page: s.sys.page, x1: rm.x1, x2: rm.x2, y1: s.sys.top - 4 * s.sp, y2: s.sys.bottom + 4 * s.sp },
    });
    if (rm.newSystem) clefState.splice(0, clefState.length, ...measureClefs);
    // carry the clef in effect at the end of this measure
    for (let i = 0; i < staffCount; i++) clefState[i] = clefAt(i, rm.x2 + 0.01);
  }

  // ------------------------------------------------------------ time signatures
  // Time-signature glyphs mark where a meter starts; its value comes from the
  // denominator glyph plus the most common filled-measure length.
  const timeMarks: { index: number; glyphs: Elem[]; sp: number; staffMid: number }[] = [];
  raw.forEach((rm, i) => {
    for (const t of rm.s.times)
      if (t.staff === 0 && t.x >= rm.x1 - 0.5 * rm.s.sp && t.x < rm.x2) {
        const st = rm.s.sys.staves[0];
        if (!timeMarks.some((m) => m.index === i)) timeMarks.push({ index: i, glyphs: t.glyphs, sp: rm.s.sp, staffMid: (st.top + st.bottom) / 2 });
      }
  });
  if (!timeMarks.length || timeMarks[0].index !== 0) timeMarks.unshift({ index: 0, glyphs: [], sp: 1, staffMid: 0 });
  const merged: typeof timeMarks = [];
  for (const m of timeMarks) if (!merged.length || merged[merged.length - 1].index !== m.index) merged.push(m);

  for (let r = 0; r < merged.length; r++) {
    const from = merged[r].index;
    const to = r + 1 < merged.length ? merged[r + 1].index : measures.length;
    const region = sums.slice(from, to);
    const body = region.slice(from === 0 && region.length > 2 ? 1 : 0).filter((v) => v > 0);
    const cap = mode(body) ?? DIVISIONS * 4;
    const time = readTime(merged[r].glyphs, merged[r].staffMid, cap);
    if (!time.fromGlyph && merged[r].glyphs.length) warnings.push(`No se pudo leer la cifra de compás en el compás ${from + 1}; se dedujo ${time.beats}/${time.beatType}.`);
    for (let i = from; i < to; i++) {
      measures[i].time = time;
      measures[i].duration = (time.beats * 4 * DIVISIONS) / time.beatType;
    }
  }

  // ------------------------------------------------------------ numbering, pickup, rests
  let num = 1;
  measures.forEach((m, i) => {
    const sum = sums[i];
    if (i === 0 && sum > 0 && sum < m.duration) {
      m.implicit = true;
      m.duration = sum;
      m.number = 0;
    } else m.number = num++;
    if (sum > m.duration) warnings.push(`Compás ${m.number}: las figuras suman más que el compás (${sum / DIVISIONS} > ${m.duration / DIVISIONS} negras).`);
    for (const st of m.staves)
      for (const v of st.voices) {
        if (v.length === 1 && (v[0] as MusicEvent & { _whole?: boolean })._whole) {
          v[0].duration = m.duration;
          v[0].measureRest = true;
        }
        for (const e of v) {
          delete (e as MusicEvent & { _whole?: boolean })._whole;
          delete (e as MusicEvent & { _tid?: number })._tid;
        }
      }
  });

  const short = measures.filter((m, i) => sums[i] > 0 && sums[i] < m.duration && !m.implicit).length;
  if (short) warnings.push(`${short} compás(es) quedaron incompletos; se rellenaron con silencios invisibles.`);
  if (measures.some((m) => m.repeatStart || m.repeatEnd)) warnings.push('La partitura tiene repeticiones: el MIDI las toca una sola vez.');

  return { title: opts.title ?? 'Partitura', composer: opts.composer, staffCount, divisions: DIVISIONS, measures, warnings };
}

// ---------------------------------------------------------------- helpers

/** Number of distinct x positions (within tol). */
function columns(xs: number[], tol: number): number {
  const s = [...xs].sort((a, b) => a - b);
  let n = 0;
  let last = -Infinity;
  for (const x of s) {
    if (x - last > tol) n++;
    last = x;
  }
  return n;
}

function beamValues(c: Chord): BeamValue[] | undefined {
  if (!c.stem || !c.beams.length) return undefined;
  const out: BeamValue[] = [];
  c.beams.forEach((b, level) => {
    let v: BeamValue;
    if (b.chords.length === 1) v = bcx(b.bbox) > c.stem!.x ? 'forward hook' : 'backward hook';
    else if (b.chords[0] === c) v = 'begin';
    else if (b.chords[b.chords.length - 1] === c) v = 'end';
    else v = 'continue';
    const prev = out[level];
    if (prev && prev !== v) v = 'continue';
    out[level] = v;
  });
  return out.filter(Boolean);
}

function markTuplets(voice: MusicEvent[]) {
  type T = MusicEvent & { _tid?: number };
  for (let i = 0; i < voice.length; i++) {
    const e = voice[i] as T;
    if (!e.tuplet || e._tid === undefined) continue;
    const prev = voice[i - 1] as T | undefined;
    const next = voice[i + 1] as T | undefined;
    if (!prev || prev._tid !== e._tid) e.tuplet.start = true;
    if (!next || next._tid !== e._tid) e.tuplet.stop = true;
  }
}

function readTime(
  glyphs: Elem[],
  staffMid: number,
  capacity: number,
): { beats: number; beatType: number; symbol?: 'common' | 'cut'; fromGlyph: boolean } {
  const capQ = capacity / DIVISIONS;
  const fallback = () => {
    const beatType = Number.isInteger(capQ) ? 4 : Number.isInteger(capQ * 2) ? 8 : 16;
    return { beats: Math.round((capQ * beatType) / 4), beatType, fromGlyph: false };
  };
  if (!glyphs.length) return fallback();
  const top = glyphs.filter((g) => bcy(g.bbox) < staffMid);
  const bottom = glyphs.filter((g) => bcy(g.bbox) >= staffMid);
  if (!top.length || !bottom.length) {
    // a single symbol: common time (C) or cut time
    const g = glyphs[0];
    const tall = bh(g.bbox) > 2.6 * (bw(g.bbox) / 1.2);
    return tall ? { beats: 2, beatType: 2, symbol: 'cut', fromGlyph: true } : { beats: 4, beatType: 4, symbol: 'common', fromGlyph: true };
  }
  let beatType: number;
  if (bottom.length >= 2) beatType = 16;
  else {
    const cands = digitCandidates(bottom[0]);
    beatType = cands.includes(8) ? 8 : cands.includes(4) ? 4 : cands.includes(2) ? 2 : 4;
  }
  const beats = (capQ * beatType) / 4;
  const topCands = top.length === 1 ? digitCandidates(top[0]) : null;
  if (Number.isInteger(beats) && beats > 0 && (!topCands || topCands.includes(beats) || beats >= 10))
    return { beats, beatType, fromGlyph: true };
  // capacity disagrees with the glyphs: trust the digit shapes
  if (topCands) {
    const guess = topCands.includes(4) ? 4 : topCands.includes(3) ? 3 : topCands[0];
    return { beats: guess, beatType, fromGlyph: true };
  }
  return fallback();
}
