// Dev tool: how every distinct glyph shape is classified.  npx tsx scripts/classify-report.ts Tabs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parsePage } from '../src/core/extract';
import { pageLayout, nearestStaff } from '../src/core/layout';
import { bw, bh, bcy } from '../src/core/svgPath';
import { classifyAccidental, classifyClef, classifyRest, flagCount, noteheadInfo } from '../src/core/glyphs';

const root = process.argv[2] ?? 'Tabs';
for (const song of readdirSync(root)) {
  const dir = join(root, song);
  if (!statSync(dir).isDirectory()) continue;
  console.log('\n## ' + song);
  const seen = new Map<string, number>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.svg')).sort()) {
    const page = parsePage(readFileSync(join(dir, f), 'utf8'));
    const { sp, staves } = pageLayout(page);
    for (const e of page.elems) {
      let label = '';
      if (e.cls === 'Note') {
        const i = noteheadInfo(e, sp);
        label = `${i.hollow ? 'hollow' : 'black'}${i.small ? ' small' : ''}`;
      } else if (e.cls === 'Accidental' || e.cls === 'KeySig') label = classifyAccidental(e, sp);
      else if (e.cls === 'Clef') label = classifyClef(e);
      else if (e.cls === 'Hook') label = `flags=${flagCount(e, sp)}`;
      else if (e.cls === 'Rest') label = classifyRest(e, sp, nearestStaff(staves, bcy(e.bbox))!.staff.top);
      else continue;
      const key = `${e.cls.padEnd(10)} ${(bw(e.bbox) / sp).toFixed(1)}x${(bh(e.bbox) / sp).toFixed(1)} c${e.contours} k${e.commands} -> ${label}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  for (const [k, n] of [...seen].sort()) console.log(`${k}  (x${n})`);
}
