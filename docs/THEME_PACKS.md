# Show packs (theme packs)

Tracker: `show-packs` (P2), `show-pack-import` (P1), `theme-customizer` (P1), `theme-builder` (P2), `theme-gallery-sharing` (P3). Owner decisions are dated 2026-12-02.

**Status: phase 1, 2a, 2b and 2c.** Phase 1 was research, a design and one working built-in pack ("Neon Vice"). The pack is applied through the real setup and brand APIs and drawn by the real renderer: the studio program, the stream page (`/egress`) and the overlay link all use `SceneRenderer`. **Phase 2a (2026-12-03): six built-in packs**, see section 8b. **Phase 2c (2026-12-03): bring-your-own import** (section 10): `.cuepack` and the owner's theme folders, the sandbox origin, the runtime shim and the "Yours" row. **Phase 2b (2026-12-03): the Setups Look tab, the Show panel Look card with live switching, pack updates and layer detaching** (section 11). **Theme builder (2026-12-04): built**, see section 13.

Background: `docs/research/STREAM_CONTROL_PANEL.md` sections 1.5, 3.4 "Game IP" and 4.3/4.6. The owner's own tool is `~/Desktop/Project/kazenomichi-broadcast`. It was read only, and none of its art was copied.

---

## 1. Rules (owner, 2026-12-02)

**Cue's own packs**
- Original names and original art. A pack may take a *mood* from a game, but never its name, logo, characters, UI or HUD, fonts or music. Examples:
  - "Neon Vice" (retro city nights)
  - "Samurai Dawn" (ink-wash, wind and grass)
  - "Ink and Steel" (myth-action)
  - The aim is 4 to 6 packs.
- Every pack carries a `legal` line.
- `lib/packs/__checks__/packs.check.mjs` fails the build if a pack's visible words name a game, a studio or a known place from a game.

**Imported packs**
- Imported packs, such as the owner's game-named ones, are private to the account or workspace that imported them.
- They are never listed publicly, shared through a link or offered in a gallery.
- `theme-gallery-sharing` (P3) is for original work only and needs a legal review before it opens.

**Pack rules** (the owner's own, kept):
- Keep the gameplay centre clear on overlay scenes: x 400 to 1400 and y 160 to 800 at 1920x1080. In canvas percent that is x 20.8 to 72.9 and y 14.8 to 74.
- On-stream text is at least 22 px at 1080p. That is 1.15 canvas-width units (cqw), the unit layer sizes use.
- Loops animate transform and opacity only, and stop under reduced motion in the studio. The stream keeps them.
- Particle caps: 30 on overlays, 60 on full-screen scenes.
- Fonts are self-hosted or from Cue's loadable list.

---

## 2. Research: how stream tools do themes

Sources are labelled **CONFIRMED** (official docs or code read) or **REPORTED** (third-party pages or search snippets). A 403 on Streamlabs, StreamYard and Nerd or Die support pages meant some facts came from snippets only.

### 2.1 What a complete theme contains

| Product | What a theme includes | Apply | Customise |
|---|---|---|---|
| **Streamlabs Desktop** | "Overlays" are the screens (Starting soon, BRB, Ending), the live layout, webcam frames and labels. "Widget themes" restyle the alert box, event list, chat box and goal. Further categories: reactive overlays and "Dual Output" (horizontal and vertical at once). CONFIRMED [streamlabs.com/themes](https://streamlabs.com/themes) | "Select and Install", then a popup offers the matching alert and widget themes. One click makes a scene collection. The full library needs Ultra. | No first-party recolour. Guides use Hue or Color Correction filters per source, which fail on pre-rendered webm stingers. REPORTED ([streamspell](https://www.streamspell.com/post/how-to-customize-overlay-colors-in-obs-streamlabs), [NoD](https://nerdordie.com/blog/tutorials/using-color-filters-to-enhance-your-overlay/)) |
| **StreamElements** | A gallery with Alerts, Themes and Widgets sections. A sample theme has 5 scenes: Starting Soon, BRB, Stream Ended, Chatting and more. REPORTED [widgets.streamelements.com](https://widgets.streamelements.com/theme/pride-animated-package) | A link that imports into "My Overlays". | Overlay editor, plus widget fields. |
| **OWN3D Pro** | An OBS plugin library. Install adds OBS scenes plus editable sources, and alerts switch on automatically. CONFIRMED [own3d.tv](https://own3d.tv/en/blog/own3d-pro/own3d-pro-setup-explanation/) | One button per design. You add your own camera and capture by hand. | The Scene Builder edits colours, fonts, text, frames and backgrounds. REPORTED [help.own3d.tv](https://help.own3d.tv/hc/en-us/articles/16762857993629-OWN3D-Pro-Scene-Builder) |
| **Nerd or Die** | Animated parts ship as WEBM. Packs also include fonts to install and the design files. REPORTED [nerdordie.com](https://nerdordie.com/how-to-set-up-live-stream-overlays-and-alerts/) | Streamlabs: an `.overlay` quick import. StreamElements: a "Setup All Scenes" link. OBS: manual or scene-collection import. "Super Charged" import is Windows only. | Mostly by editing files or using colour filters. Also sells an "Advanced Overlay Maker" inside Streamlabs. |
| **Visuals by Impulse** | Now sold on the Elgato Marketplace: visualsbyimpulse.com redirects there (CONFIRMED). Elgato documents per-app scene-collection imports. REPORTED | `.overlay` for Streamlabs, `.json` for OBS. | Files. |
| **StreamYard** | A Brand holds logo, colours, a "theme" (the style of comments and banners), overlays, backgrounds, banners, ticker and name tags. CONFIRMED [streamyard.com/branding](https://streamyard.com/branding) | Pick a brand. Up to 10 brand folders, with assets clicked on live. REPORTED | Colours and logo. Limits: logo 200x200, overlays 1280x720, image 20 MB, GIF 3 MB, video under 200 MB, 100 overlays per folder. REPORTED [support](https://support.streamyard.com/hc/en-us/articles/360052275112-How-Many-Overlays-Can-I-Upload) |

**The common shape:**
- A complete theme is the scene run (Starting soon, Live, BRB, Ending, Offline/Intermission), plus alerts, lower thirds or labels, a chat box, a stinger and a webcam frame.
- Apply is one click and makes scenes.
- Customising is weak everywhere except OWN3D's builder. Hue filters break on video, and Streamlabs paywalls the library.

**Cue's opening:**
- Packs are tokens plus Cue-drawn art, so a colour change recolours every layer, the stinger included.
- They work in a browser studio, where no competitor has real themes. StreamYard's "theme" is only a brand colour scheme.

### 2.2 Bringing your own theme: formats, code, limits, security

**Formats**
- **Streamlabs `.overlay`** is a zip with `config.json` at its root plus the asset files. Export leaves out capture sources. Import extracts with `extractZipNoSymlinks()`, which rejects symlinks and any path escaping the target folder (zip-slip). CONFIRMED in the open-source desktop code ([overlays.ts](https://github.com/streamlabs/desktop/blob/master/app/services/scene-collections/overlays.ts), `app/util/extract-zip.ts`).
  - Node types include image, video, text, webcam, widget, streamlabel, transition, smartBrowserSource and game-capture.
  - Fonts may need installing before import. REPORTED
- **OBS** reads Streamlabs collections. CONFIRMED [obsproject.com/kb/scene-collections](https://obsproject.com/kb/scene-collections)
- **Streamlabs imports StreamElements overlays** when you paste your SE JWT. REPORTED [streamlabs.com/streamelements-importer](https://streamlabs.com/streamelements-importer)
  - Lesson: never ask for an account credential to import art.

**Custom code**
- **StreamElements custom widget**: HTML, CSS, JS, fields JSON and data. CONFIRMED [widget-structure](https://docs.streamelements.com/overlays/widget-structure), [custom-widget](https://docs.streamelements.com/overlays/custom-widget)
  - It runs "in protected sandbox", with no cookies, `console` or IndexedDB.
  - External scripts and CSS imports are allowed, so the network is open.
  - It gets `onWidgetLoad` (field data) and `onEventReceived` (alerts, chat, `kvstore:update`).
  - `SE_API.store` is shared across all of the account's widgets, and its keys can never be deleted.
  - Fields include image, video and sound pickers, `googleFont` and colour. A raw file input is not supported.
- **Streamlabs**: the Alert Box has a per-type "Custom HTML/CSS/JS" toggle, and the Custom Widget listens to most events with no built-in queue. REPORTED
  - App-store apps declare permissions in `manifest.json`, are served from Streamlabs' CDN, and are reviewed. REPORTED [slobs-platform docs](https://slobs-platform.readme.io/docs)
  - No CSP or sandbox details are published.

**Upload limits**
- Streamlabs alert media: gif, jpeg, png, webm and mp4, 200 KB to 45 MB. Sounds: mp3, ogg and wav. REPORTED, possibly dated.
- StreamElements publishes no size limit.

**OBS browser source**
- It is CEF, from a URL or a local file. CONFIRMED [obsproject.com/kb/browser-source](https://obsproject.com/kb/browser-source)
- `window.obsstudio` has permission levels 0 to 5. The default is "read OBS status", and level 5 can start or stop the stream and recording. CONFIRMED [obs-browser](https://github.com/obsproject/obs-browser)
- **OBS runs CEF with `--no-sandbox`.** In 2024 a proof of concept chained three things into code execution on the streamer's machine. REPORTED [lilting.ch](https://lilting.ch/en/articles/obs-browser-source-page-permission-cef-sandbox)
  - an overlay XSS (chat inserted with `innerHTML`)
  - a V8 bug (CVE-2024-7971)
  - the missing sandbox

**Credentials in URLs**
- Streamlabs widget URLs embed a legacy account token. CONFIRMED [dev.streamlabs.com](https://dev.streamlabs.com/v1/reference/legacytoken)
- A theme or widget URL must never carry an account credential. Cue's overlay link already uses a per-setup, rotatable, read-only secret.

**Licences**
- Streamlabs purchases are a licence to use on Streamlabs only. Copying is barred, and Ultra themes stop when Ultra ends. REPORTED [terms](https://streamlabs.com/terms)
- On the Elgato Marketplace, a refund revokes the licence. REPORTED
- **Assume paid pack art is per-buyer and not redistributable:**
  - A user may import their *own* purchased files privately, the way they already use them in OBS.
  - Cue never re-hosts them publicly.

**Not resolved:**
- StreamElements' iframe, CSP and network policy, and its size limits.
- A current official Streamlabs size ceiling.
- Whether StreamYard can switch a whole brand live outside webinars.
- Nerd or Die's product licence.

### 2.3 Patterns adopted for Cue (design-inspiration)

- **Gallery to preview to apply** (Streamlabs' theme page, Keynote and Google Slides theme chooser): a big live preview of every screen, colour variants as swatches, words kept. One click makes the setup. Rejected: installing straight from the card without a preview, which makes it a blind buy.
- **Restyle, not replace** (Google Slides "change theme", StreamYard brands): switching a setup's pack swaps tokens and pack layers and keeps the creator's own layers.
- **Customise through tokens** (OWN3D Scene Builder, Canva brand kit): colours, fonts, logo and a few named words. Never hue filters.
- **Live switch with one stinger** (the owner's tool plays each scene's exit, then reloads into the new theme): confirm on air, cover with the stinger, swap under it.
- **Imported code isolated like an app store, not like OBS.** Imported JS runs only in an opaque-origin iframe with a strict CSP and no network. Rejected: the StreamElements model (scripts open to the network) and OBS's unsandboxed CEF.

---

## 3. One pack format for three sources

The same manifest serves all three: built-in packs (Cue's own), imported packs (a user's file, private) and customised packs (a creator's choices over either). Code in `frontend/lib/packs/types.ts` (`ShowPack`) is the v1 shape. The import file is the same shape as JSON.

```
ShowPack v1
  id, name, version (semver), mood, forWho, legal
  format: 1                         // pack format version (import checks this)
  origin: 'builtin' | 'imported'    // imported: ownerId + workspaceId, private
  brand: BrandKit + { graphics: 'plain' | 'neon' | ..., pack: id }
  palettes: [{ id, name, colors: Partial<brand colours> }]
  scenes: { startingSoon, live, brb, ending, offline, liveNoCam?, intermission? }  // Cue Scene[] (layers)
  stinger: { art } | { src: asset, cutAt }      // procedural (built-in) or a video (imported)
  presets: { lowerThirds[], moments[], ticker[] }   // Show panel presets
  fields: [{ key, label, value, max, targets: [{ slot, layer, prop }] }]   // the customizer's words
  assets?: { [name]: { file, type, bytes, sha256 } }    // imported only
  code?: { [slot]: { entry, contract: 'kazenomichi-1.1' | 'cue-widget-1' } }   // imported only, sandboxed
```

### 3.1 What each part maps onto in Cue (nothing new to render)

| Pack part | Becomes |
|---|---|
| `brand` (+ palette) | A brand kit (`models/Brand.ts`). Its colour, font, logo and name-tag tokens recolour every layer. Two new optional fields: `graphics` (how fired lower thirds and moments are drawn) and `pack` (which pack it came from). |
| `scenes` | Ordinary setup scenes (`Setup.scenes`), saved through `sanitizeScenes`. Hotkeys 1 to 5. Every layer stays editable in the scene editor. |
| Art | A new widget kind **`art`** with an `art` id and a `variant`. Cue's own code draws it (`components/stage/packArt/`) from the brand's colours. Unknown ids are dropped on save (`backend/src/utils/packArt.ts`). |
| Lower third and moment style | `brand.graphics` (or a lower-third layer's own `style`). `WidgetView` draws the pack's style for scene widgets *and* for graphics fired from the Show panel. |
| Stinger | The scene transition `{ type: 'stinger', art }`. `SceneTransition` draws a procedural stinger in brand colours instead of a video. Imported packs use their exported WebM as the existing video `src`. |
| `presets` | The Show panel's lower-third, moment and ticker presets (phase 2: today the Show panel keeps its own last-used values). |
| `fields` | The words written into the named layers on apply, and later by the customizer. |
| Alerts, countdown, goal, ticker, socials | The existing layer types (`alerts`, `widget` kinds) with token colours, so the live show (`lib/stage/show.ts`) drives them. |

### 3.2 Built-in packs carry no code

- A built-in pack is data. Its look comes from a small set of art pieces and styles that ship with Cue, are reviewed like any other code and are drawn by `SceneRenderer`.
- The stream renderer therefore never runs pack-supplied JavaScript, and recolouring costs nothing.
- The cost is that each new pack's art is a Cue code change. That is about 150 to 300 lines per pack (Neon Vice: `NeonVice.tsx` plus `NeonSlash.tsx`), reviewed and checked by `packs.check.mjs`.

### 3.3 Imported packs: files, limits, scanning

**Single file**
- The file is `.cuepack`, a zip with `pack.json` at its root and `assets/` and `code/` folders, the same idea as Streamlabs' `.overlay`. Export from Cue writes the same file.
- Owned assets are bundled. Brand logos and fonts are bundled only if the user uploaded them.

**Limits** (proposed):
- 50 MB per pack and 15 MB per file.
- At most 400 files and 5 packs per account on Free.
- Images: png, jpg, webp, gif and svg. SVG is re-serialised with scripts, `foreignObject`, event attributes and external references removed.
- Video: webm and mp4, which must probe as video through `services/media/admit.ts`.
- Fonts: woff2 and woff, parsed as fonts.
- Audio: mp3, ogg, wav and m4a.
- Code: js, mjs, css, html and json.
- Nothing else is allowed. No executables, archives inside archives or source maps.

**Unzip rules:**
- No symlinks, no `..` and no absolute paths (zip-slip, as Streamlabs does).
- Cap the uncompressed total and the compression ratio (zip bombs).
- Normalise names to `[\w.-/]`.
- Every file is typed by its content, never its extension (the existing upload admission).

**Scanning**
- Type sniffing, the SVG sanitiser and font parsing.
- The size and dimension caps.
- A static scan of code for network and escape attempts: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `navigator.sendBeacon`, `window.open`, `top.`, `parent.` outside the bridge, and absolute URLs. A hit is **reported** to the uploader as "this pack tries to reach the internet; it will be blocked". The sandbox blocks it anyway, so the scan is advice, not the control.
- Optional malware scanning (ClamAV) on assets, for workspaces.

**Versioning**
- `format` is the pack-format version, and Cue refuses a newer one with a plain message.
- `version` is the pack's own semver.
- Re-importing the same `id` makes a new version beside the old. Setups keep the version they used until the owner chooses "Update to 1.2.0", which shows what changes.
- Packs are stored as R2 blobs keyed by sha256 under the workspace, plus a `ShowPack` row: owner, workspace, visibility (`private` only for now), versions and scan results.

---

## 4. Apply, switch live and customise

### 4.1 Apply (built: new setup from a pack)

- **Setups > New setup > Show packs > [pack] > preview > Use [pack]**, implemented in `SetupsPage.createFromPack`:
  1. `POST /api/brands` with the pack brand (palette, name, pack id and graphics style).
  2. `POST /api/setups` with the pack's five scenes, after the fields are written in.
  3. `PUT /api/setups/:id {brandId}`.
  4. Open the scene editor.
- The scenes are ordinary layers, saved through `sanitizeScenes` like any template. Neither apply nor this branch adds a new endpoint.
- **Restyle an existing setup** (phase 2, the Setups detail "Look" tab), in Google Slides' "change theme" pattern:
  - The pack's scenes are matched by slot. Scenes are tagged with `pack: { id, slot }` on apply, so they can be found again.
  - Pack-owned layers (tagged `packLayer: true`) are replaced, and the creator's own layers are kept in place.
  - The dialog lists what changes before anything is saved. It never overwrites silently.

### 4.2 Switch live (built in phase 2b, see section 11 for how it differs), host and producer

A **Look** card in the Show panel holds the setup's pack and palette chips. It also offers "Switch every scene to [pack]".

**On air** it asks once: "Switch every scene to Ink and Steel now? Viewers see the change." Then the server:
1. Sends a `show` data message `{ kind: 'pack-switch', at }`. Every renderer, the studio program and the stream page, plays the *new* pack's stinger at `at`.
2. At the stinger's cut point it swaps the session's live brand and the setup's scene set in `stageState`, using the room-metadata mirror that already carries `brand` and `scene`. The change happens under the cover.
3. Writes nothing to the saved setup unless the host chooses "Save to setup". That is the docs/setups rule: live changes never edit the saved setup.

More details:
- **Who:** the host or a producer, through `runner()` like `scene:set`. A palette-only switch needs no stinger: tokens change, and widgets re-render with their own short fade.
- **Same-pack palette or words:** applied at once, like a brand save today (`refreshLiveSessions`).
- **The overlay link** gets the new brand through the same feed (`services/overlayFeed.ts`).

### 4.3 Customise (`theme-customizer`, P1)

Three depths. The owner picks how far phase 2 goes.
1. **Colours, logo and name.** The palette swatches plus a full colour editor are the existing Brand tab, which already recolours every scene. The preview already has palettes.
2. **Words.** The pack's `fields` are one form, written into the named layers. The preview already has "Your handle". Layout and art are untouched, as `packs.check.mjs` checks.
3. **Fonts.**
   - Built-in packs: any font from Cue's list.
   - Imported packs: their bundled fonts, or an uploaded woff2.
   - "Reset to pack" restores the pack's brand values.

**Breaking-proof:**
- The customizer only edits brand tokens and field values.
- Layout, art ids and motion remain the pack's.
- Anything deeper happens in the scene editor, where the layer stops being "pack-owned" and a later restyle keeps it.

### 4.4 Builder (`theme-builder`, P2)

- The builder is the existing scene editor plus a "Save as pack" step. It names the five slots, picks a stinger (a video upload or a Cue procedural one) and the fields, and exports `.cuepack`.
- No code: users build with Cue's layers and art pieces.
- Its output is an imported-style pack *without* a `code` section, so it can later be shared in a public gallery (`theme-gallery-sharing`, P3) once moderated.

---

## 5. Imported code: the sandbox (design for `show-pack-import`, needs a security review)

### 5.1 Threat model

**Attacker:**
- an uploader who imports a malicious pack, or is tricked into it (a pack sold or shared as "free GTA overlay");
- or a pack whose JS is fine but which renders attacker-controlled text: chat names and alert messages, the 2024 OBS XSS chain.

**Targets:**
1. The Cue app origin: session cookies and tokens, the REST API acting as the user, stream keys and social tokens behind it.
2. The stream renderer (egress Chrome on Cue's servers): its LiveKit token, the room's media, other tenants on the same machine, internal network and cloud metadata endpoints.
3. Viewers: phishing text, flashing content, crypto mining in the streamer's browser source.
4. Cue's costs: CPU and GPU-heavy packs in egress.

### 5.2 Controls (all required before import ships)

**Isolation**
- Imported code runs only inside `<iframe sandbox="allow-scripts">`: no `allow-same-origin`, no forms, no popups, no top navigation, no downloads. It is served from a separate registrable domain, for example `cuepack-usercontent.net`, never a subdomain of the app. The frame gets an opaque origin: no cookies, storage or access to the parent DOM.
- **CSP on every pack response:**
  ```
  default-src 'none'; script-src <pack-origin>/<packId>/<version>/ 'unsafe-eval'?; style-src <same> 'unsafe-inline'; img-src <same> data: blob:; font-src <same>; media-src <same> blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'
  ```
  - No network at all (`connect-src 'none'`).
  - The owner's packs need no network: none of their js or css references an http(s) URL. An allow-list per pack is a later, reviewed option and is off by default.
  - `'unsafe-eval'` stays off unless a known library needs it.
- **Permissions-Policy**: camera, microphone, geolocation, payment, usb, serial, hid, clipboard, display-capture and fullscreen all `()`.
- **Bridge.** One `postMessage` channel with a fixed schema. Cue sends `{ state, event }`; the pack can send only `{ ready, done:<eventId>, error }`. Cue validates every message, and the pack never receives a token, an id that grants anything, a URL with a secret, or other people's data. Chat and alert text arrive already sanitised, and the runtime shim's helpers only set `textContent` (the owner's `esc()`).

**Stream renderer**
- Packs are served from a pack origin the egress network policy allows. The egress container gets no route to Cue's internal services or cloud metadata from frames: an egress-side network policy, not only CSP.
- Per-frame CPU and GPU budget: the frame is torn down and replaced with the pack's static fallback when it exceeds N ms of main-thread time per second, or when it fails `ready` within 5 s.
- WebGL needs measuring in egress Chrome (likely software rendering).

**Studio and preview**
- Same frame and CSP. The frame is never given focus traps or pointer capture beyond its box, and it cannot open dialogs.

**Content**
- Photosensitivity: a flash check on the preview capture (more than 3 large luminance flips per second warns).
- Packs are private to the uploader's account or workspace. Nothing imported is public.
- Takedown: a workspace admin can disable a pack, and Cue staff can disable a pack hash everywhere.

**Audit**
- Import, version change and enable or disable are activity lines (`services/activity.ts`). Scan results are stored with the version.

**Why not OBS's model:** OBS runs CEF without a sandbox on the user's own machine. Cue runs the code on its servers, for many tenants, beside media and credentials, so the bar is the app-store bar: isolated origin, no network, reviewed bridge.

### 5.3 Running an imported pack (shape)

- A new layer type, **`theme`** (or a `web` subtype), points at `{ packId, version, slot }`. `LayerStage` renders it as the sandboxed iframe at the layer box, in the studio and in egress alike.
- A full-screen slot is a `theme` layer at 0,0,100,100 under the people layers.
- An overlay slot is a `theme` layer over the game.

---

## 6. The owner's packs: migration and converter feasibility

**Studied** (read only): `core/theme-contract/contract.js` v1.1.0, `docs/THEME_GUIDE.md`, `core/runtime/boot.js`, and `themes/gta-vi` (file list, `theme.json`, `scenes/stinger.js`, DESIGN.md).

**Shape of a pack:**
- `theme.json` and `scenes/<slot>.js` for 8 slots (journey, gameplay, gameplay-nocam, brb, ending, offline, audio, stinger), plus css, fonts (woff2), js and plates (jpg).
- Each scene module exports `mount(ctx)` and returns hooks.
- Packs import Cue-agnostic helpers by absolute URL (`/core/runtime/core.js`, `timer.js`, `state-shape.js`) and use the globals `gsap` and `CustomEase`.
- **No network**: no http(s) URL in any theme js or css.
- **5 of 6 use WebGL** (`js/gl/gl.js`).
- Sizes: 0.7 MB (A Way Out) to 4.3 MB (Wukong).
- Each has an exported `exports/stinger.webm` and `stinger-light.webm`.

**Converter: feasible.** About 6 to 9 days after the sandbox exists:

| Their contract | Cue |
|---|---|
| `theme.json` id, name, version, accent, tokens, palettes, copy, moments, lowerThirds, ticker, webcam, legal | `pack.json`: brand from `accent` and `tokens` (mapped to accent, primary, background, surface and text by name or contrast), palettes as palette ids (the pack's own CSS handles them via `data-theme`), and the presets and copy as fields. |
| Slots journey, gameplay, gameplay-nocam, brb, ending, offline | Scenes Starting soon, Live (theme layer + host camera at `webcam` x/y/w/h + alerts), Live no cam, BRB, Ending, Offline, each a `theme` layer at the slot. |
| `audio` slot (TTS) | Dropped: Cue's alert voice plays TTS (`services/alerts/alertPipeline.ts`). |
| `stinger` slot | `exports/stinger.webm` uploaded as the stinger video `src`, with `cutAt` read from the comment in `stinger.js` (for example 560 ms). |
| `/core/runtime/*.js` imports, `window.gsap` | Served by Cue on the pack origin as a **runtime shim**: the same helper API (`h`, `esc`, `flags`, `mountElapsed`, `scheduleLine`) and GSAP vendored. `boot.js` is replaced: no `/api/boot` fetch and no WebSocket; state and events arrive over the postMessage bridge. |
| `ctx.store` keys (nowPlaying, handle, socials, schedule, show, goal, viewers, credits, brbMessage, ...) | Filled from Cue: the brand handles, the session's show state (`lib/stage/show.ts`: countdown, goal, ticker, clean), the pack fields, and the viewer count where known. |
| Hooks `onWelcome` / `onBatch` / `onSuperChat` | Cue alerts (`alerts` data topic): follow and subscribe become onWelcome, tip becomes onSuperChat, and 3 or more queued become onBatch. The frame answers `done` so Cue's queue waits, which is the owner's Promise pattern. |
| `onMoment`, `onLowerThird`, `onCountdown`, `onGoalUpdate`, `onThemeExit` | The Show panel's moment and lower third, `show.countdown` ticks, `show.goal`, and a pack switch with the 2.5 s exit rule. |

**What blocks a working import prototype today** (why phase 1 did not build it):
1. **No sandbox origin yet.** Serving pack files needs a second domain with its own TLS, CSP headers and storage path. Running them on the app origin, even for a demo, would break the rule this design exists for, so it was not done.
2. **No `theme` layer and no runtime shim** (sections 5.3 and 6). About 3 days.
3. **WebGL in egress is unmeasured.** The packs' GL worlds may run on software rendering in egress Chrome. The plan is to measure CPU per frame on the egress box before accepting full-screen GL slots. Overlay slots are DOM and GSAP only and should be fine.
4. **The security review** asked for by `show-pack-import` must sign off sections 3.3 and 5 first.

---

## 7. UI design

All screens use the tape theme and the shared styles in `components/tape/ui.ts` (`CARD_PICK`, `DIALOG`, `BTN_PRIMARY`, `INPUT`).

1. **Gallery** (built): Setups > New setup opens a "Show packs" row above "Show types". A pack card is a live render of its Starting soon scene in the pack's brand, with its name, a black "Show pack" tag, its mood and "Preview". References: the Streamlabs theme library, Canva styles. Shot: `01-gallery.png`.
2. **Preview** (built):
   - A big live preview with a strip of the five scenes; picking one plays the pack's stinger into it.
   - Overlay scenes are shown over a stand-in for the game, the owner's "preview over a gameplay frame".
   - On the right: palette swatches, "Your handle", the lime **Use [pack]**, "Play the stinger", and the legal line.
   - Shots: `02`, `03`, `04`.
3. **Setups detail > Look tab** (phase 2): the current pack, palette and fields, "Change pack" (the gallery in restyle mode, showing what changes), and "Reset to pack". It sits beside the existing Brand tab: Brand is the full token editor, Look is the pack-level view.
4. **Show panel > Look card** (phase 2): palette chips (apply at once) and pack chips (on air: confirm once, then the stinger). Producers see it too. On a phone it sits under "More".
5. **My themes** (phase 2, `show-pack-import`):
   - A "Yours" row at the top of the gallery lists imported and built packs, each with a "Private" chip and its version.
   - **Import** is a card at the end of that row. It opens a file picker for `.cuepack`, or a folder with `theme.json` for the owner's format, and shows the scan: "48 files, 2.6 MB. Fonts: 9. Code: runs isolated, no internet." Then it previews in the sandbox. Import is never one click: the scan sheet has an explicit "Add to my themes".
   - Failure states: one calm line per problem ("This pack tries to reach the internet; Cue blocks that" and "stinger.webm is not a video") with the file name. Red only for a refusal.
6. **Builder entry points** (P2): "Save as pack" in the scene editor's setup menu, and "Make your own" as the last card in the gallery.

---

## 8. What phase 1 built (files)

**Backend**
- `backend/src/utils/packArt.ts`: art ids, stinger arts, widget styles and variants.
- `backend/src/utils/sceneSchema.ts`: widget kind `art` (`art`, `variant`), a lower third `style`, and transition `art`. Unknown values are dropped.
- `backend/src/utils/brandSchema.ts`, `backend/src/models/Brand.ts` and `backend/src/controllers/brandController.ts`: brand `graphics` and `pack`.

**Frontend**
- `frontend/lib/packs/{types,art,neonVice,index}.ts`: the format, the Neon Vice manifest, and `packBrand` and `packScenes`.
- `frontend/components/stage/packArt/{NeonVice,NeonSlash,PackArt}.tsx`: the art, the lower-third and moment style, and the stinger.
- `WidgetView.tsx` (the `art` kind, styled lower third and moment) and `SceneTransition.tsx` / `SceneRenderer.tsx` (the procedural stinger in brand colours).
- `components/tape/setups/NewSetupDialog.tsx`, `packs/PackPreview.tsx` and `SetupsPage.tsx` (`createFromPack`).

**Check**
- `frontend/lib/packs/__checks__/packs.check.mjs`, in `scripts/run-checks.mjs`. It checks:
  - every slot, with hotkeys 1 to 5;
  - the stinger on every scene;
  - that the server keeps every pack field and the stinger art;
  - that art ids are known;
  - the clear centre and the 22 px minimum;
  - that colours are tokens;
  - that fields land without moving layout;
  - that palettes and the brand survive `sanitizeBrand`;
  - that no game or studio names appear;
  - that unknown art and stinger ids are dropped by the server.

**Neon Vice**
- Five scenes:
  - Starting soon: a dusk sky, a sign, a countdown and a handle bar.
  - Live: game capture, host camera in a neon frame, guests at the left edge, a live bar and alerts top right, all outside the centre box.
  - BRB: a night sky, a sign and a ticker.
  - Ending: dusk, a sign and a follow bar.
  - Offline: night, a sign and the schedule.
- The lower third and moments are in its style, including those fired from the Show panel.
- The "slash" stinger: five leaning bands and a striped sun.
- Three palettes: Dusk, Ultraviolet and Sunburst.
- Five customise fields.

**Verified on an isolated stack**
- The stack: its own Mongo, a throwaway Redis, its own LiveKit, the API and the web app on spare ports.
- Playwright made a setup from the pack through the real dialog, then opened the studio with that setup on air and switched scenes with hotkeys 1 to 5.
- A hidden renderer joined the room and opened the stream page (`/egress`, the page LiveKit egress records), with screenshots at 1920x1080. These screenshots are in `docs/theme-packs/`:
  - `01-gallery`, `02-pack-preview`, `03-pack-preview-ultraviolet` and `04-preview-stinger-mid`: the gallery and the preview.
  - `05-scene-editor`.
  - `studio-1-starting-soon` and `studio-2-live`: the studio program.
  - `stream-1..5-*`: the stream renderer, one per scene.
  - `stream-stinger-0450/0700/0950`: the stinger on the stream at about 450, 700 and 950 ms after the switch.
  - `stream-live-lower-third`: a lower third fired from the Show panel, drawn in the pack's style.
- Known gaps in the shots:
  - Headless Chrome cannot share a screen, so the Live scene's game capture is empty on the stream. The preview shows the Live scene over a stand-in for the game instead.
  - A lower third fired in an earlier run was still on air, set to "Stay", while the scenes were shot. It stays on air across scene changes, as the Show panel intends.
  - The Starting soon countdown box was made transparent after the shots were taken.

---

## 8b. Phase 2a: five more built-in packs (2026-12-03)

Owner decisions (2026-12-03): launch with 4 to 6 packs, at least 2 not for gaming; live switching allowed with one confirm and the pack's stinger; packs are free on every plan; original names and art only.

**The six packs** (gallery order, `lib/packs/index.ts SHOW_PACKS`):

| Pack | For | Look | Live scene | Lower third / moment | Stinger | Palettes |
|---|---|---|---|---|---|---|
| Neon Vice | gaming | retro city sunset, glass and neon | game full screen | leaning glass card / neon sign | five leaning bands | Dusk, Ultraviolet, Sunburst |
| Samurai Dawn | gaming | ink wash on paper, rising sun, grass in the wind, petals | game full screen, camera in brush strokes | ink brush stroke with a red seal / red ink splash | ink and red strokes sweep, the sun stamps | Dawn, Moonlit, Autumn |
| Ink and Steel | gaming | comic panels: halftone, speed lines, riveted steel | game full screen, camera in a comic panel | yellow caption box + steel strip / starburst | three tilted panels slam in, a burst | Classic, Cold steel, Rust |
| Clean Studio | talk | quiet editorial: big flush-left type, one accent rule | everyone in a grid over the backdrop, episode line | white card with an accent rule / pull quote | panels rise, a hairline draws | Paper, Ink, Sage |
| Warm Room | talk | wood panels, a lamp's glow, a shelf, soft lights | everyone in a grid over the room | stitched leather card / speech bubble | warm rings bloom from the centre | Lamplight, Evergreen, Rosewood |
| Signal | talk | broadcast desk: deep blue, turning wire globe, ticker | shared screen large, host and guests in a column, ticker | two-tier news strap / breaking banner | stacked bars sweep, a ring locks on | Night desk, Daybreak, Mono |

**Format changes**
- `ShowPack.category`: `gaming` or `talk`. Talk packs may put people (grid, person) in the Live centre, never graphics; gaming packs keep the game centre clear of everything and show the game full screen.
- Art ids are `<pack art>.<piece>` with the same four pieces for every pack (`sky`, `frame`, `sign`, `bar`; `lib/packs/art.ts`, mirrored in `backend/src/utils/packArt.ts`). Stingers: `neonVice.slash`, `samuraiDawn.brush`, `inkSteel.panels`, `cleanStudio.wipe`, `warmRoom.iris`, `signal.sweep`. Brand `graphics` (the lower third and moment style): `neon`, `ink`, `comic`, `clean`, `warm`, `signal` (`STYLE_ART` maps each to its art set). The server keeps them (`sanitizeBrand`, `models/Brand.ts` enum).
- Each pack's art is one set (`components/stage/packArt/kit.tsx PackArtSet`: Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger, keyframes), registered in `PackArt.tsx`. Files: `SamuraiDawn.tsx`, `InkSteel.tsx`, `CleanStudio.tsx`, `WarmRoom.tsx`, `Signal.tsx` (Neon Vice unchanged). Brush edges are static SVG masks (`kit.tsx Ink`), never animated filters.
- Manifests: `lib/packs/{samuraiDawn,inkSteel,cleanStudio,warmRoom,signal}.ts` with shared builders in `lib/packs/build.ts` (`standardFields` gives every pack the same five words; Clean Studio adds the episode title, Signal the ticker).
- Gallery: chips "All / Gaming / Talk and podcasts" over the pack cards (Streamlabs' and Canva's category filters), and each card names who the pack is for.

**Check** (`packs.check.mjs`) now also checks: the art set, stinger and style all belong to the pack; a category, three palettes, presets and the handle field; fonts on Cue's list; 4 to 6 packs with at least 2 talk packs; every art set used; every pack style survives the server; more banned names (games, comics publishers and heroes, news networks, talk shows, other stream tools).

**Screenshots** (`docs/theme-packs/`, isolated stack, `/egress` at 1920x1080, each pack applied through the real gallery): `<pack>-stream-1-starting-soon` to `-5-offline`, `<pack>-stream-stinger` (a frame near the cut), `<pack>-stream-graphics` (a lower third and a moment fired from the Show panel on the Live scene), `<pack>-preview`, and `06-gallery-six-packs`, `07-gallery-talk-filter`. Neon Vice's stream shots are the phase 1 ones.

**Gaps**
- Headless Chrome cannot share a screen, so gaming Live scenes show the brand background where the game would be, and Signal's screen area is empty.
- Countdown: every pack's countdown sits on a backing in its own colours (checked), so the time reads over the art; with no time set it draws nothing on air (no empty box; `WidgetView` Countdown), and "Set a time" shows only in the editor and gallery. The Starting soon shots (all six, Neon Vice included) are taken with the Show panel countdown running.
- Sign second lines: Neon Vice's now sits on a dark glass strip with a brighter tube colour (it was dim teal over the striped sun); Warm Room's is brighter with a soft shadow. The others already sit on a backing (Samurai Dawn paper tag, Ink and Steel caption box, Signal strip) or on a plain backdrop (Clean Studio).
- Not built here (another agent's phase 2 work): the Look tab, the Show panel Look card and live switching.

## 9. Owner questions before phase 2

The decisions to make are in the phase 1 report. They are also listed here so they live with the design:

**Answered 2026-12-03:** 2 (colours, logo, words and fonts; moving or deleting a layer detaches it), 3 (a Look tab on the setup and a Look card in the Show panel; Brand is linked, not merged), 4 (on air with one confirm and the stinger) and 8 (free on every plan). See section 11.

1. **Pack list and names.**
   - Ship Neon Vice + Samurai Dawn + Ink and Steel + which of the following? "Clean Studio" (podcast), "Warm Room" (talk), "Signal" (webinar), "Night Drive", "Paper Cut".
   - Are 4 to 6 at launch right, and should at least two be non-gaming?
2. **Customisation depth for P1:** colours + logo + words (the fields), or fonts too? Should a creator be able to move pack layers and still get pack updates (layer tagging), or does moving a layer detach it?
3. **Gallery placement:**
   - Inside "New setup" only (built now)?
   - Also a "Looks" tab on Setups, and a Look card in the Show panel for live switching?
   - Does the Brand tab merge into Look?
4. **Live switching:** on air with one confirm and a stinger (proposed), or off-air only at first?
5. **Import scope and policy:**
   - Accept the owner's folder format directly (the converter), `.cuepack` only, or both?
   - Private per account, or per workspace?
   - The limits in 3.3?
   - May imported packs ever reach the network (an allow-list), or never?
6. **Sandbox origin:** approve a separate domain for pack content (for example `cuepack-usercontent.net`) and the egress network policy work.
7. **WebGL packs in the cloud renderer:** allow full-screen GL slots after measuring, or require imported full-screen slots to fall back to a still or video loop in the stream?
8. **Paid packs:** is the pack gallery free on every plan, or are some packs on paid plans? Streamlabs paywalls themes, and that is a common user complaint.
9. **Legal:** counsel review of pack naming ("Neon Vice" evokes a game title; the owner chose it) and of the private-import policy before any public gallery.

---

## 10. Phase 2c: bring-your-own import (built 2026-12-03)

### 10.1 Decisions

**Owner (2026-12-03):**
- Accept both formats: Cue's `.cuepack` zip and the owner's theme folder (converted on import).
- A separate registrable domain for pack content is approved. Working name `cuepack-usercontent.net`, set as `PACK_CONTENT_ORIGIN`. In dev it is `http://127.0.0.1:<PACK_CONTENT_PORT>`, which is a different site from `localhost`.
- Packs are free. There is no plan gate.

**Defaults set for this phase** (the lead's, open to the owner):
- Imports are private to the workspace that imported them. Anyone in the workspace sees them in "Yours", and nothing is listed anywhere else.
- Imported packs get no network at all. There is no allow-list.
- Limits: 50 MB per pack, 15 MB per file, 400 files. A workspace holds 20 packs, and a pack keeps 10 versions.
- WebGL is allowed after a CPU budget check, and the pack falls back to a still or loop video when it fails. The frame is replaced when:
  - it is not `ready` within 5 s;
  - Cue's host page stops sending its heartbeat for 3 s;
  - the main thread loses more than 400 ms a second (host lag) or 450 ms (the shim's own count) three times.
  - The fallback is the pack's still (`plates/*`), else its stinger or loop video, else a plain background. Overlay slots fall back to nothing, so the game stays visible.

### 10.2 What was built

**Import pipeline (backend)**
- `utils/packZip.ts`: Cue's own safe zip reader, with no zip library. It trusts only the central directory, and each local header must match it. It refuses:
  - symlinks, devices, encryption and zip64;
  - methods other than stored or deflate;
  - `..`, absolute paths, drive letters, backslashes and control characters;
  - names outside `[\w.-/]`, more than 8 levels deep, and duplicate names that differ only by case.
  - It also caps the per-file and overall compression ratio (zip bombs), caps inflate at the declared size, checks the CRC, and enforces the limits above.
- `utils/packFiles.ts`: every file is typed by content, and its extension must agree. It refuses:
  - nested archives (zip, gzip, 7z, rar, bz2, xz, tar) and programs (PE, ELF, Mach-O, wasm);
  - source maps.
  - Pack HTML is kept only as text and served `text/plain`.
- `utils/svgClean.ts`: SVGs are re-serialised from an allow-list. Scripts, foreignObject, `on*` attributes, `javascript:` and outside `href`/`url()` are removed, and a DOCTYPE or ENTITY is refused.
- `utils/packManifest.ts`: reads `pack.json` (format 1; a newer format is refused in plain words) or converts `theme.json`:
  - slots map to scenes: journey becomes Starting soon, gameplay becomes Live (overlay), gameplay-nocam becomes Live no cam, and brb, ending and offline keep their names;
  - the `audio` slot, notes, build scripts, Streamlabs skins and extra exports are dropped, and listed in the scan as "Left out";
  - `/themes/<id>/` imports are made relative;
  - the stinger is `exports/stinger.webm`, with `cutAt` and length read from `scenes/stinger.js`.
- `services/packs/importPack.ts`:
  - videos must probe as H.264/VP8/VP9/AV1 (`setupAssets.playableVideo`), and sounds through `checkSound`;
  - blocked hashes are refused;
  - files are stored per workspace at `packs/<workspaceId>/<sha256>`;
  - the import is kept as a **pending** version (TTL 1 h) until "Add to my themes".
- `utils/packScan.ts`: the static scan. It only warns, with one line per kind per file:
  - network: fetch, XHR, WebSocket, EventSource, beacons, RTCPeerConnection, WebTransport;
  - escape: parent/top/opener, cookies;
  - storage, eval, popups and outside URLs.
- Versions (`models/ShowPack.ts`): one `ShowPack` per workspace and id, and one `ShowPackVersion` per import with its own random 128-bit `key`.
  - A re-import of the same id is a new version beside the old one.
  - A setup's theme layers name a version's key, so the setup keeps that version until an update moves its layers and stinger to the latest one (since 2026-12-05 through the look rules, `PUT /api/setups/:id/look` mode `update`; the old `POST /api/packs/:id/update-setup` was removed in section 17).
- On setup save, theme layers and pack stingers whose key is not in the setup's own workspace are dropped (`services/packs/setupLayers.ts`).
- Takedown and audit:
  - Owners and admins turn a pack off or on (`/api/packs/:id/disable|enable`). It stops loading at once on this process and within 5 s elsewhere.
  - Cue staff (`SUPPORT_STAFF_IDS`/`ADMIN_USER_ID`) block a sha256 everywhere (`POST /api/packs/block`).
  - A takedown outlives the pack (security review fix, 2026-12-03). Turning a pack off writes a workspace `PackTakedown` row with the pack id and every archive hash it was imported from. While that row exists, an import with the same id or archive is refused, even after the pack was removed. Only owners and admins clear it, by turning the pack back on or with `GET/DELETE /api/packs/takedowns[/:id]`.
  - A pack that was turned off can be removed only by an owner or admin, never by its importer (`takedown.ts mayRemovePack`).
  - Activity lines (type `pack`): `pack.imported`, `pack.version_added`, `pack.disabled`, `pack.enabled`, `pack.deleted`, `pack.setup_updated`. Scan results are stored with the version.
- REST `/api/packs`: `GET /`, `POST /import` (multipart `file`, `packImportLimiter` 20 an hour, appended after the existing named limiters), `POST /imports/:versionId/confirm`, `DELETE /imports/:versionId`, `POST /:packId/disable|enable`, `DELETE /:packId`, `POST /block` (`update-setup` was removed in section 17).

**Sandbox origin**
- `services/packs/origin.ts` runs in-process in dev (`PACK_CONTENT_PORT`), or as `node dist/packOrigin.js` on its own host in production. It answers GET and HEAD only and never sets a cookie. An unknown, pending, turned-off, removed or blocked key answers 410.
- Two frames, both `sandbox="allow-scripts"` without `allow-same-origin`, so the origin is opaque:
  1. **Host** (`/h/<key>/<slot>`): Cue's `pack-runtime/core/host/host.js`.
     - CSP `frame-src <origin>/p/<key>/` only, so the pack cannot navigate its frame to another site, and `frame-ancestors` is FRONTEND_URL plus `PACK_FRAME_ANCESTORS`.
     - It relays the bridge with a fixed schema and rate limits the pack (40 messages a second; past 400 the pack is cut).
     - It sends a heartbeat with its own main-thread lag.
     - A second `load` of the pack frame (the pack navigated) removes the pack and reports `fail`.
  2. **Pack** (`/p/<key>/_cue/<slot>`): CSP `default-src 'none'`, `connect-src 'none'`, `frame-src`/`child-src`/`worker-src`/`object-src`/`manifest-src 'none'`, `form-action 'none'` and `base-uri 'none'`.
     - Scripts come only from the pack's path, `/core/runtime/` and `/vendor/gsap/`; styles, images, fonts and media only from the pack's path (plus `data:`/`blob:` for pictures and fonts). No `unsafe-eval`.
     - The CSP header also carries `sandbox allow-scripts`, so the URL opened top-level is sandboxed too.
- Every answer carries:
  - a Permissions-Policy denying camera, microphone, display capture, geolocation, payment, USB, serial, HID, Bluetooth, MIDI, clipboard, fullscreen and the rest;
  - `nosniff`, `Referrer-Policy: no-referrer`, `X-DNS-Prefetch-Control: off`;
  - `Access-Control-Allow-Origin: *`, because module scripts and fonts load with CORS from origin "null", with no credentials.
- `pack-runtime/core/runtime/guard.js` runs before any pack code. It removes RTCPeerConnection and the rest of WebRTC (ICE is not covered by CSP), WebTransport, workers, BroadcastChannel, `sendBeacon` and `window.open`.
- The bridge (`frontend/lib/packs/bridge.ts`):
  - **Down:** `state` (countdown, goal, ticker, clean feed, handle, socials, palette) and `event` (alert, moment, lower third).
  - **Up:** only `ready`, `done:<id>`, `error` and `perf`, plus the host's `beat` and `fail`.
  - The app accepts a message only when it comes from the host frame's window with origin `"null"` and matches the schema exactly.
  - Text is cleaned before it is sent: no control or direction characters, no `<>`, capped.
  - No token, id, address or URL with a secret is ever sent.
  - Cue's own lower third, moment, goal or countdown is not drawn twice under a pack slot that draws it.
- `/egress`, the studio, the scene editor and the overlay link draw the same `PackFrame` (`components/stage/PackFrame.tsx`) through the new layer type `theme` (`utils/themeLayer.ts`). The overlay link keeps overlay slots only.

**Runtime shim** (`backend/pack-runtime/`, served on the pack origin)
- `/core/runtime/core.js`, `timer.js`, `state-shape.js` and `store.js` keep the theme contract's helper API (`h`, `esc`, `flags`, `applyPalette`, `batchNames`, `formatClock`, `mountElapsed`, `scheduleLine`). They were written for Cue.
- GSAP 3.15 and CustomEase are vendored under `/vendor/gsap/` (GSAP standard licence).
- `cue-boot.js` replaces `boot.js`: no `/api/boot` and no WebSocket. The config comes from the page, and the store is fed from Cue's show state over the bridge:
  - follows and raids become `onWelcome` subscriber, subscriptions become member, tips become `onSuperChat`, and 3 or more in a row become `onBatch`, one at a time with the Promise wait;
  - moment, lower third, countdown ticks (4 a second plus `zero`), goal (always/off), clean feed and palette are fed the same way.

**UI** (design-inspiration: Chrome's "Add extension" review, Figma and Canva's end-of-row "+" tile, Vercel's one-line build log)
- Setups > New setup has a "Yours" row with imported packs, each with "Private", its version and "Preview". The last card is Import, with a `.cuepack file` button and a `Theme folder` button (the folder is zipped in the browser by `lib/packs/zip.ts`).
- The scan sheet appears in place. It shows files and size, scenes, fonts and pictures, "Code: runs isolated, with no internet and no access to your account. Private to this workspace.", a WebGL note, one line per finding with its file, and "Left out: N files". Then Cancel or **Add to my themes**.
- A refused pack shows one red line, each problem with its file, and "Choose another". Red is used only there.
- The imported preview runs the pack's real screens in the sandbox, one at a time, with palettes and **Use [name]**. That makes a brand kit and one scene per slot. Live and Live no cam put the game capture and the host camera (Live only) at the pack's webcam rectangle under the overlay. Every scene gets the pack's stinger video.

### 10.3 Checks that prove each control

- `backend/src/utils/__checks__/pack-zip.check.ts`: the malicious-zip corpus (zip-slip, absolute, drive letter, backslash, control characters, odd names, symlink, device, encryption, unknown method, header/index mismatch, bad CRC, inflate past declared size, zip64, split, per-file bomb, per-file, total and count limits, duplicate case, depth, empty).
- `backend/src/utils/__checks__/pack-files.check.ts`:
  - content typing, the SVG sanitiser and the scan;
  - both manifest formats and the converter;
  - the `PACK_CONTENT_ORIGIN` site rules;
  - every CSP directive and the Permissions-Policy;
  - shell JSON breakout;
  - a live pack-origin server: headers on runtime files and on a 410, no cookies, 405 on POST, 404 for anything else.
- `backend/src/services/packs/__checks__/pack-takedown-db.check.ts` ('db'): the importer cannot remove a turned-off pack; after removal, the same archive or the same id is refused; another workspace is not affected; clearing the takedown or turning the pack back on lets it in.
- `frontend/lib/packs/__checks__/bridge.check.mjs`:
  - forged messages are refused: wrong window, a real origin, extra fields, unknown kinds, bad ids, out-of-range numbers;
  - text is cleaned, and the state carries no ids, tokens or addresses;
  - events go once, and graphics are not drawn twice;
  - pack file addresses never leave the pack path;
  - imported scenes survive `sanitizeScenes`, while forged keys, slots, paths and stinger sources are cleaned;
  - the zip CRC is correct.
- `e2e/show-pack-import.spec.ts`:
  1. A converted copy of `themes/a-way-out` (copied to a scratch folder) is imported through the Theme folder picker, scanned, added, previewed and used. Its Starting soon and Live scenes render in the pack frame on `/egress`.
  2. A hostile pack (`e2e/support/hostilePack.ts`) runs in the scene editor on the app origin with a test cookie and a `localStorage` secret set:
     - inside its frame it cannot read cookies, `localStorage`, `sessionStorage` or the parent or top document;
     - it has no RTCPeerConnection, and `window.open` returns null;
     - fetch (the API with cookies included), dynamic import and workers fail;
     - nothing reaches the test's exfiltration server: fetch, XHR, WebSocket, EventSource, beacon, picture, style, frame, form, import or self-navigation;
     - forged `fail`/`done` messages sent straight to the app window change nothing;
     - the frame that navigated itself is cut and replaced;
     - a pack that burns the main thread is swapped for its still;
     - the CSP, host CSP and Permissions-Policy headers are present.

**Run (2026-12-03, isolated stack: own mongod, redis-server, MinIO container, LiveKit, API with the pack origin, `next dev`):**
- Both e2e tests passed, and the checks are green.
- `docs/theme-packs/import-pack-hostile-scan.jpg` shows the scan sheet for the hostile pack. `import-pack-hostile-editor.jpg` shows its frame running while the frame that navigated itself is replaced by a plain background.
- Screenshots of the owner's converted theme (scan, preview, `/egress` Starting soon and Live) were checked during the run but are not committed, because they show a game-named private import.

### 10.4 Gaps (not done here)

- **Egress network policy** (5.2, "Stream renderer") is infrastructure: egress Chrome must reach only the app, LiveKit and the pack origin, never internal services or cloud metadata. CSP stops the pack's own requests; an egress-side policy is still needed for defence in depth. It is listed for the owner in DEPLOY.md.
- **WebGL in real egress is unmeasured**: the budget swap is tested with a busy loop in local Chrome only. The shim's `perf` count can be faked by a hostile pack. The host's lag measure is only reliable while the host and the pack share a renderer thread; Chrome's isolation of sandboxed frames may split them. A per-container CPU limit on egress is still advised.
- **Self-navigation**: the host's `frame-src` blocks the request, and the second `load` cuts the pack. The e2e saw no request leave.
- **DNS prefetch / `<link rel=preconnect>`**: CSP `default-src 'none'` and `X-DNS-Prefetch-Control: off` cover what Chrome honours; other browsers may still resolve a name.
- **Pending imports that expire**: swept hourly since 2026-12-04 (section 12).
- **Font parsing**: fonts are checked by signature (wOF2/wOFF) only, not parsed. **ClamAV** is not wired. The **photosensitivity flash check** is not built.
- **Alert queue**: the frame's `done` is accepted but Cue's server alert queue still times alerts by template length. It does not wait for the pack.
- **UI**: "Update to x.y.z", the takedown buttons, "Remove pack" and the takedown list were built 2026-12-04 (section 12); the Look tab and live switch in phase 2b (section 11).
- **Export**: `.cuepack` export was built 2026-12-04 (section 12). The builder (P2) was built 2026-12-04 (section 13).
- Tested against MinIO and local Chrome. Real R2, a real second domain with TLS, and real LiveKit egress have not been tried.

## 11. Phase 2b: Look tab, live switching, pack updates (built 2026-12-03)

### 11.1 Decisions

Owner (2026-12-03):
- Live switching is allowed on air with one confirm; the pack's stinger covers the switch. Palette changes apply at once.
- Packs are free on every plan.

Defaults set for this phase (the owner can change them):
- Customising covers colours, logo, words and fonts.
- Moving (or resizing or turning) a pack layer, or deleting it, detaches that one layer from pack updates (a newer version of the same pack). Changing to another pack still replaces it, since the old pack's art has no place in the new look. The scene editor shows a small "edited" mark on it and a "Reset to pack" action; the Look tab lists them under "Changed by you". Other edits to a pack layer (its words, its colour props) do not detach it, and a restyle replaces them, except the pack's own fields.
- **The Brand tab is linked, not merged.** Look saves each choice at once; Brand is a draft with a Save button and a brand picker shared by several setups. Two save models in one tab would confuse, so Look has a "Name tags, frames and handles in Brand" link and Brand says "Made from a show pack. Change ... in Look" for a pack kit.
- **A live switch changes the saved setup** (unlike section 4.2 step 3, which proposed a session-only look). A Brand save already changes live shows and persists; a session-only look would need its own copy of the scenes threaded through scene switching, Studio Mode, the overlay link and the next-scene store. The card says so: "Changes the setup's look for this show and the next." If the owner wants a session-only switch, it is a follow-up.
- **No separate `pack-switch` data message.** The switch rides the existing stage state: the server saves the restyled scenes, drops the on-air pin and broadcasts. Every renderer (`SceneTransition`) treats "same scene, other pack" like a scene switch and plays the incoming scene's transition, which is the new pack's stinger. The outgoing scene keeps its old brand until the cut. A late joiner simply sees the new look.

### 11.2 How it works

- **Tags.** `packScenes` tags each scene `pack: {id, slot, version}` and each layer `pack: {key}` (`lib/packs/tags.ts`; backend `utils/packTags.ts` keeps them on save). A detached layer carries `pack.edited`; a deleted one is listed in the scene's `pack.removed`. The scene editor marks these on every committed edit (`markDetached` in `useSceneDoc`). A copied layer is never pack-owned.
- **Restyle** (`lib/packs/look.ts`, Google Slides "change theme"): per slot, the old pack-owned layers are replaced by the new pack's at the depth of the first one; the creator's own layers keep their order; a layer of the old pack the creator moved is replaced too on a change of pack (keeping it drew two signs in testing), and kept on an update; scenes not made from a pack are never touched; slots the setup lacks are added on a change, never on an update. Layer ids are kept per key. The creator's logo and handles carry over, and so do the words they typed in a field both packs have; untouched defaults never do (the new pack's own words show).
- **Update:** the same pack at a newer version (`readLook().update`). Detached layers stay exactly as they are, deleted ones stay deleted, and the creator's colours and fonts stay.
- **Server** (`services/packLook.ts`, `utils/packRestyle.ts`, `utils/packLookRules.ts`): `PUT /api/setups/:id/look` (Setups tab, editors, with the scenes revision) and `POST /api/sessions/:id/look` (Show panel, host or producer, the session's setup).
  - **The request is the creator's choice only** (security review 2026-12-03): `{mode: change | update | tune, packId, version?, palette?, colors?, fonts?, fields?, logo?, confirm?}`. The server builds the scenes and the brand kit itself from Cue's own pack manifests, so no request can add a layer by calling it pack-owned. Scenes in the body are ignored. The browser's restyle (`lib/packs/look.ts`) is only the preview in the review dialog; `look.check.mjs` checks that both build the same result.
  - The manifests live in `backend/src/utils/showPacks.generated.json`, written from `frontend/lib/packs` by `node scripts/packs/export-packs.mjs --write`. **Run it after adding or changing a pack**: `scripts/packs/__checks__/packs-export.check.mjs` fails while the file is out of date.
  - Every result then passes a guard before it is saved. Scenes not made from a pack must stay byte for byte the same, including transition, 9:16 and 1:1 placement, nested scenes and tags. In a pack scene, every pack-owned layer must equal the manifest's layer for that pack, slot and key (only its id and the pack's field words may differ). The transition must be the pack's own stinger. The creator's layers must be unchanged, and their 9:16 and 1:1 placement may not move. Added scenes must be manifest scenes. When a scene changes pack, the old pack's layers, moved ones too, may go.
  - A pack kit is changed in place when only this setup uses it or the pack stays the same; otherwise a new kit is made so sister setups keep their look. From the Show panel the creator's name, logo and handles always stay. A pack switch while a stream or the finished-show recording is on air answers 409 `needsConfirm` and writes nothing until `confirm: true`.
  - "Reset to pack" and "Bring back" for one layer are ordinary scene edits by the setup's editor (the scene editor's own save), not look changes.

### 11.3 Screens

- **Setups > Look tab** (`components/tape/setups/LookPanel.tsx`): the pack (name, version, mood) and "Change pack"; an "Update available" row with "Review update"; palettes plus "Your own" colours; the pack's words (saved on leaving the field); fonts; logo; "Changed by you" (each moved layer with "Reset to pack", deleted layers with "Bring back"); "Reset look to [pack]" with an inline confirm. A setup without a pack gets an empty state with "Use a show pack".
- **Change pack / Pack update** (`packs/ChangePackDialog.tsx`): the gallery, then a review with the restyled scenes and a "What changes" list (restyles, adds, keeps your layers, not touched, colours and fonts), then Apply. Nothing is written before Apply.
- **Show panel > Look card** (`components/studio/show/LookCard.tsx`, host and producers): palette chips apply at once; "Switch every scene to" pack chips. On air the server asks, and the card shows one inline confirm ("Switch every scene to [pack] now? Viewers see the change, covered by its stinger.") with Keep and Switch now.

### 11.4 Verified

- `lib/packs/__checks__/look.check.mjs` (68 checks: apply, switch, palette, words, detach, update, reset, bring back; the server building the same restyle from its manifest; the guard refusing a forged pack-tagged browser layer, a changed manifest layer, an unknown key, a video stinger on a pack scene, a changed transition, nested scene, pack tag or 9:16 placement on a non-pack scene, the creator's 1:1 placement in a pack scene, and forged added scenes; the request read as a choice only) and `backend/src/services/__checks__/pack-look-db.check.ts` ('db', 17: scenes in the body never used, unknown pack refused, palette reuse, stale revision 409, switch off air, palette on air without confirm and without a logo change, confirm on air, shared kit split, update to the manifest version). `scripts/packs/__checks__/packs-export.check.mjs`: the server's manifests match `frontend/lib/packs`.
- `e2e/show-pack-look.spec.ts` on an isolated stack: a Neon Vice setup made through the gallery, the Look tab, an update offered and applied with a moved layer kept; then host, producer and the stream page in three contexts: the producer's palette recolours the stream with no stinger, and the host's pack switch on air asks once, plays the stinger on the stream page and swaps under it. Screenshots `docs/theme-packs/2b-*.jpg`. It passed on the production build, then again on the dev server after the last fixes (one Sign after a switch, the colour editor closed for a named palette); the shots are from that last run, hence the Next.js dev badge in the corner of `2b-01`.
- Regression: `studio-scene-sync.spec.ts` and `studio-show-panel.spec.ts` pass with the `SceneTransition` change.

### 11.5 Gaps

- The e2e switches on air between two shipped packs, Neon Vice to Signal (staging branch `theme-stack`, 2026-12-04). Fixed 2026-12-04: on a change of pack the old pack's untouched default words carried into the new pack (Signal showed "The city wakes up"). Now only words the creator typed travel: a field both packs have whose words differ from the old pack's default (`carriedWords`, server `utils/packRestyle.ts` and browser `lib/packs/look.ts`); everything else takes the new pack's own words; a retired old pack carries nothing. `look.check.mjs` covers both sides (defaults not carried, typed words and the handle carried) and the e2e asserts Signal's own words on the stream.
- A scene that was not made from a pack does not play a stinger on a switch (nothing on it changes but the brand colours).
- The overlay link (OBS): fixed 2026-12-04, it now plays the pack's stinger on a switch (section 12).
- Pack presets (Show panel lower thirds, moments, ticker): follow the pack since 2026-12-04 (section 12).

## 12. Follow-ups (built 2026-12-04)

Design-inspiration, per surface:
- Show panel presets: StreamYard's banner list and vMix title presets (the ready-made items are the show's own, one press puts one on air). Adopted: the chips are the on-air pack's words, with a "From [pack]" line; rejected: a separate "pack presets" card.
- Pack management on the "Yours" cards: Chrome's extensions page (each card ends in Export, Remove and an on/off switch) and GitHub's in-place destructive confirm. Takedowns that outlive a removed pack: GitHub's blocked users list (a row with Clear). Rejected: a separate admin screen and a blocking modal.
- "Update to x.y.z" on the Look tab: VS Code's extension row (the update button sits on the item that is out of date). Export: Figma's and Canva's Export (a secondary button; the resolved state names the saved file).

### 12.1 Show panel presets follow the pack

- `lib/packs/presets.ts showPresets(scenes, brand)`: the on-air setup's pack (`readLook`) gives the Moment chips, Lower third chips (one press fills the fields and puts it on air) and Ticker chips (one press puts the line on air); a setup with no pack keeps Cue's generic moments. `ShowPanel` reads them from the stage state, so a pack switch changes them for the host and every producer at once.
- Style: the fired lower third and moment already used the brand's `graphics` (`PackArt.styledGraphic`). The ticker now does too: `components/stage/packArt/PackTicker.tsx` draws the band, type, edge and tag of each of the six packs from the brand's colours, so the Show panel's ticker and a pack scene's own ticker follow a pack switch or a palette. A brand with no pack style keeps Cue's plain ticker. The same `WidgetView` runs on the studio program, `/egress` and the overlay link.
- Imported packs: their own scenes get the presets over the bridge (unchanged). Since 2026-12-05 the Show panel chips also offer an imported pack's manifest presets (section 14).

### 12.2 Imported pack management

- REST: `GET /api/packs` now also answers `can: {manage, edit}` and each pack's `removable` (server-side `mayRemovePack`). New `GET /api/packs/:packId/export[?version=]` (editors, `fullAccountOnly`, `packExportLimiter` 30 an hour, activity `pack.exported`).
- "Yours" cards (`components/tape/setups/packs/PackManage.tsx`): Export, Remove (in-place confirm) and, for owners and admins, the on/off switch (a takedown). Under the row, owners and admins see "Turned off in this workspace": takedowns whose pack was removed, each with Clear.
- Look tab of a setup made from an imported pack (`packs/LookExport.tsx ImportedLook`): the pack, the version the setup uses, "Update to x.y.z" when a newer version was added (then `POST /api/packs/:id/update-setup`; since section 15 the panel's "Review update" through the look rules, and the endpoint was removed in section 17), and "Export x.y.z as .cuepack".

### 12.3 `.cuepack` export

- Imported pack (`utils/packExport.ts`, `services/packs/exportPack.ts`): a `pack.json` written from the stored manifest plus the version's own files. Security: the pack is found in the caller's workspace first; files are read only from `packs/<that workspace>/<sha256>` by the hashes the version lists, and each is checked against its hash (a mismatch is refused, never substituted); a turned-off, blocked or pending version is not exported; no version key, pack-origin address, workspace or user id is written; the download name is the id and version only. A theme folder converted on import exports in Cue's own format; it imports again as the same pack.
- Built-in pack with your choices (`lib/packs/lookFile.ts`, made in the browser): a code-free look pack, `pack.json` with `"kind": "look"`, the base pack id, palette, the creator's own colours (token by token), fonts and the pack's words. Never the logo, handles or brand name. Import (`utils/packLookFile.ts`, `packManifest.ts fromLook`): only `pack.json` is allowed (any other file is refused, so it cannot carry code), the base must be one of Cue's packs, palette, colours, fonts and words are kept only where they fit the base, and a code pack cannot claim the look contract (`cue-look-1`). In the gallery a look pack shows its base pack's Starting soon in its colours and opens the base pack's preview with the look's choices; "Use" makes the setup from Cue's own manifest, then applies the look's own colours and fonts through the Look tab's server-built tune.

### 12.4 Expired imports

- `queues/packSweepQueue.ts` (Bull repeatable, hourly, only with `PACK_CONTENT_ORIGIN`) runs `services/packs/sweep.ts`: removes pending versions past their hour (and their pack when it has no other), pack rows with no version older than 2 h, and stored files under `packs/<ws>/` that no version of that workspace lists and that are older than 2 h (`utils/packSweepRules.ts`). Takedown rows are never swept.

### 12.5 Overlay link stinger

- Checked: it did not play. `utils/overlayLayers.ts graphicsOnly` turned every stinger into a fade and dropped the scene's pack tag, so `SceneTransition` saw no change of look. Now a pack stinger (`art`, drawn by Cue, no sound) stays a stinger with no video, and the pack tag is kept; a video stinger still becomes a fade (sound). The overlay link plays the new pack's stinger and swaps under it, like `/egress`.

### 12.6 Checks and e2e

- `backend/src/utils/__checks__/pack-export.check.ts` (round trip through the import's own readers, both formats, no key or ids, look packs, the sweep's file choice), `backend/src/services/packs/__checks__/pack-export-db.check.ts` ('db': own-workspace reads only, hash check, off/blocked/pending refused, the sweep), `frontend/lib/packs/__checks__/presets.check.mjs` (presets per pack and after a switch, the ticker in all six styles and recoloured by a palette, plain stays plain, the look export read by the server), `overlay-link.check.ts` (pack stinger and tag kept).
- `e2e/show-pack-followups.spec.ts`: Show panel presets, fired graphics in the pack style on `/egress` and the overlay link, a pack switch with the stinger on the overlay link; Export, update, turn off, remove and clear on imported packs; a look exported, imported and used. Screenshots `docs/theme-packs/fu-*.jpg`.

### 12.7 Gaps

- Imported (sandboxed) packs: their stinger is a video, so the overlay link still fades between their scenes (sound policy). Their manifest presets are Show panel chips since 2026-12-05 (section 14).
- Export of an imported pack carries what the import stored (SVGs already cleaned, theme imports already rewritten), not the original upload.
- A look pack's colours apply after the setup is made (a second server call); if that call fails the setup keeps the palette's colours.

## 13. Theme builder (built 2026-12-04)

Tracker `theme-builder` (P2): "Create a full theme inside Cue starting from a template or blank: design each scene (starting soon, live, BRB, ending, offline), upload art/video loops, pick widget styles and a stinger, then save it as your own private pack and export it."

### 13.1 Design

Design-inspiration:
- Keynote's "Save Theme" and Canva's "Publish as brand template": the theme is designed in the normal editor and saved from it; only the theme-level choices are asked for at save time. Adopted: the existing scene editor is the builder, with a "Save as pack" sheet. Rejected: a separate multi-step builder that duplicates the scene editor.
- OWN3D's Scene Builder and Streamlabs' theme editors: style, colours and transition chips beside a live preview. Adopted in the sheet (preview of the picked screen in the chosen colours and style).
- Canva's "Create a design" from a template and Figma's end-of-row "+" tile: "Make your own" sits in the gallery's "Yours" row, beside Import, with the starting points as chips on the card.

Flow (flow-simplicity), intent "my own show look" to outcome "a private pack in Yours":
1. New setup, "Make your own", one chip (Blank or one of the six packs): a setup is made from it and the scene editor opens with "Save as pack" as its main (lime) action.
2. Design the scenes with the editor's own tools (uploads, text, widgets, art).
3. "Save as pack": everything is pre-filled from the setup and the pack it came from (name, screens by tag or name, stinger, style, colours, fonts, palettes, words, presets).
4. "Save pack".
That is 4 presses besides the design work. A new version is 2 presses from the same setup ("Save as pack" defaults to "Next version of X", then "Save new version"); setups move with the Look tab's existing "Review update" and "Update to x.y.z" (2 presses).

### 13.2 How it works

- **Format.** A builder pack is a `ShowPack` row (`kind: 'built'`, `sourceSetupId`) with `ShowPackVersion`s whose manifest has contract `cue-build-1` and a `build` section (`utils/packBuild.ts`): base pack, category, mood, brand kit (no logo or handles), palettes ("Main" plus the kept ones), fields, the five slot scenes, the stinger (a drawn art id, or a video file of the pack) and the Show panel presets. It carries no code: no slots, no theme layers.
- **Save** (`POST /api/packs/build`, editors, `fullAccountOnly`, `packBuildLimiter` 30 an hour, appended after the existing limiters; `services/packs/buildPack.ts`). The request is the creator's choices only (`utils/packBuildRequest.ts`). The scenes are read from the saved setup, which must be one the person may edit and must live in the current workspace (else 404). Each slot scene is cleaned with the scene rules and refused when it holds a web page layer, an imported theme screen, a scene source or a custom HTML widget. The server tags every scene and layer itself (pack id, slot, version; layer keys from names), drops device names and ids, account binds and widget HTML. Field targets must name a real layer and a prop it has.
- **Files** (`services/packs/buildMedia.ts`). Every picture, video and sound the scenes or the stinger use becomes the pack's own file at `@pack/<new key>/assets/<sha>.<ext>`, typed by content with the import's rules (`utils/packFiles.ts`: extension must agree, SVG re-serialised), videos and sounds probed, the import's limits (15 MB a file, 50 MB and 400 files a pack), stored at `packs/<workspaceId>/<sha256>`. The limits come first (security review 2026-12-04): more distinct files than a pack may hold is refused before any file is read, and a running byte total caps each read at what is left of the 50 MB, so no upload is buffered, typed or probed past the budget. Sources: a scene upload (`/api/setups/assets/<uuid>.<ext>`) or a file of an active version of a pack that is on in the same workspace (reused by hash). A web link or another workspace's key is refused. Blocked hashes are refused; a takedown is honoured by slug and by content (the scenes and stinger hashed without the version key, pack id and version, so the same scenes saved again under another name are refused; security review 2026-12-04), and a new pack never takes a taken-down slug.
- **Versions.** A new pack is 1.0.0; each save to it is the next minor version beside the old ones (10 at most). Setups keep their version until "Update to x.y.z".
- **Look changes** (`services/packs/packFinder.ts`). The server's restyle (`services/packLook.ts`) finds Cue's packs and the builder packs of the setup's own workspace, at the version each scene names, so the guard (`utils/packLookRules.ts`) checks pack-owned layers against that version's stored manifest. Palettes, words, fonts, logo and "Update to x.y.z" work as for Cue's packs. An update keeps only words the creator typed; words left at the old version's default take the new version's (`updatedWords`, server and browser).
- **Workspace privacy.** On setup save, `@pack/<key>/` media in any layer prop (not only theme layers and stingers) of a version outside the setup's workspace is dropped (`services/packs/setupLayers.ts`).
- **Browser** (`lib/packs/built.ts`): each built pack's latest version becomes an ordinary `ShowPack` registered by id (`useWorkspacePacks`), so `packById`, the gallery preview and "Use", the Look tab and the Show panel presets treat it like Cue's own. The server never trusts these: it rebuilds from its stored manifests.
- **Export and import.** Export (the Look tab's "Export x.y.z as .cuepack", or the card's Export) writes `pack.json` with `"kind": "build"` and the pack's files; the version key is written as `@self/`. Import of such a file (`utils/packManifest.ts fromBuild`, `utils/packBuildImport.ts`) allows only `pack.json` and media under `assets/`, reads the build with the builder's own rules (any scene, file reference or layer that would be refused on save refuses the import), retags it, and refuses a built-in pack id. A code pack cannot claim `cue-build-1`, and an imported pack and a builder pack never share an id in a workspace.
- Activity: `pack.built` (new pack), `pack.version_added` (new version).

Files: backend `utils/packBuild.ts`, `utils/packBuildRequest.ts`, `utils/packBuildImport.ts`, `services/packs/buildPack.ts`, `services/packs/buildMedia.ts`, `services/packs/packFinder.ts`; frontend `lib/packs/builder.ts`, `lib/packs/built.ts`, `lib/packs/useWorkspacePacks.ts`, `components/tape/setups/packs/SavePackSheet.tsx`, `SavePackParts.tsx`, the "Make your own" card in `YourPacks.tsx`, "Save as pack" in `scenes/SceneEditor.tsx`.

### 13.3 Verified

- `backend/src/utils/__checks__/pack-build.check.ts` (refused layers, the request read as choices, tags and private parts, fields, media, the look rules with a builder pack incl. a forged pack-claimed layer, export without the key and import round trip, hostile imports).
- `backend/src/services/packs/__checks__/pack-build-db.check.ts` ('db': scenes from the setup not the request, uploads copied and SVG cleaned under the workspace, next version reusing files, another workspace's file, links, web layers, mistyped and oversized files, a picture as stinger, one scene on two screens, imported or foreign or turned-off packs, the finder per workspace, setup save dropping foreign pack files).
- `frontend/lib/packs/__checks__/builder.check.mjs` (browser and server agree: slots, layer keys, a browser-made setup is pack-owned to the server, "Update to 1.1.0" offered, the server update and the browser preview match, typed words kept, a video stinger).
- `e2e/show-pack-builder.spec.ts` on an isolated stack (own Mongo database, redis-server, MinIO container, LiveKit, API with the pack origin on its own port, `next dev`): Make your own from Neon Vice; a picture and new words on Be right back and a text added in the editor; "Save as pack" with an uploaded WebM stinger; a setup made from the pack in "Yours"; on air, the stream page shows the pack, a scene switch plays the pack's video stinger from the pack origin and the picture loads; the pack saved again (1.1.0) with new words; the second setup's Look tab offers the update and, after it, the stream shows the new words. Screenshots `docs/theme-packs/tb-*.jpg` (the Next.js dev badge shows in the dashboard shots).

### 13.4 Gaps

- Words, presets and palettes: closed 2026-12-05 (section 14): the sheet edits the field list, the preset lines and the palettes.
- "Change pack" lists only Cue's packs: closed 2026-12-05 (section 14).
- A producer from another account did not see the host's builder-pack presets: closed 2026-12-05 (section 14).
- The image pipeline: scene uploads are read by their Cue upload name; those names are not secret, but they are 128-bit random and already served without an account.
- Not tried against real R2 or a real second domain; the e2e ran on `next dev`.

## 14. Closing the gaps of 11 to 13 (built 2026-12-05)

### 14.1 Design

Design-inspiration, per surface:
- Save sheet lists: Figma's variable modes for palettes (a palette is a named set of colours; add one, rename it in place, remove it), Canva's brand-template "editable text" for words (pick a text on a screen and name it), StreamYard's banner list for presets (one line each with an x, Add at the end). All inline in the sheet, no second dialog.
- "Change pack" and the Look card: Google Slides' theme panel (the deck's own and imported themes listed under Cue's). The dialog has a "Yours, private to this workspace" row; the card has a "Yours" line of chips. Confirm-on-air and the stinger are unchanged (section 11).
- Producer's Record under a host-only webinar: Zoom and Meet grey out Record for people without the host's permission and say why on hover. Adopted: Record is shown greyed with a lock, `aria-disabled` so it stays focusable, and a tooltip on hover and focus ("Only the host can record this show."). Rejected: the refusal line after the press, which was the only signal before.

### 14.2 How it works

- **Save sheet** (`components/tape/setups/packs/SavePackLists.tsx`, pure parts in `lib/packs/builder.ts`: `wordLayers`, `fieldKey`, `liveFields`, `cleanPresets`, `BUILD_LIMITS`): palettes (up to 5 besides Main, each a name and five colours), the words setups can change (screen, then a text on it; the label is editable; a word whose layer left its screen is dropped before sending), and the Show panel presets (lower thirds, moments, ticker lines; 20 each). The server reads them with the same request reader as before (`utils/packBuildRequest.ts`), so nothing new is trusted. Saving the next version of a builder pack now starts from that pack's own palettes, words, presets and stinger, not from the base pack's.
- **Change pack to the workspace's own packs.** The server's finder (`services/packs/packFinder.ts`) also finds the imported packs of the setup's workspace that are on: each active version becomes a look manifest built from its stored manifest and key (`utils/packImported.ts`): one scene per slot the pack has among Cue's five (Starting soon, Live, Be right back, Ending, Offline), each its `theme` layer (Live with the game and the host camera under it, as "Use" makes them), the pack's stinger video (or a fade), every layer pack-owned. Look and builder-format imports are not found this way. The look rules (`utils/packLookRules.ts`) check the result against that manifest, so a theme layer or stinger with another key is refused. The request is still a choice only. The browser preview builds the same scenes (`lib/packs/importedScenes.ts importedPack`); `switch.check.mjs` compares them.
- **Browser registry** (`lib/packs/built.ts`): the workspace's built and imported packs are registered by id. A second registry holds the session's packs and is looked up first, so on the studio page `packById` and the presets follow the host's workspace.
- **Show panel packs for producers.** `GET /api/sessions/:id/packs` (host or producer; `controllers/packLookController.ts`, `services/packs/sessionPacks.ts`) answers the packs of the workspace the session's setup lives in, never the viewer's: packs that are on (builder packs, and imported packs with screens), with their latest version and the versions the setup uses, without scan or file list. `ShowPanel` loads it with `useSessionPacks`, again whenever the on-air look names another pack or key. The Look card lists them under "Yours"; a switch goes through `POST /api/sessions/:id/look` as before (built by the server from the stored version, confirm on air).
- **Imported presets.** `showPresets` (`lib/packs/presets.ts`) gives an imported pack's manifest moments, lower thirds and ticker lines: by the pack tag after a change, or by the theme layers' version key for a setup made with "Use".
- **Record lock** (`hooks/useRecordLock.ts`, `StudioControlBar` `LockedRecord`): `GET /api/sessions/:id/recording-mode` now also answers `hostOnly` and `mayRecord`. A webinar save that changes the policy pushes `recording-policy` to the studio room, and a `recording-blocked` refusal turns the lock on too. Pause and resume are hidden while locked. The server still refuses the take.
- The Look tab of a setup switched to an imported pack shows the pack and "Change pack"; colours, words, fonts, logo and export are hidden there (the pack's own screens draw themselves).

### 14.3 Verified

- `frontend/lib/packs/__checks__/switch.check.mjs` (19): the sheet's lists as the server keeps them, field keys, a stale word dropped; the browser preview of a change to an imported pack equals the server's scenes and passes the rules, a forged key fails; look, builder and slot-less packs are not offered; imported presets by tag and by theme key; the session registry wins over the viewer's own.
- `backend/src/services/packs/__checks__/pack-switch-db.check.ts` ('db', 27): the finder per workspace and version; a change to an imported pack built from the stored version (theme layers with the latest key, Live layers, stinger video), body scenes ignored, slots the pack lacks kept; a foreign key on a theme layer or stinger refused; another workspace's pack refused; on air, switches to a builder and an imported pack ask once, write nothing, then apply; `GET /api/sessions/:id/packs` gives a producer from another account the host's packs (not turned-off or look packs, not the producer's own, no scan, the latest and in-use versions only), 403 for a guest, 404 for a stranger; `recording-mode` says host-only to a producer and not to the host.
- e2e on an isolated stack (own Mongo database, redis-server on a high port, LiveKit, MinIO container, API with the pack origin on its own port, the production build): `show-pack-look.spec.ts` (Record locked for a producer of a host-only webinar; that producer, from a second account, lists the host's builder pack under Yours, switches to it on air with one confirm, the stinger plays on the stream page and the swap happens under it, and the builder pack's presets appear in the producer's Show panel) and `show-pack-builder.spec.ts` (a new palette, a named word and preset lines saved and kept by the server; Change pack lists Yours and moves a setup to the builder pack). Both passed. Screenshots `2b-11`..`2b-14`, `tb-02`, `tb-11`.

### 14.4 Gaps

- Closed 2026-12-05 (section 15): untagged scenes from "Use", "Live, no camera" on a look change, imported palettes, same-version re-import.
- Producers from another account see the host workspace's packs that are on (names, latest manifests and keys). They can already switch to any of them through the look endpoint, which puts that key on air.


## 15. The last imported-pack gaps (built 2026-12-05)

### 15.1 Decisions

- **"Use" is built by the server.** `POST /api/packs/versions/:versionId/use {palette?, name?}` (editors of the current workspace; `controllers/packController.ts useImported`, `services/packs/usePack.ts`) makes the setup and its kit from the stored version: the same scenes "Change pack" builds (`utils/packImported.ts importedRestyleManifest`), every scene tagged `{id, slot, version}` and every layer pack-owned, the theme layers with the chosen palette, the kit named after the pack. Only the version id, a palette of the pack's own and a name are read; the version must be on, of an imported (not builder) pack that is on, in the caller's workspace. The browser no longer sends scenes for "Use" (`SetupsPage createFromImported` -> `lib/packs/imported.ts setupFromImported`).
- **Setups made the old way are repaired lazily** (`services/packs/useRepair.ts`, pure part `utils/packUseRepair.ts`): when the setups are listed, before every look change (`applyLook`) and before "Update to x.y.z". A scene is tagged only if it is exactly what the old "Use" made: id `pack-<slot>`, one theme layer `pack-<slot>` whose key is an active version of an imported pack that is on in the setup's own workspace, and that version's transition. Layers equal to the server's layer of the same name become pack-owned; a moved one is tagged `edited`; other layers stay the creator's. Only tags change (nothing visible), the scenes revision is not raised, and the kit gets the pack id when only this setup uses it (so a palette change is not read as a switch). A one-time migration was not chosen: the repair needs each setup's workspace and that pack's stored version, which the request paths already load, and it keeps working for setups restored from a backup.
- **"Update to x.y.z"** on a pack-tagged setup goes through the look rules (`applyLook` mode `update`); only an untagged setup still has its keys swapped.
- **Look tab of an imported pack (integration, 2026-12-05):** the general pack panel (name, version, "Change pack", palettes) shows "Export x.y.z as .cuepack" for the version the setup uses (`packs/LookExport.tsx ExportImported`, same endpoint and rights as before), and a newer version is offered by the panel's "Review update" (server-built through the look rules). The old imported view with its own "Update to x.y.z" is gone, so there is one update path; a setup still untagged (its pack turned off, so the repair skips it) shows only the pack, version, the turned-off line and Export (`UntaggedImport`). `e2e/show-pack-followups.spec.ts` updates through "Review update" and still downloads the export.
- **Palettes of an imported pack** are names its own code draws: the `palette` prop of its theme layers, never kit colours. The server's manifest lists them (`palettes`, `themePalettes: true`); a tune or a change writes the chosen one into the pack-owned theme layers only (`utils/packRestyle.ts withThemePalette`), a change or update keeps the one in use, and the look rules (`packLookRules.ts manifestShape`) accept a theme layer's palette only when it is one of that version's palettes, every other prop still equal to the manifest. Shown in the Look tab ("Palette", names only), the Show panel's Look card and Change pack's review.
- **Same-version re-import: refused** ("Palette test 1.0.0 is already in this workspace. Raise the version in pack.json and import it again.", 409, before any file is stored; `importPack.ts versionTaken`). "Add to my themes" checks again, so a second scan of the same number cannot be added once the first is (`confirmVersion` -> 409). Why refuse rather than make a distinct version: scene tags, the look rules and the finder name a version by its number; two versions of one number make every setup on it ambiguous (the finder takes the newest, so a setup made from the older one would be checked against the newer's key and refused, or silently moved). A distinct number made by Cue (a suffix) would no longer match the creator's own `pack.json` or the version they export, and the tag format is `x.y.z`. Refusing keeps one number, one version. The builder's next version now follows the highest number the pack holds, so an imported copy of a builder pack cannot collide with the next save.
- **"Live, no camera": kept.** It is one of the pack's own screens, so it is in the server's manifest: "Use" and "Change pack" to the pack make the same six scenes at most (Cue's five plus it, in run order). A change to a pack without that screen leaves the scene as it is (listed as "not touched" in the review: a look change never removes or renames a creator's scene, and the server never invents a layer the new pack's manifest lacks), and a change back restyles it with the rest. Server-built only, checked by the look rules like any pack scene.

### 15.2 Verified

- `frontend/lib/packs/__checks__/switch.check.mjs` (36): "Live, no camera" in both browser and server scenes and added by a change; palettes by id on both sides, an unknown palette refused by `readIntent` and by the rules, browser and server put the same palette on every theme layer, an update keeps it, `readLook` reads it off the theme layers; the repair tags an old "Use" setup exactly as the server's "Use" builds it, changes nothing visible, finds nothing a second time, tags a moved layer `edited`, leaves another id or key alone; after it a change to Neon Vice replaces (6 scenes, "Live, no camera" untouched) and back (4 pack scenes, nothing added), each passing the rules.
- `backend/src/services/packs/__checks__/pack-use-db.check.ts` ('db', 32): "Use" from the stored version (tags, six-slot order, key, palette, stinger, kit, workspace), body scenes ignored, refusals (another workspace's version, pending, pack off, builder pack, bad id); Neon Vice and back; palette tune not a switch, unknown palette 400, update keeps the palette; repair when listed (tags, nothing visible, revision kept, kit pack id), not for another workspace's key or a pack that is off, a look change repairs first; same-version import refused with nothing stored, a second scan refused at confirm, a new version accepted. `pack-switch-db.check.ts` (27) updated for "Live, no camera".
- `e2e/show-pack-import.spec.ts` on an isolated stack (own Mongo database, redis-server on a high port, own LiveKit, MinIO container, API with the pack origin on its own port, the production build): a small benign pack imported, "Use" with the `noon` palette (server-tagged, four screens incl. "Live, no camera"); the Look tab shows "Change pack" and the palettes, `dusk` applied; Change pack to Neon Vice (5 Neon Vice scenes, "Live, no camera" kept, 6 in all) and back (4 pack scenes, palette kept); the same version imported again is refused with "Raise the version". The hostile-pack test passes with it.
- Security review of the diff (2026-12-05): no findings.

### 15.3 Gaps

- Closed 2026-12-05 (section 17): a "not touched" scene of a removed or turned-off pack; a lower version import; two simultaneous "Add to my themes"; the review's colours-and-fonts line for an imported pack.
- The Look card's palette chips show names only.

## 16. Live with nothing shared, and in-studio scene editing (built 2026-12-04)

From the studio roles audit (`docs/audits/STUDIO_ROLES_AUDIT_2026-12-04.md` #5, #7, #12, #16, #18). Screenshots: `docs/audits/studio-roles/fixes/`.

- **No-share layout (#5).** A Screen capture layer can carry `empty: 'people'` (kept by the server's `sceneSchema.ts` only when set). Live, while that screen has no picture, `lib/stage/noShare.ts withoutShare` turns it into a people grid in its own frame (a full-canvas screen gets a framed box, x 4, y 11, 92 x 78, clear of the top bar and the ticker) and hides the scene's person boxes, grids and the art frames drawn exactly around them, so nobody shows twice. Applied in `LayerStage` for the studio preview, the guest's view and `/egress`; never in the editor (it shows the design), the overlay link or the pack preview's sample game (`SceneRenderer transparent`). Neon Vice, Samurai Dawn, Ink and Steel and Signal mark their Live screen; `packs.check` fails if a Live built around a screen loses the mark. Go live warns (never blocks) "Live expects a screen share" while nothing is shared (`GoLiveChecks.tsx ScreenExpected`). Reference: StreamYard grows the people when no screen is shared; Streamlabs themes ship a separate "Just chatting" scene.
- **Ticker (#16).** The host camera box in Neon Vice, Samurai Dawn and Ink and Steel moved up to y 62 (ends at 91), so the Show panel ticker (y 93) no longer covers it.
- **One share path (#12).** With a setup that has a Screen layer, the host's dock Share fills that layer (`components/studio/views/dockShare.ts`, the same capture as the Scenes tab's "Share your screen into the scene"); the Scenes tab names the scenes viewers see it in. Otherwise Share is the plain tile, now always labelled "<name>'s screen".
- **Edit in the studio (#7).** Scenes tab > Edit opens the scene editor over the studio (`components/stage/StudioSceneEditor.tsx`), for the host and producers. It saves through `GET|PUT /api/sessions/:id/scenes` (`controllers/sessionScenesController.ts`: host or producer, the Look card's `canRunShow` rule; scenes only, never destinations) with the same cleaning and `scenesRev` conflict rule as the Setups editor (`services/setupScenes.ts`). Writes only while the session is waiting or running. People who may edit the setup itself (`canOnDoc` edit) write in full and every session showing it follows; anyone else (a producer from another account) may only move, resize, show or hide, reorder and reword or recolour what already exists, judged on the server against the saved scenes (`utils/producerSceneRules.ts`, check `producer-scenes.check.ts`), and only that session is refreshed. The editor says so up front and shows the server's refusal line. A save shows on stage at once, on air too (`stageState.ts onAirVersion`; no Send to air since 2026-12-18), and drops the Show panel switch of any layer it shows or hides (`utils/showState.ts afterSceneEdit`); one line under the bar says where edits show (`lib/stage/whereEditsGo.ts`). The editor's keys stay in the editor while it is open (`StudioEditBar.tsx useKeysStayHere`).
- **Setup name (#18).** A pack switch renames a setup that is still named after the old pack (`services/packLook.ts`).

## 17. Imported-pack edge cases (built 2026-12-05)

Closes the gaps listed in 15.3.

### 17.1 Decisions

- **A scene of a removed or turned-off pack is left alone, as the creator's own.** A scene a change left "not touched" (for example "Live, no camera" under Neon Vice) keeps its old pack tag. When that pack is later removed or turned off, the look rules (`utils/packLookRules.ts existingSceneProblem`) now treat that scene like a scene not made from a pack: it passes only while it is byte for byte unchanged. A change that restyles it with a pack Cue has (one with that screen) is checked like any pack scene, so nothing new is let through. The server picks the setup's current pack from the first scene whose pack it still finds (`services/packLook.ts`), and so does the Look tab (`lib/packs/look.ts readLook`). Why not untag it on the server: untagging writes to the creator's scenes without being asked, and it cannot be undone. Left tagged, the scene follows the pack again when an owner or admin turns the pack back on (a change to it restyles it with the rest).
- **A lower version is refused.** Import (`services/packs/importPack.ts newerHeld`) and "Add to my themes" (`managePacks.ts confirmVersion`, for a scan made before a higher version was added) answer 409 "[pack] x.y.z is older than the latest x.y.z. Raise the version in pack.json and import it again." Why refuse rather than keep latest = highest: a lower number added as a version is never reachable. "Update to x.y.z" would never offer it, and the gallery, the finder and the Show panel would all skip it, so the import would only look like it worked. Refusing also keeps import order and number order the same, so every "latest" in Cue (`listPacks`, `packFinder`, `sessionPacks`, the builder's next version) means the highest number. A creator who wants an older look back exports it and imports it under a new number.
- **"Add to my themes" is atomic.** A unique partial index `one_active_version` on `{packId, version}` where `status: 'active'` (`models/ShowPack.ts`; pending scans still share numbers). Two presses at the same instant both pass the service check; the index refuses the second write, which answers 409 with the "already in this workspace" line. A builder save that loses the same race answers 409 "Try again" (`buildPack.ts`).
- **Change pack's review of an imported pack** (`lib/packs/look.ts lookLine`): "[pack]'s own screens draw the look in its [palette] palette. Cue's name tags and graphics take its colours. Your logo and handles stay." An update says "The palette you use, your logo and handles stay." Cue's own packs keep "Colours and fonts become [pack] [palette]".
- **Removed:** `POST /api/packs/:packId/update-setup` (`packController.updateSetupToLatest`, `managePacks.moveSetupToLatest`) and the browser's `updateSetupPack` (`lib/packs/imported.ts`). Nothing called them since section 15: an update goes through the Look tab's "Review update" (`PUT /api/setups/:id/look`, mode `update`). The activity type `pack.setup_updated` stays for old activity lines.
- **Theme-folder e2e fixture:** `e2e/fixtures/theme-folder` is a small synthetic theme in the owner's format, made for the test with no owner art: `theme.json`, `scenes/journey|gameplay|gameplay-nocam|brb|stinger|audio.js` (each screen imports `/themes/e2e-night-run/js/shared.js`, which uses the runtime shim's `h` and `esc`), `css/theme.css`, a 1.5 KB VP8 `exports/stinger.webm` (the stinger.js comment gives a 560 ms cut), `plates/still.png`, and a `DESIGN.md` that is left out. `e2e/show-pack-import.spec.ts` uses it when `PACK_THEME_DIR` is not set, so the theme-folder test runs in CI and locally.

### 17.2 Verified

- `backend/src/services/packs/__checks__/pack-gaps-db.check.ts` ('db', 31): with the imported pack removed, and again turned off, a palette tune, new words, an update and a change to Signal all pass and leave the leftover "Live, no camera" byte for byte; turned back on, a change to the pack restyles it again; a lower version refused at import with nothing stored, and at "Add to my themes" for a scan made before a higher version was added; five rounds of two simultaneous presses on two scans of one version, each adding exactly one; the index refuses a second added row directly. Without the index the race rounds fail (2 added each), and without the rules change the leftover-scene checks fail.
- `frontend/lib/packs/__checks__/switch.check.mjs` (+6): the same leftover rules from the browser's side, `readLook` skipping a leftover listed first, and the review line for imported and built-in packs.
- The other pack checks pass unchanged: `pack-use-db` (32), `pack-switch-db` (27), `pack-look-db` (18), `pack-takedown-db`, `pack-export-db`, `pack-build-db`.
- `e2e/show-pack-import.spec.ts`: its theme-folder test used the old "Use" scene ids (`pack-startingSoon`, `pack-live`); since section 15 the server makes random ids, so it now finds the scenes by their pack slot. That test had never run since section 15 because it was always skipped. It also opened the first card in "Yours" and so could pick a leftover pack; it now opens the theme's own card (`[data-imported-pack="<id>"]`).
- e2e on an isolated stack (own Mongo database, redis-server on a high port, own LiveKit, a MinIO container, the API with the pack origin on its own port, the production build): `show-pack-import` 3/3 (the theme-folder test now runs on the fixture: scan, add, preview, "Use", and its Starting soon and Live screens drawn in the pack frame on `/egress`), `show-pack-followups` 3/3, `show-pack-look` 1/1, `show-pack-builder` 1/1. Locally the shared test session is left `ended` when the host leaves after a run ("the host did not come back"), and an ended session shows no setup; it was set back to `scheduled` between runs (CI seeds a fresh one).
- Security review of the diff (2026-12-05): no findings. The leftover-scene rule only lets a scene through that the look change leaves byte for byte as it was, so nothing new is written; a scene that is changed is still checked against a pack the finder resolves in the setup's own workspace. The version checks and the index only refuse more. Removing `update-setup` takes away an endpoint; updates go through the look rules.

## 18. Studio leftovers (built 2026-12-05)

Follow-ups to section 16 and the studio roles audit.

- **Guest title (#1).** "Your title on screen" (optional) under the name in the green room and in the guest's More menu (`components/studio/guest/OwnTitle.tsx`), through the Show panel's `title` action (a guest sets only their own). `GET|POST /api/sessions/:id/show` return the caller's own title as `yourTitle`, never anyone else's.
- **Limited producer tools (#2).** `lib/stage/producerLimits.ts` mirrors `backend/src/utils/producerSceneRules.ts`; with `StudioEditing.limited` the editor drops Add source, quick adds, crop (also Alt-crop on the canvas), scene add/template/duplicate/delete/rename/settings, layer duplicate/delete/lock/rename, copy/paste and the mixer, and Properties is `LimitedInspector.tsx` (words, colours, layout). The server stays the authority.
- **Session-only producer edits (#3).** A limited write no longer touches the setup: it is stored on `Session.sceneOverlay` as a patch (`utils/sceneOverlay.ts`: position, size, shown, order, word and colour props, `pack.edited`, 9:16 and 1:1 placements, by existing ids) and laid over the setup in `stageState.readStageState`, so later setup edits still come through and the patch can bring nothing in. The editor's revision is the setup's and the patch's together (`combinedRev`); a write races only against the patch revision it read. Cleared at the end of the show (`showEnd.clearOnAir`), on a pack switch from the Show panel, and folded into the setup when someone with edit rights saves from the studio. Not done: a pack switch or edit from the Setups page keeps a running session's patch (matched by layer id).
- **Setup list (#4).** The studio's setup lists show only the host's own setups (`brief.mine`); a line says why teammates' are missing.
- **Edit scenes from Go live (#5).** Opens `StudioSceneEditor` in place; Go live closes and comes back with the editor.
- **End without LiveKit (#6).** `showEnd.endOnAir` stops egress beside the end (3 s cap per call, stops in parallel, failures logged as errors).
- **Scene bar (#7).** Wraps on desktop; the phone keeps one row.
- **Phone guest notices (#8).** One top slot: the recording notice, then "Viewers see". "You're on stage" is said in the top status line, not a toast.
- **Pack art Properties (#10).** `WidgetFields.tsx ArtFields`; kind "Pack art" in `sources.ts`.
