#!/usr/bin/env node
// After recording.spec.ts and audio-only.spec.ts have made takes on a fresh CI
// database, finds the newest two-person video take and two-person audio-only
// take of the e2e account (the same rules as e2e/support/editor.ts
// findVideoTake and editor.spec.ts findTake) and prints them as
// E2E_VIDEO_TAKE / E2E_AUDIO_TAKE lines. In GitHub Actions they are appended to
// $GITHUB_ENV so the editor export specs use these takes instead of the ids
// pinned to the owner's local database.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const db = process.env.E2E_MONGO_DB ?? 'opus';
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

const lines = [];
for (const [name, video] of [['E2E_VIDEO_TAKE', true], ['E2E_AUDIO_TAKE', false]]) {
  const id = find(video);
  if (id) lines.push(`${name}=${id}`);
  else process.stderr.write(`No take for ${name}: the specs that need it will fail or skip\n`);
}
process.stdout.write(lines.map((l) => `${l}\n`).join(''));
if (process.env.GITHUB_ENV && lines.length) fs.appendFileSync(process.env.GITHUB_ENV, lines.map((l) => `${l}\n`).join(''));
