/* קלידי קסם – Web Audio synth (no samples): piano, bells, organ + metronome click */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var A = KK.Audio = { ctx: null, muted: false, preset: 'piano' };
  var master = null, waves = {}, held = {}, live = [];

  var PRESETS = {
    piano: { harm: [0, 1, 0.55, 0.32, 0.18, 0.12, 0.07, 0.05, 0.03], attack: 0.004, sustain: 0, release: 0.16, filter: true,
             decay: function (m) { return Math.max(0.7, Math.min(3.4, 3.3 - (m - 36) * 0.035)); } },
    bells: { harm: [0, 1, 0, 0, 0.5, 0, 0, 0.22, 0, 0, 0.1], attack: 0.002, sustain: 0, release: 0.45, filter: false,
             decay: function () { return 1.5; } },
    organ: { harm: [0, 1, 0.7, 0.45, 0.25, 0.2, 0.1], attack: 0.012, sustain: 0.8, release: 0.07, filter: false,
             decay: function () { return 0; } }
  };
  A.PRESETS = ['piano', 'bells', 'organ'];

  A.init = function () {
    if (A.ctx) return A.ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { A.ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { A.ctx = new AC(); }
    var ctx = A.ctx;
    master = ctx.createGain(); master.gain.value = A.muted ? 0 : 0.9;
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    master.connect(comp); comp.connect(ctx.destination);
    Object.keys(PRESETS).forEach(function (k) {
      var h = PRESETS[k].harm, re = new Float32Array(h.length), im = new Float32Array(h);
      waves[k] = ctx.createPeriodicWave(re, im);
    });
    return ctx;
  };

  A.resume = function () {
    var c = A.init();
    if (c && c.state !== 'running' && c.resume) { try { c.resume(); } catch (e) { /* ignore */ } }
    return c;
  };

  A.setMuted = function (b) {
    A.muted = !!b;
    if (master) master.gain.setTargetAtTime(b ? 0 : 0.9, A.ctx.currentTime, 0.02);
  };
  A.setPreset = function (p) { if (PRESETS[p]) A.preset = p; };

  function voice(midi, vel, when, presetName) {
    var ctx = A.resume();
    if (!ctx) return null;
    var p = PRESETS[presetName || A.preset], t = Math.max(ctx.currentTime, when || 0);
    var osc = ctx.createOscillator(), g = ctx.createGain(), f = KK.Music.freq(midi);
    osc.setPeriodicWave(waves[presetName || A.preset]);
    osc.frequency.value = f;
    var peak = (vel == null ? 0.8 : vel) * 0.30 * (midi > 84 ? 0.75 : midi < 48 ? 1.15 : 1);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + p.attack);
    if (p.sustain > 0) g.gain.setTargetAtTime(peak * p.sustain, t + p.attack, 0.15);
    else g.gain.setTargetAtTime(0.0001, t + p.attack, p.decay(midi) / 3.2);
    var last = g;
    if (p.filter) {
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.4;
      lp.frequency.setValueAtTime(Math.min(11000, f * 7), t);
      lp.frequency.setTargetAtTime(Math.min(6000, f * 2.4), t, 0.22);
      osc.connect(lp); lp.connect(g);
    } else osc.connect(g);
    last.connect(master);
    osc.start(t);
    var v = { osc: osc, g: g, midi: midi, p: p, t: t, done: false };
    live.push(v);
    osc.onended = function () { v.done = true; var i = live.indexOf(v); if (i >= 0) live.splice(i, 1); try { g.disconnect(); } catch (e) { /* ignore */ } };
    if (live.length > 30) release(live[0], ctx.currentTime, 0.03);
    return v;
  }

  function release(v, at, rel) {
    if (!v || v.rel) return;
    v.rel = true;
    var ctx = A.ctx, t = Math.max(ctx.currentTime, at || 0), r = rel || v.p.release;
    try {
      if (v.g.gain.cancelAndHoldAtTime) v.g.gain.cancelAndHoldAtTime(t);
      else { v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); }
    } catch (e) { /* ignore */ }
    v.g.gain.setTargetAtTime(0.0001, t, r / 3);
    try { v.osc.stop(t + r * 2 + 0.05); } catch (e) { /* ignore */ }
  }

  /* key held by a finger */
  A.noteOn = function (midi, vel) {
    if (held[midi]) release(held[midi]);
    held[midi] = voice(midi, vel);
  };
  A.noteOff = function (midi) {
    if (held[midi]) { release(held[midi]); delete held[midi]; }
  };
  /* note played by the app: fixed duration (seconds), optional delay */
  A.play = function (midi, dur, vel, delay, preset) {
    var ctx = A.resume();
    if (!ctx) return;
    var t = ctx.currentTime + (delay || 0), v = voice(midi, vel, t, preset);
    if (!v) return;
    var r = v.p.release;
    v.auto = true;                 // ends by itself, but pause / back / voice stealing can still cut it
    v.g.gain.setTargetAtTime(0.0001, t + Math.max(0.05, dur), r / 3);
    try { v.osc.stop(t + Math.max(0.05, dur) + r * 2 + 0.05); } catch (e) { /* ignore */ }
  };
  A.allOff = function () {
    Object.keys(held).forEach(function (m) { release(held[m]); delete held[m]; });
    if (A.ctx) live.slice().forEach(function (v) { release(v, A.ctx.currentTime, 0.06); });
  };

  /* metronome tick. vol 0..1 (default 0.5), when: optional AudioContext time to play at */
  A.click = function (accent, vol, when) {
    var ctx = A.resume();
    if (!ctx) return;
    var v = vol == null ? 0.5 : Math.max(0, Math.min(1, vol));
    if (v <= 0) return;
    var t = Math.max(ctx.currentTime, when || 0), o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = accent ? 1568 : 1046;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5 * v, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.09);
  };

  /* a steady metronome on the audio clock (free play). volFn() is read on every beat, so the slider acts at once */
  var metro = { timer: 0, next: 0, n: 0, bpm: 90 };
  A.metroStart = function (bpm, perBar, volFn, onBeat) {
    A.metroStop();
    var ctx = A.resume();
    if (!ctx) return;
    metro.bpm = bpm; metro.next = ctx.currentTime + 0.08; metro.n = 0;
    metro.timer = setInterval(function () {
      var c = A.ctx;
      if (!c || c.state !== 'running') return;
      if (metro.next < c.currentTime - 0.3) metro.next = c.currentTime + 0.05;       // we were suspended: do not burst
      while (metro.next < c.currentTime + 0.12) {
        var acc = metro.n % (perBar || 4) === 0;
        A.click(acc, volFn ? volFn() : 0.5, metro.next);
        if (onBeat) (function (ac, delay) { setTimeout(function () { onBeat(ac); }, Math.max(0, delay * 1000)); })(acc, metro.next - c.currentTime);
        metro.n++; metro.next += 60 / metro.bpm;
      }
    }, 25);
  };
  A.metroSetBpm = function (bpm) { metro.bpm = bpm; };
  A.metroStop = function () { if (metro.timer) { clearInterval(metro.timer); metro.timer = 0; } };
  A.metroOn = function () { return !!metro.timer; };

  A.fanfare = function (n) {
    var seq = n >= 3 ? [72, 76, 79, 84, 88] : n === 2 ? [72, 76, 79, 84] : [72, 76, 79];
    seq.forEach(function (m, i) { A.play(m, 0.5, 0.7, i * 0.11, 'bells'); });
  };
  A.blip = function (midi) { A.play(midi || 84, 0.18, 0.5, 0, 'bells'); };
})(typeof window !== 'undefined' ? window : globalThis);
