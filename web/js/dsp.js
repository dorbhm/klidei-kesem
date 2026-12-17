/* קלידי קסם – audio analysis: FFT, chroma, chord tracking, tempo, chord timeline.
   Pure functions/classes with no DOM access so they can be unit-tested in Node. */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var D = KK.DSP = {};

  /* ---------------------------------------------------------------- FFT */
  var tables = {};
  function table(n) {
    var t = tables[n];
    if (t) return t;
    var cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n);
    for (var i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
    var bits = Math.round(Math.log(n) / Math.LN2);
    for (i = 0; i < n; i++) {
      var r = 0, x = i;
      for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
      rev[i] = r;
    }
    var win = new Float64Array(n);
    for (i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
    t = tables[n] = { cos: cos, sin: sin, rev: rev, win: win };
    return t;
  }

  /* in-place radix-2 FFT, length must be a power of two */
  D.fft = function (re, im) {
    var n = re.length, t = table(n), rev = t.rev, cos = t.cos, sin = t.sin, i, j, k, tmp;
    for (i = 0; i < n; i++) {
      j = rev[i];
      if (j > i) { tmp = re[i]; re[i] = re[j]; re[j] = tmp; tmp = im[i]; im[i] = im[j]; im[j] = tmp; }
    }
    for (var size = 2; size <= n; size <<= 1) {
      var half = size >> 1, step = n / size;
      for (i = 0; i < n; i += size) {
        for (j = 0, k = 0; j < half; j++, k += step) {
          var wr = cos[k], wi = -sin[k], a = i + j, b = a + half;
          var xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
    }
  };

  /* ----------------------------------------------------------- Analyzer */
  D.Analyzer = function (sampleRate, bigN, smallN) {
    this.sr = sampleRate;
    this.N = bigN || 16384;
    this.n2 = smallN || 2048;
    this.re = new Float64Array(this.N); this.im = new Float64Array(this.N);
    this.mag = new Float32Array(this.N / 2);
    this.re2 = new Float64Array(this.n2); this.im2 = new Float64Array(this.n2);
    this.prev = new Float32Array(this.n2 / 2);
    this.havePrev = false;
    this.nm = Math.min(8192, this.N);                     // shorter window for the melody: better timing
    this.re3 = new Float64Array(this.nm); this.im3 = new Float64Array(this.nm);
    this.mag3 = new Float32Array(this.nm / 2); this.sal = new Float32Array(128);
  };

  /* buf: Float32Array time-domain samples (uses the LAST N of them).
     returns chroma (12), bass chroma (12), per-key salience (128) and rms energy */
  D.Analyzer.prototype.chroma = function (buf) {
    var N = this.N, re = this.re, im = this.im, mag = this.mag, win = table(N).win, sr = this.sr;
    var off = buf.length - N, i, e = 0;
    if (off < 0) throw new Error('buffer too short');
    for (i = 0; i < N; i++) { var s = buf[off + i]; e += s * s; re[i] = s * win[i]; im[i] = 0; }
    D.fft(re, im);
    var kLo = Math.max(2, Math.floor(52 * N / sr)), kHi = Math.min(N / 2 - 2, Math.ceil(2200 * N / sr));
    var mx = 0;
    for (i = kLo - 1; i <= kHi + 1; i++) { var m = Math.sqrt(re[i] * re[i] + im[i] * im[i]); mag[i] = m; if (m > mx) mx = m; }
    var chroma = new Float32Array(12), bass = new Float32Array(12), keys = new Float32Array(128);
    var thr = mx * 0.03;
    if (mx > 1e-9) {
      for (i = kLo; i <= kHi; i++) {
        var c = mag[i];
        if (c < thr || c <= mag[i - 1] || c < mag[i + 1]) continue;
        // parabolic interpolation of the peak position
        var l = mag[i - 1], r = mag[i + 1], den = l - 2 * c + r;
        var dk = den !== 0 ? 0.5 * (l - r) / den : 0;
        if (dk > 0.5) dk = 0.5; else if (dk < -0.5) dk = -0.5;
        var f = (i + dk) * sr / N;
        var p = 69 + 12 * Math.log(f / 440) / Math.LN2;
        var n = Math.round(p), dev = p - n;
        var wd = Math.cos(Math.PI * dev); wd *= wd;          // 1 on pitch, 0 at a quarter tone
        var amp = Math.sqrt(c / mx) * wd;                    // compressed magnitude
        var pc = ((n % 12) + 12) % 12;
        if (f >= 95) chroma[pc] += amp * (f <= 1000 ? 1 : 1000 / f);
        if (f <= 270) bass[pc] += amp * (f < 62 ? 0.5 : 1);
        if (n >= 0 && n < 128 && amp > keys[n]) keys[n] = amp;
      }
    }
    return { chroma: chroma, bass: bass, keys: keys, energy: Math.sqrt(e / N) };
  };

  /* spectral flux (onset strength) from the LAST n2 samples of buf */
  D.Analyzer.prototype.flux = function (buf) {
    var n = this.n2, re = this.re2, im = this.im2, win = table(n).win, prev = this.prev;
    var off = buf.length - n, i;
    for (i = 0; i < n; i++) { re[i] = buf[off + i] * win[i]; im[i] = 0; }
    D.fft(re, im);
    var kHi = Math.min(n / 2, Math.floor(8000 * n / this.sr)), sum = 0;
    for (i = 1; i < kHi; i++) {
      var v = Math.log(1 + 200 * Math.sqrt(re[i] * re[i] + im[i] * im[i]));
      var d = v - prev[i];
      if (d > 0 && this.havePrev) sum += d;
      prev[i] = v;
    }
    this.havePrev = true;
    return sum / kHi;
  };

  /* the most prominent single note (the tune) from the LAST nm samples of buf.
     returns {midi (-1 = none), sal} */
  D.Analyzer.prototype.melody = function (buf) {
    var n = this.nm, re = this.re3, im = this.im3, mag = this.mag3, win = table(n).win, sr = this.sr, S = this.sal;
    var off = buf.length - n, i, m;
    for (i = 0; i < n; i++) { re[i] = buf[off + i] * win[i]; im[i] = 0; }
    D.fft(re, im);
    var kLo = Math.max(2, Math.floor(120 * n / sr)), kHi = Math.min(n / 2 - 2, Math.ceil(5200 * n / sr)), mx = 0;
    for (i = kLo - 1; i <= kHi + 1; i++) { var v = Math.sqrt(re[i] * re[i] + im[i] * im[i]); mag[i] = v; if (v > mx) mx = v; }
    for (m = 0; m < 128; m++) S[m] = 0;
    if (mx < 1e-7) return { midi: -1, sal: 0 };
    var thr = mx * 0.05;
    for (i = kLo; i <= kHi; i++) {
      var c = mag[i];
      if (c < thr || c <= mag[i - 1] || c < mag[i + 1]) continue;
      var l = mag[i - 1], r = mag[i + 1], den = l - 2 * c + r, dk = den !== 0 ? 0.5 * (l - r) / den : 0;
      if (dk > 0.5) dk = 0.5; else if (dk < -0.5) dk = -0.5;
      var p = 69 + 12 * Math.log((i + dk) * sr / n / 440) / Math.LN2, q = Math.round(p), dev = p - q;
      if (q < 0 || q > 127 || Math.abs(dev) > 0.4) continue;
      var a = Math.sqrt(c / mx);
      if (a > S[q]) S[q] = a;
    }
    var best = -1, bestSc = 0;
    for (m = 55; m <= 96; m++) {
      var s = S[m];
      if (s < 0.42) continue;
      // a partial of a lower, stronger note is not a note of its own
      if (S[m - 12] >= s || S[m - 19] >= s * 1.1 || S[m - 24] >= s * 1.1 || S[m - 28] >= s * 1.15) continue;
      var sc = s + 0.22 * S[m + 12] + 0.004 * (m - 55);
      if (sc > bestSc) { bestSc = sc; best = m; }
    }
    return { midi: best, sal: bestSc };
  };

  /* keeps a melody note only when it is heard in two analysis frames in a row */
  D.MelodyTracker = function () { this.cur = -1; this.cand = -1; this.n = 0; this.off = 0; };
  D.MelodyTracker.prototype.update = function (midi) {
    if (midi === this.cur) { this.cand = -1; this.n = 0; this.off = 0; }
    else if (midi < 0) { this.cand = -1; this.n = 0; if (++this.off >= 2) this.cur = -1; }
    else {
      this.off = 0;
      if (midi === this.cand) this.n++; else { this.cand = midi; this.n = 1; }
      if (this.n >= 2) { this.cur = midi; this.cand = -1; this.n = 0; }
    }
    return this.cur;
  };
  D.MelodyTracker.prototype.reset = function () { this.cur = -1; this.cand = -1; this.n = 0; this.off = 0; };

  /* ------------------------------------------------------- ChordTracker */
  var TPL = (function () {
    var t = [];
    for (var q = 0; q < 2; q++) for (var r = 0; r < 12; r++) {
      var v = new Float32Array(12);
      v[r] = 1; v[(r + (q ? 3 : 4)) % 12] = 0.9; v[(r + 7) % 12] = 1;
      var norm = Math.sqrt(1 + 0.81 + 1);
      for (var i = 0; i < 12; i++) v[i] /= norm;
      t.push(v);
    }
    return t;
  })();

  D.ChordTracker = function (opts) {
    opts = opts || {};
    this.tau = opts.tau || 0.3;            // chroma smoothing time constant (s)
    this.sm = new Float32Array(12);
    this.bs = new Float32Array(12);
    this.cur = -1; this.ext = 0; this.conf = 0;
    this.cand = -1; this.candN = 0;
    this.eRef = 0; this.silent = 0;
    this.scores = new Float32Array(24);
  };

  /* frame: {chroma, bass, energy}; dt: seconds since previous frame */
  D.ChordTracker.prototype.update = function (frame, dt) {
    var a = Math.exp(-dt / this.tau), i, sm = this.sm, bs = this.bs;
    this.eRef = Math.max(frame.energy, this.eRef * Math.exp(-dt / 20));
    var quiet = frame.energy < Math.max(2e-4, 0.03 * this.eRef);
    for (i = 0; i < 12; i++) {
      sm[i] = a * sm[i] + (1 - a) * (quiet ? 0 : frame.chroma[i]);
      bs[i] = a * bs[i] + (1 - a) * (quiet ? 0 : frame.bass[i]);
    }
    if (quiet) {
      if (++this.silent >= 3) { this.cur = -1; this.ext = 0; this.conf = 0; this.cand = -1; this.candN = 0; }
      return this.result();
    }
    this.silent = 0;
    var n2 = 0, b2 = 0, sSum = 0, bSum = 0;
    for (i = 0; i < 12; i++) { n2 += sm[i] * sm[i]; b2 += bs[i] * bs[i]; sSum += sm[i]; bSum += bs[i]; }
    if (n2 < 1e-12) return this.result();
    var inv = 1 / Math.sqrt(n2), binv = b2 > 1e-12 ? 1 / Math.sqrt(b2) : 0;
    var bw = 0.14 * Math.min(1, bSum / (0.15 * sSum + 1e-9));   // bass counts only when it is really there
    var best = -1, bestS = -1, sc = this.scores;
    for (var c = 0; c < 24; c++) {
      var t = TPL[c], s = 0;
      for (i = 0; i < 12; i++) s += sm[i] * t[i];
      s = s * inv + bw * bs[c % 12] * binv;
      sc[c] = s;
      if (s > bestS) { bestS = s; best = c; }
    }
    if (this.cur < 0) {
      if (bestS >= 0.55) { this.cur = best; this.cand = -1; this.candN = 0; }
    } else if (best !== this.cur) {
      var margin = bestS - sc[this.cur];
      if (margin > 0.04) {
        if (this.cand === best) this.candN++; else { this.cand = best; this.candN = 1; }
        if (this.candN >= 2 || margin > 0.16) { this.cur = best; this.cand = -1; this.candN = 0; }
      } else { this.cand = -1; this.candN = 0; }
    } else { this.cand = -1; this.candN = 0; }

    if (this.cur >= 0) {
      var r = this.cur % 12, minor = this.cur >= 12;
      var tri = (sm[r] + sm[(r + (minor ? 3 : 4)) % 12] + sm[(r + 7) % 12]) / 3;
      var b7 = sm[(r + 10) % 12], M7 = sm[(r + 11) % 12];
      this.ext = 0;
      if (b7 > 0.62 * tri && b7 >= M7) this.ext = minor ? 3 : 1;
      else if (!minor && M7 > 0.62 * tri) this.ext = 2;
      this.conf = sc[this.cur];
    }
    return this.result();
  };
  D.ChordTracker.prototype.result = function () { return { idx: this.cur, ext: this.ext, conf: this.conf }; };
  D.ChordTracker.prototype.reset = function () {
    for (var i = 0; i < 12; i++) { this.sm[i] = 0; this.bs[i] = 0; }
    this.cur = -1; this.ext = 0; this.cand = -1; this.candN = 0; this.silent = 0;
  };

  /* ------------------------------------------------------ TempoEstimator */
  D.TempoEstimator = function () { this.t = []; this.v = []; this.bpm = 0; this.conf = 0; this.hist = []; };
  D.TempoEstimator.prototype.push = function (t, v) {
    var n = this.t.length;
    if (n && t <= this.t[n - 1]) return;
    this.t.push(t); this.v.push(v);
    while (this.t.length && this.t[0] < t - 14) { this.t.shift(); this.v.shift(); }
  };
  D.TempoEstimator.prototype.reset = function () { this.t = []; this.v = []; this.hist = []; this.bpm = 0; this.conf = 0; };

  /* returns {bpm, conf}; needs at least ~6 s of onset data */
  D.TempoEstimator.prototype.estimate = function () {
    var T = this.t, V = this.v, n = T.length;
    if (n < 50 || T[n - 1] - T[0] < 6) return { bpm: this.bpm, conf: this.conf };
    var FS = 100, t0 = T[0], len = Math.floor((T[n - 1] - t0) * FS), env = new Float32Array(len), j = 0, i;
    for (i = 0; i < len; i++) {
      var tt = t0 + i / FS;
      while (j < n - 2 && T[j + 1] < tt) j++;
      var span = T[j + 1] - T[j];
      var u = span > 0 ? (tt - T[j]) / span : 0;
      if (u < 0) u = 0; else if (u > 1) u = 1;
      env[i] = span > 0.25 ? 0 : V[j] + (V[j + 1] - V[j]) * u;   // do not interpolate across gaps
    }
    // remove the local mean (0.5 s) and half-wave rectify
    var w = 25, acc = 0, out = new Float32Array(len);
    for (i = 0; i < len; i++) {
      acc += env[i]; if (i >= 2 * w) acc -= env[i - 2 * w];
      var mean = acc / Math.min(i + 1, 2 * w);
      var c = i >= w ? env[i - w] - mean : 0;
      out[i >= w ? i - w : 0] = c > 0 ? c : 0;
    }
    function R(lag) {
      var s = 0, m = len - lag;
      if (m <= 10) return 0;
      for (var k = 0; k < m; k++) s += out[k] * out[k + lag];
      return s / m;
    }
    var r0 = R(0);
    if (r0 < 1e-12) return { bpm: this.bpm, conf: 0 };
    var best = 0, bestS = -1, bestR = 0, lo = 30, hi = 110;   // 200 .. ~55 bpm
    var acf = new Float32Array(2 * hi + 2);
    for (i = lo - 1; i <= 2 * hi + 1 && i < len - 10; i++) acf[i] = R(i);
    for (var lag = lo; lag <= hi; lag++) {
      var bpm = 6000 / lag;
      var prior = Math.exp(-0.5 * Math.pow(Math.log(bpm / 112) / Math.LN2 / 0.75, 2));
      var s = (acf[lag] + 0.5 * acf[2 * lag]) * prior;
      if (s > bestS) { bestS = s; best = lag; bestR = acf[lag]; }
    }
    if (!best) return { bpm: this.bpm, conf: 0 };
    var l = acf[best - 1], r = acf[best + 1], cc = acf[best], den = l - 2 * cc + r;
    var frac = den !== 0 ? 0.5 * (l - r) / den : 0;
    if (frac > 0.5) frac = 0.5; else if (frac < -0.5) frac = -0.5;
    var est = 6000 / (best + frac);
    var conf = Math.max(0, Math.min(1, bestR / r0 * 2.2));
    // median over the recent estimates keeps the number steady on screen
    this.hist.push(est); if (this.hist.length > 7) this.hist.shift();
    var sorted = this.hist.slice().sort(function (x, y) { return x - y; });
    this.bpm = sorted[sorted.length >> 1];
    this.conf = conf;
    return { bpm: this.bpm, conf: conf };
  };

  /* --------------------------------------------------------- OnsetGate
     turns the flux stream into discrete "beat" pulses for the live visual */
  D.OnsetGate = function () { this.mean = 0; this.dev = 0; this.last = -1; this.prev = 0; this.rising = false; };
  D.OnsetGate.prototype.push = function (t, v, dt) {
    var a = Math.exp(-dt / 1.2), hit = false;
    var thr = this.mean + 1.6 * this.dev + 1e-4;
    if (v > thr && v > this.prev && (this.last < 0 || t - this.last > 0.22)) { hit = true; this.last = t; }
    this.mean = a * this.mean + (1 - a) * v;
    this.dev = a * this.dev + (1 - a) * Math.abs(v - this.mean);
    this.prev = v;
    return hit;
  };

  /* ---------------------------------------------------------- Timeline
     chord per 0.1 s slot of the video.  code: 0 unknown, 1 no chord,
     2 + triadIdx(0..23) + 24 * ext(0..3) */
  D.SLOT = 0.1;
  D.MAX_SLOTS = 72000;          // two hours
  D.code = function (idx, ext) { return idx < 0 ? 1 : 2 + idx + 24 * (ext || 0); };
  D.decode = function (code) {
    if (code < 2) return { idx: -1, ext: 0 };
    var v = code - 2; return { idx: v % 24, ext: Math.floor(v / 24) };
  };

  D.Timeline = function (duration) {
    this.n = Math.max(1, Math.min(D.MAX_SLOTS, Math.ceil((duration > 0 && isFinite(duration) ? duration : 0) / D.SLOT)));
    this.data = new Uint8Array(this.n);
    this.mel = new Uint8Array(this.n);        // melody: 0 unknown, 1 none, 2 + (midi - 36)
    this.dirty = false; this.rev = 0;
  };
  D.Timeline.prototype.resize = function (duration) {
    var n = Math.max(1, Math.min(D.MAX_SLOTS, Math.ceil((duration > 0 && isFinite(duration) ? duration : 0) / D.SLOT)));
    if (n === this.n) return;
    var d = new Uint8Array(n); d.set(this.data.subarray(0, Math.min(n, this.n)));
    var ml = new Uint8Array(n); ml.set(this.mel.subarray(0, Math.min(n, this.n)));
    this.data = d; this.mel = ml; this.n = n; this.rev++;
  };
  D.Timeline.prototype.write = function (t, code) {
    var i = Math.floor(t / D.SLOT);
    if (i < 0 || i >= this.n) return;
    if (this.data[i] !== code) { this.data[i] = code; this.dirty = true; this.rev++; }
  };
  /* fill every slot in [t0, t1) – used when frames arrive slower than the slot rate */
  D.Timeline.prototype.writeRange = function (t0, t1, code) {
    var a = Math.max(0, Math.floor(t0 / D.SLOT)), b = Math.min(this.n - 1, Math.floor(t1 / D.SLOT));
    for (var i = a; i <= b; i++) if (this.data[i] !== code) { this.data[i] = code; this.dirty = true; this.rev++; }
  };
  D.Timeline.prototype.coverage = function () {
    // slots where a chord or a melody note was really heard ("listened but silent" does not count)
    var k = 0; for (var i = 0; i < this.n; i++) if (this.data[i] >= 2 || this.mel[i] >= 2) k++;
    return k / this.n;
  };
  D.Timeline.prototype.at = function (t) {
    var i = Math.floor(t / D.SLOT);
    return i >= 0 && i < this.n ? this.data[i] : 0;
  };
  D.Timeline.prototype.clear = function () { this.data.fill(0); this.mel.fill(0); this.dirty = true; this.rev++; };
  D.melCode = function (midi) { return midi < 36 || midi > 127 ? 1 : 2 + (midi - 36); };
  D.Timeline.prototype.writeMelRange = function (t0, t1, code) {
    var a = Math.max(0, Math.floor(t0 / D.SLOT)), b = Math.min(this.n - 1, Math.floor(t1 / D.SLOT));
    for (var i = a; i <= b; i++) if (this.mel[i] !== code) { this.mel[i] = code; this.dirty = true; this.rev++; }
  };
  /* melody notes [{t0, t1, midi}]: equal neighbours are joined over one-slot gaps, blips are dropped */
  D.Timeline.prototype.notes = function (minLen) {
    var d = this.mel, n = this.n, min = Math.max(1, Math.round((minLen || 0.15) / D.SLOT)), out = [], i = 0;
    while (i < n) {
      var c = d[i], j = i; while (j < n && d[j] === c) j++;
      if (c >= 2) {
        var last = out[out.length - 1], midi = c - 2 + 36;
        if (last && last.midi === midi && i * D.SLOT - last.t1 <= D.SLOT * 1.01) last.t1 = j * D.SLOT;
        else out.push({ t0: i * D.SLOT, t1: j * D.SLOT, midi: midi });
      }
      i = j;
    }
    return out.filter(function (x) { return Math.round((x.t1 - x.t0) / D.SLOT) >= min; });
  };

  /* run-length encode to "code*count,..." */
  D.Timeline.prototype.serialize = function (layer) {
    var out = [], d = layer === 'mel' ? this.mel : this.data, i = 0;
    while (i < this.n) {
      var j = i; while (j < this.n && d[j] === d[i]) j++;
      out.push(d[i].toString(36) + (j - i > 1 ? '*' + (j - i).toString(36) : ''));
      i = j;
    }
    return out.join(',');
  };
  function rle(str) {
    var runs = String(str || '').split(','), parsed = [], total = 0;
    for (var i = 0; i < runs.length; i++) {
      if (!runs[i]) continue;
      var p = runs[i].split('*'), code = parseInt(p[0], 36), cnt = p.length > 1 ? parseInt(p[1], 36) : 1;
      if (!(code >= 0 && code < 256) || !(cnt > 0)) continue;
      if (total + cnt > D.MAX_SLOTS) cnt = D.MAX_SLOTS - total;
      if (cnt <= 0) break;
      parsed.push([code, cnt]); total += cnt;
    }
    return { runs: parsed, total: total };
  }
  function fill(arr, runs) {
    var k = 0;
    for (var i = 0; i < runs.length && k < arr.length; i++) for (var c = 0; c < runs[i][1] && k < arr.length; c++) arr[k++] = runs[i][0];
  }
  D.Timeline.parse = function (str, duration, melStr) {
    var a = rle(str), b = rle(melStr);
    var tl2 = new D.Timeline(duration > 0 ? duration : Math.max(a.total, b.total) * D.SLOT);
    fill(tl2.data, a.runs); fill(tl2.mel, b.runs);
    return tl2;
  };
  D.Timeline.parseOld = function (str, duration) {
    var runs = String(str || '').split(','), total = 0, parsed = [], i;
    for (i = 0; i < runs.length; i++) {
      if (!runs[i]) continue;
      var p = runs[i].split('*'), code = parseInt(p[0], 36), cnt = p.length > 1 ? parseInt(p[1], 36) : 1;
      if (!(code >= 0 && code < 256) || !(cnt > 0)) continue;
      parsed.push([code, cnt]); total += cnt;
    }
    var tl = new D.Timeline(duration > 0 ? duration : total * D.SLOT);
    var k = 0;
    for (i = 0; i < parsed.length && k < tl.n; i++) for (var c = 0; c < parsed[i][1] && k < tl.n; c++) tl.data[k++] = parsed[i][0];
    return tl;
  };

  /* smoothed chord segments: [{t0, t1, idx, ext}] (chord runs only).
     - runs shorter than minLen are absorbed into a neighbour
     - the 7th-extension is decided by majority inside each run */
  D.Timeline.prototype.segments = function (minLen) {
    var d = this.data, n = this.n, min = Math.max(1, Math.round((minLen || 0.45) / D.SLOT));
    // 1. runs by triad (ext ignored): key 0 unknown, 1 none, 2.. triads
    var runs = [], i = 0;
    function key(c) { return c < 2 ? c : 2 + (c - 2) % 24; }
    while (i < n) {
      var k = key(d[i]), j = i; while (j < n && key(d[j]) === k) j++;
      runs.push({ k: k, a: i, b: j }); i = j;
    }
    // 2. absorb short chord/none runs into neighbours (never invent data over long unknown gaps)
    var changed = true, guard = 0;
    while (changed && guard++ < 6) {
      changed = false;
      for (i = 0; i < runs.length; i++) {
        var r = runs[i], len = r.b - r.a;
        if (len >= min) continue;
        var L = runs[i - 1], R = runs[i + 1];
        var okL = L && L.k >= 2, okR = R && R.k >= 2;
        if (r.k === 0 && !(okL && okR && L.k === R.k)) continue;   // unknown gap only bridged inside one chord
        if (r.k < 2 && !(okL || okR)) continue;
        var into = null;
        if (okL && okR) into = (L.b - L.a) >= (R.b - R.a) ? L : R;
        else if (okL) into = L; else if (okR) into = R;
        if (!into) continue;
        if (into === L) L.b = r.b; else R.a = r.a;
        runs.splice(i, 1); i--; changed = true;
      }
      // merge equal neighbours
      for (i = 1; i < runs.length; i++) if (runs[i].k === runs[i - 1].k) { runs[i - 1].b = runs[i].b; runs.splice(i, 1); i--; changed = true; }
    }
    // 3. emit
    var out = [];
    for (i = 0; i < runs.length; i++) {
      var q = runs[i];
      if (q.k < 2) continue;
      var cnt = [0, 0, 0, 0];
      for (var s = q.a; s < q.b; s++) if (d[s] >= 2 && key(d[s]) === q.k) cnt[Math.floor((d[s] - 2) / 24)]++;
      var ext = 0, total = cnt[0] + cnt[1] + cnt[2] + cnt[3];
      for (var e = 1; e < 4; e++) if (cnt[e] > total * 0.5) ext = e;
      out.push({ t0: q.a * D.SLOT, t1: q.b * D.SLOT, idx: q.k - 2, ext: ext });
    }
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
