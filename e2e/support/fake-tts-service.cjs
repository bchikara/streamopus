/**
 * A stand-in for tts-service (same REST contract as the local-dev voice provider: /health, /voices,
 * POST /generate answering {success, audioUrl}, and the audio file itself) for e2e runs, so live TTS is
 * tested without loading a speech model. Every line "reads" as a 2 s 600 Hz tone at -6 dBFS (WAV), which
 * the stream renderer's program meter and ffmpeg can find. Lines received are counted at /said.
 *
 *   PORT=15842 node e2e/support/fake-tts-service.cjs
 */
const http = require('node:http');

const port = Number(process.env.PORT || 15842);
const said = [];

function tone(seconds = 2, hz = 600, sampleRate = 48000) {
  const n = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(0.5 * 32767 * Math.sin((2 * Math.PI * hz * i) / sampleRate)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
const WAV = tone();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { status: 'ok', service: 'tts-service (e2e stand-in)' });
  if (req.method === 'GET' && req.url === '/voices') return send(res, 200, { success: true, voices: [{ id: 'jenny', name: 'Jenny', languages: ['en'] }, { id: 'james', name: 'James', languages: ['en'] }] });
  if (req.method === 'GET' && req.url === '/said') return send(res, 200, { said });
  if (req.method === 'GET' && /^\/audio\/[a-z0-9]+\.wav$/.test(req.url)) { res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end(WAV); }
  if (req.method !== 'POST' || req.url !== '/generate') return send(res, 404, { error: 'not found' });
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 100_000) req.destroy(); });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch { return send(res, 400, { success: false, message: 'bad json' }); }
    said.push({ text: body.text, voiceId: body.voiceId });
    const id = Math.random().toString(36).slice(2, 10);
    send(res, 200, { success: true, audioUrl: `http://127.0.0.1:${port}/audio/${id}.wav`, duration: 2, fileSize: WAV.length });
  });
}).listen(port, '127.0.0.1', () => process.stdout.write(`fake tts on ${port}\n`));
