/* קלידי קסם – music theory helpers: notes, chords, song parsing, voicings */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music = {};

  var LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

  // note names with nikud, the way a first-grader reads them
  M.HE = ['דּוֹ', 'דּוֹ♯', 'רֶה', 'רֶה♯', 'מִי', 'פָה', 'פָה♯', 'סוֹל', 'סוֹל♯', 'לָה', 'לָה♯', 'סִי'];
  M.EN = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  // one colour per pitch class – the same colour on the key sticker and on the falling block
  M.COLORS = ['#ff5964', '#ff7a4d', '#ff9f1c', '#ffb92e', '#ffd43b', '#3ddc84',
              '#1fcfa5', '#22c3ee', '#3b9bff', '#5b7cfa', '#8e6bff', '#c56cf0'];

  M.pc = function (m) { return ((m % 12) + 12) % 12; };
  M.isBlack = function (m) { var p = M.pc(m); return p === 1 || p === 3 || p === 6 || p === 8 || p === 10; };
  // calm look (default): one colour per hand. M.rainbow = true brings back a colour for every note.
  M.HAND = { R: '#b56bff', L: '#35c3f3' };
  M.rainbow = false;
  M.color = function (m, hand) { return M.rainbow ? M.COLORS[M.pc(m)] : (hand === 'L' ? M.HAND.L : M.HAND.R); };
  /* length of a label as it is seen (vowel points take no width) */
  M.visLen = function (s) { return String(s).replace(/[\u0591-\u05C7]/g, '').length; };

  M.noteToMidi = function (s) {
    var m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(s);
    if (!m) throw new Error('תו לא תקין: ' + s);
    var pc = LETTER_PC[m[1].toUpperCase()];
    if (m[2] === '#' || m[2] === '♯') pc += 1;
    if (m[2] === 'b' || m[2] === '♭') pc -= 1;
    return 12 * (parseInt(m[3], 10) + 1) + pc;
  };

  M.midiToName = function (m) { return M.EN[M.pc(m)].replace('♯', '#') + (Math.floor(m / 12) - 1); };

  M.label = function (m, mode) {
    if (mode === 'none') return '';
    return (mode === 'en' ? M.EN : M.HE)[M.pc(m)];
  };

  M.freq = function (m) { return 440 * Math.pow(2, (m - 69) / 12); };

  /* ---- melody strings -------------------------------------------------
     "C4 D4:.5 E4+G4:2 R:1 | ..."  – duration in beats (default 1), R = rest,
     "+" joins simultaneous notes, "|" is a bar line (used only for validation). */
  M.parseMelody = function (str) {
    var notes = [], bars = [], t = 0, barStart = 0;
    var toks = String(str || '').trim().split(/\s+/);
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      if (!tok) continue;
      if (tok === '|') { bars.push(round6(t - barStart)); barStart = t; continue; }
      var parts = tok.split(':');
      var d = parts.length > 1 ? parseFloat(parts[1]) : 1;
      if (!(d > 0)) throw new Error('משך לא תקין: ' + tok);
      if (parts[0] !== 'R') {
        var names = parts[0].split('+');
        for (var j = 0; j < names.length; j++) notes.push({ midi: M.noteToMidi(names[j]), t: round6(t), d: d });
      }
      t += d;
    }
    if (t - barStart > 1e-9) bars.push(round6(t - barStart));
    return { notes: notes, length: round6(t), bars: bars };
  };

  function round6(x) { return Math.round(x * 1e6) / 1e6; }

  /* ---- chord symbols -------------------------------------------------- */
  var QUAL = {
    '': [0, 4, 7], 'm': [0, 3, 7], '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'm7': [0, 3, 7, 10],
    'dim': [0, 3, 6], 'sus4': [0, 5, 7], 'aug': [0, 4, 8]
  };
  var HE_ROOT = ['דו', 'רה♭', 'רה', 'מי♭', 'מי', 'פה', 'פה♯', 'סול', 'לה♭', 'לה', 'סי♭', 'סי'];
  var HE_ROOT_MIN = ['דו', 'דו♯', 'רה', 'מי♭', 'מי', 'פה', 'פה♯', 'סול', 'סול♯', 'לה', 'סי♭', 'סי'];
  var EN_ROOT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  var EN_ROOT_MIN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
  var HE_QUAL = { '': " מז'ור", 'm': ' מינור', '7': ' 7', 'maj7': " מז'ור 7", 'm7': ' מינור 7',
                  'dim': ' מוקטן', 'sus4': ' סוס 4', 'aug': ' מוגדל' };

  M.parseChordSymbol = function (sym) {
    var m = /^([A-G])([#b]?)(maj7|m7|m|7|dim|sus4|aug)?$/.exec(sym);
    if (!m) throw new Error('אקורד לא תקין: ' + sym);
    var rootPc = LETTER_PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    rootPc = M.pc(rootPc);
    var q = m[3] || '';
    var pcs = QUAL[q].map(function (iv) { return (rootPc + iv) % 12; });
    var minorish = q === 'm' || q === 'm7' || q === 'dim';
    return {
      sym: (minorish ? EN_ROOT_MIN : EN_ROOT)[rootPc] + q,
      root: rootPc, quality: q, pcs: pcs,
      he: (minorish ? HE_ROOT_MIN : HE_ROOT)[rootPc] + HE_QUAL[q]
    };
  };

  /* "C:4 F:2 G7:2 N:3 | ..."  – N = no chord */
  M.parseChords = function (str) {
    var out = [], t = 0;
    var toks = String(str || '').trim().split(/\s+/);
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      if (!tok || tok === '|') continue;
      var parts = tok.split(':');
      var d = parts.length > 1 ? parseFloat(parts[1]) : 1;
      if (!(d > 0)) throw new Error('משך לא תקין: ' + tok);
      if (parts[0] !== 'N') {
        var c = M.parseChordSymbol(parts[0]);
        out.push({ sym: c.sym, he: c.he, root: c.root, pcs: c.pcs, t: round6(t), d: d });
      }
      t += d;
    }
    return { chords: out, length: round6(t) };
  };

  /* ---- detected chords (YouTube mode): triad index 0..23 (+ext 0..3) ---- */
  // ext: 0 none, 1 dominant 7 (major), 2 major 7, 3 minor 7
  M.detSymbol = function (idx, ext) {
    var r = idx % 12, minor = idx >= 12;
    var s = (minor ? EN_ROOT_MIN : EN_ROOT)[r] + (minor ? 'm' : '');
    if (ext === 1) s += '7'; else if (ext === 2) s += 'maj7'; else if (ext === 3) s += '7';
    return s;
  };
  M.detNameHe = function (idx, ext) {
    var r = idx % 12, minor = idx >= 12;
    var root = (minor ? HE_ROOT_MIN : HE_ROOT)[r];
    if (ext === 1) return root + ' 7';
    return root + (minor ? ' מינור' : " מז'ור") + (ext === 2 || ext === 3 ? ' 7' : '');
  };
  M.detPcs = function (idx, ext) {
    var r = idx % 12, minor = idx >= 12;
    var pcs = [r, (r + (minor ? 3 : 4)) % 12, (r + 7) % 12];
    if (ext === 1 || ext === 3) pcs.push((r + 10) % 12);
    else if (ext === 2) pcs.push((r + 11) % 12);
    return pcs;
  };

  /* voicing of a detected chord for the three YouTube difficulty levels.
     returns [{midi, hand, root}] */
  M.voiceDetected = function (idx, ext, level) {
    var r = idx % 12, minor = idx >= 12;
    if (level === 'easy') return [{ midi: 60 + r, hand: 'R', root: true }];
    if (level === 'mid') {       // the triad folded into one octave, so the keys stay big on a phone
      return [{ midi: 60 + r, hand: 'R', root: true }, { midi: 60 + (r + (minor ? 3 : 4)) % 12, hand: 'R' }, { midi: 60 + (r + 7) % 12, hand: 'R' }];
    }
    var out = [{ midi: 48 + r, hand: 'L', root: true }];
    var pcs = M.detPcs(idx, ext);
    for (var i = 0; i < pcs.length; i++) out.push({ midi: 60 + pcs[i], hand: 'R', root: pcs[i] === r });
    return out;
  };
  M.rangeForLevel = function (level) {
    if (level === 'mel') return [60, 84];
    if (level === 'easy') return [60, 71];
    if (level === 'mid') return [60, 71];
    return [48, 71];
  };

  /* left-hand voicing for built-in songs: every chord tone inside C3..B3 */
  M.voiceLeft = function (pcs) {
    return pcs.map(function (p) { return 48 + p; }).sort(function (a, b) { return a - b; });
  };

  /* ---- song compilation ------------------------------------------------ */
  M.compileSong = function (song) {
    if (song._c) return song._c;
    var mel = M.parseMelody(song.melody);
    var ch = M.parseChords(song.chords);
    var lh = song.lh ? M.parseMelody(song.lh) : null;
    var length = Math.max(mel.length, ch.length, lh ? lh.length : 0);
    // finger numbers for pure five-finger C position melodies
    var five = mel.notes.length > 0 && mel.notes.every(function (n) { return n.midi >= 60 && n.midi <= 67 && !M.isBlack(n.midi); });
    var fingerOf = { 60: 1, 62: 2, 64: 3, 65: 4, 67: 5 };
    if (five) mel.notes.forEach(function (n) { n.finger = fingerOf[n.midi]; });
    song._c = { mel: mel.notes, melBars: mel.bars, lh: lh ? lh.notes : null, lhBars: lh ? lh.bars : null,
                chords: ch.chords, chordsLength: ch.length, melLength: mel.length, length: length, five: five };
    return song._c;
  };

  /* keyboard range for [lo, hi]: starts on a C or an F (where a group of black keys begins),
     grows upwards until it has enough white keys, and prefers to end on a C */
  M.fitRange = function (lo, hi, minWhites) {
    while (M.pc(lo) !== 0 && M.pc(lo) !== 5 && lo > 21) lo--;
    while (M.isBlack(hi)) hi++;
    function whites(a, b) { var n = 0; for (var m = a; m <= b; m++) if (!M.isBlack(m)) n++; return n; }
    var guard = 0;
    while (whites(lo, hi) < (minWhites || 8) && hi < 108 && guard++ < 40) { hi++; while (M.isBlack(hi)) hi++; }
    if (M.pc(hi) === 11 && hi < 108) hi++;          // ...B → include the C above
    return [lo, hi];
  };
})(typeof window !== 'undefined' ? window : globalThis);
