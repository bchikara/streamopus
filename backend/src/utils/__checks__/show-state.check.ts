// Standalone check for the live Show panel's state (utils/showState.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/show-state.check.ts
//
// Asserts: request bodies are validated (bad types refused, text cleaned and capped); the countdown starts,
// pauses, resumes and resets on the server clock; a lower third hides itself after its seconds; a moment is a
// one-off cue that remembers its text; the goal clamps; clean feed toggles; every write bumps `rev`; only the
// host and producers may run the show.

import { DEFAULT_SHOW, SHOW_LIMITS, afterSceneEdit, visibilityChanges, canReadShow, canRunShow, countdownLeft, lowerThirdVisible, normalizeShow, parseShowAction, reduceShow, type ShowAction, type ShowState } from '../showState';
import { BANNER_LIMITS, normalizeBanners, parseBanners } from '../showBanners';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const act = (show: ShowState, body: unknown, now: number): ShowState => {
  const parsed = parseShowAction(body);
  if (!parsed.ok) throw new Error(`parse failed: ${parsed.message}`);
  const r = reduceShow(show, parsed.action, now, `id${now}`);
  if (!r.ok) throw new Error(`reduce failed: ${r.message}`);
  return r.show;
};
const refused = (show: ShowState, action: ShowAction): boolean => !reduceShow(show, action, 0, 'x').ok;

// Validation
t('non-object body refused', !parseShowAction('fire').ok && !parseShowAction(null).ok && !parseShowAction([]).ok);
t('unknown type refused', !parseShowAction({ type: 'explode' }).ok);
t('clean needs a boolean', !parseShowAction({ type: 'clean', on: 'yes' }).ok && parseShowAction({ type: 'clean', on: true }).ok);
t('countdown op checked', !parseShowAction({ type: 'countdown', op: 'rewind' }).ok && parseShowAction({ type: 'countdown', op: 'toggle' }).ok);
t('minutes must be a number', !parseShowAction({ type: 'countdown', op: 'start', minutes: '5' }).ok && !parseShowAction({ type: 'countdown', op: 'start', minutes: Number.NaN }).ok);
t('goal numbers checked', !parseShowAction({ type: 'goal', current: '3' }).ok && !parseShowAction({ type: 'goal', on: 1 }).ok);
const lt = parseShowAction({ type: 'lowerThird', title: `  Ada\nLovelace\u0007 ${'x'.repeat(200)}`, subtitle: 'Guest' });
t('text cleaned and capped', lt.ok && lt.action.type === 'lowerThird' && lt.action.title?.startsWith('Ada Lovelace') === true && (lt.action.title?.length ?? 0) <= SHOW_LIMITS.title && !/[\n\u0007]/.test(lt.action.title ?? ''));

// Countdown math on the server clock
let s = normalizeShow(undefined);
t('empty session reads as the default', JSON.stringify(s) === JSON.stringify(DEFAULT_SHOW));
const T0 = 1_000_000;
s = act(s, { type: 'countdown', op: 'start', minutes: 2 }, T0);
t('start runs to now + minutes', s.countdown.phase === 'running' && s.countdown.endsAt === T0 + 120_000);
t('time left counts down', countdownLeft(s.countdown, T0 + 30_000) === 90_000);
t('time left never negative', countdownLeft(s.countdown, T0 + 999_999) === 0);
// A client whose clock runs 7 s ahead reads the same remaining time once it subtracts its offset.
const offset = 7_000;
const clientNow = T0 + 30_000 + offset;
t('client clock offset corrected', countdownLeft(s.countdown, clientNow - offset) === 90_000);
const startedAgain = act(s, { type: 'countdown', op: 'start' }, T0 + 10_000);
t('start while running changes nothing', startedAgain.countdown.endsAt === s.countdown.endsAt);
s = act(s, { type: 'countdown', op: 'pause' }, T0 + 45_000);
t('pause keeps time left', s.countdown.phase === 'paused' && s.countdown.remainingMs === 75_000 && s.countdown.endsAt === null);
t('paused time does not move', countdownLeft(s.countdown, T0 + 500_000) === 75_000);
s = act(s, { type: 'countdown', op: 'toggle' }, T0 + 100_000);
t('toggle resumes from what was left', s.countdown.phase === 'running' && s.countdown.endsAt === T0 + 175_000);
s = act(s, { type: 'countdown', op: 'toggle' }, T0 + 110_000);
t('toggle pauses a running one', s.countdown.phase === 'paused' && s.countdown.remainingMs === 65_000);
s = act(s, { type: 'countdown', op: 'reset' }, T0 + 120_000);
t('reset goes idle at full length', s.countdown.phase === 'idle' && s.countdown.remainingMs === 120_000 && countdownLeft(s.countdown, 0) === 120_000);
s = act(s, { type: 'countdown', op: 'start', minutes: 99_999 }, T0);
t('minutes capped', s.countdown.durationMs === SHOW_LIMITS.countdownMaxMinutes * 60_000);
const garbled = normalizeShow({ countdown: { phase: 'running', endsAt: 'soon' } });
t('a running countdown with no end reads as idle', garbled.countdown.phase === 'idle');

// Lower third auto-hide
s = normalizeShow(undefined);
t('lower third needs a name', refused(s, { type: 'lowerThird' }));
s = act(s, { type: 'lowerThird', title: 'Ada', subtitle: 'Guest', seconds: 8 }, T0);
t('lower third shows now', lowerThirdVisible(s, T0) && lowerThirdVisible(s, T0 + 7_999));
t('lower third hides after its seconds', !lowerThirdVisible(s, T0 + 8_000));
const again = act(s, { type: 'lowerThird' }, T0 + 20_000);
t('fire again reuses the last one', again.lowerThird?.title === 'Ada' && again.lowerThird?.subtitle === 'Guest' && lowerThirdVisible(again, T0 + 21_000) && again.lowerThird?.id !== s.lowerThird?.id);
const newName = act(s, { type: 'lowerThird', title: 'Grace' }, T0);
t('a new name does not keep the old second line', newName.lowerThird?.subtitle === '');
const sticky = act(s, { type: 'lowerThird', title: 'Host', seconds: 0 }, T0);
t('seconds 0 stays until hidden', lowerThirdVisible(sticky, T0 + 3_600_000));
const hidden = act(sticky, { type: 'lowerThirdHide' }, T0 + 5);
t('hide now takes it down', !lowerThirdVisible(hidden, T0 + 6) && hidden.lowerThird?.title === 'Host');

// Moments are one-off cues
s = normalizeShow(undefined);
t('moment needs text', refused(s, { type: 'moment' }));
const fired = reduceShow(s, { type: 'moment', text: 'BOSS DOWN', seconds: 99 }, T0, 'm1');
t('moment makes a cue', fired.ok && fired.cue?.kind === 'moment' && fired.cue.text === 'BOSS DOWN' && fired.cue.ms === SHOW_LIMITS.momentMaxSeconds * 1000);
t('moment remembered, not shown from state', fired.ok && fired.show.lastMoment === 'BOSS DOWN');
const refire = fired.ok ? reduceShow(fired.show, { type: 'moment' }, T0, 'm2') : null;
t('F fires the last moment again', Boolean(refire?.ok && refire.cue?.text === 'BOSS DOWN'));
const other = reduceShow(s, { type: 'clean', on: true }, T0, 'c');
t('lasting changes make no cue', other.ok && other.cue === null);

// Goal, ticker, clean feed
s = act(normalizeShow(undefined), { type: 'goal', on: true, label: 'Subs', current: 10, target: 50 }, T0);
s = act(s, { type: 'goal', delta: 1 }, T0);
t('goal +1', s.goal.current === 11 && s.goal.on && s.goal.label === 'Subs');
s = act(s, { type: 'goal', delta: -50 }, T0);
t('goal never below zero', s.goal.current === 0);
s = act(s, { type: 'goal', target: 0 }, T0);
t('goal target at least 1', s.goal.target === 1);
t('ticker on needs text', refused(normalizeShow(undefined), { type: 'ticker', on: true }));
s = act(s, { type: 'ticker', text: 'Next up: Q&A', on: true }, T0);
t('ticker live', s.ticker.on && s.ticker.text === 'Next up: Q&A');
s = act(s, { type: 'clean', on: true }, T0);
t('clean feed on', s.clean);
s = act(s, { type: 'clean', on: false }, T0);
t('clean feed off keeps the rest', !s.clean && s.ticker.on && s.goal.label === 'Subs');
t('every write bumps rev', s.rev === 7);

// Animation timing (frontend lib/stage/motion.ts): when each graphic came on and went off, on the server clock.
let m = { ...DEFAULT_SHOW };
m = act(m, { type: 'lowerThird', title: 'Ada', seconds: 0 }, 1000);
t('a fired lower third records when it came on', m.lowerThird?.shownAt === 1000 && m.lowerThird.hiddenAt === null);
m = act(m, { type: 'lowerThirdHide' }, 4000);
t('taking it down records when it left', m.lowerThird?.hiddenAt === 4000 && !m.lowerThird.on);
m = act(m, { type: 'lowerThird', title: 'Bo', seconds: 2 }, 5000);
m = act(m, { type: 'lowerThirdHide' }, 9000);
t('one that already hid itself keeps its own leaving time', m.lowerThird?.hiddenAt === 7000);
m = act(m, { type: 'ticker', on: true, text: 'Hi' }, 100);
m = act(m, { type: 'ticker', text: 'Hello' }, 200);
t('ticker stamped when it comes on, not when its text changes', m.ticker.at === 100);
m = act(m, { type: 'goal', on: true }, 300);
m = act(m, { type: 'goal', delta: 1 }, 400);
t('goal stamped only on on/off', m.goal.at === 300);
m = act(m, { type: 'countdown', op: 'start' }, 500);
m = act(m, { type: 'countdown', op: 'pause' }, 600);
t('countdown stamped when it leaves idle, not on pause', m.countdown.at === 500);
m = act(m, { type: 'countdown', op: 'reset' }, 700);
t('and again when reset takes it off', m.countdown.at === 700);
m = act(m, { type: 'layer', id: 'logo', on: false }, 800);
t('a scene layer taken off air', m.layers.logo?.on === false && m.layers.logo.at === 800);
m = act(m, { type: 'layer', id: 'logo', on: false }, 900);
t('repeating the same switch keeps the first time', m.layers.logo.at === 800);
t('layer ids are checked', !parseShowAction({ type: 'layer', id: 'a b', on: true }).ok && !parseShowAction({ type: 'layer', id: 'x', on: 'yes' }).ok);
t('stored scene time is ignored (filled from the session)', normalizeShow({ ...m, scene: { id: 'z', at: 5 } }).scene.at === 0);
t('old stored shows read with zero times', normalizeShow({ countdown: {}, goal: { on: true }, ticker: {}, lowerThird: { title: 'X', on: true } }).lowerThird?.shownAt === 0);

// People's banner titles (one-press name banners) and a setup's saved banner list.
let p = act({ ...DEFAULT_SHOW }, { type: 'title', userId: 'u1', title: '  Host of\nthe show ' }, 1);
t('a title is cleaned and stored per person', p.titles.u1 === 'Host of the show');
p = act(p, { type: 'title', userId: 'u1', title: '' }, 2);
t('an empty title clears it', !('u1' in p.titles));
t('a title is capped', act(p, { type: 'title', userId: 'u2', title: 'x'.repeat(200) }, 3).titles.u2.length === SHOW_LIMITS.personTitle);
t('a title needs a person id and text', !parseShowAction({ type: 'title', userId: 'a b', title: 'x' }).ok && !parseShowAction({ type: 'title', userId: 'u1' }).ok);
let many = { ...DEFAULT_SHOW };
for (let i = 0; i < SHOW_LIMITS.titles + 5; i++) many = act(many, { type: 'title', userId: `u${i}`, title: 'T' }, i);
t('titles keep the newest within the limit', Object.keys(many.titles).length === SHOW_LIMITS.titles && 'u54' in many.titles && !('u0' in many.titles));
t('stored titles are read back clean', normalizeShow({ titles: { ok: ' A ', 'bad id': 'B', empty: '' } }).titles.ok === 'A' && Object.keys(normalizeShow({ titles: { 'bad id': 'B', empty: '' } }).titles).length === 0);
t('old shows have no titles', Object.keys(normalizeShow({}).titles).length === 0);
const okBanners = parseBanners({ banners: [{ title: 'Ada', subtitle: 'Guest' }, { title: 'Ada', subtitle: 'Guest' }, { title: 'Bo' }] });
t('a banner list is cleaned and de-duplicated', okBanners.ok && okBanners.banners.length === 2 && okBanners.banners[1].subtitle === '');
t('a banner needs a name', !parseBanners({ banners: [{ title: '  ' }] }).ok && !parseBanners({ banners: [{}] }).ok && !parseBanners({}).ok);
t('too many banners are refused', !parseBanners({ banners: Array.from({ length: BANNER_LIMITS.count + 1 }, (_, i) => ({ title: `B${i}` })) }).ok);
t('oversized banners are refused', !parseBanners({ banners: [{ title: 'x'.repeat(BANNER_LIMITS.title + 1) }] }).ok && !parseBanners({ banners: [{ title: 'x', subtitle: 5 }] }).ok);
t('stored banners are read back clean', normalizeBanners([{ title: 'A' }, null, { title: '' }, 'x']).length === 1 && normalizeBanners('nope').length === 0);

// Who may run it
t('host and producer run the show', canRunShow('host') && canRunShow('producer'));
t('guests and strangers cannot', !canRunShow('guest') && !canRunShow(null));
t('everyone in the session may read it', canReadShow('guest') && !canReadShow(null));

// A saved scene edit wins over the Show panel's switch for each layer it shows, hides or removes (owner bug 2026-12-18).
{
  const before = [{ layers: [{ id: 'logo', visible: true }, { id: 'title', visible: true }, { id: 'gone', visible: false }] }, { layers: [{ id: 'bg' }] }];
  const after = [{ layers: [{ id: 'logo', visible: false }, { id: 'title', visible: true }] }, { layers: [{ id: 'bg', visible: true }] }];
  const changed = visibilityChanges(before, after);
  t('hidden and removed layers are named, unchanged ones are not', changed.sort().join(',') === 'gone,logo', changed.join(','));
  t('a moved layer is not a visibility change', visibilityChanges([{ layers: [{ id: 'a', visible: true }] }], [{ layers: [{ id: 'a', visible: true }] }]).length === 0);
  const running = act(act(DEFAULT_SHOW, { type: 'layer', id: 'logo', on: true }, 10), { type: 'layer', id: 'title', on: false }, 20);
  const edited = afterSceneEdit(running, ['logo']);
  t('the edited layer loses its switch, others keep theirs', Boolean(edited && !('logo' in edited.layers) && edited.layers.title?.on === false));
  t('the write bumps rev', edited?.rev === running.rev + 1);
  t('nothing to drop: no write', afterSceneEdit(running, ['other']) === null && afterSceneEdit(DEFAULT_SHOW, ['logo']) === null);
}

if (failed) {
  process.stdout.write(`\n${failed} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nall show-state checks passed\n');
