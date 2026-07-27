// Standalone check for RecordingOrchestrator's upload settle path (D-14).
//
//   run:  node lib/recording/__checks__/settle-path.check.mjs
//
// The repo has no test runner, and the real class is module-private with
// browser-only deps (MediaRecorder, fetch). So this mirrors the settle logic
// verbatim and asserts the three properties the UI depends on:
//   1. the FINAL stats event carries completed/totalSize (not a zeroed map)
//   2. a failure on the LAST outstanding track still settles the run
//   3. waitForUploads reports how many streams failed, so the caller can
//      decide whether the crash marker is safe to clear
//
// If you change checkAllComplete / onError / waitForUploads, mirror it here and
// re-run. Reverting to the pre-fix ordering (clear-then-emit, and no re-check
// on failure) fails 4 of these — that is what the assertions are pinning down.

class Orch {
  constructor() {
    this.active = new Map();
    this.statsListeners = new Set();
    this.completeListeners = new Set();
  }
  add(type, totalBytes) {
    this.active.set(type, { progress: { status: 'uploading', uploadedBytes: 0, totalBytes, speed: 0 } });
  }
  onStatsChange(l) { this.statsListeners.add(l); return () => this.statsListeners.delete(l); }
  onComplete(l) { this.completeListeners.add(l); return () => this.completeListeners.delete(l); }

  computeStats(entries) {
    let uploading = 0, completed = 0, failed = 0, uploadedSize = 0, totalSize = 0, speed = 0;
    entries.forEach((e) => {
      if (e.status === 'uploading' || e.status === 'recording') uploading++;
      else if (e.status === 'completed') completed++;
      else if (e.status === 'failed') failed++;
      uploadedSize += e.uploadedBytes; totalSize += e.totalBytes; speed += e.speed;
    });
    return { queued: 0, uploading, completed, failed, uploadSpeed: speed, uploadedSize, totalSize };
  }
  emitProgress() {
    const entries = Array.from(this.active.values()).map((a) => ({ ...a.progress }));
    const stats = this.computeStats(entries);
    this.statsListeners.forEach((l) => l(stats));
  }
  checkAllComplete(id) {
    const allDone = Array.from(this.active.values())
      .every(({ progress }) => progress.status === 'completed' || progress.status === 'failed');
    if (!allDone) return;
    this.completeListeners.forEach((l) => l(id));
    this.emitProgress();                 // FIXED: settled stats emitted BEFORE clear
    this.active.clear();
    this.currentRecordingId = null;
  }
  finish(type) {
    const e = this.active.get(type);
    e.progress.status = 'completed';
    e.progress.uploadedBytes = e.progress.totalBytes;
    this.emitProgress();
    this.checkAllComplete('rec-1');
  }
  fail(type) {
    const e = this.active.get(type);
    e.progress.status = 'failed';
    this.emitProgress();
    this.checkAllComplete('rec-1');      // FIXED: failures re-check for all-done
  }
  async waitForUploads() {
    const countFailed = () => Array.from(this.active.values())
      .filter(({ progress }) => progress.status === 'failed').length;
    const pending = () => Array.from(this.active.values())
      .some(({ progress }) => progress.status === 'recording' || progress.status === 'uploading');
    if (!pending()) return countFailed();
    return new Promise((resolve) => {
      const un = this.onStatsChange((stats) => {
        if (!pending()) { un(); resolve(stats.failed); }
      });
    });
  }
}

const results = [];
function check(name, cond, detail) { results.push({ name, pass: !!cond, detail }); }

// ── Scenario A: all succeed ──────────────────────────────────────────────────
{
  const o = new Orch();
  o.add('video', 1000); o.add('audio', 500);
  let last = null, completeFired = 0;
  o.onStatsChange((s) => { last = s; });
  o.onComplete(() => completeFired++);
  const p = o.waitForUploads();
  o.finish('video'); o.finish('audio');
  const failed = await p;
  check('A: complete event fired once', completeFired === 1, completeFired);
  check('A: final stats report completed=2', last.completed === 2, JSON.stringify(last));
  check('A: final stats keep totalSize', last.totalSize === 1500, last.totalSize);
  check('A: waitForUploads reports 0 failures', failed === 0, failed);
  // this is the exact gate the pill uses
  check('A: pill confirm condition true', last.completed > 0 && last.failed === 0, JSON.stringify(last));
}

// ── Scenario B: last track FAILS (previously hung forever) ───────────────────
{
  const o = new Orch();
  o.add('video', 1000); o.add('audio', 500);
  let last = null, completeFired = 0;
  o.onStatsChange((s) => { last = s; });
  o.onComplete(() => completeFired++);
  const p = o.waitForUploads();
  o.finish('video');
  o.fail('audio');                       // the last outstanding one fails
  const failed = await p;
  check('B: settles instead of hanging', completeFired === 1, completeFired);
  check('B: waitForUploads reports 1 failure', failed === 1, failed);
  check('B: final stats show completed=1 failed=1', last.completed === 1 && last.failed === 1, JSON.stringify(last));
  check('B: pill shows FAILURE not success', last.failed > 0, JSON.stringify(last));
  check('B: crash marker would be KEPT', failed !== 0, failed);
}

// ── Scenario C: every track fails ────────────────────────────────────────────
{
  const o = new Orch();
  o.add('video', 1000);
  let last = null;
  o.onStatsChange((s) => { last = s; });
  const p = o.waitForUploads();
  o.fail('video');
  const failed = await p;
  check('C: reports failure, no false success', failed === 1 && last.completed === 0, JSON.stringify(last));
}

let bad = 0;
for (const r of results) {
  if (!r.pass) bad++;
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : `  -> got ${r.detail}`}`);
}
console.log(bad === 0 ? '\nALL PASS' : `\n${bad} FAILED`);
process.exit(bad === 0 ? 0 : 1);
