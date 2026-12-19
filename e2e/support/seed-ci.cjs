/**
 * Creates what the end-to-end tests expect on an empty database (CI): the
 * test host account, its show and test session with the fixed guest link,
 * and a "podcast" setup with one people-grid scene. Safe to run again: it
 * updates in place. Never point it at a database with real users' data.
 *
 *   MONGODB_URI=mongodb://localhost:27017/opus node e2e/support/seed-ci.cjs
 */
const path = require('node:path');
// npm workspaces may install these in backend/ or hoist them to the root.
const req = (m) => require(require.resolve(m, { paths: [path.join(__dirname, '../../backend'), path.join(__dirname, '../..')] }));
const mongoose = req('mongoose');
const bcrypt = req('bcryptjs');

const E2E = {
  email: process.env.E2E_EMAIL || 'e2e-host@test.local',
  password: process.env.E2E_PASSWORD || 'TestPass123',
  sessionId: process.env.E2E_SESSION_ID || '6af40471c845a38a4dc6ee15',
  projectId: '6af40471c845a38a4dc6ee18',
  shareToken: (process.env.E2E_GUEST_LINK || '/join/lB1uvW_OJJRr').split('/').pop(),
};

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Set MONGODB_URI');
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const now = new Date();
  const id = (s) => new mongoose.Types.ObjectId(s);

  const password = await bcrypt.hash(E2E.password, 12);
  await db.collection('users').updateOne(
    { email: E2E.email },
    { $set: { name: 'E2E Test Host', password, provider: 'local', emailVerified: true, tokenVersion: 0, plan: 'free', updatedAt: now }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );
  const user = await db.collection('users').findOne({ email: E2E.email });
  // A second real account: the producer link needs a signed-in Cue account (e2e producerJoins).
  await db.collection('users').updateOne(
    { email: process.env.E2E_PRODUCER_EMAIL || 'e2e-producer@test.local' },
    { $set: { name: 'E2E Producer', password: await bcrypt.hash('TestPass123', 12), provider: 'local', emailVerified: true, tokenVersion: 0, plan: 'free', updatedAt: now }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );

  await db.collection('projects').updateOne(
    { _id: id(E2E.projectId) },
    { $set: { userId: user._id, name: 'Testing recording and', description: '', sessionId: id(E2E.sessionId), updatedAt: now }, $setOnInsert: { recordings: [], edits: [], exports: [], createdAt: now } },
    { upsert: true },
  );

  await db.collection('sessions').updateOne(
    { _id: id(E2E.sessionId) },
    {
      $set: {
        userId: user._id, projectId: id(E2E.projectId), name: 'Recording - Nov 11', shareToken: E2E.shareToken, producerToken: 'oQDRh-PqikNW',
        date: new Date(now.toISOString().slice(0, 10)), startTime: '01:00', endTime: '02:00', timezone: 'UTC',
        status: 'scheduled', crew: [], stage: [], invitees: [], recordingActive: false, updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );

  const grid = { id: 'e2e-grid', type: 'grid', name: 'Everyone on stage', x: 2.5, y: 4.4, w: 95, h: 91.1, rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, opacity: 1, radius: 0, visible: true, locked: false, flipH: false, flipV: false, volume: 1, muted: false, filters: [], props: { nameTags: true, layout: 'auto', fit: 'fill', edge: false, avoid: true, mirror: false } };
  await db.collection('setups').updateOne(
    { userId: user._id, name: 'podcast' },
    { $set: { isDefault: false, quality: '1080p', destinations: [], scenes: [{ id: 'e2e-live', name: 'Live', layers: [grid], transition: { type: 'fade', ms: 300, src: '', cutAt: 500 }, hotkey: '' }], updatedAt: now }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );

  process.stdout.write(`Seeded ${E2E.email}, session ${E2E.sessionId}, guest link /join/${E2E.shareToken}, setup "podcast"\n`);
  await mongoose.disconnect();
})().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
