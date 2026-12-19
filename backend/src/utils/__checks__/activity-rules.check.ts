// Standalone check for the activity log rules (utils/activityRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/activity-rules.check.ts
//
// Asserts: every action belongs to a type and every type has actions; saves fold into one entry per
// working session (same person, same thing, same debounced action, within 30 minutes) and nothing else
// folds; the list filter is always scoped to the workspace or show it was given, and a person, type or
// date in the query only narrows it; the query parser ignores what it does not understand; invite
// addresses are hidden from members who do not manage people; entries are kept a year.

import {
  ACTIVITY_ACTIONS, ACTIVITY_TTL_SECONDS, ACTIVITY_TYPES, actionsOfType, activityFilter, DEBOUNCED, foldsInto, MAX_PAGE_SIZE,
  PAGE_SIZE, endpointLogName, parseActivityQuery, visibleEntry, SESSION_GAP_MS, typeOf, visibleTargetName, type ActivityAction,
} from '../activityRules';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

// ---- Types
t('every type has actions', ACTIVITY_TYPES.every((ty) => actionsOfType(ty).length > 0));
t('every action has exactly one type', ACTIVITY_ACTIONS.every((a) => ACTIVITY_TYPES.filter((ty) => actionsOfType(ty).includes(a)).length === 1));
t('review links and comments are under review', typeOf('review_link.created') === 'review' && typeOf('comment.resolved') === 'review');
t('workspace rules are under member', typeOf('workspace.settings') === 'member');
t('approvals have their own type', actionsOfType('approval').length === 5);

// ---- Debounce
const at = (min: number) => new Date(Date.UTC(2026, 10, 25, 10, 0) + min * 60_000);
const prev = (over: Partial<{ actorId: string | null; action: ActivityAction; targetId: string; lastAt: Date }> = {}) => ({ actorId: 'u1', action: 'edit.saved' as ActivityAction, targetId: 'e1', lastAt: at(0), ...over });
const next = (over: Partial<{ actorId: string | null; action: ActivityAction; targetId: string; at: Date }> = {}) => ({ actorId: 'u1', action: 'edit.saved' as ActivityAction, targetId: 'e1', at: at(5), ...over });
t('saves are debounced, setup changes and repeated downloads too', DEBOUNCED.has('edit.saved') && DEBOUNCED.has('setup.changed') && DEBOUNCED.has('export.downloaded'));
t('a save 5 min after the last one folds in', foldsInto(prev(), next()));
t('a save exactly at the gap folds in', foldsInto(prev(), next({ at: at(SESSION_GAP_MS / 60_000) })));
t('a save after the gap starts a new entry', !foldsInto(prev(), next({ at: at(31) })));
t('the gap is counted from the last save, so a long session stays one entry', foldsInto(prev({ lastAt: at(55) }), next({ at: at(80) })));
t('another person saving starts their own entry', !foldsInto(prev(), next({ actorId: 'u2' })));
t('another edit starts its own entry', !foldsInto(prev(), next({ targetId: 'e2' })));
t('a different action never folds', !foldsInto(prev({ action: 'edit.renamed' }), next({ action: 'edit.saved' })));
t('actions that are not debounced never fold', !foldsInto(prev({ action: 'export.created' }), next({ action: 'export.created' })));
t('someone without an account never folds', !foldsInto(prev({ actorId: null }), next({ actorId: null })));
t('nothing to fold into', !foldsInto(null, next()));
t('a clock going backwards does not fold', !foldsInto(prev({ lastAt: at(10) }), next({ at: at(5) })));

// ---- Scope and query
const id = (s: string) => `ID(${s})`;
const W = 'ID(ws)';
const q0 = parseActivityQuery({});
t('an empty query reads a page of the default size', q0.limit === PAGE_SIZE && !q0.actor && !q0.type && !q0.from && !q0.to && !q0.before);
t('the limit is capped', parseActivityQuery({ limit: '5000' }).limit === MAX_PAGE_SIZE);
t('junk in the query is ignored', (() => { const q = parseActivityQuery({ actor: { $ne: null }, type: 'everything', from: 'yesterday', before: 'x' }); return !q.actor && !q.type && !q.from && !q.before; })());
const day = parseActivityQuery({ from: '2026-11-01', to: '2026-11-02' });
t('a day range covers both whole days (UTC)', day.from?.toISOString() === '2026-11-01T00:00:00.000Z' && day.to?.toISOString() === '2026-11-02T23:59:59.999Z');
const full = parseActivityQuery({ actor: 'a'.repeat(24), type: 'edit', from: '2026-11-01', before: 'b'.repeat(24) });
const f = activityFilter({ workspaceId: W }, full, id);
t('the filter keeps the workspace scope', f.workspaceId === W);
t('a person narrows by actor', f.actorId === id('a'.repeat(24)));
t('a type narrows to its actions', JSON.stringify(f.action) === JSON.stringify({ $in: actionsOfType('edit') }));
t('dates narrow by time', typeof f.at === 'object' && f.at !== null && '$gte' in (f.at as object));
t('paging goes to older ids', JSON.stringify(f._id) === JSON.stringify({ $lt: id('b'.repeat(24)) }));
const show = activityFilter({ projectId: 'ID(show)' }, parseActivityQuery({ workspaceId: 'ID(other)', projectId: 'ID(other)' }), id);
t('a show scope stays the show, whatever the query says', show.projectId === 'ID(show)' && !('workspaceId' in show));
const ws = activityFilter({ workspaceId: W }, parseActivityQuery({ workspaceId: 'ID(other)' }), id);
t('a workspace scope cannot be widened by the query', ws.workspaceId === W && Object.keys(ws).length === 1);

// ---- Privacy and retention
t('invite addresses are hidden from members who do not manage people', visibleTargetName('member.invited', 'a@b.co', false) === 'someone');
t('owners and admins see the address', visibleTargetName('member.invited', 'a@b.co', true) === 'a@b.co');
t('other names show to everyone', visibleTargetName('member.joined', 'Ann', false) === 'Ann');
t('keys and webhooks are under developer', actionsOfType('developer').length === 7 && typeOf('api_key.rolled') === 'developer' && typeOf('webhook.disabled') === 'developer');
t('an endpoint\'s host is hidden from members who do not manage people', visibleTargetName('webhook.created', 'hooks.example.com', false) === 'an endpoint' && visibleTargetName('webhook.created', 'hooks.example.com', true) === 'hooks.example.com');
const keyLine = { action: 'api_key.created' as ActivityAction, name: 'Zapier prod', detail: 'personal key: posts:write', actorId: 'u2' };
const member = { userId: 'u1', managesPeople: false };
const seen = visibleEntry(keyLine, member);
t('a plain member does not see another member\'s key name or permissions', seen.name === 'an API key' && seen.detail === undefined);
t('a plain member sees their own key line in full', visibleEntry(keyLine, { userId: 'u2', managesPeople: false }).name === 'Zapier prod' && visibleEntry(keyLine, { userId: 'u2', managesPeople: false }).detail === 'personal key: posts:write');
t('an owner or admin sees every key line in full', visibleEntry(keyLine, { userId: 'u9', managesPeople: true }).detail === 'personal key: posts:write');
const hookLine = visibleEntry({ action: 'webhook.created', name: 'hooks.example.com', detail: 'post.failed', actorId: 'u1' }, member);
t('a plain member sees webhook lines without host or detail, even their own', hookLine.name === 'an endpoint' && hookLine.detail === undefined);
t('other lines keep their detail for everyone', visibleEntry({ action: 'show.renamed', name: 'Ep 2', detail: 'from Ep 1', actorId: 'u2' }, member).detail === 'from Ep 1');
t('an endpoint is logged by host only, never its path or query (receivers put secrets there)', endpointLogName('https://hooks.zapier.com/hooks/catch/123/abcSECRET/?token=xyz') === 'hooks.zapier.com' && endpointLogName('nope') === 'an endpoint');
t('entries are kept one year', ACTIVITY_TTL_SECONDS === 365 * 24 * 3600);

if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
process.stdout.write('\nall activity rule checks passed\n');
