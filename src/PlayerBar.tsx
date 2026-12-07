import type { PlayerState } from './player';

interface Props {
  state: PlayerState;
  measure: number;
  measureLabel: string;
  lastLabel: string;
  total: number;
  bpm: number;
  source: 'piano' | 'synth' | null;
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onSeek: (measure: number) => void;
  onBpm: (bpm: number) => void;
}

export function PlayerBar({ state, measure, measureLabel, lastLabel, total, bpm, source, onPlay, onPause, onStop, onSeek, onBpm }: Props) {
  const playing = state === 'playing';
  return (
    <div className="player">
      <button className="play" onClick={playing ? onPause : onPlay} disabled={state === 'loading'} aria-label={playing ? 'Pausa' : 'Reproducir'}>
        {state === 'loading' ? '…' : playing ? '❚❚' : '▶'}
      </button>
      <button className="stop" onClick={onStop} disabled={state === 'stopped' || state === 'loading'} aria-label="Detener">
        ■
      </button>
      <input
        className="seek"
        type="range"
        min={0}
        max={Math.max(0, total - 1)}
        value={measure}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Compás"
      />
      <span className="where">
        Compás {measureLabel} <span className="muted">/ {lastLabel}</span>
      </span>
      <label className="tempo">
        ♩ =
        <input type="number" min={20} max={300} value={bpm} onChange={(e) => onBpm(Math.min(300, Math.max(20, Number(e.target.value) || 100)))} />
      </label>
      <span className="muted src">
        {state === 'loading' ? 'Cargando sonidos de piano…' : source === 'synth' ? 'Sin conexión: sonido sintetizado' : source === 'piano' ? 'Piano de cola' : 'Haz clic en un compás del original para empezar ahí'}
      </span>
    </div>
  );
}
