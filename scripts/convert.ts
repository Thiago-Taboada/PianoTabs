// Convert a folder of MuseScore SVG pages to MusicXML + MIDI.
//   npm run convert -- "Tabs/John Lennon - Imagine"     (or a folder of folders)
import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildScore } from '../src/core/build';
import { toMusicXML } from '../src/core/musicxml';
import { toMidi } from '../src/core/midi';
import { sortPages } from '../src/core/pages';

const target = process.argv[2] ?? 'Tabs';
const verbose = process.argv.includes('-v');

const folders = (dir: string): string[] => {
  const entries = readdirSync(dir);
  if (entries.some((f) => f.endsWith('.svg'))) return [dir];
  return entries.map((f) => join(dir, f)).filter((f) => statSync(f).isDirectory()).flatMap(folders);
};

mkdirSync('out', { recursive: true });
for (const dir of folders(target)) {
  const files = sortPages(readdirSync(dir).filter((f) => f.endsWith('.svg')));
  const title = basename(dir);
  const score = buildScore(files.map((f) => readFileSync(join(dir, f), 'utf8')), { title });
  writeFileSync(join('out', `${title}.musicxml`), toMusicXML(score));
  writeFileSync(join('out', `${title}.mid`), toMidi(score));

  const notes = score.measures.reduce((a, m) => a + m.staves.reduce((b, s) => b + s.voices.reduce((c, v) => c + v.reduce((d, e) => d + e.notes.length, 0), 0), 0), 0);
  let bad = 0;
  const lines: string[] = [];
  for (const m of score.measures) {
    const per = m.staves.map((s) => s.voices.map((v) => v.reduce((a, e) => a + e.duration, 0) / score.divisions));
    const ok = per.every((vs) => vs.every((d) => Math.abs(d - m.duration / score.divisions) < 1e-6));
    if (!ok) bad++;
    if (verbose || !ok)
      lines.push(
        `  m${m.number}${m.newSystem ? '*' : ''} p${m.page + 1} ${m.time.beats}/${m.time.beatType} key=${m.key} clefs=${m.clefs.join('')} len=${m.duration / score.divisions}  ` +
          per.map((vs, i) => `s${i + 1}[${vs.join(',')}]`).join(' ') +
          (verbose ? '' : '  <-- ' + m.staves.map((s) => s.voices.map((v) => v.map((e) => (e.kind === 'rest' ? 'r' : '') + e.type + '.'.repeat(e.dots) + (e.tuplet ? '³' : '')).join(' ')).join(' | ')).join(' || ')),
      );
  }
  console.log(`\n## ${title}: ${score.measures.length} compases, ${notes} notas, ${score.staffCount} pentagramas; compases con duración irregular: ${bad}`);
  for (const w of score.warnings) console.log('  ! ' + w);
  for (const l of lines) console.log(l);
}
