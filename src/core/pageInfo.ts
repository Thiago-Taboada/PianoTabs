// A quick look at one SVG page, used to decide whether it belongs with the
// pages already loaded (same score) before adding it.
import { parsePage } from './extract';
import { findStaves, findSystems } from './layout';
import { bcy, bh, bw } from './svgPath';
import { classifyAccidental, digitCandidates, noteheadInfo } from './glyphs';

export interface PageInfo {
  ok: boolean;
  reason?: string;
  width: number;
  height: number;
  /** staff space relative to the page width (the score's scale) */
  scale: number;
  stavesPerSystem: number;
  systems: number;
  /** key signature on the first system (fifths) */
  key: number;
  /** time signature printed at the top of the page, if any ("4/4", "C", "?") */
  time: string | null;
  /** black notehead width in staff spaces (tells the music font apart) */
  headWidth: number;
  /** shape signature of the most common black notehead (same font = same signature) */
  headSig: string;
  fingerprint: string;
}

const median = (a: number[]) => {
  const s = [...a].sort((p, q) => p - q);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export function pageInfo(svg: string): PageInfo {
  const page = parsePage(svg);
  const base = { width: page.width, height: page.height, scale: 0, stavesPerSystem: 0, systems: 0, key: 0, time: null, headWidth: 0, headSig: '' };
  const fingerprint = `${svg.length}:${svg.slice(0, 200)}:${svg.slice(-200)}`;
  const staves = findStaves(page);
  if (!staves.length) return { ...base, ok: false, reason: 'no tiene pentagramas de MuseScore', fingerprint };
  const systems = findSystems(page, staves);
  const sp = median(staves.map((s) => s.sp));
  const first = systems[0];
  const top = first.staves[0];

  const firstNoteX = Math.min(
    ...page.elems.filter((e) => (e.cls === 'Note' || e.cls === 'Rest') && bcy(e.bbox) >= top.top - 4 * sp && bcy(e.bbox) <= top.bottom + 4 * sp).map((e) => e.bbox.x1),
  );
  let sharps = 0;
  let flats = 0;
  for (const e of page.elems) {
    if (e.cls !== 'KeySig' || e.bbox.x1 > firstNoteX) continue;
    const y = bcy(e.bbox);
    if (y < top.top - 2 * sp || y > top.bottom + 2 * sp) continue;
    const k = classifyAccidental(e, sp);
    if (k === 'sharp') sharps++;
    else if (k === 'flat') flats++;
  }

  const tsig = page.elems.filter((e) => e.cls === 'TimeSig' && bcy(e.bbox) >= top.top - sp && bcy(e.bbox) <= top.bottom + sp && e.bbox.x1 < firstNoteX);
  let time: string | null = null;
  if (tsig.length === 1) time = bh(tsig[0].bbox) > 2.6 * bw(tsig[0].bbox) / 1.2 ? 'C|' : 'C';
  else if (tsig.length > 1) {
    const mid = (top.top + top.bottom) / 2;
    const digit = (up: boolean) => {
      const g = tsig.filter((e) => bcy(e.bbox) < mid === up);
      if (g.length !== 1) return '?';
      const c = digitCandidates(g[0]);
      return c.length === 1 ? String(c[0]) : '?';
    };
    time = `${digit(true)}/${digit(false)}`;
  }

  const heads = page.elems.filter((e) => e.cls === 'Note').map((e) => ({ e, i: noteheadInfo(e, sp) }));
  const black = heads.filter((h) => !h.i.hollow && !h.i.small);
  const headWidth = median(black.map((h) => bw(h.e.bbox))) / sp;
  const sigs = new Map<string, number>();
  for (const h of black) {
    const k = `${h.e.commands}:${(bw(h.e.bbox) / sp).toFixed(2)}x${(bh(h.e.bbox) / sp).toFixed(2)}`;
    sigs.set(k, (sigs.get(k) ?? 0) + 1);
  }
  const headSig = [...sigs].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

  return {
    ok: true,
    width: page.width,
    height: page.height,
    scale: sp / (page.width || 1),
    stavesPerSystem: median(systems.map((s) => s.staves.length)),
    systems: systems.length,
    key: sharps >= flats ? sharps : -flats,
    time,
    headWidth,
    headSig,
    fingerprint,
  };
}

const keyName = (k: number) => (k === 0 ? 'sin alteraciones' : k > 0 ? `${k} sostenido${k > 1 ? 's' : ''}` : `${-k} bemol${k < -1 ? 'es' : ''}`);

/**
 * Can `cand` join the pages already loaded? Errors mean it is almost certainly
 * another score; warnings are worth a look but can be legitimate.
 */
export function checkCompatible(existing: PageInfo[], cand: PageInfo): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!cand.ok) return { errors: [`no parece una página de MuseScore (${cand.reason})`], warnings };
  if (existing.some((p) => p.fingerprint === cand.fingerprint)) errors.push('esa página ya está en la lista');
  const ref = existing.find((p) => p.ok);
  if (!ref) return { errors, warnings };

  const aspect = (p: PageInfo) => p.height / p.width;
  if (Math.abs(aspect(cand) - aspect(ref)) / aspect(ref) > 0.02) errors.push('el tamaño de página es distinto');
  if (Math.abs(cand.scale - ref.scale) / ref.scale > 0.03) errors.push('el pentagrama tiene otro tamaño');
  if (cand.stavesPerSystem !== ref.stavesPerSystem)
    errors.push(`tiene ${cand.stavesPerSystem} pentagrama(s) por sistema y la partitura ${ref.stavesPerSystem}`);
  const sigs = new Set(existing.map((p) => p.headSig).filter(Boolean));
  if (
    (ref.headWidth && cand.headWidth && Math.abs(cand.headWidth - ref.headWidth) / ref.headWidth > 0.06) ||
    (cand.headSig && sigs.size && !sigs.has(cand.headSig))
  )
    errors.push('usa otra tipografía musical');

  if (!existing.some((p) => p.key === cand.key))
    warnings.push(`su armadura (${keyName(cand.key)}) no coincide con la de las otras páginas (${keyName(ref.key)})`);
  const refTime = existing.find((p) => p.time)?.time;
  if (cand.time && refTime && cand.time !== refTime && !cand.time.includes('?') && !refTime.includes('?'))
    warnings.push(`empieza con compás ${cand.time} y la partitura está en ${refTime}`);
  else if (cand.time && existing.length && existing.every((p) => p.time === null))
    warnings.push('tiene cifra de compás al principio: ¿no será la primera página?');
  return { errors, warnings };
}
