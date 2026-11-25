// Standalone check for the 4K rule (../fourK.ts).
//
//   run (from backend/):  npx tsx src/services/export/__checks__/export-4k.check.ts
//
// Asserts: 4K only when every picture the edit places is 1440p or sharper (short side), counting other angles,
// screens and added pictures; hidden people and sources the edit does not play do not count; an unknown size
// holds 4K back and is listed for reading; the reason names the picture that limits it.

import { SOURCE_STRIDE, sanitizeEditDoc, type EditDoc } from '../../../utils/editSchema';
import type { EditSource } from '../../editSource';
import { planSources } from '../planTimeline';
import { fourKGate, placedPictures, unsizedTracks } from '../fourK';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const id = (n: number) => n.toString(16).padStart(24, '0');
const [MAIN, OTHER, A, B] = [id(1), id(2), id(10), id(11)];
const S = SOURCE_STRIDE;
const known = new Map([[OTHER, 30]]);
function doc(input: unknown): EditDoc {
  const r = sanitizeEditDoc(input, 120, known, MAIN);
  if (!r.ok) throw new Error(r.message);
  return r.doc;
}
const pic = (trackId: string, width?: number, height?: number) => ({ trackId, url: '', format: 'video/mp4', duration: 120, ...(width ? { width } : {}), ...(height ? { height } : {}) });
const take = (people: EditSource['people']) => planSources({ recordingId: MAIN, title: 'Take 1', people });
const plain = doc({ clips: [{ start: 0, end: 10 }] });
const gate = (people: EditSource['people'], d: EditDoc = plain) => fourKGate(take(people), d);

check(gate([{ id: A, name: 'Ann', video: pic('a', 3840, 2160) }, { id: B, name: 'Bo', video: pic('b', 2560, 1440) }]).ok, '4K when every camera is 1440p or more');
const soft = gate([{ id: A, name: 'Ann', video: pic('a', 3840, 2160) }, { id: B, name: 'Bo', video: pic('b', 1920, 1080) }]);
check(!soft.ok && soft.why === "4K needs every picture at 1440p or sharper. Bo's camera is 1080p, so 1080p is the sharpest this edit can be.", 'one 1080p camera holds it back, named calmly', soft);
const phone = gate([{ id: A, name: 'Ann', video: pic('a', 1080, 1920) }]);
check(!phone.ok && /Ann's camera is 1080p/.test(phone.why), 'a tall 1080 x 1920 phone video counts as 1080p', phone);
check(gate([{ id: A, name: 'Ann', video: pic('a', 3840, 2160) }, { id: B, name: 'Bo', video: pic('b', 1280, 720) }], doc({ clips: [{ start: 0, end: 10 }], people: { [B]: { hidden: true } } })).ok, 'a hidden person does not count');
const screen = gate([{ id: A, name: 'Ann', video: pic('a', 3840, 2160), screen: pic('s', 1366, 768) }]);
check(!screen.ok && /Ann's shared screen is 768p, so 720p/.test(screen.why), 'a shared screen counts, and a very soft one says 720p', screen);
const angle = gate([{ id: A, name: 'Ann', video: pic('a', 3840, 2160), angles: [pic('a2', 1920, 1080)] }]);
check(!angle.ok && /Ann's camera 2 is 1080p/.test(angle.why), 'another camera angle counts', angle);
const unknown = gate([{ id: A, name: 'Ann', video: pic('a') }]);
check(!unknown.ok && /size of Ann's camera could not be read/.test(unknown.why), 'an unknown size holds 4K back', unknown);
check(JSON.stringify(unsizedTracks(take([{ id: A, name: 'Ann', video: pic('a'), screen: pic('s', 3840, 2160) }, { id: B, name: 'Bo', video: pic('b') }]), plain)) === JSON.stringify(['a', 'b']), 'pictures without a size are listed for reading, once each');
const noPicture = gate([{ id: A, name: 'Ann', audio: pic('x') }]);
check(!noPicture.ok, 'sound only: no 4K');

// Sources: only those the edit plays; added pictures count.
const mainPeople = [{ id: A, name: 'Ann', video: pic('a', 3840, 2160) }];
const softOther = { recordingId: OTHER, title: 'Phone clip', at: S, people: [{ id: B, name: 'Bo', video: pic('o', 1920, 1080) }] };
const both = planSources({ recordingId: MAIN, title: 'Take 1', people: mainPeople }, [softOther]);
check(fourKGate(both, doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 10 }] })).ok, 'an added source the edit does not play does not count');
const played = fourKGate(both, doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 10 }, { start: S, end: S + 5 }] }));
check(!played.ok && played.why.includes(`Bo's camera in "Phone clip" is 1080p`), 'one it plays does, named with its source', played);
const still = planSources({ recordingId: MAIN, title: 'Take 1', people: mainPeople }, [{ recordingId: OTHER, title: 'Logo', at: S, people: [], still: { ...pic('st', 1200, 800), width: 1200, height: 800 } }]);
const stillGate = fourKGate(still, doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: 0, end: 10 }, { start: S, end: S, hold: 3 }] }));
check(!stillGate.ok && /picture in "Logo" is 800p/.test(stillGate.why) && placedPictures(still, doc({ sources: [{ id: OTHER, at: S }], clips: [{ start: S, end: S, hold: 3 }] })).length === 1, 'an added picture counts', stillGate);

process.stdout.write(`export-4k: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
