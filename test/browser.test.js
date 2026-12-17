/* Headless Chrome end-to-end tests. run: node test/browser.test.js
   - real app code, real Web Audio, real getUserMedia fed from a WAV file (Chrome fake device)
   - YouTube is mocked (the sandbox cannot reach it): a fake YT.Player with a stepped clock */
'use strict';
var http = require('http'), fs = require('fs'), path = require('path');
var puppeteer = require('puppeteer-core');
var S = require('./synth.js'), C = S.C;

var WEB = path.join(__dirname, '..', 'web'), OUT = path.join(__dirname, '..', 'out', 'shots');
fs.mkdirSync(OUT, { recursive: true });
var MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' };
var server = http.createServer(function (req, res) {
  var p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  var f = path.join(WEB, p);
  if (f.indexOf(WEB) !== 0 || !fs.existsSync(f)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});

var passed = 0, failed = 0, results = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { failed++; console.log('FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
  results.push([name, !!cond]);
}
function KK_fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// the song the fake microphone "hears": C G Am F, 4 beats each at 120 bpm, twice (16 s), with a melody on top
var prog = [C(0), C(7), C(9, 4, true), C(5), C(0), C(7), C(9, 4, true), C(5)];
var sig = S.progression(prog, { bpm: 120, drums: true, noise: 0.01, level: 0.5 });
var WAV = path.join(__dirname, '..', 'out', 'fake-mic.wav');
fs.writeFileSync(WAV, S.wavBuffer(sig.pcm, sig.sr));
var SONG_DUR = 16;

var MOCK_YT = function (dur) {
  var listeners = [];
  function Player(el, opts) {
    var self = this; this.el = el; this.opts = opts || {}; this.t = 0; this.rep = 0; this.state = 5; this.rate = 1; this.dur = dur; this.last = performance.now();
    window.__mockPlayer = this; listeners.push(this);
    var src = (el && el.src) || ''; var m = /embed\/([\w-]{11})/.exec(src); this.id = m ? m[1] : '';
    setTimeout(function () { if (window.__mockError) { self.fire('onError', window.__mockError); return; } self.fire('onReady'); }, 60);
    this.timer = setInterval(function () { self.adv(); self.rep = self.t; }, 250);      // stepped reports like the real API
  }
  Player.prototype.fire = function (n, data) { var f = this.opts.events && this.opts.events[n]; if (f) f({ target: this, data: data }); };
  Player.prototype.adv = function () {
    var now = performance.now();
    if (this.state === 1 && !window.__mockStall) { this.t += (now - this.last) / 1000 * this.rate; if (this.t >= this.dur) { this.t = this.dur; this.rep = this.t; this.state = 0; this.last = now; this.fire('onStateChange', 0); return; } }
    this.last = now;
  };
  Player.prototype.playVideo = function () { this.adv(); if (this.state === 0) this.t = 0; this.state = 1; this.rep = this.t; this.fire('onStateChange', 1); };
  Player.prototype.pauseVideo = function () { this.adv(); this.state = 2; this.rep = this.t; this.fire('onStateChange', 2); };
  Player.prototype.seekTo = function (t) { this.adv(); this.t = t; this.rep = t; };
  Player.prototype.getCurrentTime = function () { return this.rep; };
  Player.prototype.getDuration = function () { return this.dur; };
  Player.prototype.getPlayerState = function () { return this.state; };
  Player.prototype.getPlaybackRate = function () { return this.rate; };
  Player.prototype.setPlaybackRate = function (r) { this.adv(); this.rate = r; this.fire('onPlaybackRateChange', r); };
  Player.prototype.getAvailablePlaybackRates = function () { return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]; };
  Player.prototype.getVideoData = function () { return { video_id: this.id, title: 'שיר בדיקה' }; };
  Player.prototype.destroy = function () { clearInterval(this.timer); };
  window.YT = { Player: Player, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } };
};

var SIZES = { phoneL: [800, 360], phoneP: [360, 780], tabletL: [1280, 800], tabletP: [800, 1280], smallL: [640, 360] };

(async function () {
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  var base = 'http://127.0.0.1:' + server.address().port + '/';
  var browser = await puppeteer.launch({
    executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
           '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--mute-audio', '--force-device-scale-factor=1']
  });
  var errors = [];
  async function newPage(size, opts) {
    opts = opts || {};
    var page = await browser.newPage();
    await page.setViewport({ width: size[0], height: size[1], deviceScaleFactor: opts.dpr || 1, hasTouch: true, isMobile: true });
    page.on('pageerror', function (e) { errors.push('pageerror: ' + e.message); });
    page.on('console', function (m) { if (m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.setRequestInterception(true);
    page.on('request', function (rq) { var u = rq.url(); if (u.indexOf(base) === 0 || u.indexOf('data:') === 0) rq.continue(); else rq.abort(); });
    if (opts.sim) await page.evaluateOnNewDocument(function () { window.name = 'kk-sim'; });
    else if (opts.mockYT !== false) await page.evaluateOnNewDocument(MOCK_YT, opts.dur || SONG_DUR);
    await page.goto(base, { waitUntil: 'load' });
    await page.evaluate(function () { return document.fonts.ready; });
    return page;
  }
  async function shot(page, name) { await page.screenshot({ path: path.join(OUT, name + '.png') }); }
  async function tap(page, sel) {
    var r = await page.evaluate(function (s) { var e = document.querySelector(s); if (!e) return null; var b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel);
    if (!r) throw new Error('no element ' + sel);
    await page.touchscreen.tap(r[0], r[1]);
  }
  function vis(page, sel) { return page.evaluate(function (s) { var e = document.querySelector(s); if (!e) return false; var b = e.getBoundingClientRect(); return !e.hidden && b.width > 0 && b.height > 0 && getComputedStyle(e).display !== 'none'; }, sel); }

  /* ------------------------------------------------ 1. home + library at every size */
  console.log('\n# layout at ' + Object.keys(SIZES).length + ' screen sizes');
  for (var key in SIZES) {
    var page = await newPage(SIZES[key]);
    var info = await page.evaluate(function () {
      function inView(e) { var b = e.getBoundingClientRect(); return b.left >= -1 && b.top >= -1 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 && b.width > 10; }
      var tiles = [].slice.call(document.querySelectorAll('.tile'));
      return { dir: document.documentElement.dir, title: document.getElementById('logo').textContent, tiles: tiles.length, tilesIn: tiles.every(inView),
               cta: inView(document.getElementById('home-cta')), keys: document.querySelectorAll('.hkey').length, keysIn: inView(document.getElementById('home-keys')),
               scrollW: document.documentElement.scrollWidth, w: innerWidth, small: tiles.concat([document.getElementById('home-cta')]).map(function (e) { return e.getBoundingClientRect().height; }) };
    });
    ok(key + ': home fits the screen, RTL, 3 tiles + start button + 8 keys', info.dir === 'rtl' && info.title === 'קלידי קסם' && info.tiles === 3 && info.tilesIn && info.cta && info.keys === 8 && info.keysIn && info.scrollW <= info.w, JSON.stringify(info.small.map(Math.round)));
    ok(key + ': touch targets are at least 44px tall', info.small.every(function (h) { return h >= 44; }));
    await sleep(1300); await shot(page, 'home-' + key);
    await tap(page, '.tile.t-songs');
    var lib = await page.evaluate(function () { return { songs: document.querySelectorAll('.song').length, levels: document.querySelectorAll('.level').length, visible: !document.getElementById('scr-songs').hidden }; });
    ok(key + ': library lists all songs in 5 levels', lib.visible && lib.songs === 21 && lib.levels === 5, lib.songs + ' songs');
    if (key === 'phoneL' || key === 'tabletL') await shot(page, 'songs-' + key);
    await page.close();
  }

  /* ------------------------------------------------ 2. learn mode */
  console.log('\n# learn mode (the song waits)');
  var p = await newPage(SIZES.phoneL);
  await tap(p, '#home-cta');
  await sleep(700);
  var st = await p.evaluate(function () {
    var g = KK.PS.ctl.game, hints = [].slice.call(document.querySelectorAll('.key.hint')).map(function (k) { return +k.getAttribute('data-m'); });
    return { song: KK.PS.ctl.song.id, practice: g.practice, hand: g.hand, hints: hints, first: g.groups[0].ev.map(function (e) { return e.midi; }), lo: KK.PS.kb.lo, hi: KK.PS.kb.hi,
             ctx: KK.Audio.ctx && KK.Audio.ctx.state, keyW: document.querySelector('.key.white').getBoundingClientRect().width };
  });
  ok('first tap on "start" opens the first song in wait mode, melody only', st.song === 'buns' && st.practice === 'learn' && st.hand === 'melody');
  ok('the next key is highlighted', st.hints.length === 1 && st.hints[0] === st.first[0], 'hint ' + st.hints + ', keyboard ' + st.lo + '-' + st.hi);
  ok('audio context is running after the first touch', st.ctx === 'running', st.ctx);
  ok('keys are big enough for a small finger', st.keyW >= 44, Math.round(st.keyW) + 'px');
  await sleep(1500);
  var held = await p.evaluate(function () { var g = KK.PS.ctl.game; return { pos: g.pos, t: g.groups[0].t, waiting: g.waiting }; });
  ok('time stops at the first note until it is played', held.waiting && Math.abs(held.pos - held.t) < 1e-6, 'pos ' + held.pos);
  // wrong keys: wobble, no progress; after three the nudge arrow appears
  var wrong = await p.evaluate(async function () {
    var g = KK.PS.ctl.game, kb = KK.PS.kb, bad = g.groups[0].ev[0].midi === 60 ? 62 : 60;
    for (var i = 0; i < 3; i++) { kb.extDown(bad); kb.extUp(bad); await new Promise(function (r) { setTimeout(r, 60); }); }
    return { gi: g.gi, wrong: g.wrong, nudge: document.querySelectorAll('.key.nudge').length };
  });
  ok('wrong keys do not advance the song; after 3 the helper arrow shows', wrong.gi === 0 && wrong.wrong === 3 && wrong.nudge === 1);
  await shot(p, 'learn-phoneL');
  // a real touch on the highlighted key
  await tap(p, '.key.hint');
  await sleep(150);
  var after = await p.evaluate(function () { return KK.PS.ctl.game.gi; });
  ok('touching the highlighted key advances', after === 1);
  var done = await p.evaluate(async function () {
    var g = KK.PS.ctl.game, kb = KK.PS.kb, guard = 0;
    while (g.state !== 'done' && guard++ < 2000) {
      var grp = g.groups[g.gi];
      if (grp) grp.ev.forEach(function (e) { if (e.state === 0) { kb.extDown(e.midi); kb.extUp(e.midi); } });
      await new Promise(function (r) { setTimeout(r, 25); });
    }
    await new Promise(function (r) { setTimeout(r, 300); });
    return { state: g.state, stars: KK.Store.progress.buns, result: !document.getElementById('p-result').hidden, title: document.getElementById('r-title').textContent,
             starsOn: document.querySelectorAll('#r-stars i.on').length };
  });
  ok('finishing the song shows the result and saves stars', done.state === 'done' && done.result && done.stars >= 1 && done.starsOn === done.stars, done.stars + ' stars, "' + done.title + '"');
  await shot(p, 'result-phoneL');

  /* ------------------------------------------------ 3. mode sheet → play in tempo */
  console.log('\n# play in tempo (count-in, scoring, stars)');
  await tap(p, '#r-again'); await sleep(200);
  await tap(p, '#s-chip'); await sleep(150);
  ok('the "how to play" sheet opens inside the play column', await vis(p, '#p-sheet'));
  await shot(p, 'sheet-phoneL');
  await tap(p, '#pick-practice [data-v="play"]'); await tap(p, '#pick-speed [data-v="1"]'); await tap(p, '#pick-go');
  await sleep(300);
  var cnt = await p.evaluate(function () { var g = KK.PS.ctl.game; return { state: g.state, pos: g.pos, count: !document.getElementById('p-count').hidden, n: document.getElementById('p-count').textContent, pause: !document.getElementById('s-pause').hidden }; });
  ok('a count-in runs before the first note', cnt.state === 'count' && cnt.pos < 0 && cnt.count, 'shows "' + cnt.n + '"');
  await shot(p, 'countin-phoneL');
  await tap(p, '#p-ctl [data-act="spd"][data-v="-10"]'); await tap(p, '#p-ctl [data-act="spd"][data-v="-10"]'); await sleep(80);
  var sp = await p.evaluate(function () { var c = KK.PS.ctl, r = document.getElementById('p-ctl').getBoundingClientRect(), b = document.getElementById('s-spd').getBoundingClientRect(); return { ctl: c.speed, game: c.game.speed, label: document.getElementById('s-spd').textContent, saved: KK.Store.settings.speed, inside: b.left >= 0 && b.right <= innerWidth && r.right <= innerWidth + 1 && r.left >= -1 }; });
  ok('the speed buttons slow the running song down (100% → 80%), show it and remember it', sp.ctl === 0.8 && sp.game === 0.8 && /80%/.test(sp.label) && sp.saved === 0.8 && sp.inside, JSON.stringify(sp));
  for (var si = 0; si < 8; si++) await tap(p, '#p-ctl [data-act="spd"][data-v="-10"]');
  var sp2 = await p.evaluate(function () { return KK.PS.ctl.game.speed; });
  ok('the speed stops at 30%', sp2 === 0.3, String(sp2));
  await tap(p, '#p-ctl [data-act="spd"][data-v="10"]'); await p.evaluate(function () { KK.PS.ctl.setSpeed(1); });
  // pause / resume
  await tap(p, '#s-pause'); await sleep(250);
  var pz = await p.evaluate(function () { var g = KK.PS.ctl.game, a = g.pos; return new Promise(function (r) { setTimeout(function () { r({ paused: g.isPaused(), moved: g.pos !== a }); }, 300); }); });
  ok('pause freezes the song', pz.paused && !pz.moved);
  await tap(p, '#s-pause');
  var res = await p.evaluate(async function () {
    var g = KK.PS.ctl.game, kb = KK.PS.kb;
    // a robot that plays 13 of the 17 notes on time (→ 76% → two stars)
    var skip = { 3: 1, 7: 1, 11: 1, 15: 1 };
    await new Promise(function (resolve) {
      (function step() {
        if (g.state === 'done') return resolve();
        g.vis.forEach(function (e, i) { if (e.state === 0 && !skip[i] && e.t <= g.pos + 0.02) { kb.extDown(e.midi); kb.extUp(e.midi); } });
        requestAnimationFrame(step);
      })();
    });
    await new Promise(function (r) { setTimeout(r, 300); });
    return { score: g.score, hud: document.getElementById('p-score').textContent, hudOn: !document.getElementById('p-hud').hidden, rs: document.getElementById('r-score').textContent, rec: KK.Store.scores.buns, bestStreak: g.best,
             hits: g.hits, misses: g.misses, total: g.total, starsOn: document.querySelectorAll('#r-stars i.on').length, saved: KK.Store.progress.buns, sub: document.getElementById('r-sub').textContent };
  });
  ok('every note is judged exactly once', res.hits + res.misses === res.total && res.hits === res.total - 4, res.hits + ' hit, ' + res.misses + ' missed of ' + res.total);
  ok('76% on time gives two stars; a worse replay does not lower the saved best', res.starsOn === 2 && res.saved >= 2, res.sub);
  ok('points: every hit scores, the live counter follows, the result shows the score and a new record is saved', res.score >= 13 * 50 && res.hud === KK_fmt(res.score) && res.hudOn && res.rs.indexOf(KK_fmt(res.score)) >= 0 && /שיא חדש/.test(res.rs) && res.rec === res.score, res.score + ' points, streak ' + res.bestStreak + ' | ' + res.rs);
  var thr = await p.evaluate(function () { var f = KK.SongGame.starsFor; return [f(0.49), f(0.5), f(0.74), f(0.75), f(0.91), f(0.92)].join(','); });
  ok('star thresholds 49/50/74/75/91/92% → 0/1/1/2/2/3', thr === '0,1,1,2,2,3', thr);

  /* ------------------------------------------------ 4. watch mode + chords hand */
  console.log('\n# watch mode and accompaniment hand');
  await p.evaluate(function () { var c = KK.PS.ctl; c.practice = 'watch'; c.hand = 'both'; c.speed = 1; c.start(); });
  await sleep(2600);
  var w = await p.evaluate(function () { var g = KK.PS.ctl.game; return { lit: document.querySelectorAll('.key.lit').length, played: g.vis.filter(function (e) { return e.state === 1; }).length, lo: KK.PS.kb.lo, hi: KK.PS.kb.hi, left: g.vis.filter(function (e) { return e.hand === 'L'; }).length }; });
  ok('watch mode plays by itself and lights the keys', w.played >= 2 && w.lit >= 1, w.played + ' notes so far');
  ok('two-hands mode adds left-hand blocks and widens the keyboard', w.left > 0 && w.lo <= 48 && w.hi >= 64, w.lo + '-' + w.hi);
  await shot(p, 'watch-both-phoneL');
  await p.evaluate(function () { return new Promise(function (r) { (function t() { if (KK.PS.ctl.game.state === 'done') r(); else setTimeout(t, 100); })(); }); });
  var wd = await p.evaluate(function () { return { t: document.getElementById('r-title').textContent, next: document.getElementById('r-next').textContent }; });
  ok('after watching, the app offers "now me"', wd.t === 'עכשיו תורך!' && wd.next === 'עכשיו אני');
  await tap(p, '#r-next'); await sleep(200);
  ok('"now me" switches to wait mode', await p.evaluate(function () { return KK.PS.ctl.game.practice === 'learn'; }));

  console.log('\n# metronome');
  await tap(p, '#s-metro'); await sleep(150);
  ok('the metronome button in the bar switches it on', await p.evaluate(function () { return KK.Store.settings.metro === true && document.getElementById('s-metro').classList.contains('on'); }));
  var me = await p.evaluate(async function () {
    var calls = [], orig = KK.Audio.click; KK.Audio.click = function (acc, vol) { calls.push([!!acc, vol]); return orig.apply(this, arguments); };
    var c = KK.PS.ctl, st = KK.Store.settings, out = {};
    st.metroVol = 0.4;
    c.practice = 'learn'; c.start(); await new Promise(function (r) { setTimeout(r, 1200); }); out.learn = calls.length;
    calls.length = 0; c.practice = 'watch'; c.hand = 'melody'; c.speed = 1; c.start();
    await new Promise(function (r) { (function t() { if (c.game.state === 'done') r(); else setTimeout(t, 100); })(); });
    out.ticks = calls.length; out.accents = calls.filter(function (x) { return x[0]; }).length; out.vols = calls.every(function (x) { return x[1] === 0.4; });
    st.metro = false; calls.length = 0; c.start(); await new Promise(function (r) { setTimeout(r, 2500); }); out.off = calls.length;
    c.act('sheet'); st.metro = true; c.syncSheet();
    out.sheet = document.getElementById('pick-metro').classList.contains('on') && document.getElementById('pick-mvol').value === '40' && document.getElementById('pick-mvol-v').textContent === '40%';
    var sl = document.getElementById('pick-mvol'); sl.value = 85; sl.oninput.call(sl); out.vol = st.metroVol;
    st.metro = false; c.back(); c.practice = 'learn'; c.start();
    KK.Audio.click = orig; return out;
  });
  ok('metronome: ticks in wait mode too; in tempo modes one tick per beat, the bar accented, at the chosen volume', me.learn >= 1 && me.ticks >= 16 && me.ticks <= 18 && me.accents >= 4 && me.accents <= 5 && me.vols, JSON.stringify(me));
  ok('metronome off gives no ticks; the sheet shows the switch and the volume slider changes the volume', me.off === 0 && me.sheet && me.vol === 0.85);

  /* ------------------------------------------------ 5. back button, multi-touch, stuck notes */
  console.log('\n# input robustness and navigation');
  var mt = await p.evaluate(async function () {
    var el = document.getElementById('keys'), kb = KK.PS.kb, keys = [].slice.call(el.querySelectorAll('.key.white')).slice(0, 5), downs = 0;
    var oldDown = kb.h.down; kb.h.down = function (m) { downs++; oldDown(m); };
    function ev(type, id, k) { var b = k.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(type, { pointerId: id, bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height * 0.8, pointerType: 'touch', isPrimary: id === 1 })); }
    keys.forEach(function (k, i) { ev('pointerdown', i + 1, k); });
    var five = el.querySelectorAll('.key.down').length;
    keys.forEach(function (k, i) { ev(i % 2 ? 'pointercancel' : 'pointerup', i + 1, k); });
    // fuzz: random down / move / up / cancel
    var all = [].slice.call(el.querySelectorAll('.key')), types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
    for (var n = 0; n < 300; n++) ev(types[Math.floor(Math.random() * 4)], 1 + Math.floor(Math.random() * 6), all[Math.floor(Math.random() * all.length)]);
    for (var id = 1; id <= 6; id++) ev('pointerup', id, all[0]);
    kb.h.down = oldDown;
    return { five: five, downs: downs, stuck: el.querySelectorAll('.key.down').length, cnt: Object.keys(kb.cnt).length };
  });
  ok('five fingers at once give five notes', mt.five === 5);
  ok('after 300 random touch events no key is left stuck', mt.stuck === 0 && mt.cnt === 0);
  var nav = await p.evaluate(function () {
    var out = [];
    KK.PS.ctl.act('sheet'); out.push(KK.onBack() && document.getElementById('p-sheet').hidden && KK.App.screen === 'play');   // 1. closes the sheet
    out.push(KK.onBack() && KK.App.screen !== 'play');                                                                    // 2. leaves the song
    var s = KK.App.screen; if (s !== 'home') KK.onBack();
    out.push(KK.App.screen === 'home'); out.push(KK.onBack() === false);                                                   // 3. home → exit
    return out;
  });
  ok('back: closes sheet → leaves song → home → exits the app', nav.every(Boolean), nav.join(','));
  var stars = await p.evaluate(function () { return { home: document.getElementById('home-stars').textContent, total: KK.Store.totalStars(), cta: document.getElementById('home-cta-s').textContent }; });
  ok('home star counter equals the saved stars and points at the next song', +stars.home === stars.total && stars.total >= 2 && /מרים/.test(stars.cta), stars.home + ' ★, next: ' + stars.cta);
  await p.reload({ waitUntil: 'load' });
  ok('stars survive a restart', await p.evaluate(function () { return KK.Store.totalStars() >= 2 && document.getElementById('home-stars').textContent !== '0'; }));

  /* ------------------------------------------------ 6. free play */
  await tap(p, '.tile.t-free'); await sleep(300);
  var fp = await p.evaluate(function () { KK.PS.kb.extDown(64); return new Promise(function (r) { setTimeout(function () { var n = KK.PS.ctl.notes.length, down = document.querySelectorAll('.key.down').length; KK.PS.kb.extUp(64); r({ n: n, whites: KK.PS.kb.nWhite, down: down }); }, 250); }); });
  ok('free play: keys sound and leave rising blocks', fp.n === 1 && fp.whites >= 8 && fp.down === 1, JSON.stringify(fp));
  var fm = await p.evaluate(async function () {
    var n = 0, orig = KK.Audio.click; KK.Audio.click = function () { n++; return orig.apply(this, arguments); };
    KK.Store.settings.freeBpm = 120; KK.PS.ctl.syncMetro(); KK.PS.ctl.act('metro'); await new Promise(function (r) { setTimeout(r, 2100); });
    var on = KK.Audio.metroOn(), ticks = n, lbl = document.getElementById('f-bpm').textContent, slider = !document.getElementById('f-mvol').hidden;
    KK.PS.ctl.act('bpm', '5'); var bpm = KK.Store.settings.freeBpm;
    KK.PS.ctl.act('metro'); n = 0; await new Promise(function (r) { setTimeout(r, 700); });
    KK.Audio.click = orig; return { on: on, ticks: ticks, after: n, bpm: bpm, lbl: lbl, slider: slider, off: !KK.Audio.metroOn() };
  });
  ok('free play metronome: steady ticks at the chosen tempo, tempo buttons, volume slider, stops when switched off', fm.on && fm.ticks >= 4 && fm.ticks <= 6 && fm.after === 0 && fm.bpm === 125 && fm.off && fm.slider && fm.lbl === '120', JSON.stringify(fm));
  await p.evaluate(function () { [60, 64, 67].forEach(function (m) { KK.PS.kb.extDown(m); }); });
  await sleep(500); await shot(p, 'free-phoneL');
  await p.evaluate(function () { [60, 64, 67].forEach(function (m) { KK.PS.kb.extUp(m); }); });
  await p.close();

  /* ------------------------------------------------ 7. advanced piece on a tablet */
  var tp = await newPage(SIZES.tabletL);
  await tp.evaluate(function () { KK.Store.settings.practice = 'watch'; KK.Store.settings.hand = 'both'; KK.Store.settings.speed = 1; KK.App.openSong(KK.songById('prelude'), 'songs'); });
  await sleep(6500);
  var adv = await tp.evaluate(function () { var kb = KK.PS.kb; return { whites: kb.nWhite, w: document.querySelector('.key.white').getBoundingClientRect().width, rollH: document.getElementById('roll').clientHeight, played: KK.PS.ctl.game.vis.filter(function (e) { return e.state === 1; }).length }; });
  ok('level 5 (Bach prelude, two hands) runs on a tablet with playable keys', adv.whites >= 20 && adv.w >= 40 && adv.played > 10 && adv.rollH > 250, adv.whites + ' white keys of ' + Math.round(adv.w) + 'px, roll ' + adv.rollH + 'px, ' + adv.played + ' notes played');
  await shot(tp, 'prelude-tabletL');
  await tp.close();

  /* ------------------------------------------------ 8. YouTube: links, errors, live listening, replay */
  console.log('\n# YouTube mode (mock player + real analysis of the fake microphone)');
  for (var k2 of ['phoneL', 'phoneP', 'tabletL', 'tabletP', 'smallL']) {
    var yp = await newPage(SIZES[k2]);
    await yp.evaluate(function () { KK.App.openYT('dQw4w9WgXcQ', ''); });
    await sleep(500);
    var comp = await yp.evaluate(function () {
      var f = document.getElementById('yt-frame'), b = f.getBoundingClientRect(), top = true;
      for (var i = 1; i <= 3; i++) for (var j = 1; j <= 3; j++) { var e = document.elementFromPoint(b.left + b.width * i / 4, b.top + b.height * j / 4); if (e !== f) top = false; }
      var keys = document.getElementById('keys').getBoundingClientRect(), roll = document.getElementById('roll').getBoundingClientRect();
      return { w: b.width, h: b.height, inView: b.left >= 0 && b.top >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, top: top, ref: f.getAttribute('referrerpolicy'), src: f.src,
               keysIn: keys.bottom <= innerHeight + 0.5 && keys.width > 150, rollH: roll.height, keyW: document.querySelector('.key.white').getBoundingClientRect().width,
               modeIn: document.getElementById('yt-mode').getBoundingClientRect().bottom <= innerHeight + 0.5 };
    });
    ok(k2 + ': player is ≥200×200, fully visible, nothing on top of it', comp.w >= 200 && comp.h >= 200 && comp.inView && comp.top, Math.round(comp.w) + '×' + Math.round(comp.h));
    ok(k2 + ': keyboard, roll and listen/play buttons all fit', comp.keysIn && comp.rollH >= 60 && comp.modeIn && comp.keyW >= 30, 'roll ' + Math.round(comp.rollH) + 'px, key ' + Math.round(comp.keyW) + 'px');
    if (k2 === 'phoneL') ok('embed URL: enablejsapi, playsinline, origin, and a referrer policy that identifies the app', /enablejsapi=1/.test(comp.src) && /playsinline=1/.test(comp.src) && /origin=http/.test(comp.src) && comp.ref === 'strict-origin-when-cross-origin');
    await shot(yp, 'yt-idle-' + k2);
    await yp.close();
  }

  var y = await newPage(SIZES.tabletL);
  await tap(y, '.tile.t-yt'); await sleep(200);
  await tap(y, '#yt-open'); await sleep(100);
  ok('empty link → Hebrew guidance, no player', await vis(y, '#yt-err') && await y.evaluate(function () { return KK.App.screen === 'yt'; }));
  await y.type('#yt-url', 'https://example.com/video');
  await tap(y, '#yt-open'); await sleep(100);
  ok('non-YouTube link → Hebrew error, no player', await vis(y, '#yt-err') && await y.evaluate(function () { return KK.App.screen === 'yt'; }));
  await shot(y, 'yt-link-error-tabletL');
  await y.evaluate(function () { document.getElementById('yt-url').value = ''; });
  await y.type('#yt-url', 'תראו https://youtu.be/dQw4w9WgXcQ?si=abc123 איזה שיר');
  await tap(y, '#yt-open'); await sleep(600);
  var open = await y.evaluate(function () { var c = KK.PS.ctl; return { screen: KK.App.screen, id: c.id, ready: c.ready, mode: c.mode, title: c.title, status: document.getElementById('yt-status').textContent, ask: document.getElementById('yt-mode').classList.contains('ask'), mic: KK.Listener.active }; });
  ok('a link inside free text opens the player; nothing is recorded yet', open.screen === 'play' && open.id === 'dQw4w9WgXcQ' && open.ready && open.mode === 'idle' && !open.mic, open.status);
  ok('the video title is picked up and the listen button invites a tap', open.title === 'שיר בדיקה' && open.ask);

  await tap(y, '#yt-mode [data-v="live"]'); await sleep(200);
  ok('first listen shows the microphone explainer before any permission prompt', await vis(y, '#p-mic') && !(await y.evaluate(function () { return KK.Listener.active; })));
  var over = await y.evaluate(function () { var f = document.getElementById('yt-frame').getBoundingClientRect(), m = document.getElementById('p-mic').getBoundingClientRect(); return !(m.left < f.right && m.right > f.left && m.top < f.bottom && m.bottom > f.top); });
  ok('the explainer does not cover the video', over);
  await shot(y, 'yt-mic-explainer-tabletL');
  await tap(y, '#mic-yes');
  await sleep(1500);
  var live = await y.evaluate(function () { var c = KK.PS.ctl, L = KK.Listener; return { mode: c.mode, mic: L.active, playing: window.__mockPlayer.state === 1, muted: KK.Audio.muted, ec: L.info.ec, ns: L.info.ns, agc: L.info.agc, sr: L.info.sampleRate }; });
  ok('listening starts the video, opens the mic and mutes the app synth', live.mode === 'live' && live.mic && live.playing && live.muted);
  ok('mic processing (echo cancel / noise suppress / AGC) is off', live.ec === false && live.ns === false && live.agc === false, live.sr + ' Hz');
  await sleep(4500);
  var mid = await y.evaluate(function () { var c = KK.PS.ctl; return { chord: document.getElementById('yt-chord').textContent, he: document.getElementById('yt-chord-he').textContent, hist: c.hist.length, glow: document.querySelectorAll('.key.glow').length, bpm: document.getElementById('yt-bpm').textContent, cov: c.tl.coverage(), lv: c.micLv }; });
  ok('live: a chord name is on screen, keys glow, blocks rise', /^[A-G]/.test(mid.chord) && mid.hist >= 1 && mid.glow >= 1, mid.chord + ' / ' + mid.he + ', ' + mid.glow + ' keys glowing');
  await shot(y, 'yt-live-tabletL');
  await y.evaluate(function () { return new Promise(function (r) { (function t() { if (KK.PS.ctl.mode !== 'live') r(); else setTimeout(t, 200); })(); }); });
  var fin = await y.evaluate(function () {
    var c = KK.PS.ctl, seg = c.tl.segments(0.45);
    return { mode: c.mode, mic: KK.Listener.active, muted: KK.Audio.muted, cov: c.tl.coverage(), bpm: c.bpm, segs: seg.map(function (s) { return KK.Music.detSymbol(s.idx, 0) + '@' + s.t0.toFixed(1); }),
             saved: !!KK.Store.loadVideo(c.id), size: JSON.stringify(KK.Store.loadVideo(c.id)).length, list: KK.Store.videos()[0], notes: c.tl.notes(0.15).length };
  });
  ok('when the video ends the mic closes and the app switches to play-along', fin.mode === 'play' && !fin.mic && !fin.muted);
  var names = fin.segs.map(function (s) { return s.split('@')[0]; }).join(' ');
  ok('a real listen counts as learned (coverage ≥ 60%)', fin.cov >= 0.6, Math.round(fin.cov * 100) + '%');
  ok('the detected chords are the song that was played (C G Am F ×2)', /C G Am F C G Am F/.test(names), names + '  cov ' + Math.round(fin.cov * 100) + '%');
  var bpmN = fin.bpm; while (bpmN > 0 && bpmN < 90) bpmN *= 2; while (bpmN > 180) bpmN /= 2;
  ok('tempo is detected (120 bpm ± 5%, octave-normalised)', Math.abs(bpmN - 120) <= 6, fin.bpm.toFixed(1));
  ok('the timeline is stored, small, and listed under "my songs"', fin.saved && fin.size < 3000 && fin.list && fin.list.id === 'dQw4w9WgXcQ' && fin.list.cov > 60, fin.size + ' chars, ' + (fin.list && fin.list.cov) + '%');

  // replay with falling blocks, at every level
  await y.evaluate(function () { window.__mockPlayer.seekTo(0); window.__mockPlayer.playVideo(); });
  await sleep(1100);
  var rp = await y.evaluate(function () {
    window.__mockPlayer.adv(); var c = KK.PS.ctl, tv = c.now(), ahead = c.evs.filter(function (e) { return e.t > tv && e.t < tv + 4; }).length;
    return { tv: tv, real: window.__mockPlayer.t, evs: c.evs.length, ahead: ahead, chord: document.getElementById('yt-chord').textContent, next: document.getElementById('yt-next').textContent, hint: [].slice.call(document.querySelectorAll('.key.hint')).map(function (k) { return +k.getAttribute('data-m'); }), lo: KK.PS.kb.lo, hi: KK.PS.kb.hi };
  });
  ok('replay: blocks are queued ahead of time and the clock follows the video (±0.15 s)', rp.ahead >= 1 && Math.abs(rp.tv - rp.real) < 0.15, 'clock ' + rp.tv.toFixed(2) + ' vs ' + rp.real.toFixed(2));
  ok('replay (easy): current chord C shown, next is G, the root key is highlighted', rp.chord === 'C' && rp.next === 'G' && rp.hint.length === 1 && rp.hint[0] === 60, rp.chord + ' → ' + rp.next);
  await shot(y, 'yt-play-easy-tabletL');
  var hitT = await y.evaluate(async function () {
    // a block for chord #2 (G) must reach the hit line when the video reaches it
    var c = KK.PS.ctl, t0 = c.now(), seg = c.segs.filter(function (x) { return x.t0 > t0 + 0.4; })[0];
    await new Promise(function (r) { (function t() { if (c.now() >= seg.t0) r(); else requestAnimationFrame(t); })(); });
    window.__mockPlayer.adv(); return { at: window.__mockPlayer.t, want: seg.t0 };
  });
  ok('the block reaches the hit line in sync with the video (±0.15 s)', Math.abs(hitT.at - hitT.want) < 0.15, hitT.at.toFixed(2) + ' vs ' + hitT.want.toFixed(2));
  for (var lv of ['mid', 'pro', 'mel']) {
    await tap(y, '#yt-level [data-v="' + lv + '"]'); await sleep(1200);
    var L2 = await y.evaluate(function () { var c = KK.PS.ctl; return { lo: KK.PS.kb.lo, hi: KK.PS.kb.hi, evs: c.evs.length, hands: c.evs.reduce(function (a, e) { a[e.hand] = 1; return a; }, {}), per: c.segs.length ? c.evs.length / c.segs.length : 0 }; });
    if (lv === 'mid') ok('level "chord": three keys per chord, inside one octave', L2.per >= 3 && L2.lo === 60 && L2.hi <= 72, L2.lo + '-' + L2.hi);
    if (lv === 'pro') { ok('level "advanced": left-hand bass + right-hand chord', L2.hands.L && L2.hands.R && L2.lo === 48, L2.lo + '-' + L2.hi); await shot(y, 'yt-play-pro-tabletL'); }
    if (lv === 'mel') { ok('level "melody": single detected notes are queued', L2.evs >= 1, L2.evs + ' notes'); await shot(y, 'yt-play-mel-tabletL'); }
  }
  // listen again to a part; while the video stalls (ad / buffering) nothing may be written
  await tap(y, '#yt-mode [data-v="live"]'); await sleep(1200);
  var stall = await y.evaluate(async function () {
    var c = KK.PS.ctl, live = c.mode === 'live' && KK.Listener.active; window.__mockStall = true;
    await new Promise(function (r) { setTimeout(r, 1900); }); var rev = c.tl.rev;
    await new Promise(function (r) { setTimeout(r, 1200); }); var same = c.tl.rev === rev; window.__mockStall = false;
    return { live: live, same: same, stalled: c.stalled() };
  });
  ok('listening again needs no second explainer; while the video stalls nothing is written', stall.live && stall.same, JSON.stringify(stall));
  await tap(y, '#yt-mode [data-v="play"]'); await sleep(200);
  ok('"play along" stops the microphone', await y.evaluate(function () { return KK.PS.ctl.mode === 'play' && !KK.Listener.active && !KK.Audio.muted; }));
  await y.evaluate(function () { window.__mockPlayer.setPlaybackRate(1); });
  // the song's chord sheet
  await tap(y, '#yt-level [data-v="mid"]'); await sleep(300);
  await tap(y, '#yt-chords-btn'); await sleep(250);
  var cs = await y.evaluate(function () { var cards = [].slice.call(document.querySelectorAll('.ccard')); cards[0].click();
    var f = document.getElementById('yt-frame').getBoundingClientRect(), o = document.getElementById('p-chords').getBoundingClientRect();
    return { open: !document.getElementById('p-chords').hidden, names: cards.map(function (c) { return c.querySelector('b').textContent; }).join(' '), keys: cards[0].querySelectorAll('rect[fill="#b56bff"], rect[fill="#d7b5ff"], rect[fill="#9a5ce6"]').length,
             order: document.getElementById('chords-order').textContent.replace(/\s+/g, ' '), clear: !(o.left < f.right && o.right > f.left && o.top < f.bottom && o.bottom > f.top), back: KK.onBack(), closed: document.getElementById('p-chords').hidden, still: KK.App.screen === 'play' }; });
  ok('chord sheet: the song\'s four chords with the keys to press, in order; it never covers the video; back closes it', cs.open && cs.names === 'C G Am F' && cs.keys === 3 && /C → G → Am → F/.test(cs.order) && cs.clear && cs.back && cs.closed && cs.still, cs.names + ' | ' + cs.order.slice(0, 40));
  await tap(y, '#yt-chords-btn'); await sleep(250); await shot(y, 'yt-chords-tabletL'); await y.evaluate(function () { KK.onBack(); });
  // speed
  await tap(y, '#yt-rate'); await sleep(200);
  var rate = await y.evaluate(function () { return { r: window.__mockPlayer.rate, label: document.getElementById('yt-rate').textContent }; });
  ok('the speed button changes the real playback rate', rate.r === 1.5 && /1\.5/.test(rate.label), rate.label);
  // app goes to background
  var bg = await y.evaluate(function () { KK.onPause(); return { state: window.__mockPlayer.state, mic: KK.Listener.active }; });
  ok('going to the background pauses the video and closes the mic', bg.state === 2 && !bg.mic);
  // leave and come back through "my songs"
  await y.evaluate(function () { KK.onBack(); }); await sleep(200);
  var back = await y.evaluate(function () { return { screen: KK.App.screen, vids: document.querySelectorAll('.vid').length, txt: (document.querySelector('.vc') || {}).textContent, frame: !!document.getElementById('yt-frame') }; });
  ok('back returns to the link screen, the player is removed, the song is listed', back.screen === 'yt' && back.vids === 1 && !back.frame, back.txt);
  await shot(y, 'yt-list-tabletL');
  await tap(y, '.vid'); await sleep(700);
  var again = await y.evaluate(function () { var c = KK.PS.ctl; return { mode: c.mode, cov: c.tl ? c.tl.coverage() : 0, status: document.getElementById('yt-status').textContent }; });
  ok('re-opening a learned song goes straight to play-along with its blocks', again.mode === 'play' && again.cov > 0.6, again.status);
  // share intent from the YouTube app while a song is open
  await y.evaluate(function () { KK.onShare('Watch this https://www.youtube.com/watch?v=aaaaaaaaaaa&t=10s'); }); await sleep(500);
  ok('a shared link opens that video exactly once', await y.evaluate(function () { return KK.PS.ctl.id === 'aaaaaaaaaaa' && document.querySelectorAll('#yt-frame').length === 1; }));
  await y.close();

  // headphones / silence: the app must not claim it learned the song
  var q = await newPage(SIZES.phoneL);
  await q.evaluate(function () { KK.App.openYT('ddddddddddd', ''); });
  await sleep(400);
  var sil = await q.evaluate(async function () {
    var c = KK.PS.ctl; window.__mockPlayer.playVideo(); c.poll(true); c.setMode('live');
    for (var i = 0; i < 40; i++) { c.onFrame({ t: performance.now() / 1000, idx: -1, ext: 0, conf: 0, mel: -1, keys: new Float32Array(128), energy: 0.0003, beat: false, bpm: 0, bpmConf: 0 }); await new Promise(function (r) { setTimeout(r, 50); }); }
    for (i = 0; i < 20; i++) { c.onFrame({ t: performance.now() / 1000, idx: 3, ext: 0, conf: 0.58, mel: 70, keys: new Float32Array(128), energy: 0.003, beat: false, bpm: 0, bpmConf: 0 }); await new Promise(function (r) { setTimeout(r, 50); }); }
    var hint = document.getElementById('yt-status').textContent;
    c.finishLive();
    return { cov: c.tl.coverage(), segs: c.tl.segments().length, notes: c.tl.notes().length, hint: hint, status: document.getElementById('yt-status').textContent, mode: c.mode };
  });
  ok('silence or faint noise (headphones) is not stored as music and not reported as "learned"', sil.cov === 0 && sil.segs === 0 && sil.notes === 0 && /לא הצלחתי לשמוע/.test(sil.status), sil.status.slice(0, 40));
  // double tap on "listen" must open one microphone stream only
  await q.evaluate(function () { KK.Store.settings.micOk = true; });
  var dbl = await q.evaluate(async function () {
    var n = 0, orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = function (c) { n++; return orig(c); };
    var c = KK.PS.ctl; c.startLive(); c.startLive(); KK.Listener.start(function () {});
    await new Promise(function (r) { setTimeout(r, 1500); });
    var live = c.mode === 'live'; KK.onBack();
    await new Promise(function (r) { setTimeout(r, 300); });
    return { calls: n, live: live, active: KK.Listener.active, pending: KK.Listener.pending };
  });
  ok('a double tap on "listen" opens the microphone once, and leaving closes it', dbl.calls === 1 && dbl.live && !dbl.active && !dbl.pending, JSON.stringify(dbl));
  await q.close();

  // error states
  for (var code of [150, 100, 153]) {
    var ep = await newPage(SIZES.phoneL);
    await ep.evaluate(function (c) { window.__mockError = c; KK.App.openYT('bbbbbbbbbbb', ''); }, code);
    await sleep(400);
    var em = await ep.evaluate(function () { var m = document.getElementById('yt-msg'); return { shown: !m.hidden, text: m.textContent, btns: m.querySelectorAll('button').length, nav: KK.onBack() }; });
    ok('player error ' + code + ' → Hebrew message with an action, app stays navigable', em.shown && /[א-ת]/.test(em.text) && em.btns >= 2 && em.nav, em.text.slice(0, 48));
    if (code === 150) { await ep.evaluate(function () { window.__mockError = 150; KK.App.openYT('bbbbbbbbbbb', ''); }); await sleep(400); await shot(ep, 'yt-error-phoneL'); }
    await ep.close();
  }
  // no network: the real loader, with YouTube unreachable
  var np = await newPage(SIZES.phoneL, { mockYT: false });
  await np.evaluate(function () { KK.App.openYT('ccccccccccc', ''); });
  await sleep(1500);
  var ne = await np.evaluate(function () { var m = document.getElementById('yt-msg'); return { shown: !m.hidden, text: m.textContent, retry: !!m.querySelector('[data-act="ytretry"]') }; });
  ok('YouTube unreachable → "no connection" message with a retry button', ne.shown && ne.retry, ne.text.slice(0, 40));
  await np.close();

  // the in-chat simulator: no YouTube, no microphone → an example song analysed directly
  console.log('\n# simulator (example song instead of YouTube + microphone)');
  var d = await newPage(SIZES.tabletL, { sim: true });
  await tap(d, '.tile.t-yt'); await sleep(250);
  ok('simulator: the YouTube screen offers the example song', await vis(d, '#yt-demo'));
  await tap(d, '#yt-demo-go'); await sleep(900);
  var d0 = await d.evaluate(function () { var c = KK.PS.ctl; return { demo: c.demo, ready: c.ready, dur: c.dur, title: c.title, box: document.getElementById('yt-frame').getBoundingClientRect().height, gum: 0 }; });
  ok('simulator: the example player is ready (no network, no iframe)', d0.demo && d0.ready && d0.dur > 20 && d0.box >= 200, d0.title + ', ' + d0.dur.toFixed(1) + ' s');
  await d.evaluate(function () { window.__gum = 0; var o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = function (c) { window.__gum++; return o(c); }; });
  await tap(d, '#yt-mode [data-v="live"]'); await sleep(5000);
  var d1 = await d.evaluate(function () { var c = KK.PS.ctl; return { mode: c.mode, gum: window.__gum, playing: c.player.getPlayerState() === 1, chord: document.getElementById('yt-chord').textContent, explainer: !document.getElementById('p-mic').hidden, glow: document.querySelectorAll('.key.glow').length }; });
  ok('simulator: "listen" analyses the song directly, without asking for a microphone', d1.mode === 'live' && d1.gum === 0 && d1.playing && !d1.explainer && /^[A-G]/.test(d1.chord), 'chord now: ' + d1.chord);
  await shot(d, 'sim-live-tabletL');
  await d.evaluate(function () { return new Promise(function (r) { (function t() { if (KK.PS.ctl.mode !== 'live') r(); else setTimeout(t, 200); })(); }); });
  var d2 = await d.evaluate(function () { var c = KK.PS.ctl; return { cov: c.tl.coverage(), segs: c.tl.segments(0.45).map(function (s) { return KK.Music.detSymbol(s.idx, 0); }).join(' '), notes: c.tl.notes(0.15).length, bpm: c.bpm, status: document.getElementById('yt-status').textContent }; });
  var want = 'D A Bm F♯m G D G A D A Bm F♯m G D G A D'.split(' '), got = d2.segs.split(' '), dp = [];
  for (var i2 = 0; i2 <= got.length; i2++) { dp.push([i2]); for (var j2 = 1; j2 <= want.length; j2++) dp[i2][j2] = i2 === 0 ? j2 : Math.min(dp[i2 - 1][j2] + 1, dp[i2][j2 - 1] + 1, dp[i2 - 1][j2 - 1] + (got[i2 - 1] === want[j2 - 1] ? 0 : 1)); }
  ok('simulator: the canon chords are really detected (D A Bm F♯m G D G A …, at most 3 slips of 17)', dp[got.length][want.length] <= 3 && d2.cov > 0.6, d2.segs + '  | bpm ' + d2.bpm.toFixed(0) + ', cov ' + Math.round(d2.cov * 100) + '%');
  await d.evaluate(function () { var p = KK.PS.ctl.player; p.seekTo(0); p.playVideo(); });
  await sleep(1800);
  var d3 = await d.evaluate(async function () {
    var c = KK.PS.ctl, kb = KK.PS.kb, t0 = c.score;
    for (var n = 0; n < 40; n++) { var h = document.querySelector('.key.hint'); if (h) { var m = +h.getAttribute('data-m'); kb.extDown(m); kb.extUp(m); } await new Promise(function (r) { setTimeout(r, 120); }); }
    return { ahead: c.evs.length, score: c.score - t0, hud: !document.getElementById('p-hud').hidden, shown: document.getElementById('p-score').textContent };
  });
  ok('simulator: on replay the blocks fall and playing the highlighted keys earns points', d3.ahead > 5 && d3.score >= 20 && d3.hud, d3.score + ' points, counter shows ' + d3.shown);
  await shot(d, 'sim-play-tabletL');
  await d.close();

  // in-app update flow, with the Android bridge mocked
  console.log('\n# updates (mock Android bridge)');
  var u = await newPage(SIZES.tabletL);
  var u0 = await u.evaluate(function () { document.getElementById('btn-update').click(); return { open: !document.getElementById('ov-settings').hidden, msg: document.getElementById('upd-msg').textContent, ver: document.getElementById('upd-ver').textContent }; });
  ok('browser build: the update button explains that updates work in the installed app', u0.open && /באפליקציה המותקנת/.test(u0.msg) && /^1\.2\.\d+$/.test(u0.ver), u0.msg);
  var u1 = await u.evaluate(async function () {
    var calls = [], latest = '1.2.0';
    window.AndroidBridge = {
      appInfo: function () { return JSON.stringify({ version: '1.1.0', code: 2, repo: 'someone/klidei-kesem', updates: true }); },
      checkUpdate: function () { calls.push('check'); setTimeout(function () { KK.onUpdate({ stage: 'checked', newer: latest !== '1.1.0', latest: latest, current: '1.1.0', notes: 'מה חדש: מטרונום', size: 262144 }); }, 60); },
      downloadUpdate: function () { calls.push('get'); [10, 55, 100].forEach(function (p, i) { setTimeout(function () { KK.onUpdate({ stage: 'progress', pct: p }); }, 40 * (i + 1)); }); setTimeout(function () { KK.onUpdate({ stage: 'installing' }); }, 200); },
      setKeepScreenOn: function () {}, getSharedText: function () { return ''; }
    };
    var $ = function (id) { return document.getElementById(id); }, w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); }, out = {};
    $('upd-check').click(); out.busy = $('upd-check').disabled && /בודקים/.test($('upd-msg').textContent); await w(150);
    out.found = /1\.2\.0/.test($('upd-msg').textContent) && !$('upd-get').hidden && !$('upd-notes').hidden && !$('upd-check').disabled;
    $('upd-get').click(); await w(120); out.prog = !$('upd-bar').hidden && /%/.test($('upd-msg').textContent); await w(200);
    out.inst = /מאשרים את ההתקנה/.test($('upd-msg').textContent);
    KK.onUpdate({ stage: 'cancelled' }); out.cancel = !$('upd-get').hidden && /בוטלה/.test($('upd-msg').textContent);
    KK.onUpdate({ stage: 'error', code: 'conflict', detail: 'x' }); out.conflict = /מפתח אחר/.test($('upd-msg').textContent) && !$('upd-check').disabled;
    latest = '1.1.0'; $('upd-check').click(); await w(150); out.same = /עדכנית/.test($('upd-msg').textContent) && $('upd-get').hidden;
    KK.onUpdate({ stage: 'error', code: 'net' }); out.net = /אין חיבור/.test($('upd-msg').textContent);
    out.calls = calls.join(','); out.diag = /updates: someone\/klidei-kesem/.test(KK.diag());
    return out;
  });
  ok('update flow: checking → new version with notes → download progress → install prompt; cancel, signature conflict, up-to-date and offline are all explained', u1.busy && u1.found && u1.prog && u1.inst && u1.cancel && u1.conflict && u1.same && u1.net && u1.calls === 'check,get,check' && u1.diag, JSON.stringify(u1));
  await u.evaluate(function () { KK.onUpdate({ stage: 'checked', newer: true, latest: '1.2.0', current: '1.1.0', notes: 'מה חדש: מטרונום', size: 262144 }); });
  await shot(u, 'update-tabletL');
  await u.close();

  // settings + diagnostics
  var sp = await newPage(SIZES.phoneP);
  await tap(sp, '#btn-settings'); await sleep(150);
  await tap(sp, '#set-labels [data-v="en"]');
  var se = await sp.evaluate(function () { document.querySelector('.diag').open = true; return { labels: KK.Store.settings.labels, diag: document.getElementById('set-diag').textContent, back: KK.onBack(), closed: document.getElementById('ov-settings').hidden }; });
  ok('settings: note names switch to C-D-E and persist; diagnostics report is filled; back closes', se.labels === 'en' && /KlideiKesem 1\.2\.\d/.test(se.diag) && se.back && se.closed);
  await tap(sp, '#btn-settings'); await sleep(150); await shot(sp, 'settings-phoneP');
  await sp.close();

  ok('no JavaScript errors in any page', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close(); server.close();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(function (e) { console.error('TEST CRASH', e); process.exit(2); });
