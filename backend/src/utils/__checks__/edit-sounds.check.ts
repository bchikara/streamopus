/**
 * Added sounds in the edit document: who may use an uploaded sound
 * (soundFileOf), a sound kept with a moment of the take (anchoredAt, and the
 * sanitizer re-deriving `at` from it), mute, kind, and version thinning
 * (utils/versionThin.ts).
 * Run: npx tsx src/utils/__checks__/edit-sounds.check.ts
 */
import { anchoredAt, soundFileOf } from '../editSounds';
import { sanitizeEditDoc } from '../editSchema';
import { MAX_AUTO, versionsToThin } from '../versionThin';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

const F = '0f8fad5b-d9cb-469f-a165-70867728950e';
check(soundFileOf(`/api/setups/assets/${F}.mp3`) === `${F}.mp3`, 'an uploaded sound is recognised by its address');
check(soundFileOf(`/api/setups/assets/${F}.mp4`) === null, 'a scene video is not an uploaded sound');
check(soundFileOf('https://example.com/a.mp3') === null && soundFileOf(`/api/setups/assets/../${F}.mp3`) === null, 'outside and odd addresses are not uploaded sounds');

// CUT keeps 0-10, 20-30, 50-60 of a 100 s take; edited 0-10 | 10-20 | 20-30.
const clips = [{ start: 0, end: 10 }, { start: 20, end: 30 }, { start: 50, end: 60 }];
check(anchoredAt(clips, 4) === 4, 'a moment in the first clip');
check(anchoredAt(clips, 25) === 15, 'a moment after a cut moves earlier with its content');
check(anchoredAt(clips, 55) === 25, 'a moment in the last clip');
check(anchoredAt(clips, 40) === 30, 'a moment that was cut is parked at the end of the edit');
check(anchoredAt([{ start: 50, end: 60 }, { start: 0, end: 10 }], 5) === 15, 'reordered clips are followed');

const base = { clips: clips.map((c, i) => ({ id: `k${i}`, ...c })), layouts: [{ at: 0, kind: 'grid' }] };
const sound = { id: 's1', src: `/api/setups/assets/${F}.mp3`, name: 'Ding', at: 99, start: 0, end: 1.5, volume: 1 };
const one = sanitizeEditDoc({ ...base, sounds: [{ ...sound, anchor: 25, kind: 'effect' }] }, 100);
check(one.ok && one.doc.sounds[0].at === 15 && one.doc.sounds[0].anchor === 25 && one.doc.sounds[0].kind === 'effect', 'the server re-derives `at` from the anchor', one.ok ? one.doc.sounds[0] : one);
const cut = sanitizeEditDoc({ ...base, sounds: [{ ...sound, anchor: 40 }] }, 100);
check(cut.ok && cut.doc.sounds[0].at === 30, 'an anchored sound on a cut moment starts at the end, so the export leaves it out');
const free = sanitizeEditDoc({ ...base, sounds: [{ ...sound, at: 7, kind: 'loud' }] }, 100);
check(free.ok && free.doc.sounds[0].at === 7 && free.doc.sounds[0].anchor === undefined && free.doc.sounds[0].kind === undefined, 'a free sound keeps its edited time; an unknown kind is dropped');
const muted = sanitizeEditDoc({ ...base, sounds: [{ ...sound, volume: 0, unmuteTo: 0.15 }, { ...sound, id: 's2', volume: 0.5, unmuteTo: 0.9 }] }, 100);
check(muted.ok && muted.doc.sounds[0].unmuteTo === 0.15 && muted.doc.sounds[1].unmuteTo === undefined, 'the volume to come back to is kept only while muted');
const ops = sanitizeEditDoc({ ...base, sounds: [{ ...sound, src: { $ne: '' } }, { ...sound, id: { $gt: '' } }] }, 100);
check(ops.ok && ops.doc.sounds.length === 1 && typeof ops.doc.sounds[0].id === 'string', 'operator objects in a sound are dropped');

// Thinning: named never go; recent autos all stay; older ones one per hour, day, week; at most MAX_AUTO.
const NOW = Date.UTC(2026, 10, 20, 12);
const H = 3600_000;
const stamps = [
  { id: 'named-old', auto: false, at: NOW - 400 * 24 * H },
  { id: 'a-now1', auto: true, at: NOW - 10 * 60_000 }, { id: 'a-now2', auto: true, at: NOW - 20 * 60_000 },
  { id: 'a-3h-1', auto: true, at: NOW - 3 * H + 60_000 }, { id: 'a-3h-2', auto: true, at: NOW - 3 * H + 120_000 },
  { id: 'a-5d-1', auto: true, at: NOW - 5 * 24 * H }, { id: 'a-5d-2', auto: true, at: NOW - 5 * 24 * H - 60_000 },
];
const drop = versionsToThin(stamps, NOW);
check(!drop.includes('named-old') && !drop.includes('a-now1') && !drop.includes('a-now2'), 'named and last-hour versions are kept', drop);
check(drop.includes('a-3h-1') && !drop.includes('a-3h-2'), 'of two in the same hour a few hours ago, the newer stays', drop);
check(drop.includes('a-5d-2') && !drop.includes('a-5d-1'), 'of two on the same day last week, the newer stays', drop);
const many = Array.from({ length: 90 }, (_, i) => ({ id: `m${i}`, auto: true, at: NOW - i * 60_000 }));
const dropMany = versionsToThin(many, NOW);
check(dropMany.length === 90 - MAX_AUTO && dropMany.every((id) => Number(id.slice(1)) >= MAX_AUTO), 'past the cap the oldest automatic versions go', dropMany.length);

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
