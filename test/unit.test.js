/* Node unit tests: music data, parsers, analysis.  run: node test/unit.test.js */
'use strict';
var assert = require('assert');
var path = require('path');
var W = path.join(__dirname, '..', 'web', 'js');
require(path.join(W, 'music.js'));
require(path.join(W, 'songs.js'));
require(path.join(W, 'dsp.js'));
var hasYT = false;
try { require(path.join(W, 'ytlink.js')); hasYT = true; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
var KK = globalThis.KK, M = KK.Music, D = KK.DSP;
var S = require('./synth.js'), C = S.C;

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + (e && e.message)); }
}
function near(a, b, eps, msg) { assert.ok(Math.abs(a - b) <= eps, (msg || '') + ' expected ' + b + ' ± ' + eps + ', got ' + a); }

console.log('\n# music');
test('note names → midi', function () {
  assert.strictEqual(M.noteToMidi('C4'), 60); assert.strictEqual(M.noteToMidi('A4'), 69);
  assert.strictEqual(M.noteToMidi('F#4'), 66); assert.strictEqual(M.noteToMidi('Bb3'), 58);
  assert.strictEqual(M.noteToMidi('C#5'), 73); assert.strictEqual(M.noteToMidi('G2'), 43);
  assert.throws(function () { M.noteToMidi('H4'); });
});
test('melody parser: durations, rests, simultaneous notes, bars', function () {
  var p = M.parseMelody('C4 D4:.5 R:.5 E4+G4:2 | C5:4');
  assert.strictEqual(p.notes.length, 5); assert.deepStrictEqual(p.bars, [4, 4]); assert.strictEqual(p.length, 8);
  assert.strictEqual(p.notes[2].t, 2); assert.strictEqual(p.notes[3].t, 2); assert.strictEqual(p.notes[3].midi, 67);
});
test('chord symbols', function () {
  assert.deepStrictEqual(M.parseChordSymbol('C').pcs, [0, 4, 7]);
  assert.deepStrictEqual(M.parseChordSymbol('Am').pcs, [9, 0, 4]);
  assert.deepStrictEqual(M.parseChordSymbol('G7').pcs, [7, 11, 2, 5]);
  assert.deepStrictEqual(M.parseChordSymbol('F#m').pcs, [6, 9, 1]);
  assert.deepStrictEqual(M.parseChordSymbol('C#dim').pcs, [1, 4, 7]);
  assert.strictEqual(M.parseChordSymbol('Am').he, 'לה מינור');
  assert.strictEqual(M.parseChordSymbol('C').he, "דו מז'ור");
});
test('detected chord helpers', function () {
  assert.strictEqual(M.detSymbol(0, 0), 'C'); assert.strictEqual(M.detSymbol(21, 0), 'Am');
  assert.strictEqual(M.detSymbol(7, 1), 'G7'); assert.strictEqual(M.detSymbol(14, 3), 'Dm7');
  assert.deepStrictEqual(M.detPcs(21, 3), [9, 0, 4, 7]);
  assert.deepStrictEqual(M.voiceDetected(7, 0, 'easy').map(function (v) { return v.midi; }), [67]);
  assert.deepStrictEqual(M.voiceDetected(7, 0, 'mid').map(function (v) { return v.midi; }).sort(), [62, 67, 71]);
  assert.strictEqual(M.detNameHe(0, 1), 'דו 7'); assert.strictEqual(M.detNameHe(0, 2), "דו מז'ור 7"); assert.strictEqual(M.detNameHe(21, 3), 'לה מינור 7');
  var pro = M.voiceDetected(9 + 12, 3, 'pro').map(function (v) { return v.midi; });
  assert.strictEqual(pro[0], 57); assert.ok(pro.slice(1).every(function (m) { return m >= 60 && m <= 71; }));
  ['easy', 'mid', 'pro'].forEach(function (lv) {
    var r = M.rangeForLevel(lv);
    for (var i = 0; i < 24; i++) for (var e = 0; e < 4; e++) M.voiceDetected(i, e, lv).forEach(function (v) {
      assert.ok(v.midi >= r[0] && v.midi <= r[1], lv + ' voicing out of range: ' + v.midi);
    });
  });
});
test('fitRange gives white-key edges and enough keys', function () {
  var r = M.fitRange(60, 67, 8); assert.ok(!M.isBlack(r[0]) && !M.isBlack(r[1]));
  var n = 0; for (var m = r[0]; m <= r[1]; m++) if (!M.isBlack(m)) n++;
  assert.ok(n >= 8); assert.ok(r[0] <= 60 && r[1] >= 67);
});

console.log('\n# song library');
KK.Songs.forEach(function (song) {
  test('song "' + song.id + '" parses, bars add up, chords cover the melody', function () {
    var c = M.compileSong(song);
    assert.ok(c.mel.length > 5, 'too few notes');
    c.melBars.forEach(function (b, i) { near(b, song.beatsPerBar, 1e-6, 'melody bar ' + (i + 1)); });
    if (c.lhBars) {
      c.lhBars.forEach(function (b, i) { near(b, song.beatsPerBar, 1e-6, 'left-hand bar ' + (i + 1)); });
      assert.strictEqual(c.lhBars.length, c.melBars.length, 'left hand bar count');
    }
    near(c.chordsLength, c.melLength, 1e-6, 'chords length vs melody length');
    c.mel.concat(c.lh || []).forEach(function (n) { assert.ok(n.midi >= 36 && n.midi <= 96, 'note out of piano range'); });
    assert.ok(song.level >= 1 && song.level <= 5 && song.bpm > 30 && song.title && song.emoji);
  });
});
test('every level has songs; ids unique; level-1 songs are five-finger', function () {
  var ids = {};
  KK.Songs.forEach(function (s) { assert.ok(!ids[s.id], 'duplicate ' + s.id); ids[s.id] = 1; });
  for (var l = 1; l <= 5; l++) assert.ok(KK.Songs.some(function (s) { return s.level === l; }), 'level ' + l);
  KK.Songs.filter(function (s) { return s.level === 1; }).forEach(function (s) { assert.ok(M.compileSong(s).five, s.id + ' is not five-finger'); });
});
test('melody notes fit their chord most of the time (catches transposed/typo chords)', function () {
  KK.Songs.forEach(function (song) {
    var c = M.compileSong(song), inChord = 0, total = 0;
    c.mel.forEach(function (n) {
      if (n.d < 1) return;      // only notes long enough to matter harmonically
      var ch = null;
      c.chords.forEach(function (k) { if (n.t >= k.t - 1e-6 && n.t < k.t + k.d - 1e-6) ch = k; });
      if (!ch) return;
      total++; if (ch.pcs.indexOf(M.pc(n.midi)) >= 0) inChord++;
    });
    if (total >= 8) assert.ok(inChord / total >= 0.6, song.id + ': only ' + inChord + '/' + total + ' long notes are chord tones');
  });
});

console.log('\n# fft');
test('fft finds a sine at the right bin', function () {
  var n = 1024, re = new Float64Array(n), im = new Float64Array(n);
  for (var i = 0; i < n; i++) re[i] = Math.sin(2 * Math.PI * 37 * i / n) + 0.5 * Math.cos(2 * Math.PI * 100 * i / n);
  D.fft(re, im);
  var mag = []; for (i = 0; i < n / 2; i++) mag.push(Math.hypot(re[i], im[i]));
  near(mag[37], n / 2, 1e-6); near(mag[100], n / 4, 1e-6); assert.ok(mag[50] < 1e-6);
});

/* run the analysis the same way the app does: 75 ms chroma hop, 25 ms flux hop */
function analyze(sig, opts) {
  opts = opts || {};
  var an = new D.Analyzer(sig.sr, 16384, 2048), tr = new D.ChordTracker(), te = new D.TempoEstimator(), og = new D.OnsetGate();
  var hop = 0.025, frames = [], onsets = [], k = 0, N = 16384;
  for (var t = N / sig.sr; t < sig.duration; t += hop, k++) {
    var end = Math.floor(t * sig.sr), buf = sig.pcm.subarray(end - N, end);
    var fl = an.flux(buf); te.push(t, fl); if (og.push(t, fl, hop)) onsets.push(t);
    if (k % 3 === 0) { var f = an.chroma(buf), r = tr.update(f, hop * 3); frames.push({ t: t, idx: r.idx, ext: r.ext, keys: f.keys, energy: f.energy }); }
  }
  return { frames: frames, tempo: te.estimate(), onsets: onsets };
}
function accuracy(frames, truth, lag) {
  var ok = 0, n = 0;
  frames.forEach(function (f) {
    var tt = f.t - lag, tr = null;
    truth.forEach(function (s) { if (tt >= s.t0 && tt < s.t1) tr = s; });
    if (!tr) return;
    n++; if (f.idx === tr.idx) ok++;
  });
  return n ? ok / n : 0;
}
function bestLag(frames, truth) {
  var best = 0, bl = 0;
  for (var l = 0; l <= 0.9; l += 0.05) { var a = accuracy(frames, truth, l); if (a > best) { best = a; bl = l; } }
  return { acc: best, lag: bl };
}

console.log('\n# chord detection on synthesized audio');
var report = [];
function chordCase(name, chords, opts, minAcc) {
  test(name, function () {
    var sig = S.progression(chords, opts), res = analyze(sig), b = bestLag(res.frames, sig.truth);
    var fixed = accuracy(res.frames, sig.truth, 0.35);
    report.push(name + ': best ' + (b.acc * 100).toFixed(0) + '% @lag ' + b.lag.toFixed(2) + 's, @0.35s ' + (fixed * 100).toFixed(0) + '%, bpm ' + res.tempo.bpm.toFixed(1));
    assert.ok(b.acc >= minAcc, 'accuracy ' + (b.acc * 100).toFixed(1) + '% < ' + minAcc * 100 + '%');
    assert.ok(fixed >= minAcc - 0.08, 'accuracy at the app default lag ' + (fixed * 100).toFixed(1) + '%');
    return res;
  });
}
var pop = [C(0), C(7), C(9, 4, true), C(5), C(0), C(7), C(9, 4, true), C(5)];
chordCase('C G Am F, clean', pop, { bpm: 100 }, 0.88);
chordCase('C G Am F, 44.1 kHz', pop, { bpm: 100, sr: 44100 }, 0.88);
chordCase('C G Am F, noise + melody + drums', pop, { bpm: 100, noise: 0.05, melody: true, drums: true }, 0.82);
chordCase('C G Am F, +20 cents', pop, { bpm: 100, cents: 20 }, 0.85);
chordCase('C G Am F, no bass (small speaker)', pop, { bpm: 100, bass: false, noise: 0.03 }, 0.82);
chordCase('Em C G D, 2 beats per chord at 120 bpm', [C(4, 2, true), C(0, 2), C(7, 2), C(2, 2), C(4, 2, true), C(0, 2), C(7, 2), C(2, 2), C(4, 2, true), C(0, 2), C(7, 2), C(2, 2)], { bpm: 120, melody: true }, 0.7);
chordCase('flat keys: Bb Gm Eb F', [C(10), C(7, 4, true), C(3), C(5), C(10), C(7, 4, true), C(3), C(5)], { bpm: 90, melody: true, noise: 0.03 }, 0.82);
chordCase('minor keys: F#m D A E', [C(6, 4, true), C(2), C(9), C(4), C(6, 4, true), C(2), C(9), C(4)], { bpm: 110, spread: true }, 0.82);
chordCase('quiet input (mic far away)', pop, { bpm: 100, level: 0.02, noise: 0.002 }, 0.85);

test('all 24 triads are recognised in isolation', function () {
  var wrong = [];
  for (var i = 0; i < 24; i++) {
    var sig = S.progression([C(i % 12, 6, i >= 12)], { bpm: 120, lead: 0.2 }), res = analyze(sig);
    var last = res.frames[res.frames.length - 4];
    if (last.idx !== i) wrong.push(M.detSymbol(i, 0) + '→' + (last.idx < 0 ? 'none' : M.detSymbol(last.idx, 0)));
  }
  assert.deepStrictEqual(wrong, []);
});
test('seventh chords: triad is right and the extension is flagged', function () {
  var sig = S.progression([C(7, 8, false, 1), C(0, 8, false, 2), C(2, 8, true, 3)], { bpm: 120 }), res = analyze(sig);
  function at(t) { var f = null; res.frames.forEach(function (x) { if (x.t <= t) f = x; }); return f; }
  var a = at(3.6), b = at(7.6), c = at(11.6);
  assert.strictEqual(a.idx, 7); assert.strictEqual(a.ext, 1);
  assert.strictEqual(b.idx, 0); assert.strictEqual(b.ext, 2);
  assert.strictEqual(c.idx, 14); assert.strictEqual(c.ext, 3);
});
test('plain triads are not flagged as sevenths', function () {
  var sig = S.progression(pop, { bpm: 100 }), res = analyze(sig), ext = 0, n = 0;
  res.frames.forEach(function (f) { if (f.idx >= 0) { n++; if (f.ext) ext++; } });
  assert.ok(ext / n < 0.1, 'false sevenths: ' + ext + '/' + n);
});
test('silence gives "no chord", and key salience lights the played keys', function () {
  var sig = S.progression([C(0, 8)], { bpm: 120, lead: 0.1 });
  var silent = new Float32Array(sig.sr * 2); var joined = new Float32Array(sig.pcm.length + silent.length);
  joined.set(sig.pcm, 0);
  var res = analyze({ pcm: joined, sr: sig.sr, duration: joined.length / sig.sr });
  assert.strictEqual(res.frames[res.frames.length - 1].idx, -1, 'should fall back to no chord');
  var mid = res.frames[Math.floor(res.frames.length / 3)];
  [60, 64, 67].forEach(function (m) { assert.ok(mid.keys[m] > 0.3, 'key ' + m + ' salience ' + mid.keys[m]); });
  assert.ok(mid.keys[61] < 0.15 && mid.keys[66] < 0.15);
});

console.log('\n# melody (single notes over an accompaniment)');
function melodySignal(notes, bpm, opts) {
  opts = opts || {};
  var beat = 60 / bpm, chords = [], total = 0; notes.forEach(function (n) { total += n[1]; });
  for (var b = 0; b < Math.ceil(total / 4); b++) chords.push(C([0, 5, 7, 0][b % 4], 4));
  var sig = S.progression(chords, { bpm: bpm, level: 1, bass: opts.bass !== false });
  var t = 0, truth = [];
  notes.forEach(function (n) { if (n[0]) { S.addTone(sig.pcm, sig.sr, t * beat, n[1] * beat * 0.92, S.midiFreq(n[0]), opts.amp || 0.6, 6, 0.7); truth.push({ t0: t * beat, t1: (t + n[1]) * beat, midi: n[0] }); } t += n[1]; });
  var mx = 0, i; for (i = 0; i < sig.pcm.length; i++) if (Math.abs(sig.pcm[i]) > mx) mx = Math.abs(sig.pcm[i]);
  for (i = 0; i < sig.pcm.length; i++) sig.pcm[i] *= 0.6 / mx;
  sig.melTruth = truth; return sig;
}
function analyzeMel(sig) {
  var an = new D.Analyzer(sig.sr, 16384, 2048), mt = new D.MelodyTracker(), out = [], N = 16384;
  for (var t = N / sig.sr; t < sig.duration; t += 0.075) { var end = Math.floor(t * sig.sr); out.push({ t: t, midi: mt.update(an.melody(sig.pcm.subarray(end - N, end)).midi) }); }
  return out;
}
var tune = [[72, 1], [74, 1], [76, 1], [72, 1], [76, 1], [77, 1], [79, 2], [79, 0.5], [81, 0.5], [79, 0.5], [77, 0.5], [76, 1], [72, 1], [74, 1], [67, 1], [72, 2]];
test('melody notes are followed (frame accuracy ≥ 80% at the app lag)', function () {
  var sig = melodySignal(tune, 100), fr = analyzeMel(sig), ok = 0, n = 0;
  fr.forEach(function (f) { var tt = f.t - 0.22, tr = null; sig.melTruth.forEach(function (x) { if (tt >= x.t0 + 0.05 && tt < x.t1 - 0.05) tr = x; }); if (!tr) return; n++; if (f.midi === tr.midi) ok++; });
  report.push('melody: ' + (100 * ok / n).toFixed(0) + '% of ' + n + ' frames');
  assert.ok(ok / n >= 0.8, 'melody accuracy ' + (100 * ok / n).toFixed(1) + '%');
});
test('melody → timeline notes reproduce the tune in order', function () {
  var sig = melodySignal(tune, 100), fr = analyzeMel(sig), tl = new D.Timeline(sig.duration), prev = null;
  fr.forEach(function (f) { var t = f.t - 0.22; if (prev !== null) tl.writeMelRange(prev, t, D.melCode(f.midi)); prev = t; });
  var got = tl.notes(0.15).map(function (x) { return x.midi; }), want = tune.map(function (x) { return x[0]; });
  // allow a couple of slips: compare with an edit distance
  var dp = []; for (var i = 0; i <= got.length; i++) { dp.push([i]); for (var j = 1; j <= want.length; j++) dp[i][j] = i === 0 ? j : Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (got[i - 1] === want[j - 1] ? 0 : 1)); }
  var dist = dp[got.length][want.length];
  report.push('melody notes: edit distance ' + dist + ' over ' + want.length + ' notes (' + got.length + ' detected)');
  assert.ok(dist <= 3, 'edit distance ' + dist + ': ' + got.join(' '));
  var back = D.Timeline.parse(tl.serialize(), sig.duration, tl.serialize('mel'));
  assert.deepStrictEqual(Array.from(back.mel), Array.from(tl.mel));
});
test('no melody is invented in silence', function () {
  var an = new D.Analyzer(48000, 16384, 2048), z = new Float32Array(16384);
  assert.strictEqual(an.melody(z).midi, -1);
});

console.log('\n# tempo');
[80, 100, 120, 140].forEach(function (bpm) {
  test('tempo ' + bpm + ' bpm (± 4%, octave-normalised)', function () {
    var ch = []; for (var i = 0; i < 6; i++) ch.push(C([0, 7, 9, 5][i % 4], 4, i % 4 === 2));
    var sig = S.progression(ch, { bpm: bpm, drums: true, melody: true }), res = analyze(sig);
    var est = res.tempo.bpm; assert.ok(est > 0, 'no estimate');
    while (est < bpm * 0.75) est *= 2; while (est > bpm * 1.5) est /= 2;
    near(est, bpm, bpm * 0.04);
    assert.ok(res.onsets.length >= ch.length * 4 * 0.5, 'too few beat pulses: ' + res.onsets.length);
  });
});

console.log('\n# chord timeline');
test('write / coverage / serialize round-trip', function () {
  var tl = new D.Timeline(30);
  for (var t = 0; t < 10; t += 0.1) tl.write(t, D.code(0, 0));
  for (t = 10; t < 20; t += 0.1) tl.write(t, D.code(21, 3));
  near(tl.coverage(), 2 / 3, 0.02);
  var quiet = new D.Timeline(30); for (var q = 0; q < 30; q += 0.1) quiet.write(q, 1);
  assert.strictEqual(quiet.coverage(), 0, 'listening to silence is not coverage');
  assert.ok(D.Timeline.parse('2*zzzzzz', 1e12).n <= D.MAX_SLOTS, 'corrupt sizes are capped');
  var s = tl.serialize(); assert.ok(s.length < 40, 'RLE should be tiny: ' + s);
  var back = D.Timeline.parse(s, 30);
  assert.deepStrictEqual(Array.from(back.data), Array.from(tl.data));
  assert.deepStrictEqual(D.decode(back.at(15)), { idx: 21, ext: 3 });
  assert.deepStrictEqual(D.decode(back.at(25)), { idx: -1, ext: 0 }); assert.strictEqual(back.at(25), 0);
});
test('segments: glitches are absorbed, unknown gaps are not invented', function () {
  var tl = new D.Timeline(40), t;
  for (t = 0; t < 8; t += 0.1) tl.write(t + 0.01, D.code(0, 0));
  tl.write(3.01, D.code(4, 0)); tl.write(3.11, D.code(4, 0));          // 0.2 s glitch inside C
  tl.write(5.01, 0);                                                    // dropped frame inside C
  for (t = 8; t < 12; t += 0.1) tl.write(t + 0.01, D.code(7, t < 10.5 ? 1 : 0));
  for (t = 20; t < 24; t += 0.1) tl.write(t + 0.01, D.code(21, 0));     // after a long unscanned gap
  var seg = tl.segments(0.45);
  assert.strictEqual(seg.length, 3, JSON.stringify(seg));
  near(seg[0].t0, 0, 0.01); near(seg[0].t1, 8, 0.11); assert.strictEqual(seg[0].idx, 0);
  assert.strictEqual(seg[1].idx, 7); assert.strictEqual(seg[1].ext, 1); near(seg[1].t1, 12, 0.11);
  near(seg[2].t0, 20, 0.11); assert.strictEqual(seg[2].idx, 21);
});
test('end to end: analysis → timeline → segments match the song', function () {
  var sig = S.progression(pop, { bpm: 100, melody: true, noise: 0.03, drums: true }), res = analyze(sig);
  var tl = new D.Timeline(sig.duration), prev = null;
  res.frames.forEach(function (f) { var t = f.t - 0.35; if (prev !== null) tl.writeRange(prev, t, D.code(f.idx, f.ext)); prev = t; });
  var seg = tl.segments(0.45);
  assert.deepStrictEqual(seg.map(function (s) { return M.detSymbol(s.idx, 0); }), ['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F']);
  seg.forEach(function (s, i) { if (i) near(s.t0, sig.truth[i].t0, 0.35, 'boundary ' + i); });
  var size = tl.serialize().length; assert.ok(size < 400, 'serialized size ' + size);
});

if (hasYT) {
  console.log('\n# youtube links');
  var id = 'dQw4w9WgXcQ';
  var good = [
    'https://www.youtube.com/watch?v=' + id, 'https://youtube.com/watch?v=' + id + '&t=42s&list=PLabc',
    'http://www.youtube.com/watch?feature=share&v=' + id, 'https://youtu.be/' + id, 'https://youtu.be/' + id + '?si=AbCdEfGh123',
    'https://m.youtube.com/watch?v=' + id, 'https://music.youtube.com/watch?v=' + id + '&si=xyz',
    'https://www.youtube.com/shorts/' + id, 'https://www.youtube.com/embed/' + id + '?rel=0',
    'https://www.youtube.com/live/' + id + '?feature=shared', 'https://www.youtube-nocookie.com/embed/' + id,
    'youtube.com/watch?v=' + id, 'www.youtu.be/' + id, id, '  ' + id + '  ',
    'תראה את השיר הזה https://youtu.be/' + id + '?si=abc מהמם!', 'Watch "Song" on YouTube\nhttps://youtu.be/' + id,
    'https://www.youtube.com/v/' + id, 'vnd.youtube:' + id,
    'https://youtu.be/' + id + '.', 'ראו (https://youtu.be/' + id + '), יפה', 'https://www.youtube.com/watch?v=' + id + ','
  ];
  good.forEach(function (u) { test('accepts ' + JSON.stringify(u).slice(0, 60), function () { assert.strictEqual(KK.parseYouTubeId(u), id); }); });
  var bad = ['', '   ', 'שלום', 'https://www.youtube.com/', 'https://www.youtube.com/playlist?list=PL1234567890abcdef',
             'https://www.youtube.com/@somechannel', 'https://vimeo.com/123456789', 'https://example.com/watch?v=' + id,
             'https://www.youtube.com/watch?v=short', 'not a link at all but eleven', 'abracadabra'];
  bad.forEach(function (u) { test('rejects ' + JSON.stringify(u).slice(0, 60), function () { assert.strictEqual(KK.parseYouTubeId(u), null); }); });
}

console.log('\n' + report.join('\n'));
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
