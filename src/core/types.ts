import type { AccKind, ClefKind, DurType } from './glyphs';

export type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

export type BeamValue = 'begin' | 'continue' | 'end' | 'forward hook' | 'backward hook';

export interface Note {
  step: Step;
  octave: number;
  alter: number;
  /** printed accidental, if any */
  accidental?: AccKind;
  tieStart?: boolean;
  tieStop?: boolean;
  /** 1-based staff in the part */
  staff: number;
  midi: number;
}

export interface MusicEvent {
  kind: 'chord' | 'rest';
  /** x on the page, used for ordering */
  x: number;
  notes: Note[];
  type: DurType;
  dots: number;
  /** length in divisions (after dots and tuplets); 0 for grace notes */
  duration: number;
  tuplet?: { actual: number; normal: number; start?: boolean; stop?: boolean };
  grace?: { slash: boolean };
  stem?: 'up' | 'down';
  /** beam value per level, level 1 first */
  beams?: BeamValue[];
  /** rest filling the whole measure */
  measureRest?: boolean;
  /** clef in effect for this staff at this event */
  clef: ClefKind;
  staff: number;
  voice: number;
}

export interface StaffMeasure {
  /** voices of this staff; each voice is a list of events in time order */
  voices: MusicEvent[][];
}

export interface Measure {
  number: number;
  implicit: boolean;
  /** length in divisions */
  duration: number;
  key: number;
  time: { beats: number; beatType: number; symbol?: 'common' | 'cut' };
  /** clef of each staff at the start of the measure */
  clefs: ClefKind[];
  staves: StaffMeasure[];
  newSystem: boolean;
  newPage: boolean;
  page: number;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** where the measure is drawn in the source page (SVG units) */
  region: { page: number; x1: number; x2: number; y1: number; y2: number };
}

export interface Score {
  title: string;
  composer?: string;
  staffCount: number;
  /** divisions per quarter note */
  divisions: number;
  measures: Measure[];
  warnings: string[];
}
