/* קלידי קסם – YouTube mode: official embedded player + live listening + falling chord blocks */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music, D = KK.DSP, A = KK.Audio;
  var BASE_LAG = 0.35;          // delay of the chord analysis, measured in the unit tests (seconds)
  var MEL_LAG = 0.22;           // the melody uses a shorter window, so it lags less
  var RATES = [0.5, 0.75, 1, 1.5, 2];
  var HEARD = 0.005;            // microphone level (rms) below which nothing counts as "heard"
  var MIN_CONF = 0.64;          // chord match quality below which a frame is not stored
  var apiP = null;
  KK.ytLastError = '';

  function loadApi() {
    if (root.YT && root.YT.Player) return Promise.resolve();
    if (apiP) return apiP;
    apiP = new Promise(function (res, rej) {
      var done = false;
      var to = setTimeout(function () { if (!done) { done = true; apiP = null; rej(new Error('timeout')); } }, 12000);
      var prev = root.onYouTubeIframeAPIReady;
      root.onYouTubeIframeAPIReady = function () {
        if (typeof prev === 'function') { try { prev(); } catch (e) { /* ignore */ } }
        if (!done) { done = true; clearTimeout(to); res(); }
      };
      var s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api'; s.async = true;
      s.onerror = function () { if (!done) { done = true; clearTimeout(to); apiP = null; rej(new Error('net')); } };
      document.head.appendChild(s);
    });
    return apiP;
  }

  var ERR = {
    net: 'אין חיבור ליוטיוב. בדקו את האינטרנט ונסו שוב.',
    2: 'הקישור לא תקין. נסו להעתיק אותו שוב מיוטיוב.',
    5: 'הסרטון לא מתנגן כאן. נסו סרטון אחר.',
    100: 'הסרטון לא נמצא. אולי הוא פרטי או נמחק.',
    101: 'אי אפשר לנגן את הסרטון הזה מחוץ ליוטיוב. נסו גרסה אחרת של השיר.',
    150: 'אי אפשר לנגן את הסרטון הזה מחוץ ליוטיוב. נסו גרסה אחרת של השיר.',
    153: 'יוטיוב לא זיהה את האפליקציה (שגיאה 153). עדכנו את Android System WebView ונסו שוב.'
  };

  function YTCtl(env, id, title) {
    this.env = env; this.id = id; this.title = title || '';
    this.player = null; this.ready = false; this.dur = 0; this.idOk = true;
    this.tl = null; this.mode = 'idle';
    this.level = env.settings.ytLevel || 'easy';
    this.clock = { base: 0, stamp: 0, rate: 1, playing: false, lastT: -1, changed: 0 };
    this.pollAcc = 0; this.saveAcc = 0; this.covAcc = 9;
    this.hist = []; this.histM = []; this.lastWM = null; this.melNow = -1; this.keysS = new Float32Array(128); this.pulse = 0; this.micLv = 0;
    this.cur = { idx: -1, ext: 0 }; this.lastW = null;
    this.segs = []; this.segRev = -1; this.segAt0 = 0; this.evs = []; this.evKey = '';
    this.quiet = 0; this.bpms = []; this.bpm = 0; this.shown = ''; this.hintKey = ''; this.noDataT = 0;
    this.dead = false; this.starting = false; this.readyT = 0; this.rangeAcc = 0;
    this.demo = !!(KK.Demo && KK.Demo.active); this.score = 0;
  }

  YTCtl.prototype.enter = function () {
    var env = this.env, self = this;
    env.showSide(true);
    this.setTitle();
    var lv = [['mel', 'מנגינה'], ['easy', 'קל'], ['mid', 'אקורד'], ['pro', 'מתקדם']];
    env.setControls('<div class="seg" id="yt-level">' + lv.map(function (x) {
      return '<button data-act="ytlevel" data-v="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div><button class="ibtn" data-act="metro" id="yt-metro" aria-label="מטרונום" aria-pressed="false">' + KK.ICON_METRO + '</button><button class="chip" data-act="ytrate" id="yt-rate" aria-label="מהירות"><bdi dir="ltr">×1</bdi></button>');
    this.applyLevel();
    var saved = KK.Store.loadVideo(this.id);
    if (saved && saved.tl) {
      this.tl = D.Timeline.parse(saved.tl, saved.dur, saved.mel); this.dur = saved.dur || 0;
      if (saved.title && !this.title) { this.title = saved.title; this.setTitle(); }
      this.bpm = saved.bpm || 0;
    }
    if (!this.demo) env.$('rollwrap').style.backgroundImage = 'linear-gradient(rgba(13,9,43,.74),rgba(13,9,43,.9)),url(https://i.ytimg.com/vi/' + encodeURIComponent(this.id) + '/hqdefault.jpg)';
    this.setMode('idle');
    this.showChord(-1, 0); env.$('yt-next').textContent = '–'; env.$('yt-bpm').textContent = this.bpm ? Math.round(this.bpm) : '–';
    env.$('yt-msg').hidden = true; env.$('yt-holder').hidden = false;
    this.status('טוען את הסרטון…');
    env.score(0, 0, false);
    if (this.demo) { setTimeout(function () { if (!self.dead) self.create(); }, 0); return; }
    loadApi().then(function () { if (!self.dead) self.create(); }, function () { if (!self.dead) self.fail('net'); });
  };

  YTCtl.prototype.setTitle = function () {
    this.env.setTitle('<span class="em">🎬</span><span class="tt">' + KK.esc(this.title || 'שיר מיוטיוב') + '</span>');
  };
  YTCtl.prototype.status = function (t) { var el = this.env.$('yt-status'); if (el.textContent !== t) el.textContent = t; };

  YTCtl.prototype.create = function () {
    var self = this, holder = this.env.$('yt-holder'), origin = '';
    try { if (/^https?:/.test(location.protocol)) origin = location.origin; } catch (e) { /* ignore */ }
    holder.innerHTML = '';
    var events = {
      onReady: function () { if (!self.dead) self.onReady(); },
      onStateChange: function (e) { if (!self.dead) self.onState(e && e.data); },
      onError: function (e) { if (!self.dead) self.fail(e && e.data); },
      onPlaybackRateChange: function () { if (!self.dead) self.poll(true); }
    };
    if (this.demo) { this.player = new KK.Demo.Player(holder, { events: events }); return; }
    var fr = document.createElement('iframe');
    fr.id = 'yt-frame';
    fr.setAttribute('frameborder', '0');
    fr.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
    fr.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    fr.setAttribute('title', 'נגן יוטיוב');
    fr.src = 'https://www.youtube.com/embed/' + encodeURIComponent(this.id) + '?enablejsapi=1&playsinline=1&rel=0&fs=0&hl=he' +
      (origin ? '&origin=' + encodeURIComponent(origin) + '&widget_referrer=' + encodeURIComponent(origin) : '');
    holder.appendChild(fr);
    try {
      this.player = new root.YT.Player(fr, { events: {
        onReady: function () { if (!self.dead) self.onReady(); },
        onStateChange: function (e) { if (!self.dead) self.onState(e && e.data); },
        onError: function (e) { if (!self.dead) self.fail(e && e.data); },
        onPlaybackRateChange: function () { if (!self.dead) self.poll(true); }
      } });
    } catch (e) { this.fail('net'); return; }
    clearTimeout(this.readyT);
    this.readyT = setTimeout(function () { if (!self.dead && !self.ready) self.fail('net'); }, 15000);
  };

  YTCtl.prototype.onReady = function () {
    this.ready = true;
    clearTimeout(this.readyT);
    this.poll(true);
    this.grabTitle();
    var cov = this.tl ? this.tl.coverage() : 0;
    if (cov > 0.08) { this.setMode('play'); this.status('הקוביות מוכנות. לחצו ▶ בסרטון ונגנו יחד.'); }
    else { this.status('לחצו "להקשיב לשיר" כדי שאזהה את האקורדים.'); this.env.$('yt-mode').classList.add('ask');
      if (this.demo) { var me = this; setTimeout(function () { if (!me.dead && me.mode !== 'live' && !me.starting) me.startLive(); }, 700); }   // the simulator shows the whole flow by itself
    }
    this.updateRate();
  };

  YTCtl.prototype.grabTitle = function () {
    try {
      var vd = this.player.getVideoData && this.player.getVideoData();
      if (vd) {
        if (vd.video_id) this.idOk = vd.video_id === this.id;
        if (vd.title && vd.title !== this.title) { this.title = vd.title; this.setTitle(); this.save(true); }
      }
    } catch (e) { /* ignore */ }
  };

  YTCtl.prototype.onState = function (st) {
    this.poll(true);
    if (st === 1) this.grabTitle();
    if (st === 0 && this.mode === 'live') this.finishLive();
  };

  YTCtl.prototype.fail = function (code) {
    KK.ytLastError = String(code);
    var env = this.env, box = env.$('yt-msg'), txt = ERR[code] || ('הסרטון לא נטען (שגיאה ' + code + ').');
    var html = '<p>' + KK.esc(txt) + '</p><div class="rbtns">';
    if (code === 'net') html += '<button class="kbtn" data-act="ytretry">נסו שוב</button>';
    else html += '<button class="kbtn ghost" data-act="ytopen">פתיחה ביוטיוב</button>';
    html += '<button class="kbtn ghost" data-act="ytother">סרטון אחר</button></div>';
    box.innerHTML = html; box.hidden = false;
    clearTimeout(this.readyT);
    env.$('yt-holder').hidden = true;
    this.status('');
    if (this.mode === 'live') { KK.Listener.stop(); this.setMode('idle'); }
  };

  /* ---- the video clock: the API reports time in steps, so interpolate between reports ---- */
  YTCtl.prototype.now = function () {
    var c = this.clock;
    if (!c.playing) return c.base;
    var perf = performance.now();
    if (perf - c.changed > 1500) return c.base + (c.changed - c.stamp) / 1000 * c.rate;   // stalled: ad / buffering
    var t = c.base + (perf - c.stamp) / 1000 * c.rate;
    return this.dur > 0 && t > this.dur ? this.dur : t;
  };
  YTCtl.prototype.stalled = function () { var c = this.clock; return c.playing && performance.now() - c.changed > 1500; };

  YTCtl.prototype.poll = function (force) {
    var p = this.player, c = this.clock, t, st, r;
    if (!p || !this.ready) return;
    try { t = p.getCurrentTime(); st = p.getPlayerState(); r = (p.getPlaybackRate && p.getPlaybackRate()) || 1; } catch (e) { return; }
    if (typeof t !== 'number' || isNaN(t)) return;
    if (!(this.dur > 0)) {
      var d = 0; try { d = p.getDuration(); } catch (e) { /* ignore */ }
      if (d > 0) { this.dur = d; if (this.tl) this.tl.resize(d); else this.tl = new D.Timeline(d); this.covAcc = 9; }
    }
    var playing = st === 1, perf = performance.now(), est = this.now();
    if (playing !== c.playing || r !== c.rate || force) {
      c.base = t; c.stamp = perf; c.changed = perf; c.lastT = t;
      if (playing !== c.playing) { this.lastW = null; this.lastWM = null; }
      var rateChanged = r !== c.rate;
      c.playing = playing; c.rate = r;
      if (force || rateChanged) this.updateRate();
      return;
    }
    if (t !== c.lastT) {                       // a fresh report from the player
      c.lastT = t; c.changed = perf;
      if (Math.abs(t - est) > 0.4) { c.base = t; c.stamp = perf; this.lastW = null; this.lastWM = null; }   // seek
      else { c.base = est + (t - est) * 0.3; c.stamp = perf; }                           // gentle correction
    }
  };

  /* ---- modes ---- */
  YTCtl.prototype.setMode = function (mode) {
    var env = this.env, was = this.mode;
    this.mode = mode;
    var btns = env.$('yt-mode').querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-v') === mode);
    env.$('yt-mode').classList.remove('ask');
    A.setMuted(mode === 'live');
    env.$('yt-micbox').hidden = mode !== 'live';
    env.$('yt-next-l').parentNode.style.visibility = mode === 'play' ? 'visible' : 'hidden';
    env.kb.clearMarks(); this.hintKey = '';
    if (mode === 'live') { this.hist = []; this.histM = []; this.lastW = null; this.lastWM = null; this.melNow = -1; this.quiet = 0; this.keysS.fill(0); }
    if (was === 'live' && mode !== 'live') { this.segRev = -1; this.save(); }
    env.kb.el.classList.toggle('listening', mode === 'live');
    env.score(this.score, 0, mode === 'play');
    this.syncMetro();
  };

  YTCtl.prototype.startLive = function () {
    var self = this, env = this.env;
    if (!this.ready) { env.msg('רגע, הסרטון עוד נטען'); return; }
    if (this.starting) return;
    this.starting = true;
    function go() {
      KK.Listener.start(function (f) { self.onFrame(f); }, self.demo ? self.player.outNode : null).then(function () {
        self.starting = false;
        if (self.dead) { KK.Listener.stop(); return; }
        KK.Listener.onLost = function () { if (!self.dead && self.mode === 'live') { self.setMode('play'); self.status('המיקרופון נסגר. אפשר להמשיך לנגן או להקשיב שוב.'); } };
        self.setMode('live');
        self.status(self.demo ? 'הדגמה: מנתחים את השיר לדוגמה ישירות, בלי מיקרופון.' : 'מקשיבים… האקורדים מופיעים תוך כדי השיר.');
        try { self.player.playVideo(); } catch (e) { /* ignore */ }
      }, function (err) {
        self.starting = false;
        if (self.dead || (err && err.message === 'cancelled')) return;
        var n = (err && err.name) || (err && err.message) || '';
        var t = 'לא הצלחתי לפתוח את המיקרופון.';
        if (/NotAllowed|Permission|Security/i.test(n)) t = 'אין הרשאה למיקרופון. אפשר לאשר אותה בהגדרות האפליקציה.';
        else if (/NotFound|Devices/i.test(n)) t = 'לא נמצא מיקרופון במכשיר.';
        else if (/unsupported/i.test(n)) t = 'המכשיר לא תומך בהאזנה דרך המיקרופון.';
        self.status(t); env.msg(t, 5000);
      });
    }
    if (this.demo) go();
    else if (!env.settings.micOk) {
      env.askMic().then(function (yes) { if (yes && !self.dead) { env.settings.micOk = true; env.saveSettings(); go(); } else self.starting = false; });
    } else go();
  };

  YTCtl.prototype.finishLive = function () {
    KK.Listener.stop();
    this.setMode('play');
    if (!this.tl || this.tl.coverage() < 0.3) {          // the microphone did not really hear the song
      var t = 'לא הצלחתי לשמוע את השיר. נתקו אוזניות, הגבירו את הווליום ונסו שוב.';
      this.status(t); this.env.msg(t, 6000);
      return;
    }
    this.status('השיר נלמד! לחצו ▶ בסרטון ונגנו יחד עם הקוביות.');
    this.env.msg('השיר נלמד! עכשיו מנגנים יחד 🎉', 4500);
    A.fanfare(3);
  };

  YTCtl.prototype.act = function (name, v) {
    var env = this.env;
    if (name === 'ytmode') {
      if (v === 'live') { if (this.mode === 'live') { KK.Listener.stop(); this.setMode('play'); this.status('עצרתי להקשיב. אפשר לנגן עם מה שנלמד עד עכשיו.'); } else this.startLive(); }
      else {
        if (this.mode === 'live') KK.Listener.stop();
        this.setMode('play');
        var cov = this.tl ? this.tl.coverage() : 0;
        this.status(cov < 0.03 ? 'עוד לא הקשבתי לשיר הזה. לחצו "להקשיב לשיר" קודם.' : 'לחצו ▶ בסרטון ונגנו יחד עם הקוביות.');
      }
    } else if (name === 'ytlevel') {
      this.level = v; env.settings.ytLevel = v; env.saveSettings(); this.applyLevel();
    } else if (name === 'ytrate') {
      if (!this.ready) return;
      var avail = null; try { avail = this.player.getAvailablePlaybackRates(); } catch (e) { /* ignore */ }
      var opts = RATES.filter(function (r) { return !avail || !avail.length || avail.indexOf(r) >= 0; });
      if (!opts.length) opts = [1];
      var cur = opts.indexOf(this.clock.rate), nx = opts[(cur + 1) % opts.length];
      try { this.player.setPlaybackRate(nx); } catch (e) { /* ignore */ }      // the chip follows the rate the player reports back
    } else if (name === 'metro') {
      env.settings.metro = !env.settings.metro; env.saveSettings(); this.syncMetro();
    } else if (name === 'ytchords') {
      this.showChords();
    } else if (name === 'ytretry') {
      env.$('yt-msg').hidden = true; env.$('yt-holder').hidden = false; this.status('טוען את הסרטון…');
      var self = this;
      loadApi().then(function () { if (!self.dead) self.create(); }, function () { if (!self.dead) self.fail('net'); });
    } else if (name === 'ytopen') {
      KK.Native.openExternal('https://www.youtube.com/watch?v=' + this.id);
    } else if (name === 'ytother') {
      env.leave();
    }
  };

  /* the song's chord sheet: every chord that was heard, with the keys to press; tap a card to hear it */
  function miniKeys(pcs, root) {
    var W = [0, 2, 4, 5, 7, 9, 11], B = [[1, 0.7], [3, 1.7], [6, 3.7], [8, 4.7], [10, 5.7]], h = '<svg viewBox="0 0 70 40" aria-hidden="true">';
    W.forEach(function (pc, i) { var on = pcs.indexOf(pc) >= 0; h += '<rect x="' + (i * 10 + 0.5) + '" y="0.5" width="9" height="39" rx="1.5" fill="' + (on ? (pc === root ? '#b56bff' : '#d7b5ff') : '#fff8e8') + '" stroke="#8b85a8" stroke-width="0.6"/>'; });
    B.forEach(function (b) { var on = pcs.indexOf(b[0]) >= 0; h += '<rect x="' + (b[1] * 10) + '" y="0.5" width="6" height="24" rx="1" fill="' + (on ? (b[0] === root ? '#b56bff' : '#9a5ce6') : '#1c1740') + '"/>'; });
    return h + '</svg>';
  }
  YTCtl.prototype.showChords = function () {
    var env = this.env, segs = this.tl ? this.tl.segments(0.45) : [], pro = this.level === 'pro', map = {}, list = [], order = [];
    segs.forEach(function (sg) {
      var ext = pro ? sg.ext : 0, k = sg.idx + ':' + ext;
      if (!map[k]) { map[k] = { idx: sg.idx, ext: ext, dur: 0 }; list.push(map[k]); }
      map[k].dur += sg.t1 - sg.t0;
      var sym = M.detSymbol(sg.idx, ext); if (order[order.length - 1] !== sym) order.push(sym);
    });
    var html = '';
    list.forEach(function (c) {
      var pcs = M.detPcs(c.idx, c.ext);
      html += '<button class="ccard" data-idx="' + c.idx + '" data-ext="' + c.ext + '"><b dir="ltr">' + KK.esc(M.detSymbol(c.idx, c.ext)) + '</b><small>' + KK.esc(M.detNameHe(c.idx, c.ext)) + '</small>' +
        miniKeys(pcs, c.idx % 12) + '<i>' + pcs.map(function (p) { return M.HE[p]; }).join(' · ') + '</i></button>';
    });
    env.$('chords-grid').innerHTML = html;
    env.$('chords-sub').textContent = list.length ? 'בשיר הזה ' + list.length + ' אקורדים. לחצו על אקורד כדי לשמוע אותו ולראות אילו קלידים ללחוץ. הקליד הכהה הוא תו הבסיס.' : 'עוד לא הקשבתי לשיר הזה. לחצו "להקשיב לשיר", ובסוף יופיעו כאן כל האקורדים שלו.';
    env.$('chords-order').textContent = order.length ? order.slice(0, 48).join('  →  ') + (order.length > 48 ? ' …' : '') : '';
    env.$('p-chords').hidden = false;
    if (this.mode !== 'live') { try { if (this.player && this.ready) this.player.pauseVideo(); } catch (e) { /* ignore */ } }
  };
  YTCtl.prototype.playChord = function (idx, ext) {
    if (this.mode === 'live') return;
    var r = idx % 12, pcs = M.detPcs(idx, ext), kb = this.env.kb;
    A.play(48 + r, 1.3, 0.6);
    pcs.forEach(function (p, i) { var m = 60 + r + ((p - r + 12) % 12); A.play(m, 1.3, 0.7, i * 0.05); if (kb.keys[60 + p]) kb.flash(60 + p, 1100); });
  };
  YTCtl.prototype.back = function () { var el = this.env.$('p-chords'); if (!el.hidden) { el.hidden = true; return true; } return false; };

  /* free-running metronome at the detected tempo (silent while listening, so it cannot confuse the analysis) */
  YTCtl.prototype.syncMetro = function () {
    var st = this.env.settings, on = !!st.metro, b = this.env.$('yt-metro');
    if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    A.metroStop();
    if (on && this.mode !== 'live' && !this.dead) A.metroStart((this.bpm > 40 ? this.bpm : 90) * (this.clock.rate || 1), 4, function () { return st.metroVol; });
  };
  YTCtl.prototype.updateRate = function () {
    var el = this.env.$('yt-rate'); if (!el) return;
    el.innerHTML = '<bdi dir="ltr">×' + (this.clock.rate || 1) + '</bdi>';
    el.classList.toggle('on', (this.clock.rate || 1) !== 1);
  };

  YTCtl.prototype.applyLevel = function () {
    var env = this.env, r = this.level === 'mel' ? this.melRange() : M.rangeForLevel(this.level);
    var btns = env.$('p-ctl').querySelectorAll('[data-act="ytlevel"]');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-v') === this.level);
    env.setRange(r[0], r[1]);
    this.evKey = ''; this.hintKey = '';
  };

  /* the melody keyboard grows to fit the notes that were heard */
  YTCtl.prototype.melRange = function () {
    var w = [], n = this.tl ? this.tl.notes(0.2) : [], i, k;
    for (i = 0; i < n.length; i++) for (k = Math.round((n[i].t1 - n[i].t0) * 10); k > 0; k--) w.push(n[i].midi);
    for (i = 0; i < this.histM.length; i++) { var h = this.histM[i], d = (h.t1 == null ? performance.now() / 1000 : h.t1) - h.t0; if (d >= 0.3) for (k = Math.round(d * 10); k > 0; k--) w.push(h.midi); }
    if (!w.length) return [60, 72];
    w.sort(function (a, b) { return a - b; });
    var lo = w[Math.floor(w.length * 0.04)], hi = w[Math.min(w.length - 1, Math.ceil(w.length * 0.96))];   // drop stray detections
    return M.fitRange(Math.max(48, lo), Math.min(96, hi), 8);
  };

  /* ---- live analysis frames (about 13 per second) ---- */
  YTCtl.prototype.onFrame = function (f) {
    if (this.mode !== 'live') return;
    if (f.beat) this.pulse = 1;
    if (!f.keys) return;
    var ks = this.keysS, m, c = this.clock;
    for (m = 36; m < 97; m++) if (f.keys[m] > ks[m]) ks[m] = f.keys[m];
    this.micLv = Math.max(this.micLv * 0.7, Math.min(1, f.energy * 14));
    this.cur = { idx: f.idx, ext: f.ext };
    var h = this.hist[this.hist.length - 1];
    if (h && h.t1 == null) { if (h.idx === f.idx) h.ext = f.ext; else h.t1 = f.t; }
    if (f.idx >= 0 && (!h || h.t1 != null)) this.hist.push({ idx: f.idx, ext: f.ext, t0: f.t, t1: null });
    if (this.hist.length > 28) this.hist.shift();
    var mel = f.mel == null ? -1 : f.mel, hm = this.histM[this.histM.length - 1];
    this.melNow = mel;
    if (hm && hm.t1 == null && hm.midi !== mel) hm.t1 = f.t;
    if (mel >= 0 && (!hm || hm.t1 != null)) {
      this.histM.push({ midi: mel, t0: f.t, t1: null });
    }
    if (this.histM.length > 60) this.histM.shift();

    // remember what was heard, keyed to the video's own clock
    if (this.tl && c.playing && !this.stalled() && this.idOk) {
      var heard = f.energy >= HEARD;
      var tv = this.now() - BASE_LAG * c.rate, code = heard && f.idx >= 0 && f.conf >= MIN_CONF ? D.code(f.idx, f.ext) : 1;
      if (this.lastW != null && tv > this.lastW && tv - this.lastW < 0.7 * Math.max(1, c.rate)) this.tl.writeRange(this.lastW, tv, code);
      else this.tl.write(tv, code);
      this.lastW = tv;
      var tm = this.now() - MEL_LAG * c.rate, mc = heard ? D.melCode(mel) : 1;
      if (this.lastWM != null && tm > this.lastWM && tm - this.lastWM < 0.7 * Math.max(1, c.rate)) this.tl.writeMelRange(this.lastWM, tm, mc);
      else this.tl.writeMelRange(tm, tm, mc);
      this.lastWM = tm;
      if (!heard) this.quiet += 0.075; else this.quiet = 0;
      if (this.quiet > 3.5) this.status('לא שומעים את השיר. נתקו אוזניות והגבירו ווליום.');
      else if (this.quiet === 0 && !this.demo) this.status('מקשיבים… האקורדים מופיעים תוך כדי השיר.');
    } else { this.lastW = null; this.lastWM = null; this.quiet = 0; }

    if (f.bpm > 0 && f.bpmConf > 0.2) {
      this.bpms.push(f.bpm / (c.rate || 1)); if (this.bpms.length > 40) this.bpms.shift();
      var s = this.bpms.slice().sort(function (a, b) { return a - b; });
      this.bpm = s[s.length >> 1];
      this.env.$('yt-bpm').textContent = Math.round(this.bpm);
    }
  };

  YTCtl.prototype.showChord = function (idx, ext) {
    var key = idx + ':' + ext;
    if (key === this.shown) return;
    this.shown = key;
    var env = this.env, pro = this.level === 'pro';
    env.$('yt-chord').textContent = idx < 0 ? '–' : M.detSymbol(idx, pro ? ext : 0);
    env.$('yt-chord-he').textContent = idx < 0 ? (this.mode === 'live' ? 'מקשיבים…' : 'עוד אין אקורד') : M.detNameHe(idx, pro ? ext : 0);
    env.$('yt-chord').parentNode.style.setProperty('--c', idx < 0 ? '#6b63b5' : M.color(60 + idx % 12));
  };

  YTCtl.prototype.refreshSegs = function () {
    var tl = this.tl, now = performance.now();
    if (!tl) { this.segs = []; this.evs = []; return; }
    if (tl.rev !== this.segRev && now - this.segAt0 > 900) { this.segs = tl.segments(0.45); this.segRev = tl.rev; this.segAt0 = now; this.evKey = ''; }
    var key = this.segRev + this.level + Math.round(this.bpm);
    if (key === this.evKey) return;
    this.evKey = key;
    var evs = [], lvl = this.level, bar = this.bpm > 40 ? 240 / this.bpm : 0;
    if (lvl === 'mel') {
      this.melNotes = tl.notes(0.15);
      this.melNotes.forEach(function (n) { evs.push({ midi: n.midi, t: n.t0, d: n.t1 - n.t0, hand: 'R', state: 0 }); });
      this.evs = evs;
      var r = this.melRange();
      if (r[0] !== this.env.kb.lo || r[1] !== this.env.kb.hi) { this.env.setRange(r[0], r[1]); this.hintKey = ''; }
      return;
    }
    this.segs.forEach(function (s) {
      var ext = lvl === 'pro' ? s.ext : 0, v = M.voiceDetected(s.idx, ext, lvl), sym = M.detSymbol(s.idx, ext);
      var dur = s.t1 - s.t0, n = bar && dur >= bar * 1.75 ? Math.min(16, Math.round(dur / bar)) : 1;   // re-strike long chords every bar
      for (var k = 0; k < n; k++) {
        var t0 = s.t0 + dur * k / n;
        for (var i = 0; i < v.length; i++) evs.push({ midi: v[i].midi, t: t0, d: dur / n, hand: v[i].hand, label: v[i].root && lvl !== 'easy' ? sym : undefined, state: 0 });
      }
    });
    this.evs = evs;
  };
  YTCtl.prototype.segAt = function (t) {
    var s = this.segs, lo = 0, hi = s.length - 1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (t < s[mid].t0) hi = mid - 1; else if (t >= s[mid].t1) lo = mid + 1; else return mid; }
    return -(lo + 1);
  };

  YTCtl.prototype.noteAt = function (t) {
    var n = this.melNotes || [], lo = 0, hi = n.length - 1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (t < n[mid].t0) hi = mid - 1; else if (t >= n[mid].t1) lo = mid + 1; else return n[mid]; }
    return null;
  };

  YTCtl.prototype.frame = function (dt) {
    var env = this.env, kb = env.kb, m, i;
    this.pollAcc += dt;
    if (this.pollAcc >= 0.15) { this.pollAcc = 0; this.poll(false); }
    this.pulse = Math.max(0, this.pulse - dt * 3.5);
    var lvl = this.level;

    if (this.mode === 'live') {
      if (lvl === 'mel' && (this.rangeAcc += dt) > 1) { this.rangeAcc = 0; var mr = this.melRange(); if (mr[0] !== kb.lo || mr[1] !== kb.hi) env.setRange(mr[0], mr[1]); }
      var tn = performance.now() / 1000, evs = [], ks = this.keysS, dec = Math.exp(-dt * 4);
      if (lvl === 'mel') {
        for (i = 0; i < this.histM.length; i++) {
          var hm = this.histM[i], tm1 = hm.t1 == null ? tn : hm.t1;
          if (tn - tm1 <= 6) evs.push({ midi: hm.midi, t: hm.t0, d: Math.max(0.05, tm1 - hm.t0), hand: 'R' });
        }
      }
      for (i = 0; lvl !== 'mel' && i < this.hist.length; i++) {
        var h = this.hist[i], t1 = h.t1 == null ? tn : h.t1;
        if (tn - t1 > 6) continue;
        var ext = lvl === 'pro' ? h.ext : 0, v = M.voiceDetected(h.idx, ext, lvl);
        for (var j = 0; j < v.length; j++) evs.push({ midi: v[j].midi, t: h.t0, d: t1 - h.t0, hand: v[j].hand, label: v[j].root && lvl !== 'easy' ? M.detSymbol(h.idx, ext) : undefined });
      }
      for (m = 36; m < 97; m++) ks[m] *= dec;
      for (m = kb.lo; m <= kb.hi; m++) kb.glow(m, ks[m]);
      env.roll.draw({ geom: kb.geom, lo: kb.lo, hi: kb.hi, events: evs, now: tn, span: 5, dir: 'rise', glow: ks, pulse: this.pulse, dt: dt, labelMode: env.settings.labels });
      this.showChord(this.cur.idx, this.cur.ext);
      this.micLv *= Math.exp(-dt * 2);
      env.$('yt-mic').style.transform = 'scaleX(' + Math.max(0.03, this.micLv).toFixed(2) + ')';
    } else {
      var tv = this.now() - (env.settings.sync || 0);
      this.refreshSegs();
      env.roll.draw({ geom: kb.geom, lo: kb.lo, hi: kb.hi, events: this.evs, now: tv, span: 4, dir: 'fall', pulse: this.pulse, dt: dt, labelMode: env.settings.labels });
      var si = this.segAt(tv), seg = si >= 0 ? this.segs[si] : null, nxt = this.segs[si >= 0 ? si + 1 : -si - 1];
      this.showChord(seg ? seg.idx : -1, seg ? seg.ext : 0);
      var nt = nxt ? M.detSymbol(nxt.idx, lvl === 'pro' ? nxt.ext : 0) : '–', ne = env.$('yt-next');
      if (ne.textContent !== nt) ne.textContent = nt;
      var mn = lvl === 'mel' ? this.noteAt(tv) : null;
      var hk = lvl === 'mel' ? 'm' + (mn ? mn.midi + '@' + mn.t0 : '') : (seg ? seg.idx + ':' + seg.ext + lvl : '');
      if (hk !== this.hintKey) {
        this.hintKey = hk;
        if (lvl === 'mel') kb.hint(mn ? [mn.midi] : [], false);
        else kb.hint(seg ? M.voiceDetected(seg.idx, lvl === 'pro' ? seg.ext : 0, lvl).map(function (x) { return x.midi; }) : [], false);
        if ((seg || mn) && this.clock.playing) this.pulse = 0.8;
      }
      // tell the player when this part of the song has not been listened to yet
      if (this.mode === 'play' && this.clock.playing && this.tl && this.tl.at(tv) === 0) {
        this.noDataT += dt;
        if (this.noDataT > 1.5) { this.noDataT = -8; env.msg('את החלק הזה עוד לא שמעתי. לחצו "להקשיב לשיר".', 3500); }
      } else if (this.noDataT > 0) this.noDataT = 0;
    }

    this.covAcc += dt;
    if (this.covAcc > 1) { this.covAcc = 0; this.drawCoverage(); }
    this.saveAcc += dt;
    if (this.saveAcc > 5) { this.saveAcc = 0; if (this.tl && this.tl.dirty) this.save(); }
  };

  YTCtl.prototype.drawCoverage = function () {
    var cv = this.env.$('yt-cov'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height, tl = this.tl;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(0, 0, W, H);
    var cov = 0;
    if (tl) {
      ctx.fillStyle = '#3ddc84';
      for (var x = 0; x < W; x++) {
        var a = Math.floor(x / W * tl.n), b = Math.max(a + 1, Math.floor((x + 1) / W * tl.n)), known = false;
        for (var k = a; k < b && k < tl.n; k++) if (tl.data[k]) { known = true; break; }
        if (known) ctx.fillRect(x, 0, 1, H);
      }
      cov = tl.coverage();
      if (this.dur > 0) { ctx.fillStyle = '#fff'; ctx.fillRect(Math.min(W - 2, this.now() / this.dur * W), 0, 2, H); }
    }
    this.env.$('yt-covp').textContent = Math.round(cov * 100) + '%';
  };

  YTCtl.prototype.save = function (metaOnly) {
    if (!this.tl && !metaOnly) return;
    KK.Store.saveVideo(this.id, { title: this.title, dur: this.dur, bpm: Math.round(this.bpm * 10) / 10,
      tl: this.tl ? this.tl.serialize() : '', mel: this.tl ? this.tl.serialize('mel') : '', cov: this.tl ? this.tl.coverage() : 0 });
    if (this.tl) this.tl.dirty = false;
  };

  YTCtl.prototype.silent = function () { return this.mode === 'live'; };
  YTCtl.prototype.keyDown = function (m) {
    if (this.mode === 'live') return;
    // 10 points for every block that is played while it is sounding
    var tq = this.now() - (this.env.settings.sync || 0), evs = this.evs, got = false;
    for (var i = 0; i < evs.length; i++) {
      var e = evs[i];
      if (e.t > tq + 0.12) break;
      if (e.midi === m && !e.state && tq >= e.t - 0.2 && tq < e.t + e.d) { e.state = 1; got = true; break; }
    }
    if (got) { this.score += 10; this.env.roll.burst(this.env.kb.geom, m, 10); this.pulse = 1; this.env.score(this.score, 0, true); }
  };
  YTCtl.prototype.onPause = function () {
    if (this.mode === 'live') { KK.Listener.stop(); this.setMode('play'); this.status('עצרתי להקשיב. אפשר להמשיך כשחוזרים.'); }
    try { if (this.player && this.ready) this.player.pauseVideo(); } catch (e) { /* ignore */ }
    A.metroStop();
    this.save();
  };
  YTCtl.prototype.leave = function () {
    this.dead = true;
    A.metroStop();
    this.env.$('p-chords').hidden = true;
    clearTimeout(this.readyT);
    KK.Listener.stop(); KK.Listener.onLost = null;
    A.setMuted(false);
    this.save();
    try { if (this.player && this.player.destroy) this.player.destroy(); } catch (e) { /* ignore */ }
    this.player = null;
    var env = this.env;
    env.$('yt-holder').innerHTML = ''; env.$('yt-msg').hidden = true; env.$('rollwrap').style.backgroundImage = '';
    env.kb.el.classList.remove('listening');
    env.showSide(false);
  };

  KK.YTCtl = YTCtl;
  KK.loadYouTubeApi = loadApi;
})(typeof window !== 'undefined' ? window : globalThis);
