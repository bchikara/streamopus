#!/usr/bin/env node
// A stand-in for the local transcription service (transcription-service, Whisper)
// for load runs: answers POST /transcribe with a fixed transcript after a delay
// that stands for the model's work, so the queue cascade can be measured without
// a GPU. It never reads the audio file. Loopback only.
//
//   LOAD_STUB_PORT=15571 LOAD_STUB_DELAY_MS=3000 node scripts/load/stub-speech.mjs
//   then start the API and worker with TRANSCRIBE_PROVIDER=local TRANSCRIPTION_API_URL=http://127.0.0.1:15571
import http from 'node:http';
import { print } from './lib/report.mjs';
import { intEnv } from './lib/runner.mjs';

const PORT = intEnv('LOAD_STUB_PORT', 15571, { min: 1024, max: 65535 });
const DELAY_MS = intEnv('LOAD_STUB_DELAY_MS', 3000);
const SENTENCE = 'this is a load test take and every word here is made up so the clip finder has something to read and score today'.split(' ');

/** Sixty seconds of words, one every half second. */
function transcript() {
  const words = Array.from({ length: 120 }, (_, i) => ({ start: i * 0.5, end: i * 0.5 + 0.4, text: SENTENCE[i % SENTENCE.length], confidence: 0.9, speaker: i < 60 ? 'A' : 'B' }));
  return { success: true, transcript: { language: 'en', duration: 60, words } };
}

let served = 0;
let inFlight = 0;
let peak = 0;

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', served, inFlight, peak }));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/transcribe') { res.writeHead(404).end(); return; }
  inFlight++;
  peak = Math.max(peak, inFlight);
  req.resume();
  req.on('end', () => {
    setTimeout(() => {
      inFlight--;
      served++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(transcript()));
    }, DELAY_MS);
  });
});

server.listen(PORT, '127.0.0.1', () => print(`stub-speech: http://127.0.0.1:${PORT} (delay ${DELAY_MS} ms)`));
process.on('SIGTERM', () => { print(`stub-speech: served ${served}, peak in flight ${peak}`); server.close(() => process.exit(0)); });
