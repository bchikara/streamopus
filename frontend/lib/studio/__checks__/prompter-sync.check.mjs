// Run: node --experimental-strip-types lib/studio/__checks__/prompter-sync.check.mjs
// The shared teleprompter's receiver maths: carry forward, ease, snap, report throttle, sections, share summary.
import { approach, clockOffset, modeOf, pickSections, posFromScroll, rateFor, REPORT_EVERY_MS, scrollFromPos, shareSummary, shouldReport, SNAP_GAP, targetPos } from '../prompterSync.ts';
let fail = 0;
const t = (name, ok) => { if (!ok) { fail++; console.log('FAIL', name); } else console.log('ok  ', name); };
const near = (a, b) => Math.abs(a - b) < 1e-9;

const v = { playing: true, pos: 0.2, rate: 0.01, at: 10_000 };
t('carries forward while playing', near(targetPos(v, 12_000), 0.22));
t('stays put while paused', targetPos({ ...v, playing: false }, 99_000) === 0.2);
t('never past the end', targetPos({ ...v, rate: 0.5 }, 1e9) === 1);
t('a clock behind the stamp does not go backwards', targetPos(v, 9_000) === 0.2);
t('clock offset', clockOffset(5_000, 4_200) === 800);

t('a small gap eases, not jumps', approach(0.5, 0.51, 16) > 0.5 && approach(0.5, 0.51, 16) < 0.51);
t('easing gets there', Math.abs(approach(0.5, 0.51, 5_000) - 0.51) < 1e-6);
t('a big gap snaps', approach(0.1, 0.1 + SNAP_GAP + 0.01, 16) === 0.1 + SNAP_GAP + 0.01);
t('no time, no move', approach(0.5, 0.51, 0) === 0.5);

t('scroll to position', posFromScroll(500, 2000) === 0.25);
t('position to scroll', scrollFromPos(0.25, 2000) === 500);
t('empty text is the top', posFromScroll(100, 0) === 0);
t('rate matches the pixel speed', near(rateFor(4, 34, 2000) * 2000, 4 * 0.12 * 34 * 1.45));

const last = { at: 1_000, playing: true, speed: 4, pos: 0.1 };
t('first report goes', shouldReport(null, 0, last));
t('movement waits for the gap', !shouldReport(last, 1_000 + REPORT_EVERY_MS - 1, { playing: true, speed: 4, pos: 0.2 }));
t('movement goes after the gap', shouldReport(last, 1_000 + REPORT_EVERY_MS, { playing: true, speed: 4, pos: 0.2 }));
t('pause goes at once', shouldReport(last, 1_001, { playing: false, speed: 4, pos: 0.1 }));
t('speed goes at once', shouldReport(last, 1_001, { playing: true, speed: 5, pos: 0.1 }));
t('no movement, no report', !shouldReport(last, 5_000, { playing: true, speed: 4, pos: 0.1 }));
t('at most ten a second', Math.floor(1000 / REPORT_EVERY_MS) <= 10);

const blocks = [{ tag: 'h2', text: 'Intro' }, { tag: 'p', text: 'Hello' }, { tag: 'h2', text: 'Questions' }, { tag: 'p', text: ' ' }];
t('headings are the sections', JSON.stringify(pickSections(blocks)) === JSON.stringify([{ index: 0, label: 'Intro' }, { index: 2, label: 'Questions' }]));
t('without headings, paragraphs', pickSections([{ tag: 'p', text: 'One' }, { tag: 'div', text: '' }, { tag: 'p', text: 'Two' }]).map((s) => s.index).join() === '0,2');
t('long labels are cut', pickSections([{ tag: 'p', text: 'x'.repeat(80) }])[0].label.length === 48);

t('no shares, no line', shareSummary({}, 3) === '');
t('all guests', shareSummary({ guests: 'view' }, 3) === 'Shared with all guests');
t('all but one', shareSummary({ guests: 'view', s1: 'none' }, 3) === 'Shared with 2 of 3 guests');
t('one guest', shareSummary({ s1: 'control' }, 3) === 'Shared with 1 guest');
t('mode: own beats all', modeOf({ guests: 'view', s1: 'control' }, 's1') === 'control');
t('mode: turned off while all have it', modeOf({ guests: 'view', s1: 'none' }, 's1') === null);
t('mode: from all guests', modeOf({ guests: 'view' }, 's2') === 'view');

console.log(fail ? `${fail} FAILED` : 'ALL PASS');
process.exit(fail ? 1 : 0);
