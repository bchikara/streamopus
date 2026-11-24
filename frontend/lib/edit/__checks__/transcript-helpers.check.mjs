// Run: node --experimental-strip-types lib/edit/__checks__/transcript-helpers.check.mjs
// Transcript fixes (lib/edit/speakers.ts, captionFixes.ts): renaming a speaker,
// merging two ("these are the same person") and splitting them again, a whole
// list put back for undo, loops refused; words shown with the chosen names
// while the stored label stays in speakerId; "Correct all" lists every word
// that says the same before it changes any; filler lookup. Then the files:
// SRT, VTT and TXT made from renamed, merged and corrected words carry the
// names and the spellings, with exactly the same cue timings as before.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const SP = await import('../speakers.ts');
const FX = await import('../captionFixes.ts');
const C = await import('../captions.ts');
const F = await import('../captionFiles.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

function speech(text, at, speaker) {
  return text.split(' ').map((w, i) => ({ start: +(at + i * 0.3).toFixed(3), end: +(at + i * 0.3 + 0.26).toFixed(3), text: w, speaker }));
}
const WORDS = [
  ...speech('Welcome to the show, today we talk about Q and how Q records.', 0, 'Speaker 1'),
  ...speech('Thanks for having me, I love Q.', 6, 'Speaker 2'),
  ...speech('And I really do love it.', 9, 'Speaker 3'),
];
const labels = new Set(SP.speakerLabels(WORDS));
t('labels in the order first heard', [...labels].join('|') === 'Speaker 1|Speaker 2|Speaker 3');

// Rename.
let list = SP.applySpeakerChange([], labels, { id: 'Speaker 1', name: '  Ana   Ruiz ' });
t('rename keeps the label and stores the clean name', Array.isArray(list) && list[0].id === 'Speaker 1' && list[0].name === 'Ana Ruiz');
t('a label with no entry shows as itself', SP.speakerName(list, 'Speaker 2') === 'Speaker 2');
t('unknown speaker refused', typeof SP.applySpeakerChange(list, labels, { id: 'Nobody', name: 'X' }) === 'string');
t('too long a name refused', typeof SP.applySpeakerChange(list, labels, { id: 'Speaker 1', name: 'x'.repeat(61) }) === 'string');

// Merge: Speaker 3 is Speaker 2, then Speaker 2 gets a name; both show it.
list = SP.applySpeakerChange(list, labels, { id: 'Speaker 3', sameAs: 'Speaker 2' });
list = SP.applySpeakerChange(list, labels, { id: 'Speaker 3', name: 'Ben' });
t('merge: a rename of the merged label names the person it was merged into', SP.speakerName(list, 'Speaker 2') === 'Ben' && SP.speakerName(list, 'Speaker 3') === 'Ben');
t('merging into itself refused', typeof SP.applySpeakerChange(list, labels, { id: 'Speaker 2', sameAs: 'Speaker 3' }) === 'string');
const chained = SP.applySpeakerChange(list, labels, { id: 'Speaker 2', sameAs: 'Speaker 1' });
t('merging a person others were merged into moves them too', Array.isArray(chained) && SP.speakerName(chained, 'Speaker 3') === 'Ana Ruiz' && SP.canonicalSpeaker(chained, 'Speaker 3') === 'Speaker 1');

// Shown words keep the stored label.
const shown = SP.showSpeakers(WORDS, list);
t('words show the chosen names', shown[0].speaker === 'Ana Ruiz' && shown.at(-1).speaker === 'Ben');
t('the stored label stays in speakerId', shown[0].speakerId === 'Speaker 1' && shown.at(-1).speakerId === 'Speaker 3' && WORDS[0].speaker === 'Speaker 1');
t('showing again from shown words is stable', SP.showSpeakers(shown, list).every((w, i) => w.speaker === shown[i].speaker && w.speakerId === shown[i].speakerId));
const views = SP.speakerViews(shown, list);
t('speaker menu: every label, its name, who it is merged into', views.length === 3 && views[2].sameAs === 'Speaker 2' && views[2].name === 'Ben' && !views[0].sameAs);

// Split off again.
const split = SP.applySpeakerChange(list, labels, { id: 'Speaker 3', sameAs: null });
t('split: the merged label is its own speaker again', Array.isArray(split) && SP.speakerName(split, 'Speaker 3') === 'Speaker 3' && SP.speakerName(split, 'Speaker 2') === 'Ben');
const reset = SP.applySpeakerChange(list, labels, { id: 'Speaker 1', name: null });
t('a null name goes back to the label', Array.isArray(reset) && SP.speakerName(reset, 'Speaker 1') === 'Speaker 1');

// Whole list for undo and redo.
const back = SP.cleanSpeakerList([{ id: 'Speaker 1', name: 'Ana' }, { id: 'Speaker 3', sameAs: 'Speaker 2' }], labels);
t('a whole list puts back', Array.isArray(back) && back.length === 2 && SP.speakerName(back, 'Speaker 3') === 'Speaker 2' && SP.speakerName(back, 'Speaker 1') === 'Ana');
t('a loop is refused', typeof SP.cleanSpeakerList([{ id: 'Speaker 2', sameAs: 'Speaker 3' }, { id: 'Speaker 3', sameAs: 'Speaker 2' }], labels) === 'string');
t('an unknown label in a list is refused', typeof SP.cleanSpeakerList([{ id: 'X', name: 'Y' }], labels) === 'string');
t('the empty list is fine (undo of the first rename)', Array.isArray(SP.cleanSpeakerList([], labels)));

// Correct all: the count before applying, punctuation kept, times untouched.
const qi = shown.findIndex((w) => w.text === 'Q');
const same = FX.sameWords(shown, qi);
t('correct all counts every "Q" (with punctuation around it)', same.length === 3, `got ${same.length}`);
const changes = FX.corrections(shown, qi, 'Cue', true);
t('correct all changes each to "Cue" and keeps "Q." as "Cue."', changes.length === 3 && changes.some((c) => c.to === 'Cue.'));
const one = FX.corrections(shown, qi, 'Cue', false);
t('correct one changes only that word', one.length === 1 && one[0].i === qi);
const fixed = shown.map((w, i) => { const c = changes.find((x) => x.i === i); return c ? { ...w, text: c.to } : w; });
t('a correction never moves a word', fixed.every((w, i) => w.start === shown[i].start && w.end === shown[i].end));

// Fillers.
const starts = SP.fillerStarts(10, [[2, 2], [7, 1]]);
t('filler lookup: every word of a filler points at its first word', starts[2] === 2 && starts[3] === 2 && starts[7] === 7 && starts[4] === -1);

// Files from the fixed words: names and spellings in, timings unchanged.
const before = F.takeFileCues(WORDS);
const after = F.takeFileCues(fixed);
const srt = C.cuesToSrt(after, {});
const vtt = C.cuesToVtt(after, {});
const stamps = (s) => s.split('\n').filter((l) => l.includes('-->')).join('\n');
t('SRT has the renamed speakers', srt.includes('Ana Ruiz: ') && srt.includes('Ben: '));
t('SRT has the corrected words', srt.includes('Cue') && !/\bQ\b/.test(srt));
t('VTT carries names as voices', vtt.includes('<v Ana Ruiz>') && vtt.includes('<v Ben>'));
t('merged speakers read as one: no new name where Speaker 3 starts', (srt.match(/Ben: /g) ?? []).length === 1);
// Renames and corrections alone: every cue keeps its exact times.
const names = [{ id: 'Speaker 1', name: 'Ana Ruiz' }, { id: 'Speaker 2', name: 'Ben' }, { id: 'Speaker 3', name: 'Cara' }];
const renamed = F.takeFileCues(SP.showSpeakers(WORDS, names).map((w, i) => ({ ...w, text: fixed[i].text })));
const renamedSrt = C.cuesToSrt(renamed, {});
t('renamed + corrected: SRT timings identical to the untouched transcript', stamps(renamedSrt) === stamps(C.cuesToSrt(before, {})), `${before.length} vs ${renamed.length} cues`);
t('renamed + corrected: SRT shows all three names', renamedSrt.includes('Ana Ruiz: ') && renamedSrt.includes('Ben: ') && renamedSrt.includes('Cara: '));
t('merged: the words keep their times (only where a cue may break changes)', after.flatMap((c) => c.lines.flatMap((l) => l.words)).every((w) => fixed[w.index] && Math.abs(w.source - fixed[w.index].start) < 0.001));
const txt = F.transcriptTxt(F.transcriptDoc('Show', F.paragraphsOf(after, [], {}), [], true));
t('TXT has the names and the corrected words', txt.includes('Ana Ruiz') && txt.includes('Ben') && txt.includes('Cue'));

if (fail) { console.log(`\n${fail} failed`); process.exit(1); }
console.log('\nall transcript helper checks passed');
