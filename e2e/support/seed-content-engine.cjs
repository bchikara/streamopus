/**
 * What e2e/content-engine.spec.ts needs on top of seed-ci.cjs: a take in the
 * e2e host's show with a word-timed transcript (a part about pricing, a
 * funny part, filler around them) and a finished export whose file is in
 * the stack's storage (MinIO standing in for R2), so a post can really be
 * uploaded to the fake platforms. Prints the ids as JSON. Safe to run again.
 *
 *   MONGODB_URI=... R2_ENDPOINT=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=... node e2e/support/seed-content-engine.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const req = (m) => require(require.resolve(m, { paths: [path.join(__dirname, '../../backend'), path.join(__dirname, '../..')] }));
const mongoose = req('mongoose');
const { S3Client, PutObjectCommand } = req('@aws-sdk/client-s3');

const PROJECT = '6af40471c845a38a4dc6ee18';
const RECORDING = '6af40471c845a38a4dc6ee31';
const EXPORT = '6af40471c845a38a4dc6ee32';
const KEY = 'exports/e2e-content/cut.mp4';

const FILLER = 'We started the show today by talking about the weather and the trip we took last week to the coast with the whole family.';
const PRICING = 'The price is the hardest part. We moved to a subscription plan at twenty dollars a month and the cost of the free tier went down.';
const FUNNY = 'And then the dog ate the microphone [laughter] haha that was hilarious honestly.';

function words() {
  const blocks = [...Array(6).fill(FILLER), PRICING, 'So what does it cost for a team? Is the price the same for everyone?', PRICING, ...Array(5).fill(FILLER), FUNNY, ...Array(5).fill(FILLER)];
  const out = [];
  let t = 0;
  blocks.forEach((b, i) => {
    for (const w of b.split(/\s+/)) { out.push({ text: w, start: t, end: t + 0.35, confidence: 0.95, speaker: i % 2 ? 'Speaker 2' : 'Speaker 1' }); t += 0.4; }
    t += 0.6;
  });
  return out;
}

(async () => {
  const size = fs.statSync(path.join(__dirname, '../fixtures/short-clip.mp4')).size;
  const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY } });
  await s3.send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: KEY, Body: fs.readFileSync(path.join(__dirname, '../fixtures/short-clip.mp4')), ContentType: 'video/mp4' }));

  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const id = (s) => new mongoose.Types.ObjectId(s);
  const now = new Date();
  const user = await db.collection('users').findOne({ email: process.env.E2E_EMAIL || 'e2e-host@test.local' });
  const w = words();
  const duration = w[w.length - 1].end + 1;
  await db.collection('recordings').updateOne({ _id: id(RECORDING) }, {
    $set: { projectId: id(PROJECT), name: 'Pricing talk', duration, status: 'ready', updatedAt: now },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  await db.collection('transcripts').updateOne({ recordingId: id(RECORDING) }, {
    $set: { language: 'en', words: w, fullText: w.map((x) => x.text).join(' '), duration, speakers: [], updatedAt: now },
    $setOnInsert: { createdAt: now, translations: [] },
  }, { upsert: true });
  await db.collection('clips').deleteMany({ recordingId: id(RECORDING) });
  await db.collection('exports').updateOne({ _id: id(EXPORT) }, {
    $set: {
      projectId: id(PROJECT), recordingId: id(RECORDING), editId: id('6af40471c845a38a4dc6ee33'), userId: user._id, name: 'E2E content cut', format: 'mp4', kind: 'video', status: 'ready',
      resolution: '1920x1080', durationSec: 3, doc: { format: '16:9', clips: [{ start: 0, end: 3 }] }, files: [{ name: 'cut.mp4', key: KEY, sizeBytes: size, contentType: 'video/mp4' }], readyAt: now, updatedAt: now,
    },
    $setOnInsert: { createdAt: now },
  }, { upsert: true });
  process.stdout.write(`${JSON.stringify({ recordingId: RECORDING, exportId: EXPORT, userId: String(user._id) })}\n`);
  await mongoose.disconnect();
})().catch((e) => { process.stderr.write(`${e.stack || e.message}\n`); process.exit(1); });
