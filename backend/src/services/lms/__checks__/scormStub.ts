/**
 * A headless SCORM runtime stub (adv-scorm-lms): a page that plays the LMS. It
 * exposes both run-time APIs, `window.API` (SCORM 1.2) and `window.API_1484_11`
 * (SCORM 2004), launches the course in an iframe, and records every call in
 * `window.scormCalls` ({fn, args, ret}). Like a real LMS it refuses calls
 * before Initialize or after Terminate (301), values outside the data model's
 * vocabulary or format (405: lesson/completion/success status, exit, score,
 * progress measure, session time in each version's own format) and suspend
 * data over the version's limit (4096 / 64000). Values stay in
 * `window.scormData`. Used by scorm-runtime.check.ts and e2e/lms-scorm.spec.ts.
 * Not a check itself.
 */

export interface ScormCall { fn: string; args: string[]; ret: string }

export function scormRuntimeHtml(courseUrl: string, initial: Record<string, string> = {}): string {
  const seed = JSON.stringify(initial).replace(/</g, '\\u003c');
  const src = JSON.stringify(courseUrl).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><title>SCORM runtime stub</title></head><body>
<script>
(function () {
  var data = Object.assign({
    'cmi.core.lesson_status': 'not attempted', 'cmi.core.entry': 'ab-initio', 'cmi.core.lesson_location': '', 'cmi.suspend_data': '',
    'cmi.completion_status': 'unknown', 'cmi.success_status': 'unknown', 'cmi.entry': 'ab-initio', 'cmi.location': ''
  }, ${seed});
  var calls = []; var started = false; var ended = false; var lastError = '0';
  window.scormCalls = calls; window.scormData = data;
  var VOCAB = {
    'cmi.core.lesson_status': ['passed', 'completed', 'failed', 'incomplete', 'browsed', 'not attempted'],
    'cmi.core.exit': ['time-out', 'suspend', 'logout', ''],
    'cmi.completion_status': ['completed', 'incomplete', 'not attempted', 'unknown'],
    'cmi.success_status': ['passed', 'failed', 'unknown'],
    'cmi.exit': ['time-out', 'suspend', 'logout', 'normal', '']
  };
  var FORMAT = {
    'cmi.core.score.raw': /^(100|[1-9]?\\d)(\\.\\d+)?$/, 'cmi.core.score.min': /^\\d+(\\.\\d+)?$/, 'cmi.core.score.max': /^\\d+(\\.\\d+)?$/,
    'cmi.core.session_time': /^\\d{2,4}:\\d{2}:\\d{2}(\\.\\d{1,2})?$/, 'cmi.core.lesson_location': /^[\\s\\S]{0,255}$/,
    'cmi.session_time': /^P(?:\\d+Y)?(?:\\d+M)?(?:\\d+D)?(?:T(?:\\d+H)?(?:\\d+M)?(?:\\d+(?:\\.\\d{1,2})?S)?)?$/,
    'cmi.progress_measure': /^(0(\\.\\d+)?|1(\\.0+)?)$/, 'cmi.score.scaled': /^-?(0(\\.\\d+)?|1(\\.0+)?)$/,
    'cmi.score.raw': /^-?\\d+(\\.\\d+)?$/, 'cmi.score.min': /^-?\\d+(\\.\\d+)?$/, 'cmi.score.max': /^-?\\d+(\\.\\d+)?$/, 'cmi.location': /^[\\s\\S]{0,1000}$/
  };
  function rec(fn, args, ret) { calls.push({ fn: fn, args: Array.prototype.slice.call(args).map(String), ret: ret }); return ret; }
  function begin() { if (started) { lastError = '101'; return 'false'; } started = true; lastError = '0'; return 'true'; }
  function end() { if (!started || ended) { lastError = '301'; return 'false'; } ended = true; lastError = '0'; return 'true'; }
  function get(k) { if (!started || ended) { lastError = '301'; return ''; } lastError = '0'; return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : ''; }
  function set(k, v, suspendMax) {
    if (!started || ended) { lastError = '301'; return 'false'; }
    if (typeof v !== 'string') { lastError = '201'; return 'false'; }
    if (VOCAB[k] && VOCAB[k].indexOf(v) < 0) { lastError = '405'; return 'false'; }
    if (FORMAT[k] && !FORMAT[k].test(v)) { lastError = '405'; return 'false'; }
    if (k === 'cmi.suspend_data' && v.length > suspendMax) { lastError = '405'; return 'false'; }
    data[k] = v; lastError = '0'; return 'true';
  }
  function commit() { if (!started || ended) { lastError = '301'; return 'false'; } lastError = '0'; return 'true'; }
  window.API = {
    LMSInitialize: function () { return rec('LMSInitialize', arguments, begin()); },
    LMSFinish: function () { return rec('LMSFinish', arguments, end()); },
    LMSGetValue: function (k) { return rec('LMSGetValue', arguments, get(k)); },
    LMSSetValue: function (k, v) { return rec('LMSSetValue', arguments, set(k, v, 4096)); },
    LMSCommit: function () { return rec('LMSCommit', arguments, commit()); },
    LMSGetLastError: function () { return lastError; }, LMSGetErrorString: function () { return ''; }, LMSGetDiagnostic: function () { return ''; }
  };
  window.API_1484_11 = {
    Initialize: function () { return rec('Initialize', arguments, begin()); },
    Terminate: function () { return rec('Terminate', arguments, end()); },
    GetValue: function (k) { return rec('GetValue', arguments, get(k)); },
    SetValue: function (k, v) { return rec('SetValue', arguments, set(k, v, 64000)); },
    Commit: function () { return rec('Commit', arguments, commit()); },
    GetLastError: function () { return lastError; }, GetErrorString: function () { return ''; }, GetDiagnostic: function () { return ''; }
  };
})();
</script>
<iframe id="sco" title="Course" style="width:1100px;height:760px;border:0" src=${src}></iframe>
</body></html>`;
}

/** Values the course set with SetValue/LMSSetValue that the runtime accepted, in order. */
export const acceptedSets = (calls: ScormCall[]): Array<[string, string]> =>
  calls.filter((c) => (c.fn === 'LMSSetValue' || c.fn === 'SetValue') && c.ret === 'true').map((c) => [c.args[0], c.args[1]]);

/** Calls the runtime refused (a conformance problem in the course). */
export const refusedCalls = (calls: ScormCall[]): ScormCall[] => calls.filter((c) => c.ret === 'false');
