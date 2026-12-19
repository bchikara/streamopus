/**
 * What e2e/youtube-captions.spec.ts and e2e/custom-shortcuts.spec.ts need on
 * top of seed-ci.cjs: a take in the e2e host's show with a camera track (the
 * fixture clip, in the stack's storage) so the editor opens on it, a word-timed
 * English transcript with timed Spanish and Arabic translations, and a ready
 * 16:9 export of it (a long-form video, not a Short) whose file is in storage,
 * so a post can really be uploaded to the fake YouTube with caption tracks.
 * Prints the ids as JSON. Safe to run again.
 *
 *   MONGODB_URI=... R2_ENDPOINT=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=... node e2e/support/seed-captions-keys.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const req = (m) => require(require.resolve(m, { paths: [path.join(__dirname, '../../backend'), path.join(__dirname, '../..')] }));
const mongoose = req('mongoose');
const { S3Client, PutObjectCommand } = req('@aws-sdk/client-s3');

const PROJECT = '6af40471c845a38a4dc6ee18';
const RECORDING = '6af40471c845a38a4dc6ef41';
const TRACK = '6af40471c845a38a4dc6ef42';
const EXPORT = '6af40471c845a38a4dc6ef43';
const KEY = 'exports/e2e-captions/cut.mp4';
const TRACK_KEY = 'uploads/e2e-captions/camera.mp4';
const FIXTURE = path.join(__dirname, '../fixtures/short-clip.mp4');

const words = () => 'Hello and welcome to the show today'.split(' ').map((w, i) => ({ text: w, start: i * 0.4, end: i * 0.4 + 0.3, confidence: 0.95, speaker: 'Speaker 1' }));
const line = (text) => ({ start: 0, end: 2.8, source: 'Hello and welcome to the show today', text });

(async () => {
  const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY } });
  const body = fs.readFileSync(FIXTURE);
  for (const Key of [KEY, TRACK_KEY]) await s3.send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key, Body: body, ContentType: 'video/mp4' }));

  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const id = (s) => new mongoose.Types.ObjectId(s);
  const now = new Date();
  const user = await db.collection('users').findOne({ email: process.env.E2E_EMAIL || 'e2e-host@test.local' });
  await db.collection('recordings').updateOne({ _id: id(RECORDING) }, {
    $set: { projectId: id(PROJECT), name: 'Captions and keys take', duration: 3, status: 'ready', deletedAt: null, updatedAt: now },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  await db.collection('projects').updateOne({ _id: id(PROJECT) }, { $addToSet: { recordings: id(RECORDING) } });
  await db.collection('tracks').updateOne({ _id: id(TRACK) }, {
    $set: {
      recordingId: id(RECORDING), participantId: user._id, participantName: 'E2E Host', sourceId: 'e2e-camera', sourceName: 'Camera', type: 'video', sourceType: 'camera', status: 'ready',
      url: TRACK_KEY, codec: 'h264', startTime: now, endTime: now,
      s3Key: TRACK_KEY, size: body.length, duration: 3, width: 640, height: 360, hasAudio: true, mimeType: 'video/mp4', updatedAt: now,
    },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  await db.collection('transcripts').updateOne({ recordingId: id(RECORDING) }, {
    $set: {
      language: 'en', words: words(), fullText: words().map((w) => w.text).join(' '), duration: 3, speakers: [], updatedAt: now,
      translations: [
        { language: 'es', fullText: 'Hola y bienvenidos al programa de hoy', translatedAt: now, lines: [line('Hola y bienvenidos al programa de hoy.')] },
        { language: 'ar', fullText: 'مرحبا بكم في برنامج اليوم', translatedAt: now, lines: [line('مرحبا بكم في برنامج اليوم.')] },
      ],
    },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  await db.collection('exports').updateOne({ _id: id(EXPORT) }, {
    $set: {
      projectId: id(PROJECT), recordingId: id(RECORDING), editId: id('6af40471c845a38a4dc6ef44'), userId: user._id, name: 'E2E captions cut', format: 'mp4', kind: 'video', status: 'ready',
      resolution: '1920x1080', durationSec: 3, doc: { format: '16:9', clips: [{ start: 0, end: 3 }] }, files: [{ name: 'cut.mp4', key: KEY, sizeBytes: body.length, contentType: 'video/mp4' }], readyAt: now, updatedAt: now,
    },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  process.stdout.write(`${JSON.stringify({ recordingId: RECORDING, exportId: EXPORT })}\n`);
  await mongoose.disconnect();
})().catch((e) => { process.stderr.write(`${e.stack || e.message}\n`); process.exit(1); });
