// Standalone check for the shared teleprompter (utils/prompterState.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/prompter-share.check.ts
//
// Asserts: only the host shares, only with guests, per guest or all guests, and can unshare one
// guest while all guests have it; only a producer drives and only after taking it; the host takes
// it back; a stale or too-frequent report is dropped; the live position carries forward while
// playing and stops at the end; a guest reads the script only while shared; views hide shares.

import {
  applyCommand, applyDrive, applyReport, applyShare, crewView, emptyPrompter, guestView, livePos, mayReadScript,
  modeFor, normalizeShareTarget, readCommand, readPrompter, readReport, REPORT_GAP_MS, type PrompterState, type Result,
} from '../prompterState';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};
const must = (r: Result): PrompterState => { if (!r.ok) throw new Error(r.error); return r.state; };

const HOST = 'a'.repeat(24);
const PROD = 'b'.repeat(24);
const SAM = 'c'.repeat(24);
const ANA = 'd'.repeat(24);
const s0 = emptyPrompter(1000);

// Sharing
t('a guest refuses to share', !applyShare(s0, 'guest', 'guests', null, 'view').ok);
t('a producer refuses to share', !applyShare(s0, 'producer', SAM, 'guest', 'view').ok);
t('share only with a guest', !applyShare(s0, 'host', PROD, 'producer', 'view').ok);
t('share only with someone on the session', !applyShare(s0, 'host', SAM, null, 'view').ok);
t('an unknown mode refused', !applyShare(s0, 'host', SAM, 'guest', 'edit').ok);
const sam = must(applyShare(s0, 'host', SAM, 'guest', 'view'));
t('shared with Sam as view', modeFor(sam, SAM) === 'view');
t('not shared with Ana', modeFor(sam, ANA) === null);
const all = must(applyShare(s0, 'host', 'guests', null, 'control'));
t('all guests can control', modeFor(all, ANA) === 'control' && modeFor(all, SAM) === 'control');
const samView = must(applyShare(all, 'host', SAM, 'guest', 'view'));
t('one guest set apart from all guests', modeFor(samView, SAM) === 'view' && modeFor(samView, ANA) === 'control');
const noSam = must(applyShare(all, 'host', SAM, 'guest', 'off'));
t('unshare one guest while all guests have it', modeFor(noSam, SAM) === null && modeFor(noSam, ANA) === 'control');
const none = must(applyShare(noSam, 'host', 'guests', null, 'off'));
t('unshare all guests clears everyone', modeFor(none, SAM) === null && modeFor(none, ANA) === null && Object.keys(none.shares).length === 0);
t('targets: guests or an id', normalizeShareTarget('guests') === 'guests' && normalizeShareTarget(SAM) === SAM && normalizeShareTarget('sam') === null);

// Script access
t('host reads the script', mayReadScript(s0, 'host', HOST));
t('producer reads the script', mayReadScript(s0, 'producer', PROD));
t('guest reads only while shared', mayReadScript(sam, 'guest', SAM) && !mayReadScript(sam, 'guest', ANA) && !mayReadScript(s0, 'guest', SAM));

// Driving
t('a guest cannot drive', !applyDrive(s0, 'guest', SAM, 'Sam', true).ok);
t('the host cannot take the producer seat', !applyDrive(s0, 'host', HOST, 'Host', true).ok);
const driven = must(applyDrive(s0, 'producer', PROD, 'Pat', true));
t('a producer takes the prompter', driven.driverId === PROD && driven.driverName === 'Pat');
t('a producer must take it before commands', !applyCommand(s0, 'producer', PROD, { action: 'play' }, 2000).ok);
t('the host does not send commands', !applyCommand(driven, 'host', HOST, { action: 'play' }, 2000).ok);
t('another producer cannot command', !applyCommand(driven, 'producer', 'f'.repeat(24), { action: 'play' }, 2000).ok);
const playing = must(applyCommand({ ...driven, rate: 0.01 }, 'producer', PROD, { action: 'play' }, 2000));
t('play sets playing and bumps cmd', playing.playing && playing.cmd === 1 && playing.at === 2000);
t('position carries forward while playing', Math.abs(livePos(playing, 4000) - 0.02) < 1e-9);
t('position stops at the end', livePos({ ...playing, rate: 0.5 }, 100_000) === 1);
const paused = must(applyCommand(playing, 'producer', PROD, { action: 'pause' }, 4000));
t('pause keeps the carried position', !paused.playing && Math.abs(paused.pos - 0.02) < 1e-9 && livePos(paused, 9999) === paused.pos);
const faster = must(applyCommand(playing, 'producer', PROD, { action: 'speed', value: 8 }, 2000));
t('speed doubles the rate until the host reports', faster.speed === 8 && Math.abs(faster.rate - 0.02) < 1e-9);
const sought = must(applyCommand(driven, 'producer', PROD, { action: 'seek', value: 0.5 }, 3000));
t('seek moves the position', sought.pos === 0.5);
const jumped = must(applyCommand(driven, 'producer', PROD, { action: 'section', value: 3 }, 3000));
t('section jump carries its command number', jumped.jump?.section === 3 && jumped.jump.cmd === jumped.cmd);
t('commands are read safely', readCommand({ action: 'seek', value: 7 })?.action === 'seek' && readCommand({ action: 'speed', value: 'x' }) === null && readCommand({ action: 'rm' }) === null);
t('speed rounds to half steps and is capped', (readCommand({ action: 'speed', value: 99 }) as { value: number }).value === 10);
t('a stranger cannot hand it back', !applyDrive(driven, 'producer', 'f'.repeat(24), '', false).ok);
t('the host takes it back', must(applyDrive(driven, 'host', HOST, '', false)).driverId === null);
t('the producer hands it back', must(applyDrive(driven, 'producer', PROD, '', false)).driverId === null);

// Reports
const report = { pos: 0.3, rate: 0.01, playing: true, speed: 4, cmd: 0 };
t('only the host reports', !applyReport(s0, 'producer', report, 0, 5000).ok && !applyReport(s0, 'guest', report, 0, 5000).ok);
const reported = must(applyReport(s0, 'host', report, 0, 5000));
t('a report sets the spot at server time', reported.pos === 0.3 && reported.at === 5000 && reported.playing);
t('a report too soon is dropped', !applyReport(reported, 'host', { ...report, pos: 0.31 }, 5000, 5000 + REPORT_GAP_MS - 1).ok);
t('a pause is never dropped as too soon', applyReport(reported, 'host', { ...report, playing: false }, 5000, 5001).ok);
t('a report before the latest command is dropped', !applyReport(playing, 'host', { ...report, cmd: 0 }, 0, 5000).ok);
t('a report after it is kept', applyReport(playing, 'host', { ...report, cmd: 1 }, 0, 5000).ok);
t('reports are read safely', readReport({ pos: 2, rate: 9, playing: true, speed: 4, cmd: 0 })?.pos === 1 && readReport({ pos: 'x' }) === null);

// Views and storage
const shared = { ...must(applyShare(driven, 'host', SAM, 'guest', 'view')) };
const gv = guestView(shared, SAM);
t('a guest view has their mode and no share list', gv.mode === 'view' && gv.shares === undefined && gv.driverId === null);
t('the crew view has the share list', crewView(shared).shares?.[SAM] === 'view');
const back = readPrompter(JSON.parse(JSON.stringify(shared)), 1);
t('stored state reads back', back.shares[SAM] === 'view' && back.driverId === PROD);
t('damaged state becomes fresh', readPrompter({ speed: 'fast', shares: { x: 'all' }, driverId: 'nope' }, 1).speed === 4 && readPrompter('junk', 1).pos === 0);

process.stdout.write(failed ? `${failed} FAILED\n` : 'ALL PASS\n');
process.exit(failed ? 1 : 0);
