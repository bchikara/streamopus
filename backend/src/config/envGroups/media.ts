import { IS_PROD } from './mode';
import { bool, num, optional } from '../envReaders';

/** LiveKit, exports, auto-frame. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface MediaEnv {
  /** LiveKit project key (LiveKit Cloud or the self-hosted livekit.yaml keys). Dev default devkey. */
  LIVEKIT_API_KEY: string;
  /** LiveKit project secret. Dev default secret. */
  LIVEKIT_API_SECRET: string;
  /** LiveKit address browsers connect to (wss://<project>.livekit.cloud or wss://lk.example.com). */
  LIVEKIT_WS_URL: string;
  /** Cue's stream renderer page (LiveKit custom egress template). Empty = LiveKit's default layout. */
  EGRESS_TEMPLATE_URL: string;
  /** How long a show waits for a host who dropped out before ending (services/hostPresence.ts). */
  HOST_GRACE_SECONDS: number;
  /** Editor exports (services/export): exports rendering at once in this process. */
  EXPORT_WORKER_CONCURRENCY: number;
  /** ffmpeg commands one export runs at once. */
  EXPORT_CHUNK_CONCURRENCY: number;
  /** A source file up to this size is copied to local disk for an export; a larger one is read from storage in ranges. */
  EXPORT_LOCAL_INPUT_MAX_MB: number;
  /** Minutes one steadied copy or Keep-in-frame job may run before it is stopped and marked failed (queues/footageQueue.ts). */
  FOOTAGE_JOB_TIMEOUT_MIN: number;
  /** Headless Chromium for export layers; empty uses Playwright's chromium-headless-shell (in the image). */
  EXPORT_BROWSER_PATH: string;
  /** The Python with numpy and OpenCV that finds people for Keep in frame (assets/subject/detect.py). */
  SUBJECT_PYTHON: string;
  /** Clip detection also listens and looks (laughter, loud moments, movement; services/avSignals). Off: transcript only. */
  CLIP_AV_SIGNALS: boolean;
  /** JSON of points per sound/picture signal, e.g. {"laughter":14,"motion":0} (utils/clipAvScore DEFAULT_AV_WEIGHTS). Empty: the defaults. */
  CLIP_AV_WEIGHTS: string;
  /** Where export workers load the layer page (frontend /export-layer); empty uses FRONTEND_URL. */
  EXPORT_LAYER_URL: string;
  /** Time an export waits for a layer page to load. */
  EXPORT_OVERLAY_LOAD_MS: number;
  /** Stream delay: where LiveKit egress pushes a delayed destination (Cue's MediaMTX, e.g. rtmp://cue-rtmp:1935/delay). Empty = stream delay off (a delayed destination cannot go live). */
  STREAM_DELAY_INGEST_URL: string;
  /** Where the delay relay reads that path back (the same MediaMTX as seen from the API host, e.g. rtmp://127.0.0.1:1935/delay). Empty = STREAM_DELAY_INGEST_URL. */
  STREAM_DELAY_PULL_URL: string;
  /** Folder for the delay buffers (about delay x bitrate per delayed destination). Empty = the system temp folder. */
  STREAM_DELAY_DIR: string;
  /** The ffmpeg the delay relay runs. */
  STREAM_DELAY_FFMPEG: string;
  /** Delayed destinations one API process relays at once; more are refused with a plain reason. */
  STREAM_DELAY_MAX_RELAYS: number;
  /** Test only, ignored in production: a stand-in for LiveKit Egress that pushes a test picture with ffmpeg (services/egressStub.ts). */
  EGRESS_STUB: boolean;
  /** Largest video an Export for LMS package carries inside its zip (services/lms/); larger ones stream from Cue instead. At most 3800 (zip without zip64). */
  LMS_PACKAGE_MAX_MB: number;
  /** Large meetings: tiles on one gallery page on a desktop (4-49; phones show fewer). The client receives video only for these. */
  MEETING_PAGE_SIZE: number;
  /** Large meetings: how many of the latest speakers each person hears at once (1-12). Everyone else's audio is not received. */
  MEETING_TOP_SPEAKERS: number;
  /** New studio (non-meeting) sessions start with their waiting room on: guests arriving by the link wait until let in (utils/meetingRoom.ts startingRoom). Off keeps the old walk-in behaviour for new sessions too. */
  STUDIO_WAITING_ROOM_DEFAULT: boolean;
  /** New sessions let signed-in people with no seat ask to join from the studio address (services/askToJoin.ts). Sessions made before the feature stay off. */
  ASK_TO_JOIN_DEFAULT: boolean;
}

export const mediaEnv: MediaEnv = {
  LIVEKIT_API_KEY: optional('LIVEKIT_API_KEY', 'devkey'),
  LIVEKIT_API_SECRET: optional('LIVEKIT_API_SECRET', 'secret'),
  LIVEKIT_WS_URL: optional('LIVEKIT_WS_URL', 'ws://localhost:7880'),
  EGRESS_TEMPLATE_URL: optional('EGRESS_TEMPLATE_URL', ''),
  HOST_GRACE_SECONDS: Math.max(10, num('HOST_GRACE_SECONDS', 180)),
  EXPORT_WORKER_CONCURRENCY: Math.max(1, num('EXPORT_WORKER_CONCURRENCY', 2)),
  EXPORT_CHUNK_CONCURRENCY: Math.max(1, num('EXPORT_CHUNK_CONCURRENCY', 2)),
  EXPORT_LOCAL_INPUT_MAX_MB: Math.max(0, num('EXPORT_LOCAL_INPUT_MAX_MB', 512)),
  FOOTAGE_JOB_TIMEOUT_MIN: Math.max(1, num('FOOTAGE_JOB_TIMEOUT_MIN', 180)),
  // The headless browser that draws added layers (docs/editor/EXPORT_WORKER.md); empty: Playwright's own chromium-headless-shell.
  EXPORT_BROWSER_PATH: optional('EXPORT_BROWSER_PATH', ''),
  SUBJECT_PYTHON: optional('SUBJECT_PYTHON', 'python3'),
  CLIP_AV_SIGNALS: bool('CLIP_AV_SIGNALS', true),
  CLIP_AV_WEIGHTS: optional('CLIP_AV_WEIGHTS', ''),
  // Where the export's layer page is served (frontend app/export-layer); empty: FRONTEND_URL.
  EXPORT_LAYER_URL: optional('EXPORT_LAYER_URL', ''),
  EXPORT_OVERLAY_LOAD_MS: Math.max(2000, num('EXPORT_OVERLAY_LOAD_MS', 15000)),
  // Stream delay relay (services/streamDelay): off until the ingest address is set.
  STREAM_DELAY_INGEST_URL: optional('STREAM_DELAY_INGEST_URL', ''),
  STREAM_DELAY_PULL_URL: optional('STREAM_DELAY_PULL_URL', ''),
  STREAM_DELAY_DIR: optional('STREAM_DELAY_DIR', ''),
  STREAM_DELAY_FFMPEG: optional('STREAM_DELAY_FFMPEG', 'ffmpeg'),
  STREAM_DELAY_MAX_RELAYS: Math.max(0, num('STREAM_DELAY_MAX_RELAYS', 20)),
  EGRESS_STUB: !IS_PROD && bool('EGRESS_STUB', false),
  LMS_PACKAGE_MAX_MB: Math.min(3800, Math.max(1, num('LMS_PACKAGE_MAX_MB', 2048))),
  MEETING_PAGE_SIZE: num('MEETING_PAGE_SIZE', 25),
  MEETING_TOP_SPEAKERS: num('MEETING_TOP_SPEAKERS', 5),
  STUDIO_WAITING_ROOM_DEFAULT: bool('STUDIO_WAITING_ROOM_DEFAULT', true),
  ASK_TO_JOIN_DEFAULT: bool('ASK_TO_JOIN_DEFAULT', true),
};
