// Run: node --experimental-strip-types lib/tools/__checks__/tools.check.mjs
// The tool registry (lib/tools/registry.ts): every tool is reachable from the Tools hub, ⌘K and the quick actions
// on a recording; "can Cue ..." questions are answered with the right tool; ids and tabs match the server
// (backend services/tools/toolRules.ts); and the screens are wired to the registry, not to their own lists.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, findTools, helpAnswers, isQuestion, recordingActions, resultHref, searchWords, toolById, toolCommands, toolHref, uploadKey } from '../registry.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const front = path.resolve(here, '../../..');
const read = (p) => fs.readFileSync(path.join(front, p), 'utf8');
let fail = 0;
const t = (name, got, want) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) { fail++; console.log('FAIL', name, 'got', g, 'want', w); } else console.log('ok  ', name);
};
const ids = TOOLS.map((x) => x.id);

// Every tool, every way in.
t('six tools', ids, ['transcript', 'clips', 'captions', 'clean-audio', 'chapters', 'translate']);
t('hub shows every tool with nothing typed', findTools('').map((x) => x.id), ids);
t('⌘K has a command per tool', toolCommands().map((c) => c.tool), ids);
t('⌘K commands open the hub on their tool', toolCommands().map((c) => c.href), ids.map((id) => `/dashboard/tools?tool=${id}`));
const rec = { key: 'rec-0123456789abcdef01234567', id: '0123456789abcdef01234567', name: 'Episode 12' };
t('quick actions on a recording cover every tool', recordingActions(rec).map((a) => a.tool), ids);
t('quick action labels name the recording', recordingActions(rec)[1].label, 'Make clips from Episode 12');
t('every tool has a one-line description', TOOLS.every((x) => x.line.length > 20 && x.line.length < 90), true);
t('commands read as tasks', toolCommands().map((c) => c.label), ['Transcribe a file', 'Make clips from a file', 'Add captions to a file', 'Clean audio of a file', 'Chapters and show notes for a file', 'Translate a file']);

// Where results land.
t('clips land on Moments', resultHref(rec, 'clips'), '/dashboard/library/rec-0123456789abcdef01234567?take=0123456789abcdef01234567&tab=moments&tool=clips');
t('clean audio lands on Overview', resultHref(rec, 'clean-audio'), '/dashboard/library/rec-0123456789abcdef01234567?take=0123456789abcdef01234567&tool=clean-audio');
t('captions land on the transcript', resultHref(rec, 'captions').includes('tab=transcript&tool=captions'), true);
t('an upload is listed as rec-<id>', uploadKey('abc'), 'rec-abc');
t('drop link', toolHref(undefined, true), '/dashboard/tools?drop=1');
t('unknown tool', toolById('delete'), undefined);

// Search and "can Cue ..." answers.
t('question filler dropped', searchWords('Can Cue add subtitles?'), ['add', 'subtitles']);
t('only filler keeps the words', searchWords('my video'), ['my', 'video']);
t('questions recognised', [isQuestion('can cue transcribe'), isQuestion('how do I make shorts'), isQuestion('subtitles?'), isQuestion('episode 12')], [true, true, true, false]);
const answer = (q) => helpAnswers(q).map((a) => a.tool);
t('subtitles -> captions (and translate)', answer('Can Cue add subtitles?').includes('captions'), true);
t('remove noise -> clean audio', answer('can cue remove background noise'), ['clean-audio']);
t('shorts -> clips', answer('how do I make shorts'), ['clips']);
t('spanish -> translate', answer('can Cue translate to Spanish?'), ['translate']);
t('speech to text -> transcript', answer('can cue do speech to text?'), ['transcript']);
t('timestamps -> chapters', answer('can cue make youtube timestamps'), ['chapters']);
t('not a question, no answers', helpAnswers('transcribe'), []);
t('answers say yes', helpAnswers('can cue clean audio?')[0]?.label, 'Yes, Cue can: Clean audio');
t('hub search by a word part', findTools('transcri')[0].id, 'transcript');
t('hub search finds nothing for nonsense', findTools('zzzqqq'), []);

// Same ids and tabs as the server.
const server = fs.readFileSync(path.resolve(front, '../backend/src/services/tools/toolRules.ts'), 'utf8');
const serverIds = server.match(/TOOL_IDS = \[([^\]]+)\]/)?.[1].match(/'([^']+)'/g)?.map((x) => x.slice(1, -1));
t('ids match the server', serverIds, ids);
const tabs = Object.fromEntries([...server.matchAll(/'?([a-z-]+)'?: '(transcript|moments|overview)'/g)].map((m) => [m[1], m[2]]));
t('tabs match the server', ids.map((id) => tabs[id]), TOOLS.map((x) => x.tab));

// Wiring: each surface reads the registry.
const uses = (file, ...needles) => needles.every((n) => read(file).includes(n));
t('app bar has a Tools place', uses('components/tape/app/AppBar.tsx', "place: 'tools'", "href: '/dashboard/tools'"), true);
t('hub lists findTools and has a visible search box', uses('components/tape/tools/ToolsPage.tsx', 'findTools(q)', 'What do you want to do?'), true);
t('global ⌘K carries every tool', uses('components/tape/app/GlobalSearch.tsx', '...toolCommands()'), true);
t('home ⌘K carries every tool', uses('components/tape/home/CallSheetHome.tsx', '...toolCommands()'), true);
t('⌘K answers questions', uses('components/tape/home/CommandK.tsx', 'helpAnswers(q)'), true);
t('quick actions read the registry', uses('components/tape/tools/QuickActions.tsx', 'recordingActions(recording)'), true);
t('Library rows and the take page have quick actions', uses('components/tape/library/LibraryPage.tsx', '<QuickActions') && uses('components/tape/library/SessionPage.tsx', '<QuickActions'), true);
t('take page ⌘K has this recording\'s tools', uses('components/tape/library/SessionPage.tsx', 'commands={tools.commands}'), true);
t('Today and Library have Drop a file', uses('components/tape/home/CallSheetHome.tsx', '<DropFile') && uses('components/tape/library/LibraryPage.tsx', '<DropFile'), true);
t('every take-page target exists', ['captions', 'chapters', 'translate'].every((x) => read('components/tape/library/SessionTranscript.tsx').includes(`data-tool-target="${x}"`)) && read('components/tape/library/SessionPage.tsx').includes('data-tool-target="clean-audio"'), true);
t('the checklist never opens by itself', !/useState\(true\)/.test(read('components/tape/onboarding/ChecklistLauncher.tsx')) && !read('components/tape/home/CallSheetHome.tsx').includes('GettingStarted'), true);

if (fail) { console.log(`${fail} failed`); process.exit(1); }
