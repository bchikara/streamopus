// Pure check of the asset library's rules (../rules.ts) and usage scan (../usageScan.ts): names and tags,
// folder moves (one level of nesting), what deleting a folder leaves, the in-use delete guard, which address
// a scene or the editor can use, and where sample setups, brands, edits and clips use a file.
//
//   run (from backend/):  npx tsx src/services/assets/__checks__/asset-rules.check.ts

import { assetFolderProblem, cleanName, cleanTags, deleteGuard, editorSoundSrcOf, folderDeletePlan, folderParentProblem, kindOfFile, nameFromFile, nextFolderName, sceneSrcOf } from '../rules';
import { refsIn, scanUsage, usagesOf } from '../usageScan';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) { pass++; return; }
  fail++;
  process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`);
}

// Names and tags
check(cleanName('  Logo   dark \n', 80) === 'Logo dark', 'name spaces collapsed');
check(cleanName('   ', 80) === null && cleanName(3, 80) === null, 'empty name refused');
check(nameFromFile('intro-music.mp3', 'x') === 'intro-music' && nameFromFile('', 'Untitled') === 'Untitled', 'name from the file, extension dropped');
check(JSON.stringify(cleanTags(['Logo', 'logo', ' #Brand ', '', 4, 'a,b'])) === JSON.stringify(['logo', 'brand', 'a b']), 'tags lowercased, deduplicated, # and commas dropped', cleanTags(['Logo', 'logo', ' #Brand ', '', 4, 'a,b']));
check(cleanTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length === 12, 'at most 12 tags');
check(cleanTags('logo').length === 0, 'tags must be a list');

// Folder moves
const folders = [{ id: 'A', parentId: null }, { id: 'B', parentId: null }, { id: 'A1', parentId: 'A' }];
check(folderParentProblem('B', null, folders) === null, 'any folder may go to the top level');
check(folderParentProblem('B', 'A', folders) === null, 'a folder without subfolders may go into a top-level folder');
check(folderParentProblem(null, 'A', folders) === null, 'a new folder may be made inside a top-level folder');
check(folderParentProblem('B', 'A1', folders) !== null, 'no second level of nesting');
check(folderParentProblem(null, 'A1', folders) !== null, 'no new folder inside a subfolder');
check(folderParentProblem('A', 'B', folders) !== null, 'a folder holding subfolders stays at the top');
check(folderParentProblem('A', 'A', folders) !== null, 'not inside itself');
check(folderParentProblem('B', 'gone', folders) !== null, 'missing parent refused');
check(assetFolderProblem('A1', folders) === null && assetFolderProblem(null, folders) === null, 'a file may go into any folder or out of all');
check(assetFolderProblem('gone', folders) !== null, 'a file cannot go into a missing folder');
check(nextFolderName(['New folder', 'new folder 2']) === 'New folder 3', 'next free folder name');

// Deleting a folder
check(JSON.stringify(folderDeletePlan('A', folders)) === JSON.stringify({ assetsTo: null, lift: ['A1'] }), 'top folder: files to the top, subfolders lifted');
check(JSON.stringify(folderDeletePlan('A1', folders)) === JSON.stringify({ assetsTo: 'A', lift: [] }), 'subfolder: files to its parent');
check(folderDeletePlan('gone', folders) === null, 'missing folder: nothing to do');

// Delete guard
check(deleteGuard(0, false).ok, 'unused: deleted');
const g = deleteGuard(3, false);
check(!g.ok && g.status === 409 && g.count === 3 && /Used in 3 places/.test(g.message) && /Remove anyway/.test(g.message), 'in use: asks first', g);
const one = deleteGuard(1, false);
check(!one.ok && /Used in 1 place\./.test(one.message), 'one place reads singular', one);
check(deleteGuard(3, true).ok, 'remove anyway: deleted');

// Which address a place can use
const U = '0f8fad5b-d9cb-469f-a165-70867728950e';
check(sceneSrcOf([`/api/setups/assets/${U}.mp3`]) === null, 'an editor sound is not public');
check(sceneSrcOf([`/api/setups/assets/${U}.mp3`, `/api/setups/assets/s-${U}.mp3`]) === `/api/setups/assets/s-${U}.mp3`, 'its scene copy is');
check(sceneSrcOf([`/api/setups/assets/${U}.png`]) === `/api/setups/assets/${U}.png`, 'pictures are public');
check(sceneSrcOf(['/uploads/backgrounds/x.png']) === null, 'a studio background needs a scene copy');
check(editorSoundSrcOf([`/api/setups/assets/s-${U}.mp3`]) === null && editorSoundSrcOf([`/api/setups/assets/${U}.wav`]) !== null, 'only private sound rows play in edits');
check(kindOfFile('a.webm') === 'video' && kindOfFile('a.svg') === 'image' && kindOfFile('a.m4a') === 'sound' && kindOfFile('a.pdf') === null, 'kind by extension');

// Usage scan over sample documents
const logo = `/api/setups/assets/${U}.png`;
const bed = `/api/setups/assets/s-${U}.mp3`;
const editSound = `/api/setups/assets/${U}.wav`;
const sources = [
  { place: 'setup' as const, id: 's1', name: 'Morning show', doc: { scenes: [{ layers: [{ type: 'image', props: { src: logo } }, { type: 'video', props: { src: bed, sound: true } }] }, { layers: [{ props: { src: logo } }] }] } },
  { place: 'brand' as const, id: 'b1', name: 'Main brand', doc: { logo } },
  { place: 'edit' as const, id: 'e1', name: 'Episode 4', doc: { timeline: { sounds: [{ src: editSound }], background: { image: logo } } } },
  { place: 'clip' as const, id: 'c1', name: 'Teaser', doc: { audiogram: { image: `uploads/setup-assets/${U}.png` } } },
  { place: 'template' as const, id: 't1', name: 'Empty', doc: { scenes: [] } },
  { place: 'setup' as const, id: 's2', name: 'Old', doc: { scenes: [{ layers: [{ props: { src: '/uploads/backgrounds/abc.jpg' } }] }] } },
];
check(refsIn({ a: [{ b: `x ${logo} y` }] }).length === 1, 'refs found at any depth, inside text');
const map = scanUsage(sources);
const logoUses = usagesOf([logo], map);
check(logoUses.length === 4, 'logo used in setup, brand, edit and clip (one entry each)', logoUses);
check(logoUses.find((u) => u.place === 'setup')?.href === '/dashboard/setups/s1/scenes', 'setup links to its scenes');
check(logoUses.find((u) => u.place === 'edit')?.href === '/dashboard/edit/e1', 'edit links to the editor');
check(logoUses.find((u) => u.place === 'clip')?.href === null, 'clip has no page of its own');
check(usagesOf([bed], map).length === 1, 'scene sound used once');
check(usagesOf([editSound], map).length === 1 && usagesOf([editSound], map)[0].name === 'Episode 4', 'editor sound used in the edit');
check(usagesOf([editSound, bed], map).length === 2, 'an asset with a copy counts both places');
check(usagesOf(['/uploads/backgrounds/abc.jpg'], map).length === 1, 'background addresses are scanned');
check(usagesOf([`/api/setups/assets/${U}.gif`], map).length === 0, 'unused file: no places');

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
