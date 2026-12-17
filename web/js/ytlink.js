/* קלידי קסם – extract a YouTube video id from anything the user pastes or shares */
(function (root) {
  'use strict';
  var KK = root.KK = root.KK || {};

  KK.parseYouTubeId = function (text) {
    if (!text) return null;
    var s = String(text).trim(), m;
    // a bare id: 11 characters that do not look like an ordinary word
    if (/^[\w-]{11}$/.test(s) && /[A-Z0-9_-]/.test(s) && /[a-z]/.test(s)) return s;
    m = /^vnd\.youtube:\/?\/?([\w-]{11})(?![\w-])/.exec(s);
    if (m) return m[1];
    var re = /(?:https?:\/\/)?(?:[\w-]+\.)*(youtube\.com|youtube-nocookie\.com|youtu\.be)(\/[^\s"'<>]*)?/gi, hit;
    while ((hit = re.exec(s))) {
      var host = hit[1].toLowerCase(), path = hit[2] || '/', id = null;
      if (host === 'youtu.be') {
        m = /^\/([\w-]{11})(?![\w-])/.exec(path); if (m) id = m[1];
      } else {
        m = /^\/(?:embed|shorts|live|v|e)\/([\w-]{11})(?![\w-])/.exec(path); if (m) id = m[1];
        if (!id) { m = /[?&]v=([\w-]{11})(?![\w-])/.exec(path); if (m) id = m[1]; }
      }
      if (id) return id;
    }
    return null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
