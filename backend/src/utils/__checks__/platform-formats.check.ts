// Standalone check for clip platform formats (utils/platformFormats.ts, services/clipFormatService.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/platform-formats.check.ts
//
// Asserts the platform list (shapes, limits, output sizes), the length warning and tip, cleaning a
// request's targets, the shapes a clip needs, Trim to fit (the start without a score, the
// highest-scoring part with one, word edges, never longer than the limit), the safe zones, which made
// files are current (old single-file clips included), and that the frontend twin
// (frontend/lib/clips/platformFormats.ts) is the same file.

import fs from 'fs';
import path from 'path';
import {
  ASPECTS, DEFAULT_TARGETS, PLATFORMS, aspectsOf, cleanTargets, lengthLimit, lengthTip, lengthWarning,
  lengthWords, safeZoneFor, trimToFit, type Target,
} from '../platformFormats';
import { fitClip, formatState, renderFor, renderUpToDate, rendersOf, targetsOf } from '../../services/clipFormatService';
import type { IClipRender } from '../../models/Clip';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const t = (platform: Target['platform'], aspect: Target['aspect']): Target => ({ platform, aspect });
const spec = (id: string) => PLATFORMS.find((p) => p.id === id);

// The twin is the same file.
const here = (f: string) => fs.readFileSync(path.resolve(__dirname, f), 'utf8');
check(here('../platformFormats.ts') === here('../../../../frontend/lib/clips/platformFormats.ts'), 'frontend/lib/clips/platformFormats.ts is identical to the backend copy');

// Platforms: shapes and limits as the platforms state them.
check(spec('youtube')?.maxSec === null && spec('youtube')?.aspects.join() === '16:9', 'YouTube: 16:9, any length');
check(spec('shorts')?.maxSec === 180 && spec('shorts')?.aspects.join() === '9:16', 'Shorts: 9:16, 3 min');
check(spec('tiktok')?.maxSec === 600 && spec('tiktok')?.recommend?.minSec === 21 && spec('tiktok')?.recommend?.maxSec === 60, 'TikTok: 10 min, best 21-60 s');
check(spec('reels')?.maxSec === 180, 'Reels: 3 min');
check(spec('instagram')?.maxSec === 60 && spec('instagram')?.aspects.join() === '4:5,1:1', 'Instagram feed: 4:5 or 1:1, 60 s');
check(spec('linkedin')?.maxSec === 600 && spec('linkedin')?.aspects.join() === '1:1,16:9', 'LinkedIn: 1:1 or 16:9, 10 min');
check(spec('x')?.maxSec === 140 && spec('x')?.aspects.join() === '16:9,1:1', 'X: 16:9 or 1:1, 2:20');
check(PLATFORMS.every((p) => Boolean(p.safeZone) === p.aspects.includes('9:16')), 'every vertical platform, and only those, has a safe zone');
const sizes = Object.values(ASPECTS).map((a) => `${a.id}=${a.width}x${a.height}`).join(' ');
check(sizes === '9:16=1080x1920 1:1=1080x1080 4:5=1080x1350 16:9=1920x1080', 'output presets', sizes);
check(Object.values(ASPECTS).every((a) => Math.abs(a.width / a.height - a.w / a.h) < 1e-9), 'each preset has its own shape');

// Targets from a request.
check(typeof cleanTargets([]) === 'string', 'no targets is refused');
check(typeof cleanTargets([{ platform: 'myspace' }]) === 'string', 'an unknown platform is refused');
check(typeof cleanTargets([{ platform: 'youtube', aspect: '9:16' }]) === 'string', 'a shape the platform does not take is refused');
check(JSON.stringify(cleanTargets([{ platform: 'instagram' }, { platform: 'instagram', aspect: '1:1' }])) === JSON.stringify([t('instagram', '4:5')]), 'usual shape filled in, one per platform');
check(aspectsOf([t('x', '16:9'), t('tiktok', '9:16'), t('instagram', '1:1'), t('linkedin', '1:1')]).join() === '9:16,1:1,16:9', 'shapes needed, each once, fixed order');
check(aspectsOf(DEFAULT_TARGETS).join() === '9:16', 'the default makes one 9:16 file, as before');

// Limits, warning and tip.
check(lengthLimit([t('youtube', '16:9')]) === null, 'YouTube alone has no limit');
check(lengthLimit([t('tiktok', '9:16'), t('x', '16:9'), t('instagram', '4:5')])?.platform.id === 'instagram', 'the tightest limit wins');
check(lengthWarning(60, [t('instagram', '4:5')]) === null, 'exactly the limit fits');
check(lengthWarning(72, [t('instagram', '4:5')]) === 'Instagram feed takes up to 60 sec. This clip is 1 min 12 sec.', 'over the limit: one line', lengthWarning(72, [t('instagram', '4:5')]));
check(lengthWarning(150, [t('x', '16:9')])?.includes('2 min 20 sec') === true, 'X limit in words');
check(lengthWords(600) === '10 min' && lengthWords(45) === '45 sec', 'length words');
check(lengthTip(15, [t('tiktok', '9:16')])?.includes('21 to 60') === true && lengthTip(30, [t('tiktok', '9:16')]) === null, 'TikTok tip only outside 21-60 s');

// Trim to fit.
const words = Array.from({ length: 100 }, (_, k) => ({ start: k, end: k + 0.8 }));
const long = { startSec: 0, endSec: 100 };
check(trimToFit({ startSec: 0, endSec: 50 }, 60, words).kept === 'all', 'a clip that fits is left alone');
const start = trimToFit(long, 60, words);
check(start.kept === 'start' && start.startSec === 0 && start.endSec === 59.8, 'without a score: keeps the start, ends on a word end', start);
const best = trimToFit(long, 60, words, (s) => (s === 30 ? 10 : 1));
check(best.kept === 'best' && best.startSec === 30 && best.endSec === 89.8, 'with a score: the highest-scoring part', best);
check(best.endSec - best.startSec <= 60, 'never longer than the limit');
const flat = trimToFit(long, 60, words, () => 5);
check(flat.kept === 'start' && flat.startSec === 0, 'a tie keeps the start');
const bare = trimToFit({ startSec: 10, endSec: 200 }, 140, []);
check(bare.startSec === 10 && bare.endSec === 150 && bare.kept === 'start', 'no words: the start, to the second');

// Safe zones.
const vz = safeZoneFor([t('tiktok', '9:16'), t('reels', '9:16')], '9:16');
check(vz?.top === 0.11 && vz?.right === 0.13, 'the widest margins of the chosen vertical platforms', vz);
check(safeZoneFor([t('youtube', '16:9')], '9:16')?.bottom === 0.22, '9:16 with none chosen: every vertical platform');
check(safeZoneFor([t('youtube', '16:9')], '16:9') === null, 'no safe zone for 16:9');

// Made files.
const cut = { startSec: 10, endSec: 40, cropBias: 0.5 };
const file = (aspect: string, over: Partial<IClipRender> = {}): IClipRender => ({ aspect, s3Key: `k-${aspect}`, url: '', size: 1, width: 1, height: 1, ...cut, rendererVersion: 'clip-render-1', ...over });
const base = { status: 'ready', startSec: 10, endSec: 40 };
check(targetsOf({}).length === 3 && targetsOf({ targets: [] }).length === 3, 'no targets chosen: the vertical default');
const old = { ...base, s3Key: 'legacy', aspectRatio: '9:16' };
check(rendersOf(old).length === 1 && renderUpToDate(old), 'an old single-file clip counts as its 9:16 file');
check(renderFor(old)?.s3Key === 'legacy', 'the main file of an old clip downloads as before');
const multi = { ...base, targets: [t('tiktok', '9:16'), t('linkedin', '1:1')], renders: [file('9:16')], s3Key: 'k-9:16' };
check(!renderUpToDate(multi), 'a chosen shape not made yet means it must be made again');
check(JSON.stringify(formatState(multi)) === JSON.stringify([{ aspect: '9:16', made: true, upToDate: true }, { aspect: '1:1', made: false, upToDate: false }]), 'state of each shape', formatState(multi));
const both = { ...multi, renders: [file('9:16'), file('1:1')] };
check(renderUpToDate(both) && renderFor(both, '1:1')?.s3Key === 'k-1:1', 'both made: up to date, 1:1 downloads its own file');
check(!renderUpToDate({ ...both, adjustedEndSec: 35 }), 'a change after making makes the files out of date');
check(renderUpToDate({ ...both, status: 'suggested' }), 'nothing made yet is not out of date');

// Trim to fit through the detector's scoring: the part with the hook is kept.
const said = Array.from({ length: 90 }, (_, k) => ({ start: k, end: k + 0.8, text: k === 70 ? 'nobody talks about' : k === 72 ? 'why?' : 'word' }));
const fit = fitClip({ status: 'suggested', startSec: 0, endSec: 90, targets: [t('instagram', '4:5')] }, said, 90);
check(fit.kept === 'best' && fit.range.startSec > 10 && fit.range.startSec <= 70 && fit.range.endSec >= 72.8, 'keeps the part with the hook and the question', fit);
check(fit.range.endSec - fit.range.startSec <= 60 && fit.maxSec === 60, 'fits the 60 s feed limit');
const e2eWords = Array.from({ length: 89 }, (_, k) => ({ start: k + 0.2, end: k + 0.8, text: k === 70 ? 'nobody' : k === 71 ? 'talks' : k === 72 ? 'about' : k === 73 ? 'this?' : 'word' }));
const e2eFit = fitClip({ status: 'suggested', startSec: 0.2, endSec: 80.8, targets: [t('instagram', '1:1')] }, e2eWords, 90);
check(e2eFit.kept === 'best' && e2eFit.range.startSec === 14.2 && e2eFit.range.endSec === 73.8, 'the part kept fills the limit (no short late part), earliest with the hook', e2eFit);
const fitBare = fitClip({ status: 'suggested', startSec: 0, endSec: 90, targets: [t('instagram', '4:5')] }, [], 90);
check(fitBare.kept === 'start' && fitBare.range.startSec === 0 && fitBare.range.endSec === 60, 'no transcript: keeps the start');
check(fitClip({ status: 'suggested', startSec: 0, endSec: 90, targets: [t('youtube', '16:9')] }, said, 90).kept === 'all', 'no limit: nothing trimmed');

process.stdout.write(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
