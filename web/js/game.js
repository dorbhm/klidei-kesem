/* קלידי קסם – the song game: watch / learn (waits for you) / play (in tempo, with stars) */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music, A = KK.Audio;

  /* o: {song, hand:'melody'|'chords'|'both', practice:'watch'|'learn'|'play', speed, keyboard, roll,
        labelMode, onEnd(result), onCount(n)} */
  function SongGame(o) {
    this.o = o; this.song = o.song; this.c = M.compileSong(o.song);
    this.hand = o.hand || 'melody'; this.practice = o.practice || 'learn'; this.speed = o.speed || 1;
    this.kb = o.keyboard; this.roll = o.roll;
    this.build();
    this.reset();
  }

  SongGame.prototype.build = function () {
    var c = this.c, song = this.song, hand = this.hand, vis = [], auto = [];
    var simple = song.level <= 2;                       // small hands: one finger of the left hand
    var playMel = hand !== 'chords', playLeft = hand !== 'melody';
    c.mel.forEach(function (n) {
      (playMel ? vis : auto).push({ midi: n.midi, t: n.t, d: n.d, hand: 'R', finger: n.finger, state: 0, vel: playMel ? 0.8 : 0.7 });
    });
    var taken = {};                                       // one key cannot be two blocks at the same moment
    c.mel.forEach(function (n) { if (playMel) taken[n.midi + '@' + n.t.toFixed(4)] = 1; });
    if (hand === 'both' && c.lh) {
      c.lh.forEach(function (n) { if (!taken[n.midi + '@' + n.t.toFixed(4)]) vis.push({ midi: n.midi, t: n.t, d: n.d, hand: 'L', state: 0, vel: 0.7 }); });
    } else {
      c.chords.forEach(function (ch) {
        var tones = simple ? [48 + ch.root] : M.voiceLeft(song.level >= 5 ? ch.pcs : ch.pcs.slice(0, 3));
        tones.forEach(function (m) {
          if (playLeft && taken[m + '@' + ch.t.toFixed(4)]) return;
          var e = { midi: m, t: ch.t, d: ch.d, hand: 'L', state: 0, vel: playLeft ? 0.75 : 0.34 };
          if (!simple && M.pc(m) === ch.root) e.label = ch.sym;
          (playLeft ? vis : auto).push(e);
        });
      });
    }
    function byT(a, b) { return a.t - b.t || a.midi - b.midi; }
    vis.sort(byT); auto.sort(byT);
    var groups = [], g = null, lo = 127, hi = 0;
    vis.forEach(function (e) {
      if (!g || Math.abs(e.t - g.t) > 1e-4) { g = { t: e.t, ev: [] }; groups.push(g); }
      g.ev.push(e);
      if (e.midi < lo) lo = e.midi; if (e.midi > hi) hi = e.midi;
    });
    this.vis = vis; this.auto = auto; this.groups = groups;
    this.range = M.fitRange(lo, hi, 8);
    this.total = vis.length;
    var bpb = song.beatsPerBar;
    this.countBeats = bpb >= 3 ? Math.round(bpb) : (bpb === 2 ? 4 : 3);
    this.span = Math.max(3, Math.min(9, 3.3 * song.bpm / 60));
    var winSec = song.level <= 2 ? 0.34 : song.level === 3 ? 0.26 : 0.18;
    this.winSec = winSec;
    this.mStep = bpb % 1 !== 0 ? 0.5 : 1;            // metronome ticks: every beat, or every half beat in 3/8
  };

  SongGame.prototype.reset = function () {
    this.vis.forEach(function (e) { e.state = 0; });
    this.gi = 0; this.ai = 0; this.vi = 0; this.mi = 0;
    this.score = 0; this.lastPts = 0;
    this.hits = 0; this.strays = 0; this.misses = 0; this.correct = 0; this.wrong = 0; this.wrongRun = 0; this.streak = 0; this.best = 0;
    this.waiting = false; this.waitT = 0; this.nudged = false; this.fast = null; this.endT = null;
    this.pulse = 0;
    if (this.practice === 'play') { this.pos = -this.countBeats; this.clickAt = -this.countBeats - 1; this.state = 'count'; }
    else { this.pos = this.practice === 'learn' ? -1.2 : -1.5; this.state = 'run'; }
    this.kb.clearMarks();
    if (this.practice === 'learn') this.showHints();
    if (this.o.onCount) this.o.onCount(0);
  };

  SongGame.prototype.bps = function () { return this.song.bpm / 60 * this.speed; };

  SongGame.prototype.showHints = function () {
    var g = this.groups[this.gi], list = [];
    if (g) g.ev.forEach(function (e) { if (e.state === 0) list.push(e.midi); });
    this.kb.hint(list, this.nudged);
  };

  SongGame.prototype.pause = function () { if (this.state === 'run' || this.state === 'count') { this.prevState = this.state; this.state = 'paused'; A.allOff(); } };
  SongGame.prototype.resume = function () { if (this.state === 'paused') this.state = this.prevState || 'run'; };
  SongGame.prototype.isPaused = function () { return this.state === 'paused'; };

  SongGame.prototype.update = function (dt) {
    this.pulse = Math.max(0, this.pulse - dt * 3);
    if (this.state !== 'run' && this.state !== 'count') return;
    var bps = this.bps(), prev = this.pos, rate = bps, i, e, kb = this.kb, self = this;
    var skipping = this.fast != null && prev < this.fast;
    if (skipping) rate = bps * 9; else this.fast = null;
    var next = prev + dt * rate;
    if (this.fast != null && next >= this.fast) { next = this.fast; }

    if (this.practice === 'learn') {
      var g = this.groups[this.gi];
      if (g && next >= g.t) {
        next = g.t;
        if (!this.waiting) { this.waiting = true; this.waitT = 0; }
      }
      if (this.waiting) {
        this.waitT += dt;
        if (this.waitT > 3 && !this.nudged) { this.nudged = true; this.showHints(); }
      }
      if (this.endT != null) { this.endT -= dt; if (this.endT <= 0) { this.finish(); return; } }
    }

    // count-in clicks
    if (this.state === 'count') {
      var k = Math.floor(next + 1e-9);
      if (k > this.clickAt) {
        this.clickAt = k;
        var cv = this.o.metro ? this.o.metro() : 0;
        if (k < 0) { A.click(k === -this.countBeats, cv > 0 ? cv : 0.5); if (this.o.onCount) this.o.onCount(-k); }
        else { if (this.o.onCount) this.o.onCount(0); this.state = 'run'; }
      }
    }

    // metronome, while the song runs in tempo (wait mode has no steady beat, so it stays quiet there)
    if (this.practice !== 'learn' && this.o.metro && next > prev && next >= 0 && next <= this.c.length + 1e-6) {
      var mv = this.o.metro();
      if (mv > 0) {
        var ms = this.mStep, k1 = Math.floor(next / ms + 1e-9);
        if (k1 > Math.floor(prev / ms + 1e-9)) { var bp = k1 * ms / this.song.beatsPerBar; A.click(Math.abs(bp - Math.round(bp)) < 1e-6, mv); }
      }
    }

    // the part the app plays by itself
    var au = this.auto;
    while (this.ai < au.length && au[this.ai].t <= next + 1e-6) {
      e = au[this.ai++];
      if (!(skipping && e.t < this.fast - 0.02)) A.play(e.midi, Math.max(0.12, e.d / bps * 0.95), e.vel);
    }

    var vis = this.vis;
    if (this.practice === 'watch') {
      while (this.vi < vis.length && vis[this.vi].t <= next + 1e-6) {
        e = vis[this.vi++]; e.state = 1;
        var dur = Math.max(0.12, e.d / bps * 0.95);
        A.play(e.midi, dur, e.vel); kb.flash(e.midi, dur * 900);
        this.roll.burst(kb.geom, e.midi, 3); this.pulse = 0.6;
      }
    } else if (this.practice === 'play' && this.state === 'run') {
      var win = this.winSec * bps, hints = [];
      while (this.mi < vis.length && vis[this.mi].t < next - win) {
        e = vis[this.mi++];
        if (e.state === 0) { e.state = 2; this.misses++; this.streak = 0; }
      }
      for (i = this.mi; i < vis.length; i++) {
        e = vis[i];
        if (e.t > next + 0.12) break;
        if (e.state === 0) hints.push(e.midi);
      }
      kb.hint(hints, false);
    }

    this.pos = next;
    if (this.practice !== 'learn' && next >= this.c.length + 0.6) this.finish();
    void self;
  };

  /* returns true when the press was a correct note */
  SongGame.prototype.keyDown = function (m) {
    // the first note may be played a little early, while the count-in is still ending
    var early = this.state === 'count' && this.practice === 'play' && this.pos > -this.winSec * this.bps();
    if (this.state !== 'run' && !early) return false;
    var i, e, vis = this.vis, kb = this.kb;
    if (this.practice === 'learn') {
      var g = this.groups[this.gi];
      if (!g) return false;
      var hit = null;
      for (i = 0; i < g.ev.length; i++) if (g.ev[i].midi === m && g.ev[i].state === 0) { hit = g.ev[i]; break; }
      if (hit) {
        hit.state = 1; this.correct++; this.pulse = 1;
        this.streak++; if (this.streak > this.best) this.best = this.streak;
        this.lastPts = 10; this.score += 10;
        this.roll.burst(kb.geom, m, 9);
        var done = true;
        for (i = 0; i < g.ev.length; i++) if (g.ev[i].state === 0) done = false;
        if (done) {
          this.gi++; this.waiting = false; this.nudged = false; this.wrongRun = 0;
          if (this.pos < g.t) this.fast = g.t;
          if (this.gi >= this.groups.length) this.endT = 0.9;
        }
        this.showHints();
        return true;
      }
      // a key that belongs to this very chord and is already pressed is not a mistake
      for (i = 0; i < g.ev.length; i++) if (g.ev[i].midi === m) return false;
      this.wrong++; this.wrongRun++; this.streak = 0; kb.wobble(m);
      if (this.wrongRun >= 3) {                           // help: let the child hear the right note
        this.wrongRun = 0; this.nudged = true;
        g.ev.forEach(function (x) { if (x.state === 0) A.play(x.midi, 0.6, 0.5, 0.25, 'bells'); });
        this.showHints();
      }
      return false;
    }
    if (this.practice === 'play') {
      var bps = this.bps(), win = this.winSec * bps, best = null, bd = 1e9;
      for (i = this.mi; i < vis.length; i++) {
        e = vis[i];
        if (e.t > this.pos + win) break;
        if (e.state !== 0 || e.midi !== m) continue;
        var d = Math.abs(e.t - this.pos);
        if (d < bd) { bd = d; best = e; }
      }
      if (best) {
        best.state = 1; this.hits++; this.streak++; if (this.streak > this.best) this.best = this.streak;
        // points: on time 100, close 50, multiplied by the streak (x2 from 5 in a row, x3 from 10, x4 from 20)
        this.lastPts = (bd < win * 0.45 ? 100 : 50) * SongGame.multFor(this.streak); this.score += this.lastPts;
        this.pulse = 1;
        this.roll.burst(kb.geom, m, bd < win * 0.45 ? 12 : 6);
        return true;
      }
      this.streak = 0; this.strays++;
    }
    return false;
  };

  SongGame.prototype.finish = function () {
    if (this.state === 'done') return;
    this.state = 'done';
    this.kb.hint([]);
    var res = { practice: this.practice, stars: 0, ratio: 0, total: this.total, score: this.score, bestStreak: this.best };
    if (this.practice === 'play') {
      // pressing everything at once is not playing: extra presses beyond the song's own notes dilute the score
      res.ratio = this.total ? this.hits / Math.max(this.total, this.hits + this.strays) : 0;
      res.stars = SongGame.starsFor(res.ratio);
      res.hits = this.hits;
    } else if (this.practice === 'learn') {
      var all = this.correct + this.wrong;
      res.ratio = all ? this.correct / all : 1;
      res.stars = res.ratio >= 0.9 ? 3 : res.ratio >= 0.7 ? 2 : 1;      // finishing always earns a star
    }
    if (this.o.onEnd) this.o.onEnd(res);
  };
  SongGame.multFor = function (streak) { return streak >= 20 ? 4 : streak >= 10 ? 3 : streak >= 5 ? 2 : 1; };
  SongGame.starsFor = function (ratio) { return ratio >= 0.92 ? 3 : ratio >= 0.75 ? 2 : ratio >= 0.5 ? 1 : 0; };

  SongGame.prototype.progress = function () { return Math.max(0, Math.min(1, this.pos / this.c.length)); };

  SongGame.prototype.render = function (dt) {
    var kb = this.kb;
    this.roll.draw({
      geom: kb.geom, lo: kb.lo, hi: kb.hi, events: this.vis, now: this.pos, span: this.span, dir: 'fall',
      grid: { bar: this.song.beatsPerBar, offset: 0 }, labelMode: this.o.labelMode || 'he', forceLabels: this.song.level <= 2,
      showFinger: this.song.level === 1 && this.hand !== 'chords', pulse: this.pulse, dt: dt
    });
  };

  KK.SongGame = SongGame;
})(typeof window !== 'undefined' ? window : globalThis);
