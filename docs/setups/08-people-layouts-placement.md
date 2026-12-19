# Setups: People Layouts and Placement

Research date: 2026-11-11. This covers how people are placed inside a scene. Docs 02 (scenes, presets, brand kit, egress) and 07 (editor parity, safe-area guides) are not repeated here. Reddit threads on this exact topic did not show up in search, so user evidence comes from vendor forums, review sites and feature boards.

## 1. What Cue does today

- `frontend/lib/stage/layout.ts` picks columns by count only (1, then 2 up to 4 people, then 3), so 3 people become 2 on top and 1 centred below.
- Every tile is a fixed 16:9 box (`hFor = w`). Nothing crops to fill, so each row height is capped by width and the leftover becomes black bands.
- The last row is centred at the same tile size, which leaves empty corners.
- Text layers have no awareness of people, so a lower third can sit on a face.
- Result: with 3 people on a 16:9 canvas, each face is about half the height it could be (see section 5).

## 2. How the leading products place people

### StreamYard
- Default layouts in the help centre: Single, Cropped ("best for a 50/50 split view"), Group, Spotlight, News (screen and presenter split evenly), Screen, Picture-in-Picture and Cinema (presentation only) ([StreamYard layouts][sy-layouts]).
- A product update names Solo, Group, Leader and Cinema as defaults and says all of them are "optimized for 9:16" ([SY Aug 2025][sy-aug25]). I could not find any official description of a "Thin" layout. It appears in the studio UI but has no help-centre entry, so it is not described here.
- Cropped Solo is a zoomed-out single shot that shows the brand background around the person ([SY cropped solo][sy-cropsolo]).
- The **Dynamic Camera Grid** "adjusts based on the number of participants" and "will automatically position (vertically, horizontally, or in a grid) based on its aspect ratio". Only one is allowed per layout ([StreamYard layouts][sy-layouts]).
- **Fit or Fill** can be set per grid and per camera slot ([StreamYard layouts][sy-layouts]).
- Slot priority: single camera slots fill first, and the dynamic grid takes everyone else ([StreamYard layouts][sy-layouts]).
- You cannot assign a person to a slot ("Not yet"). Hosts can only drag and drop people to swap positions ([StreamYard layouts][sy-layouts]).
- The setting **"Shift videos up for comments/banners"** moves people out of the way of banners. It does not work in custom layouts, where "parts of your layout may be covered by the comment or banner" ([StreamYard layouts][sy-layouts]).
- Camera shapes are rectangle, square and circle, with a rounded-corner toggle. Only hosts can change them ([SY camera shape][sy-shape]).
- In MARS (portrait and landscape at once), slots are placed separately for each orientation, with a "Sync Layout" button. The tip for portrait is to make cameras larger "so nothing important is cut off" ([StreamYard layouts][sy-layouts]).

### Riverside
- Studio layouts: picture-in-picture, a 2/3 and 1/3 split, grid, full-screen active speaker, and pin yourself larger ([Riverside studio layouts][rv-uni]).
- **Grid fill** "shows all participants equally, with each video filling its frame" (up to 100 people). **Grid fit** shows each video uncropped (up to 9 people). **Split screen** puts one speaker large next to a narrower one. All three are disabled while a screen is shared ([Riverside layouts, search excerpt][rv-host]).
- Editor: "Fill" zooms, crops and centres each frame, while "Fit" shows the full 16:9 ([Riverside fit/fill][rv-fitfill]). One-click auto-crop centres and scales a speaker's face to fill the tile ([Riverside crop][rv-crop]).
- Smart layouts cut to whoever is speaking and fall back to a grid during crosstalk ([Riverside editor tips][rv-smart]).

### Restream Studio
- Horizontal presets: Spotlight, Showtime, Contain (two feeds on a background), Cover (feeds "fill in the entire screen without any background"), Half Screen (three people, key speaker on the left), Picture-in-Picture and Thumbnails. Hosts drag and drop feeds to swap them ([Restream horizontal][rs-horiz]).
- The vertical set is the same idea in 9:16. Half Screen there is "a three-person view" with an adjustable ratio ([Restream vertical][rs-vert]).
- Customisation per source covers size, **ratio**, Fixed or Free Move position, and corner radius. It is saved per scene ([Restream customise][rs-custom]).
- Captions are fixed as a lower third ([Restream search excerpt][rs-graphics]).

### Others
- **Google Meet**: Auto (dynamic) crops background into "portrait tiles" so more faces fit. Tiled (legacy) keeps a fixed grid that uses space "less efficiently" but crops no one. Each person can choose "Show my full video". Auto framing re-centres people ([Meet dynamic layouts][meet]).
- **Zoom**: gallery tiles are forced to 16:9 with black bars. A developer asked for the bars to be removed because "no other ratio is usable in gallery view" ([Zoom dev forum][zoom-bars]). Users also ask how to remove the blank space between tiles ([Zoom community][zoom-large]).
- **Mux** added a Crop layout because Gallery "is wasteful in sessions with a low number of participants". Crop trims edges on the fly to use the whole frame and is "most beneficial" with 2 or 3 people ([Mux][mux]).
- **Daily VCS**: by default cameras use `fill` (crop to cover the tile) and screen shares use `fit` ([Daily layout config][daily]).
- **VDO.Ninja**: `&cover` crops videos to fill so there are no gaps ([cover][vdo-cover]). `&rows` sets rows per guest count, and a negative value centres an incomplete row ([rows][vdo-rows]). `&portrait` and `&square` tune the mixer for those shapes, and `&activespeaker` hides guests who are not talking ([mixer params][vdo-mix]).
- **LiveKit components**: grid presets (1x1, 2x1 landscape, 1x2 portrait, 2x2 and up) are chosen from the tile count and the container size ([LiveKit grid][lk-grid]).
- **Ecamm Live**: guests are assigned to Guest 1–10 placeholders inside each scene, and "Ecamm remembers" the slot after a reconnect ([Ecamm placeholders][ecamm-ph]). Selecting several sources builds a split screen automatically ([Ecamm Skype guide][ecamm-split]).
- **Twitch Guest Star** (third-party guides, not official): either one Group browser source with an auto grid (tiled at equal size, or a horizontal or vertical bar) or one source per slot that the streamer places by hand ([guide][gs-guide], [API wiki][gs-api]).
- **Streamlabs**: Collab Cam relies on overlay themes that have built-in guest frames ([Collab Cam][sl-cc]). In Talk Studio, adding sources adds layout choices ([Talk Studio][sl-ts]).
- **vMix**: Multi View holds up to 10 layers with position, border and crop. Guests are placed by hand, often cropped into holes in a graphic ([vMix multiview][vmix], [vMix forum][vmix-forum]).
- **Descript Rooms** (SquadCast's successor): gallery or speaker view, pinning, and a 16:9 or 1:1 toggle ([Descript guest guide][descript]).
- **Kick** has no native multi-guest layout. Its multiview is a viewer feature that shows up to 4 streams ([Kick events hub][kick]).

## 3. What creators complain about and ask for

- **Empty space and black bars.** Zoom's forced 16:9 bars ([Zoom dev forum][zoom-bars]) and blank gaps ([Zoom community][zoom-large]). Mux built a whole layout because Gallery wastes space with 2–3 people ([Mux][mux]). This is the same complaint the Cue owner has.
- **Layouts too rigid.** "Layout options are a little bit too limited. We usually have to use another tool (OBS) to rearrange layout" ([SpotSaaS StreamYard reviews][spotsaas]).
- **Choosing who sits where.** StreamYard still can't assign a person to a slot ([StreamYard layouts][sy-layouts]). Ecamm's answer is placeholders that survive reconnects ([Ecamm placeholders][ecamm-ph]). A Descript request asks to rearrange speaker order in automatic multicam ([Descript feedback][descript-order]). vMix guests drop out of a layout after they reconnect ([vMix forum][vmix-forum]).
- **Cropped heads and over-cropping.** Meet offers "Show my full video" and warns that people who move "can be cropped out of view" ([Meet][meet]). Riverside added a per-speaker crop and auto-crop ([Riverside crop][rv-crop]).
- **Text covering faces.** ON24 warns that lower-third banners can cover the speaker's face ([search excerpt][on24]). StreamYard's banner shift does not work in custom layouts ([StreamYard layouts][sy-layouts]). Restream captions are a fixed lower third ([Restream][rs-graphics]).
- **Featured or active speaker.** Asked for in every product: Riverside's pin and active speaker ([Riverside][rv-uni]), Restream Half Screen ([Restream][rs-horiz]), VDO.Ninja `&activespeaker` ([VDO][vdo-mix]), Riverside's smart layouts ([Riverside][rv-smart]).
- **Vertical (9:16).** One guide says a three-band vertical split "almost never works on a phone. Every face is too small" ([cut.pro][cutpro]). StreamYard advises bigger cameras in portrait ([StreamYard layouts][sy-layouts]). Restream exposes a ratio control for vertical Half Screen ([Restream vertical][rs-vert]).

## 4. Facts for safe areas

- EBU R95 defines an action-safe and a graphics-safe area for 16:9. The commonly quoted margins are 3.5% and 5% ([EBU R95][ebu], [Netflix titles][netflix]).
- On 9:16 social video, the platform UI covers roughly the top 130–290 px and the bottom 310–670 px of a 1080x1920 frame. Sources disagree, so these are vendor estimates, not official figures ([vertical safe zones][vsafe], [TikTok safe zone][tsafe]).

## 5. The geometry: why 3 in a row beats 2 + 1

Worked on a 1920x1080 canvas with a 24 px margin and 16 px gaps (usable box 1872x1032), with crop-to-fill and tile shapes allowed between 4:5 and 16:9:

| People | Today (fixed 16:9) | Best arrangement | Tile size | Face height gain |
|---|---|---|---|---|
| 2 | 2 x (about 900x508) | 1 row of 2 | 928x1032 | about 2x |
| 3 | 2 + 1, 508 tall | 1 row of 3 | 613x767 | about 1.5x, and no lone tile |
| 4 | 2x2 | 2x2 | 928x508 | same |
| 5 | 3 + 2 centred, small | 3 + 2, bottom row widened | 613x508 and 928x508 | about 1.5x |

- Face size is set by tile height once tiles crop to fill. Widening the short last row to share the full width keeps every face the same size and removes empty corners (my calculation, consistent with Mux's "use the full frame" reasoning [Mux][mux]).
- A 4:5 floor keeps a centred single person in frame. Meet's portrait tiles make the same trade ([Meet][meet]).

## Recommendation for Cue

**Default:** the "Everyone on stage" grid uses **Auto grid**, with **Fill** on cameras, **Fit** on screen shares and media (Daily's defaults [Daily][daily]), a 24 px outer margin, 16 px gaps, and a 12 px corner radius at 1080p. All of these scale with the canvas. "Edge to edge" (0 margin, 0 gap, 0 radius) is a single toggle, like VDO.Ninja `&cover` ([VDO][vdo-cover]).

**Auto grid rule (any box, any aspect):**
1. Start with the people box: the layer rect minus any reserved bands (see Overlays below).
2. For each row count r = 1..N, split N people across r rows as evenly as possible, with fuller rows on top. All tiles share one height.
3. Each tile's width is its share of the row. In Fill, clamp the tile aspect to between 4:5 and 16:9. In Fit, use the source aspect. Centre whatever space is left over.
4. Score each option by tile height (face size). Take the best, unless another option is within 20% and fills at least 85% of the box while the best does not. In that case take the fuller one.
5. In a short last row, widen tiles to share the full width up to 16:9. Never leave one tile alone in a row while a single-row option scores within 20%.

**Resulting placements, 16:9 (box 1872x1032):**
- 1: one tile fills the box.
- 2: one row of 2, each tile about half width and full height.
- 3: one row of 3 (4:5 tiles). The spare band above and below holds the title and lower third.
- 4: 2x2.
- 5: 3 on top, 2 below (widened).
- 6: 3 + 3.
- 7: 4 + 3 (widened).
- 8: 4 + 4.
- 9–10: 5 + 4 or 5 + 5.
- 11 and up: 3 or more rows by the same rule. Above 12, show 11 tiles plus a "+N" tile.

**Resulting placements, 9:16 (box 1032x1200, after the top and bottom platform bands):**
- 1: full box.
- 2: stacked halves.
- 3: 2 on top, 1 wide below.
- 4: 2x2.
- 5: 2 + 2 + 1.
- 6: 2 + 2 + 2.
- 7–8: 3 + 2 + 2 or 3 + 3 + 2.
- 3 or more on a phone: suggest Spotlight instead ([cut.pro][cutpro]).

**Presets (each one is a rule applied to a box, not a fixed picture):**
- **Auto grid** (default): the rule above.
- **Solo**: one person (pinned, else active speaker) fills the box.
- **Framed solo**: one person at 80% scale on the brand background (like StreamYard's Cropped Solo [SY][sy-cropsolo]).
- **Split**: two people 50/50, or 60/40 when one is the host (like Riverside's 2/3 and 1/3 split [Riverside][rv-uni]).
- **Spotlight**: the featured person (pinned, else active speaker) takes 72% of the width. Everyone else stacks in a column on the right using the Auto grid rule. In 9:16, the featured person takes the top 65% and the others share a row below.
- **Row**: everyone in one row of equal Fill tiles at the bottom 40% of the canvas. The top stays free for a title, media or chat.
- **Screen + people**: the screen takes 75% of the width (Fit). People go in a right column with the Auto grid rule (like StreamYard's News layout [SY][sy-layouts]).
- **Screen + PiP**: the screen fills the canvas, with one person in an 18%-wide rounded or circle tile in a chosen corner.
- **Active speaker (auto)**: Solo on whoever is talking, with a 1.5 s hold. During crosstalk it returns to Auto grid (Riverside smart layouts [Riverside][rv-smart]).

**Who sits where:**
- Order: pinned host first, then guests in join order.
- Drag one tile onto another to swap them. The new order is saved on the scene.
- A Person layer is a named slot bound to a person, and it fills before the grid (StreamYard's slot priority [SY][sy-layouts]). The binding survives reconnects (Ecamm's placeholders [Ecamm][ecamm-ph]).
- Per person: Fill or Fit, a focal point for the crop (default centre, with "Auto-centre face" later, like Riverside's auto-crop [Riverside][rv-crop]), and "Show full video" (Meet's option [Meet][meet]).

**Name tags:**
- Bottom-left inside each tile, 12 px inset, height about 7% of the tile.
- Hidden automatically when a tile is under 240 px tall.
- They move with the tile, so they never land on a neighbour's face.

**Overlays never cover faces:**
- Each banner, lower third, ticker and chat bubble declares an edge band (bottom by default).
- While one is visible, the people box **shrinks by that band** and the grid re-lays itself out, with a 300 ms animation. This is StreamYard's "shift videos up", but it also works in custom layouts, which StreamYard's does not ([SY][sy-layouts]).
- Free-placed text layers that overlap the top 60% of a person tile (the face zone) get a red outline and a save warning, like StreamYard's hidden-element warning ([SY][sy-layouts]).
- 16:9 graphics stay inside a 5% graphics-safe margin ([EBU R95][ebu]).
- In 9:16, the top and bottom platform bands are reserved before any people are placed ([vertical safe zones][vsafe]).

[sy-layouts]: https://support.streamyard.com/hc/en-us/articles/13828085960724
[sy-aug25]: https://new.streamyard.com/date/2025/8
[sy-cropsolo]: https://streamyard.com/blog/how-to-use-the-cropped-solo-layout-in-streamyard
[sy-shape]: https://support.streamyard.com/hc/en-us/articles/31494244055188-How-to-Change-your-Camera-Shape
[rv-uni]: https://riverside.com/university-videos/studio-layouts
[rv-host]: https://support.riverside.com/hc/en-us/articles/22596801513373
[rv-fitfill]: https://support.riverside.com/hc/en-us/articles/21598177047069
[rv-crop]: https://support.riverside.com/hc/en-us/articles/22396050501149
[rv-smart]: https://gotranscript.com/public/riverside-editor-tips-smart-layouts-scenes-captions
[rs-horiz]: https://support.restream.io/en/articles/9140111-use-horizontal-layouts-in-studio
[rs-vert]: https://support.restream.io/en/articles/9167012-use-vertical-layouts-in-studio
[rs-custom]: https://support.restream.io/en/articles/10085860-customize-your-layouts-in-studio
[rs-graphics]: https://support.restream.io/en/articles/8540835-graphic-features-in-studio-2-0
[meet]: https://support.google.com/meet/answer/15929512
[zoom-bars]: https://devforum.zoom.us/t/black-bars-when-not-using-16-9-aspect-ratio/48904
[zoom-large]: https://community.zoom.com/meetings-2/how-to-make-gallery-view-videos-as-large-as-possible-47051
[mux]: https://www.mux.com/blog/maximize-the-real-estate-of-your-real-time-broadcasts-with-the-crop-layout
[daily]: https://docs.daily.co/reference/daily-js/types/daily-streaming-layout-config
[vdo-cover]: https://docs.vdo.ninja/advanced-settings/mixer-scene-parameters/cover
[vdo-rows]: https://docs.vdo.ninja/advanced-settings/design-parameters/and-rows
[vdo-mix]: https://docs.vdo.ninja/advanced-settings/mixer-scene-parameters
[lk-grid]: https://docs.livekit.io/reference/components/react/hook/usegridlayout/
[ecamm-ph]: https://events.ecamm.com/posts/guest-placeholders-your-new-interview-superpower
[ecamm-split]: https://support.ecamm.com/en/articles/3323963-remote-guests-via-skype
[gs-guide]: https://stream-rise.com/blog/twitch-guest-star-co-streaming-guide
[gs-api]: https://github-wiki-see.page/m/YoYoGames/GMEXT-Twitch/wiki/guest_star
[sl-cc]: https://streamlabs.com/content-hub/post/streamlabs-collab-cam-extends-support-for-up-to-11-guests
[sl-ts]: https://streamlabs.com/content-hub/post/talk-studio-getting-started
[vmix]: https://www.vmix.com/help24/InputSettingsMultiView.html
[vmix-forum]: https://forums.vmix.com/posts/m82310-Issues-with-VMix-Call-4-persons-layout
[descript]: https://help.descript.com/record/guest-guide
[descript-order]: https://feedback.descript.com/feature-requests/p/automatic-multicam-rearrange-speaker-order
[kick]: https://axeetech.com/kick-launches-events-hub-with-multiview-watch-four-streams-at-once-2026/
[spotsaas]: https://www.spotsaas.com/product/streamyard/reviews
[on24]: https://support.on24.com/hc/en-us/articles/21420749984539
[cutpro]: https://cut.pro/en/blog/enquadramento-podcast-duas-pessoas-2026
[ebu]: https://tech.ebu.ch/docs/r/r095.pdf
[netflix]: https://backlothelp.netflix.com/hc/en-us/articles/360034536253-Titles-Graphics-Requirements-Best-Practices
[vsafe]: https://wildandfreetools.com/blog/vertical-video-safe-zones-guide-2026/
[tsafe]: https://flixier.com/tools/safe-zones-for-social-media-videos/tiktok-safe-zone-overlay
