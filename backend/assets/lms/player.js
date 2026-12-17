/*
 * Cue course player (adv-scorm-lms): one video, its captions and chapters,
 * completion reported to the LMS through the SCORM API (1.2 "API" or 2004
 * "API_1484_11", found by walking up the parent frames, then the opener).
 *
 * Completion follows Articulate's "percentage viewed" rule, counted on the
 * video's own clock: only seconds actually played count (seeking ahead does
 * not), saved in suspend_data so a learner who comes back keeps their
 * progress, and the place they stopped in the location field. Without an LMS
 * the video still plays and says progress is not saved.
 *
 * Text from the course (titles, chapters, quiz) is only ever set with
 * textContent. Course settings come from course.js (window.CUE_COURSE).
 */
'use strict';

const COURSE = window.CUE_COURSE;
const IS12 = COURSE.version === 'scorm12';
const KEY = IS12
  ? { status: 'cmi.core.lesson_status', location: 'cmi.core.lesson_location', exit: 'cmi.core.exit', time: 'cmi.core.session_time', raw: 'cmi.core.score.raw', min: 'cmi.core.score.min', max: 'cmi.core.score.max' }
  : { status: 'cmi.completion_status', location: 'cmi.location', exit: 'cmi.exit', time: 'cmi.session_time', raw: 'cmi.score.raw', min: 'cmi.score.min', max: 'cmi.score.max' };
const SUSPEND_MAX = IS12 ? 4096 : 64000;
const MAX_BUCKETS = 20000;

const state = { api: null, live: false, finished: false, started: Date.now(), bucketSec: 1, seen: null, lastT: null, lastSave: 0, done: false, quizDone: false, sent: -1 };

function findApi(start, name) {
  let win = start;
  for (let hops = 0; win && hops < 12; hops += 1) {
    try { if (win[name]) return win[name]; } catch { return null; }
    if (win.parent === win) break;
    win = win.parent;
  }
  return null;
}

function locateApi() {
  const name = IS12 ? 'API' : 'API_1484_11';
  const found = findApi(window, name);
  if (found) return found;
  try { return window.top && window.top.opener ? findApi(window.top.opener, name) : null; } catch { return null; }
}

function call(fn12, fn2004, ...args) {
  if (!state.live) return '';
  try { return String(state.api[IS12 ? fn12 : fn2004](...args)); } catch { return ''; }
}
const getValue = (k) => call('LMSGetValue', 'GetValue', k);
const setValue = (k, v) => call('LMSSetValue', 'SetValue', k, String(v)) === 'true';
const commit = () => call('LMSCommit', 'Commit', '');

function startLms() {
  state.api = locateApi();
  if (!state.api) return false;
  try { state.live = String(IS12 ? state.api.LMSInitialize('') : state.api.Initialize('')) === 'true'; } catch { state.live = false; }
  if (!state.live) return false;
  const status = getValue(KEY.status);
  state.done = status === 'completed' || status === 'passed' || status === 'failed';
  if (!status || status === 'not attempted' || status === 'unknown') setValue(KEY.status, 'incomplete');
  return true;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 4096)));
  return btoa(s);
}

function fromBase64(text, length) {
  try {
    const raw = atob(text);
    const out = new Uint8Array(length);
    for (let i = 0; i < Math.min(raw.length, length); i += 1) out[i] = raw.charCodeAt(i);
    return out;
  } catch { return null; }
}

function setUpBuckets(duration) {
  const buckets = Math.max(1, Math.ceil(duration / Math.max(1, Math.ceil(duration / MAX_BUCKETS))));
  state.bucketSec = duration / buckets;
  state.seen = new Uint8Array(Math.ceil(buckets / 8));
  state.buckets = buckets;
  const saved = /^v1:(\d+):([A-Za-z0-9+/=]*)$/.exec(getValue('cmi.suspend_data'));
  if (saved && Number(saved[1]) === buckets) {
    const back = fromBase64(saved[2], state.seen.length);
    if (back) state.seen = back;
  }
}

function mark(from, to) {
  if (!state.seen || to <= from) return;
  const first = Math.floor(from / state.bucketSec);
  const last = Math.min(state.buckets - 1, Math.floor((to - 1e-6) / state.bucketSec));
  for (let b = first; b <= last; b += 1) state.seen[b >> 3] |= 1 << (b & 7);
}

function watchedPercent() {
  if (!state.seen) return 0;
  let n = 0;
  for (let b = 0; b < state.buckets; b += 1) if (state.seen[b >> 3] & (1 << (b & 7))) n += 1;
  return Math.floor((n / state.buckets) * 100);
}

function sessionTime() {
  const sec = Math.max(0, (Date.now() - state.started) / 1000);
  if (!IS12) return `PT${Math.floor(sec / 3600)}H${Math.floor((sec % 3600) / 60)}M${(sec % 60).toFixed(2)}S`;
  const pad = (n, w) => String(n).padStart(w, '0');
  return `${pad(Math.floor(sec / 3600), 4)}:${pad(Math.floor((sec % 3600) / 60), 2)}:${pad(Math.floor(sec % 60), 2)}`;
}

function save(video, force) {
  if (!state.live || state.finished || !state.seen) return;
  const now = Date.now();
  if (!force && now - state.lastSave < 10000) return;
  state.lastSave = now;
  const data = `v1:${state.buckets}:${toBase64(state.seen)}`;
  if (data.length <= SUSPEND_MAX) setValue('cmi.suspend_data', data);
  setValue(KEY.location, String(Math.floor(video.currentTime)));
  if (!IS12) setValue('cmi.progress_measure', (Math.min(100, watchedPercent()) / 100).toFixed(2));
  commit();
}

function complete(video) {
  if (state.done) return;
  state.done = true;
  if (state.live) {
    if (!IS12 || !state.quizDone) setValue(KEY.status, 'completed');
    save(video, true);
  }
  showStatus();
  showQuizButton();
}

function finish(video) {
  if (!state.live || state.finished) return;
  save(video, true);
  setValue(KEY.time, sessionTime());
  setValue(KEY.exit, state.done ? (IS12 ? '' : 'normal') : 'suspend');
  commit();
  call('LMSFinish', 'Terminate', '');
  state.finished = true;
}

function onTime(video) {
  const t = video.currentTime;
  // A jump larger than a few timeupdate ticks at this speed is a seek the browser did not announce.
  if (state.lastT !== null && !video.seeking && t > state.lastT && t - state.lastT < 1 + 1.5 * Math.max(1, video.playbackRate)) mark(state.lastT, t);
  state.lastT = t;
  const pct = watchedPercent();
  if (pct !== state.sent) { state.sent = pct; showStatus(); }
  highlightChapter(t);
  if (pct >= COURSE.passPercent) complete(video);
  save(video, false);
}

function showStatus() {
  const el = document.getElementById('cue-status');
  const pct = watchedPercent();
  const lms = state.live ? '' : ' Not connected to an LMS: progress is not saved.';
  el.textContent = state.done ? `Completed.${lms}` : `Watched ${pct}%. Completes at ${COURSE.passPercent}%.${lms}`;
  document.getElementById('cue-bar-fill').style.width = `${Math.min(100, pct)}%`;
}

function clock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function buildChapters(video) {
  const list = document.getElementById('cue-chapters');
  if (!COURSE.chapters.length) { document.getElementById('cue-chapters-box').hidden = true; return; }
  COURSE.chapters.forEach((c) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const time = document.createElement('span');
    time.className = 'cue-time';
    time.textContent = clock(c.start);
    const title = document.createElement('span');
    title.textContent = c.title;
    button.append(time, title);
    button.addEventListener('click', () => {
      state.lastT = null;
      video.currentTime = c.start;
      video.play().catch(() => undefined);
    });
    li.append(button);
    list.append(li);
  });
}

function highlightChapter(t) {
  let current = -1;
  COURSE.chapters.forEach((c, i) => { if (t >= c.start) current = i; });
  document.querySelectorAll('#cue-chapters button').forEach((b, i) => {
    if (i === current) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
}

function showQuizButton() {
  if (COURSE.quiz) document.getElementById('cue-quiz-open').hidden = !state.done;
}

function questionBlock(q, qi) {
  const set = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = `${qi + 1}. ${q.question}`;
  set.append(legend);
  q.options.forEach((o) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = q.multi ? 'checkbox' : 'radio';
    input.name = `q${qi}`;
    input.value = o.id;
    const text = document.createElement('span');
    text.textContent = o.label;
    label.append(input, text);
    set.append(label);
  });
  return set;
}

function scoreQuiz(form) {
  const questions = COURSE.quiz.questions;
  let right = 0;
  questions.forEach((q, qi) => {
    const picked = Array.from(form.querySelectorAll(`input[name="q${qi}"]:checked`)).map((i) => i.value).sort();
    const want = q.correct.slice().sort();
    if (picked.length === want.length && picked.every((v, i) => v === want[i])) right += 1;
  });
  const score = Math.round((right / questions.length) * 100);
  const passed = score >= COURSE.quiz.passPercent;
  state.quizDone = true;
  if (state.live) {
    setValue(KEY.min, '0');
    setValue(KEY.max, '100');
    setValue(KEY.raw, String(score));
    if (IS12) setValue(KEY.status, passed ? 'passed' : 'failed');
    else { setValue('cmi.score.scaled', (score / 100).toFixed(2)); setValue('cmi.success_status', passed ? 'passed' : 'failed'); }
    commit();
  }
  document.getElementById('cue-quiz-result').textContent = `${right} of ${questions.length} right (${score}%). ${passed ? 'Passed.' : `${COURSE.quiz.passPercent}% passes. You can try again.`}`;
}

function buildQuiz() {
  if (!COURSE.quiz) return;
  const form = document.getElementById('cue-quiz');
  const submit = document.getElementById('cue-quiz-submit');
  COURSE.quiz.questions.forEach((q, qi) => form.insertBefore(questionBlock(q, qi), submit));
  form.addEventListener('submit', (e) => { e.preventDefault(); scoreQuiz(form); });
  document.getElementById('cue-quiz-open').addEventListener('click', () => {
    form.hidden = false;
    const first = form.querySelector('input');
    if (first) first.focus();
  });
}

function onMetadata(video) {
  if (!state.seen) setUpBuckets(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : COURSE.durationSec || 1);
  const at = Number(getValue(KEY.location));
  if (at > 0 && at < video.duration - 1) { state.lastT = null; video.currentTime = at; }
  showStatus();
  showQuizButton();
}

function boot() {
  const video = document.getElementById('cue-video');
  startLms();
  buildChapters(video);
  buildQuiz();
  video.addEventListener('loadedmetadata', () => onMetadata(video));
  video.addEventListener('timeupdate', () => onTime(video));
  video.addEventListener('seeking', () => { state.lastT = null; });
  video.addEventListener('pause', () => save(video, true));
  video.addEventListener('ended', () => save(video, true));
  window.addEventListener('pagehide', () => finish(video));
  window.addEventListener('beforeunload', () => finish(video));
  window.cuePlayer = { watchedPercent, state };
  if (video.readyState >= 1) onMetadata(video);
  showStatus();
}

boot();
