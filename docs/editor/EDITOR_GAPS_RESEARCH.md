# Cue editor: gaps against general-purpose and consumer editors

Researched 2026-11-20. This extends `docs/editor/EDITOR_RESEARCH.txt` (2026-11-18: the Riverside inventory, podcast and creator editors, a 47-item master list). It does not repeat that work. Here the comparison set is general-purpose and consumer video editors (iMovie, CapCut, Clipchamp, Premiere, Resolve, Final Cut, Canva, Filmora and others), and the owner's specific question: editing a media file the user uploads.

## 0. How far to trust this

- **CONFIRMED** means I fetched the official page, or read it through a search-engine extract of the official page; the URL is given. **REPORTED** means a third-party source (review, vendor comparison, forum), URL given. **NOT FOUND** means I looked and found nothing, which does not prove the feature is absent.
- Pages were read through a summarising fetch tool, so treat short quotes as extractor output.
- **Blocked sites:** Reddit (fetch refused, and no threads came up in search), Apple Support Communities (threads redirect to support.apple.com, so I used search extracts only), Capterra and G2 (403; search summaries only), the Microsoft Clipchamp feedback portal (rendered empty). User evidence therefore leans on: Descript's public feature board (vote counts, fetched directly), Trustpilot (fetched; skews negative), Microsoft Q&A threads, Apple Community snippets in search, practitioner write-ups that quote Reddit users (vidpros.com), and reviews. No r/iMovie, r/CapCut or r/NewTubers thread was read first-hand.
- CapCut's official help centre is thin on editing features. Most CapCut feature detail is REPORTED (CapCut's own "resource" marketing pages and third-party guides), and those sources contradict each other on what is free.
- **Cue baseline:** I checked the owner's list against the code, read-only (`frontend/lib/edit/doc.ts`, `lib/edit/exports.ts`, `lib/stage/scene.ts`, `components/tape/edit/*`, `backend/src/services/export/*`). Section 1 lists the corrections.

Apple Clips and Adobe Premiere Rush are out of scope as live products. Apple stopped Clips on 2025-10-10: no new downloads, no updates (REPORTED: https://www.macrumors.com/2025/10/11/apples-clips-app-discontinued/ , https://techcrunch.com/2025/10/11/apple-says-goodbye-to-the-clips-app/). Premiere Rush left the app stores on 2025-09-30 and support ended 2026-09-30; Adobe names Premiere on iPhone and Premiere desktop as successors (CONFIRMED: https://helpx.adobe.com/premiere-rush/kb/end-of-life.html). Both are covered below only where they show what consumers expect.

---

## 1. Cue today: the owner's list, verified against the code

The owner's list is mostly right. Corrections:

| Owner's list says | Code says | Where |
|---|---|---|
| Export MP4 720p / 1080p | **4K is offered too**, when someone in the take was recorded at 1440p or sharper | `lib/edit/exports.ts` `offers4k`, `RESOLUTIONS` |
| Loudness target | Selectable: **off, -14 or -16 LUFS** | `doc.audio.loudness` |
| (audio clean-up not mentioned) | A **"sound clean-up" (enhance) toggle exists, but every export skips it**: the user is told it is "not yet" carried | `exports.ts` `willSkip`, `NOT_YET`; `backend/.../planTimeline.ts` line 173 |
| No filters or effects on main footage | Correct for main footage. **Added layers** do get colour (brightness, contrast, saturation, hue), blur, **chroma key (green/blue)**, shape mask and shadow, plus flip H/V | `lib/stage/scene.ts` `Filter`; `OverlayInspector.tsx` |
| No transitions | Correct for the editor. The live studio has scene transitions (cut, fade, slide, stinger), but the edit document has none, and overlay entry/exit animations are noted as "nothing is shown for them yet" | `scene.ts` `Transition`; `EditWorkspace.tsx` comment |
| Markers editing missing | Markers and chapters from the recording appear as **read-only pins** on the timeline; you cannot add or edit them | `timeline/Marks.tsx` |
| Playback speed | J/K/L shuttle at 1x/2x/4x forward and back, frame and second stepping | `shortcuts.ts` |
| Voiceover recording missing | Correct. A voiceover can only be **uploaded** as a sound | `SoundPanel.tsx` |
| Snapping | Yes, while dragging (hold Cmd to turn it off) | `lib/edit/snap.ts` |
| Frame-exact export settings | Export is fixed at **30 fps** | `backend/.../planChunks.ts`, `overlayMedia.ts` (`FPS`) |
| Edit model | One take per edit. `EditClip = {id, start, end}` in **source seconds of that one take**: no source id, speed, transition or transform per clip. This is the root limitation behind most gaps below | `lib/edit/doc.ts` |
| Importing a file | No route found that turns an uploaded file into an editable take. Uploads exist only as layer media and sounds | grep of backend and frontend |

---

## 2. Feature inventory across editors

Abbreviations: iM-Mac = iMovie for Mac 10.4.x; iM-iOS = iMovie for iPhone 3.0.4; CC = Clipchamp; CapCut = desktop unless "web"; FCP = Final Cut Pro 13; Res = DaVinci Resolve Cut page; PrP = Premiere Pro; PoI = Premiere on iPhone; AEx = Adobe Express.

### 2.1 Project and media

| Feature | Who has it, with evidence |
|---|---|
| Import from the computer | iM-Mac Import window or drag from Finder into an event (CONFIRMED https://support.apple.com/guide/imovie/mov6fa10197d/mac). CC drag-drop or "Import media" (CONFIRMED https://support.microsoft.com/en-us/Clipchamp/how-to-add-videos-to-a-video-project). Kapwing drag-drop or click to upload (CONFIRMED https://kapwing.com/help/upload). Descript computer upload (CONFIRMED https://help.descript.com/getting-started/import-overview.md). Riverside Create > Import > Select file or drag (CONFIRMED-S https://support.riverside.com/hc/en-us/articles/12728608106653). CapCut drag into the media panel (REPORTED https://cursa.app/en/page/capcut-desktop-mobile-workspace-projects-media-and-cross-device-setup) |
| Import from phone | iM-Mac from iPhone/iPad and file-based cameras (CONFIRMED, Mac guide table of contents https://support.apple.com/guide/imovie/welcome/mac). CC: through a cloud drive, or "upload from mobile" in Edge (CONFIRMED, as above) |
| Import from cloud or URL | Kapwing pastes a public image/video/GIF/music URL; link uploads up to 120 min (CONFIRMED https://kapwing.com/help/upload). CC OneDrive; Google Drive/Dropbox listed on some pages, removed for personal accounts on another (CONFIRMED, conflicting: https://support.microsoft.com/en-US/Clipchamp/using-the-clipchamp-video-editor-on-a-chromebook). Descript Google Drive (web only), Zoom, "Edit in Descript" from partner tools, API/MCP (CONFIRMED import-overview). Riverside Google Drive (CONFIRMED-S https://support.riverside.com/hc/en-us/articles/28141563788061) |
| Record straight into the editor | iM-Mac "Record video into iMovie" (CONFIRMED, table of contents). iM-iOS record video and take photos (CONFIRMED, iPhone table of contents https://support.apple.com/guide/imovie-iphone/toc/3.0.4). CC voice recorder (CONFIRMED, CC features list https://support.microsoft.com/help/c1320d15-b37f-41bc-98bd-c93cce989443) |
| Media bin / library | iM-Mac libraries and events, ratings, sort and search (CONFIRMED, table of contents). Kapwing Media tab (files are not placed on the timeline until you add them) (CONFIRMED). Descript Files panel and Media Library (CONFIRMED). Riverside "Your media" panel (CONFIRMED-S https://support.riverside.com/hc/en-us/articles/33699566429853). Res bin with folder import and Source Tape (CONFIRMED https://www.blackmagicdesign.com/products/davinciresolve/cut) |
| Many clips in one project | Every editor listed. CC "How to combine videos" (CONFIRMED, features list). Riverside: upload several files and either combine them into one multitrack recording (same session) or place them one after another; recordings in the same studio can be inserted into an edit (CONFIRMED-S https://support.riverside.com/hc/en-us/articles/32612783189789 , /12728608106653) |
| Supported formats | CC: MP4, MOV, WEBM, AVI, DIVX, FLV, 3GP, WMV, VOB, DCM, MKV; up to 4K; no AV1; no HDR (CONFIRMED https://support.microsoft.com/en-us/Clipchamp/video-file-formats-supported-by-clipchamp). Descript: MP4, M4V, MOV, WEBM, MKV; H.264, HEVC, VP8, VP9, ProRes (Creator+); audio WAV, MP3, AIFF, M4A, FLAC, OPUS, AAC; 3+ channels downmixed to stereo; HDR in beta (CONFIRMED https://help.descript.com/add-and-manage-media/supported-file-types.md). Kapwing: MP4, MOV, WebM, OGG, AVI, 3GP, MPEG, WMV, FLV, MKV; SRT (CONFIRMED). Riverside: WAV/MP3/OGG, WEBM/MP4/MPEG, no AV1; ProRes must be converted to H.264 first (CONFIRMED-S https://support.riverside.com/hc/en-us/articles/12728645414941 , /22201327436701). iMovie: no official list found; community lists MP4, MOV, DV, HDV, M4V, H.264, HEVC; XAVC S reported unsupported (REPORTED https://discussions.apple.com/thread/255797143) |
| Size and length limits | CC: no input size limit, but large imports should be split (CONFIRMED https://support.microsoft.com/clipchamp/are-there-input-file-size-limits-on-clipchamp). Descript: 1 GB Free, 10 GB Hobbyist, 20 GB Creator, 50 GB Business per file; transcription fails over 15 h (CONFIRMED supported-file-types; REPORTED for 15 h, search extract of https://help.descript.com/script-editing/automatic-transcription). Kapwing: 250 MB Free, 6 GB paid, over 2 h not processed (CONFIRMED). Riverside: 240 min and 500 MB per file (CONFIRMED-S /12728645414941; another article says 20 files of 100 MB in the editor's media folder). VEED: 1 GB per file Free, no per-file limit on paid, keep project under 5 GB (REPORTED, search extract of https://support.veed.io/en/articles/10657034). AEx: 1 GB (REPORTED, marketing page) |
| Proxies | CapCut desktop: Settings > Performance > Proxy, turn off before export if quality looks wrong (CONFIRMED via search extract https://www.capcut.com/help/video-quality-change-after-exporting). Camtasia 2025 auto-proxying options (CONFIRMED https://support.techsmith.com/hc/en-us/articles/35532287170189). Res Cut page markets native editing "without proxies" (CONFIRMED cut page). Kapwing lowers resolution before building the export (CONFIRMED upload page). iMovie: NOT FOUND |
| Relinking / missing media | CC: media stays on the user's computer (personal accounts), relink with folder auto-detect, optional Content Backup to cloud (CONFIRMED https://support.microsoft.com/en-us/Clipchamp/using-content-backup). iM-Mac "Locate source files for clips", consolidate projects and events (CONFIRMED, table of contents) |
| Project from several recordings | Riverside (above). Descript: import from another project (CONFIRMED). iM-Mac: events hold clips from many imports (CONFIRMED) |

### 2.2 Timeline

| Feature | Who has it |
|---|---|
| Track model | FCP: trackless Magnetic Timeline, a primary storyline plus connected clips, storylines and gap clips (CONFIRMED https://support.apple.com/guide/final-cut-pro/verb8fcfc133/mac). iM-Mac: primary row plus one connected video row and many audio rows ("two video tracks is the max", REPORTED Apple Community and Macworld: https://www.macworld.com/article/2060533/imovie-10-review-a-lot-to-like-a-few-quibbles.html). CapCut: main track plus unlimited overlay tracks (REPORTED https://atomisystems.com/screencasting/capcut-pc-review-2026-is-free-video-editing-really-worth-your-time/). PoI multi-track (REPORTED https://petapixel.com/2025/09/30/you-can-now-edit-your-videos-in-premiere-on-iphone-for-free). AEx "All layers (Beta)" view (CONFIRMED-S https://helpx.adobe.com/express/create-and-edit-videos/create-videos/video.html). InVideo: scene-based in the older AI product, a multitrack editor in the newer one (REPORTED, conflicting) |
| Magnetic / ripple | FCP primary storyline ripples; the Position tool overwrites and leaves a gap (CONFIRMED). CapCut "Main track magnet" toggle and "Linkage" (overlays follow the main clip) (REPORTED https://www.capeditcut.com/community/capcut/overlays-on-the-second-track-no-longer-move-with-the-main-clip-auto-snap-enabled/). CC "remove gaps" (CONFIRMED, features list). Res Smart Insert and Ripple Overwrite (CONFIRMED) |
| Insert / overwrite / append / connect / replace | FCP all five (CONFIRMED, table of contents https://support.apple.com/guide/final-cut-pro/intro-to-adding-clips-ver4e3dd7a7/mac). Res: Smart Insert, Append at End, Place On Top, Ripple Overwrite, Source Overwrite (synced cutaway), Close Up (CONFIRMED). iM-Mac: add clips, plus cutaway, PiP, split screen and green screen as connected-clip modes (CONFIRMED, table of contents) |
| Connected clips / cutaways that follow the main clip | FCP connected clips move with their anchor (CONFIRMED). CapCut Linkage (REPORTED). iM-Mac cutaway (CONFIRMED) |
| Split / trim tools | Everywhere. iM-Mac: drag edges, clip trimmer (slip inside the clip), **precision editor** (edit point, transition handles, audio split edits), Trim Selection with R-drag (CONFIRMED https://support.apple.com/guide/imovie/movf8b8fc9b2/mac). iM-iOS: trim from start to playhead, split at playhead, trim from playhead to end (CONFIRMED via search extract, iPhone guide). Res: trim, roll, slip, slide, A/B trimmer, magnified-waveform audio trim (CONFIRMED). AEx: trim, split, copy, paste per scene (CONFIRMED-S) |
| Snapping | CapCut auto snapping, shortcut N (REPORTED). FCP magnetic snapping (CONFIRMED) |
| Markers | FCP and PrP markers (common knowledge, not re-verified here). Res "Boring Detector" flags long shots and jump cuts (CONFIRMED) |
| Zoom | Res dual timeline: full program above, zoomed working area below (CONFIRMED). CC "easier zoom" (CONFIRMED https://techcommunity.microsoft.com/t5/microsoft-365-insider-blog/microsoft-clipchamp-a-year-in-review-cohesive-ai-powered-video/ba-p/4474506) |
| Multi-select, groups | CC multi-select, group assets, "multi-item editing" (CONFIRMED, features list and year-in-review). Descript request "select multiple clips in Layer Lane or Timeline at once": 161 votes, open (CONFIRMED https://feedback.descript.com/feature-requests?sort=top&search=timeline) |
| Copy/paste effects | iM-Mac "Copy effects between clips" (CONFIRMED, table of contents) |
| Compound clips / nesting | FCP compound clips (table of contents), CapCut compound clip (REPORTED). Cue already has nested scenes as layers |
| Undo history | iM-iOS undo/redo (CONFIRMED). Everyone has undo; full history panels are a pro feature (PrP) |

### 2.3 Clip properties and effects

| Feature | Who has it |
|---|---|
| Speed | iM-Mac Slow/Fast presets plus Custom, **Preserve Pitch**, change speed on part of a clip (sliders per range), **Smooth** ramps, auto slow-mo for high-frame-rate clips (CONFIRMED https://support.apple.com/guide/imovie/change-clip-speed-mov6c442b2eb/mac). iM-iOS 1/8x to 2x (CONFIRMED via search extract, iPhone guide). CapCut Normal (speed, duration, pitch) and **Curve** presets (montage, hero, bullet, jump cut, flash in/out) plus custom curves, 0.1x to 10x (REPORTED https://www.capcut.com/resource/how-to-use-capcut , cheat sheet). CC speed for any video or audio clip (CONFIRMED https://support.microsoft.com/en-us/Clipchamp/how-to-speed-up-or-slow-down-a-video). Descript clip speed and bulk speed (shipped; 67 and 72 votes) (CONFIRMED board). AEx speed per scene (CONFIRMED-S). Kapwing 0.25x to 4x (earlier research) |
| Reverse | iM-Mac Reverse checkbox (CONFIRMED). CapCut Reverse (REPORTED https://filmora.wondershare.com/video-editing-process/capcut-reverse-video.html). CC: NOT FOUND |
| Freeze frame | iM-Mac Modify > Add Freeze Frame, no audio in the frozen part, adjustable duration (CONFIRMED https://support.apple.com/guide/imovie/mov772ab4a71/mac); default 3 s (REPORTED iDownloadBlog); "Flash and Freeze Frame" preset (CONFIRMED). CapCut freeze (REPORTED). CC: Microsoft Q&A says none built in, use a workaround (REPORTED https://learn.microsoft.com/en-us/answers/a/11719880), one blog says right-click "Create freeze frame" (REPORTED, conflicting) |
| Instant replay | iM-Mac "Add an instant replay" (CONFIRMED, table of contents) |
| Crop / rotate / flip | iM-Mac crop, rotate (CONFIRMED). CC crop, freehand crop, rotate, flip (CONFIRMED, features list). CapCut crop, rotate, mirror (REPORTED). Res Transform/Crop quick tools (REPORTED https://www.makeuseof.com/davinci-resolve-ways-to-use-cut-tab/) |
| Ken Burns / zoom-pan | iM-Mac Ken Burns with Start and End frames (CONFIRMED). iM-iOS zoom effects (CONFIRMED, table of contents). Res Dynamic Zoom (REPORTED). Riverside Zoom & pan (earlier research) |
| Stabilisation | iM-Mac Stabilize Shaky Video with an amount slider, Fix Rolling Shutter (CONFIRMED https://support.apple.com/guide/imovie/mov52b5a78a6/mac). Res stabilisation quick tool (REPORTED). CapCut (REPORTED, not verified) |
| Colour correction | iM-Mac Auto, **Match Color**, White Balance (click something white), **Skin Tone Balance**, sliders for shadows, brightness, contrast, highlights, saturation, temperature (CONFIRMED https://support.apple.com/guide/imovie/movf2a3f0f42/mac). CC brighten/darken, change colour, filters (CONFIRMED, features list). Res Auto Color (REPORTED). CapCut basic adjustments, no scopes or wheels (REPORTED atomisystems) |
| LUTs / grading | Res, PrP (full grading). Descript requests: custom LUTs 124 votes, built-in LUTs 99, white balance 113, skin tone 95 (REPORTED, search extract of feedback.descript.com) |
| Filters / video effects | iM-Mac video effects (CONFIRMED, table of contents). iM-iOS filters and overlay effects (CONFIRMED). CC filters and special effects (CONFIRMED). CapCut filters and effects library, some Pro-only (REPORTED https://capcut.com/resource/capcut-standard-vs-pro) |
| Green / blue screen | iM-Mac and iM-iOS green/blue screen as a connected clip (CONFIRMED). CC green screen effect (CONFIRMED). CapCut chroma key (REPORTED). Descript chroma key, 105 votes, shipped (CONFIRMED board) |
| Picture-in-picture, split screen, cutaway | iM-Mac PiP, split screen (position, slide-in), cutaway (CONFIRMED). CC picture-in-picture (CONFIRMED). Res Source Overwrite cutaway (CONFIRMED) |
| AI background removal / cutout | CapCut background remover (Pro per CapCut's page) (REPORTED). Filmora AI Smart Cutout (REPORTED https://www.elegantthemes.com/blog/business/wondershare-filmora-review). CC removes backgrounds from images only (CONFIRMED, features list) |
| Keyframes (position, scale, opacity) | CapCut keyframes (REPORTED atomisystems). Filmora keyframe path curve (REPORTED). PrP, FCP, Res. **CC: none**; users request custom motion and keyframes on the feedback portal and in Q&A (REPORTED https://learn.microsoft.com/en-us/answers/questions/5522382/add-custom-image-animation-feature-to-clipchamp). iMovie: no general keyframes (Apple Community thread https://discussions.apple.com/thread/251859309 , snippet) |
| Masks, blend modes, motion tracking | CapCut masks and motion tracking (Pro) (REPORTED). Filmora planar tracking (REPORTED). Not in iMovie or CC |
| Cinematic-mode depth | iM-Mac and iM-iOS adjust Cinematic mode clips (CONFIRMED) |

### 2.4 Transitions

| Feature | Who has it |
|---|---|
| Types | iM-Mac Transitions browser: cross dissolve plus others, skim to preview; theme transitions (CONFIRMED https://support.apple.com/guide/imovie/add-transitions-movcaedc4dbd/mac). AEx Dissolve, Push, Slide (CONFIRMED-S, mobile). CC "transitions and fades" (CONFIRMED, features list). Res 100+ transitions, effects and titles with hover preview (CONFIRMED). Canva: hover between two clips on the main track (CONFIRMED-S https://www.canva.com/help/creating-and-editing-videos/). Descript 16 types; "Smart Transition" 139 votes, shipped; "Apply same transition to all scenes" shipped (CONFIRMED https://feedback.descript.com/feature-requests?sort=top&search=transition). CapCut: large free and Pro library (REPORTED) |
| Default duration and default transition | iM-Mac standard transitions 0.5 s, theme transitions 2 s; changeable in Settings; if the clips lack spare footage the longest possible is used (CONFIRMED). Cmd-T adds a cross dissolve; selecting a whole clip adds it at both ends (CONFIRMED). Descript users ask to set a default transition; comments name CapCut and DaVinci as leaders (CONFIRMED https://feedback.descript.com/feature-requests/p/add-more-transition-effects-option-to-set-a-default-transition) |
| Automatic transitions | iM-Mac "Automatic content" with a theme inserts cross dissolves (CONFIRMED) |
| Audio crossfade | iM-Mac precision editor moves audio edit points for split edits (CONFIRMED trim page). Audio-specific crossfade wording: NOT FOUND on the pages read |

### 2.5 Titles and text

| Feature | Who has it |
|---|---|
| Title templates | iM-Mac Titles browser; theme-specific styles; about 50 styles incl. lower thirds and end credits (CONFIRMED https://support.apple.com/en-us/HT212141 ; count REPORTED). CC titles, text, end credits (CONFIRMED, features list). Res title generators, lower thirds, 2D/3D Fusion templates, third-party templates (CONFIRMED) |
| Free text placement | iMovie text sits in fixed template positions; an Apple Community answer says free placement, multiple overlays and fade control are "not available in iMovie at the moment" (REPORTED, search snippet). Cue already has free text layers |
| Themes | iM-Mac themes add titles and transitions (CONFIRMED). iM-iOS themes, Magic Movie and storyboard styles (CONFIRMED) |
| Trailers / storyboards | iM-Mac trailers with preset titles, convertible to a movie (CONFIRMED, table of contents). iM-iOS storyboards with a shot list, Magic Movie auto-assembles clips with soundtrack and transitions (CONFIRMED via search extract) |
| Maps, backgrounds | iM-Mac and iM-iOS (CONFIRMED) |

### 2.6 Audio

| Feature | Who has it |
|---|---|
| Detach / separate audio | iM-Mac and iM-iOS "Add audio from a video clip" (CONFIRMED). CC "mute, separate and delete audio" (CONFIRMED, features list) |
| Clip volume, fades, rubber band | iM-Mac volume line with %, yellow/red peak warning, range volume with automatic edge fades, **keyframes** (Option-click, at least two), mute (CONFIRMED https://support.apple.com/guide/imovie/mov3b5ded23e/mac); "Fade audio" page (CONFIRMED, table of contents). CC change volume, fades (CONFIRMED) |
| EQ and noise reduction | iM-Mac "Reduce background noise" (percentage slider) and equalizer presets (voice enhance, music enhance, hum reduction, bass/treble) (CONFIRMED https://support.apple.com/guide/imovie/mov86277afbd/mac; preset names REPORTED iDownloadBlog). CC noise suppression (CONFIRMED). PoI Enhance Speech, free (REPORTED). Res Inspector EQ and pitch (CONFIRMED); Voice Isolation Studio-only (REPORTED vidpros). CapCut noise reduction on Pro (REPORTED). Descript noise reduction: 233 votes, shipped; noise gate 151 votes, open (CONFIRMED board) |
| Audio effects | iM-Mac audio effects (CONFIRMED). CapCut voice effects (REPORTED) |
| Voiceover recording | iM-Mac "Record a voiceover" (CONFIRMED). iM-iOS record audio (CONFIRMED). CC voice recorder (CONFIRMED) |
| Music and SFX libraries | iM-iOS soundtracks and sound effects (CONFIRMED). CC, CapCut (free library, more on Pro) (REPORTED) |
| Auto-ducking | PrP Essential Sound auto ducking: adds editable keyframes, sensitivity setting (CONFIRMED https://helpx.adobe.com/premiere-pro/using/video/auto-ducking-video.html). iMovie: none on the volume page; manual keyframes (CONFIRMED by absence on that page) |
| Beat detection | CapCut beats (earlier research). Not verified here |
| Meters | iM-Mac waveform colour warnings only (CONFIRMED). Descript meters request 98 votes (earlier research) |
| Silence removal | CC silence removal (CONFIRMED, features list). Earlier research covers the rest |

### 2.7 AI tools in consumer editors

| Tool | Who has it |
|---|---|
| Auto captions | CC autocaptions (CONFIRMED). CapCut, about 92-95% accuracy on clear English per a reviewer, Pro per CapCut's page (REPORTED). PoI free (REPORTED) |
| Background removal | CapCut (REPORTED); Filmora (REPORTED) |
| Auto reframe | CapCut, tracks the subject, batch (REPORTED atomisystems). Filmora (REPORTED). PrP (not re-verified). Descript request "Auto reframe for vertical video with speaker tracking" 19 votes (CONFIRMED board) |
| Face close-up | Res Close Up finds faces and zooms (CONFIRMED) |
| Long-shot / jump-cut finder | Res Boring Detector (CONFIRMED) |
| Auto-compose from clips | CC video auto-composition (CONFIRMED). iM-iOS Magic Movie (CONFIRMED) |
| Upscale | CC video super resolution (CONFIRMED) |
| Speaker coach | CC (CONFIRMED) |
| Text-to-video / generative | CC Copilot Create and Sora 2 in M365 Copilot (CONFIRMED year-in-review). PoI Firefly on subscription (REPORTED). InVideo credit-metered generation; manual timeline edits free (REPORTED https://crepal.ai/blog/?p=9944) |
| Trim by transcript | CC trim by editing the transcript (CONFIRMED year-in-review) |

### 2.8 Templates and themes

iM-Mac themes and trailers; iM-iOS Magic Movie, storyboards, trailers (CONFIRMED). CC creating and sharing video templates (CONFIRMED year-in-review). CapCut templates, a large Pro library, and "Templates & Trends" help (CONFIRMED https://www.capcut.com/help). Res third-party title templates (CONFIRMED).

### 2.9 Export and share

| Feature | Who has it |
|---|---|
| Resolutions and frame rates | iM-Mac native-resolution 4K; 4K exports at 3840x2160 30 fps, 60 fps at 1080p; the first clip sets the project format (CONFIRMED https://support.apple.com/102276); users report no 4K60 (REPORTED https://discussions.apple.com/thread/254936113). CC 480p/720p/1080p free, 4K on paid, **MP4 at 30 fps** (CONFIRMED https://support.microsoft.com/en-us/Clipchamp/what-format-is-my-video-exported-in). CapCut up to 4K 60 fps desktop (CONFIRMED-S https://www.capcut.com/help/export-videos-in-capcut); CapCut's own resource page claims 8K for all (REPORTED, conflicting). Kapwing 720p Free, 1080p paid, 4K Pro (CONFIRMED, conflicting pages). VEED 720p Free, 1080p Creator, 4K Pro+ (REPORTED, search extract of the VEED help page). PoI 4K without watermark, free (REPORTED) |
| Quality, codec, bitrate | iM-Mac quality presets or a Custom bitrate slider with live file-size estimate; Compress setting; segmented export on big Apple Silicon Macs (CONFIRMED https://support.apple.com/guide/imovie/move6e0cb2ad/mac). CapCut H.264/HEVC, MP4/MOV (REPORTED). Res ProRes, H.264, H.265 presets (CONFIRMED) |
| GIF | CC 15-second GIF (CONFIRMED) |
| Audio only | iM-Mac audio-only export (CONFIRMED). CC M4A (CONFIRMED) |
| Export a still | iM-Mac "Export an image" (CONFIRMED, table of contents) |
| Export part of a video | CapCut "export a part or clip" (CONFIRMED, help index) |
| Platform presets and direct publish | Res Quick Export to YouTube, Vimeo, TikTok after login (CONFIRMED). iM-Mac "Social Platforms" export (H.264) then manual upload; direct Facebook removed (CONFIRMED https://support.apple.com/102366 , https://support.apple.com/en-gb/HT208977). CapCut one-click TikTok/Reels/Shorts presets (REPORTED) |
| Render progress | iM-Mac progress indicator in the toolbar, "Share Successful" notification, opens the file in QuickTime (CONFIRMED) |
| Hand-off to a pro editor | iM-Mac "Send projects to Final Cut Pro" (CONFIRMED, table of contents). CapCut imports Premiere projects (CONFIRMED, help index) |

### 2.10 Workflow

| Feature | Who has it |
|---|---|
| Project library, duplicate | iM-Mac "Work with projects", multiple libraries (CONFIRMED). iM-iOS work with projects, import/export projects (CONFIRMED) |
| Autosave and backups | CC Content Backup; a Capterra reviewer "lost hours of work… because of Clipchamp's unreliable backup feature" (REPORTED, search summary). CapCut Trustpilot: "hours and hours of work editing are lost" when export was blocked (REPORTED https://www.trustpilot.com/review/www.capcut.com) |
| Collaboration | CapCut Pro collaborative editing (REPORTED). CC shares to SharePoint/OneDrive/Teams for work accounts (CONFIRMED year-in-review) |
| Keyboard shortcuts | iM-Mac full list plus trackpad gestures (CONFIRMED). CC (CONFIRMED). Descript custom shortcuts 176 votes, open (CONFIRMED board) |
| Full-screen preview | CC (CONFIRMED). iM-Mac full-screen 4K viewing on a 5K iMac (CONFIRMED) |
| Scopes | Res, PrP, FCP. Missing in CapCut, "no scopes or color wheels" (REPORTED atomisystems) |
| Window layouts, dark/light | iM-Mac window layout (CONFIRMED). CC dark/light, collapsible sidebar and timeline (CONFIRMED) |

### 2.11 Browser-based editors: typical limits

- **Where the media lives:** Clipchamp (personal accounts) processes media locally in the browser, so nothing uploads but files must stay on disk and be relinked (CONFIRMED, Clipchamp storage pages). Kapwing, VEED, Descript web and Riverside upload to the cloud first; "Kapwing needs the complete file in its cloud servers before export" (CONFIRMED kapwing.com/help/upload).
- **Size and length caps** are the norm on cloud editors (Kapwing 250 MB/6 GB and 2 h; Riverside 500 MB and 4 h; Descript 1-50 GB). Kapwing's official advice for big files is to shrink them in QuickTime or VLC first (CONFIRMED https://www.kapwing.com/help/how-to-over-kapwings-upload-limit/).
- **Performance:** a decoded 4K frame is about 33 MB, and before WebCodecs Descript's playback was limited to 720p on an average machine (REPORTED, vendor engineering post https://www.descript.com/blog/article/the-new-descript-how-we-multiplied-the-apps-speed-and-performance). Browser tabs crash at a few GB of memory on 4K work (REPORTED, developer blogs). Microsoft's own guidance for Clipchamp lag is to compress 4K to 1080p when 4K output is not needed (REPORTED, Microsoft Q&A summary).
- **User-visible effects:** Clipchamp lag on larger projects is the most consistent complaint across G2, SelectHub, Capterra and Thurrott (a 3.4 GB project slow to upload and process) (REPORTED https://www.g2.com/products/clipchamp/reviews , https://www.selecthub.com/p/video-editing-software/clipchamp/ , https://www.thurrott.com/?p=290936). CapCut desktop "struggles past about 5 minutes" for podcast work (REPORTED https://vidpros.com/best-podcast-video-editing-software/). Atomisystems found CapCut projects over 15-20 minutes with many tracks constrained.
- **Takeaway for Cue:** upload once, resumably (Cue already uploads recordings to R2 in parts); transcode server-side into an edit proxy so the browser never decodes camera originals; render exports on the server from originals (Cue already does). Long files are Cue's home turf, since a podcast runs 1-3 hours, so this is a place to beat Kapwing and Riverside caps.

---

## 3. Gap table

Cue column: YES / PARTIAL / NO, from the owner's list corrected by section 1 (corrections are marked **[corrected]**). Evidence: STRONG = several independent user sources or high vote counts; MEDIUM = some; WEAK = little or inferred. Earlier-research facts are cited as "ER" (`EDITOR_RESEARCH.txt`).

### Project and media
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Start a project from an uploaded video/audio file | NO | iMovie, CapCut, CC, Descript, Kapwing, Riverside, VEED, AEx | STRONG: the owner's ask; ER "finish an episode in one place" STRONG; Riverside built upload with track separation; Descript Google Drive/OneDrive integration 252 votes (in development) |
| Import from phone / cloud drive / URL | NO | Kapwing URL, Descript and Riverside Google Drive, CC OneDrive | MEDIUM (252 votes above; Kapwing link import) |
| Media bin for the project (all files, takes, assets) | PARTIAL (sound library and layer media; no bin of editable footage) | all | MEDIUM |
| Several takes/files on one timeline | NO | all general editors; Riverside same-studio insert | STRONG (owner; Riverside article exists because users ask; Descript "Easy merge audio and video files" 7 votes, weak by itself) |
| Combine separately recorded tracks of one session (sync) | NO for uploads | Riverside combine checkbox; Descript multitrack | MEDIUM-STRONG (ER: auto multitrack sync 105 votes) |
| Wide formats (MP4/MOV/WebM/MKV, H.264/HEVC/VP9/ProRes; WAV/MP3/M4A/AAC/FLAC) | NO (n/a) | Descript, CC, Kapwing | MEDIUM (format failures are a recurring support topic: CapCut, Riverside ProRes, iMovie XAVC) |
| Long/large files (multi-GB, multi-hour) | n/a | Descript up to 50 GB; CC no limit | STRONG for podcasters (ER; Kapwing/Riverside caps force workarounds) |
| Proxies (fast editing of 4K, originals for export) | PARTIAL (export from originals; no edit proxy) | CapCut, Camtasia | MEDIUM (CC/CapCut lag complaints) |
| Relink / missing media | n/a (cloud) | CC | WEAK for a cloud product |

### Timeline
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Multiple video tracks / stacking | PARTIAL (overlay lanes; main footage is one composed take) | CapCut, PrP, Res; iMovie limited to 2 (a complaint) | MEDIUM (iMovie 2-track complaints) |
| Ripple / magnetic main track | YES (delete closes up) | FCP, CapCut | MEDIUM |
| Insert / overwrite / append edits | PARTIAL (reorder and restore inside one take) | FCP, Res | MEDIUM (once multi-file exists) |
| Connected clips follow the main footage | PARTIAL (sounds keep an anchor; overlay behaviour on cuts: verify) | FCP, CapCut Linkage | MEDIUM (ER: Riverside overlays not following cuts is a documented complaint) |
| Split / trim / ripple delete / reorder | YES | all | STRONG |
| Precision trimmer, roll/slip | YES (2026-11-24: lib/edit/trim.ts, components/tape/edit/trim/: roll, slip, slide, two-up, Q/W/E, comma/period) | iM-Mac precision editor and clip trimmer; Res | WEAK-MEDIUM (ER: precision complaints) |
| Split edits (J/L cuts, audio leads video) | NO | iM-Mac precision editor; NLEs | MEDIUM (needed the moment two files are joined) |
| Snapping | YES | all | n/a |
| Markers you add and edit; chapters | PARTIAL (read-only pins) | FCP, PrP, Descript | MEDIUM (ER: chapters 61 votes shipped at Descript) |
| Zoom, show whole edit | YES | all | n/a |
| Multi-select clips, groups | PARTIAL (range drag; multi-select overlays: verify) | CC, CapCut | STRONG (Descript 161 votes) |
| Copy/paste, duplicate | YES (layers) | all | n/a |
| Compound/nested | PARTIAL (nested scene layer) | FCP, CapCut | WEAK |
| Undo/redo, versions | YES | all | STRONG (ER) |
| Custom shortcuts | NO | NLEs | MEDIUM (176 votes) |

### Clip properties
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Speed 0.25x-4x, pitch preserved | NO | iMovie, CapCut, CC, Descript, Kapwing, AEx | MEDIUM (Descript clip speed 67 + bulk 72, both shipped; basic-effects thread asks for it) |
| Speed ramps / curves | NO | iMovie Smooth, CapCut curves | WEAK for podcasts, MEDIUM for shorts |
| Reverse | NO | iMovie, CapCut | WEAK |
| Freeze frame | NO | iMovie, CapCut; CC missing and asked for in Q&A | MEDIUM (Q&A requests, many how-to articles) |
| Crop / rotate / flip main footage | NO for main footage (YES for layers) **[corrected: layers have flip]** | iMovie, CC, CapCut | MEDIUM (ER: Riverside users ask to rotate vertical footage; Descript basic-effects thread "crop and flop") |
| Ken Burns on stills | PARTIAL (layers are static; no motion) | iMovie, Riverside zoom & pan | MEDIUM |
| Punch-in / zoom on main footage | NO | Res Close Up, Riverside zoom & pan, Descript | MEDIUM (ER) |
| Stabilisation | NO | iMovie, Res, CapCut | WEAK (talking heads on tripods; phone uploads change this) |
| Colour correction on main footage (auto, white balance, match, sliders) | NO (sliders on layers only) **[corrected]** | iMovie, CC, Res | STRONG (Descript: white balance 113, skin tone 95; vidpros: Riverside output "inconsistent color grading across cameras") |
| LUTs | NO | Res, PrP | MEDIUM (Descript 124 + 99 votes) |
| Filters / effects on main footage | NO (layers have blur/mask/shadow) | iMovie, CC, CapCut | WEAK-MEDIUM |
| Green screen on main footage | NO (YES on layers) **[corrected]** | iMovie, CC, CapCut, Descript | MEDIUM (Descript 105 votes shipped) |
| PiP / split / cutaway | YES (layouts; video layers) | iMovie, CC | n/a |
| Keyframes (position/scale/opacity) with easing | NO | CapCut, Filmora, NLEs; CC users ask | MEDIUM (CC portal and Q&A; Descript animation requests, 52 votes animatable effects) |
| Masks, blend modes, tracking | PARTIAL (shape masks on layers) | CapCut, Filmora | WEAK |
| Background removal on people without green screen | NO in editor (verify live studio) | CapCut, Filmora, Riverside | MEDIUM (ER) |

### Transitions
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Transitions between clips (dissolve, dip, slide/push, wipe) | NO (live studio only) | everyone | MEDIUM-STRONG (Descript Smart Transition 139, apply-to-all 18 and set-criteria 28, all shipped; default-transition thread) |
| Default transition and duration, apply to all | NO | iMovie (0.5 s default, settable) | MEDIUM |
| Audio crossfade at a cut | NO (verify whether cuts get a micro-fade) | NLEs, iMovie split edits | MEDIUM (ER: AI cuts "clip the start or end of a word"; Descript "Filler Word Edit Fades" 25 votes) |
| Entry/exit animations on layers | NO **[corrected: planned, nothing shown]** | Riverside, CapCut, Canva | MEDIUM |

### Titles and text
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Free text layers | YES | CapCut, Canva; iMovie lacks free placement (a complaint) | MEDIUM |
| Title templates (opening, lower third, end credits) | PARTIAL (lower-third widget; no title template gallery) | iMovie, CC, Res | MEDIUM (ER: lower thirds "part of every other editor") |
| Themes / trailers | NO | iMovie | WEAK for Cue's audience |

### Audio
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Detach audio from video, J/L cuts | NO | iMovie, CC | MEDIUM |
| Per-person volume, mute | YES | Riverside | STRONG |
| Clip-level volume and volume keyframes | NO (per person, whole take) | iMovie, CapCut, Descript | MEDIUM (ER) |
| Noise reduction / clean-up | PARTIAL: toggle exists, **export skips it** **[corrected]** | iMovie, CC, PoI, Descript | STRONG (Descript 233 votes; ER "fix audio" STRONG) |
| EQ presets (voice enhance, hum) | NO | iMovie, Res, Riverside | MEDIUM |
| Noise gate | NO | Descript asked, 151 votes | MEDIUM |
| Voiceover recording in the editor | NO (upload only) | iMovie, CC, Descript, CapCut | MEDIUM (ER) |
| Music, SFX, fades, loop, ducking, intro/outro | YES | PrP auto ducking; iMovie manual only | MEDIUM |
| Loudness target | YES (-14/-16) **[corrected]** | Descript | STRONG (ER) |
| Meters | NO | NLEs | MEDIUM (98 votes, ER) |

### AI
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| Captions, filler and silence removal, transcript editing | YES | CC, CapCut, Descript | STRONG |
| Diarisation of an uploaded single-track file | NO | Riverside track separation | MEDIUM |
| Scene/shot detection on uploads | NO | PrP scene edit detection (not verified here), Res Boring Detector | WEAK-MEDIUM |
| Auto reframe 16:9 to 9:16 | PARTIAL (follow-the-speaker layouts on a 9:16 canvas) | CapCut, Filmora, Descript asked | MEDIUM |
| TTS, AI music, generative | NO (TTS service exists in backend) | CapCut, CC, Riverside | WEAK-MEDIUM (and backlash: Descript "Less focus on AI tools" 37 votes; CapCut credit complaints) |

### Export, share, workflow
| Feature | Cue | Who has it | User evidence |
|---|---|---|---|
| MP4 720p/1080p/4K | YES **[corrected: 4K when source is at least 1440p]** | all | STRONG |
| Frame-rate choice (24/25/30/60, or match source) | NO (fixed 30) | CapCut up to 60; CC fixed 30 (complaints); iMovie 60 at 1080p | MEDIUM (CC 30 fps threads, iMovie 4K60 threads) |
| Quality/bitrate, file size estimate | NO | iMovie | WEAK |
| GIF, still frame, export a selection | NO | CC GIF, iMovie still, CapCut part export | WEAK-MEDIUM |
| Audio-only, separate tracks | YES | iMovie, CC | STRONG |
| Platform presets, direct publish | NO in editor | Res, Riverside, CapCut | MEDIUM-STRONG (ER) |
| Render progress and notify | YES (export rows; verify notify) | iMovie | MEDIUM |
| Autosave, versions, duplicate | YES | all | STRONG |
| Full-screen preview | verify | CC, iMovie | WEAK |
| Scopes | NO | Res, PrP | WEAK for target users |

---

## 4. The owner's example: editing an uploaded media file

### 4.1 How each product does it

**iMovie for Mac** (CONFIRMED https://support.apple.com/guide/imovie/mov6fa10197d/mac , /102276)
1. Click Import in the toolbar, or drag files from Finder into an event in the Libraries list.
2. In the Import window choose "Import to" > New Event (users who skip naming the event report Import Selected doing nothing: REPORTED https://discussions-cn-prz.apple.com/thread/252193675), then Import Selected or Import All.
3. Create a movie project and drag clips from the browser into the timeline; select part of a clip by range first if wanted.
4. The first clip added sets the project format (4K or 60 fps); photos and other formats can be mixed in.
5. Files stay on the Mac in the library; nothing uploads. There is no proxy setting in the guide. Formats: no official list found; unsupported camera codecs need converting (REPORTED).

**iMovie for iPhone** (CONFIRMED https://support.apple.com/guide/imovie-iphone/toc/3.0.4)
Pick a project type (Magic Movie, Storyboard or Movie), choose clips and photos from Photos, or record inside the app. Magic Movie assembles the clips with a soundtrack and transitions; Movie gives a timeline. A project needs at least one 4K or 60 fps clip to export at that quality.

**CapCut desktop** (REPORTED, plus CONFIRMED-S help on local folders https://www.capcut.com/help/assets-not-displayed-when-importing)
1. New project; drag files into the Media panel or click Import.
2. Drag clips onto the main track; extra clips go on overlay tracks. Main track magnet and Linkage govern how overlays follow.
3. Files are read from local folders. CapCut advises against importing straight from external drives or cloud-synced folders. For heavy 4K, turn on Proxy (Settings > Performance), and turn it off before export if quality looks wrong.
4. Export up to 4K 60 fps. Which tier this needs is disputed across sources, and Trustpilot users complain the paywall appears at export ("PROMOTES ITS FREE UNTIL YOU TRY TO EXPORT VIDEO", Nov 2026).

**CapCut web:** official limits found only for images (20 per batch, 10-50 MB each, regional pages disagree). Video size and length caps: NOT FOUND officially.

**Microsoft Clipchamp** (CONFIRMED, pages cited in section 2)
1. Create a video; drag files into the Import tab, or use Import media (computer, OneDrive; Google Drive and Dropbox availability conflicts across pages); phone via a cloud drive or Edge's "upload from mobile".
2. Media is processed locally in the browser and not uploaded (personal accounts). Optional Content Backup stores copies in the cloud. Without it, moving computers means copying files and relinking (folder auto-detect).
3. No input size limit, but split big imports. Formats include MP4, MOV, WEBM, AVI, MKV and more; some are auto-converted (slower); no AV1 and no HDR.
4. Drag clips to the timeline, combine, trim, split, speed, transitions, filters, captions.
5. Export MP4 at 30 fps: 480p to 1080p free, 4K paid, GIF up to 15 s, M4A audio.

**Descript** (CONFIRMED https://help.descript.com/getting-started/import-overview.md , /supported-file-types.md)
1. In a project, upload from the computer, Media Library, another project, Zoom, Google Drive (web), PDF decks, partner "Edit in Descript", or the API/MCP.
2. Files appear in the Files panel; the Activity panel shows progress per file; you can cancel one or all (cancelled uploads are not charged media minutes).
3. Add a file to the script, which transcribes it for text editing, or put it on the timeline as a layer (B-roll, music).
4. Per-file limits from 1 GB (Free) to 50 GB (Business); 3+ channel audio is downmixed; ProRes only on Creator and up; HDR beta.

**Riverside** (CONFIRMED-S, help centre via search extracts; see ER section 1.1)
1. Project > Create > Import > Select file, drag in, or pick from Google Drive (choose the number of speakers first).
2. With several files, tick a box to combine them into one multitrack recording (same session), or have them placed one after another on the timeline.
3. A single-track multi-speaker upload is split into per-speaker tracks you can rename.
4. 240 min and 500 MB per file (another article: 20 files of 100 MB in the editor's media folder); monthly upload hours by plan (Free 2 h, Pro 15 h, Business unlimited); ProRes must be converted to H.264 first.
5. Edit like any recording; recordings in the same studio can be inserted into an edit.

**Kapwing** (CONFIRMED https://kapwing.com/help/upload)
1. New project > blank canvas or upload; drag in or click; or paste a public URL; or add from the Media tab (preview before placing), past exports, or Google.
2. Wait for the upload to finish; Kapwing needs the whole file in the cloud before export.
3. 250 MB Free / 6 GB paid per file; over 2 h is not processed; 720p export free, 1080p paid, 4K Pro.
4. Official workaround for big files: re-export smaller in QuickTime or VLC before uploading.

### 4.2 The flow users expect (common pattern across all of them)

1. **Start**: "New edit" offers *From a recording* or *From files*. Dropping files anywhere on the editor also works.
2. **Pick**: several files at once, from computer, phone (QR or link), Google Drive or Dropbox, or a URL; other Cue takes in the same project.
3. **Arrange on entry**: for several files, choose *one after another* or *together, same moment* (separate mics or cameras of one session, synced by audio waveform), the Riverside choice.
4. **Upload with visible progress per file**: cancel one, keep going; you can start editing what has arrived.
5. **Processing**: the server makes an edit proxy and waveform and transcribes (speakers detected for single-track multi-speaker audio). The timeline shows "Preparing" per clip, never a blocking modal.
6. **Edit**: clips on the main track ripple; extra clips can sit above as cutaways or B-roll; everything else (captions, cleanup, layouts, music) works the same as on a recording.
7. **Export from the originals** at their real resolution and frame rate.

What goes wrong elsewhere (design against it): caps that force users into QuickTime or VLC first (Kapwing, Riverside); unsupported codecs discovered after a long upload (Riverside ProRes, iMovie XAVC, Descript codec rules); lag on long or 4K projects (Clipchamp, CapCut); lost work when export or backup fails (CapCut, Clipchamp).

---

## 5. Prioritised build plan for Cue

Ordering rule: first what stops a creator from finishing a video inside Cue at all, then what nearly every editor has and users visibly ask for, then polish. Each phase ships on its own. Evidence strength comes from section 3.

### Phase 0: make existing promises true (small; ships first)
1. **Apply sound clean-up in exports.** The toggle exists and every export says it is skipped. Server-side noise reduction (e.g. ffmpeg `afftdn`/`arnndn` or the existing Python services) on mixed and separate-track exports. Need: guest audio rescue (STRONG). Depends on: nothing.
2. **Layer entry/exit animations** (fade, slide, pop; duration up to a few seconds). They are already planned in `OverlayStage`. Need: polish, every competitor has them (MEDIUM). Depends on: nothing; the renderer must draw them (`renderOverlays.ts`).

### Phase 1: edit any media, not just one take (the blocker)
3. **Upload files as edit sources**: video, audio, images; multi-file; resumable multipart to R2 (reuse the recording uploader); per-file progress and cancel; start editing what has arrived. Accept MP4, MOV, WebM, MKV (H.264, HEVC, VP8/VP9, ProRes, AV1 if the transcoder handles it) and WAV, MP3, M4A/AAC, FLAC, OGG/Opus; reject DRM. Probe on the client before uploading so a bad codec fails in seconds, not after an hour. Limits generous enough for podcasts (multi-hour, multi-GB) to beat the Kapwing/Riverside caps. Need: STRONG (the owner's ask; "finish in one place"). Depends on: storage quota decisions.
4. **Server processing per upload**: an edit proxy (720p H.264, constant 30 fps, keyframe-dense for scrubbing), waveform peaks, transcript (reuse the queue cascade `audioExtraction → waveform → transcription`), optional speaker separation for single-track multi-speaker audio. Originals are kept for export. Need: performance on long files (STRONG). Depends on: 3.
5. **Multi-source edit document**: `EditClip` gains `sourceId` (a take or an uploaded file). One timeline can hold several takes and files; the transcript shows each source's words in timeline order; captions, cleanup and layouts work per source. Need: STRONG. Depends on: 3, 4; export planner (`planTimeline`, `planChunks`) must read several sources.
6. **Project media bin**: every take and upload in the project, with thumbnails, duration and status; drag to the timeline, or click to add at the playhead; "insert" (ripples) vs "append at end"; replace a clip. Need: MEDIUM-STRONG. Depends on: 5.
7. **"Together, same moment" import**: several files from one session (separate mics/cameras) become one multi-person take, synced by audio waveform with a manual nudge. They then get Cue's per-person layouts and follow-the-speaker for free. Need: MEDIUM-STRONG (auto multitrack sync 105 votes, ER; Riverside combine checkbox). Depends on: 3, 4.
8. **Import from Google Drive, Dropbox, a public URL, and phone (QR link to an upload page)**. Need: MEDIUM (Descript Drive/OneDrive 252 votes, in development). Depends on: 3.

### Phase 2: basic clip finishing (what iMovie/Clipchamp users expect on every clip)
9. **Transitions between clips**: cross-dissolve, dip to black, dip to white, slide/push, wipe; default 0.5 s, settable; a default transition; "apply to all cuts"; uses spare footage, else the longest possible (the iMovie rule); hover preview. Need: MEDIUM-STRONG (Descript 139 + apply-to-all votes; default-transition thread). Depends on: export renderer support (ffmpeg `xfade`/`acrossfade`); works within one take too (smoothing jump cuts).
10. **Audio at cuts**: an automatic short crossfade (about 10-30 ms) at every cut so words do not click; an audio crossfade with each video transition; **split edits (J/L cuts)**, letting audio lead or trail video at a join. Need: MEDIUM (AI cuts clipping words, ER; Descript edit fades 25 votes). Depends on: 5 for cross-source joins.
11. **Per-clip audio**: clip volume, fade-in/out handles on clips, **detach audio** (the video clip's sound becomes its own row to move, trim or delete). Need: MEDIUM. Depends on: 5.
12. **Speed 0.25x-4x with pitch preserved** (presets 0.5/1.5/2 plus custom), on a whole clip or a range; **reverse** (video only, muted); **freeze frame** (default 3 s, adjustable, no audio). Need: MEDIUM (Descript speed votes shipped; Clipchamp freeze-frame Q&A). Depends on: clip model fields (`speed`, `reverse`), renderer (`setpts`, `atempo`), the player's playbackRate path (already exists).
13. **Crop / rotate / flip / zoom on main footage** per clip or per person, reusing the layer transform code; rotate 90° for phone uploads; **Ken Burns on stills** (start and end frame); **punch-in** (static zoom per section). Need: MEDIUM. Depends on: 5 (per-clip transform).
14. **Colour on main footage**: per person or clip, Auto, white balance (click white), exposure/contrast/saturation/temperature, and "match colour" to another camera. Reuse the layer colour filter. Need: STRONG (Descript white balance 113, skin tone 95; inconsistent colour across cameras is a named Riverside weakness). Depends on: renderer applies `eq`/`colortemperature`-style filters per source.
15. **Title templates**: opening title, lower third (name and role from the people list), end credits, chapter card; each with entry/exit animation and brand-kit fonts and colours. Need: MEDIUM (ER lower-third evidence). Depends on: 2.

### Phase 3: audio and narration polish
16. **Voiceover recording in the editor**: mic button records at the playhead into a new sound row, with the video playing while recording. Clipchamp users complain the video does not play during voiceover (REPORTED, techcommunity comment). Optional "replace selection". Need: MEDIUM. Depends on: sound rows (exist).
17. **EQ presets** (voice enhance, hum reduction, bass/treble cut) and a **noise gate** per person. Need: MEDIUM (noise gate 151 votes). Depends on: 1.
18. **Volume keyframes** on clips and sounds (Option-click to add, as in iMovie) plus the existing auto-ducking. Need: MEDIUM. Depends on: 11.
19. **Meters** (peak and short-term loudness) in the preview. Need: MEDIUM (98 votes, ER).

### Phase 4: export and share
20. **Frame rate**: match source, or 24/25/30/60; 4K60 where the source allows (iMovie and Clipchamp users complain about forced 30). Need: MEDIUM. Depends on: renderer `FPS` constant becomes a setting.
21. **Platform presets** (YouTube 16:9, Shorts/Reels/TikTok 9:16, square) and **direct publish** to YouTube with title, description and chapters; podcast hosts later. Need: MEDIUM-STRONG (ER). Depends on: publishing backend (deferred per CLAUDE.md).
22. **Small exports**: export a selection or range, a still frame (PNG), a GIF up to 15 s, chapters embedded in MP4/M4A. Need: WEAK-MEDIUM.
23. **Editable markers and chapters**: add, rename, move and delete on the timeline (now read-only pins); copy as YouTube timestamps. Need: MEDIUM.

### Phase 5: power features (after the above)
24. **Keyframes** for position, scale, rotation and opacity on layers and main footage, with easing presets; speed ramps (iMovie "Smooth", CapCut curves). Need: MEDIUM (Clipchamp users ask; Descript animation requests). Depends on: 13.
25. **Multi-select clips and group move/delete**; **custom shortcuts**. Need: STRONG (161) / MEDIUM (176).
26. **Precision trimmer** (two-up view of an edit point, roll and slip). Need: WEAK-MEDIUM. BUILT 2026-11-24 (roll, slip, slide, ripple vs keep-length trims, two-up precision trimmer, trim keys).
27. **Stabilisation** (server-side vidstab with a strength slider) for phone uploads. Need: WEAK.
28. **LUT import** (.cube) and a few built-in looks. Need: MEDIUM (124 + 99 votes).
29. **Green screen and background removal on people** (chroma key already exists for layers; extend it to main footage, plus AI matting). Need: MEDIUM.
30. **Scene/shot detection on uploaded footage**, auto reframe of uploads to 9:16, long-shot/jump-cut finder (Resolve's Boring Detector). Need: WEAK-MEDIUM.
31. **Edit proxies toggle and full-resolution preview**. Need: MEDIUM (ER: down-sampled preview misleads Riverside users).
32. **Templates and themes**: save an edit's look (titles, transitions, music, captions, layouts) as a show template; apply to a new edit. iMovie-style trailers last. Need: MEDIUM (templates) / WEAK (trailers).
33. **Stock media** (music, SFX, video, images) and **TTS** voice lines from the existing TTS service. Need: MEDIUM / WEAK.

### Dependency summary
- Phase 1 items 3 → 4 → 5 are the spine. Transitions across files (9), J/L cuts (10), detach audio (11), per-clip transforms (13) and keyframes (24) all assume clips can carry their own properties and come from different sources. Doing 5 before 9-14 avoids building those twice.
- Everything visual needs the server renderer to match the browser preview (the existing `willSkip`/`NOT_YET` pattern is the right way to stay honest while a feature is preview-only).
- Phase 0 and items 9, 12, 14 can start before Phase 1 lands if they are built on the single-take model with `sourceId` defaulting to the take, so no migration is needed later.

---

## 6. Not verified and open questions

- CapCut feature placement and free-vs-Pro split (sources conflict: 8K export for all vs 4K Pro; auto captions free vs Pro). CapCut web video limits not found.
- Clipchamp freeze frame (Microsoft Q&A says none; a blog says right-click). Clipchamp Google Drive/Dropbox import availability conflicts across pages.
- iMovie: official import format list not found; audio crossfade wording not found; title count (about 50) is third-party.
- Final Cut and Premiere details beyond the pages cited (markers, scene edit detection, auto reframe) were not re-verified this round.
- ScreenFlow 11 features: nothing official found (version 10 reviews only). Camtasia 2025: cursor smoothing, SmartFocus auto zoom, Rev, auto proxy confirmed; magnetic tracks not checked.
- InVideo: whether the current product has a real multitrack timeline is disputed.
- No first-hand Reddit, Apple Community, G2 or Capterra reading. User evidence for consumer editors is thinner than for podcast tools; vote counts come from Descript's board, which skews to Descript's audience.
- Cue checks I did not finish: whether overlays follow upstream cuts, whether multi-select of overlays exists, whether exports send a notification, whether cuts already get a micro-fade, whether full-screen preview exists.
