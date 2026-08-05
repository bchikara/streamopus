// Standalone check for the truncation signal (docs/STUDIO_FUNCTIONAL_GAPS.md S-1).
//
//   run:  node lib/recording/__checks__/truncation-signal.check.mjs
//
// Mirrors LocalRecorder's stop/onstop ordering and the orchestrator's stats
// aggregation. The property under test: a take that ended because the STREAM
// DIED must be distinguishable from a clean stop, all the way through to the
// stats the UI reads — because reporting a truncated take as "Recording saved"
// is the worst outcome available.
//
// The ordering is the fragile part: handleStreamInactive must flag `truncated`
// BEFORE calling stop(), since onstop reads it when handing the blob to
// onComplete. Flag after, and the blob goes out looking clean.

class FakeRecorder {
  constructor(onComplete) {
    this.onComplete = onComplete;
    this.truncated = false;
    this.state = 'recording';
  }
  // mirrors LocalRecorder.handleStreamInactive
  streamDied() {
    if (this.state !== 'inactive') {
      this.truncated = true;              // FLAG FIRST
      this.stop();
    }
  }
  // mirrors LocalRecorder.stop -> onstop
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.onComplete(new Blob(['x']), 1000, this.truncated);
  }
}

// mirrors RecordingOrchestrator.computeStats
function computeStats(entries) {
  let uploading = 0, completed = 0, failed = 0, truncated = 0;
  for (const e of entries) {
    if (e.status === 'uploading' || e.status === 'recording') uploading++;
    else if (e.status === 'completed') completed++;
    else if (e.status === 'failed') failed++;
    if (e.truncated) truncated++;
  }
  return { uploading, completed, failed, truncated };
}

const fails = [];
const check = (name, cond, got) => { if (!cond) fails.push(`${name} (got ${JSON.stringify(got)})`); };

// ── clean stop ───────────────────────────────────────────────────────────────
{
  const progress = { status: 'recording' };
  const r = new FakeRecorder((_b, _d, truncated) => {
    if (truncated) progress.truncated = true;
    progress.status = 'completed';
  });
  r.stop();
  const s = computeStats([progress]);
  check('clean stop: not flagged truncated', !progress.truncated, progress);
  check('clean stop: stats.truncated === 0', s.truncated === 0, s);
  check('clean stop: pill would show SAVED', s.failed === 0 && s.truncated === 0, s);
}

// ── stream died mid-take ─────────────────────────────────────────────────────
{
  const progress = { status: 'recording' };
  const r = new FakeRecorder((_b, _d, truncated) => {
    if (truncated) progress.truncated = true;
    progress.status = 'completed';       // the UPLOAD still succeeds
  });
  r.streamDied();
  const s = computeStats([progress]);
  check('truncated: flagged on progress', progress.truncated === true, progress);
  check('truncated: upload still counted completed', s.completed === 1, s);
  check('truncated: stats.truncated === 1', s.truncated === 1, s);
  // the exact gate RecordingSafetyOverlays uses
  check('truncated: pill must NOT show plain SAVED',
    !(s.failed === 0 && s.truncated === 0), s);
  check('truncated: crash marker would be KEPT', s.truncated > 0, s);
}

// ── mixed: one clean track, one truncated ────────────────────────────────────
{
  const clean = { status: 'completed' };
  const cut = { status: 'completed', truncated: true };
  const s = computeStats([clean, cut]);
  check('mixed: 2 completed', s.completed === 2, s);
  check('mixed: 1 truncated', s.truncated === 1, s);
  check('mixed: still reported as cut short', s.truncated > 0, s);
}

// ── ordering regression: flag AFTER stop (the bug this guards) ───────────────
{
  const progress = { status: 'recording' };
  const r = new FakeRecorder((_b, _d, truncated) => {
    if (truncated) progress.truncated = true;
  });
  // simulate the WRONG order
  r.stop();
  r.truncated = true;
  check('wrong order loses the signal (proves the guard matters)',
    !progress.truncated, progress);
}

if (fails.length) {
  fails.forEach((f) => console.log('FAIL ' + f));
  process.exit(1);
}
console.log('ALL PASS — truncated takes are distinguishable from clean ones end-to-end');
