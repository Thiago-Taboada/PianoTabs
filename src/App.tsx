import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { buildScore } from './core/build';
import { isMuseScoreSvg } from './core/extract';
import { toMidi } from './core/midi';
import { toMusicXML } from './core/musicxml';
import { sortPages } from './core/pages';
import type { Score } from './core/types';
import { download, safeName } from './download';
// heavy libraries load only when needed
const ScorePreview = lazy(() => import('./ScorePreview').then((m) => ({ default: m.ScorePreview })));

interface Loaded {
  title: string;
  pages: { name: string; svg: string; url: string }[];
  score: Score | null;
  xml: string;
  error?: string;
}

const countNotes = (s: Score) =>
  s.measures.reduce((a, m) => a + m.staves.reduce((b, st) => b + st.voices.reduce((c, v) => c + v.reduce((d, e) => d + e.notes.length, 0), 0), 0), 0);

async function readFiles(list: FileList | File[], titleOverride?: string): Promise<Loaded | null> {
  const files = sortPages([...list].filter((f) => f.name.toLowerCase().endsWith('.svg')));
  if (!files.length) return null;
  const pages = await Promise.all(
    files.map(async (f) => {
      const svg = await f.text();
      return { name: f.name, svg, url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) };
    }),
  );
  // folder name when a folder was picked, otherwise a neutral title
  const rel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
  const title = titleOverride ?? (rel && rel.includes('/') ? rel.split('/').slice(-2, -1)[0] : 'Partitura');
  const valid = pages.filter((p) => isMuseScoreSvg(p.svg));
  if (!valid.length) return { title, pages, score: null, xml: '', error: 'Estos SVG no parecen páginas exportadas por MuseScore (no tienen pentagramas etiquetados).' };
  try {
    const score = buildScore(valid.map((p) => p.svg), { title });
    return { title, pages: valid, score, xml: toMusicXML(score) };
  } catch (e) {
    return { title, pages: valid, score: null, xml: '', error: e instanceof Error ? e.message : String(e) };
  }
}

export default function App() {
  const [data, setData] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [bpm, setBpm] = useState(100);
  const [view, setView] = useState<'both' | 'original' | 'rebuilt'>('both');

  const load = useCallback(async (files: FileList | File[]) => {
    setBusy(true);
    data?.pages.forEach((p) => URL.revokeObjectURL(p.url));
    const res = await readFiles(files);
    setData(res ?? { title: '', pages: [], score: null, xml: '', error: 'No se seleccionó ningún archivo .svg.' });
    setBusy(false);
  }, [data]);

  // Dev only: /?demo=Tabs/<folder> loads score_0.svg, score_1.svg… from the dev server.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const folder = new URLSearchParams(location.search).get('demo');
    if (!folder) return;
    (async () => {
      const files: File[] = [];
      for (let i = 0; i < 50; i++) {
        const res = await fetch(`/${folder}/score_${i}.svg`);
        if (!res.ok || !(res.headers.get('content-type') ?? '').includes('svg')) break;
        files.push(new File([await res.text()], `score_${i}.svg`));
      }
      const loaded = await readFiles(files, folder.split('/').pop());
      if (loaded) setData(loaded);
    })();
  }, []);

  const setTitle = (title: string) => {
    if (!data?.score) return;
    const score = { ...data.score, title };
    setData({ ...data, title, score, xml: toMusicXML(score) });
  };

  const name = safeName(data?.title ?? 'partitura');
  const stats = useMemo(() => (data?.score ? { measures: data.score.measures.length, notes: countNotes(data.score) } : null), [data]);

  return (
    <div className="app">
      <header>
        <h1>PianoTabs</h1>
        <p className="sub">Convierte las páginas SVG de una partitura de MuseScore en PDF, MusicXML y MIDI. Todo se procesa en tu navegador.</p>
      </header>

      <label
        className={`drop ${drag ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void load(e.dataTransfer.files);
        }}
      >
        <input type="file" accept=".svg,image/svg+xml" multiple hidden onChange={(e) => e.target.files && void load(e.target.files)} />
        <strong>{busy ? 'Leyendo…' : 'Arrastra aquí score_0.svg, score_1.svg…'}</strong>
        <span>o haz clic para elegir los archivos (todas las páginas de una misma partitura)</span>
      </label>
      <p className="hint">
        ¿Tienes las páginas en una carpeta?{' '}
        <label className="link">
          Elegir carpeta
          <input
            type="file"
            hidden
            multiple
            {...({ webkitdirectory: '' } as Record<string, string>)}
            onChange={(e) => e.target.files && void load(e.target.files)}
          />
        </label>
      </p>

      {data?.error && <p className="error">{data.error}</p>}

      {data?.score && stats && (
        <>
          <section className="panel">
            <div className="row">
              <label className="field">
                Título
                <input value={data.title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <div className="stats">
                {data.pages.length} página{data.pages.length === 1 ? '' : 's'} · {stats.measures} compases · {stats.notes} notas ·{' '}
                {data.score.measures[0]?.time.beats}/{data.score.measures[0]?.time.beatType}
              </div>
            </div>
            <div className="row downloads">
              <button
                onClick={async () => {
                  setBusy(true);
                  try {
                    const { svgPagesToPdf } = await import('./core/pdf');
                    download(await svgPagesToPdf(data.pages.map((p) => p.svg), data.title), `${name}.pdf`);
                  } finally {
                    setBusy(false);
                  }
                }}
                disabled={busy}
              >
                Descargar PDF
              </button>
              <button onClick={() => download(data.xml, `${name}.musicxml`, 'application/vnd.recordare.musicxml+xml')}>Descargar MusicXML</button>
              <button onClick={() => download(toMidi(data.score!, { bpm }), `${name}.mid`, 'audio/midi')}>Descargar MIDI</button>
              <label className="field small">
                Tempo (♩/min)
                <input type="number" min={20} max={300} value={bpm} onChange={(e) => setBpm(Number(e.target.value) || 100)} />
              </label>
            </div>
            {data.score.warnings.length > 0 && (
              <details className="warnings">
                <summary>
                  {data.score.warnings.length} aviso{data.score.warnings.length === 1 ? '' : 's'} de la lectura
                </summary>
                <ul>
                  {data.score.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
            <p className="note">
              El PDF es una copia exacta de las páginas. El MusicXML y el MIDI se reconstruyen leyendo el dibujo: revisa la vista previa antes de usarlos.
            </p>
          </section>

          <div className="tabs">
            {(
              [
                ['both', 'Comparar'],
                ['original', 'Original'],
                ['rebuilt', 'Reconstrucción'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>
                {label}
              </button>
            ))}
          </div>
          <div className={`views ${view}`}>
            {view !== 'rebuilt' && (
              <div className="original">
                {data.pages.map((p) => (
                  <img key={p.name} src={p.url} alt={p.name} />
                ))}
              </div>
            )}
            {view !== 'original' && (
              <div className="rebuilt">
                <Suspense fallback={<p className="note">Cargando vista previa…</p>}>
                  <ScorePreview xml={data.xml} />
                </Suspense>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
