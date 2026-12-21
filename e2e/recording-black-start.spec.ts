import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from './support/test';
import { E2E, bringOn, guestJoins, hostEntersStudio, mongo, newPerson, resetSession, savedTracks } from './support/helpers';

/**
 * A take starts with picture and sound (rec-black-start, 2026-12-20). The owner's 23 s solo take began with 11 s
 * of black and silence: the server dated the take's start when the start-recording request arrived, before its
 * consent, stage and session writes, while every recorder (the host's too) starts only on its answer; the stitcher
 * filled each first segment's offset from that start with black and silence (backend
 * socket/handlers/recordingHandlers.ts dateTakeStart). Node check:
 * backend/src/socket/__checks__/take-start-black-db.check.ts.
 *
 * Measured on the saved file: ffmpeg blackdetect finds under 0.5 s of black at the start, silencedetect no
 * silence longer than Chrome's fake microphone leaves between its beeps (one a second), and each recorder's first
 * segment sits under 0.5 s from the take's start.
 */

const S3 = path.join(__dirname, 'support/s3-object.cjs');
const MAX_LEAD_SEC = 0.5;
/** Chrome's fake microphone beeps once a second: a fresh recording may start just after a beep. */
const MAX_LEAD_SILENCE_SEC = 1.2;

test.beforeEach(() => resetSession());
test.afterEach(() => resetSession());

async function record(host: Page, seconds: number): Promise<number> {
  const since = Date.now();
  await host.getByRole('button', { name: /^Record$/ }).click();
  await expect(host.getByText(/Recording (· )?\d+:\d\d/)).toBeVisible({ timeout: 30_000 });
  await host.waitForTimeout(seconds * 1000);
  await host.getByRole('button', { name: /^Stop/ }).first().click();
  return since;
}

/** Each person's first camera segment: ms from the take's start, as their recorder reported it. */
function firstSegmentStarts(since: number): Array<{ name: string; startMs: number }> {
  return JSON.parse(mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0];
    print(JSON.stringify(!r ? [] : db.multipartuploads.find({recordingClientId:r.tempRecordingId,streamType:'camera',segmentIndex:0}).toArray().map(u=>{const p=db.users.findOne({_id:u.userId},{name:1}); return {name:(p&&p.name)||String(u.userId), startMs:u.segmentStartMs}})))`)) as Array<{ name: string; startMs: number }>;
}

/**
 * The person's saved camera track, downloaded from storage. Matched from the take's own tracks to their
 * participant's name: every guest join makes a new guest account named "E2E Guest", so looking the user up by
 * name first finds an older guest who has no track in this take.
 */
function download(since: number, name: string, dir: string): string {
  const key = mongo(`const r=db.recordings.find({sessionId:ObjectId("${E2E.sessionId}"),createdAt:{$gt:new Date(${since})}}).sort({createdAt:-1}).limit(1).toArray()[0];
    const t=r&&db.tracks.find({recordingId:r._id,type:'video'}).toArray().find(x=>{const u=db.users.findOne({_id:x.participantId},{name:1}); return u&&u.name===${JSON.stringify(name)}}); print(t?t.s3Key:'')`);
  expect(key, `no saved video track for ${name}`).not.toBe('');
  const file = path.join(dir, `${name.replace(/\W+/g, '-')}${path.extname(key) || '.mp4'}`);
  execFileSync('node', [S3, 'get', key, file], { env: process.env });
  return file;
}

/** Seconds of black and of silence at the very start of the file (0 when it starts with media). */
function leadingEmpty(file: string): { black: number; silence: number } {
  const stderrOf = (filter: string[]) => spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, ...filter, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const black = /black_start:0(?:\.0+)?\s+black_end:([\d.]+)/.exec(stderrOf(['-vf', 'blackdetect=d=0.1:pix_th=0.1', '-an']));
  const silent = stderrOf(['-af', 'silencedetect=n=-50dB:d=0.1', '-vn']);
  const start = /silence_start: (-?[\d.e-]+)/.exec(silent);
  const end = /silence_end: ([\d.]+)/.exec(silent);
  return { black: black ? Number(black[1]) : 0, silence: start && Math.abs(Number(start[1])) < 0.05 && end ? Number(end[1]) : 0 };
}

test('solo take: picture and sound from the first half second', async ({ page: host }) => {
  test.setTimeout(5 * 60_000);
  await hostEntersStudio(host);
  const since = await record(host, 15);
  const { status, tracks } = await savedTracks(since);
  expect(status).toBe('ready');

  const starts = firstSegmentStarts(since);
  const mine = starts.find((s) => s.name === 'E2E Test Host');
  expect(mine, JSON.stringify(starts)).toBeTruthy();
  expect(mine!.startMs, 'the host\'s recorder starts on the take\'s start').toBeLessThan(MAX_LEAD_SEC * 1000);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-black-start-'));
  try {
    const lead = leadingEmpty(download(since, 'E2E Test Host', dir));
    expect(lead.black, JSON.stringify(lead)).toBeLessThan(MAX_LEAD_SEC);
    expect(lead.silence, JSON.stringify(lead)).toBeLessThan(MAX_LEAD_SILENCE_SEC);
    const video = tracks.find((t) => t.name === 'E2E Test Host' && t.type === 'video');
    expect(video!.duration).toBeGreaterThan(13);
    expect(video!.duration).toBeLessThan(19);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('host and guest: both start with picture, and stay in line', async ({ page: host, browser }) => {
  test.setTimeout(6 * 60_000);
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  await guestJoins(guest, 'E2E Guest');
  await bringOn(host, 'E2E Guest');
  await expect(guest.getByText('On stage', { exact: true })).toBeVisible({ timeout: 30_000 });

  const since = await record(host, 15);
  const { status, tracks } = await savedTracks(since);
  expect(status).toBe('ready');
  const starts = firstSegmentStarts(since);
  expect(starts.length, JSON.stringify(starts)).toBe(2);
  // Both recorders start on the server's answer; the guest's broadcast arrives a moment after the host's.
  for (const s of starts) expect(s.startMs, JSON.stringify(starts)).toBeLessThan(1000);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-black-start-'));
  try {
    for (const name of ['E2E Test Host', 'E2E Guest']) {
      const lead = leadingEmpty(download(since, name, dir));
      const own = starts.find((s) => s.name === name)!.startMs / 1000;
      // Any black is the recorder's own measured offset, never more.
      expect(lead.black, `${name} ${JSON.stringify(lead)}`).toBeLessThanOrEqual(Math.max(MAX_LEAD_SEC, own + 0.1));
    }
    const h = tracks.find((t) => t.name === 'E2E Test Host' && t.type === 'video');
    const g = tracks.find((t) => t.name === 'E2E Guest' && t.type === 'video');
    expect(Math.abs(h!.duration - g!.duration), JSON.stringify(tracks)).toBeLessThan(1.5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    // The guest leaves with the test: one still in the room is a second "E2E Guest" backstage in the next spec.
    await ctx.close();
  }
});
