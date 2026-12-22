// Standalone check for the Trash rules (utils/trashRules.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/trash-rules.check.ts
//
// Asserts: 30 days, the purge date and cutoff, the days-left count (never negative), the filters (null
// matches old rows without the field), the kinds, and who may trash, restore and delete forever: editors
// and up trash and restore; owners and admins delete anything forever; an editor only what they deleted;
// viewers and outsiders nothing.

import { IN_TRASH, NOT_TRASHED, TRASH_DAYS, canPurge, canTrash, daysLeft, isTrashKind, isTrashablePost, purgeAt, purgeCutoff } from '../trashRules';

let failed = 0;
const t = (name: string, ok: boolean): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}\n`);
};

const DAY = 86_400_000;
const at = new Date('2026-12-01T10:00:00Z');

t('items stay 30 days', TRASH_DAYS === 30);
t('purged 30 days after the delete', purgeAt(at).getTime() === at.getTime() + 30 * DAY);
t('cutoff is 30 days before now', purgeCutoff(at.getTime() + 30 * DAY).getTime() === at.getTime());
t('a fresh delete has 30 days left', daysLeft(at, at.getTime()) === 30);
t('half a day in still says 30 (rounded up)', daysLeft(at, at.getTime() + DAY / 2) === 30);
t('29.5 days in says 1 day left', daysLeft(at, at.getTime() + 29.5 * DAY) === 1);
t('past the date says 0, never negative', daysLeft(at, at.getTime() + 40 * DAY) === 0);
t('not trashed = deletedAt null (also matches a missing field)', NOT_TRASHED.deletedAt === null);
t('in trash = deletedAt is a date', JSON.stringify(IN_TRASH) === JSON.stringify({ deletedAt: { $type: 'date' } }));
t('kinds: take, edit, episode', isTrashKind('take') && isTrashKind('edit') && isTrashKind('episode') && !isTrashKind('studio') && !isTrashKind(null));
t('kinds added for soft delete: show, session, post, meeting, memory', ['show', 'session', 'post', 'meeting', 'memory'].every(isTrashKind));
t('only posts that never went out go to the Trash', isTrashablePost('scheduled') && isTrashablePost('waiting') && isTrashablePost('failed') && isTrashablePost('cancelled') && !isTrashablePost('published') && !isTrashablePost('uploading') && !isTrashablePost('processing') && !isTrashablePost('inbox'));

t('viewer cannot trash or restore', !canTrash('viewer'));
t('outsider cannot trash', !canTrash(null) && !canTrash(undefined));
t('editor, admin and owner can trash and restore', canTrash('editor') && canTrash('admin') && canTrash('owner'));

t('owner deletes forever anything', canPurge('owner', 'u1', 'someone-else') && canPurge('owner', 'u1', null));
t('admin deletes forever anything', canPurge('admin', 'u1', 'someone-else'));
t('editor deletes forever what they deleted', canPurge('editor', 'u1', 'u1'));
t('editor cannot delete forever what someone else deleted', !canPurge('editor', 'u1', 'u2'));
t('editor cannot delete forever when nobody is recorded as the deleter', !canPurge('editor', 'u1', null));
t('viewer never deletes forever, even their own id', !canPurge('viewer', 'u1', 'u1'));
t('outsider never deletes forever', !canPurge(null, 'u1', 'u1'));

if (failed) { process.stdout.write(`\n${failed} failed\n`); process.exit(1); }
process.stdout.write('\nall trash rule checks passed\n');
