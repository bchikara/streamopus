#!/usr/bin/env node
// After recording.spec.ts and audio-only.spec.ts have made takes on a fresh CI
// database, finds the newest two-person video take and two-person audio-only
// take of the e2e account (the same rules as e2e/support/editor.ts
// findVideoTake and editor.spec.ts findTake) and prints them as
// E2E_VIDEO_TAKE / E2E_AUDIO_TAKE lines. In GitHub Actions they are appended to
// $GITHUB_ENV so the editor export specs use these takes instead of the ids
// pinned to the owner's local database.
//
// With --transcript (CI only: CI has no transcription service) the video take
// also gets a transcript written here when it has none: about 240 timed words
// in two speakers' turns, the shape speech-to-text stores
// (services/transcriptMerge.ts). The transcript specs (editor-transcript,
// editor-text-edit, editor-turn-drag, transcript-helpers, editor-captions,
// editor-caption-files) work on it. Never run it with --transcript against a
// database with real takes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// A full connection string (E2E_MONGO_URI) wins over the database name on localhost:27017.
const db = process.env.E2E_MONGO_URI || (process.env.E2E_MONGO_DB ?? 'opus');
const email = process.env.E2E_EMAIL ?? 'e2e-host@test.local';

function find(video) {
  const expr = `
    const u=db.users.findOne({email:${JSON.stringify(email)}});
    let hit="";
    if (u) {
      const ps=db.projects.find({userId:u._id}).toArray().map(p=>p._id);
      db.recordings.find({projectId:{$in:ps},status:"ready",duration:{$gte:${video ? 17 : 10},$lte:60}}).sort({createdAt:-1}).limit(120).forEach(r=>{
        if (hit) return;
        const ts=db.tracks.find({recordingId:r._id}).toArray();
        if (ts.some(t=>t.status!=="ready")) return;
        const who=new Set(ts.map(t=>String(t.participantId))).size;
        const cams=ts.filter(t=>t.type==="video"&&t.sourceType!=="screen").length;
        const mics=new Set(ts.filter(t=>t.type==="audio").map(t=>String(t.participantId))).size;
        if (who===2 && mics===2 && cams===${video ? 2 : 0}) hit=r._id.toString();
      });
    }
    print(hit)`;
  return execFileSync('mongosh', [db, '--quiet', '--eval', expr], { encoding: 'utf8' }).trim();
}

/** Sentences two people say in turn. Words of 5+ letters repeat (find and replace, fix all). */
const SCRIPT = [
  'Welcome back to the studio, everyone. Today we are talking about recording a podcast at home.',
  'Thanks for having me. Recording at home used to be hard, but the studio tools are much better now.',
  'What changed for you? Was it the microphone, the room, or the software you record with?',
  'Mostly the room. A quiet room matters more than an expensive microphone, honestly.',
  'That is a great point. People spend money on gear before they fix the room they record in.',
  'Exactly. Put soft things around you, close the window, and the recording sounds better at once.',
  'And what about video? Do people need a good camera for a podcast these days?',
  'A good light matters more than a good camera. Face the window and your video looks clean.',
  'So the room and the light first, then the camera and the microphone. I like that order.',
  'Then editing. Cutting the transcript like a document saves hours of editing every week.',
  'Right, you delete words in the transcript and the video follows. Editing becomes writing.',
  'And captions come from the same transcript, so every clip is ready for every platform.',
  'Before we finish, one tip for people starting their first podcast this week?',
  'Record often, keep the room quiet, and publish the episode even when it is not perfect.',
  'Great advice. Thanks for joining the studio today, and thanks everyone for listening.',
];

/** A pause this long after every PAUSE_EVERY-th sentence, as real speech has (the silence clean-up finds them). */
const PAUSE = 0.8;
const PAUSE_EVERY = 4;

/** Timed words over the take, sentences alternating between two speakers, a small gap between words and a few pauses. */
export function scriptWords(duration, speakers) {
  const tokens = [];
  SCRIPT.forEach((sentence, i) => {
    const words = sentence.split(' ');
    words.forEach((text, k) => tokens.push({ text, speaker: speakers[i % speakers.length], pauseAfter: k === words.length - 1 && (i + 1) % PAUSE_EVERY === 0 && i < SCRIPT.length - 1 }));
  });
  const pauses = tokens.filter((t) => t.pauseAfter).length;
  const from = 0.3;
  const slot = Math.max(duration - 0.6 - pauses * PAUSE, 1) / tokens.length;
  let at = from;
  return tokens.map((t) => {
    const word = { start: Number(at.toFixed(3)), end: Number((at + slot * 0.8).toFixed(3)), text: t.text, confidence: 0.95, speaker: t.speaker };
    at += slot + (t.pauseAfter ? PAUSE : 0);
    return word;
  });
}

/** Writes the scripted transcript to a take that has none; returns its word count (0 when it already had one). */
function seedTranscript(id) {
  const read = `
    const r=db.recordings.findOne({_id:ObjectId(${JSON.stringify(id)})});
    if (!r) print("none");
    else if (db.transcripts.findOne({recordingId:r._id})) print("has");
    else {
      const names=[];
      // Named as the transcription job names them (services/transcriptStart.ts): the account's name, else the name given in the take.
      const ids=[...new Set(db.tracks.find({recordingId:r._id,type:"audio"}).toArray().map(t=>String(t.participantId)))];
      ids.forEach(id=>{ const u=/^[0-9a-f]{24}$/.test(id)?db.users.findOne({_id:ObjectId(id)},{name:1}):null; const p=(r.participants||[]).find(x=>String(x.participantId)===id); let n=(u&&u.name)||(p&&p.participantName)||"Speaker"; if(names.includes(n)) n=n+" 2"; names.push(n); });
      print(JSON.stringify({duration:r.duration, names}));
    }`;
  const out = execFileSync('mongosh', [db, '--quiet', '--eval', read], { encoding: 'utf8' }).trim();
  if (out === 'none' || out === 'has') return 0;
  const { duration, names } = JSON.parse(out);
  const words = scriptWords(duration, names.length >= 2 ? names.slice(0, 2) : ['Host', 'Guest']);
  const turns = [];
  for (const w of words) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === w.speaker) last.text.push(w.text); else turns.push({ speaker: w.speaker, text: [w.text] });
  }
  const fullText = JSON.stringify(turns.map((t) => `${t.speaker}: ${t.text.join(' ')}`).join('\n\n'));
  const write = `
    const id=ObjectId(${JSON.stringify(id)}); const now=new Date(); const words=${JSON.stringify(words)};
    const t=db.transcripts.insertOne({recordingId:id,language:"en",words,fullText:${fullText},duration:${Number(duration)},translations:[],speakers:[],generatedAt:now,createdAt:now,updatedAt:now}).insertedId;
    db.recordings.updateOne({_id:id},{$set:{transcriptId:t,transcriptStatus:"completed",transcript:{language:"en",words,fullText:${fullText},duration:${Number(duration)},generatedAt:now}},$unset:{transcriptProgress:1}});`;
  execFileSync('mongosh', [db, '--quiet', '--eval', write], { encoding: 'utf8' });
  return words.length;
}

const lines = [];
for (const [name, video] of [['E2E_VIDEO_TAKE', true], ['E2E_AUDIO_TAKE', false]]) {
  const id = find(video);
  if (id) lines.push(`${name}=${id}`);
  else process.stderr.write(`No take for ${name}: the specs that need it will fail or skip\n`);
}
process.stdout.write(lines.map((l) => `${l}\n`).join(''));
if (process.env.GITHUB_ENV && lines.length) fs.appendFileSync(process.env.GITHUB_ENV, lines.map((l) => `${l}\n`).join(''));

// Writing is opt-in (CI passes --transcript): never add a made-up transcript to a database with real takes.
const video = lines.find((l) => l.startsWith('E2E_VIDEO_TAKE='))?.split('=')[1];
if (video && process.argv.includes('--transcript')) {
  const n = seedTranscript(video);
  process.stderr.write(n ? `Wrote a ${n}-word transcript to the video take ${video}\n` : `The video take ${video} already has a transcript\n`);
}
