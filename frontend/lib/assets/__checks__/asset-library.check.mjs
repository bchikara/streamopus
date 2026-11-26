// Run: node --experimental-strip-types lib/assets/__checks__/asset-library.check.mjs
// The asset library's search, filters, sort and folders (lib/assets/library.ts), as the Assets view and every
// "From your library" picker use them.
const L = await import('../library.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const a = (id, name, kind, day, more = {}) => ({ id, name, kind, src: `/api/setups/assets/${id}`, preview: '', sceneSrc: null, mime: '', sizeBytes: 0, folderId: null, tags: [], source: 'library', createdAt: `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`, usedIn: 0, ...more });
const list = [
  a('logo', 'Logo dark', 'image', 3, { tags: ['brand', 'logo'], usedIn: 4, sizeBytes: 50_000, folderId: 'F' }),
  a('intro', 'Intro sting', 'sound', 5, { tags: ['intro'], usedIn: 1, sizeBytes: 900_000, folderId: 'F1' }),
  a('broll', 'B-roll street 2', 'video', 1, { sizeBytes: 40_000_000 }),
  a('broll10', 'B-roll street 10', 'video', 2, { tags: ['outdoor'], folderId: 'G' }),
  a('bed', 'Music bed', 'sound', 4),
];
const folders = [{ id: 'F', name: 'Brand', parentId: null }, { id: 'F1', name: 'Sounds', parentId: 'F' }, { id: 'G', name: 'Footage', parentId: null }];
const ids = (l) => l.map((x) => x.id).join(',');
const q = (over) => ({ ...L.DEFAULT_QUERY, ...over });

// Search
t('by name, case ignored', ids(L.filterAssets(list, q({ text: 'LOGO' }))) === 'logo');
t('by tag', ids(L.filterAssets(list, q({ text: 'outdoor' }))) === 'broll10');
t('#tag looks at tags only', ids(L.filterAssets(list, q({ text: '#intro' }))) === 'intro');
t('by type word', ids(L.filterAssets(list, q({ text: 'music', sort: 'name' }))) === 'intro,bed', ids(L.filterAssets(list, q({ text: 'music', sort: 'name' }))));
t('every word must match', ids(L.filterAssets(list, q({ text: 'street video 10' }))) === 'broll10');
t('nothing matches', L.filterAssets(list, q({ text: 'zebra' })).length === 0);
t('empty search lists all', L.filterAssets(list, q({})).length === 5);

// Filters
t('type filter', ids(L.filterAssets(list, q({ kind: 'sound' }))) === 'intro,bed');
t('used only', ids(L.filterAssets(list, q({ use: 'used' }))) === 'intro,logo');
t('unused only', ids(L.filterAssets(list, q({ use: 'unused' }))) === 'bed,broll10,broll');
t('type and use together', ids(L.filterAssets(list, q({ kind: 'video', use: 'used' }))) === '');

// Sort
t('newest', ids(L.sortAssets(list, 'newest')) === 'intro,bed,logo,broll10,broll');
t('oldest', ids(L.sortAssets(list, 'oldest')) === 'broll,broll10,logo,bed,intro');
t('name, natural numbers', ids(L.sortAssets(list, 'name')) === 'broll,broll10,intro,logo,bed', ids(L.sortAssets(list, 'name')));
t('largest', L.sortAssets(list, 'size')[0].id === 'broll');
t('most used', ids(L.sortAssets(list, 'most-used').slice(0, 2)) === 'logo,intro');

// Folders
t('top-level folder includes its subfolder', ids(L.filterAssets(list, q({ folderId: 'F' }), folders)) === 'intro,logo');
t('subfolder shows only its own', ids(L.filterAssets(list, q({ folderId: 'F1' }), folders)) === 'intro');
t('search ignores the open folder', ids(L.filterAssets(list, q({ folderId: 'G', text: 'logo' }))) === 'logo');
t('folders at the top', L.foldersAt(folders, null).map((f) => f.id).join(',') === 'F,G');
t('subfolders of one', L.foldersAt(folders, 'F').map((f) => f.id).join(',') === 'F1');
t('move targets labelled with their parent', JSON.stringify(L.moveTargets(folders).map((m) => m.label)) === JSON.stringify(['Brand', 'Brand / Sounds', 'Footage']));

// Tags, pickers, sizes
t('all tags, most common first', L.allTags([...list, a('x', 'X', 'image', 1, { tags: ['brand'] })])[0] === 'brand');
t('typed tags cleaned', JSON.stringify(L.parseTags(' Brand, #logo,brand ,, ')) === JSON.stringify(['brand', 'logo']));
t('picker offers the asked type', ids(L.pickable(list, 'image')) === 'logo' && L.pickable(list, 'any').length === 5);
t('sizes read plainly', L.formatBytes(0) === '0 MB' && L.formatBytes(50_000) === '50 KB' && L.formatBytes(2_500_000) === '2.5 MB' && L.formatBytes(3.2e9) === '3.2 GB');
t('storage line', L.storageText({ libraryBytes: 2_500_000, accountBytes: 1e9, limitBytes: 5e9, plan: 'Free' }) === 'Library 2.5 MB. Everything you store: 1.0 GB of 5.0 GB on Free (20%).', L.storageText({ libraryBytes: 2_500_000, accountBytes: 1e9, limitBytes: 5e9, plan: 'Free' }));

console.log(fail ? `${fail} failed` : 'ALL PASS');
process.exit(fail ? 1 : 0);
