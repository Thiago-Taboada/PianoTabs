// Dev tool: crop measures out of the original pages next to what was read.
//   npx tsx scripts/crop.ts "Tabs/Frank Sinatra - Fly me to the moon" 7 23 54
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildScore } from '../src/core/build';
import { sortPages } from '../src/core/pages';

const dir = process.argv[2];
const wanted = process.argv.slice(3).map(Number);
const files = sortPages(readdirSync(dir).filter((f) => f.endsWith('.svg')));
const svgs = files.map((f) => readFileSync(join(dir, f), 'utf8'));
const score = buildScore(svgs);
let html = '<html><body style="font:13px monospace">';
for (const m of score.measures) {
  if (wanted.length && !wanted.includes(m.number)) continue;
  const r = m.region;
  const w = r.x2 - r.x1 + 40;
  const h = r.y2 - r.y1;
  const scale = 420 / w;
  const inner = svgs[r.page].replace(/<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  html += `<h3>m${m.number} (p${r.page + 1})</h3><svg width="${w * scale}" height="${h * scale}" viewBox="${r.x1 - 20} ${r.y1} ${w} ${h}" style="border:1px solid #ccc">${inner}</svg><pre>`;
  m.staves.forEach((st, i) =>
    st.voices.forEach((v, vi) =>
      (html += `s${i + 1}v${vi + 1}: ${v
        .map((e) => (e.kind === 'rest' ? 'R' : e.notes.map((n) => n.step + (n.alter > 0 ? '#' : n.alter < 0 ? 'b' : '') + n.octave).join('+')) + ':' + e.type + '.'.repeat(e.dots) + (e.tuplet ? '³' : '') + (e.grace ? '(g)' : '') + '@' + e.x.toFixed(0))
        .join('  ')}\n`),
    ),
  );
  html += '</pre>';
}
mkdirSync('out', { recursive: true });
writeFileSync('out/crops.html', html + '</body></html>');
console.log('out/crops.html');
