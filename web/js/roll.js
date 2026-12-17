/* קלידי קסם – the piano roll: blocks falling towards (or rising from) the keys */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music;

  function Roll(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1; this.parts = [];
  }

  Roll.prototype.resize = function () {
    var cw = this.cv.clientWidth, ch = this.cv.clientHeight;
    // draw at the screen's real resolution (up to 4K); KK.pixelScale is set by the simulator when it zooms the app
    var want = (root.devicePixelRatio || 1) * (KK.pixelScale > 0 ? KK.pixelScale : 1);
    var dpr = Math.max(1, Math.min(this.maxDpr || 4, want));
    if (cw * ch * dpr * dpr > 8294400) dpr = Math.max(1, Math.sqrt(8294400 / Math.max(1, cw * ch)));
    dpr = Math.round(dpr * 100) / 100;
    if (cw === this.w && ch === this.h && dpr === this.dpr) return;
    this.w = cw; this.h = ch; this.dpr = dpr;
    this.cv.width = Math.max(1, Math.round(cw * dpr)); this.cv.height = Math.max(1, Math.round(ch * dpr));
  };

  function rr(ctx, x, y, w, h, r) {
    if (r > w / 2) r = w / 2; if (r > h / 2) r = h / 2; if (r < 0) r = 0;
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
  }

  /* little sparks when a note is played well */
  Roll.prototype.burst = function (geom, midi, n, color) {
    var g = geom[midi]; if (!g) return;
    var x = (g.x + g.w / 2) * this.w, c = color || M.color(midi);
    for (var i = 0; i < (n || 8); i++) {
      var a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6, sp = 90 + Math.random() * 220;
      this.parts.push({ x: x, y: this.h - 4, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.55 + Math.random() * 0.35, age: 0,
                        c: i % 3 === 0 ? '#ffffff' : c, s: 2.5 + Math.random() * 3.5, star: i % 2 === 0 });
    }
    if (this.parts.length > 260) this.parts.splice(0, this.parts.length - 260);
  };

  /* o: {geom, lo, hi, events, now, span, dir:'fall'|'rise', grid:{bar, offset}|null, labelMode,
        glow:Float32Array|null, pulse:0..1, dt, showFinger, dimAuto} */
  Roll.prototype.draw = function (o) {
    // if frames get slow at high resolution, step the resolution down instead of stuttering
    this.fAcc = (this.fAcc || 0) + (o.dt || 0); this.fN = (this.fN || 0) + 1;
    if (this.fN >= 90) { if (this.fAcc / this.fN > 0.03 && this.dpr > 1.5) this.maxDpr = Math.max(1.5, this.dpr - 0.5); this.fAcc = 0; this.fN = 0; }
    this.resize();
    var ctx = this.ctx, W = this.w, H = this.h, dpr = this.dpr, geom = o.geom, m, g, i;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!geom || W < 4 || H < 4) return;
    try { ctx.direction = 'ltr'; } catch (e) { /* old webview */ }

    // lanes
    for (m = o.lo; m <= o.hi; m++) {
      g = geom[m]; if (!g) continue;
      if (g.black) { ctx.fillStyle = 'rgba(8,5,30,0.30)'; ctx.fillRect(g.x * W, 0, g.w * W, H); }
      else if (M.pc(m) === 0 && m !== o.lo) { ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(g.x * W - 0.5, 0, 1, H); }
    }
    var ppu = H / o.span, rise = o.dir === 'rise';

    // beat / bar lines (song mode)
    if (o.grid && !rise) {
      var first = Math.ceil(o.now - 1e-6), bar = o.grid.bar || 4, off = o.grid.offset || 0;
      for (var b = first; b <= o.now + o.span; b++) {
        var y = H - (b - o.now) * ppu, isBar = Math.abs(((b - off) / bar) - Math.round((b - off) / bar)) < 1e-6;
        ctx.fillStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(0, Math.round(y), W, 1);
      }
    }

    // live key glow columns (listening mode)
    if (o.glow) {
      for (m = o.lo; m <= o.hi; m++) {
        var v = o.glow[m]; g = geom[m];
        if (!g || !(v > 0.06)) continue;
        var gh = H * (0.12 + 0.5 * v), grad = ctx.createLinearGradient(0, H - gh, 0, H);
        grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(1, M.color(m));
        ctx.globalAlpha = Math.min(0.75, v * 0.9); ctx.fillStyle = grad;
        ctx.fillRect(g.x * W + 1, H - gh, g.w * W - 2, gh);
      }
      ctx.globalAlpha = 1;
    }

    // blocks
    var ev = o.events || [], fsBase = 0, glowLeft = 26, flares = [];
    for (i = 0; i < ev.length; i++) {
      var e = ev[i]; g = geom[e.midi]; if (!g) continue;
      var y0, y1;
      if (rise) { y0 = H - (o.now - e.t) * ppu; y1 = H - (o.now - (e.t + e.d)) * ppu; if (y1 > H) y1 = H; }
      else { y1 = H - (e.t - o.now) * ppu; y0 = H - (e.t + e.d - o.now) * ppu; }
      if (y1 < -2 || y0 > H + 2) continue;
      var x = g.x * W, w = g.w * W, pad = Math.max(1.5, w * 0.07);
      var bx = x + pad, bw = w - 2 * pad, full = y1 - y0;
      var gap = Math.min(4, full * 0.18);
      var by = y0 + gap, bh = full - gap;
      if (bh < 3) { bh = 3; }
      var col = e.color || M.color(e.midi, e.hand), st = e.state || 0, r = Math.min(bw * 0.38, 12);
      ctx.globalAlpha = st === 2 ? 0.28 : 1;
      // neon tube: coloured glow around a bright body (glow is budgeted, it is the costly part)
      var touching = !rise && st !== 2 && y1 >= H - 1 && y0 < H;
      if (st !== 2 && glowLeft > 0) { glowLeft--; ctx.shadowColor = col; ctx.shadowBlur = touching ? 26 : 15; }
      ctx.fillStyle = st === 2 ? '#8d8aa8' : col;
      rr(ctx, bx, by, bw, bh, r); ctx.fill();
      ctx.shadowBlur = 0;
      if (touching) flares.push(x + w / 2, w, col);
      if (st !== 2) {
        // bright core
        ctx.fillStyle = 'rgba(255,255,255,0.26)';
        rr(ctx, bx + bw * 0.2, by + 4, bw * 0.6, Math.max(0, bh - 8), Math.max(0, r - 3)); ctx.fill();
        if (e.hand === 'L' && M.rainbow) { // rainbow mode: hue is the pitch, so the left hand gets an outline instead
          ctx.strokeStyle = 'rgba(20,14,60,0.75)'; ctx.lineWidth = 2.5;
          rr(ctx, bx + 3, by + 3, bw - 6, bh - 6, Math.max(0, r - 3)); ctx.stroke();
        }
        if (st === 1) { ctx.fillStyle = 'rgba(255,255,255,0.45)'; rr(ctx, bx, by, bw, bh, r); ctx.fill(); }
      }
      // label at the leading edge
      var label = e.label != null ? e.label : M.label(e.midi, o.labelMode === 'none' && o.forceLabels ? 'he' : o.labelMode);
      if (label && bw >= 15) {
        var fs = Math.max(10, Math.min(bw * 0.46, 22));
        var vl = M.visLen(label);
        if (vl > 2) fs = Math.max(9, Math.min(fs, bw / (vl * 0.5)));
        if (bh >= fs * 1.25) {
          if (fs !== fsBase) { ctx.font = '600 ' + fs + 'px Fredoka, "Varela Round", sans-serif'; fsBase = fs; }
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(24,16,64,0.92)';
          var ly = rise ? by + fs * 0.75 : by + bh - fs * 0.72;
          if (!rise && ly > H - fs * 0.6) ly = Math.max(by + fs * 0.7, H - fs * 0.6);
          ctx.fillText(label, bx + bw / 2, ly);
          if (o.showFinger && e.finger && bh >= fs * 2.9) {
            var fy = ly - fs * 1.35, fr = fs * 0.55;
            ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.beginPath(); ctx.arc(bx + bw / 2, fy, fr, 0, 6.2832); ctx.fill();
            ctx.fillStyle = '#1c1740'; ctx.font = '700 ' + (fs * 0.8) + 'px Fredoka, sans-serif'; fsBase = 0;
            ctx.fillText(String(e.finger), bx + bw / 2, fy + 0.5);
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    // hit line
    var pulse = o.pulse || 0, hg = ctx.createLinearGradient(0, H - 24, 0, H);
    hg.addColorStop(0, 'rgba(255,255,255,0)'); hg.addColorStop(1, 'rgba(255,255,255,' + (0.16 + 0.34 * pulse).toFixed(3) + ')');
    ctx.fillStyle = hg; ctx.fillRect(0, H - 24, W, 24);
    // flare where a block is pouring into its key
    for (i = 0; i < flares.length; i += 3) {
      var fx = flares[i], fw = Math.max(26, flares[i + 1] * 1.7), fg = ctx.createRadialGradient(fx, H, 0, fx, H, fw);
      fg.addColorStop(0, 'rgba(255,255,255,0.85)'); fg.addColorStop(0.25, flares[i + 2]); fg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 0.8; ctx.fillStyle = fg; ctx.fillRect(fx - fw, H - fw, fw * 2, fw);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,' + (0.82 + 0.18 * pulse).toFixed(3) + ')'; ctx.fillRect(0, H - 2, W, 2);

    // sparks
    var P = this.parts, dt = Math.min(0.05, o.dt || 0.016);
    for (i = P.length - 1; i >= 0; i--) {
      var p = P[i]; p.age += dt;
      if (p.age >= p.life) { P.splice(i, 1); continue; }
      p.vy += 520 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      var al = 1 - p.age / p.life;
      ctx.globalAlpha = al; ctx.fillStyle = p.c;
      if (p.star) {
        var s = p.s * (0.6 + al);
        ctx.beginPath(); ctx.moveTo(p.x, p.y - s); ctx.lineTo(p.x + s * 0.3, p.y - s * 0.3); ctx.lineTo(p.x + s, p.y);
        ctx.lineTo(p.x + s * 0.3, p.y + s * 0.3); ctx.lineTo(p.x, p.y + s); ctx.lineTo(p.x - s * 0.3, p.y + s * 0.3);
        ctx.lineTo(p.x - s, p.y); ctx.lineTo(p.x - s * 0.3, p.y - s * 0.3); ctx.closePath(); ctx.fill();
      } else { ctx.beginPath(); ctx.arc(p.x, p.y, p.s * al, 0, 6.2832); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  };

  Roll.prototype.clear = function () { this.parts = []; this.resize(); this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.clearRect(0, 0, this.cv.width, this.cv.height); };

  KK.Roll = Roll;
})(typeof window !== 'undefined' ? window : globalThis);
