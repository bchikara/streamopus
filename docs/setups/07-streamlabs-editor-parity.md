# Setups 07: Streamlabs editor parity

Added 2026-11-11 at the owner's request: the Setups editor should be "the full thing like Streamlabs". Doc 06 already covers the concept (scenes of layers, transforms, filters, Studio Mode). This doc is the precise inventory of the Streamlabs Desktop editor workspace, with OBS Studio where it differs, so Cue can match it item by item. Widget strategy and themes are in 03 and 05 and are not repeated.

Sources: Streamlabs Desktop is open source, so most Streamlabs items below cite the exact file in [streamlabs/desktop][sl-repo] that defines the menu or label (checked 2026-11-11). OBS items cite the OBS KB or the OBS UI strings file [en-US.ini][obs-ini]. support.streamlabs.com blocks automated reads (HTTP 403), so the content-hub copies are cited instead.

## 1. Workspace layout

- **Default Streamlabs "Editor" tab:** the canvas ("Editor Display") on top, a "Mini Feed" (recent events) strip below it, and a bottom row of three: Scenes, Sources, Audio Mixer ([layout service][sl-layout-svc], [Default layout][sl-default]). Default split is roughly 50% canvas, 20% feed, 30% bottom row ([layout-data][sl-layout]).
- **Placeable elements** in the Layout Editor: Editor Display, Mini Feed, Audio Mixer, Scene Selector, Source Selector, Legacy Events, Stream Preview, Recording Preview, Website (any URL) ([layout-data][sl-layout]).
- **Eight layout shapes:** Default, Classic, Two Pane, Four by Four, Triplets, One Pane, One Pane (right), Pyramid ([layouts][sl-layouts]). Up to 6 slots each ([layout service][sl-layout-svc]).
- **Layout Editor flow:** Editor in the left nav, then Layout Editor; pick a shape, drag elements into slots, leave slots empty if wanted, Save Changes; resize by dragging section edges; "Add Tab" creates more named layouts, switched from the left nav or a dropdown ([Streamlabs][sl-layout-blog], [features post][sl-layout-blog2]).
- **Chat** lives outside the editor grid, in a collapsible right-hand "Live dock" with Multichat, pop-out to a new window, refresh, viewer count and a link to edit title and description ([LiveDock][sl-livedock]).
- **Footer:** Start Recording, Replay buffer, performance metrics (CPU, dropped frames) and the Go Live button ([StudioFooter][sl-footer]).
- **Studio Mode:** Editor menu, then Studio Mode; the edit scene is on the left, what viewers see on the right ([Streamlabs tips][sl-tips2]). OBS adds Quick Transitions and options to duplicate the scene or its sources so the live copy is not touched ([en-US.ini][obs-ini], [OBS overview][obs-overview]).
- **OBS differs:** free-floating Qt docks. Scenes, Sources, Audio Mixer and Scene Transitions all start docked at the bottom ([OBSBasic.ui][obs-ui]), plus a Controls dock. The Docks menu has Reset Docks, Lock Docks, Full-Height Docks and Custom Browser Docks (any URL as a dock) ([en-US.ini][obs-ini]). Its own strings file warns that resetting the UI hides extra docks ([en-US.ini][obs-ini]).
- **Dual output (Streamlabs):** a toggle at the top of the Sources panel adds a vertical canvas next to the horizontal one, each with its own source placement and per-canvas visibility ([Streamlabs][sl-dual]).

## 2. The "Add Source" flow

1. **Sources header +** ("Add a new Source to your Scene. Includes widgets.") opens the Source Showcase ([SourceSelector][sl-sources]).
2. **Showcase tabs:** All Sources, Media Categories, Widgets, Apps (only if installed), plus a search box with fuzzy matching on name and description ([showcase][sl-showcase], [grid][sl-grid]).
3. **All Sources sections:** Essentials (Game Capture, Video Capture, Media File, Alert Box, Chat Box, Game Pulse, Stream Label), then Widgets, then Apps ([grid][sl-grid]).
4. **Media Categories groups** ([grid][sl-grid], [source data][sl-srcdata]):
   - *Capture Sources:* Game Capture, Display Capture, Window Capture, Screen Capture (Windows), macOS Screen Capture, Browser Source, NDI source, OpenVR Capture, LIV Client Capture, Spout2 capture, Reactive Source, OvrStream.
   - *Video and Audio:* Video Capture (Camera / Capture Card), Audio Input Capture (mic), Audio Output Capture (desktop audio), Application Audio, Blackmagic Device, JACK Input Client, Collab Cam (remote guest).
   - *Media:* Image, Image Slide Show, Media File, VLC Source, Color Block, Text (GDI+ or FreeType 2), Scene (shown only when there are 2+ scenes), Stream Label, Instant Replay, Twitch Soundtrack, Custom Icon.
5. **Widgets tab groups:** Essentials, Interactive, Goals, Flair; requires login ("You must be logged in to use Widgets") ([grid][sl-grid]). List in §7.
6. **Selecting a type** shows a demo image or looping video (light and dark variants), a description, and a "Supports:" list, e.g. Video Capture: "Built in webcam, Logitech webcam, Capture cards (Elgato, Avermedia, BlackMagic)". Footer button: "Add Source" ([showcase][sl-showcase], [source data][sl-srcdata]).
7. **Add existing vs new:** if that type already exists anywhere in the collection, the next window lists those sources under "Add Existing Source" (marked "Recommended" for widgets) with an "Add a new source instead" switch; otherwise it asks for a name ("Please enter the name of the source"). Nested scenes can only be added as existing. Adding a scene that contains the current one is blocked ([AddSource][sl-addsrc]).
8. **Then properties:** a new video source opens its Properties window; a new audio-only source opens Advanced Audio settings instead ([AddSource][sl-addsrc]). OBS has the same "Create new / Add existing" step in one dialog ([OBS sources guide][obs-sources]).

### Properties by type (OBS plugins; Streamlabs uses the same ones)

- **Video Capture Device:** Device, Deactivate, Configure Video, Configure Crossbar, Deactivate when not showing, Resolution/FPS Type, Resolution, FPS, Video Format, Color Space, Color Range, Buffering, Flip Vertically, Apply rotation data, Audio Output Mode, Use custom audio device, Audio Device ([OBS KB][obs-video]).
- **Display Capture:** Display, Show Cursor, Crop (macOS) ([OBS KB][obs-display]). macOS 13+ uses macOS Screen Capture (display, window or app, with audio) ([sources guide][obs-sources]).
- **Window Capture:** Window, Capture Method (Automatic, BitBlt, Windows Graphics Capture), Window Match Priority, Capture Cursor, Multi-Adapter Compatibility, Client Area; macOS: show empty-named windows, show window shadow ([OBS KB][obs-window]).
- **Game Capture (Windows):** mode (any fullscreen app, specific window, foreground window by hotkey), SLI/Crossfire mode, Allow Transparency, Limit capture framerate, Capture Cursor, anti-cheat compatibility hook, Capture third-party overlays ([OBS KB][obs-game], [overview of modes][obs-sources]).
- **Audio Input / Output Capture:** Device, plus Use Device Timestamps; everything else (volume, mono, sync offset, monitoring, tracks) is in Advanced Audio ([advanced audio][sl-advaudio]).
- **Browser Source:** Local file, URL, Width (800), Height (600), Use custom frame rate, FPS, Custom CSS (transparent background by default), Shutdown source when not visible, Refresh when scene becomes active, Page permissions, Refresh cache of current page ([OBS KB][obs-browser]). Right-click adds "Interact" ([OBS context menu][obs-ctx], [Streamlabs EditMenu][sl-editmenu]).
- **Image:** Image File, Unload image when not showing, Apply alpha in linear space; Streamlabs lists png, jpg, jpeg, gif, tga, bmp ([OBS KB][obs-image], [source data][sl-srcdata]).
- **Image Slide Show:** Visibility Behaviour, Slide Mode (auto or manual by hotkey), Transition, Time Between Slides (8000 ms), Transition Speed (700 ms), Loop, Hide when done, Randomize, plus the file and folder list ([OBS KB][obs-image]).
- **Media Source:** Local File, Loop, Restart when active, Hardware decoding, Show nothing when playback ends, Close file when inactive, Speed (1–200%), YUV Color Range, Apply alpha in linear space ([OBS KB][obs-media]). VLC Source adds a playlist with shuffle ([OBS KB][obs-media]).
- **Text (GDI+):** Font, Read from file, Text, Antialiasing, Text Transform (case), Vertical, Color, Opacity, Gradient (colour, opacity), Background colour and opacity, Alignment, Vertical alignment, Outline, Chatlog mode and line limit, Custom text extents (width, height, wrap) ([OBS KB][obs-text]). FreeType 2 is smaller: two colours, outline, drop shadow, word wrap ([OBS KB][obs-text]).
- **Color:** colour (Hex, RGBA, HSV), width, height ([source data][sl-srcdata], [sources guide][obs-sources]).
- **Scene (nested):** no properties; it is a reference, so edits to the inner scene show everywhere ([AddSource][sl-addsrc]).
- **Folder vs Group:** a Streamlabs folder only organises the list (move or hide together); "Group into Scene" turns selected items into a nested scene; OBS has true groups with their own transform ([GroupMenu][sl-group], [en-US.ini][obs-ini]).

## 3. Sources list behaviours

- **Row icons:** selective-recording state, lock/unlock, eye (Hide/Unhide); header buttons: add source, Toggle Selective Recording, add folder ("Add a Group so you can move multiple Sources at the same time"), plus remove and properties ([SourceSelector][sl-sources]).
- **Double-click** a row opens Properties. Drag rows to reorder or to move into folders. Ctrl-click to multi-select, then the folder icon groups them ([SourceSelector][sl-sources], [Elgato guide][elgato-overlays]).
- **Right-click menu** (Streamlabs, [EditMenu][sl-editmenu]): Copy, Paste (Reference), Paste (Duplicate), Select All, Invert Selection, Transform ▸, Group ▸, Scale Filtering ▸, Blending Mode ▸, Blending Method ▸, Deinterlacing ▸ (video sources), Hide/Show, Hide or Show on Stream, Hide or Show on Recording, Export Widget (widgets), Rename, Remove, Interact (browser), Filters (n) ▸, Properties, Lock Sources / Unlock Sources (all scenes), Projector ▸, Performance Mode, Undo/Redo (named, e.g. "Undo Move").
- **Transform ▸:** Edit Transform, Reset Transform, Stretch to Screen, Fit to Screen, Center on Screen, Center Horizontal, Center Vertical, Flip Vertical, Flip Horizontal, Rotate 90 Degrees CW, Rotate 90 Degrees CCW, Rotate 180 Degrees ([transform menu][sl-transform]). OBS adds Copy Transform and Paste Transform ([en-US.ini][obs-ini]).
- **Edit Transform window:** Position, Size, Rotation, Crop (left, right, top, bottom), Reset, rotate buttons ([EditTransform][sl-edittransform]). OBS adds Alignment (9 anchors), Bounds Type (Fit, Cover, Fill Width, Fill Height, Stretch, Maximum size only), Bounds Alignment and Crop Bounds ([en-US.ini][obs-ini]).
- **Group ▸:** Group into Folder, Ungroup Folder, Group into Scene, Ungroup Scene ([GroupMenu][sl-group]).
- **Filters ▸:** Edit Filters, Copy Filters, Paste Filters ([FiltersMenu][sl-filters]).
- **Blending Mode ▸:** Normal, Additive, Subtract, Screen, Multiply, Lighten, Darken ([BlendingModeMenu][sl-blend]). **Scale Filtering ▸:** Disable, Point, Bicubic, Bilinear, Lanczos, Area ([ScaleFilteringMenu][sl-scale]).
- **Projector ▸:** Source, Output, Stream Output and Recording Output projectors (full-screen or windowed) ([ProjectorMenu][sl-projector]).
- **Selective Recording:** each item can be stream-only, recording-only or both ([SourceSelector][sl-sources], [Streamlabs][sl-selrec]).
- **OBS-only extras:** Order ▸ (Move Up, Down, to Top, to Bottom), per-source Show and Hide transitions, Resize output to source size, Screenshot source, row background colour, Hide in Mixer ([OBS context menu][obs-ctx], [en-US.ini][obs-ini]).
- **Undo:** every edit is a named command (move, resize, crop, rotate, flip, nudge, reorder, rename, hide, filters, blending, audio settings) ([editor commands][sl-cmds]).

## 4. Scenes list behaviours

- **Header:** add scene, edit transitions, automations; collection dropdown with "Your Scene Collections" and "Manage Scene Collections" ([SceneSelector][sl-scenes]).
- **Right-click:** Duplicate, Rename, Remove (asks to confirm; the last scene cannot be removed), Filters, Create Scene Projector ([SceneSelector][sl-scenes]). Rows drag to reorder.
- **No thumbnails** in Streamlabs: it is a plain list ([SceneSelector][sl-scenes]). OBS offers a list or a Grid Mode, also text only ([en-US.ini][obs-ini]).
- **Scene collections** hold scenes, sources and global audio sources, not output settings; OBS imports Streamlabs collections ([OBS KB][obs-collections]). Streamlabs ties widget themes to a collection (doc 05).
- **Hotkeys:** per scene "switch to" and per source show/hide, set in Settings > Hotkeys ([Hotkeys][sl-hotkeys], [OBS overview][obs-overview]).
- Names are global in OBS: a scene cannot share a name with a source ([OBS overview][obs-overview]).

## 5. Canvas behaviours

- **Select and move:** click selects (red box), drag moves, drag handles resize; arrow keys nudge one pixel ([OBS sources guide][obs-sources], [Streamlabs tips][sl-tips2]).
- **Crop:** hold Alt (Option) and drag a handle; edges turn green ([OBS sources guide][obs-sources], [Streamlabs tips][sl-tips2]).
- **Shortcuts (OBS):** Ctrl+E Edit Transform, Ctrl+R reset, Ctrl+F fit, Ctrl+S stretch, Ctrl+D centre ([OBS sources guide][obs-sources]).
- **Snapping settings:** on/off, Snap Sensitivity, snap to screen edges, to other sources, to horizontal and vertical centre; hold Ctrl to bypass while dragging ([Streamlabs DragHandler][sl-drag], [en-US.ini][obs-ini]). OBS also has "Show pixel alignment guides" (distance to edges) and overflow display options ([en-US.ini][obs-ini]).
- **Right-click on the canvas** opens the same item menu as the list ([EditMenu][sl-editmenu]); OBS adds Enable Preview, Lock Preview, Preview Scaling and preview projectors ([OBS context menu][obs-ctx]).
- **Zoom:** OBS has Zoom In, Zoom Out, Reset Zoom and space-drag panning (added in 31.1) ([en-US.ini][obs-ini], [31.1 notes][obs-311]). Streamlabs has no canvas zoom (no such command in [editor commands][sl-cmds]).
- **Safe areas:** OBS draws EBU R 95 safe areas only in Multiview; users still ask for them in the main preview and for 9:16 guides on a 16:9 canvas ([en-US.ini][obs-ini], [OBS forum][obs-safe]).

## 6. Audio mixer

- **Per source:** name, live level meter, volume slider, mute (speaker icon), cog for its menu (Filters, Properties, Hide) ([MixerItem][sl-mixeritem], [Mixer][sl-mixer]). Mixer right-click has "Unhide All" ([Mixer][sl-mixer]).
- **Meter:** green, yellow and red zones, plus a peak-hold marker (loudest in the last 20 seconds) ([OBS mixer guide][obs-mixer]).
- **Advanced Audio** (cog in the mixer header): per source mute, volume, show or hide in mixer, stream track and recording tracks, Sync Offset (ms), Downmix to Mono, Audio Monitoring (off, monitor only, monitor and output), Test Audio; global streaming track, Twitch VOD track and muted notifications ([source settings][sl-advaudio], [global settings][sl-advaudio-g]).
- **Audio filters:** Gain, Noise Suppression, Noise Gate and more, same filter window as video ([OBS overview][obs-overview]).

## 7. Streamlabs widgets (one line each, from [widget data][sl-widgetdata])

- **Alert Box:** on-screen thanks for follows, subs, tips and more (Essentials).
- **Chat Box:** chat on stream, with sound for new chats (Essentials).
- **Event List:** recent follows, subs, tips (Essentials).
- **Viewer Count:** live viewers per platform (Essentials).
- **Game Pulse:** alerts that react to in-game events (Essentials).
- **Stream Label:** text such as follower count or latest tip ([source data][sl-srcdata]).
- **Goals:** Tip, Follower (Subscription on YouTube), Sub (Member on YouTube), Bit, Charity, Super Chat.
- **Interactive:** The Jar (catches bits, tips, subs), Stream Boss, Spin Wheel, Media Share (viewers tip to play videos), Poll, Emote Wall, Chat Highlight.
- **Flair:** Credits (end roll), Sponsor Banner (rotating media), Tip Ticker, Custom Widget (HTML, CSS, JS).
- Retired: Subscriber Goal, Game Widget, Supporter Goal, Stars Goal ([grid][sl-grid]).

## 8. Top complaints about the Streamlabs and OBS editor

- **Heavy on the PC:** about 1.2 GB RAM vs 232 MB for OBS in one 2025 test; "too bloated, way too CPU heavy" ([Tech Insider][techinsider], [Capterra][capterra]).
- **Alt-crop is hard to find and hit:** handles are tiny, and crop stops working with bounding boxes or after Fit to Screen ([OBS forum][obs-crop], [OBS forum][obs-fit]).
- **Groups break selection** of their children on the canvas ([OBS forum][obs-group]).
- **No safe-area or vertical guides** in the main preview ([OBS forum][obs-safe]).
- **Dock layouts get lost** and reset confusingly ([en-US.ini][obs-ini]); Streamlabs layouts are fixed slot grids.
- **Paywalls, setup friction, late alerts, browser-source CPU:** see doc 03 §3.

What to do better in a browser: no install and low local CPU (render on the server), big crop handles and a visible Crop mode instead of a hidden Alt, click-through selection into groups, safe-area and 9:16 guides, scene thumbnails, and layouts that survive.

## Parity checklist for Cue

Mapping: Video Capture → `getUserMedia` (deviceId, resolution, frame rate; no vendor dialogs). Display, Window and Game Capture → one "Screen share" source via `getDisplayMedia`, where the browser's picker chooses screen, window or tab and the page can only hint ([MDN][mdn-gdm]). Audio Output Capture → tab audio, or system audio where the browser offers it, never guaranteed ([MDN][mdn-gdm]). Remote guests replace Collab Cam.

**Must for v1**
- [ ] Workspace: canvas on top; Scenes, Sources (layers) and Mixer below; resizable panes saved per user.
- [ ] Add Source catalogue with tabs (All, Media, Widgets), search, and a detail pane (preview image, description, "Supports" list).
- [ ] Types: Camera, Screen share, Audio input (mic), Image, Video file, Text, Colour, Person/Guest, Dynamic grid, Scene (nested).
- [ ] "Add existing vs new" step, so one source can be reused across scenes; then open its properties.
- [ ] Properties per type: camera (device, resolution, fps, mirror); screen (re-pick, cursor hint, with audio); image and video (file, loop, restart when shown, end behaviour, speed); text (font, size, colour, background, alignment, outline or shadow, wrap width).
- [ ] Layer list: drag reorder, eye, lock, double-click for properties, multi-select, folders.
- [ ] Layer right-click: Copy, Paste (reference or duplicate), Rename, Remove, Properties, Filters, Transform submenu (Edit Transform, Reset, Fit, Stretch, Center, Center H, Center V, Flip H, Flip V, Rotate 90 CW, CCW, 180).
- [ ] Edit Transform panel: position, size, rotation, crop, alignment anchor, bounds (Fit, Cover, Stretch).
- [ ] Canvas: click select, handles, arrow-key nudge (Shift for 10 px), Alt-crop plus a visible Crop button, snapping (edges, centre, other layers, sensitivity, Ctrl to bypass), right-click same menu.
- [ ] Scenes: add, duplicate, rename, remove with confirm, drag reorder, thumbnails.
- [ ] Mixer: meter, volume, mute per audio layer; named undo and redo for every edit.

**Next**
- [ ] Studio Mode (preview and program, Transition button) and scene hotkeys.
- [ ] Image Slide Show, Browser Source (URL, size, custom CSS, refresh, Interact), tab audio.
- [ ] Advanced audio: sync offset, mono, monitoring, stream-only vs recording-only.
- [ ] Filters and Copy/Paste Filters; blending modes; scale filtering.
- [ ] Safe areas and 9:16 guides; zoom and pan; pixel distance guides.
- [ ] Widgets in the catalogue (alert box, chat box, event list, goals, stream label), per doc 03.
- [ ] Selective recording per layer; projector (pop-out program window).

**Later**
- [ ] Layout editor for the workspace (choose panes and arrangement, several saved tabs, a Website pane).
- [ ] Dual output: a vertical canvas with per-canvas placement and visibility.
- [ ] Interactive widgets (jar, spin wheel, poll, emote wall, credits) and custom HTML widgets.
- [ ] Per-layer show and hide transitions, Copy and Paste Transform, export and import of scene collections.

[sl-repo]: https://github.com/streamlabs/desktop
[sl-layout]: https://github.com/streamlabs/desktop/blob/master/app/services/layout/layout-data.ts
[sl-layout-svc]: https://github.com/streamlabs/desktop/blob/master/app/services/layout/index.ts
[sl-default]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/layouts/Default.tsx
[sl-layouts]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/layouts/index.ts
[sl-layout-blog]: https://streamlabs.com/content-hub/post/personalize-streamlabs-desktop-with-the-new-layout-editor
[sl-layout-blog2]: https://streamlabs.com/content-hub/post/new-layout-editor-features-are-live
[sl-livedock]: https://github.com/streamlabs/desktop/blob/master/app/components-react/root/LiveDock.tsx
[sl-footer]: https://github.com/streamlabs/desktop/blob/master/app/components-react/root/StudioFooter.tsx
[sl-tips2]: https://streamlabs.com/content-hub/post/streamlabs-desktop-tips-and-tricks-part-2
[sl-dual]: https://streamlabs.com/multistream/dual-output
[sl-showcase]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/source-showcase/index.tsx
[sl-grid]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/source-showcase/SourceGrid.tsx
[sl-srcdata]: https://github.com/streamlabs/desktop/blob/master/app/services/sources/sources-data.ts
[sl-widgetdata]: https://github.com/streamlabs/desktop/blob/master/app/services/widgets/widgets-data.ts
[sl-addsrc]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/AddSource.tsx
[sl-sources]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/elements/SourceSelector.tsx
[sl-scenes]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/elements/SceneSelector.tsx
[sl-editmenu]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/EditMenu.ts
[sl-transform]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/SourceTransformMenu.ts
[sl-group]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/GroupMenu.ts
[sl-filters]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/FiltersMenu.ts
[sl-blend]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/BlendingModeMenu.ts
[sl-scale]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/ScaleFilteringMenu.ts
[sl-projector]: https://github.com/streamlabs/desktop/blob/master/app/util/menus/ProjectorMenu.ts
[sl-edittransform]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/EditTransform.tsx
[sl-cmds]: https://github.com/streamlabs/desktop/tree/master/app/services/editor-commands/commands
[sl-drag]: https://github.com/streamlabs/desktop/blob/master/app/util/DragHandler.ts
[sl-mixer]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/elements/Mixer.tsx
[sl-mixeritem]: https://github.com/streamlabs/desktop/blob/master/app/components-react/editor/elements/mixer/MixerItem.tsx
[sl-advaudio]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/advanced-audio/SourceSettings.tsx
[sl-advaudio-g]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/advanced-audio/GlobalSettings.tsx
[sl-hotkeys]: https://github.com/streamlabs/desktop/blob/master/app/components-react/windows/settings/Hotkeys.tsx
[sl-selrec]: https://support.streamlabs.com/hc/en-us/articles/4413174869915-Selective-Recording-in-Streamlabs-Desktop
[elgato-overlays]: https://help.elgato.com/hc/en-us/articles/10521404183053-Adding-Overlays-into-Streamlabs-Desktop
[obs-ini]: https://github.com/obsproject/obs-studio/blob/master/frontend/data/locale/en-US.ini
[obs-ui]: https://github.com/obsproject/obs-studio/blob/master/frontend/forms/OBSBasic.ui
[obs-ctx]: https://github.com/obsproject/obs-studio/blob/master/frontend/widgets/OBSBasic_SceneItems.cpp
[obs-overview]: https://obsproject.com/kb/OBS-studio-overview
[obs-sources]: https://obsproject.com/kb/sources-guide
[obs-video]: https://obsproject.com/kb/video-capture-sources
[obs-display]: https://obsproject.com/kb/display-capture-sources
[obs-window]: https://obsproject.com/kb/window-capture-sources
[obs-game]: https://obsproject.com/kb/game-capture-source
[obs-browser]: https://obsproject.com/kb/browser-source
[obs-image]: https://obsproject.com/kb/image-sources
[obs-media]: https://obsproject.com/kb/media-sources
[obs-text]: https://obsproject.com/kb/text-sources
[obs-mixer]: https://obsproject.com/kb/audio-mixer-guide
[obs-collections]: https://obsproject.com/kb/scene-collections
[obs-311]: https://ubuntuhandbook.org/index.php/2025/07/obs-studio-31-1-0-released-with-multitrack-video-for-linux-macos/
[obs-safe]: https://obsproject.com/forum/threads/is-it-possible-to-display-9-16-safe-areas-in-the-16-9-preview.168748
[obs-crop]: https://obsproject.com/forum/threads/alt-cropping-not-working-for-me.46997/
[obs-fit]: https://obsproject.com/forum/threads/window-capture-inability-to-crop-after-fit-to-screen.67966
[obs-group]: https://obsproject.com/forum/threads/selection-of-sources-after-grouping-help-wanted.165785
[techinsider]: https://www.tech-insider.org/streamlabs-vs-obs-vs-xsplit-2026/
[capterra]: https://www.capterra.com/p/228751/Streamlabs/reviews
[mdn-gdm]: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia
