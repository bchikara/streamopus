// Standalone check for clips played into a live show (utils/mediaPlayback.ts, through utils/showState.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/media-playback.check.ts
//
// Asserts: the position at server time t for play, pause, seek, loop and a clip that ran out; loop on/off keeps
// the frame; play after the end starts again; requests are validated (only Cue's own assets or show files, never
// an outside URL); only the host and producers may control playback; the show state carries the clip and stays
// compatible with docs written before it.

import { isDeepStrictEqual } from 'node:util';
import { NO_MEDIA, canControlPlayback, hasEnded, normalizeMedia, parsePlaybackRequest, positionAt, reduceMedia, type MediaOp, type MediaPlayback, type PlaybackItem } from '../mediaPlayback';
import { DEFAULT_SHOW, normalizeShow, parseShowAction, reduceShow } from '../showState';

let failed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (!ok) failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const ASSET = '/api/setups/assets/0f8fad5b-d9cb-469f-a165-70867728950e.mp4';
const item: PlaybackItem = { id: 'a1b2c3d4e5f60718', name: 'Intro', kind: 'video', src: ASSET, durationMs: 10_000, ref: 'asset:0f8fad5b-d9cb-469f-a165-70867728950e.mp4' };
const by = 'u1';
const run = (m: MediaPlayback | null, a: MediaOp, now: number): MediaPlayback => {
  const r = reduceMedia(m, { ...a, by }, now);
  if (!r.ok) throw new Error(r.message);
  return r.media;
};

const T = 1_000_000;
// Play, then read the position later.
let m = run(null, { op: 'load', item, play: true }, T);
t('load and play anchors at the server time', m.playing && m.anchorAt === T && positionAt(m, T) === 0);
t('position at t is elapsed time', positionAt(m, T + 3_500) === 3_500);
t('not looping: rests on its end', positionAt(m, T + 25_000) === 10_000 && hasEnded(m, T + 25_000) && !hasEnded(m, T + 9_999));

// Pause holds the frame; play resumes from it.
m = run(m, { op: 'pause' }, T + 4_000);
t('pause keeps the position', !m.playing && m.anchorAt === null && positionAt(m, T + 60_000) === 4_000);
m = run(m, { op: 'play' }, T + 20_000);
t('play resumes where it paused', positionAt(m, T + 20_000) === 4_000 && positionAt(m, T + 21_000) === 5_000);

// Seek while playing and while paused.
m = run(m, { op: 'seek', ms: 8_000 }, T + 22_000);
t('seek while playing re-anchors', m.playing && positionAt(m, T + 23_000) === 9_000);
const paused = run(run(m, { op: 'pause' }, T + 22_500), { op: 'seek', ms: 2_000 }, T + 30_000);
t('seek while paused moves the resting frame', !paused.playing && positionAt(paused, T + 99_000) === 2_000);
t('seek is clamped to the clip', positionAt(run(paused, { op: 'seek', ms: 99_999 }, T), T) === 10_000 && positionAt(run(paused, { op: 'seek', ms: -5 }, T), T) === 0);

// Loop wraps, and switching it keeps the frame.
let l = run(run(null, { op: 'load', item, play: true }, T), { op: 'loop', on: true }, T);
t('loop wraps at the end', positionAt(l, T + 23_000) === 3_000 && !hasEnded(l, T + 23_000));
l = run(l, { op: 'loop', on: false }, T + 23_000);
t('loop off mid-pass carries on from the same frame', positionAt(l, T + 23_000) === 3_000 && positionAt(l, T + 24_000) === 4_000);

// Play after the end starts again.
const ended = run(null, { op: 'load', item, play: true }, T);
const again = run(ended, { op: 'play' }, T + 50_000);
t('play after the end starts over', positionAt(again, T + 50_000) === 0 && again.anchorAt === T + 50_000);

// Unknown length: plays until paused, never "ends".
const open = run(null, { op: 'load', item: { ...item, durationMs: 0 }, play: true }, T);
t('unknown length counts up', positionAt(open, T + 70_000) === 70_000 && !hasEnded(open, T + 70_000));

// Load paused, stop, volume, display.
const ready = run(null, { op: 'load', item, play: false }, T);
t('load without play rests at 0', !ready.playing && positionAt(ready, T + 5_000) === 0);
const stopped = run(m, { op: 'stop' }, T);
t('stop takes the clip off', stopped.item === null && !stopped.playing);
t('play with nothing loaded is refused', !reduceMedia(stopped, { op: 'play', by }, T).ok);
t('volume clamps', run(m, { op: 'volume', value: 3 }, T).volume === 1 && run(m, { op: 'volume', value: -1 }, T).volume === 0);
t('display corner', run(m, { op: 'display', mode: 'corner' }, T).display === 'corner');
t('every change remembers who made it', run(m, { op: 'pause' }, T).by === by);

// Requests.
t('load a scene asset', parsePlaybackRequest({ op: 'load', from: 'asset', src: ASSET, name: 'Intro', durationMs: 10_000 }).ok);
t('load a sound asset', parsePlaybackRequest({ op: 'load', from: 'asset', src: '/api/setups/assets/s-0f8fad5b-d9cb-469f-a165-70867728950e.mp3' }).ok);
t('an outside URL is refused', !parsePlaybackRequest({ op: 'load', from: 'asset', src: 'https://evil.example/x.mp4' }).ok);
t('a picture is refused', !parsePlaybackRequest({ op: 'load', from: 'asset', src: '/api/setups/assets/0f8fad5b-d9cb-469f-a165-70867728950e.png' }).ok);
t('a path trick is refused', !parsePlaybackRequest({ op: 'load', from: 'asset', src: '/api/setups/assets/../../uploads/x.mp4' }).ok);
t('a show file needs a real id', parsePlaybackRequest({ op: 'load', from: 'show', recordingId: '0123456789abcdef01234567' }).ok && !parsePlaybackRequest({ op: 'load', from: 'show', recordingId: { $ne: 1 } }).ok);
t('seek needs a number', !parsePlaybackRequest({ op: 'seek', ms: '5' }).ok && parsePlaybackRequest({ op: 'seek', ms: 5 }).ok);
t('unknown op refused', !parsePlaybackRequest({ op: 'delete' }).ok && !parsePlaybackRequest(null).ok);

// Who may control it.
t('host and producer control playback', canControlPlayback('host') && canControlPlayback('producer'));
t('guests and strangers cannot', !canControlPlayback('guest') && !canControlPlayback(null));

// Stored state.
t('junk normalizes to nothing', normalizeMedia(null) === null && normalizeMedia(5) === null);
t('a stored outside src is dropped', normalizeMedia({ ...NO_MEDIA, item: { ...item, src: 'https://evil.example/a.mp4' } })?.item === null);
t('playing without an anchor reads as paused', normalizeMedia({ ...NO_MEDIA, item, playing: true, anchorAt: null })?.playing === false);
t('round trip keeps the clip', isDeepStrictEqual(normalizeMedia(JSON.parse(JSON.stringify(m))), m));

// Ducking under voices.
const loadedVideo = run(null, { op: 'load', item, play: false }, 0);
const loadedSound = run(null, { op: 'load', item: { ...item, kind: 'audio' }, play: false }, 0);
t('a video clip does not duck by default, a sound clip does', !loadedVideo.duck && loadedSound.duck);
const ducked = run(loadedVideo, { op: 'duck', on: true }, 5);
t('duck on keeps the position and timing', ducked.duck && ducked.positionMs === loadedVideo.positionMs && ducked.playing === loadedVideo.playing);
t('duck parses and is validated', parsePlaybackRequest({ op: 'duck', on: false }).ok && !parsePlaybackRequest({ op: 'duck', on: 'yes' }).ok);
t('older docs read with ducking off', normalizeMedia({ item, playing: false, positionMs: 0 })?.duck === false && NO_MEDIA.duck === false);

// Through the show state.
t('old show docs read with no clip', normalizeShow({ rev: 3 }).media === null && DEFAULT_SHOW.media === null);
const shown = reduceShow(DEFAULT_SHOW, { type: 'media', action: { op: 'load', item, play: true, by } }, T, 'x');
t('the show carries the clip and bumps rev', shown.ok && shown.show.media?.item?.id === item.id && shown.show.rev === 1);
t('normalizeShow keeps the clip', shown.ok && normalizeShow(JSON.parse(JSON.stringify(shown.show))).media?.anchorAt === T);
t('the Show panel route cannot set a clip', !parseShowAction({ type: 'media', action: { op: 'load' } }).ok);
const other = shown.ok ? reduceShow(shown.show, { type: 'ticker', on: true, text: 'Hi' }, T + 1, 'y') : null;
t('other show actions leave the clip alone', Boolean(other?.ok && other.show.media?.item?.id === item.id));

if (failed) {
  process.stdout.write(`\n${failed} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write('\nall media-playback checks passed\n');
