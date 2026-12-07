import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildScore } from './core/build';
import { toMidi } from './core/midi';
import { toMusicXML } from './core/musicxml';
import { checkCompatible, pageInfo } from './core/pageInfo';
import { sortPages } from './core/pages';
import { subsetScore } from './core/subset';
import type { Score } from './core/types';
import { download, safeName } from './download';
import { PageList, type PageItem } from './PageList';
import { Player, type PlayerState } from './player';
import { PlayerBar } from './PlayerBar';

// heavy libraries load only when needed
const ScorePreview = lazy(() => import('./ScorePreview').then((m) => ({ default: m.ScorePreview })));

interface Notice {
  id: number;
  kind: 'error' | 'warn';
  text: string;
}

let nextId = 1;

/** "John Lennon - Imagine" -> composer "John Lennon", title "Imagine" */
function splitFolderName(name: string): { title: string; composer: string } {
  const m = name.split(' - ');
  return m.length >= 2 ? { composer: m[0].trim(), title: m.slice(1).join(' - ').trim() } : { title: name.trim(), composer: '' };
}

const countNotes = (s: Score) =>
  s.measures.reduce((a, m) => a + m.staves.reduce((b, st) => b + st.voices.reduce((c, v) => c + v.reduce((d, e) => d + e.notes.length, 0), 0), 0), 0);

/** "1-3, 5" for a list of 1-based page numbers */
function rangeLabel(nums: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}-${nums[j]}` : `${nums[i]}`);
    i = j;
  }
  return out.join(', ');
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export default function App() {
  const [pages, setPages] = useState<PageItem[]>([]);
  const [title, setTitle] = useState('');
  const [composer, setComposer] = useState('');
  const [notices, setNotices] = useState<Notice[]>([]);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [bpm, setBpm] = useState(100);
  const [view, setView] = useState<'both' | 'original' | 'rebuilt'>('both');
  const [play, setPlay] = useState<{ state: PlayerState; measure: number }>({ state: 'stopped', measure: 0 });
  const player = useRef<Player | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  // ---------------------------------------------------------------- score
  const built = useMemo(() => {
    if (!pages.length) return { score: null as Score | null, error: '' };
    try {
      return { score: buildScore(pages.map((p) => p.svg)), error: '' };
    } catch (e) {
      return { score: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [pages]);
  const score = useMemo(
    () => (built.score ? { ...built.score, title: title || 'Partitura', composer: composer || undefined } : null),
    [built.score, title, composer],
  );
  // What is shown and played: only the selected pages (export uses the same selection).
  const selKey = pages.map((p) => (p.selected ? 1 : 0)).join('');
  const active = useMemo(() => {
    if (!score) return null;
    const sel = [...selKey].flatMap((c, i) => (c === '1' ? [i] : []));
    if (!sel.length) return null;
    return sel.length === selKey.length ? score : subsetScore(score, sel);
  }, [score, selKey]);
  const previewXml = useDebounced(useMemo(() => (active?.measures.length ? toMusicXML(active) : ''), [active]), 400);

  // ---------------------------------------------------------------- player
  useEffect(() => {
    const p = new Player();
    p.onChange = (state, measure) => setPlay({ state, measure });
    player.current = p;
    if (import.meta.env.DEV) (window as unknown as { __player: Player }).__player = p;
    return () => p.dispose();
  }, []);
  const playScore = active?.measures.length ? active : null;
  useEffect(() => {
    if (playScore) player.current?.setScore(playScore);
    else player.current?.stop();
  }, [playScore]);
  useEffect(() => player.current?.setTempo(bpm), [bpm]);

  // ---------------------------------------------------------------- pages
  const notify = (kind: Notice['kind'], text: string) => setNotices((n) => [...n, { id: nextId++, kind, text }]);

  const addFiles = useCallback(async (list: File[], replace: boolean) => {
    const files = sortPages(list.filter((f) => f.name.toLowerCase().endsWith('.svg')));
    if (!files.length) {
      notify('error', 'No se seleccionó ningún archivo .svg.');
      return;
    }
    setBusy(true);
    const hadPages = pagesRef.current.length > 0;
    if (replace) {
      pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url));
      setNotices([]);
    }
    const accepted: PageItem[] = replace ? [] : [...pagesRef.current];
    const added: PageItem[] = [];
    for (const f of files) {
      const svg = await f.text();
      const info = pageInfo(svg);
      const { errors, warnings } = checkCompatible(
        accepted.map((p) => p.info),
        info,
      );
      if (errors.length) {
        notify('error', `«${f.name}» no se añadió: ${errors.join('; ')}.`);
        continue;
      }
      if (warnings.length) notify('warn', `«${f.name}»: ${warnings.join('; ')}. Revisa que sea de esta partitura.`);
      const item: PageItem = {
        id: `p${nextId++}`,
        name: f.name,
        svg,
        url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })),
        info,
        selected: true,
      };
      accepted.push(item);
      added.push(item);
    }
    setPages(accepted);
    // title/composer from the folder name ("Artist - Song") when starting a new score
    if (added.length && (replace || !hadPages)) {
      const rel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
      const folder = rel && rel.includes('/') ? rel.split('/').slice(-2, -1)[0] : '';
      const t = folder ? splitFolderName(folder) : { title: 'Partitura', composer: '' };
      setTitle(t.title);
      setComposer(t.composer);
    }
    setBusy(false);
  }, []);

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
      await addFiles(files, true);
      const t = splitFolderName(folder.split('/').pop() ?? '');
      setTitle(t.title);
      setComposer(t.composer);
    })();
  }, [addFiles]);

  const reorder = (from: number, to: number) =>
    setPages((ps) => {
      const next = [...ps];
      const [m] = next.splice(from, 1);
      next.splice(to, 0, m);
      return next;
    });
  const remove = (id: string) =>
    setPages((ps) => {
      const gone = ps.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return ps.filter((p) => p.id !== id);
    });
  const toggle = (id: string) => setPages((ps) => ps.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)));
  const only = (id: string) => setPages((ps) => ps.map((p) => ({ ...p, selected: p.id === id })));
  const selectAll = (v: boolean) => setPages((ps) => ps.map((p) => ({ ...p, selected: v })));
  const reset = () => {
    player.current?.stop();
    pages.forEach((p) => URL.revokeObjectURL(p.url));
    setPages([]);
    setNotices([]);
    setTitle('');
    setComposer('');
  };

  // ---------------------------------------------------------------- export
  const selIdx = pages.map((p, i) => (p.selected ? i : -1)).filter((i) => i >= 0);
  const all = selIdx.length === pages.length;
  const pagesText = rangeLabel(selIdx.map((i) => i + 1));
  const scopeLabel = all ? 'todas las páginas' : selIdx.length === 1 ? `la página ${pagesText}` : `las páginas ${pagesText}`;
  const fileBase = safeName([title || 'Partitura', composer].filter(Boolean).join(' - ')) + (all ? '' : ` (pág. ${pagesText})`);
  const exportScore = () => (score ? (all ? score : subsetScore(score, selIdx)) : null);
  const canExport = !!score && selIdx.length > 0;

  const exportPdf = async () => {
    setBusy(true);
    try {
      const { svgPagesToPdf } = await import('./core/pdf');
      download(await svgPagesToPdf(selIdx.map((i) => pages[i].svg), title || 'Partitura', composer || undefined), `${fileBase}.pdf`);
    } catch (e) {
      notify('error', `No se pudo crear el PDF: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
    }
  };
  const exportXml = () => {
    const s = exportScore();
    if (!s || !s.measures.length) return notify('error', 'Las páginas elegidas no tienen compases reconocidos.');
    download(toMusicXML(s), `${fileBase}.musicxml`, 'application/vnd.recordare.musicxml+xml');
  };
  const exportMidi = () => {
    const s = exportScore();
    if (!s || !s.measures.length) return notify('error', 'Las páginas elegidas no tienen compases reconocidos.');
    download(toMidi(s, { bpm }), `${fileBase}.mid`, 'audio/midi');
  };

  // ---------------------------------------------------------------- render
  const stats = useMemo(() => (active ? { measures: active.measures.length, notes: countNotes(active) } : null), [active]);
  const current = playScore?.measures[play.measure];
  const seekAt = (pageIndex: number, e: React.MouseEvent<HTMLDivElement>) => {
    if (!playScore) return;
    const r = e.currentTarget.getBoundingClientRect();
    const info = pages[pageIndex].info;
    const x = ((e.clientX - r.left) / r.width) * info.width;
    const y = ((e.clientY - r.top) / r.height) * info.height;
    const i = playScore.measures.findIndex(
      (m) => m.region.page === pageIndex && x >= m.region.x1 && x < m.region.x2 && y >= m.region.y1 && y < m.region.y2,
    );
    if (i >= 0) player.current?.seekMeasure(i);
  };

  if (!pages.length)
    return (
      <div className="app">
        <Header />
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
            void addFiles([...e.dataTransfer.files], true);
          }}
        >
          <input type="file" accept=".svg,image/svg+xml" multiple hidden onChange={(e) => e.target.files && void addFiles([...e.target.files], true)} />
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
              onChange={(e) => e.target.files && void addFiles([...e.target.files], true)}
            />
          </label>
        </p>
        <Notices notices={notices} onClose={(id) => setNotices((n) => n.filter((x) => x.id !== id))} />
      </div>
    );

  return (
    <div className="app with-player studio">
      <aside className="studio-side">
        <div className="studio-brand">
          <div>
            <strong>PianoTabs</strong>
            <p>SVG de MuseScore a PDF, MusicXML y MIDI</p>
          </div>
          <button className="ghost" onClick={reset}>
            Nueva
          </button>
        </div>

        <div className="studio-block">
          <label className="field">
            Título
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nombre de la música" />
          </label>
          <label className="field">
            Autor
            <input value={composer} onChange={(e) => setComposer(e.target.value)} placeholder="Compositor o intérprete" />
          </label>
          {stats && active && (
            <p className="stats">
              {all ? `${pages.length} página${pages.length === 1 ? '' : 's'}` : `${selIdx.length === 1 ? 'Página' : 'Páginas'} ${pagesText} de ${pages.length}`} ·{' '}
              {stats.measures} compases · {stats.notes} notas · {active.measures[0]?.time.beats}/{active.measures[0]?.time.beatType}
            </p>
          )}
          {built.error && <p className="error">{built.error}</p>}
        </div>

        <div className="studio-block">
          <h2>
            Páginas
            <span>
              <button className="linkish" onClick={() => selectAll(true)}>
                todas
              </button>{' '}
              ·{' '}
              <button className="linkish" onClick={() => selectAll(false)}>
                ninguna
              </button>
            </span>
          </h2>
          <PageList pages={pages} onReorder={reorder} onRemove={remove} onToggle={toggle} onOnly={only} onAddFiles={(f) => void addFiles(f, false)} />
          <Notices notices={notices} onClose={(id) => setNotices((n) => n.filter((x) => x.id !== id))} />
        </div>

        <div className="studio-block">
          <h2>Exportar</h2>
          <span className="scope">
            <strong>{selIdx.length ? scopeLabel : 'nada (marca alguna página)'}</strong>
          </span>
          <div className="studio-export">
            <button onClick={exportPdf} disabled={!canExport || busy}>
              PDF
            </button>
            <button onClick={exportXml} disabled={!canExport}>
              MusicXML
            </button>
            <button onClick={exportMidi} disabled={!canExport}>
              MIDI
            </button>
          </div>
          {score && score.warnings.length > 0 && (
            <details className="warnings">
              <summary>
                {score.warnings.length} aviso{score.warnings.length === 1 ? '' : 's'} de la lectura
              </summary>
              <ul>
                {score.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="note">El PDF es una copia exacta de las páginas. El MusicXML y el MIDI se reconstruyen leyendo el dibujo: revisa la vista previa.</p>
        </div>
      </aside>

      <main className="studio-main">
        <div className="studio-tabs" role="tablist">
          {(
            [
              ['both', 'Comparar'],
              ['original', 'Original'],
              ['rebuilt', 'Reconstrucción'],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={view === k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className={`views ${view}`}>
          {view !== 'rebuilt' && (
            <div className="original">
              {pages.map((p, i) => p.selected && (
                <div key={p.id} className="sheet" onClick={(e) => seekAt(i, e)} title="Haz clic en un compás para reproducir desde ahí">
                  <img src={p.url} alt={`Página ${i + 1}`} />
                  {current && current.region.page === i && play.state !== 'stopped' && (
                    <div
                      className="playhead"
                      ref={(el) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}
                      style={{
                        left: `${(current.region.x1 / p.info.width) * 100}%`,
                        top: `${(current.region.y1 / p.info.height) * 100}%`,
                        width: `${((current.region.x2 - current.region.x1) / p.info.width) * 100}%`,
                        height: `${((current.region.y2 - current.region.y1) / p.info.height) * 100}%`,
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
          {!selIdx.length && <p className="note">Marca alguna página para verla y reproducirla.</p>}
          {view !== 'original' && previewXml && (
            <div className="rebuilt">
              <Suspense fallback={<p className="note">Cargando vista previa…</p>}>
                <ScorePreview xml={previewXml} />
              </Suspense>
            </div>
          )}
        </div>
      </main>

      {playScore && (
        <PlayerBar
          state={play.state}
          measure={play.measure}
          measureLabel={String(current?.number ?? playScore.measures[0].number)}
          lastLabel={String(playScore.measures[playScore.measures.length - 1].number)}
          total={playScore.measures.length}
          bpm={bpm}
          source={player.current?.source ?? null}
          onPlay={() => void player.current?.play()}
          onPause={() => player.current?.pause()}
          onStop={() => player.current?.stop()}
          onSeek={(m) => player.current?.seekMeasure(m)}
          onBpm={setBpm}
        />
      )}
    </div>
  );
}

function Header() {
  return (
    <header>
      <h1>PianoTabs</h1>
      <p className="sub">Convierte las páginas SVG de una partitura de MuseScore en PDF, MusicXML y MIDI, y escúchala. Todo se procesa en tu navegador.</p>
    </header>
  );
}

function Notices({ notices, onClose }: { notices: Notice[]; onClose: (id: number) => void }) {
  if (!notices.length) return null;
  return (
    <ul className="notices">
      {notices.map((n) => (
        <li key={n.id} className={n.kind}>
          <span>{n.text}</span>
          <button className="icon" onClick={() => onClose(n.id)} aria-label="Cerrar aviso">
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}
