// Cue's pack host (docs/THEME_PACKS.md 5.2). The app frames this page; it
// frames the pack. Its CSP allows frames only from the pack's own path, so the
// pack cannot navigate itself to another site. It relays the bridge both ways
// with a fixed schema, drops anything else, limits how much the pack may
// send, and reports its own main-thread lag (same thread as the pack) so the
// app can swap a too-heavy pack for its still.
(function () {
  'use strict';
  var frame = document.getElementById('pack');
  var app = window.parent;
  var target = (location.ancestorOrigins && location.ancestorOrigins.length) ? location.ancestorOrigins[location.ancestorOrigins.length - 1] : '*';
  // `html`: a custom widget's own code, once (the creator's HTML is longer than a show state).
  var DOWN = { state: 1, event: 1, exit: 1, html: 1 };
  var MAX_DOWN = 32768;
  var MAX_HTML = 65536;
  var fill = frame.getAttribute('data-fill') === '1';
  var sentThisSecond = 0;
  var loads = 0;
  var dead = false;

  function send(m) { m.cue = 1; app.postMessage(m, target); }
  function kill(why) {
    if (dead) return;
    dead = true;
    try { frame.remove(); } catch { /* already gone */ }
    send({ t: 'fail', why: why });
  }
  // A pack is drawn at 1080p and scaled to the box; a custom widget fills its box as it is.
  function fit() { if (!fill) frame.style.transform = 'scale(' + (innerWidth / 1920) + ',' + (innerHeight / 1080) + ')'; }
  addEventListener('resize', fit);
  fit();

  // The first load is the pack's page; any later one means the pack navigated its frame.
  frame.addEventListener('load', function () { loads++; if (loads > 1) kill('navigated'); });

  function str(v, max) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : ''; }
  function fromPack(d) {
    if (!d || typeof d !== 'object' || d.cue !== 1) return null;
    if (d.t === 'ready') return { t: 'ready' };
    if (d.t === 'done' && typeof d.id === 'string' && /^[\w-]{1,64}$/.test(d.id)) return { t: 'done', id: d.id };
    if (d.t === 'error') return { t: 'error', message: str(d.message, 300) };
    if (d.t === 'perf' && typeof d.busy === 'number' && isFinite(d.busy)) return { t: 'perf', busy: Math.max(0, Math.min(1000, Math.round(d.busy))) };
    return null;
  }
  function fromApp(d) {
    if (!d || typeof d !== 'object' || d.cue !== 1 || !DOWN[d.t]) return false;
    if (d.t === 'html' && (!fill || typeof d.html !== 'string')) return false;
    try { return JSON.stringify(d).length <= (d.t === 'html' ? MAX_HTML : MAX_DOWN); } catch { return false; }
  }

  addEventListener('message', function (e) {
    if (dead) return;
    if (e.source === app) { if (fromApp(e.data)) frame.contentWindow.postMessage(e.data, '*'); return; }
    if (e.source !== frame.contentWindow) return;
    if (++sentThisSecond > 40) { if (sentThisSecond > 400) kill('flood'); return; }
    var m = fromPack(e.data);
    if (m) send(m);
  });

  // Heartbeat with this thread's lag; a pack that blocks the thread stops it, and the app notices.
  var expected = performance.now() + 500;
  setInterval(function () {
    var now = performance.now();
    var lag = Math.max(0, now - expected);
    expected = now + 500;
    send({ t: 'beat', lag: Math.round(lag) });
  }, 500);
  setInterval(function () { sentThisSecond = 0; }, 1000);
})();
