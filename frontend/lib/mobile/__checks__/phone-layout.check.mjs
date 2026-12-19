// Run (from frontend/): node lib/mobile/__checks__/phone-layout.check.mjs
// The screens a guest or reviewer opens on a phone must fit 360 px wide and
// the visible height. Flags, outside comments:
//   - 100vh in any form (100vh, h-screen, min-h-screen, max-h-screen): on
//     phones it includes the browser bars, so content sits under them. Use dvh.
//   - a fixed width over 360 px that applies at every size: w-[Npx] or
//     min-w-[Npx] with no breakpoint prefix (sm:, md:, ...), and inline
//     style width/minWidth. max-w-[...] is fine (a cap, not a size).
// A self-test first proves each rule catches what it should.
import fs from 'node:fs';
import path from 'node:path';

const PHONE_WIDTH = 360;

const ROOTS = [
  'app/join', 'app/review', 'app/watch', 'app/register', 'app/studio',
  'components/studio/guest', 'components/studio/greenroom', 'components/studio/backstage',
  'components/studio/interact', 'components/studio/prompter', 'components/studio/sidebars',
  'components/studio/show', 'components/studio/views', 'components/studio/upload',
  'components/studio/ChatSidebar.tsx', 'components/studio/ParticipantsSidebar.tsx',
  'components/studio/ScriptEditorPanel.tsx', 'components/studio/StudioControlBar.tsx',
  'components/studio/StudioTopBar.tsx', 'components/studio/VideoTile.tsx',
  'components/studio/ParticipantGrid.tsx', 'components/studio/Teleprompter.tsx',
  'components/studio/DeviceNotice.tsx', 'components/studio/ResumeCamera.tsx',
  'components/studio/DockDeviceList.tsx', 'components/studio/EmojiReactionPicker.tsx',
  'components/studio/HostPresence.tsx', 'components/studio/ReconnectingOverlay.tsx',
  'components/cue/Sheet.tsx',
  'components/tape/review', 'components/tape/webinar/EventShell.tsx', 'components/tape/webinar/WatchPage.tsx',
  'components/tape/webinar/RegisterPage.tsx', 'components/tape/webinar/RegisterForm.tsx',
];

function files(p) {
  if (!fs.existsSync(p)) return [];
  if (fs.statSync(p).isFile()) return /\.tsx?$/.test(p) ? [p] : [];
  return fs.readdirSync(p, { withFileTypes: true }).flatMap((e) => {
    if (e.name === '__checks__') return [];
    return files(path.join(p, e.name));
  });
}

/** Comments out, line numbers kept (block comments become blank lines). */
export function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line) => line.replace(/(^|[^:'"`\\])\/\/.*$/, '$1'))
    .join('\n');
}

const VH = /100vh|\b(?:min-|max-)?h-screen\b/g;
// No prefix allowed: a breakpoint (sm:w-[380px]) or a max- cap (max-w-) does not match.
const FIXED_CLASS = /(?<![\w:\-[])((?:min-)?w)-\[(\d+)px\]/g;
// Inline styles only: a CSS media query's min-width:640px in an arbitrary variant is not a size.
const FIXED_STYLE = /(?<![\w-])(width|minWidth)\s*:\s*['"]?(\d+)(?:px)?['"]?/g;

export function findProblems(src) {
  const out = [];
  stripComments(src).split('\n').forEach((line, i) => {
    for (const m of line.matchAll(VH)) out.push({ line: i + 1, what: `${m[0]} (use dvh)` });
    for (const m of line.matchAll(FIXED_CLASS)) if (Number(m[2]) > PHONE_WIDTH) out.push({ line: i + 1, what: `${m[0]} wider than a ${PHONE_WIDTH} px phone` });
    for (const m of line.matchAll(FIXED_STYLE)) if (Number(m[2]) > PHONE_WIDTH) out.push({ line: i + 1, what: `${m[1]}: ${m[2]} wider than a ${PHONE_WIDTH} px phone` });
  });
  return out;
}

let fail = 0;
const t = (name, ok) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };

t('self-test: flags min-h-screen', findProblems('<div className="min-h-screen" />').length === 1);
t('self-test: flags 100vh in a calc', findProblems('h-[calc(100vh-4rem)]').length === 1);
t('self-test: flags w-[380px]', findProblems('className="w-[380px] flex"').length === 1);
t('self-test: flags min-w-[560px]', findProblems('className="min-w-[560px]"').length === 1);
t('self-test: flags style width 400', findProblems('style={{ width: 400 }}').length === 1);
t('self-test: allows sm:w-[380px]', findProblems('className="sm:w-[380px]"').length === 0);
t('self-test: allows max-w-[880px]', findProblems('className="max-w-[880px]"').length === 0);
t('self-test: allows w-[360px] and w-[min(760px,100%)]', findProblems('className="w-[360px] w-[min(760px,100%)]"').length === 0);
t('self-test: allows 100dvh and h-dvh', findProblems('className="h-dvh min-h-[calc(100dvh-5rem)]"').length === 0);
t('self-test: allows a media query min-width in a variant', findProblems('className="[@media(min-width:640px)_and_(pointer:fine)]:hidden"').length === 0);
t('self-test: ignores comments', findProblems('// 100vh is wrong\n/* min-h-screen */ {/* w-[999px] */}').length === 0);
t('self-test: keeps URLs', findProblems('const u = "https://x.test"; <div className="h-screen" />').length === 1);

const all = ROOTS.flatMap(files);
t(`scanned ${all.length} files`, all.length > 40);
for (const f of all) {
  const problems = findProblems(fs.readFileSync(f, 'utf8'));
  t(`${f}${problems.length ? `: ${problems.map((p) => `line ${p.line} ${p.what}`).join('; ')}` : ''}`, problems.length === 0);
}

console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
