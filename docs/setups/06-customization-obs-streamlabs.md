# Setups 06: OBS- and Streamlabs-level customisation

Added 2026-11-11 at the owner's request: Cue's setups should give the depth of control OBS and Streamlabs give, not just preset layouts. This doc lists that control surface and how Cue provides it in the browser.

## What OBS and Streamlabs let creators customise

- **Scenes made of sources (layers).** Add sources from the Sources dock (+), stack them in order, hide or show each one (eye), and **lock** a source so a complex scene can't be moved by accident ([OBS overview](https://obsproject.com/kb/OBS-studio-overview), [Sources guide](https://obsproject.com/kb/sources-guide)).
- **Source types:** camera, display or window or game capture, image, image slideshow, media (video), text, colour, browser source (any URL), audio input or output, scene (a scene inside a scene), group ([Sources guide](https://obsproject.com/kb/sources-guide)). Streamlabs adds widgets (alerts, chat, goals, event list, labels) as sources.
- **Transform per source:** drag and resize on the canvas, exact position, size, rotation and alignment in Edit Transform (Ctrl/Cmd+E), **crop** with Alt/Option-drag, fit to screen, stretch, flip ([Sources guide](https://obsproject.com/kb/sources-guide)).
- **Filters per source or per scene:** Crop/Pad, Color Correction, Scaling/Aspect Ratio, Chroma Key, masks, blur and more; each can be toggled on and off ([OBS overview](https://obsproject.com/kb/OBS-studio-overview), [Nerd or Die](https://nerdordie.com/tutorials/filters-obs-studio/)).
- **Transitions:** Cut and Fade built in, more added with + (slide, swipe, stinger video) ([OBS overview](https://obsproject.com/kb/OBS-studio-overview)).
- **Studio Mode:** edit the next scene on the left while the live scene stays on the right, then transition ([OBS overview](https://obsproject.com/kb/OBS-studio-overview)).
- **Scene collections and profiles:** whole sets of scenes saved and switched; Streamlabs ties widget themes to a scene collection ([widget themes](https://streamlabs.com/content-hub/post/widget-themes-and-how-to-use-them)).
- **Selective recording (Streamlabs):** some sources appear in the stream but not the recording ([Streamlabs](https://support.streamlabs.com/hc/en-us/articles/4413174869915-Selective-Recording-in-Streamlabs-Desktop)).
- **Hotkeys** to switch scenes and show or hide sources; **audio mixer** with per-source volume and filters.

Pain points (docs 02 and 03): CPU cost on the creator's machine, fragile plugins, media missing from exports, recolouring by hue-shift hack, paywalled themes.

## How Cue provides the same control in the browser

Cue's renderer (S0) draws every scene itself, in the studio preview and in the stream, so a scene can be **layers with transforms** exactly like OBS, without loading the creator's computer.

- **Scene = ordered layers.** Each layer has a type, a transform in percent of the canvas (x, y, width, height, rotation), crop (left, right, top, bottom), opacity, corner radius and border (frame), visible, locked, and filters.
- **Layer types:** Person (a specific guest, a role like host, the active speaker, or a **dynamic grid** that places everyone not placed elsewhere), Screen share, Image (logo, overlay, PNG or GIF), Video (intro, loop, BRB clip), Text (static, countdown, clock, ticker), Colour or gradient, Widget (lower third, banner, chat box, alert box, goal, QR, poll), and later Browser source (any URL, sandboxed, S6) and nested scene.
- **Editor:** a canvas with drag, resize, crop handles, snapping to edges, centre and other layers, safe-area guides, multi-select, align and distribute, layer list with drag to reorder, eye, lock, duplicate, and an inspector for exact values (the Edit Transform equivalent). Undo and redo.
- **Filters** (CSS and WebGL in the renderer): colour correction (brightness, contrast, saturation, hue), blur, round or circle mask, chroma key (reusing `lib/video/ChromaKeyProcessor`), drop shadow.
- **Scenes and transitions:** scene list with thumbnails, Cut, Fade, Slide and Stinger (a video), Studio Mode (edit the next scene, then go), hotkeys per scene.
- **Templates and brand tokens:** colours and fonts are tokens, so recolouring changes every layer, stingers included (fixes the hue-shift workaround).
- **Later:** per-layer "stream only, not recording", 9:16 canvas per scene (S5), audio mixer per layer.
