// Standalone check for the stream canvas encoding (utils/egressEncoding.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/egress-encoding.check.ts
//
// Landscape follows the setup's quality (720p30 at 3 Mbps, 1080p30 at 4.5 Mbps), the vertical and
// square canvases keep 1080 lines, and the controller passes encoding options for every canvas
// (the bug: landscape got LiveKit's default preset).

import fs from 'fs';
import path from 'path';
import { canvasEncoding, isStreamQuality } from '../egressEncoding';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const l720 = canvasEncoding('landscape', '720p');
check(l720.width === 1280 && l720.height === 720 && l720.framerate === 30 && l720.videoBitrate === 3000, 'landscape 720p is 1280x720 at 30 fps, 3 Mbps', l720);
check(l720.layout === 'stage', 'landscape keeps the stage layout', l720.layout);

const l1080 = canvasEncoding('landscape', '1080p');
check(l1080.width === 1920 && l1080.height === 1080 && l1080.framerate === 30 && l1080.videoBitrate === 4500, 'landscape 1080p is 1920x1080 at 30 fps, 4.5 Mbps', l1080);

const fallback = canvasEncoding('landscape');
check(fallback.width === 1920 && fallback.height === 1080, 'no quality reads as the 1080p default', fallback);
check(canvasEncoding('landscape', '4k').height === 1080, 'an unknown quality reads as 1080p');

const portrait = canvasEncoding('portrait', '720p');
check(portrait.width === 1080 && portrait.height === 1920 && portrait.layout === 'portrait' && portrait.videoBitrate === 4500, 'portrait stays 1080x1920 whatever the quality', portrait);
const square = canvasEncoding('square', '720p');
check(square.width === 1080 && square.height === 1080 && square.layout === 'square', 'square stays 1080x1080', square);

check(isStreamQuality('720p') && isStreamQuality('1080p') && !isStreamQuality('480p') && !isStreamQuality(undefined), 'quality guard');

// The controller hands the encoding to LiveKit for every canvas, never only for portrait and square.
const controller = fs.readFileSync(path.resolve(__dirname, '../../controllers/livekitController.ts'), 'utf8');
const body = controller.slice(controller.indexOf('export async function startCanvasEgress'), controller.indexOf('/** Typed destinations'));
check(/canvasEncoding\(format, quality, preset\)/.test(body), 'startCanvasEgress reads the encoding for its canvas and quality');
check(/\n\s+encodingOptions: new EncodingOptions/.test(body) && !/canvas \?/.test(body), 'encoding options are passed unconditionally');
check(/startCanvasEgress\(room, t\.format, t\.urls as string\[\], hostId, t\.quality, t\.encoding\)/.test(controller), 'Go live passes the setup quality');
const setups = fs.readFileSync(path.resolve(__dirname, '../../services/hostSetups.ts'), 'utf8');
check(/quality: setup\.quality/.test(setups), 'a saved setup carries its quality into each canvas group');

process.stdout.write(`egress-encoding: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
