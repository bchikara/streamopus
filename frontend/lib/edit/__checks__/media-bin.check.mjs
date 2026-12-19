// Run: node --experimental-strip-types lib/edit/__checks__/media-bin.check.mjs
// The media bin's folders, sorting and search (lib/edit/mediaBin.ts): what the top level, a folder and a search
// list, sort orders, an item in one folder at a time, and names.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const B = await import('../mediaBin.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const item = (id, name, day, duration, more = {}) => ({ id, name, duration, createdAt: `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`, thumbnail: false, audioOnly: false, own: false, state: 'editable', ...more });
const items = [
  item('a', 'Interview 10', 3, 600), item('b', 'interview 2', 5, 90), item('c', 'Drone', 1, 30, { upload: true }),
  item('d', 'Logo', 4, 0, { upload: true, still: { width: 10, height: 10 } }), item('e', 'B-roll street', 2, 30, { upload: true }),
];
const ids = (list) => list.map((i) => i.id).join('');

// Sorting
t('newest first', ids(B.sortItems(items, 'newest')) === 'bdaec');
t('oldest first', ids(B.sortItems(items, 'oldest')) === 'ceadb');
t('name: natural order, case ignored ("interview 2" before "Interview 10")', ids(B.sortItems(items, 'name')) === 'ecbad', ids(B.sortItems(items, 'name')));
t('length: longest first, ties by name, pictures last', ids(B.sortItems(items, 'length')) === 'abecd', ids(B.sortItems(items, 'length')));
t('sorting does not change the list it was given', ids(items) === 'abcde');

// Folders
const folders = [{ id: 'f1', name: 'Shots', items: ['c', 'e', 'gone'], createdAt: '' }, { id: 'f2', name: 'Audio', items: ['e'], createdAt: '' }];
const top = B.binView(items, folders, null, '', 'newest');
t('top level: folders by name, then items in no folder', top.folders.map((f) => f.folder.id).join() === 'f2,f1' && ids(top.items) === 'bda');
t('folder counts: only present items, each in its first folder', top.folders.find((f) => f.folder.id === 'f1').count === 2 && top.folders.find((f) => f.folder.id === 'f2').count === 0);
const inside = B.binView(items, folders, 'f1', '', 'name');
t('inside a folder: its items, sorted, no folder rows', ids(inside.items) === 'ec' && inside.folders.length === 0);
t('a folder that is gone shows the top level', B.binView(items, folders, 'nope', '', 'newest').folders.length === 2);
const found = B.binView(items, folders, 'f1', 'interview', 'name');
t('search looks in every folder at once', ids(found.items) === 'ba' && found.folders.length === 0);
const roll = B.binView(items, folders, null, 'roll', 'name');
t('a hit says which folder it is in', roll.where.get('e') === 'Shots' && !roll.where.has('a'));

// Moving
const moved = B.withMove(folders, 'e', 'f2');
t('moved into a folder: out of the others', moved[0].items.join() === 'c,gone' && moved[1].items.join() === 'e');
const out = B.withMove(folders, 'c', null);
t('moved to the top level: in no folder', !out.some((f) => f.items.includes('c')));
t('folders not touched keep their object', B.withMove(folders, 'a', null)[0] === folders[0]);
t('same rule as the server: first folder listing an item', B.folderOf(folders).get('e') === 'f1');

// Names and words
t('names cleaned', B.cleanName('  Drone   over  the bay ', 120) === 'Drone over the bay' && B.cleanName('   ', 80) === '' && B.cleanName('x'.repeat(100), B.MAX_FOLDER_NAME).length === 80);
t('counts in words', B.countText(0) === 'Empty' && B.countText(1) === '1 item' && B.countText(3) === '3 items');
t('four sorts offered', B.SORTS.map((s) => s.label).join() === 'Newest,Oldest,Name,Length');

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('media-bin: all passed');
