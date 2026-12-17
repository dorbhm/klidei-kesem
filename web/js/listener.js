/* קלידי קסם – microphone listening: feeds the analysis in dsp.js and reports chord / notes / beat */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var D = KK.DSP;
  var L = KK.Listener = { active: false, pending: false, info: {}, lastError: '' };
  var startP = null, gen = 0;
  var stream = null, src = null, an = null, mute = null, timer = null, buf = null;
  var analyzer = null, tracker = null, melT = null, tempo = null, gate = null, cb = null, k = 0, last = 0, lastChroma = 0, lastTempo = 0;

  L.supported = function () { return !!(root.navigator && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); };

  /* onFrame({t, idx, ext, conf, keys, energy, beat, bpm, bpmConf}) roughly 13 times a second,
     plus {beat:true, t} between frames */
  var direct = false;
  function begin(ctx, onFrame) {
    an = ctx.createAnalyser();
    var N = 16384;
    try { an.fftSize = N; } catch (e) { N = 8192; an.fftSize = N; }
    an.smoothingTimeConstant = 0;
    mute = ctx.createGain(); mute.gain.value = 0;
    src.connect(an); an.connect(mute); mute.connect(ctx.destination);   // keeps the graph pulling, plays nothing
    buf = new Float32Array(N);
    analyzer = new D.Analyzer(ctx.sampleRate, N, 2048);
    tracker = new D.ChordTracker(); melT = new D.MelodyTracker(); tempo = new D.TempoEstimator(); gate = new D.OnsetGate();
    cb = onFrame; k = 0; last = lastChroma = lastTempo = performance.now() / 1000;
    L.active = true; L.lastError = '';
    L.bpm = 0; L.bpmConf = 0;
    timer = setInterval(tick, 25);
  }

  /* node: optional AudioNode to analyse directly instead of the microphone */
  L.start = function (onFrame, node) {
    if (L.active) { cb = onFrame; return Promise.resolve(); }
    if (node) {
      var c0 = KK.Audio.resume();
      if (!c0) return Promise.reject(new Error('noaudio'));
      direct = true; src = node; L.info = { sampleRate: c0.sampleRate, label: 'direct feed (demo)' };
      begin(c0, onFrame);
      return Promise.resolve();
    }
    if (startP) { cb = onFrame; return startP; }              // a start is already on its way: do not open a second stream
    if (!L.supported()) { L.lastError = 'unsupported'; return Promise.reject(new Error('unsupported')); }
    var ctx = KK.Audio.resume();
    if (!ctx) return Promise.reject(new Error('noaudio'));
    // processing off: echo cancellation would subtract exactly the song we want to hear
    var want = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }, video: false };
    var my = ++gen;
    L.pending = true;
    startP = navigator.mediaDevices.getUserMedia(want).then(function (s) {
      if (my !== gen) { s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* ignore */ } }); throw new Error('cancelled'); }
      try { if (ctx.state !== 'running') ctx.resume(); } catch (e) { /* ignore */ }   // the permission dialog may have suspended it
      stream = s;
      var tr = s.getAudioTracks()[0];
      L.info = { sampleRate: ctx.sampleRate, label: tr && tr.label };
      try { var st = tr.getSettings(); L.info.ec = st.echoCancellation; L.info.ns = st.noiseSuppression; L.info.agc = st.autoGainControl; L.info.rate = st.sampleRate; } catch (e) { /* ignore */ }
      if (tr) tr.onended = function () { L.stop(); if (L.onLost) L.onLost(); };
      direct = false;
      src = ctx.createMediaStreamSource(s);
      begin(ctx, onFrame);
    }, function (err) {
      L.lastError = (err && err.name) || 'error';
      throw err;
    }).then(function (v) { startP = null; L.pending = false; return v; }, function (e) { startP = null; L.pending = false; throw e; });
    return startP;
  };

  function tick() {
    if (!L.active || !an) return;
    var actx = KK.Audio.ctx;
    if (actx && actx.state !== 'running') { try { actx.resume(); } catch (e) { /* ignore */ } }
    var now = performance.now() / 1000, dt = Math.max(0.001, now - last);
    last = now;
    if (dt > 0.5) { tracker.reset(); melT.reset(); tempo.reset(); }           // we were suspended; start clean
    an.getFloatTimeDomainData(buf);
    var fl = analyzer.flux(buf), beat = gate.push(now, fl, dt);
    tempo.push(now, fl);
    k++;
    if (k % 3 === 0) {
      var f = analyzer.chroma(buf), r = tracker.update(f, Math.max(0.001, now - lastChroma));
      var mel = r.idx < 0 && f.energy < 1e-4 ? melT.update(-1) : melT.update(analyzer.melody(buf).midi);
      lastChroma = now;
      if (now - lastTempo > 1.5) { lastTempo = now; var te = tempo.estimate(); L.bpm = te.bpm; L.bpmConf = te.conf; }
      if (cb) cb({ t: now, idx: r.idx, ext: r.ext, conf: r.conf, mel: mel, keys: f.keys, energy: f.energy, beat: beat, bpm: L.bpm, bpmConf: L.bpmConf });
    } else if (beat && cb) cb({ t: now, beat: true });
  }

  L.stop = function () {
    gen++;                                   // cancels a start that has not resolved yet
    L.active = false;
    if (timer) { clearInterval(timer); timer = null; }
    try { if (src) { if (direct) src.disconnect(an); else src.disconnect(); } if (an) an.disconnect(); if (mute) mute.disconnect(); } catch (e) { /* ignore */ }
    direct = false;
    if (stream) stream.getTracks().forEach(function (t) { try { t.onended = null; t.stop(); } catch (e) { /* ignore */ } });
    stream = src = an = mute = null; cb = null;
  };
  L.resetTracking = function () { if (tracker) tracker.reset(); if (melT) melT.reset(); };
})(typeof window !== 'undefined' ? window : globalThis);
