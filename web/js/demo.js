/* קלידי קסם – demo player for places that cannot load YouTube or open a microphone (the in-chat simulator).
   It plays a synthesized example song and exposes the same small API the YouTube controller uses.
   The audio it plays is fed straight into the real analysis, so the chords and notes on screen are really detected. */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music;
  var Demo = KK.Demo = { active: false, ID: 'demoCanon01', TITLE: 'שיר לדוגמה: הקאנון של פכלבל', BPM: 88 };
  try { Demo.active = root.name === 'kk-sim'; } catch (e) { /* ignore */ }

  var BEATS = 36;                     // two lines of the canon (32 beats) and a closing chord

  function tone(d, sr, t0, dur, midi, amp, nH, decay) {
    var a = Math.floor(t0 * sr), b = Math.min(d.length, Math.floor((t0 + dur) * sr)), f = M.freq(midi), w = 2 * Math.PI * f / sr;
    for (var i = a; i < b; i++) {
      var t = (i - a) / sr, left = (b - i) / sr, env = Math.exp(-t / decay) * Math.min(1, t / 0.006) * Math.min(1, left / 0.04), s = 0, ph = w * (i - a);
      for (var h = 1; h <= nH; h++) { if (f * h > sr / 2 - 600) break; s += Math.sin(ph * h) / Math.pow(h, 1.35); }
      d[i] += amp * env * s;
    }
  }

  Demo.render = function (ctx) {
    var song = KK.songById('canon'), c = M.compileSong(song), beat = 60 / Demo.BPM, sr = ctx.sampleRate;
    var buf = ctx.createBuffer(1, Math.ceil((BEATS * beat + 0.4) * sr), sr), d = buf.getChannelData(0), i;
    c.mel.forEach(function (n) { if (n.t < 32) tone(d, sr, n.t * beat, n.d * beat * 0.96, n.midi, 0.34, 6, 1.1); });
    tone(d, sr, 32 * beat, 4 * beat, 74, 0.34, 6, 1.6);
    var chords = c.chords.filter(function (k) { return k.t < 32; });
    chords.push({ t: 32, d: 4, root: 2, pcs: [2, 6, 9] });
    chords.forEach(function (k) {
      for (var b = 0; b < k.d; b++) {
        var t = (k.t + b) * beat;
        tone(d, sr, t, beat * 0.95, 36 + k.root + (k.root > 7 ? 0 : 12), 0.36, 7, 0.8);      // bass
        k.pcs.forEach(function (pc) { tone(d, sr, t, beat * 0.95, 48 + pc + (pc < 2 ? 12 : 0), 0.2, 5, 0.9); });
      }
    });
    var mx = 0; for (i = 0; i < d.length; i++) if (Math.abs(d[i]) > mx) mx = Math.abs(d[i]);
    if (mx > 0) for (i = 0; i < d.length; i++) d[i] *= 0.7 / mx;
    return buf;
  };

  function Player(holder, opts) {
    var self = this;
    this.opts = opts || {}; this.holder = holder; this.state = 5; this.offset = 0; this.startedAt = 0; this.src = null; this.dead = false;
    this.dur = BEATS * 60 / Demo.BPM;
    this.ctx = KK.Audio.init();
    this.out = this.ctx.createGain(); this.out.gain.value = 0.85;
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 256; this.an.smoothingTimeConstant = 0.75;
    this.out.connect(this.an); this.out.connect(this.ctx.destination);
    this.outNode = this.out;
    this.bins = new Uint8Array(this.an.frequencyBinCount);
    holder.innerHTML = '<div class="demoplayer" id="yt-frame" dir="rtl"><canvas></canvas>' +
      '<div class="dcap">שיר לדוגמה במקום סרטון יוטיוב</div>' +
      '<button class="dplay" aria-label="נגן או השהה"></button>' +
      '<div class="dbar" dir="ltr"><i></i></div></div>';
    this.el = holder.firstChild; this.cv = this.el.querySelector('canvas'); this.btn = this.el.querySelector('.dplay'); this.bar = this.el.querySelector('.dbar');
    this.btn.addEventListener('click', function () { if (self.state === 1) self.pauseVideo(); else self.playVideo(); });
    this.bar.addEventListener('click', function (e) { var r = self.bar.getBoundingClientRect(); self.seekTo(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * self.dur); });
    this.paint();
    setTimeout(function () {
      if (self.dead) return;
      self.buf = Demo.render(self.ctx);
      self.fire('onReady');
      (function loop() { if (self.dead) return; self.draw(); self.raf = requestAnimationFrame(loop); })();
    }, 40);
  }
  Player.prototype.fire = function (n, data) { var f = this.opts.events && this.opts.events[n]; if (f) f({ target: this, data: data }); };
  Player.prototype.paint = function () {
    this.btn.innerHTML = this.state === 1
      ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5Z"/></svg>';
    this.el.classList.toggle('playing', this.state === 1);
  };
  Player.prototype.stopSrc = function () { var s = this.src; this.src = null; if (s) { try { s.onended = null; s.stop(); s.disconnect(); } catch (e) { /* ignore */ } } };
  Player.prototype.playVideo = function () {
    if (this.state === 1 || !this.buf) return;
    var self = this, ctx = KK.Audio.resume();
    if (this.offset >= this.dur - 0.05) this.offset = 0;
    var s = ctx.createBufferSource(); s.buffer = this.buf; s.connect(this.out);
    s.start(0, this.offset, this.dur - this.offset);
    this.startedAt = ctx.currentTime - this.offset; this.src = s; this.state = 1;
    s.onended = function () { if (self.src !== s) return; self.src = null; self.offset = self.dur; self.state = 0; self.paint(); self.fire('onStateChange', 0); };
    this.paint(); this.fire('onStateChange', 1);
  };
  Player.prototype.pauseVideo = function () {
    if (this.state !== 1) return;
    this.offset = this.getCurrentTime(); this.stopSrc(); this.state = 2; this.paint(); this.fire('onStateChange', 2);
  };
  Player.prototype.seekTo = function (t) {
    t = Math.max(0, Math.min(this.dur, +t || 0));
    if (this.state === 1) { this.stopSrc(); this.state = 2; this.offset = t; this.playVideo(); }
    else { this.offset = t; if (this.state === 0) this.state = 2; }
  };
  Player.prototype.getCurrentTime = function () { return this.state === 1 ? Math.min(this.dur, Math.max(0, this.ctx.currentTime - this.startedAt)) : this.offset; };
  Player.prototype.getDuration = function () { return this.dur; };
  Player.prototype.getPlayerState = function () { return this.state; };
  Player.prototype.getPlaybackRate = function () { return 1; };
  Player.prototype.setPlaybackRate = function () { /* the example song plays at its own speed only */ };
  Player.prototype.getAvailablePlaybackRates = function () { return [1]; };
  Player.prototype.getVideoData = function () { return { video_id: Demo.ID, title: Demo.TITLE }; };
  Player.prototype.destroy = function () {
    this.dead = true; cancelAnimationFrame(this.raf); this.stopSrc();
    try { this.out.disconnect(); this.an.disconnect(); } catch (e) { /* ignore */ }
  };
  Player.prototype.draw = function () {
    var cv = this.cv, w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(3, root.devicePixelRatio || 1);
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    var g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    this.an.getByteFrequencyData(this.bins);
    var n = 24, bw = w / n, t = this.getCurrentTime();
    for (var i = 0; i < n; i++) {
      var v = this.bins[2 + i * 2] / 255, bh = Math.max(4, v * h * 0.62);
      g.fillStyle = M.color(60 + (i * 7) % 12); g.globalAlpha = 0.35 + 0.65 * v;
      g.fillRect(i * bw + bw * 0.18, h - 26 - bh, bw * 0.64, bh);
    }
    g.globalAlpha = 1;
    this.bar.firstChild.style.transform = 'scaleX(' + (this.dur ? t / this.dur : 0).toFixed(4) + ')';
  };

  Demo.Player = Player;
})(typeof window !== 'undefined' ? window : globalThis);
