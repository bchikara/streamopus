/**
 * Keyboard shortcuts on the account and the What's new panel, against a real Mongo:
 *  - shortcut rules: presets, action ids, combos of the frontend's form, at most 4 keys an action,
 *    browser keys (Cmd+W, Cmd+T...) refused; a set saved on one "device" is what another reads;
 *    null puts a set back to its defaults; the other set is untouched;
 *  - What's new: staff entries are plain text with a Cue path or https link (javascript:, //host
 *    and http refused); every add and removal writes a staff audit line first; a person sees the
 *    unread count, opening the panel clears it, a newer entry makes it 1 again, a dismissed entry
 *    is gone for that person only, and a removed entry is gone for everyone;
 *  - account deletion keeps no prefs row (collection listed in backups too).
 *
 *   run:   npx tsx src/services/shortcuts/__checks__/prefs-whatsnew-db.check.ts
 *   needs: a local mongod (a database of its own, utils/__checks__/checkDb).
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../../utils/__checks__/checkDb';
import { check, finish } from '../../__checks__/accountSeed';

process.env.MONGODB_URI = checkDbUri('prefs-whatsnew-db');

async function load() {
  return {
    rules: await import('../../../utils/shortcutPrefs'), shortcuts: await import('../shortcuts'), news: await import('../../whatsNew/entries'),
    StaffAudit: (await import('../../../models/StaffAudit')).StaffAudit, UserPrefs: (await import('../../../models/UserPrefs')).UserPrefs,
    backup: await import('../../backupPolicy'),
  };
}
type M = Awaited<ReturnType<typeof load>>;
const id = () => String(new mongoose.Types.ObjectId());

function ruleSteps(m: M): void {
  const ok = m.rules.readKeyPrefs({ preset: 'premiere', changed: { 'edit.split': ['mod+k', 'x', 'x'], 'studio.mic': ['shift+m'], 'view.zoomIn': ['=', '+'], 'play.toggle': [' '] } });
  check(typeof ok !== 'string' && ok.preset === 'premiere' && ok.changed['edit.split'].join() === 'mod+k,x', 'prefs read, keys de-duplicated', ok);
  check(m.rules.readKeyPrefs({ changed: { 'edit.split': ['mod+w'] } }) === 'That key belongs to the browser. Pick another.', 'Cmd+W refused');
  check(typeof m.rules.readKeyPrefs({ changed: { 'edit.split': ['mod+shift+t'] } }) === 'string', 'Cmd+Shift+T refused');
  check(typeof m.rules.readKeyPrefs({ changed: { 'edit.split': ['a', 'b', 'c', 'd', 'e'] } }) === 'string', 'five keys on one action refused');
  check(typeof m.rules.readKeyPrefs({ changed: { '__proto__.x': ['a'] } }) === 'string', 'odd action ids refused');
  check(typeof m.rules.readKeyPrefs({ changed: { 'edit.split': ['ctrl+alt+delete+x'] } }) === 'string', 'combos not of the form refused');
  check(typeof m.rules.readKeyPrefs({ preset: 'vim' }) === 'string', 'unknown preset refused');
  check(m.rules.storedKeyPrefs({ changed: { 'edit.split': ['mod+w'] } }) === null, 'a stored row with a refused key reads as defaults');
}

async function shortcutSteps(m: M): Promise<void> {
  const u = id();
  check((await m.shortcuts.getShortcuts(u)).editor === null, 'no row: defaults');
  await m.shortcuts.putShortcuts(u, 'editor', { preset: 'cue', changed: { 'edit.split': ['x'] } });
  await m.shortcuts.putShortcuts(u, 'studio', { preset: 'cue', changed: { 'studio.mic': ['shift+m'] } });
  const other = await m.shortcuts.getShortcuts(u);
  check(other.editor?.changed['edit.split']?.[0] === 'x' && other.studio?.changed['studio.mic']?.[0] === 'shift+m', 'another device reads both sets', other);
  let refused = '';
  await m.shortcuts.putShortcuts(u, 'editor', { changed: { 'edit.split': ['mod+t'] } }).catch((e: Error) => { refused = e.message; });
  check(/browser/.test(refused), 'a reserved key is refused on save', refused);
  await m.shortcuts.putShortcuts(u, 'editor', null);
  const reset = await m.shortcuts.getShortcuts(u);
  check(reset.editor === null && reset.studio !== null, 'reset puts one set back, the other kept', reset);
  check((await m.shortcuts.getShortcuts(id())).studio === null, 'another person sees only defaults');
}

async function newsSteps(m: M): Promise<void> {
  const staff = id();
  const [a, b] = [id(), id()];
  check(m.news.readEntry({ title: 'x', body: 'y', link: 'javascript:alert(1)' }) === 'The link must be a Cue path (starting with /) or an https address.', 'javascript: link refused');
  check(typeof m.news.readEntry({ title: 'x', body: 'y', link: '//evil.test/a' }) === 'string', 'protocol-relative link refused');
  check(typeof m.news.readEntry({ title: 'x', body: 'y', link: 'http://cue.test' }) === 'string', 'plain http refused');
  check(typeof m.news.readEntry({ title: '', body: 'y' }) === 'string', 'a title is required');
  const clean = m.news.readEntry({ title: ' New\u0000  editor ', body: 'Rebind any key.\n\n\n\nSettings.', link: '/dashboard/settings?s=shortcuts' });
  check(typeof clean !== 'string' && clean.title === 'New editor' && clean.body === 'Rebind any key.\n\nSettings.', 'plain text tidied', clean);
  if (typeof clean === 'string') return;
  const first = await m.news.addEntry(staff, clean);
  check((await m.StaffAudit.countDocuments({ action: 'whats-new.add', 'ref.id': first.id })) === 1, 'add is audited');
  let view = await m.news.whatsNewFor(a);
  check(view.unread === 1 && view.entries[0]?.link === '/dashboard/settings?s=shortcuts', 'a person sees one unread', view);
  await m.news.markSeen(a);
  check((await m.news.whatsNewFor(a)).unread === 0, 'opening the panel clears the dot');
  await new Promise((r) => setTimeout(r, 5));
  const second = await m.news.addEntry(staff, { title: 'Captions on YouTube', body: 'Publish with captions.', link: 'https://cue.example/help' });
  view = await m.news.whatsNewFor(a);
  check(view.unread === 1 && view.entries[0]?.id === second.id, 'a newer entry is unread again', view);
  check(await m.news.dismiss(a, first.id), 'dismiss');
  check(!(await m.news.whatsNewFor(a)).entries.some((e) => e.id === first.id), 'dismissed entry gone for that person');
  check((await m.news.whatsNewFor(b)).entries.length === 2, 'still there for another person');
  check(!(await m.news.dismiss(a, id())), 'dismissing an unknown entry is false (404)');
  check(await m.news.removeEntry(staff, second.id), 'staff remove');
  check((await m.StaffAudit.countDocuments({ action: 'whats-new.remove', 'ref.id': second.id })) === 1, 'removal is audited');
  check((await m.news.whatsNewFor(b)).entries.length === 1, 'a removed entry is gone for everyone');
  check(!(await m.news.removeEntry(staff, second.id)), 'removing twice is false');
}

async function main(): Promise<void> {
  await openCheckDb('prefs-whatsnew-db');
  const m = await load();
  try {
    ruleSteps(m);
    await shortcutSteps(m);
    await newsSteps(m);
    const kept = Object.values(m.backup.KEPT_COLLECTIONS).flat();
    check(kept.includes('userprefs') && kept.includes('whatsnewentries'), 'both collections are in the backup', kept.length);
    check(m.UserPrefs.collection.collectionName === 'userprefs', 'prefs collection name', m.UserPrefs.collection.collectionName);
  } finally {
    await closeCheckDb();
  }
  finish();
}

main().catch((e: unknown) => {
  process.stdout.write(`FAIL ${(e as Error).stack ?? String(e)}\n`);
  process.exit(1);
});
