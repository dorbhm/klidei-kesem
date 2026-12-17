/* קלידי קסם – app shell: storage, navigation, home, song library, play screen, settings */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};
  var M = KK.Music, A = KK.Audio;
  KK.VERSION = '1.2.2';

  function $(id) { return document.getElementById(id); }
  KK.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var esc = KK.esc;
  KK.fmt = function (n) { return String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  var STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.5 2.9 6.2 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6L2.5 9.5l6.6-.8Z"/></svg>';

  /* ------------------------------------------------------------ storage */
  var mem = {};
  function lsGet(k) { try { var v = localStorage.getItem(k); return v == null ? null : v; } catch (e) { return k in mem ? mem[k] : null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { mem[k] = v; return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } delete mem[k]; }
  function jget(k, def) { var s = lsGet(k); if (s == null) return def; try { return JSON.parse(s); } catch (e) { return def; } }

  var Store = KK.Store = {
    settings: { labels: 'he', sound: 'piano', sync: 0, practice: 'learn', hand: 'melody', speed: 0.6, ytLevel: 'easy', micOk: false, metro: false, metroVol: 0.6, freeBpm: 90, colors: 'clean' },
    progress: {}, scores: {},
    load: function () {
      var s = jget('kk.settings', {}), k, d = Store.settings;
      if (s && typeof s === 'object') for (k in s) if (k in d && typeof s[k] === typeof d[k]) d[k] = s[k];
      // anything unexpected in storage falls back to the default instead of breaking a screen
      function oneOf(key, list, def) { if (list.indexOf(d[key]) < 0) d[key] = def; }
      oneOf('colors', ['clean', 'rainbow'], 'clean'); M.rainbow = d.colors === 'rainbow';
      oneOf('labels', ['he', 'en', 'none'], 'he'); oneOf('sound', ['piano', 'bells', 'organ'], 'piano');
      oneOf('practice', ['watch', 'learn', 'play'], 'learn'); oneOf('hand', ['melody', 'chords', 'both'], 'melody');
      if (!(d.speed >= 0.3 && d.speed <= 1.2)) d.speed = 0.6; d.speed = Math.round(d.speed * 20) / 20; oneOf('ytLevel', ['mel', 'easy', 'mid', 'pro'], 'easy');
      if (!(d.sync >= -0.5 && d.sync <= 0.5)) d.sync = 0;
      if (!(d.metroVol >= 0 && d.metroVol <= 1)) d.metroVol = 0.6;
      if (!(d.freeBpm >= 40 && d.freeBpm <= 200)) d.freeBpm = 90;
      var pr = jget('kk.progress', {});
      Store.progress = {};
      if (pr && typeof pr === 'object' && !Array.isArray(pr)) for (k in pr) { var n = pr[k] | 0; if (n >= 1 && n <= 3) Store.progress[k] = n; }
      var sc = jget('kk.scores', {});
      Store.scores = {};
      if (sc && typeof sc === 'object' && !Array.isArray(sc)) for (k in sc) { var v = Math.floor(+sc[k]); if (v > 0 && v < 1e9) Store.scores[k] = v; }
    },
    /* returns true when this is a new record for the song */
    setScore: function (id, n) {
      if (!(n > 0) || (Store.scores[id] || 0) >= n) return false;
      Store.scores[id] = n; lsSet('kk.scores', JSON.stringify(Store.scores)); return true;
    },
    saveSettings: function () { lsSet('kk.settings', JSON.stringify(Store.settings)); },
    setStars: function (id, n) {
      if ((Store.progress[id] || 0) >= n) return false;
      Store.progress[id] = n; lsSet('kk.progress', JSON.stringify(Store.progress)); return true;
    },
    totalStars: function () { var t = 0; for (var k in Store.progress) t += Store.progress[k] || 0; return t; },
    videos: function () {
      var l = jget('kk.yt.list', []);
      return Array.isArray(l) ? l.filter(function (x) { return x && typeof x.id === 'string' && /^[\w-]{11}$/.test(x.id); }) : [];
    },
    loadVideo: function (id) {
      var v = jget('kk.yt.v.' + id, null);
      if (!v || typeof v !== 'object' || typeof v.tl !== 'string') return null;
      v.dur = +v.dur > 0 && isFinite(+v.dur) ? Math.min(+v.dur, 7200) : 0;
      v.bpm = +v.bpm > 0 && isFinite(+v.bpm) ? +v.bpm : 0;
      v.mel = typeof v.mel === 'string' ? v.mel : ''; v.title = typeof v.title === 'string' ? v.title : '';
      return v;
    },
    saveVideo: function (id, v) {
      var list = Store.videos().filter(function (x) { return x.id !== id; });
      list.unshift({ id: id, title: v.title || '', cov: Math.round((v.cov || 0) * 100), ts: Date.now() });
      while (list.length > 30) { var old = list.pop(); lsDel('kk.yt.v.' + old.id); }
      var payload = JSON.stringify({ v: 1, title: v.title || '', dur: v.dur || 0, bpm: v.bpm || 0, tl: v.tl || '', mel: v.mel || '' });
      // when storage is full, drop the oldest videos until it fits
      while (!lsSetStrict('kk.yt.v.' + id, payload) && list.length > 1) { var o = list.pop(); lsDel('kk.yt.v.' + o.id); }
      lsSet('kk.yt.list', JSON.stringify(list));
    },
    removeVideo: function (id) {
      lsDel('kk.yt.v.' + id);
      lsSet('kk.yt.list', JSON.stringify(Store.videos().filter(function (x) { return x.id !== id; })));
    },
    reset: function () {
      Store.videos().forEach(function (x) { lsDel('kk.yt.v.' + x.id); });
      lsDel('kk.yt.list'); lsDel('kk.progress'); lsDel('kk.scores'); Store.progress = {}; Store.scores = {};
    },
    bytes: function () { var n = 0; try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf('kk.') === 0) n += k.length + (localStorage.getItem(k) || '').length; } } catch (e) { /* ignore */ } return n; }
  };
  function lsSetStrict(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return !root.localStorage; } }

  /* ------------------------------------------------------- native bridge */
  var Native = KK.Native = {
    has: function () { return !!root.AndroidBridge; },
    call: function (name) {
      var b = root.AndroidBridge;
      if (!b || typeof b[name] !== 'function') return null;
      var args = [root.__kkToken || ''].concat(Array.prototype.slice.call(arguments, 1));
      try { return b[name].apply(b, args); } catch (e) { return null; }
    },
    keepOn: function (on) { Native.call('setKeepScreenOn', !!on); },
    openExternal: function (url) { if (Native.has()) Native.call('openExternal', url); else { try { root.open(url, '_blank', 'noopener'); } catch (e) { /* ignore */ } } },
    clipboard: function () {
      if (Native.has()) return Promise.resolve(Native.call('getClipboard') || '');
      if (navigator.clipboard && navigator.clipboard.readText) return navigator.clipboard.readText();
      return Promise.reject(new Error('no clipboard'));
    },
    copy: function (text) {
      if (Native.has()) { Native.call('copyText', text); return Promise.resolve(); }
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
      return Promise.reject(new Error('no clipboard'));
    }
  };

  /* --------------------------------------------------------------- toast */
  var toastT = 0;
  KK.toast = function (text, ms) {
    var el = $('toast'); el.textContent = text; el.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { el.hidden = true; }, ms || 2800);
  };

  /* ---------------------------------------------------------- navigation */
  var App = KK.App = { screen: 'home', prev: 'home' };
  var SCREENS = ['home', 'songs', 'yt', 'play'];
  App.show = function (name) {
    SCREENS.forEach(function (s) { $('scr-' + s).hidden = s !== name; });
    App.screen = name;
    if (name === 'home') Home.refresh();
    if (name === 'songs') Songs.render();
    if (name === 'yt') YTLink.render();
  };
  App.go = function (name) {
    if (App.screen === 'play') PS.close();
    if (name === 'free') { App.prev = 'home'; PS.open(new FreeCtl(env)); return; }
    App.show(name);
  };
  App.openSong = function (song, from) { if (App.screen === 'play') PS.close(); App.prev = from || 'songs'; PS.open(new SongCtl(env, song)); };
  App.openYT = function (id, title) { if (App.screen === 'play') PS.close(); App.prev = 'yt'; PS.open(new KK.YTCtl(env, id, title)); };
  App.back = function () {
    if (!$('ov-settings').hidden) { Settings.close(); return true; }
    if (App.screen === 'play') {
      if (!$('p-mic').hidden) { $('mic-no').click(); return true; }
      if (PS.ctl && PS.ctl.back && PS.ctl.back()) return true;
      PS.close(); App.show(App.prev || 'home'); return true;
    }
    if (App.screen !== 'home') { App.show('home'); return true; }
    return false;
  };
  KK.onBack = function () { return App.back(); };
  KK.onPause = function () {
    if (PS.kb) PS.kb.releaseAll();
    A.allOff();
    if (PS.active && PS.ctl && PS.ctl.onPause) PS.ctl.onPause();
    if (A.ctx && A.ctx.state === 'running' && A.ctx.suspend && !KK.Listener.active && !KK.Listener.pending) { try { A.ctx.suspend(); } catch (e) { /* ignore */ } }
  };
  KK.onResume = function () { if (PS.active) A.resume(); };
  KK.onShare = function (text) {
    Settings.close();
    var id = KK.parseYouTubeId(text);
    if (id) App.openYT(id, ''); else KK.toast('לא מצאתי קישור של יוטיוב במה ששותף');
  };
  KK.onNativeReady = function () {
    var t = Native.call('getSharedText');
    if (t) KK.onShare(t);
  };

  /* ---------------------------------------------------------------- home */
  var Home = {
    init: function () {
      var word = 'קלידי קסם', pcs = [0, 2, 4, 5, 7, -1, 9, 11, 0], html = '';
      for (var i = 0; i < word.length; i++) html += word[i] === ' ' ? '<i class="sp"> </i>' : '<span style="--c:' + M.COLORS[pcs[i]] + ';--i:' + i + '">' + word[i] + '</span>';
      $('logo').innerHTML = html;
      var hk = $('home-keys'), notes = [60, 62, 64, 65, 67, 69, 71, 72];
      hk.innerHTML = notes.map(function (m, j) { return '<button class="hkey" data-m="' + m + '" aria-label=""' + M.label(m, 'he') + '"><span>' + M.label(m, 'he') + '</span></button>'; }).join('');
      hk.addEventListener('pointerdown', function (e) {
        var b = e.target.closest ? e.target.closest('.hkey') : null; if (!b) return;
        e.preventDefault();
        A.resume(); A.play(+b.getAttribute('data-m'), 0.9, 0.85);
        b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
      });
      $('home-cta').addEventListener('click', function () { App.openSong(Home.nextSong(), 'home'); });
      var tiles = document.querySelectorAll('.tile');
      for (var t = 0; t < tiles.length; t++) tiles[t].addEventListener('click', function () { App.go(this.getAttribute('data-go')); });
      $('btn-settings').addEventListener('click', function () { Settings.open(); });
    },
    nextSong: function () {
      for (var i = 0; i < KK.Songs.length; i++) if (!Store.progress[KK.Songs[i].id]) return KK.Songs[i];
      return KK.Songs[0];
    },
    refresh: function () {
      var stars = Store.totalStars(), nx = Home.nextSong();
      $('home-stars').textContent = stars; $('songs-stars').textContent = stars;
      $('home-cta-t').textContent = stars ? 'ממשיכים לנגן' : 'מתחילים לנגן';
      $('home-cta-s').textContent = nx.emoji + ' ' + nx.title;
      $('tile-songs-s').textContent = KK.Songs.length + ' שירים, 5 רמות';
    }
  };

  /* ------------------------------------------------------- song library */
  var Songs = {
    init: function () {
      $('songs-list').addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.song') : null;
        if (b) App.openSong(KK.songById(b.getAttribute('data-id')), 'songs');
      });
    },
    render: function () {
      var html = '';
      KK.LEVELS.forEach(function (lv) {
        var list = KK.Songs.filter(function (s) { return s.level === lv.n; });
        html += '<section class="level" style="--c:' + lv.color + '"><header><span class="lvnote">' + lv.note + '</span><div><h3>' + esc(lv.name) + '</h3><p>' + esc(lv.hint) + '</p></div></header><div class="songgrid">';
        list.forEach(function (s) {
          var st = Store.progress[s.id] || 0, stars = '';
          for (var i = 1; i <= 3; i++) stars += '<i class="' + (i <= st ? 'on' : '') + '">' + STAR + '</i>';
          html += '<button class="song" data-id="' + s.id + '"><span class="em">' + s.emoji + '</span><b>' + esc(s.title) + '</b><span class="st3" dir="ltr">' + stars + '</span>' + (Store.scores[s.id] ? '<span class="best">שיא <bdi dir="ltr">' + KK.fmt(Store.scores[s.id]) + '</bdi></span>' : '') + '</button>';
        });
        html += '</div></section>';
      });
      $('songs-list').innerHTML = html;
      $('songs-stars').textContent = Store.totalStars();
    }
  };

  /* -------------------------------------------------- youtube link entry */
  var YTLink = {
    init: function () {
      function open() {
        var id = KK.parseYouTubeId($('yt-url').value), err = $('yt-err');
        if (!id) { err.textContent = $('yt-url').value.trim() ? 'זה לא נראה כמו קישור לסרטון ביוטיוב. נסו להעתיק שוב דרך "שיתוף".' : 'קודם מדביקים כאן קישור לסרטון.'; err.hidden = false; return; }
        err.hidden = true; $('yt-url').blur();
        A.resume();
        if (KK.Demo && KK.Demo.active) { KK.toast('הקישור תקין. בסימולטור יוטיוב חסום, אז מתנגן שיר לדוגמה. בטאבלט יתנגן השיר שלכם.', 6000); App.openYT(KK.Demo.ID, KK.Demo.TITLE); return; }
        App.openYT(id, '');
      }
      $('yt-open').addEventListener('click', open);
      $('yt-demo').hidden = !(KK.Demo && KK.Demo.active);
      $('yt-demo-go').addEventListener('click', function () { A.resume(); App.openYT(KK.Demo.ID, KK.Demo.TITLE); });
      $('yt-url').addEventListener('keydown', function (e) { if (e.key === 'Enter') open(); });
      $('yt-url').addEventListener('input', function () { $('yt-err').hidden = true; });
      $('yt-paste').addEventListener('click', function () {
        Native.clipboard().then(function (t) {
          if (!t) { KK.toast('הלוח ריק. העתיקו קודם קישור מיוטיוב.'); return; }
          $('yt-url').value = t;
          if (KK.parseYouTubeId(t)) open(); else { $('yt-err').textContent = 'מה שהועתק הוא לא קישור של יוטיוב.'; $('yt-err').hidden = false; }
        }, function () { KK.toast('אי אפשר לקרוא את הלוח. הדביקו בלחיצה ארוכה על השדה.'); $('yt-url').focus(); });
      });
      $('yt-recent').addEventListener('click', function (e) {
        var del = e.target.closest ? e.target.closest('.vdel') : null;
        if (del) {
          if (del.classList.contains('sure')) { Store.removeVideo(del.getAttribute('data-id')); YTLink.render(); }
          else { del.classList.add('sure'); del.textContent = 'למחוק?'; setTimeout(function () { if (del.parentNode) { del.classList.remove('sure'); del.textContent = '×'; } }, 3500); }
          return;
        }
        var b = e.target.closest ? e.target.closest('.vid') : null;
        if (b) { A.resume(); App.openYT(b.getAttribute('data-id'), b.getAttribute('data-title') || ''); }
      });
    },
    render: function () {
      var list = Store.videos(), html = '';
      list.forEach(function (v) {
        html += '<div class="vidwrap"><button class="vid" data-id="' + esc(v.id) + '" data-title="' + esc(v.title) + '">' +
          '<img src="https://i.ytimg.com/vi/' + encodeURIComponent(v.id) + '/mqdefault.jpg" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' +
          '<span class="vt">' + esc(v.title || 'סרטון') + '</span>' +
          '<span class="vc">' + (v.cov >= 95 ? 'מוכן לנגינה' : v.cov > 0 ? 'נלמדו <bdi dir="ltr">' + v.cov + '%</bdi>' : 'עוד לא נלמד') + '</span></button>' +
          '<button class="vdel" data-id="' + esc(v.id) + '" aria-label="מחיקה">×</button></div>';
      });
      $('yt-recent').innerHTML = html;
      $('yt-recent-h').hidden = !list.length;
    }
  };

  /* -------------------------------------------------------- play screen */
  var PS = KK.PS = { active: false, ctl: null, kb: null, roll: null, raf: 0, last: 0 };
  var msgT = 0, micResolve = null;
  var env = {
    $: $, settings: Store.settings,
    saveSettings: function () { Store.saveSettings(); },
    setTitle: function (html) { $('p-title').innerHTML = html; },
    setControls: function (html) { $('p-ctl').innerHTML = html; },
    showSide: function (on) { $('side').hidden = !on; $('stage').classList.toggle('has-side', !!on); PS.fit(); },
    setRange: function (lo, hi) { PS.kb.setRange(lo, hi); PS.fit(); },
    msg: function (text, ms) {
      var el = $('p-msg'); clearTimeout(msgT);
      if (!text) { el.hidden = true; return; }
      el.textContent = text; el.hidden = false;
      msgT = setTimeout(function () { el.hidden = true; }, ms || 3000);
    },
    count: function (n) { var el = $('p-count'); if (n > 0) { el.textContent = n; el.hidden = false; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); } else el.hidden = true; },
    progress: function (f) { $('p-prog').style.transform = 'scaleX(' + f.toFixed(4) + ')'; },
    /* live points (and streak) at the top of the roll */
    score: function (n, streak, show) {
      var hud = $('p-hud');
      if (!show) { hud.hidden = true; env._score = -1; return; }
      hud.hidden = false;
      if (n !== env._score) {
        var up = n > (env._score || 0); env._score = n; $('p-score').textContent = KK.fmt(n);
        if (up) { hud.classList.remove('bump'); void hud.offsetWidth; hud.classList.add('bump'); }
      }
      var c = $('p-combo'), mult = KK.SongGame.multFor(streak || 0);
      if ((streak || 0) >= 3) { var t = 'רצף ' + streak + (mult > 1 ? '  ×' + mult : ''); if (c.textContent !== t) c.textContent = t; c.hidden = false; } else c.hidden = true;
    },
    askMic: function () {
      $('p-mic').hidden = false;
      return new Promise(function (res) { micResolve = res; });
    },
    leave: function () { App.back(); },
    toast: KK.toast
  };
  KK.env = env;

  PS.init = function () {
    PS.kb = new KK.Keyboard($('keys'), { down: PS.keyDown, up: PS.keyUp });
    PS.roll = new KK.Roll($('roll'));
    env.kb = PS.kb; env.roll = PS.roll;
    var pressed = {};
    function actOf(e) { return e.target && e.target.closest ? e.target.closest('[data-act]') : null; }
    function onDown(e) { var b = actOf(e); if (b) pressed[e.pointerId] = { b: b, x: e.clientX, y: e.clientY }; }
    function onUp(e) {
      var p = pressed[e.pointerId]; delete pressed[e.pointerId];
      if (!p || actOf(e) !== p.b || Math.abs(e.clientX - p.x) > 14 || Math.abs(e.clientY - p.y) > 14) return;
      if (PS.ctl && PS.ctl.act) { A.resume(); PS.ctl.act(p.b.getAttribute('data-act'), p.b.getAttribute('data-v'), p.b); }
    }
    function onKey(e) { if (e.detail === 0) { var b = actOf(e); if (b && PS.ctl && PS.ctl.act) PS.ctl.act(b.getAttribute('data-act'), b.getAttribute('data-v'), b); } }   // keyboard / switch access
    ['p-ctl', 'side'].forEach(function (id) {
      $(id).addEventListener('pointerdown', onDown); $(id).addEventListener('pointerup', onUp);
      $(id).addEventListener('pointercancel', function (e) { delete pressed[e.pointerId]; });
      $(id).addEventListener('click', onKey);
    });
    $('chords-close').addEventListener('click', function () { $('p-chords').hidden = true; });
    $('chords-grid').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.ccard') : null;
      if (b && PS.ctl && PS.ctl.playChord) { A.resume(); PS.ctl.playChord(+b.getAttribute('data-idx'), +b.getAttribute('data-ext')); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); }
    });
    $('mic-yes').addEventListener('click', function () { $('p-mic').hidden = true; if (micResolve) { var r = micResolve; micResolve = null; r(true); } });
    $('mic-no').addEventListener('click', function () { $('p-mic').hidden = true; if (micResolve) { var r = micResolve; micResolve = null; r(false); } });
    var rt = 0;
    function onResize() { clearTimeout(rt); rt = setTimeout(function () { if (PS.active) { PS.fit(); if (PS.ctl.onResize) PS.ctl.onResize(); } }, 80); }
    root.addEventListener('resize', onResize);
    root.addEventListener('orientationchange', onResize);
  };
  PS.fit = function () {
    if (!PS.kb) return;
    $('playinner').style.maxWidth = Math.round(PS.kb.nWhite * 104) + 'px';
    PS.kb.measure(); PS.roll.resize();
    var kw = $('keys').clientWidth / Math.max(1, PS.kb.nWhite);
    if (PS.active && kw > 0 && kw < 40 && root.innerHeight > root.innerWidth && !PS.rotHint) { PS.rotHint = true; env.msg('כדאי לסובב את המכשיר: הקלידים יהיו גדולים יותר', 4500); }
  };
  PS.keyDown = function (m) {
    A.resume();
    var ctl = PS.ctl;
    if (!ctl) return;
    if (!(ctl.silent && ctl.silent())) A.noteOn(m, 0.85);
    if (ctl.keyDown) ctl.keyDown(m);
  };
  PS.keyUp = function (m) { A.noteOff(m); if (PS.ctl && PS.ctl.keyUp) PS.ctl.keyUp(m); };
  PS.open = function (ctl) {
    App.show('play');
    ['p-sheet', 'p-result', 'p-mic', 'p-chords', 'p-msg', 'p-count', 'p-hud'].forEach(function (id) { $(id).hidden = true; });
    env._score = -1;
    env.progress(0); $('p-progw').hidden = true;
    PS.ctl = ctl; PS.active = true; PS.rotHint = false;
    A.resume(); A.setPreset(Store.settings.sound);
    PS.kb.setLabels(Store.settings.labels);
    ctl.enter();
    PS.fit();
    Native.keepOn(true);
    PS.last = performance.now();
    cancelAnimationFrame(PS.raf);
    PS.raf = requestAnimationFrame(PS.loop);
    setupMidi();
  };
  PS.close = function () {
    if (!PS.active) return;
    PS.active = false;
    cancelAnimationFrame(PS.raf);
    try { PS.ctl.leave(); } catch (e) { /* ignore */ }
    PS.ctl = null;
    PS.kb.releaseAll(); PS.kb.clearMarks(); A.allOff(); A.setMuted(false);
    PS.roll.clear();
    if (micResolve) { var r = micResolve; micResolve = null; r(false); }
    Native.keepOn(false);
  };
  PS.loop = function (ts) {
    if (!PS.active) return;
    var dt = Math.min(0.1, Math.max(0, (ts - PS.last) / 1000));
    PS.last = ts;
    try { PS.ctl.frame(dt); } catch (e) { if (root.console) console.error(e); }
    PS.raf = requestAnimationFrame(PS.loop);
  };

  /* external MIDI keyboard, where the browser supports it */
  var midiReady = false;
  function setupMidi() {
    if (midiReady || !navigator.requestMIDIAccess) return;
    midiReady = true;
    try {
      navigator.requestMIDIAccess().then(function (acc) {
        function bind() {
          acc.inputs.forEach(function (inp) {
            inp.onmidimessage = function (msg) {
              var d = msg.data, cmd = d[0] & 0xf0;
              if (!PS.active) return;
              if (cmd === 0x90 && d[2] > 0) PS.kb.extDown(d[1]);
              else if (cmd === 0x80 || (cmd === 0x90 && d[2] === 0)) PS.kb.extUp(d[1]);
            };
          });
        }
        bind(); acc.onstatechange = bind;
      }, function () { /* no midi */ });
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------ song controller */
  var PRACTICE = { watch: ['👀', 'תראו לי'], learn: ['🐢', 'לאט לאט'], play: ['🚀', 'בקצב!'] };
  var HAND = { melody: 'מנגינה', chords: 'ליווי', both: 'שתי ידיים' };
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5Z"/></svg>';
  var ICON_METRO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.2 3h5.6l3.7 17a1 1 0 0 1-1 1.2H6.5a1 1 0 0 1-1-1.2L9.2 3Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 17 17.5 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.7"/></svg>';
  KK.ICON_METRO = ICON_METRO;
  var clickT = 0;
  function previewClick() { var n = Date.now(); if (n - clickT > 140) { clickT = n; A.click(false, Store.settings.metroVol); } }
  var ICON_RESTART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function SongCtl(env, song) {
    this.env = env; this.song = song;
    var s = env.settings;
    this.hand = s.hand; this.practice = s.practice; this.speed = s.speed;
    this.game = null; this.sheetOpen = false;
  }
  SongCtl.prototype.enter = function () {
    var env = this.env, self = this;
    env.showSide(false);
    env.setTitle('<span class="em">' + this.song.emoji + '</span><span class="tt">' + esc(this.song.title) + '</span>');
    env.setControls('<button class="chip" data-act="sheet" id="s-chip"></button>' +
      '<span class="metro spd" dir="ltr"><button class="ibtn" data-act="spd" data-v="-10" aria-label="לאט יותר">−</button>' +
      '<span class="chip spdv" id="s-spd" aria-live="polite"></span>' +
      '<button class="ibtn" data-act="spd" data-v="10" aria-label="מהר יותר">+</button></span>' +
      '<button class="ibtn" data-act="metro" id="s-metro" aria-label="מטרונום" aria-pressed="false">' + ICON_METRO + '</button>' +
      '<button class="ibtn" data-act="restart" aria-label="מההתחלה">' + ICON_RESTART + '</button>' +
      '<button class="ibtn" data-act="pause" id="s-pause" aria-label="השהיה">' + ICON_PAUSE + '</button>');
    $('p-progw').hidden = false;
    this.bind();
    this.start();
    void self;
  };
  SongCtl.prototype.bind = function () {
    var self = this;
    function pick(id, key, conv) {
      $(id).onclick = function (e) {
        var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
        self[key] = conv ? conv(b.getAttribute('data-v')) : b.getAttribute('data-v'); self.syncSheet();
      };
    }
    pick('pick-practice', 'practice'); pick('pick-hand', 'hand'); pick('pick-speed', 'speed', parseFloat);
    $('pick-metro').onclick = function () { var st = self.env.settings; st.metro = !st.metro; self.env.saveSettings(); self.syncSheet(); if (st.metro) A.click(true, st.metroVol); };
    $('pick-mvol').oninput = function () { var st = self.env.settings; st.metroVol = Math.max(0, Math.min(1, (+this.value || 0) / 100)); self.env.saveSettings(); self.syncSheet(); previewClick(); };
    $('pick-go').onclick = function () {
      var s = self.env.settings; s.practice = self.practice; s.hand = self.hand; s.speed = self.speed; self.env.saveSettings();
      self.closeSheet(); self.start();
    };
    $('r-again').onclick = function () { self.start(); };
    $('r-next').onclick = function () {
      if (self.resultNext === 'me') { self.practice = 'learn'; self.start(); return; }
      var i = KK.Songs.indexOf(self.song), nx = KK.Songs[(i + 1) % KK.Songs.length];
      App.openSong(nx, App.prev);
    };
  };
  SongCtl.prototype.syncSheet = function () {
    var self = this;
    [['pick-practice', this.practice], ['pick-hand', this.hand], ['pick-speed', String(this.speed)]].forEach(function (x) {
      var bs = $(x[0]).querySelectorAll('button');
      for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === x[1]);
    });
    this.syncSpeed();
    this.syncMetro();
  };
  SongCtl.prototype.syncSpeed = function () {
    var el = $('s-spd'), pct = Math.round(this.speed * 100);
    if (el) el.innerHTML = '<small>מהירות</small><bdi dir="ltr">' + pct + '%</bdi>';
    var bs = $('p-ctl').querySelectorAll('[data-act="spd"]');
    if (bs.length === 2) { bs[0].disabled = pct <= 30; bs[1].disabled = pct >= 120; }
  };
  /* the speed can change while a song runs: the game reads it every frame */
  SongCtl.prototype.setSpeed = function (v) {
    v = Math.max(0.3, Math.min(1.2, Math.round(v * 20) / 20));
    if (v === this.speed) return;
    this.speed = v; if (this.game) this.game.speed = v;
    this.env.settings.speed = v; this.env.saveSettings();
    this.syncSheet();
    if (A.metroOn()) A.metroSetBpm(this.song.bpm * v);
  };
  SongCtl.prototype.syncMetro = function () {
    var st = this.env.settings, on = !!st.metro, pct = Math.round(st.metroVol * 100);
    var b = $('s-metro'); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    $('pick-metro').classList.toggle('on', on); $('pick-metro').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('pick-metro-t').textContent = on ? 'מטרונום פועל' : 'מטרונום כבוי';
    if (+$('pick-mvol').value !== pct) $('pick-mvol').value = pct;
    $('pick-mvol-v').textContent = pct + '%';
    // in wait mode the song has no clock of its own, so the metronome runs freely at the song's tempo
    var g = this.game, bpb = this.song.beatsPerBar;
    if (on && g && this.practice === 'learn' && g.state === 'run' && !this.sheetOpen) {
      if (!A.metroOn()) A.metroStart(this.song.bpm * this.speed, bpb >= 2 ? Math.round(bpb) : 3, function () { return st.metroVol; });
    } else A.metroStop();
  };
  SongCtl.prototype.start = function () {
    var env = this.env, self = this;
    $('p-result').hidden = true; $('p-sheet').hidden = true; this.sheetOpen = false;
    A.allOff();
    this.game = new KK.SongGame({
      song: this.song, hand: this.hand, practice: this.practice, speed: this.speed,
      keyboard: env.kb, roll: env.roll, labelMode: env.settings.labels,
      onEnd: function (r) { self.end(r); }, onCount: function (n) { env.count(n); },
      metro: function () { return env.settings.metro ? env.settings.metroVol : 0; }
    });
    env.setRange(this.game.range[0], this.game.range[1]);
    env.roll.parts = [];
    this.game.reset();
    var p = PRACTICE[this.practice];
    $('s-chip').innerHTML = '<span>' + p[0] + '</span>' + p[1] + '<i>' + HAND[this.hand] + '</i>';
    $('s-pause').hidden = this.practice === 'learn';
    A.metroStop(); this.syncSpeed(); this.syncMetro();
    $('s-pause').innerHTML = ICON_PAUSE;
    env.msg(this.practice === 'learn' ? 'לוחצים על הקליד המסומן' : this.practice === 'watch' ? 'מקשיבים ומסתכלים' : 'מתכוננים…', 2600);
  };
  SongCtl.prototype.frame = function (dt) {
    var g = this.game; if (!g) return;
    g.update(dt); g.render(dt);
    this.env.progress(g.progress());
    this.env.score(g.score, g.streak, g.practice !== 'watch');
  };
  SongCtl.prototype.keyDown = function (m) { if (this.game) this.game.keyDown(m); };
  SongCtl.prototype.act = function (name, v) {
    var g = this.game;
    if (name === 'sheet') {
      if (this.sheetOpen) { this.back(); return; }
      this.wasPaused = !g || g.isPaused(); this.wasDone = !!g && g.state === 'done';
      if (g) g.pause();
      this.practice = (g && g.practice) || this.practice; this.hand = (g && g.hand) || this.hand; this.speed = (g && g.speed) || this.speed;
      this.syncSheet(); $('p-result').hidden = true; $('p-sheet').hidden = false; this.sheetOpen = true;
    }
    else if (this.sheetOpen) return;                    // the bar behind the open sheet does nothing
    else if (name === 'metro') {
      var st = this.env.settings; st.metro = !st.metro; this.env.saveSettings(); this.syncMetro();
      if (st.metro && this.practice !== 'learn') A.click(true, st.metroVol);
    }
    else if (name === 'spd') this.setSpeed(this.speed + parseInt(v, 10) / 100);
    else if (name === 'restart') this.start();
    else if (name === 'pause' && g) {
      if (g.isPaused()) { g.resume(); $('s-pause').innerHTML = ICON_PAUSE; }
      else { g.pause(); $('s-pause').innerHTML = ICON_PLAY; }
    }
  };
  SongCtl.prototype.closeSheet = function () { $('p-sheet').hidden = true; this.sheetOpen = false; };
  SongCtl.prototype.back = function () {
    if (this.sheetOpen) {
      this.closeSheet();
      if (this.wasDone) $('p-result').hidden = false;                       // back to the result card of a finished song
      else if (!this.wasPaused && this.game && this.game.state === 'paused') { this.game.resume(); $('s-pause').innerHTML = ICON_PAUSE; }
      return true;
    }
    return false;
  };
  SongCtl.prototype.onPause = function () {
    var g = this.game;
    A.metroStop();
    if (g && this.practice !== 'learn' && !g.isPaused() && g.state !== 'done') { g.pause(); $('s-pause').innerHTML = ICON_PLAY; }
  };
  SongCtl.prototype.end = function (res) {
    var env = this.env, kb = env.kb, title, sub, stars = res.stars, i;
    this.resultNext = 'next';
    if (res.practice === 'watch') {
      title = 'עכשיו תורך!'; sub = 'ראית איך השיר הולך. רוצה לנסות?'; this.resultNext = 'me';
      $('r-stars').innerHTML = '<span class="bigicon">🎹</span>';
      $('r-next').textContent = 'עכשיו אני'; $('r-again').textContent = 'תראו לי שוב';
      $('r-score').hidden = true;
    } else {
      Store.setStars(this.song.id, stars);
      var record = res.practice === 'play' && Store.setScore(this.song.id, res.score);
      title = stars >= 3 ? 'מושלם!' : stars === 2 ? 'כל הכבוד!' : stars === 1 ? 'יפה מאוד!' : 'כמעט!';
      sub = res.practice === 'play'
        ? (stars ? 'פגעת ב־' + res.hits + ' מתוך ' + res.total + ' תווים' : 'עוד ניסיון אחד וזה שלך. אפשר גם לנסות "לאט לאט".')
        : 'סיימת את "' + this.song.title + '"';
      var html = '';
      for (i = 1; i <= 3; i++) html += '<i class="' + (i <= stars ? 'on' : '') + '" style="--d:' + (i * 0.18) + 's">' + STAR + '</i>';
      $('r-stars').innerHTML = html;
      $('r-next').textContent = 'שיר חדש'; $('r-again').textContent = 'עוד פעם';
      $('r-score').hidden = false;
      $('r-score').innerHTML = '<b>ניקוד <bdi dir="ltr">' + KK.fmt(res.score) + '</bdi></b>' + (record ? '<span class="rec">שיא חדש!</span>' : (Store.scores[this.song.id] ? '<span>השיא שלך <bdi dir="ltr">' + KK.fmt(Store.scores[this.song.id]) + '</bdi></span>' : '')) + (res.bestStreak >= 3 ? '<span>רצף הכי ארוך <bdi dir="ltr">' + res.bestStreak + '</bdi></span>' : '');
      if (stars) {
        A.fanfare(stars);
        for (var m = kb.lo; m <= kb.hi; m++) if (!M.isBlack(m)) env.roll.burst(kb.geom, m, 5);
      }
    }
    A.metroStop();
    $('r-title').textContent = title; $('r-sub').textContent = sub;
    $('p-result').hidden = false;
  };
  SongCtl.prototype.leave = function () { A.metroStop(); this.game = null; $('p-progw').hidden = true; };

  /* ------------------------------------------------- free play controller */
  function FreeCtl(env) { this.env = env; this.base = 60; this.notes = []; this.open = {}; }
  FreeCtl.prototype.enter = function () {
    var env = this.env;
    env.showSide(false);
    env.setTitle('<span class="em">🎹</span><span class="tt">נגינה חופשית</span>');
    var names = { piano: 'פסנתר', bells: 'פעמונים', organ: 'אורגן' };
    env.setControls('<div class="seg" id="f-sound">' + A.PRESETS.map(function (p) { return '<button data-act="sound" data-v="' + p + '">' + names[p] + '</button>'; }).join('') + '</div>' +
      '<span class="octs" dir="ltr"><button class="ibtn" data-act="oct" data-v="-1" aria-label="נמוך יותר"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="ibtn" data-act="oct" data-v="1" aria-label="גבוה יותר"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span>' +
      '<span class="metro" dir="ltr"><button class="ibtn" data-act="bpm" data-v="-5" aria-label="לאט יותר">−</button>' +
      '<button class="chip" data-act="metro" id="f-metro" aria-label="מטרונום" aria-pressed="false">' + ICON_METRO + '<bdi id="f-bpm"></bdi></button>' +
      '<button class="ibtn" data-act="bpm" data-v="5" aria-label="מהר יותר">+</button>' +
      '<input type="range" id="f-mvol" min="0" max="100" step="5" aria-label="עוצמת המטרונום"></span>');
    var self = this;
    $('f-mvol').value = Math.round(env.settings.metroVol * 100);
    $('f-mvol').oninput = function () { env.settings.metroVol = Math.max(0, Math.min(1, (+this.value || 0) / 100)); env.saveSettings(); if (!A.metroOn()) previewClick(); };
    this.pulse = 0; this.syncMetro();
    void self;
    this.syncSound(); this.layout();
  };
  FreeCtl.prototype.syncSound = function () {
    var bs = $('f-sound').querySelectorAll('button');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === A.preset);
  };
  FreeCtl.prototype.layout = function () {
    var w = $('playcol').clientWidth || 360;
    var whites = Math.max(8, Math.min(22, Math.floor(w / 56)));
    var lo = whites >= 15 ? this.base - 12 : this.base, hi = lo, n = 1;
    while (n < whites) { hi++; if (!M.isBlack(hi)) n++; }
    this.env.setRange(lo, hi);
  };
  FreeCtl.prototype.onResize = function () { this.layout(); };
  FreeCtl.prototype.act = function (name, v) {
    if (name === 'sound') { A.setPreset(v); this.env.settings.sound = v; this.env.saveSettings(); this.syncSound(); A.play(72, 0.5, 0.7); }
    else if (name === 'oct') { var b = this.base + 12 * parseInt(v, 10); if (b >= 48 && b <= 84) { this.base = b; this.layout(); } }
    else if (name === 'metro') {
      var self = this, st = this.env.settings;
      if (A.metroOn()) A.metroStop();
      else A.metroStart(st.freeBpm, 4, function () { return st.metroVol; }, function (acc) { self.pulse = acc ? 1 : 0.6; });
      this.syncMetro();
    } else if (name === 'bpm') {
      var s2 = this.env.settings; s2.freeBpm = Math.max(40, Math.min(200, s2.freeBpm + parseInt(v, 10))); this.env.saveSettings();
      A.metroSetBpm(s2.freeBpm); this.syncMetro();
    }
  };
  FreeCtl.prototype.syncMetro = function () {
    var on = A.metroOn(), b = $('f-metro');
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    $('f-bpm').textContent = this.env.settings.freeBpm;
    $('f-mvol').hidden = !on;
  };
  FreeCtl.prototype.onPause = function () { A.metroStop(); this.syncMetro(); };
  FreeCtl.prototype.keyDown = function (m) {
    var n = { midi: m, t: performance.now() / 1000, d: null };
    this.notes.push(n); this.open[m] = n;
    if (this.notes.length > 80) this.notes.shift();
    this.env.roll.burst(this.env.kb.geom, m, 4);
  };
  FreeCtl.prototype.keyUp = function (m) { var n = this.open[m]; if (n) { n.d = performance.now() / 1000 - n.t; delete this.open[m]; } };
  FreeCtl.prototype.frame = function (dt) {
    var now = performance.now() / 1000, kb = this.env.kb, ev = [];
    for (var i = 0; i < this.notes.length; i++) {
      var n = this.notes[i], d = n.d == null ? now - n.t : n.d;
      if (now - (n.t + d) < 4.5) ev.push({ midi: n.midi, t: n.t, d: Math.max(0.06, d) });
    }
    this.pulse = Math.max(0, (this.pulse || 0) - dt * 4);
    this.env.roll.draw({ geom: kb.geom, lo: kb.lo, hi: kb.hi, events: ev, now: now, span: 4, dir: 'rise', dt: dt, pulse: this.pulse, labelMode: this.env.settings.labels });
  };
  FreeCtl.prototype.leave = function () { A.metroStop(); this.notes = []; this.open = {}; };

  /* ------------------------------------------------------------ settings */
  var Settings = {
    init: function () {
      function seg(id, key, after) {
        $(id).addEventListener('click', function (e) {
          var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
          Store.settings[key] = b.getAttribute('data-v'); Store.saveSettings(); Settings.sync(); if (after) after(b.getAttribute('data-v'));
        });
      }
      seg('set-labels', 'labels');
      seg('set-colors', 'colors', function (v) { M.rainbow = v === 'rainbow'; });
      seg('set-sound', 'sound', function (v) { A.setPreset(v); A.resume(); A.play(72, 0.5, 0.7); });
      $('set-sync').addEventListener('input', function () { Store.settings.sync = parseFloat(this.value) || 0; Store.saveSettings(); Settings.sync(); });
      $('set-metro').addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
        Store.settings.metro = b.getAttribute('data-v') === 'on'; Store.saveSettings(); Settings.sync();
        if (Store.settings.metro) { A.resume(); A.click(true, Store.settings.metroVol); }
      });
      $('set-mvol').addEventListener('input', function () { Store.settings.metroVol = Math.max(0, Math.min(1, (+this.value || 0) / 100)); Store.saveSettings(); Settings.sync(); A.resume(); previewClick(); });
      $('set-close').addEventListener('click', Settings.close);
      $('ov-settings').addEventListener('click', function (e) { if (e.target === this) Settings.close(); });
      var armed = 0;
      $('set-reset').addEventListener('click', function () {
        var b = this;
        if (Date.now() - armed < 4000) { Store.reset(); armed = 0; b.textContent = 'הכול אופס'; Home.refresh(); setTimeout(function () { b.textContent = 'איפוס כוכבים ושירי יוטיוב'; }, 1800); }
        else { armed = Date.now(); b.textContent = 'לאפס הכול? לחצו שוב'; setTimeout(function () { if (armed) { armed = 0; b.textContent = 'איפוס כוכבים ושירי יוטיוב'; } }, 4000); }
      });
      $('set-copy').addEventListener('click', function () {
        Native.copy($('set-diag').textContent).then(function () { KK.toast('הדוח הועתק'); }, function () { KK.toast('לא הצלחתי להעתיק'); });
      });
    },
    sync: function () {
      var s = Store.settings;
      [['set-labels', s.labels], ['set-sound', s.sound], ['set-colors', s.colors]].forEach(function (x) {
        var bs = $(x[0]).querySelectorAll('button');
        for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === x[1]);
      });
      var mb = $('set-metro').querySelectorAll('button');
      for (var j = 0; j < mb.length; j++) mb[j].classList.toggle('on', (mb[j].getAttribute('data-v') === 'on') === !!s.metro);
      var pct = Math.round(s.metroVol * 100); if (+$('set-mvol').value !== pct) $('set-mvol').value = pct; $('set-mvol-v').textContent = pct + '%';
      $('set-sync').value = s.sync; $('set-sync-v').textContent = (s.sync > 0 ? '+' : '') + Number(s.sync).toFixed(2);
    },
    open: function () { Settings.sync(); Update.refresh(); $('set-diag').textContent = KK.diag(); $('ov-settings').hidden = false; },
    close: function () { $('ov-settings').hidden = true; }
  };

  /* ------------------------------------------------------------ updates
     The installed app asks GitHub for the newest release, downloads it and hands it to Android's installer. */
  var UPD_ERR = {
    net: 'אין חיבור לאינטרנט, או שהשרת לא עונה. נסו שוב.',
    rate: 'יותר מדי בדיקות בזמן קצר. נסו שוב בעוד כמה דקות.',
    norepo: 'בגרסה הזאת עוד לא הוגדר מאיפה מגיעים עדכונים.',
    noapk: 'לגרסה החדשה לא צורף קובץ התקנה.',
    nocheck: 'קודם בודקים אם יש עדכון.',
    bad: 'הקובץ שהורד אינו עדכון תקין של האפליקציה.',
    conflict: 'העדכון חתום במפתח אחר, ולכן אי אפשר להתקין אותו מעל הגרסה הקיימת.',
    storage: 'אין מספיק מקום פנוי במכשיר.',
    install: 'ההתקנה לא הושלמה.',
    http: 'השרת החזיר שגיאה.'
  };
  var Update = KK.Update = {
    info: null,
    init: function () {
      $('upd-check').addEventListener('click', Update.check);
      $('upd-get').addEventListener('click', Update.get);
      $('btn-update').addEventListener('click', function () { Settings.open(); Update.check(); });
    },
    refresh: function () {
      var i = null;
      try { i = JSON.parse(Native.call('appInfo') || 'null'); } catch (e) { i = null; }
      Update.info = i && i.version ? i : null;
      $('upd-ver').textContent = Update.info ? Update.info.version : KK.VERSION;
    },
    say: function (t, cls) { var m = $('upd-msg'); m.textContent = t || ''; m.className = 'updmsg' + (cls ? ' ' + cls : ''); m.hidden = !t; },
    bar: function (p) { $('upd-bar').firstChild.style.transform = 'scaleX(' + Math.max(0, Math.min(1, (p || 0) / 100)).toFixed(3) + ')'; },
    idle: function () { $('upd-check').disabled = false; },
    check: function () {
      Update.refresh();
      $('upd-get').hidden = true; $('upd-bar').hidden = true; $('upd-notes').hidden = true;
      if (!Update.info) { Update.say('בדיקת עדכונים פועלת באפליקציה המותקנת בטאבלט. כאן זו גרסת הדפדפן.'); return; }
      if (!Update.info.updates) { Update.say(UPD_ERR.norepo); return; }
      Update.say('בודקים…'); $('upd-check').disabled = true;
      Native.call('checkUpdate');
    },
    get: function () {
      $('upd-get').hidden = true; $('upd-bar').hidden = false; Update.bar(0); $('upd-check').disabled = true;
      Update.say('מורידים את הגרסה החדשה…');
      Native.call('downloadUpdate');
    }
  };
  /* called by the Android shell */
  KK.onUpdate = function (o) {
    if (!o) return;
    var st = o.stage;
    if (st === 'checked') {
      Update.idle();
      if (o.newer) {
        var mb = o.size > 0 ? ' (' + (o.size / 1048576).toFixed(1) + ' MB)' : '';
        Update.say('יש גרסה חדשה: ' + o.latest + mb + '. אצלך מותקנת ' + o.current + '.', 'good');
        $('upd-notes').textContent = o.notes || ''; $('upd-notes').hidden = !o.notes;
        $('upd-get').hidden = false;
      } else Update.say(o.none ? 'עוד לא פורסמה גרסה במאגר העדכונים.' : 'הגרסה שלך עדכנית (' + o.current + ').', 'good');
    } else if (st === 'progress') {
      $('upd-bar').hidden = false; Update.bar(o.pct); Update.say('מורידים… ' + (o.pct | 0) + '%');
    } else if (st === 'installing' || st === 'confirm') {
      Update.bar(100); Update.say('ההורדה הסתיימה. מאשרים את ההתקנה בחלון שנפתח, ואז פותחים שוב את האפליקציה.', 'good');
    } else if (st === 'cancelled') {
      Update.idle(); $('upd-bar').hidden = true; $('upd-get').hidden = false; Update.say('ההתקנה בוטלה.');
    } else if (st === 'done') {
      Update.idle(); Update.say('העדכון הותקן.', 'good');
    } else if (st === 'error') {
      Update.idle(); $('upd-bar').hidden = true;
      if (o.code === 'cancelled') return;
      Update.say((UPD_ERR[o.code] || UPD_ERR.install) + (o.detail && (o.code === 'install' || o.code === 'http') ? ' (' + o.detail + ')' : ''), 'bad');
      if (o.code === 'net' || o.code === 'install' || o.code === 'storage') $('upd-get').hidden = !Update.canRetry;
    }
    Update.canRetry = st === 'progress' || st === 'installing' || st === 'confirm' || (st === 'checked' && o.newer) || (st === 'error' && Update.canRetry);
  };

  KK.diag = function () {
    var c = A.ctx, L = KK.Listener.info || {}, ua = navigator.userAgent || '', m = /Chrome\/([\d.]+)/.exec(ua);
    return [
      'KlideiKesem ' + (Update.info ? Update.info.version + ' (' + Update.info.code + ', android shell, updates: ' + (Update.info.repo || 'off') + ')' : KK.VERSION + ' (browser)'),
      'webview: ' + (m ? m[1] : '?') + ' | origin: ' + location.origin,
      'screen: ' + root.innerWidth + 'x' + root.innerHeight + ' @' + (root.devicePixelRatio || 1),
      'audio: ' + (c ? c.sampleRate + ' Hz, ' + c.state + ', base ' + (c.baseLatency || 0).toFixed(3) + ' s, out ' + (c.outputLatency || 0).toFixed(3) + ' s' : 'not started'),
      'mic: ' + (L.sampleRate ? 'ec=' + L.ec + ' ns=' + L.ns + ' agc=' + L.agc + ' rate=' + (L.rate || '?') + ' ' + (L.label || '') : 'not used yet') + (KK.Listener.lastError ? ' | last error: ' + KK.Listener.lastError : ''),
      'getUserMedia: ' + KK.Listener.supported() + ' | secure: ' + root.isSecureContext + ' | midi: ' + !!navigator.requestMIDIAccess,
      'youtube last error: ' + (KK.ytLastError || 'none'),
      'storage: ' + Store.bytes() + ' chars, ' + Store.videos().length + ' videos, ' + Store.totalStars() + ' stars',
      ua
    ].join('\n');
  };

  /* ---------------------------------------------------------------- boot */
  function boot() {
    if (root.__kkOk === false) return;
    Store.load();
    A.setPreset(Store.settings.sound);
    Home.init(); Songs.init(); YTLink.init(); PS.init(); Settings.init(); Update.init();
    var backs = document.querySelectorAll('[data-back]');
    for (var i = 0; i < backs.length; i++) backs[i].addEventListener('click', function () { App.back(); });
    // first touch anywhere unlocks audio
    ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(function (t) { document.addEventListener(t, function () { A.resume(); }, true); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) KK.onPause(); });
    document.addEventListener('contextmenu', function (e) { if (!(e.target && /INPUT|TEXTAREA/.test(e.target.tagName))) e.preventDefault(); });
    App.show('home');
    document.documentElement.classList.add('ready');
    if (root.__kkToken) KK.onNativeReady();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window);
