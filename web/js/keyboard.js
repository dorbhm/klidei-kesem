/* קלידי קסם – on-screen piano keyboard (DOM, multi-touch, glissando) */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music;

  function Keyboard(el, handlers) {
    this.el = el; this.h = handlers || {};
    this.lo = 60; this.hi = 72; this.labelMode = 'he';
    this.geom = {}; this.keys = {}; this.nWhite = 0;
    this.ptr = {}; this.cnt = {}; this.enabled = true;
    this.timers = {};
    var self = this;
    function at(e) { return self.keyAt(e.clientX, e.clientY); }
    el.addEventListener('pointerdown', function (e) {
      if (e.button > 0) return;
      e.preventDefault();
      var m = at(e);
      if (e.pointerId in self.ptr) { var old = self.ptr[e.pointerId]; delete self.ptr[e.pointerId]; if (old != null) self._up(old); }
      if (m == null) return;
      self.ptr[e.pointerId] = m; self._down(m);
      try { el.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    });
    el.addEventListener('pointermove', function (e) {
      if (!(e.pointerId in self.ptr)) return;
      var m = at(e), cur = self.ptr[e.pointerId];
      if (m === cur) return;
      if (cur != null) self._up(cur);
      self.ptr[e.pointerId] = m;
      if (m != null) self._down(m);
    });
    function end(e) {
      if (!(e.pointerId in self.ptr)) return;
      var cur = self.ptr[e.pointerId];
      delete self.ptr[e.pointerId];
      if (cur != null) self._up(cur);
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }

  Keyboard.prototype.setRange = function (lo, hi) {
    while (M.isBlack(lo)) lo--;
    while (M.isBlack(hi)) hi++;
    this.releaseAll();
    this.lo = lo; this.hi = hi; this.geom = {}; this.keys = {};
    var el = this.el, m, nW = 0;
    el.innerHTML = '';
    for (m = lo; m <= hi; m++) if (!M.isBlack(m)) nW++;
    this.nWhite = nW;
    var ww = 1 / nW, bw = ww * 0.62, wi = 0, frag = document.createDocumentFragment();
    for (m = lo; m <= hi; m++) {
      var black = M.isBlack(m), x, w;
      if (black) { x = wi * ww - bw / 2; w = bw; } else { x = wi * ww; w = ww; wi++; }
      this.geom[m] = { x: x, w: w, black: black };
      var k = document.createElement('div');
      k.className = 'key ' + (black ? 'black' : 'white') + (M.pc(m) === 0 ? ' isc' : '');
      k.style.left = (x * 100) + '%'; k.style.width = (w * 100) + '%';
      k.style.setProperty('--c', M.color(m));
      k.setAttribute('data-m', m);
      var st = document.createElement('span'); st.className = 'st';
      k.appendChild(st);
      frag.appendChild(k);
      this.keys[m] = k;
    }
    el.appendChild(frag);
    this.setLabels(this.labelMode);
    this.measure();
  };

  Keyboard.prototype.setLabels = function (mode) {
    this.labelMode = mode;
    for (var m in this.keys) {
      var st = this.keys[m].firstChild;
      st.textContent = M.isBlack(+m) ? '' : M.label(+m, mode);
    }
    this.el.setAttribute('data-labels', mode);
  };

  Keyboard.prototype.measure = function () {
    var w = this.el.clientWidth || 1;
    this.el.style.setProperty('--kw', (w / Math.max(1, this.nWhite)) + 'px');
  };

  Keyboard.prototype.keyAt = function (cx, cy) {
    var r = this.el.getBoundingClientRect();
    if (cx < r.left || cx >= r.right || cy < r.top - 4 || cy > r.bottom + 30) return null;
    var fx = (cx - r.left) / r.width, fy = (cy - r.top) / r.height, m;
    if (fy < 0.6) {
      for (m = this.lo; m <= this.hi; m++) {
        var g = this.geom[m];
        if (g.black && fx >= g.x && fx < g.x + g.w) return m;
      }
    }
    var idx = Math.min(this.nWhite - 1, Math.max(0, Math.floor(fx * this.nWhite))), i = 0;
    for (m = this.lo; m <= this.hi; m++) if (!this.geom[m].black) { if (i === idx) return m; i++; }
    return null;
  };

  Keyboard.prototype._down = function (m) {
    this.cnt[m] = (this.cnt[m] || 0) + 1;
    if (this.cnt[m] > 1) return;
    var k = this.keys[m]; if (k) k.classList.add('down');
    if (this.h.down) this.h.down(m);
  };
  Keyboard.prototype._up = function (m) {
    if (!this.cnt[m]) return;
    if (--this.cnt[m] > 0) return;
    delete this.cnt[m];
    var k = this.keys[m]; if (k) k.classList.remove('down');
    if (this.h.up) this.h.up(m);
  };
  Keyboard.prototype.releaseAll = function () {
    for (var m in this.cnt) { var k = this.keys[m]; if (k) k.classList.remove('down'); if (this.h.up) this.h.up(+m); }
    this.cnt = {}; this.ptr = {};
  };
  /* external (MIDI keyboard) input goes through the same path */
  Keyboard.prototype.extDown = function (m) { this._down(m); };
  Keyboard.prototype.extUp = function (m) { this._up(m); };

  /* app-driven light on a key (demo / accompaniment / live listening) */
  Keyboard.prototype.flash = function (m, ms) {
    var k = this.keys[m], self = this; if (!k) return;
    k.classList.add('lit');
    clearTimeout(this.timers[m]);
    this.timers[m] = setTimeout(function () { k.classList.remove('lit'); delete self.timers[m]; }, Math.max(60, ms || 200));
  };
  Keyboard.prototype.setLit = function (m, on) { var k = this.keys[m]; if (k) k.classList.toggle('lit', !!on); };
  Keyboard.prototype.glow = function (m, v) {
    var k = this.keys[m]; if (!k) return;
    if (v > 0.02) { k.style.setProperty('--g', v.toFixed(2)); k.classList.add('glow'); }
    else if (k.classList.contains('glow')) k.classList.remove('glow');
  };
  Keyboard.prototype.clearGlow = function () { for (var m in this.keys) this.keys[m].classList.remove('glow'); };

  Keyboard.prototype.hint = function (list, nudge) {
    var want = {}, i;
    for (i = 0; i < (list || []).length; i++) want[list[i]] = 1;
    for (var m in this.keys) {
      var k = this.keys[m];
      k.classList.toggle('hint', !!want[m]);
      k.classList.toggle('nudge', !!want[m] && !!nudge);
    }
  };
  Keyboard.prototype.wobble = function (m) {
    var k = this.keys[m]; if (!k) return;
    k.classList.remove('wob'); void k.offsetWidth; k.classList.add('wob');
  };
  Keyboard.prototype.clearMarks = function () {
    for (var m in this.keys) this.keys[m].classList.remove('hint', 'nudge', 'lit', 'glow', 'wob');
  };

  KK.Keyboard = Keyboard;
})(typeof window !== 'undefined' ? window : globalThis);
