// Run: node --experimental-strip-types lib/edit/__checks__/export-options.check.mjs
// Export options in the sheet: presets, frame rate, a part of the edit, still and GIF, and what is sent.
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const O = await import('../exportOptions.ts');
const X = await import('../exports.ts');
let fail = 0;
const t = (name, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const cam = (fps) => ({ trackId: 'v', url: '', format: '', duration: 10, ...(fps ? { fps } : {}) });
const recorded = { people: [{ video: cam() }] };
const pal = { people: [{ video: cam(25) }] };
const fast = { people: [{ video: cam(30) }, { screen: cam(59.94) }] };

// Frame rate
t('source rate: the fastest picture, none when not measured', O.sourceFps(fast) === 59.94 && O.sourceFps(recorded) === null && O.sourceFps(pal) === 25);
t('match source: 23.976 -> 24, 29.97 -> 30, 59.94 -> 60, 120 -> 60, unknown -> 30', O.matchRate(23.976) === 24 && O.matchRate(29.97) === 30 && O.matchRate(59.94) === 60 && O.matchRate(120) === 60 && O.matchRate(null) === 30 && O.matchRate(25) === 25);
t('60 offered only with a fast source', !O.rateOptions(null).some((o) => o.id === 60) && O.rateOptions(59.94).some((o) => o.id === 60));
t('match source says what it matches', O.rateOptions(25)[0].label === 'Match source (25)' && O.rateOptions(null)[0].label === 'Match source (30)');
t('hint says why 60 is missing', /60 is not offered/.test(O.rateHint(30, null)) && !/60 is not offered/.test(O.rateHint(30, 60)) && /25 fps/.test(O.rateHint('source', 25)));

// Part of the edit
const doc = { clips: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 20, end: 25 }] };
t('a selected stretch is the part', JSON.stringify(O.pickedRange({ kind: 'range', from: 12, to: 3 }, doc)) === '{"from":3,"to":12}');
t('a selected clip is its span in the edit', JSON.stringify(O.pickedRange({ kind: 'clip', id: 'b' }, doc)) === '{"from":10,"to":15}');
t('nothing picked, or an overlay: no part', O.pickedRange(null, doc) === null && O.pickedRange({ kind: 'overlay', id: 'x' }, doc) === null);
t('range in words', O.rangeText({ from: 12.3, to: 75 }) === '0:12 to 1:15' && O.stamp(12.46, true) === '0:12.4');

// GIF
t('GIF: up to 15 s', O.gifProblem({ from: 0, to: 15 }, 60) === '' && /this part is 16/.test(O.gifProblem({ from: 0, to: 15.5 }, 60)) && /Select a part/.test(O.gifProblem(null, 60)) && O.gifProblem(null, 12) === '');
t('GIF size follows the canvas', O.gifSize('landscape', 480) === '480 × 270' && O.gifSize('portrait', 320) === '320 × 568' && O.gifSize('square', 640) === '640 × 640');
t('GIF estimate is a range in MB', /^about [\d.]+ to [\d.]+ MB$/.test(O.gifEstimate(10, 480, 15, 'landscape')));

// Presets
const yt = O.PRESETS.find((p) => p.id === 'youtube');
t('YouTube preset sets landscape, 1080p, source rate, -14 LUFS, chapters', yt.format === 'landscape' && yt.resolution === '1080p' && yt.rate === 'source' && yt.loudness === '-14' && yt.chapters);
t('preset says what it sets', O.presetText(yt, true) === 'Sets landscape 16:9 canvas, 1080p, the source frame rate, MP4, -14 LUFS and chapters. Changing the canvas changes the edit, as the canvas buttons under the preview do.');
t('podcast preset is audio at -16', O.presetText(O.PRESETS[3], false) === 'Sets audio only, MP3 and -16 LUFS.');
t('choices that match a preset show it', O.presetOf({ kind: 'video', format: 'portrait', resolution: '1080p', rate: 30, audioFormat: 'mp3', loudness: '-14' }) === 'vertical' && O.presetOf({ kind: 'video', format: 'portrait', resolution: '720p', rate: 30, audioFormat: 'mp3', loudness: '-14' }) === null);

// What is sent, and what the row says
const base = { kind: 'video', resolution: '1080p', audioFormat: 'mp3' };
t('nothing chosen: the body of before', JSON.stringify(X.bodyOf({ ...base, rate: 30 })) === '{"kind":"video","resolution":"1080p"}');
t('video with rate, part, chapters, preset', JSON.stringify(X.bodyOf({ ...base, rate: 'source', range: { from: 1, to: 2 }, chapters: true, preset: 'youtube' })) === '{"kind":"video","resolution":"1080p","fps":"source","range":{"from":1,"to":2},"chapters":true,"preset":"youtube"}');
t('still sends its time', JSON.stringify(X.bodyOf({ ...base, kind: 'still', at: 4.2 })) === '{"kind":"still","resolution":"1080p","at":4.2}');
t('GIF sends rate, width and part', JSON.stringify(X.bodyOf({ ...base, kind: 'gif', gifRate: 10, gifWidth: 320, range: { from: 0, to: 3 } })) === '{"kind":"gif","fps":10,"gifWidth":320,"range":{"from":0,"to":3}}');
const row = (more) => ({ kind: 'video', format: 'mp4', resolution: '1080p', ...more });
t('row words: rate and part', X.settingsText(row({ fps: 25, range: { from: 12, to: 40 } })) === 'Video · 1080p · 25 fps · MP4 · 0:12 to 0:40');
t('row words: still and GIF', X.settingsText(row({ kind: 'still', format: 'png', at: 12.4 })) === 'Still frame · 1080p · PNG · at 0:12.4' && X.settingsText(row({ kind: 'gif', format: 'gif', fps: 15, gifWidth: 480, resolution: undefined })) === 'GIF · 480 px · 15 fps');
t('export again keeps rate, part and chapters', JSON.stringify(X.bodyOf(X.choiceOf(row({ fps: 25, range: { from: 1, to: 5 }, chapters: [{ start: 0, title: 'a' }] })))) === '{"kind":"video","resolution":"1080p","fps":25,"range":{"from":1,"to":5},"chapters":true}');
t('export again keeps a GIF and a still', JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'gif', format: 'gif', fps: 10, gifWidth: 640 })))) === '{"kind":"gif","fps":10,"gifWidth":640}' && JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'still', format: 'png', at: 3 })))) === '{"kind":"still","resolution":"1080p","at":3}');

// Codec and quality
t('H.264 standard is not sent (the body of before)', JSON.stringify(X.bodyOf({ ...base, rate: 30, codec: 'h264', quality: 'standard' })) === '{"kind":"video","resolution":"1080p"}');
t('another codec and quality are sent for video', JSON.stringify(X.bodyOf({ ...base, rate: 30, codec: 'prores', quality: 'high' })) === '{"kind":"video","resolution":"1080p","codec":"prores","quality":"high"}');
t('a codec never goes with a GIF or audio', !('codec' in X.bodyOf({ ...base, kind: 'gif', codec: 'vp9' })) && !('codec' in X.bodyOf({ ...base, kind: 'audio', codec: 'hevc' })));
t('row words name the codec and quality', X.settingsText(row({ format: 'mov', codec: 'prores', quality: 'high' })) === 'Video · 1080p · MOV · ProRes · High' && X.settingsText(row({ codec: 'hevc' })) === 'Video · 1080p · MP4 · HEVC');
t('export again keeps the codec', JSON.stringify(X.bodyOf(X.choiceOf(row({ format: 'webm', codec: 'vp9', quality: 'small' })))) === '{"kind":"video","resolution":"1080p","codec":"vp9","quality":"small"}');
t('codecs offered: all until the server answers, H.264 always', O.codecsOffered(null).length === 5 && JSON.stringify(O.codecsOffered(['prores']).map((c) => c.id)) === '["h264","prores"]' && O.codecsOffered([]).length === 1);
t('file type per codec', O.codecExt('h264') === 'mp4' && O.codecExt('hevc') === 'mp4' && O.codecExt('prores') === 'mov' && O.codecExt('vp9') === 'webm');
const est = (codec, q, sec = 600) => O.videoEstimate(sec, 1920 * 1080, 30, codec, q);
const mbOf = (s) => { const m = /to ([\d.]+) (MB|GB)$/.exec(s); return m ? Number(m[1]) * (m[2] === 'GB' ? 1000 : 1) : NaN; };
t('estimates are ranges', /^about [\d.]+ (MB|GB) to [\d.]+ (MB|GB)$/.test(est('h264', 'standard')), est('h264', 'standard'));
t('ProRes is far larger than H.264; HEVC smaller', mbOf(est('prores', 'standard')) > 10 * mbOf(est('h264', 'standard')) && mbOf(est('hevc', 'standard')) < mbOf(est('h264', 'standard')));
t('smaller < standard < high', mbOf(est('vp9', 'small')) < mbOf(est('vp9', 'standard')) && mbOf(est('vp9', 'standard')) < mbOf(est('vp9', 'high')));
t('ten minutes of ProRes 422 at 1080p30 is about 11 GB', /about (9|10)(\.\d)? GB to 1[1-3](\.\d)? GB/.test(est('prores', 'standard')), est('prores', 'standard'));
t('4K is about four times 1080p', Math.abs(mbOf(O.videoEstimate(60, 3840 * 2160, 30, 'h264', 'high')) / mbOf(O.videoEstimate(60, 1920 * 1080, 30, 'h264', 'high')) - 4) < 0.3);
t('another codec means no preset is in effect', O.presetOf({ kind: 'video', format: 'portrait', resolution: '1080p', rate: 30, audioFormat: 'mp3', loudness: '-14', codec: 'prores' }) === null);
t('separate tracks in an editing codec send it; as recorded sends nothing', JSON.stringify(X.bodyOf({ ...base, kind: 'tracks', codec: 'dnxhr', quality: 'high' })) === '{"kind":"tracks","codec":"dnxhr","quality":"high"}' && JSON.stringify(X.bodyOf({ ...base, kind: 'tracks', codec: 'hevc', quality: 'high' })) === '{"kind":"tracks"}');
t('tracks row words name the editing codec', X.settingsText(row({ kind: 'tracks', format: 'mov', codec: 'prores', quality: 'high' })) === 'Separate tracks · ProRes · High' && X.settingsText(row({ kind: 'tracks' })) === 'Separate tracks');
t('export again keeps a tracks codec', JSON.stringify(X.bodyOf(X.choiceOf(row({ kind: 'tracks', format: 'mov', codec: 'dnxhr' })))) === '{"kind":"tracks","codec":"dnxhr"}');
t('DNxHR is a MOV, an editing codec, offered for tracks', O.codecExt('dnxhr') === 'mov' && O.isProCodec('dnxhr') && O.isProCodec('prores') && !O.isProCodec('hevc') && O.TRACK_CODECS.join() === 'h264,prores,dnxhr');
t('DNxHR HQ is a little larger than ProRes 422', mbOf(est('dnxhr', 'standard')) > mbOf(est('prores', 'standard')), est('dnxhr', 'standard'));
const warn = (codec, q, sec = 600) => O.sizeWarning(sec, 1920 * 1080, 30, codec, q);
t('an editing codec always warns with size, make and download time', /Very large file: about 1[0-9](\.\d)? GB\. Takes \d+ to \d+ min to make and about \d+ min to download/.test(warn('prores', 'standard') ?? ''), warn('prores', 'standard'));
t('a short ProRes still warns, as a large file', /^Large file: about \d+ MB\. Takes a minute or two/.test(warn('dnxhr', 'small', 20) ?? ''), warn('dnxhr', 'small', 20));
t('an ordinary H.264 file does not warn', warn('h264', 'standard') === null);
t('a very long H.264 file does warn about its size', /^Large file: about [4-9](\.\d)? GB/.test(warn('h264', 'high', 3600) ?? ''), warn('h264', 'high', 3600));
t('quality words per codec', /HQX/.test(O.qualityHint('dnxhr', 'high')) && /SQ/.test(O.qualityHint('dnxhr', 'small')) && /HQ/.test(O.qualityHint('prores', 'high')) && /LT/.test(O.qualityHint('prores', 'small')) && /smaller file/i.test(O.qualityHint('h264', 'small')));

if (fail) { console.log(`${fail} failed`); process.exit(1); }
console.log('export-options: all passed');
