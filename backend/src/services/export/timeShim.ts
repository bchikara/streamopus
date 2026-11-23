/**
 * The clock web pages and custom widgets run on inside an export (the same
 * idea as timesnap and Remotion's frame-by-frame capture). Injected into every
 * frame of the layer page except the page itself (overlayBrowser.ts
 * addInitScript), it replaces Date, performance.now, timers and
 * requestAnimationFrame with a clock that starts at zero when the frame
 * loads and moves only when the worker calls `__cueTimeTo(ms)`: timers that
 * fall due run in order, then animation callbacks, and every CSS animation is
 * held at the time since it began. A widget therefore shows the same thing on
 * the same frame of every export, whatever the machine's speed.
 *
 * Chrome's own virtual time (Emulation.setVirtualTimePolicy) was tried first:
 * measured on Chrome 141, a page that loads a font while it is paused never
 * paints again (example.com with its CJK and Arabic text hangs every capture).
 *
 * Kept as plain ES2017 text: it runs inside pages, not in Node.
 */
export const TIME_SHIM = `(() => {
  if (window === window.top || window.__cueTimeTo) return;
  const RealDate = Date;
  const base = RealDate.now();
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const frames = new Map();
  const born = new WeakMap();
  class CueDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(base + now); else super(...args); }
    static now() { return base + now; }
  }
  window.Date = CueDate;
  try { Object.defineProperty(performance, 'now', { value: () => now, configurable: true }); } catch (e) { /* read-only */ }
  const add = (fn, ms, args, every) => { const id = nextId++; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args, every }); return id; };
  window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, 0);
  window.setInterval = (fn, ms, ...args) => add(fn, ms, args, Math.max(1, Number(ms) || 0));
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (fn) => { const id = nextId++; frames.set(id, fn); return id; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); };
  const run = (fn, args) => { try { if (typeof fn === 'function') fn(...args); else (0, eval)(String(fn)); } catch (e) { /* the page's own error */ } };
  window.__cueTimeTo = (target) => {
    for (let guard = 0; guard < 100000; guard++) {
      let due = null;
      for (const [id, t] of timers) if (t.at <= target && (!due || t.at < due.t.at)) due = { id, t };
      if (!due) break;
      now = Math.max(now, due.t.at);
      if (due.t.every) due.t.at += due.t.every; else timers.delete(due.id);
      run(due.t.fn, due.t.args);
    }
    now = Math.max(now, target);
    const list = Array.from(frames.values());
    frames.clear();
    for (const fn of list) run(fn, [now]);
    for (const a of document.getAnimations()) {
      if (!born.has(a)) born.set(a, now);
      a.pause();
      a.currentTime = now - born.get(a);
    }
    return now;
  };
})();`;
