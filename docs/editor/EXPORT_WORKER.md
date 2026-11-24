# Export worker: drawing added sources and captions

The export worker (backend `queues/editExportQueue.ts`, `services/export/`) draws an
edit's added sources (overlays) and captions with the editor's own React components
in a headless browser, and lays the result over the people with ffmpeg. This page is
what a machine that runs the worker needs.

## New dependency

**`playwright-core` 1.56.1**, pinned exactly in `backend/package.json`. It is the
driver only (no bundled browser, no test runner); the same version was already in the
repo's tree for the e2e tests (`@playwright/test` 1.56.1 at the root).

The browser it drives is **Chromium Headless Shell 141** (Playwright build 1194),
about 80 MB, installed outside the repo.

## Worker setup

From the repo root, once per machine (and again whenever `playwright-core` is bumped):

```sh
npm install
node node_modules/playwright-core/cli.js install --only-shell chromium
```

On Linux, also install the browser's system libraries (needs root):

```sh
node node_modules/playwright-core/cli.js install-deps chromium
```

The browser lands in `~/.cache/ms-playwright/chromium_headless_shell-1194` on Linux
(`~/Library/Caches/ms-playwright/...` on macOS); `PLAYWRIGHT_BROWSERS_PATH` moves it.
To use a browser installed some other way, point the worker at it:

```sh
EXPORT_BROWSER_PATH=/path/to/chrome-headless-shell
```

## Settings (backend `config/env.ts`)

| Variable | Default | What it does |
| --- | --- | --- |
| `EXPORT_LAYER_URL` | `FRONTEND_URL` | Where the worker opens the layer page (`/export-layer` of the frontend). The worker must reach it; nobody else needs to. |
| `EXPORT_BROWSER_PATH` | empty | A browser binary to use instead of Playwright's headless shell. |
| `EXPORT_OVERLAY_LOAD_MS` | `15000` | How long a frame waits for an image, font, web page or widget to load before it is drawn without it (and the export says so). |
| `EXPORT_CHUNK_CONCURRENCY` | `2` | Chunks rendered at once; each drawing chunk has its own page in the one browser. |

## How it works

1. `planOverlays.ts` (pure) works out, on the export's 30 fps grid, which overlay is on
   screen on every frame (the preview's SOURCE-time rule), each one's clock (kept pieces
   only), and cuts each chunk into stretches of frames that look the same: a logo shown
   for two hours is drawn once per two-minute chunk; tickers, videos, web pages and
   widgets are drawn every frame they are on screen. Captions add their own changes
   (asked from the page's own caption engine), including the 150 ms colour fade.
   Entry and exit animations (`utils/overlayMotion.ts`, drawn by the editor's own
   `MotionBox.tsx`) are drawn frame by frame while they run and held the rest of the
   time; a slide widens the captured area to the edge it comes from.
2. `renderOverlays.ts` opens `frontend/app/export-layer` per chunk, hands it the overlays,
   the owner's setups and brand, and the captions, draws each stretch with `show` and
   takes a transparent PNG of the part of the canvas they can paint
   (`layerPage.ts`). A concat list holds each PNG for its frames
   (`option framerate 30`, frame-exact).
3. `planChunks.ts` `chunkArgs` lays that list over the people in the chunk's own ffmpeg
   command. Video overlays are decoded by ffmpeg at the overlay clock
   (`overlayMedia.ts`, loop and hold rules of `useOverlayClock.ts`), shown by the page
   as still frames, and their sound goes into the mix as an added sound.
4. Web pages and custom widgets run on an injected clock (`timeShim.ts`): timers, Date,
   `requestAnimationFrame` and CSS animations move one frame at a time from the moment
   the overlay appears, so they come out the same on every export.

## Security

- The page fetches nothing about the edit: the worker passes everything in, so there is
  no endpoint or token that could expose an edit. Opened by anyone else, the page is
  empty.
- The browser has no network: it is pointed at a proxy that does not exist, WebRTC may
  use only that proxy, WebSockets are refused, and every request is answered by the
  worker (`netGuard.ts`): the layer page from `EXPORT_LAYER_URL`, Cue's own media from
  storage, decoded video frames from the work folder, and anything a user named only
  when it is https outside the private network. The address is checked when the
  connection opens (no DNS-rebinding window) and on every redirect.
- Custom widgets and web pages stay in the preview's sandboxed iframes.
- The browser profile lives in the export's work folder and goes with it; a worker that
  picks up an export after a crash first stops any browser left on that profile.

## What `skipped` can contain for a video export

| Key | Meaning |
| --- | --- |
| `enhance` | Sound clean-up is on in the edit and not applied yet. |
| `scene-video` | A Scene source shows a video; videos inside scenes are not drawn (the preview plays them on the wall clock, so there is no frame to match). |
| `missing-media` | An added image or video could not be loaded (missing file, 404, not https). |
| `web` | A web page or widget did not load in time, or its address is not allowed. |

Overlays and captions themselves are no longer listed: they are drawn.

## Cost (measured on an M-series Mac, 10 cores)

See the scale numbers in the export agent's report (2026-11-20). In short: static
overlays cost almost nothing; anything that changes every frame (ticker, video overlay,
web page, custom widget, karaoke or pop captions while a word is spoken) costs one
screenshot per frame, about 30 to 100 ms each at 1080p.

## Removed backgrounds (green screen and AI)

- Green screen needs nothing extra: ffmpeg's `chromakey`, `despill`, `alphamerge` and `scale2ref` (any ffmpeg 5+).
- AI needs the same Chromium headless shell as overlays, plus `@mediapipe/tasks-vision` resolvable from `backend/`
  (today it comes from the workspace's root `node_modules` through `@livekit/track-processors`; add it to
  `backend/package.json` before deploying the backend on its own) and `backend/assets/segmentation/selfie_segmenter.tflite`.
  The page has no network; the library, WASM, model and frames are all answered by the worker (`services/export/segmenter.ts`).
- Cost per AI person, measured on an M-series Mac: about 30 s per minute of video to segment a 720p camera, 49 s for
  1080p (single page, CPU), plus the drawing (28 s per minute at 720p, 63 s at 1080p with a blur background).
  Masks are written per chunk (FFV1, lossless) in the work folder and deleted once the chunk is drawn.
