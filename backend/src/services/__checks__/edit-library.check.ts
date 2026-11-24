/**
 * "All my edits" (services/editLibrary.ts): reading the query, the owner-only
 * filter, the order, the export aggregate and what each row says.
 * Run: npx tsx src/services/__checks__/edit-library.check.ts
 */
import mongoose from 'mongoose';
import {
  editListFilter, editListSort, escapeRegex, exportSummary, exportSummaryPipeline, isOutdated, libraryKeyOf, outdatedPipeline,
  pageWindow, parseEditListQuery, showScope, summariesBy, MAX_PAGE_SIZE, PAGE_SIZE, type ExportRowLean, type SummaryGroup,
} from '../editLibrary';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const oid = () => new mongoose.Types.ObjectId();
const USER = oid();
const OTHER_SHOW = oid();
const SHOW_A = oid();
const SHOW_B = oid();

// Reading the query.
const d = parseEditListQuery({});
check(d.q === '' && d.showId === null && d.has === 'all' && d.sort === 'recent' && d.page === 1 && d.limit === PAGE_SIZE, 'defaults', d);
const odd = parseEditListQuery({ q: { $ne: '' }, show: { $gt: '' }, has: 'everything', sort: { $natural: 1 }, page: '-3', limit: '100000' });
check(odd.q === '' && odd.showId === null && odd.has === 'all' && odd.sort === 'recent', 'operator objects and unknown words are ignored', odd);
check(odd.page === 1 && odd.limit === MAX_PAGE_SIZE, 'a negative page is not read; too large a limit is capped', odd);
check(parseEditListQuery({ limit: '500' }).limit === MAX_PAGE_SIZE, 'the limit is capped');
check(parseEditListQuery({ page: '3', limit: '10' }).page === 3, 'a page is read');
check(parseEditListQuery({ q: `  ${'x'.repeat(200)}  ` }).q.length === 80, 'search is trimmed and capped');
check(parseEditListQuery({ show: 'not-an-id' }).showId === null && parseEditListQuery({ show: String(SHOW_A) }).showId === String(SHOW_A), 'show must be an id');
check(parseEditListQuery({ has: 'outdated', sort: 'name' }).has === 'outdated' && parseEditListQuery({ sort: 'length' }).sort === 'length', 'filters and sorts are read');
check(JSON.stringify(pageWindow({ page: 3, limit: 24 })) === JSON.stringify({ skip: 48, limit: 24 }), 'page window');

// Ownership: the filter is always pinned to the caller and their shows.
const owned = [SHOW_A, SHOW_B];
check(showScope(owned, null).length === 2, 'no show: all of the caller\'s shows');
check(showScope(owned, String(SHOW_B)).length === 1 && String(showScope(owned, String(SHOW_B))[0]) === String(SHOW_B), 'their show: only it');
check(showScope(owned, String(OTHER_SHOW)).length === 0, 'someone else\'s show: nothing, not that show');
check(editListFilter({ userId: 'nobody', projectIds: owned }) === null, 'no valid caller: nothing is listed');
check(editListFilter({ userId: '{"$ne":null}', projectIds: owned }) === null, 'an operator string is not a caller');
const base = editListFilter({ userId: String(USER), projectIds: owned })!;
check(base.userId instanceof mongoose.Types.ObjectId && String(base.userId) === String(USER), 'pinned to the caller as an ObjectId', base);
check(JSON.stringify(base.projectId) === JSON.stringify({ $in: owned }), 'pinned to the caller\'s shows');
check(!('$or' in base) && !('_id' in base), 'no search, no export filter: nothing else');
const searched = editListFilter({ userId: String(USER), projectIds: owned, q: 'a.b*(c)', matchingProjectIds: [SHOW_A], matchingRecordingIds: [] })!;
const or = searched.$or as Array<Record<string, unknown>>;
check(Array.isArray(or) && or.length === 2, 'search matches the edit name or a matching show (no take matched)', or);
check(JSON.stringify(or[0]) === JSON.stringify({ name: { $regex: 'a\\.b\\*\\(c\\)', $options: 'i' } }), 'typed characters are matched literally', or[0]);
check(String(searched.userId) === String(USER) && JSON.stringify(searched.projectId) === JSON.stringify({ $in: owned }), 'search keeps the owner pin (it is ANDed, not ORed)');
check(new RegExp(escapeRegex('x+y?')).test('ax+y?b') && !new RegExp(escapeRegex('x+y')).test('xxy'), 'escapeRegex');
const only = [oid()];
const notIds = [oid()];
check(JSON.stringify(editListFilter({ userId: String(USER), projectIds: owned, onlyIds: only })!._id) === JSON.stringify({ $in: only }), 'exported / out of date: only those edits');
check(JSON.stringify(editListFilter({ userId: String(USER), projectIds: owned, notIds })!._id) === JSON.stringify({ $nin: notIds }), 'not exported: none of those');
check(JSON.stringify(editListFilter({ userId: String(USER), projectIds: owned, onlyIds: [] })!._id) === JSON.stringify({ $in: [] }), 'an empty "only" list lists nothing (it does not drop the filter)');

// Order.
check(JSON.stringify(editListSort('recent')) === JSON.stringify({ updatedAt: -1, _id: -1 }), 'recent: last changed first, ties by id');
check(JSON.stringify(editListSort('name')) === JSON.stringify({ name: 1, _id: 1 }), 'name: A to Z');
check(JSON.stringify(editListSort('length')) === JSON.stringify({ duration: -1, _id: -1 }), 'length: longest first');

// The aggregates are owner-only.
const ids = [oid(), oid()];
const pipe = exportSummaryPipeline(ids, String(USER));
const m = (pipe[0] as { $match: Record<string, unknown> }).$match;
check(String(m.userId) === String(USER) && JSON.stringify(m.editId) === JSON.stringify({ $in: ids }), 'page aggregate: the caller\'s exports of these edits only', m);
check(pipe.length === 4 && '$facet' in pipe[3], 'page aggregate: one query with ready and active facets');
check(JSON.stringify((pipe[1] as { $project: Record<string, number> }).$project).includes('"doc":0'), 'page aggregate leaves the stored documents out');
const outPipe = outdatedPipeline(String(USER), 'edits');
check(String((outPipe[0] as { $match: Record<string, unknown> }).$match.userId) === String(USER), 'out-of-date aggregate: the caller\'s exports only');
const look = (outPipe[3] as { $lookup: { pipeline: Array<{ $match: Record<string, unknown> }> } }).$lookup;
check(String(look.pipeline[0].$match.userId) === String(USER), 'out-of-date aggregate: joined only to the caller\'s edits');

// Out of date.
check(!isOutdated({ docHash: 'a', rev: 1 }, { docHash: 'a', rev: 9 }), 'same fingerprint: current, even after renames (rev moved)');
check(isOutdated({ docHash: 'a', rev: 5 }, { docHash: 'b', rev: 5 }), 'different fingerprint: out of date');
check(isOutdated({ rev: 2 }, { docHash: 'b', rev: 3 }), 'old export without a fingerprint: compared by revision');
check(!isOutdated({ rev: 3 }, { rev: 3 }), 'same revision, no fingerprints: current');

const row = (over: Partial<ExportRowLean>): ExportRowLean => ({ _id: oid(), status: 'ready', format: 'mp4', kind: 'video', resolution: '1080p', docHash: 'h1', rev: 2, createdAt: new Date('2026-11-20T10:00:00Z'), readyAt: new Date('2026-11-20T10:05:00Z'), ...over });
const group = (latest: ExportRowLean, n = 1): SummaryGroup => ({ _id: oid(), n, latest });
check(exportSummary({ docHash: 'h1', rev: 2 }).state === 'none' && exportSummary({ docHash: 'h1' }).ready === 0, 'no exports: none');
const current = exportSummary({ docHash: 'h1', rev: 4 }, group(row({}), 3));
check(current.state === 'ready' && current.ready === 3 && current.last?.outdated === false && current.last.readyAt === '2026-11-20T10:05:00.000Z', 'newest ready export matches: ready', current);
const stale = exportSummary({ docHash: 'h2', rev: 4 }, group(row({})));
check(stale.state === 'outdated' && stale.last?.outdated === true, 'newest ready export is from an earlier version: outdated', stale);
const busy = exportSummary({ docHash: 'h2', rev: 4 }, group(row({})), group(row({ status: 'rendering', progress: 1.7, etaSec: 30 }), 2));
check(busy.state === 'rendering' && busy.rendering?.count === 2 && busy.rendering.progress === 1 && busy.rendering.etaSec === 30 && busy.last?.outdated === true, 'rendering wins, keeps the last export for download, progress clamped', busy);
const again = exportSummary({ docHash: 'h1' }, group(row({ kind: 'gif', format: 'gif', fps: 15, gifWidth: 320, range: { from: 1, to: 4 }, preset: 'square', chapters: [{}] })));
check(again.last?.kind === 'gif' && again.last.fps === 15 && again.last.gifWidth === 320 && again.last.range?.to === 4 && again.last.preset === 'square' && again.last.chapters === true, 'the last export keeps what is needed to make it again', again.last);
const legacy = exportSummary({ rev: 1 }, group(row({ kind: undefined, format: 'mp3', docHash: undefined, rev: 1, readyAt: undefined })));
check(legacy.last?.kind === 'audio' && legacy.last.readyAt === '2026-11-20T10:00:00.000Z' && legacy.state === 'ready', 'an old row without kind or readyAt still reads', legacy.last);

const facets = summariesBy({ ready: [group(row({}))], active: [] });
check(facets.ready.size === 1 && facets.active.size === 0 && summariesBy(undefined).ready.size === 0, 'facets by edit id; an empty aggregate is fine');

const take = { _id: oid() };
check(libraryKeyOf(take) === `rec-${take._id}` && libraryKeyOf({ ...take, sessionId: SHOW_A }) === String(SHOW_A), 'library keys match the Library\'s');

process.stdout.write(`${failed ? 'FAILED' : 'ALL PASS'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
