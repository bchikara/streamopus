// Clock text and a ticking elapsed timer (Cue's runtime shim, same API as the theme contract's timer.js).

const pad = (n) => String(n).padStart(2, '0');

export function formatClock(ms, { hours = true } = {}) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hours ? `${pad(hh)}:${pad(mm)}:${pad(ss)}` : `${pad(hh * 60 + mm)}:${pad(ss)}`;
}

export function mountElapsed(el, getStart, opts) {
  let timer = 0;
  const tick = () => {
    el.textContent = formatClock(Date.now() - getStart(), opts);
    timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  };
  tick();
  return () => clearTimeout(timer);
}
