# Setups: Scenes, Layouts, Templates and Branding

Research date: 2026-11-11. Tags: **[V]** = vendor claim (docs, product updates, marketing); **[U]** = user evidence (reviews, feature boards, forums). Reddit was not searched.

## 1. Summary

- The browser studios Cue competes with (StreamYard, Restream, Riverside) have all moved to the same model: a **Brand** holds the assets, a **Scene** is a saved arrangement of layout, people and graphics, and the host switches between scenes with one click. StreamYard Scenes are tied to Brands and carry over to every studio of that brand [V][sy-scenes]. Riverside saved scenes can be named, duplicated, locked and switched, and they store backgrounds, colors and screen-share setups [V][rv-scenes].
- Users complain most about **too few or too rigid layouts**, **weak vertical (9:16) support**, and **thin styling controls** (fonts, name tags). Desktop tools (OBS, Streamlabs) also draw complaints about **performance** and **paywalled themes**.
- For Cue, a Setup should store a **Brand kit** and an **ordered list of Scenes**. Each scene holds a layout, which is made of slots, plus overlays and a background, with separate versions for 16:9 and 9:16.
- Cue already starts a room composite egress with LiveKit's *default* layout (`backend/src/controllers/livekitController.ts`: `startRoomCompositeEgress(roomName, new StreamOutput(...))`). To render scenes, Cue needs a **custom egress template**: a web page that reads the live scene state and draws the same thing the host sees in the studio.

## 2. What the best products offer

| Product | Layouts | Scenes / templates | Branding | Vertical |
|---|---|---|---|---|
| StreamYard | Presets include Single, Cropped, Group, Spotlight, News, Screen and PiP [V][sy-layouts]. Custom layouts give per-item layering, alignment, fit/fill and a "dynamic camera grid" [V][sy-custom-help]. The custom-layout cap rose to 16 on the Core plan and up [V][sy-16] | Scenes are one-tap and linked to a Brand [V][sy-scenes] | Logo set to top-left or top-right; overlays and backgrounds at 1280x720; GIF overlays under 3 MB [V][sy-sizes]. Up to 100 overlays per brand folder [V][sy-sizes]. Custom fonts apply to banners, comments, names and tickers (Business plan) [V][sy-fonts] | MARS dual output; separate portrait and landscape layouts with a "sync layout" control [V][sy-portrait]; dual assets per orientation [V][sy-dual] |
| Restream Studio | Reposition, resize and corner radius, saved per scene, with scenes duplicable [V][rs-custom] | Default backgrounds and overlays plus uploads [V][rs-graphics] | 3 themes plus a primary color that styles captions, chat and name plates; logos at 512x512, up to 50 [V][rs-graphics] | Vertical layouts have **fixed sizes**, and the customization menus are hidden in portrait mode [V][rs-vertical][rs-custom] |
| Riverside | PiP, 2/3–1/3 split, grid, active speaker, vertical PiP; the host switches live, and guests can't change it [V][rv-layouts][rv-live] | Saved scenes, and layouts carry into the editor as scene changes [V][rv-scenes][rv-editor] | Brand color, font, and participant name/title styling [V][rv-names] | Vertical PiP [V][rv-layouts] |
| Ecamm Live | Free placement | Scenes are groups of overlays switched by click or hotkey. A countdown timer can "Go to Next Scene" when it ends [V][ecamm-scenes][ecamm-countdown] | Text lower thirds, with image/movie overlays for anything richer [V][ecamm-graphics] | "Dual Mode" [V][ecamm-dual] |
| OBS / Streamlabs | Free-form sources | A Scene Collection is a JSON file of scenes and sources, and output settings live in Profiles [V][obs-sc][obs-prof]. Exports **omit the media files** [U][obs-sc-forum] | Marketplace themes (Streamlabs Ultra claims 750+ themes) [V][sl-themes] | Uses a plugin canvas (Aitum Vertical) [V][aitum] |
| vMix | Up to 10 layers per input, with a Layer Designer for position, border and crop, and exportable layouts [V][vmix-layers] | Virtual sets | GT title designer | n/a |
| PRISM Live | Up to 10 scene thumbnails, studio mode (edit, then push live) [V][prism-ui] | Scene templates install into Scene Sets [V][prism-tpl] | n/a | Dual output to separate horizontal and vertical channels [V][prism-dual] |
| Zoom | Speaker, Gallery, Immersive (host can drag and resize people) [V][zoom-imm] | Production Studio scenes are limited to its framework [U][zoom-ps] | n/a | n/a |
| Own3d / StreamElements | n/a | Packs include Start, BRB and End scenes delivered as **browser sources** [V][own3d] | Theme packs | n/a |

I found nothing reliable on Descript Rooms layouts.

## 3. User needs, ranked by evidence

1. **More and more flexible layouts, saved as presets.** StreamYard reviewers call the layout options "a bit too limited" and the overlay templates a "limited selection" [U][spotsaas-sy]. Another wants admins to change the default layout, which crops the view when two or more people speak [U][tr-sy]. A third notes there is "no deep scene control like OBS" [U][temperstack]. On Zoom, a user said that until custom layouts can actually be saved, the feature is "not super usable" [U][zoom-imm-comm].
2. **Vertical alongside horizontal, with independent layouts.** Restream's dual-streaming idea gathered 81 votes and is now marked Complete; a top comment asks to "customize the vertical layout" too [U][rs-idea]. Restream still fixes vertical layout sizes [V][rs-vertical]. StreamYard's docs disagree with each other on whether portrait and landscape can use different layouts [V][sy-portrait][sy-mars], which shows the feature is still settling.
3. **Per-person placement.** StreamYard can't assign a person to a specific slot yet; hosts can only drag to swap positions [V][sy-custom-help].
4. **Readable, styleable name tags and fonts.** On Restream: "Text for the names/labels can be hard to read. It needs font size customization" [U][g2-rs]. StreamYard limits custom fonts to its Business plan [V][sy-fonts].
5. **Scene flow (Starting soon, countdown, live, BRB, ending).** Ecamm's documented pattern is a countdown that advances to the next scene on its own [V][ecamm-countdown]. Streamers buy Start/BRB/End packs from Own3d and GETREKT [V][own3d], and OBS users script the same auto-switch [U][obs-countdown].
6. **Portability and no lock-in.** OBS scene-collection exports leave out the media files, and imports into an older OBS version get refused [U][obs-sc-forum].
7. **Performance and paywalls.** Streamlabs reviewers call it "resource-intensive" and say premium themes are "locked behind a paywall" [U][g2-sl]. Cue avoids the CPU complaint by compositing on the server, not on the user's machine.

## 4. What a Cue Setup should contain (data model in plain words)

A **Setup** holds destinations (see doc 01) plus the following:

- **Brand kit**, which is a reusable object that more than one Setup can reference. It holds:
  - logo(s) and a logo corner
  - primary and accent colors
  - a heading font and a body font
  - a name-tag style: a preset family (minimal, bar, boxed), position, and show/hide title
  - banner and ticker style
  - a default background (image, video or color)
  - an overlay library and short video clips (intro, outro, stingers)
  - Keeping it separate from the Setup lets a church or a podcast network reuse one brand across many shows.
- **Canvas formats**: landscape 16:9, portrait 9:16, or both. Each scene stores one layout per format, with a "sync from landscape" option, which mirrors StreamYard's approach [V][sy-portrait].
- **Layout**: a named set of **slots** in normalized coordinates (0–1).
  - Each slot has a position, a size, a z-order, fit/fill, a corner radius, a border, and a show-name-tag flag.
  - Each slot has a **binding**:
    - a specific role or person, such as "host", "guest 1" or a named guest
    - the active speaker
    - a screen share
    - a media item
    - a **dynamic grid** that absorbs everyone not otherwise placed, as StreamYard's dynamic grid does [V][sy-custom-help]
  - Built-in presets: Solo, Cropped solo, Side-by-side, Grid, Spotlight/Leader (one large tile with a strip), Screen + PiP, Screen + side column (News), and Vertical stack.
- **Scene**: a name, the layout per format, a background, active overlays, banner or ticker text, an optional video clip, and an **auto-advance rule** (e.g. "when the countdown ends, go to Live").
- **Scene list**: the scenes in run order. Starter templates: *Starting soon (countdown)*, *Live – conversation*, *Live – screen share*, *BRB*, *Ending / thanks*.
- **Template**: a Setup or Brand exported as a self-contained bundle that **includes its media files**, which avoids the OBS export gap [U][obs-sc-forum]. Templates can feed a gallery later.

At runtime, keep the **live state** (current scene, who sits in each slot, the banner on screen) apart from the saved Setup. Changing things during a show should not overwrite the saved Setup unless the host chooses "save as".

## 5. How to render it with a LiveKit custom template

**How it works:**
- A custom template is any web app that LiveKit Egress loads in headless Chrome with `url`, `token` and `layout` query parameters [V][lk-tpl].
- The page must log `START_RECORDING` when it is ready. `@livekit/egress-sdk` provides `EgressHelper`, including `setRoom`, `startRecording` and `onLayoutChanged` [V][lk-tpl].
- The app is hosted on a public static host and passed as `custom_base_url`. Extra query parameters such as `auth_info` can carry, for example, a Setup ID [V][lk-tpl].
- `UpdateLayout(egress_id, layout)` changes the layout name live [V][lk-api].
- `UpdateStream` adds or removes RTMP URLs, which Cue already uses [V][lk-api].
- Portrait presets exist up to `PORTRAIT_H264_1080P_60` (1080x1920) [V][lk-api].
- `lk egress test-template` previews the page with simulated publishers [V][lk-tpl].

**Recommended approach:**
1. Build a single **shared scene renderer** (React) that both the studio preview and the egress template use. Then the stream shows exactly what the host sees.
2. The template joins as the hidden recorder, loads the Setup's brand and scenes, and follows **live scene state** through room metadata or data messages. That is ordinary `livekit-client` behavior. My inference: the egress docs only document `onLayoutChanged` [V][lk-tpl], so use the `layout` string only as a coarse signal (e.g. the scene ID) and room metadata for details.
3. Transitions and countdowns run as CSS/JS inside the page.

**Risks:**
- **Cost and CPU.** Room composite needs about 2–6 CPUs, and LiveKit recommends 4-CPU pods [V][lk-deploy]. Each output canvas is its own egress, so dual 16:9 + 9:16 roughly doubles the cost (my inference).
- **Fonts and media loading.** Headless Chrome needs every asset loaded before `START_RECORDING`, so preload them and use public CDN or signed URLs.
- **Black frames.** The default template shows black when no video is active [U][lk-black]. The custom page must always paint a background.
- **Untested states.** `test-template` does not simulate screen shares [V][lk-tpl], so screen-share layouts need manual QA.
- **Latency.** Scene switches pass through the room state and then the encoder. Expect a short delay compared with the local preview.
- **Recording parity.** If Cue also records each guest locally, those files won't contain the layout. Riverside has the same split [V][rv-settings]. Carry scene changes into the editor as a timeline, as Riverside does [V][rv-editor].

## 6. Phased recommendation

- **P1 (core):**
  - a Brand kit (logo and corner, two colors, font, three name-tag styles, background, overlays)
  - 6–8 layout presets in 16:9
  - a custom egress template that uses the shared renderer
  - scenes with one-click switching
  - starter scenes: Starting soon with countdown and auto-advance, Live, BRB, Ending
- **P2:**
  - 9:16 layouts per scene with "sync from landscape"
  - dual output (two egresses)
  - person-to-slot pinning
  - intro and outro clips and stingers
  - custom font upload
- **P3:**
  - a free-form custom layout editor (drag, resize, layer, saved presets)
  - template export and import with bundled media
  - a template gallery, plus per-show brands inside a workspace
- **Later:** a marketplace, and AI-generated brand kits from a logo.

## Sources

[sy-layouts]: https://support.streamyard.com/hc/en-us/sections/35625947440404-Customization-Layouts
[sy-custom-help]: https://support.streamyard.com/hc/en-us/articles/13828085960724
[sy-16]: https://new.streamyard.com/custom-layouts-more-options-smoother-control-Ou86Y
[sy-scenes]: https://support.streamyard.com/hc/en-us/articles/35584990192404-How-to-use-Scenes
[sy-sizes]: https://support.streamyard.com/hc/en-us/articles/360055921292
[sy-fonts]: https://support.streamyard.com/hc/en-us/articles/4418827169556-Using-Custom-Fonts-with-StreamYard
[sy-portrait]: https://new.streamyard.com/customize-portrait-and-landscape-layouts-separately-3uAdH2
[sy-mars]: https://support.streamyard.com/hc/en-us/articles/41905156542740-Getting-Started-With-Multi-Aspect-Ratio-Streaming-MARS
[sy-dual]: https://support.streamyard.com/hc/en-us/articles/41941906224532-How-to-Use-Dual-Assets
[rs-custom]: https://support.restream.io/en/articles/10085860-customize-your-layouts-in-studio
[rs-vertical]: https://support.restream.io/en/articles/9167012-use-vertical-layouts-in-studio
[rs-graphics]: https://support.restream.io/en/articles/4341518-graphic-features-in-studio
[rs-idea]: https://ideas.restream.io/studio/p/dual-streaming-portrait-landscape-in-studio
[rv-layouts]: https://riverside.com/university-videos/studio-layouts
[rv-live]: https://support.riverside.com/hc/en-us/articles/7600441573789-Can-I-customize-how-my-live-stream-looks-to-viewers
[rv-scenes]: https://riverside.com/university-videos/create-custom-reusable-scenes
[rv-editor]: https://gotranscript.com/public/riverside-studio-layouts-carry-into-the-editor
[rv-names]: https://support.riverside.com/hc/en-us/articles/18793956556957-Choose-the-font-and-style-of-participant-names-and-titles-in-the-studio
[rv-settings]: https://support.riverside.com/hc/en-us/articles/17892409297309
[ecamm-scenes]: https://learn.ecamm.com/ecamm-live-first-facebook-live/005-second-broadcast-overlays-scenes/
[ecamm-countdown]: https://streamdesignz.com/blogs/live-streaming/how-to-add-a-countdown-timer-in-ecamm-live-mac-only
[ecamm-graphics]: https://support.ecamm.com/en/articles/4121614-ecamm-and-graphics-faq
[ecamm-dual]: https://support.ecamm.com/en/articles/13453242-dual-mode
[obs-sc]: https://obsproject.com/kb/scene-collections
[obs-prof]: https://obsproject.com/kb/profiles
[obs-sc-forum]: https://obsproject.com/forum/threads/export-and-import-profiles-and-scenes.44728/latest
[obs-countdown]: https://obsproject.com/forum/resources/stream-countdown-starting-soon-with-auto-scene-switch.2603/
[aitum]: https://obsproject.com/forum/resources/aitum-vertical.1715/
[sl-themes]: https://streamlabs.com/de-de/content-hub/post/streamlabs-desktop-now-offering-stream-overlays-for-your-live-stream
[g2-sl]: https://g2.com/products/streamlabs/reviews?page=2
[vmix-layers]: https://www.vmix.com/help24/InputSettingsMultiView.html
[prism-ui]: https://guide.ncloud-docs.com/docs/en/b2bplspc-screenlayout
[prism-tpl]: https://guide.prismlive.com/desktop/guides/features/scene/using-scene-templates
[prism-dual]: https://guide.prismlive.com/desktop/guides/error-solution/error-information/dual-output-error-solution-guide
[zoom-imm]: https://uctoday.com/how-zooms-immersive-view-is-unique
[zoom-imm-comm]: https://community.zoom.com/t5/Meetings/Immersive-View/m-p/207
[zoom-ps]: https://community.zoom.com/webinars-19/is-it-possible-to-create-custom-layouts-on-production-studio-3563
[own3d]: https://www.own3d.tv/en/shop/streamelements-overlays
[spotsaas-sy]: https://www.spotsaas.com/product/streamyard/reviews
[tr-sy]: https://tr-web.dev.trustradius.com/products/streamyard/reviews/all
[temperstack]: https://www.temperstack.com/software/streamyard/
[g2-rs]: https://g2.com/products/restream/reviews_and_filters?page=2
[lk-tpl]: https://docs.livekit.io/transport/media/ingress-egress/egress/custom-template/
[lk-api]: https://docs.livekit.io/reference/other/egress/api/
[lk-deploy]: https://docs.livekit.io/oss/deployment/egress
[lk-black]: https://community.livekit.io/t/room-composite-recording-shows-black-screen-when-no-video-tracks-are-active/204
