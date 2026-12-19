// Cue's scene boot for an imported pack (docs/THEME_PACKS.md 6). It replaces
// the theme contract's boot.js: no /api/boot fetch and no WebSocket. The pack
// config comes from the page (#cue-pack JSON, written by the pack origin);
// show state, alerts, moments and lower thirds arrive over the bridge from
// Cue's host frame (window.parent) only. The pack answers ready, done:<id>,
// error and perf; nothing else leaves the frame.

import { flags, initFlags, applyPalette, mountDebug, h, esc } from './core.js';
import { createStore } from './store.js';

const cfg = JSON.parse(document.getElementById('cue-pack').textContent);
const t0 = cfg.theme;
const theme = { ...t0, copy: t0.copy || {}, tokens: t0.tokens || {}, palettes: t0.palettes || [], ticker: t0.ticker || [], moments: t0.moments || [], lowerThirds: t0.lowerThirds || [], options: t0.options || {}, game: (t0.copy || {}).nowPlaying || t0.name };
const THEIR_SLOT = { startingSoon: 'journey', live: 'gameplay', liveNoCam: 'gameplay-nocam', brb: 'brb', ending: 'ending', offline: 'offline' };
const slot = THEIR_SLOT[cfg.slot];
const stage = document.querySelector('.stage');
const root = document.documentElement;
const WELCOME_MS = 6000;
const SAFETY_MS = 15000;
const EXIT_MAX_MS = 2500;

const up = (m) => window.parent.postMessage({ cue: 1, ...m }, '*');
const fail = (message) => up({ t: 'error', message: String(message).slice(0, 300) });

function initialState() {
  const c = theme.copy;
  return {
    handle: '', channelName: '', socials: [], socialsMode: 'compact', schedule: '', scheduleFallback: c.scheduleFallback || '',
    countdownMinutes: 5, countdown: { minutes: 5, endsAt: null, pausedRemaining: null },
    show: { live: true, socials: true, nameplate: true, viewers: true, webcam: true, clean: false },
    credits: [], music: { enabled: false, credit: '' }, tts: { enabled: false },
    goal: { label: 'GOAL', current: 0, target: 100, mode: 'off', autoEvery: 300, autoShow: 15 },
    nowPlaying: theme.game, tickerMessages: theme.ticker, tickerSpeed: Number(theme.options?.tickerSpeed) || 80,
    brbMessage: c.brbMessage || 'Back in a moment.', endingMessage: c.endingMessage || 'Thanks for watching.',
    moments: theme.moments, lowerThirds: theme.lowerThirds, webcam: theme.webcam, palette: theme.palettes[0] ?? null,
    viewers: null, subs: null, streamStart: Date.now(), awayStart: Date.now(),
  };
}

const store = createStore(initialState());
store.onError((e) => fail(e?.message || e));

// Cue's show state, already cleaned by the app, into the store keys themes read.
function applyState(s) {
  if (!s || typeof s !== 'object') return;
  const patch = {};
  if (typeof s.handle === 'string') patch.handle = s.handle;
  if (typeof s.channelName === 'string') patch.channelName = s.channelName;
  if (Array.isArray(s.socials)) patch.socials = s.socials;
  if (typeof s.nowPlaying === 'string' && s.nowPlaying) patch.nowPlaying = s.nowPlaying;
  if (typeof s.palette === 'string' && s.palette) patch.palette = s.palette;
  if (typeof s.viewers === 'number') patch.viewers = s.viewers;
  patch.show = { clean: Boolean(s.clean) };
  const cd = s.countdown;
  if (cd) patch.countdown = { minutes: Math.max(1, Math.round((cd.durationMs || 300000) / 60000)), endsAt: cd.phase === 'running' ? cd.endsAt : null, pausedRemaining: cd.phase === 'paused' ? cd.remainingMs : null };
  const g = s.goal;
  if (g) patch.goal = { label: g.label || 'GOAL', current: g.current || 0, target: g.target || 1, mode: g.on ? 'always' : 'off' };
  if (s.ticker) patch.tickerMessages = s.ticker.on && s.ticker.text ? [s.ticker.text] : theme.ticker;
  store.set(patch);
}

// Alerts as the theme contract's welcome events: one at a time, 3+ subscribers in a row as one batch.
function runWelcomes(hooks) {
  const queue = [];
  let busy = false;
  const take = () => {
    let n = 0;
    while (n < queue.length && queue[n].evt.kind === 'subscriber') n++;
    return n >= 3 ? queue.splice(0, n) : queue.splice(0, 1);
  };
  async function next() {
    if (!queue.length) { busy = false; return; }
    busy = true;
    const batch = take();
    const [first] = batch;
    const call = batch.length > 1 ? hooks.onBatch?.({ count: batch.length, names: batch.map((b) => b.evt.name) })
      : first.evt.kind === 'superchat' ? hooks.onSuperChat?.(first.evt) : hooks.onWelcome?.(first.evt);
    await Promise.race([Promise.resolve(call), new Promise((r) => setTimeout(r, SAFETY_MS))]).catch(fail);
    batch.forEach((b) => up({ t: 'done', id: b.id }));
    next();
  }
  return (id, evt) => { queue.push({ id, evt }); if (!busy) next(); };
}

function welcomeOf(p) {
  const name = typeof p.name === 'string' && p.name ? p.name : null;
  if (p.kind === 'tip') return { kind: 'superchat', name, amount: String(p.amount || ''), message: String(p.message || ''), messageHidden: false };
  if (p.kind === 'subscribe') return { kind: 'member', name, months: null };
  if (p.kind === 'follow' || p.kind === 'raid') return { kind: 'subscriber', name, months: null };
  return null;
}

// Countdown ~4x a second from Cue's state; 'zero' once when a running one closes.
function runCountdown(hook) {
  let zeroed = false;
  setInterval(() => {
    const cd = store.get('countdown');
    const total = cd.minutes * 60000;
    const remaining = cd.pausedRemaining != null ? cd.pausedRemaining : cd.endsAt ? Math.max(0, cd.endsAt - Date.now()) : total;
    try {
      hook({ phase: 'tick', remaining, total, progress: total ? 1 - remaining / total : 1 });
      if (cd.endsAt && remaining <= 0 && !zeroed) { zeroed = true; hook({ phase: 'zero', remaining: 0, total, progress: 1 }); }
      if (remaining > 0) zeroed = false;
    } catch (e) { fail(e?.message || e); }
  }, 250);
}

function runGoal(hook) {
  let last = null;
  store.on('goal', (g) => {
    const quarter = (x) => Math.floor((4 * x.current) / (x.target || 1));
    const milestone = Boolean(last && g.current > last.current && quarter(g) > quarter(last));
    last = { ...g };
    hook({ goal: g, visible: g.mode === 'always', pulse: false, milestone });
  });
}

// Main-thread time lost per second (long frames), so Cue can swap a too-heavy pack for its still.
function reportPerf() {
  let busy = 0, last = performance.now();
  const frame = (t) => { const gap = t - last; if (gap > 50) busy += gap - 16.7; last = t; requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  setInterval(() => { up({ t: 'perf', busy: Math.min(1000, Math.round(busy)) }); busy = 0; }, 1000);
}

function wire(hooks) {
  const has = (n) => typeof hooks[n] === 'function';
  const welcome = runWelcomes(hooks);
  const done = (id, p) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(r, SAFETY_MS))]).catch(fail).then(() => up({ t: 'done', id }));
  if (has('onCountdown')) runCountdown(hooks.onCountdown);
  if (has('onGoalUpdate')) runGoal(hooks.onGoalUpdate);
  if (cfg.overlay) store.on('show', (s) => root.classList.toggle('is-clean', Boolean(s?.clean)));
  store.on('palette', (p) => applyPalette(p, theme.palettes));
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const d = e.data;
    if (!d || d.cue !== 1) return;
    if (d.t === 'state') applyState(d.state);
    else if (d.t === 'exit') done('exit', has('onThemeExit') ? Promise.race([hooks.onThemeExit(), new Promise((r) => setTimeout(r, EXIT_MAX_MS))]) : null);
    else if (d.t === 'event' && typeof d.id === 'string') {
      const p = d.payload || {};
      if (d.name === 'alert' && welcomeOf(p) && has('onWelcome')) welcome(d.id, welcomeOf(p));
      else if (d.name === 'moment' && has('onMoment')) done(d.id, hooks.onMoment({ text: String(p.text || '') }));
      else if (d.name === 'lowerThird' && has('onLowerThird')) done(d.id, hooks.onLowerThird({ title: String(p.title || ''), subtitle: String(p.subtitle || ''), duration: Number(p.duration) || WELCOME_MS / 1000 }));
      else up({ t: 'done', id: d.id });
    }
  });
}

async function boot() {
  root.dataset.slot = slot;
  root.dataset.themeId = theme.id;
  root.classList.toggle('is-overlay', Boolean(cfg.overlay));
  initFlags();
  applyPalette(theme.palettes[0], theme.palettes);
  await document.fonts.ready;
  const ctx = {
    slot, store, theme, base: cfg.base, stage, flags, params: new URLSearchParams(location.search), live: { action() {} },
    config: { welcome: { duration: WELCOME_MS / 1000, batchThreshold: 3 }, socials: [], channelName: '', tagline: '' },
    url: (p) => cfg.base + p,
  };
  let hooks;
  try {
    const mod = await import(cfg.entry);
    hooks = (await mod.mount(ctx)) || {};
  } catch (err) {
    stage.appendChild(h(`<div style="position:absolute;left:64px;top:64px;color:#fff;font:24px sans-serif">${esc('This scene could not start.')}</div>`));
    fail(err?.message || err);
    return;
  }
  wire(hooks);
  if (flags.debug) mountDebug(stage);
  reportPerf();
  up({ t: 'ready' });
  if (typeof hooks.onThemeEnter === 'function') Promise.resolve(hooks.onThemeEnter()).catch(fail);
}

boot().catch(fail);
