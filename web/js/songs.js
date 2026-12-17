/* קלידי קסם – built-in song library. Public-domain melodies only.
   Durations are in beats (quarter note = 1). "|" marks a bar line. */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};

  function rep(s, n) { var a = []; for (var i = 0; i < n; i++) a.push(s); return a.join(' | '); }
  function bars() { return Array.prototype.slice.call(arguments).join(' | '); }

  /* ---- Für Elise (Beethoven) building blocks, 3/8 = 1.5 beats per bar ---- */
  var fe = {
    pick: 'R:1 E5:.25 D#5:.25',
    a: 'E5:.25 D#5:.25 E5:.25 B4:.25 D5:.25 C5:.25',
    b: 'A4:.5 R:.25 C4:.25 E4:.25 A4:.25',
    c: 'B4:.5 R:.25 E4:.25 G#4:.25 B4:.25',
    d: 'C5:.5 R:.25 E4:.25 E5:.25 D#5:.25',
    e: 'B4:.5 R:.25 E4:.25 C5:.25 B4:.25',
    end1: 'A4:1 E5:.25 D#5:.25',
    end2: 'A4:.5 R:.25 B4:.25 C5:.25 D5:.25',
    b1: 'E5:.75 G4:.25 F5:.25 E5:.25',
    b2: 'D5:.75 F4:.25 E5:.25 D5:.25',
    b3: 'C5:.75 E4:.25 D5:.25 C5:.25',
    b4: 'B4:.5 R:.25 E4:.25 E5:.25 R:.25',
    b5: 'R:.25 E5:.25 E6:.25 R:.5 D#5:.25',
    b6: 'E5:.25 R:.5 D#5:.25 E5:.25 D#5:.25',
    fin: 'A4:1.5',
    // left hand
    r: 'R:1.5',
    lAm: 'A2:.25 E3:.25 A3:.25 R:.75',
    lE: 'E2:.25 E3:.25 G#3:.25 R:.75',
    lC: 'C3:.25 G3:.25 C4:.25 R:.75',
    lG: 'G2:.25 G3:.25 B3:.25 R:.75',
    lE8: 'E2:.25 E3:.25 E4:.25 R:.75'
  };
  var feThemeMel = bars(fe.pick, fe.a, fe.b, fe.c, fe.d, fe.a, fe.b, fe.e, fe.end1,
                        fe.a, fe.b, fe.c, fe.d, fe.a, fe.b, fe.e, fe.fin);
  var feThemeLh = bars(fe.r, fe.r, fe.lAm, fe.lE, fe.lAm, fe.r, fe.lAm, fe.lE, fe.lAm,
                       fe.r, fe.lAm, fe.lE, fe.lAm, fe.r, fe.lAm, fe.lE, fe.lAm);
  var feThemeCh = 'N:1.5 N:1.5 Am:1.5 E:1.5 Am:1.5 N:1.5 Am:1.5 E:1.5 Am:1.5 ' +
                  'N:1.5 Am:1.5 E:1.5 Am:1.5 N:1.5 Am:1.5 E:1.5 Am:1.5';
  var feFullMel = bars(fe.pick, fe.a, fe.b, fe.c, fe.d, fe.a, fe.b, fe.e, fe.end1,
                       fe.a, fe.b, fe.c, fe.d, fe.a, fe.b, fe.e, fe.end2,
                       fe.b1, fe.b2, fe.b3, fe.b4, fe.b5, fe.b6,
                       fe.a, fe.b, fe.c, fe.d, fe.a, fe.b, fe.e, fe.fin);
  var feFullLh = bars(fe.r, fe.r, fe.lAm, fe.lE, fe.lAm, fe.r, fe.lAm, fe.lE, fe.lAm,
                      fe.r, fe.lAm, fe.lE, fe.lAm, fe.r, fe.lAm, fe.lE, fe.lAm,
                      fe.lC, fe.lG, fe.lAm, fe.lE8, fe.r, fe.r,
                      fe.r, fe.lAm, fe.lE, fe.lAm, fe.r, fe.lAm, fe.lE, fe.lAm);
  var feFullCh = feThemeCh +
                 ' C:1.5 G:1.5 Am:1.5 E:1.5 N:1.5 N:1.5 N:1.5 Am:1.5 E:1.5 Am:1.5 N:1.5 Am:1.5 E:1.5 Am:1.5';

  /* ---- Bach, Prelude in C major BWV 846 (first 19 bars + closing chord) ---- */
  var bach = [
    ['C4', 'E4', 'G4', 'C5', 'E5'], ['C4', 'D4', 'A4', 'D5', 'F5'], ['B3', 'D4', 'G4', 'D5', 'F5'],
    ['C4', 'E4', 'G4', 'C5', 'E5'], ['C4', 'E4', 'A4', 'E5', 'A5'], ['C4', 'D4', 'F#4', 'A4', 'D5'],
    ['B3', 'D4', 'G4', 'D5', 'G5'], ['B3', 'C4', 'E4', 'G4', 'C5'], ['A3', 'C4', 'E4', 'G4', 'C5'],
    ['D3', 'A3', 'D4', 'F#4', 'C5'], ['G3', 'B3', 'D4', 'G4', 'B4'], ['G3', 'Bb3', 'E4', 'G4', 'C#5'],
    ['F3', 'A3', 'D4', 'A4', 'D5'], ['F3', 'Ab3', 'D4', 'F4', 'B4'], ['E3', 'G3', 'C4', 'G4', 'C5'],
    ['E3', 'F3', 'A3', 'C4', 'F4'], ['D3', 'F3', 'A3', 'C4', 'F4'], ['G2', 'D3', 'G3', 'B3', 'F4'],
    ['C3', 'E3', 'G3', 'C4', 'E4']
  ];
  var bachMel = bach.map(function (b) {
    var half = 'R:.5 ' + [b[2], b[3], b[4], b[2], b[3], b[4]].map(function (n) { return n + ':.25'; }).join(' ');
    return half + ' ' + half;
  }).concat(['E4+G4+C5:4']).join(' | ');
  var bachLh = bach.map(function (b) {
    var half = b[0] + ':.25 ' + b[1] + ':1.75';
    return half + ' ' + half;
  }).concat(['C3:4']).join(' | ');
  var bachCh = 'C:4 Dm7:4 G7:4 C:4 Am:4 D7:4 G:4 Cmaj7:4 Am7:4 D7:4 G:4 C#dim:4 Dm:4 Bdim:4 C:4 Fmaj7:4 Dm7:4 G7:4 C:4 C:4';

  /* ---- Ode to Joy pieces ---- */
  var odeA = 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2';
  var odeA2 = 'E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2';
  var odeB = 'D4 D4 E4 C4 | D4 E4:.5 F4:.5 E4 C4 | D4 E4:.5 F4:.5 E4 D4 | C4 D4 G3:2';

  /* ---- Minuet in G (Petzold, from the Anna Magdalena notebook) ---- */
  var minuetMel = bars(
    'D5 G4:.5 A4:.5 B4:.5 C5:.5', 'D5 G4 G4', 'E5 C5:.5 D5:.5 E5:.5 F#5:.5', 'G5 G4 G4',
    'C5 D5:.5 C5:.5 B4:.5 A4:.5', 'B4 C5:.5 B4:.5 A4:.5 G4:.5', 'F#4 G4:.5 A4:.5 B4:.5 G4:.5', 'B4 A4:2',
    'D5 G4:.5 A4:.5 B4:.5 C5:.5', 'D5 G4 G4', 'E5 C5:.5 D5:.5 E5:.5 F#5:.5', 'G5 G4 G4',
    'C5 D5:.5 C5:.5 B4:.5 A4:.5', 'B4 C5:.5 B4:.5 A4:.5 G4:.5', 'A4 B4:.5 A4:.5 G4:.5 F#4:.5', 'G4:3');
  var minuetLh = bars(
    'G3+B3+D4:2 A3', 'B3:3', 'C4:3', 'B3:3', 'A3:3', 'G3:3', 'D4 B3 G3', 'D4 D3:.5 C4:.5 B3:.5 A3:.5',
    'B3:2 A3', 'G3 B3 G3', 'C4:3', 'B3 C4:.5 B3:.5 A3:.5 G3:.5', 'A3:2 F#3', 'G3:2 B3', 'C4 D4 D3', 'G3:2 G2');

  var canonCh = 'D:2 A:2 Bm:2 F#m:2 G:2 D:2 G:2 A:2';

  KK.LEVELS = [
    { n: 1, note: 'דו', name: 'צעדים ראשונים', hint: 'חמש אצבעות, יד אחת', color: '#ff5964' },
    { n: 2, note: 'רה', name: 'שירים שלמים', hint: 'אוקטבה שלמה', color: '#ff9f1c' },
    { n: 3, note: 'מי', name: 'מוסיפים אקורדים', hint: 'שתי ידיים וקלידים שחורים', color: '#ffd43b' },
    { n: 4, note: 'פה', name: 'קלאסיקות', hint: 'קצב ותנועה', color: '#3ddc84' },
    { n: 5, note: 'סול', name: 'מתקדמים', hint: 'יצירות מלאות בשתי ידיים', color: '#22c3ee' }
  ];

  KK.Songs = [
    /* ------------------------------ level 1 ------------------------------ */
    { id: 'buns', title: 'לחמניות חמות', emoji: '🥐', level: 1, bpm: 96, beatsPerBar: 4,
      melody: 'E4 D4 C4:2 | E4 D4 C4:2 | C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5 | E4 D4 C4:2',
      chords: 'C:4 C:4 C:2 G:2 C:4' },
    { id: 'mary', title: 'למרים היה טלה', emoji: '🐑', level: 1, bpm: 104, beatsPerBar: 4,
      melody: 'E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4',
      chords: 'C:4 C:4 G:4 C:4 C:4 C:4 G:4 C:4' },
    { id: 'yonatan', title: 'יונתן הקטן', emoji: '🌳', level: 1, bpm: 108, beatsPerBar: 4,
      melody: 'G4 E4 E4:2 | F4 D4 D4:2 | C4 D4 E4 F4 | G4 G4 G4:2 | G4 E4 E4:2 | F4 D4 D4:2 | C4 E4 G4 G4 | C4:4 | ' +
              'D4 D4 D4 D4 | D4 E4 F4:2 | E4 E4 E4 E4 | E4 F4 G4:2 | G4 E4 E4:2 | F4 D4 D4:2 | C4 E4 G4 G4 | C4:4',
      chords: 'C:4 G:4 C:4 C:4 C:4 G:4 C:4 C:4 G:4 G:4 C:4 C:4 C:4 G:4 C:4 C:4' },
    { id: 'ode', title: 'אודה לשמחה', emoji: '😊', level: 1, bpm: 104, beatsPerBar: 4,
      melody: odeA + ' | ' + odeA2,
      chords: 'C:4 G:4 C:4 C:2 G:2 C:4 G:4 C:4 G:2 C:2' },
    { id: 'jingle', title: "ג'ינגל בלס", emoji: '🔔', level: 1, bpm: 116, beatsPerBar: 4,
      melody: 'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 | F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | E4 D4 D4 E4 | D4:2 G4:2 | ' +
              'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 | F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | G4 G4 F4 D4 | C4:4',
      chords: 'C:4 C:4 C:4 C:4 F:4 C:4 G:4 G:4 C:4 C:4 C:4 C:4 F:4 C:4 G:4 C:4' },

    /* ------------------------------ level 2 ------------------------------ */
    { id: 'twinkle', title: 'נצנץ נצנץ כוכב קטן', emoji: '⭐', level: 2, bpm: 100, beatsPerBar: 4,
      melody: 'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | ' +
              'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2',
      chords: 'C:4 F:2 C:2 F:2 C:2 G:2 C:2 C:2 F:2 C:2 G:2 C:2 F:2 C:2 G:2 C:4 F:2 C:2 F:2 C:2 G:2 C:2' },
    { id: 'jacques', title: 'אחינו יעקב', emoji: '🛎️', level: 2, bpm: 108, beatsPerBar: 4,
      melody: 'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | C4 G3 C4:2 | C4 G3 C4:2',
      chords: 'C:4 C:4 C:4 C:4 C:4 C:4 C:1 G:1 C:2 C:1 G:1 C:2' },
    { id: 'farm', title: 'לדוד משה הייתה חווה', emoji: '🚜', level: 2, bpm: 108, beatsPerBar: 4,
      melody: 'C4 C4 C4 G3 | A3 A3 G3:2 | E4 E4 D4 D4 | C4:3 G3 | C4 C4 C4 G3 | A3 A3 G3:2 | E4 E4 D4 D4 | C4:3 G3:.5 G3:.5 | ' +
              'C4 C4 C4 G3:.5 G3:.5 | C4 C4 C4:2 | C4:.5 C4:.5 C4 C4:.5 C4:.5 C4 | C4:.5 C4:.5 C4:.5 C4:.5 C4 C4 | ' +
              'C4 C4 C4 G3 | A3 A3 G3:2 | E4 E4 D4 D4 | C4:4',
      chords: 'C:4 F:2 C:2 C:2 G:2 C:4 C:4 F:2 C:2 C:2 G:2 C:4 C:4 C:4 C:4 C:4 C:4 F:2 C:2 C:2 G:2 C:4' },
    { id: 'bridge', title: 'גשר לונדון', emoji: '🌉', level: 2, bpm: 108, beatsPerBar: 4,
      melody: 'G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4 C4:3',
      chords: 'C:4 C:4 G:4 C:4 C:4 C:4 G:4 C:4' },
    { id: 'birthday', title: 'יום הולדת שמח', emoji: '🎂', level: 2, bpm: 92, beatsPerBar: 3,
      melody: 'R:2 G3:.75 G3:.25 | A3 G3 C4 | B3:2 G3:.75 G3:.25 | A3 G3 D4 | C4:2 G3:.75 G3:.25 | G4 E4 C4 | B3 A3 F4:.75 F4:.25 | E4 C4 D4 | C4:3',
      chords: 'N:3 C:3 G:3 G:3 C:3 C:3 F:3 C:2 G:1 C:3' },

    { id: 'hevenu', title: 'הבאנו שלום עליכם', emoji: '🕊️', level: 2, bpm: 96, beatsPerBar: 2,
      melody: 'R:.5 E4:.5 A4:.5 C5:.5 | E5:2 | C5:1.5 B4:.5 | B4:.5 A4:1.5 | R:.5 A4:.5 C5:.5 E5:.5 | A5:2 | F5:1.5 E5:.5 | E5:.5 D5:1.5 | ' +
              'R:.5 D5:.5 E5:.5 F5:.5 | E5:1.5 B4:.5 | E5:1.5 D5:.5 | D5:.5 C5:1.5 | R:.5 B4:.5 C5:.5 D5:.5 | E5 D5 | C5 B4 | E5:.75 D5:.25 C5:.5 B4:.5 | A4:2',
      chords: 'N:2 Am:2 E7:2 Am:2 Am:2 Dm:2 Dm:2 Dm:2 Dm:2 E7:2 E7:2 Am:2 Dm:2 E7:2 E7:2 E7:2 Am:2' },
    /* folk tune (words by L. Kipnis are not included) */
    { id: 'hanukkah', title: 'חנוכה, חנוכה', emoji: '🕎', level: 2, bpm: 92, beatsPerBar: 2,
      melody: 'G4:.5 E4:.5 G4 | G4:.5 E4:.5 G4 | E4:.5 G4:.5 C5:.5 B4:.5 | A4:2 | F4:.5 D4:.5 F4 | F4:.5 D4:.5 F4 | D4:.5 F4:.5 B4:.5 A4:.5 | G4:2 | ' +
              'G4:.5 E4:.5 G4 | G4:.5 E4:.5 G4 | E4:.5 G4:.5 C5:.5 B4:.5 | A4:2 | B4:.5 B4:.5 B4 | B4:.5 B4:.5 B4 | B4:.5 G4:.5 A4:.5 B4:.5 | C5:2',
      chords: 'C:2 C:2 C:2 F:2 Dm:2 Dm:2 G:2 C:2 C:2 C:2 C:2 F:2 G:2 G:2 G:2 C:2' },
    { id: 'bus', title: 'גלגלי האוטובוס', emoji: '🚌', level: 2, bpm: 108, beatsPerBar: 4,
      melody: 'R:3 G3 | C4 C4:.5 C4:.5 C4 E4 | G4 E4 C4:2 | D4 B3 G3:2 | G4 E4 C4 G3 | C4 C4:.5 C4:.5 C4 E4 | G4 E4 C4:2 | D4:2 G3 G3 | C4:4',
      chords: 'N:4 C:4 C:4 G:4 C:4 C:4 C:4 G:4 C:4' },

    /* ------------------------------ level 3 ------------------------------ */
    { id: 'hatikva', title: 'התקווה', emoji: '🇮🇱', level: 3, bpm: 76, beatsPerBar: 4,
      melody: rep('D4:.5 E4:.5 F4:.5 G4:.5 A4 A4 | Bb4:.5 A4:.5 Bb4:.5 D5:.5 A4:2 | G4 G4:.5 E4:.5 F4 F4 | E4:.5 D4:.5 E4:.5 F4:.5 D4:2', 2) + ' | ' +
              rep('D4 D5 D5 D5 | C5:.5 D5:.5 C5:.5 Bb4:.5 A4 A4', 2) + ' | ' +
              rep('C5 C5 F4 F4 | G4:.5 A4:.5 Bb4:.5 C5:.5 A4:.5 G4:.5 F4 | G4 G4 F4 F4 | E4:.5 D4:.5 E4:.5 F4:.5 D4:2', 2),
      chords: 'Dm:4 Gm:2 Dm:2 Gm:2 Dm:2 A7:2 Dm:2 Dm:4 Gm:2 Dm:2 Gm:2 Dm:2 A7:2 Dm:2 ' +
              'Dm:2 Bb:2 C:2 F:2 Dm:2 Bb:2 C:2 F:2 ' +
              'F:4 C:2 F:2 Gm:2 Dm:2 A7:2 Dm:2 F:4 C:2 F:2 Gm:2 Dm:2 A7:2 Dm:2' },
    { id: 'hava', title: 'הבה נגילה – הפתיחה', emoji: '💃', level: 3, bpm: 108, beatsPerBar: 4,
      melody: rep('E4 E4:1.5 G#4:.5 F4:.5 E4:.5 | G#4 G#4:1.5 B4:.5 A4:.5 G#4:.5 | A4 A4:1.5 C5:.5 B4:.5 A4:.5 | G#4 F4 E4:2', 2),
      chords: 'E:4 E:4 Am:4 E:4 E:4 E:4 Am:4 E:4' },
    { id: 'ode2', title: 'אודה לשמחה – המלא', emoji: '🎻', level: 3, bpm: 112, beatsPerBar: 4,
      melody: odeA + ' | ' + odeA2 + ' | ' + odeB + ' | ' + odeA2,
      chords: 'C:4 G:4 C:4 C:2 G:2 C:4 G:4 C:4 G:2 C:2 G:2 C:2 G:2 C:2 G:2 C:2 C:1 D:1 G:2 C:4 G:4 C:4 G:2 C:2' },
    { id: 'canon', title: 'הקאנון של פכלבל', emoji: '🎼', level: 3, bpm: 84, beatsPerBar: 4,
      melody: 'F#5:2 E5:2 | D5:2 C#5:2 | B4:2 A4:2 | B4:2 C#5:2 | D5:2 C#5:2 | B4:2 A4:2 | G4:2 F#4:2 | G4:2 E4:2 | ' +
              'D4 F#4 A4 G4 | F#4 D4 F#4 E4 | D4 B3 D4 A4 | G4 B4 A4 G4 | F#4:4',
      chords: canonCh + ' ' + canonCh + ' ' + canonCh + ' D:4' },

    /* ------------------------------ level 4 ------------------------------ */
    { id: 'minuet', title: "מינואט בסול מז'ור", emoji: '👑', level: 4, bpm: 104, beatsPerBar: 3,
      melody: minuetMel, lh: minuetLh,
      chords: 'G:3 G:3 C:3 G:3 Am:3 G:3 G:3 D:3 G:3 G:3 C:3 G:3 Am:3 G:3 D:3 G:3' },
    { id: 'elise', title: 'לאליזה – הנושא', emoji: '🌹', level: 4, bpm: 60, beatsPerBar: 1.5,
      melody: feThemeMel, lh: feThemeLh, chords: feThemeCh },

    /* ------------------------------ level 5 ------------------------------ */
    { id: 'elise2', title: 'לאליזה – המלא', emoji: '🎹', level: 5, bpm: 66, beatsPerBar: 1.5,
      melody: feFullMel, lh: feFullLh, chords: feFullCh },
    { id: 'prelude', title: "פרלוד בדו מז'ור (באך)", emoji: '🏛️', level: 5, bpm: 66, beatsPerBar: 4,
      melody: bachMel, lh: bachLh, chords: bachCh }
  ];

  KK.songById = function (id) {
    for (var i = 0; i < KK.Songs.length; i++) if (KK.Songs[i].id === id) return KK.Songs[i];
    return null;
  };

})(typeof window !== 'undefined' ? window : globalThis);
