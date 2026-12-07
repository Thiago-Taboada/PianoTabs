// Dev tool: renders every distinct glyph shape per class, normalised to staff
// space, so the classifiers can be checked by eye.  npx tsx scripts/gallery.ts Tabs
import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parsePage } from '../src/core/extract';
import { pageLayout } from '../src/core/layout';
import { bw, bh } from '../src/core/svgPath';

const root = process.argv[2] ?? 'Tabs';
const only = process.argv[3]?.split(',');
const classes = only ?? ['Note', 'Rest', 'Hook', 'Clef', 'Accidental', 'KeySig', 'TimeSig', 'NoteDot', 'Tuplet', 'Articulation', 'BarLine', 'Beam'];

let html = '<html><body style="font:11px sans-serif">';
for (const song of readdirSync(root)) {
  const dir = join(root, song);
  if (!statSync(dir).isDirectory()) continue;
  html += `<h2>${song}</h2>`;
  const groups = new Map<string, { d: string; sp: number; n: number; x: number; y: number; w: number; h: number; where: string }>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.svg')).sort()) {
    const page = parsePage(readFileSync(join(dir, f), 'utf8'));
    const { sp } = pageLayout(page);
    for (const e of page.elems) {
      if (!classes.includes(e.cls)) continue;
      const w = bw(e.bbox) / sp;
      const h = bh(e.bbox) / sp;
      const key = `${e.cls}|${w.toFixed(1)}|${h.toFixed(1)}|${e.contours}|${e.commands}`;
      const g = groups.get(key);
      if (g) g.n++;
      else groups.set(key, { d: e.d, sp, n: 1, x: e.bbox.x1, y: e.bbox.y1, w: bw(e.bbox), h: bh(e.bbox), where: `${f}@${e.bbox.x1.toFixed(0)},${e.bbox.y1.toFixed(0)}` });
    }
  }
  for (const cls of classes) {
    const items = [...groups.entries()].filter(([k]) => k.startsWith(cls + '|')).sort((a, b) => b[1].n - a[1].n);
    if (!items.length) continue;
    html += `<h3>${cls}</h3><div style="display:flex;flex-wrap:wrap;gap:6px">`;
    for (const [k, g] of items) {
      const [, w, h, c, cmd] = k.split('|');
      const pad = g.sp * 0.5;
      const scale = 14 / g.sp;
      html += `<div style="border:1px solid #ccc;padding:3px;text-align:center"><svg width="${(g.w + 2 * pad) * scale}" height="${(g.h + 2 * pad) * scale}" viewBox="${g.x - pad} ${g.y - pad} ${g.w + 2 * pad} ${g.h + 2 * pad}"><path d="${g.d}" fill="#000" stroke="#000" stroke-width="${g.sp * 0.12}"/></svg><br>x${g.n} ${w}×${h}<br>c${c} k${cmd}<br><span style="color:#888">${g.where}</span></div>`;
    }
    html += '</div>';
  }
}
html += '</body></html>';
mkdirSync('out', { recursive: true });
writeFileSync('out/gallery.html', html);
console.log('out/gallery.html');
