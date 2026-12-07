// Standard MIDI File (format 1) writer: one track per staff, ties merged.
import type { Score } from './types';

export interface MidiOptions {
  bpm?: number;
  velocity?: number;
}

export interface TimedNote {
  midi: number;
  /** start and length in score divisions */
  start: number;
  length: number;
  staff: number;
}

/** Flatten the score into absolute-time notes with ties merged. */
export function scoreNotes(score: Score): TimedNote[] {
  const out: TimedNote[] = [];
  // open ties: key = staff:midi -> note being extended
  const open = new Map<string, TimedNote>();
  let t0 = 0;
  for (const m of score.measures) {
    for (const st of m.staves)
      for (const voice of st.voices) {
        let t = t0;
        for (const e of voice) {
          if (e.kind === 'chord' && !e.grace) {
            for (const n of e.notes) {
              const key = `${n.staff}:${n.midi}`;
              const prev = open.get(key);
              if (n.tieStop && prev && prev.start + prev.length === t) {
                prev.length += e.duration;
                if (!n.tieStart) open.delete(key);
              } else {
                const note = { midi: n.midi, start: t, length: e.duration, staff: n.staff };
                out.push(note);
                if (n.tieStart) open.set(key, note);
                else open.delete(key);
              }
            }
          }
          t += e.duration;
        }
      }
    t0 += m.duration;
  }
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}

const vlq = (n: number) => {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
};
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);
const utf8 = (s: string) => [...new TextEncoder().encode(s)];

function track(events: { t: number; data: number[] }[]): number[] {
  events.sort((a, b) => a.t - b.t);
  const body: number[] = [];
  let last = 0;
  for (const e of events) {
    const t = Math.ceil(e.t); // fractional ticks only order note-offs first
    body.push(...vlq(t - last), ...e.data);
    last = t;
  }
  body.push(0, 0xff, 0x2f, 0);
  return [...ascii('MTrk'), ...u32(body.length), ...body];
}

export function toMidi(score: Score, opts: MidiOptions = {}): Uint8Array {
  const ppq = 480;
  const bpm = opts.bpm ?? 100;
  const vel = opts.velocity ?? 80;
  const k = ppq / score.divisions;
  const notes = scoreNotes(score);

  const tempo = Math.round(60_000_000 / bpm);
  const meta: { t: number; data: number[] }[] = [
    { t: 0, data: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
    { t: 0, data: [0xff, 0x03, ...vlq(utf8(score.title).length), ...utf8(score.title)] },
  ];
  if (score.composer) {
    const txt = utf8(`Compositor: ${score.composer}`);
    meta.push({ t: 0, data: [0xff, 0x01, ...vlq(txt.length), ...txt] });
  }
  let t = 0;
  let prevTime = '';
  let prevKey: number | undefined;
  for (const m of score.measures) {
    const sig = `${m.time.beats}/${m.time.beatType}`;
    if (sig !== prevTime) {
      meta.push({ t: t * k, data: [0xff, 0x58, 4, m.time.beats, Math.log2(m.time.beatType), 24, 8] });
      prevTime = sig;
    }
    if (m.key !== prevKey) {
      meta.push({ t: t * k, data: [0xff, 0x59, 2, m.key & 255, 0] });
      prevKey = m.key;
    }
    t += m.duration;
  }

  const tracks = [track(meta)];
  for (let s = 1; s <= score.staffCount; s++) {
    const ev: { t: number; data: number[] }[] = [
      { t: 0, data: [0xff, 0x03, ...vlq(`Staff ${s}`.length), ...ascii(`Staff ${s}`)] },
      { t: 0, data: [0xc0, 0] },
    ];
    for (const n of notes.filter((x) => x.staff === s)) {
      if (n.midi < 0 || n.midi > 127) continue;
      // note-off sorts before a note-on at the same tick
      ev.push({ t: Math.round((n.start + n.length) * k) - 0.5, data: [0x80, n.midi, 0] });
      ev.push({ t: Math.round(n.start * k), data: [0x90, n.midi, vel] });
    }
    tracks.push(track(ev));
  }
  const header = [...ascii('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(ppq)];
  return new Uint8Array([...header, ...tracks.flat()]);
}
