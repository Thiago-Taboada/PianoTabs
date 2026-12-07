// Plays a Score with sampled grand-piano sounds (smplr's Splendid Grand Piano,
// fetched once from its CDN), falling back to a small synth when offline.
import { SplendidGrandPiano } from 'smplr';
import { scoreNotes, type TimedNote } from './core/midi';
import { measureStarts } from './core/subset';
import type { Score } from './core/types';

type Piano = ReturnType<typeof SplendidGrandPiano>;
export type PlayerState = 'stopped' | 'loading' | 'playing' | 'paused';

export class Player {
  private ctx: AudioContext | null = null;
  private piano: Piano | null = null;
  private synthNodes: { osc: OscillatorNode; gain: GainNode }[] = [];
  private useSynth = false;
  private notes: TimedNote[] = [];
  private starts: number[] = [0];
  private divisions = 48;
  private bpm = 100;
  /** score position (divisions) at ctx time `t0` */
  private pos0 = 0;
  private t0 = 0;
  // a timer, not requestAnimationFrame: rAF stops while the tab is in the background
  private timer: ReturnType<typeof setInterval> | undefined;
  state: PlayerState = 'stopped';
  onChange: (state: PlayerState, measure: number) => void = () => {};
  /** sound source in use, for the UI */
  source: 'piano' | 'synth' | null = null;

  setScore(score: Score) {
    const wasPlaying = this.state === 'playing';
    const at = this.position();
    this.halt();
    this.notes = scoreNotes(score);
    this.starts = measureStarts(score);
    this.divisions = score.divisions;
    this.pos0 = Math.min(at, this.total());
    if (wasPlaying) void this.play();
    else this.emit();
  }

  total() {
    return this.starts[this.starts.length - 1] ?? 0;
  }

  /** Current position in divisions. */
  position(): number {
    if (this.state !== 'playing' || !this.ctx) return this.pos0;
    return this.pos0 + ((this.ctx.currentTime - this.t0) * this.bpm * this.divisions) / 60;
  }

  measureAt(pos: number): number {
    let i = 0;
    while (i + 1 < this.starts.length - 1 && this.starts[i + 1] <= pos + 1e-6) i++;
    return i;
  }

  setTempo(bpm: number) {
    if (bpm === this.bpm) return;
    const playing = this.state === 'playing';
    const at = this.position();
    this.halt();
    this.bpm = bpm;
    this.pos0 = at;
    if (playing) void this.play();
  }

  seekMeasure(index: number) {
    const playing = this.state === 'playing';
    this.halt();
    this.pos0 = this.starts[Math.max(0, Math.min(index, this.starts.length - 2))] ?? 0;
    if (playing) void this.play();
    else this.emit();
  }

  private async ensureAudio() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.piano || this.useSynth) return;
    this.state = 'loading';
    this.emit();
    try {
      const piano = SplendidGrandPiano(this.ctx, { volume: 100, decayTime: 0.6 });
      await Promise.race([
        piano.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000)),
      ]);
      this.piano = piano;
      this.source = 'piano';
    } catch {
      this.useSynth = true;
      this.source = 'synth';
    }
  }

  async play() {
    if (this.state === 'playing') return;
    await this.ensureAudio();
    const ctx = this.ctx!;
    if (this.pos0 >= this.total()) this.pos0 = 0;
    const lead = 0.08;
    this.t0 = ctx.currentTime + lead;
    const secPerDiv = 60 / this.bpm / this.divisions;
    for (const n of this.notes) {
      const end = n.start + n.length;
      if (end <= this.pos0) continue;
      const startDiv = Math.max(n.start, this.pos0);
      const time = this.t0 + (startDiv - this.pos0) * secPerDiv;
      const duration = Math.max(0.05, (end - startDiv) * secPerDiv);
      this.noteOn(n.midi, time, duration);
    }
    this.state = 'playing';
    this.emit();
    clearInterval(this.timer);
    this.timer = setInterval(this.tick, 50);
  }

  pause() {
    if (this.state !== 'playing') return;
    const at = this.position();
    this.halt();
    this.pos0 = at;
    this.state = 'paused';
    this.emit();
  }

  stop() {
    this.halt();
    this.pos0 = 0;
    this.state = 'stopped';
    this.emit();
  }

  dispose() {
    this.halt();
    void this.ctx?.close();
    this.ctx = null;
    this.piano = null;
  }

  private halt() {
    clearInterval(this.timer);
    this.piano?.stop();
    for (const { osc, gain } of this.synthNodes) {
      try {
        gain.gain.cancelScheduledValues(0);
        osc.stop();
      } catch {
        /* already stopped */
      }
    }
    this.synthNodes = [];
    if (this.state === 'playing') this.state = 'paused';
  }

  private tick = () => {
    const pos = this.position();
    if (pos >= this.total()) {
      this.halt();
      this.pos0 = 0;
      this.state = 'stopped';
      this.emit();
      return;
    }
    this.emit();
  };

  private lastMeasure = -1;
  private lastState: PlayerState | null = null;
  private emit() {
    const m = this.measureAt(this.position());
    if (m === this.lastMeasure && this.state === this.lastState) return;
    this.lastMeasure = m;
    this.lastState = this.state;
    this.onChange(this.state, m);
  }

  private noteOn(midi: number, time: number, duration: number) {
    if (this.piano) {
      this.piano.start({ note: midi, velocity: 70, time, duration });
      return;
    }
    // fallback: a plucked-ish triangle with an exponential decay
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const peak = 0.12;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(peak * 0.25, time + Math.min(duration, 1.5));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.25);
    osc.connect(gain).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + duration + 0.3);
    this.synthNodes.push({ osc, gain });
  }
}
