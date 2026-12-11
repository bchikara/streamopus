// Standalone check for version history summaries and retention (collab-versions). Pure.
//
//   run (from backend/):  npx tsx src/utils/__checks__/doc-versions.check.ts
//
// Asserts: a setup's summary counts changed, added and removed scenes and names the layers
// whose words changed ("Lower third text"), renames and brand kit changes; a post's names the
// fields and the time; a webinar page's names the address, theme, speakers and thank-you; an
// edit's says length, cuts and captions; automatic versions older than the plan's days go,
// named ones never; every plan has version limits.

import { postDiff, setupDiff, webinarPageDiff, type SetupSnapshot } from '../docVersionDiff';
import { editDiff } from '../editVersionDiff';
import { versionsToThin } from '../versionThin';
import { PLANS } from '../../config/plans';
import type { EditDoc } from '../editSchema';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const layer = (id: string, name: string, props: Record<string, unknown>) => ({ id, name, type: 'widget', props });
const base: SetupSnapshot = {
  name: 'Weekly', quality: '1080p', brandId: null,
  scenes: [
    { id: 's1', name: 'Live', layers: [layer('l1', 'Lower third', { title: 'Maya', subtitle: 'Host' })] },
    { id: 's2', name: 'BRB', layers: [layer('l2', 'Title', { text: 'Back soon' })] },
    { id: 's3', name: 'End', layers: [] },
  ],
};
const next: SetupSnapshot = JSON.parse(JSON.stringify(base));
next.scenes[0].layers = [layer('l1', 'Lower third', { title: 'Maya Chen', subtitle: 'Host' })];
next.scenes[1].layers = [layer('l2', 'Title', { text: 'Back in 5' })];
next.scenes[2].name = 'Outro';
const said = setupDiff(base, next);
t('three scenes changed', said[0] === '3 scenes changed', JSON.stringify(said));
t('names the lower third text', said.includes('Lower third text'), JSON.stringify(said));
const more: SetupSnapshot = { ...base, name: 'Daily', brandId: 'b1', scenes: [...base.scenes, { id: 's4', name: 'New', layers: [] }] };
const said2 = setupDiff(base, more);
t('scene added, rename and brand kit named', said2.includes('1 scene added') && said2.includes('Renamed to Daily') && said2.includes('Brand kit changed'), JSON.stringify(said2));
t('removed scenes counted', setupDiff(base, { ...base, scenes: base.scenes.slice(0, 1) }).includes('2 scenes removed'));
t('first version describes the setup', setupDiff(null, base)[0] === '3 scenes');

const p1 = { fields: { title: 'A', description: 'x', privacy: 'private' }, scheduledAt: '2027-01-01T10:00:00.000Z' };
const p2 = { fields: { title: 'B', description: 'y', privacy: 'private' }, scheduledAt: '2027-01-02T10:00:00.000Z' };
t('post fields and time named', JSON.stringify(postDiff(p1, p2)) === JSON.stringify(['Title and description changed', 'Time changed']), JSON.stringify(postDiff(p1, p2)));

const w1 = { slug: null, brandId: null, page: { theme: 'light', speakers: [], agenda: [], thankYou: { message: '', redirectUrl: '' } } };
const w2 = { slug: 'launch', brandId: null, page: { theme: 'brand', speakers: [{ name: 'A' }], agenda: [], thankYou: { message: 'Thanks', redirectUrl: '' } } };
const ws = webinarPageDiff(w1, w2);
t('webinar page changes named', ws.includes('Address /register/launch') && ws.includes('Brand theme') && ws.includes('1 speaker added') && ws.includes('Thank-you page changed'), JSON.stringify(ws));

const doc = (clips: Array<[number, number]>, captions: boolean): EditDoc => ({
  v: 1, format: 'landscape', clips: clips.map(([start, end], i) => ({ id: `c${i}`, start, end })), people: {}, layouts: [], overlays: [], sounds: [],
  captions: { on: captions }, audio: { loudness: 'podcast' },
} as unknown as EditDoc);
const ed = editDiff(doc([[0, 60]], false), doc([[0, 20], [30, 60]], true));
t('edit summary: shorter, a cut more, captions on', ed.includes('10 s shorter') && ed.includes('1 cut more') && ed.includes('Captions on'), JSON.stringify(ed));

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 10);
const rows = [{ id: 'old', auto: true, at: now - 10 * DAY }, { id: 'named', auto: false, at: now - 400 * DAY }, { id: 'new', auto: true, at: now - 60_000 }];
const drop = versionsToThin(rows, now, 7);
t('automatic versions past the plan days go', drop.includes('old'));
t('named versions never go', !drop.includes('named'));
t('recent ones stay', !drop.includes('new'));
t('without plan days, the old behaviour', !versionsToThin(rows, now).includes('old'));
t('every plan has version limits', Object.values(PLANS).every((p) => p.versionDays > 0 && p.namedVersions > 0));
t('paid plans keep longer', PLANS.free.versionDays < PLANS.creator.versionDays && PLANS.pro.versionDays < PLANS.business.versionDays);

process.stdout.write(failed ? `\n${failed} FAILED\n` : '\nall passed\n');
process.exit(failed ? 1 : 0);
