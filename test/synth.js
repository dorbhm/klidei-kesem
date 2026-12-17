/* test helper: synthesize chord progressions as PCM so the analysis can be tested without a microphone */
'use strict';

function midiFreq(m, cents) { return 440 * Math.pow(2, (m - 69 + (cents || 0) / 100) / 12); }

function addTone(buf, sr, t0, dur, freq, amp, nHarm, decay) {
  var a = Math.floor(t0 * sr), b = Math.min(buf.length, Math.floor((t0 + dur) * sr));
  for (var i = a; i < b; i++) {
    var t = (i - a) / sr, left = (b - i) / sr;
    var env = Math.exp(-t / decay) * Math.min(1, t / 0.005) * Math.min(1, left / 0.03);
    var s = 0;
    for (var h = 1; h <= nHarm; h++) {
      if (freq * h > sr / 2 - 500) break;
      s += Math.sin(2 * Math.PI * freq * h * t) / Math.pow(h, 1.3);
    }
    buf[i] += amp * env * s;
  }
}

/* chords: [{root (pc), minor, ext, beats}], returns {pcm, sr, truth:[{t0,t1,idx}], bpm} */
function progression(chords, opts) {
  opts = opts || {};
  var sr = opts.sr || 48000, bpm = opts.bpm || 100, beat = 60 / bpm, cents = opts.cents || 0;
  var total = 0; chords.forEach(function (c) { total += c.beats * beat; });
  var lead = opts.lead || 0, buf = new Float32Array(Math.ceil((total + lead + 0.5) * sr));
  var t = lead, truth = [], seed = opts.seed || 7;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  chords.forEach(function (c) {
    var dur = c.beats * beat;
    var third = c.minor ? 3 : 4, tones = [0, third, 7];
    if (c.ext === 1 || c.ext === 3) tones.push(10); else if (c.ext === 2) tones.push(11);
    for (var b = 0; b < c.beats; b++) {
      var bt = t + b * beat;
      if (opts.bass !== false) addTone(buf, sr, bt, beat * 0.95, midiFreq(36 + c.root + (c.root > 7 ? 0 : 12), cents), 0.5, 8, 0.8);
      tones.forEach(function (iv) {
        var m = 60 + ((c.root + iv) % 12);
        if (opts.spread && rnd() > 0.5) m -= 12;
        addTone(buf, sr, bt, beat * 0.95, midiFreq(m, cents), 0.3, 6, 0.9);
      });
      if (opts.melody) {
        var scale = c.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
        var deg = scale[Math.floor(rnd() * 7)];
        addTone(buf, sr, bt + (rnd() > 0.5 ? beat / 2 : 0), beat * 0.45, midiFreq(72 + ((c.root + deg) % 12), cents), 0.28, 5, 0.5);
      }
      if (opts.drums) {     // noise burst on every beat
        var a = Math.floor(bt * sr), n = Math.floor(0.03 * sr);
        for (var i = 0; i < n && a + i < buf.length; i++) buf[a + i] += 0.35 * (rnd() * 2 - 1) * Math.exp(-i / (0.008 * sr));
      }
    }
    truth.push({ t0: t, t1: t + dur, idx: c.root + (c.minor ? 12 : 0), ext: c.ext || 0 });
    t += dur;
  });
  if (opts.noise) for (var i = 0; i < buf.length; i++) buf[i] += opts.noise * (rnd() * 2 - 1);
  // normalise to a sane level
  var mx = 0; for (i = 0; i < buf.length; i++) if (Math.abs(buf[i]) > mx) mx = Math.abs(buf[i]);
  var g = (opts.level || 0.6) / (mx || 1); for (i = 0; i < buf.length; i++) buf[i] *= g;
  return { pcm: buf, sr: sr, truth: truth, bpm: bpm, duration: buf.length / sr };
}

function wavBuffer(pcm, sr) {
  var n = pcm.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (var i = 0; i < n; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(pcm[i] * 32767))), 44 + i * 2);
  return b;
}

var C = function (root, beats, minor, ext) { return { root: root, beats: beats || 4, minor: !!minor, ext: ext || 0 }; };

module.exports = { progression: progression, wavBuffer: wavBuffer, midiFreq: midiFreq, addTone: addTone, C: C };
