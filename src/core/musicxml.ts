import type { ClefKind } from './glyphs';
import type { Measure, MusicEvent, Score } from './types';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const CLEF: Record<ClefKind, string> = {
  G: '<sign>G</sign><line>2</line>',
  F: '<sign>F</sign><line>4</line>',
  C: '<sign>C</sign><line>3</line>',
};

/** MusicXML voice number: voices 1-4 for staff 1, 5-8 for staff 2, ... */
const voiceNumber = (staff: number, v: number) => (staff - 1) * 4 + v + 1;

export function toMusicXML(score: Score): string {
  const out: string[] = [];
  const w = (s: string) => out.push(s);
  w('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  w('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  w('<score-partwise version="4.0">');
  w(`<work><work-title>${esc(score.title)}</work-title></work>`);
  w('<identification>');
  if (score.composer) w(`<creator type="composer">${esc(score.composer)}</creator>`);
  w('<encoding><software>PianoTabs (SVG → MusicXML)</software></encoding></identification>');
  w(`<credit page="1"><credit-type>title</credit-type><credit-words justify="center" valign="top" font-size="22">${esc(score.title)}</credit-words></credit>`);
  if (score.composer)
    w(`<credit page="1"><credit-type>composer</credit-type><credit-words justify="right" valign="top">${esc(score.composer)}</credit-words></credit>`);
  w('<part-list><score-part id="P1"><part-name>Piano</part-name>');
  w('<score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>');
  w('<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument>');
  w('</score-part></part-list>');
  w('<part id="P1">');

  let prev: Measure | undefined;
  const clefNow: ClefKind[] = [];
  for (const m of score.measures) {
    w(`<measure number="${m.number}"${m.implicit ? ' implicit="yes"' : ''}>`);
    if (prev && (m.newPage || m.newSystem)) w(`<print${m.newPage ? ' new-page="yes"' : ' new-system="yes"'}/>`);
    if (m.repeatStart) w('<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');

    const attrs: string[] = [];
    if (!prev) attrs.push(`<divisions>${score.divisions}</divisions>`);
    if (!prev || prev.key !== m.key) attrs.push(`<key><fifths>${m.key}</fifths></key>`);
    if (!prev || prev.time.beats !== m.time.beats || prev.time.beatType !== m.time.beatType)
      attrs.push(
        `<time${m.time.symbol ? ` symbol="${m.time.symbol}"` : ''}><beats>${m.time.beats}</beats><beat-type>${m.time.beatType}</beat-type></time>`,
      );
    if (!prev) attrs.push(`<staves>${score.staffCount}</staves>`);
    m.clefs.forEach((c, i) => {
      if (clefNow[i] !== c) {
        attrs.push(`<clef number="${i + 1}">${CLEF[c]}</clef>`);
        clefNow[i] = c;
      }
    });
    if (attrs.length) w(`<attributes>${attrs.join('')}</attributes>`);

    let first = true;
    m.staves.forEach((st, si) => {
      const staff = si + 1;
      st.voices.forEach((voice, vi) => {
        if (!first) w(`<backup><duration>${m.duration}</duration></backup>`);
        first = false;
        const vn = voiceNumber(staff, voice[0]?.voice ?? vi);
        if (!voice.length) {
          // nothing drawn on this staff: a whole-measure rest keeps it valid
          w(`<note><rest measure="yes"/><duration>${m.duration}</duration><voice>${vn}</voice><staff>${staff}</staff></note>`);
          return;
        }
        let t = 0;
        for (const e of voice) {
          if (e.voice === 0 && e.clef !== clefNow[si]) {
            w(`<attributes><clef number="${staff}">${CLEF[e.clef]}</clef></attributes>`);
            clefNow[si] = e.clef;
          }
          writeEvent(w, e);
          t += e.duration;
        }
        if (t < m.duration) w(`<forward><duration>${m.duration - t}</duration><voice>${vn}</voice><staff>${staff}</staff></forward>`);
      });
    });
    if (m.repeatEnd) w('<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>');
    w('</measure>');
    prev = m;
  }
  w('</part>');
  w('</score-partwise>');
  return out.join('\n');
}

function writeEvent(w: (s: string) => void, e: MusicEvent) {
  const vn = voiceNumber(e.staff, e.voice);
  const common = (_isFirst: boolean) => {
    const parts: string[] = [];
    if (!e.measureRest) parts.push(`<type>${e.type}</type>`);
    for (let i = 0; i < e.dots; i++) parts.push('<dot/>');
    return { parts };
  };
  if (e.kind === 'rest') {
    const { parts } = common(true);
    const tm = e.tuplet ? `<time-modification><actual-notes>${e.tuplet.actual}</actual-notes><normal-notes>${e.tuplet.normal}</normal-notes></time-modification>` : '';
    const notations = tupletNotation(e);
    w(
      `<note><rest${e.measureRest ? ' measure="yes"' : ''}/><duration>${e.duration}</duration><voice>${vn}</voice>${parts.join('')}${tm}<staff>${e.staff}</staff>${notations ? `<notations>${notations}</notations>` : ''}</note>`,
    );
    return;
  }
  e.notes.forEach((n, i) => {
    const { parts } = common(i === 0);
    const x: string[] = ['<note>'];
    if (e.grace) x.push(`<grace${e.grace.slash ? ' slash="yes"' : ''}/>`);
    if (i > 0) x.push('<chord/>');
    x.push(`<pitch><step>${n.step}</step>${n.alter ? `<alter>${n.alter}</alter>` : ''}<octave>${n.octave}</octave></pitch>`);
    if (!e.grace) x.push(`<duration>${e.duration}</duration>`);
    if (n.tieStop) x.push('<tie type="stop"/>');
    if (n.tieStart) x.push('<tie type="start"/>');
    x.push(`<voice>${vn}</voice>`, ...parts);
    if (n.accidental) x.push(`<accidental>${n.accidental}</accidental>`);
    if (e.tuplet) x.push(`<time-modification><actual-notes>${e.tuplet.actual}</actual-notes><normal-notes>${e.tuplet.normal}</normal-notes></time-modification>`);
    if (e.stem) x.push(`<stem>${e.stem}</stem>`);
    x.push(`<staff>${e.staff}</staff>`);
    if (i === 0 && e.beams) e.beams.forEach((b, lvl) => x.push(`<beam number="${lvl + 1}">${b}</beam>`));
    const nots: string[] = [];
    if (n.tieStop) nots.push('<tied type="stop"/>');
    if (n.tieStart) nots.push('<tied type="start"/>');
    if (i === 0) {
      const t = tupletNotation(e);
      if (t) nots.push(t);
    }
    if (nots.length) x.push(`<notations>${nots.join('')}</notations>`);
    x.push('</note>');
    w(x.join(''));
  });
}

function tupletNotation(e: MusicEvent): string {
  if (!e.tuplet) return '';
  let s = '';
  if (e.tuplet.start) s += '<tuplet type="start" bracket="no"/>';
  if (e.tuplet.stop) s += '<tuplet type="stop"/>';
  return s;
}
