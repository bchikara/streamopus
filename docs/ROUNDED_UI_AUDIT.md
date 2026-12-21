# Rounded UI audit: pills, chips, cards and their hover states (2026-12-20)

Owner report: "wherever there is a rounded border thing there are issues in the app, either with the chip or the
hover state". Follows docs/UI_OVERFLOW_AUDIT.md (branch `ui-overflow-audit`), which fixed `SEGMENTED` wrapping.

Pattern adopted (design-inspiration): Linear's lists and Material 3 chips paint hover and selected as a layer
clipped to the control's own shape, and never change the border width; macOS and iOS segmented controls keep focus
inside the track; GitHub and Gmail chips are one fixed height, one line, with the x inside the pill. So: a hover
never changes geometry, a fill never pokes past a rounded corner, and focus inside a clipping or scrolling box is
drawn inside the control.

## How it was checked

- Machine load was 35 to 48 during the work (over the brief's limit of 20), so no dev server ran. Static scan of
  frontend/components and app for: divided lists in a rounded border without `overflow-hidden`; hand-written pill
  tracks (`rounded-full border p-0.5/p-1` around choices); `hover:scale`/`hover:translate`; conditional border
  widths (`active ? 'border-[1.5px]' : ''`); rounded buttons with no focus style; removable chips (label + x);
  name pills on video tiles; `flex-wrap` on `SEGMENTED`.
- Runtime checks added for the merge agent (e2e/support/roundedState.ts, re-exported from
  e2e/support/overflow.ts, run by e2e/ui-overflow.spec.ts):
  - `spill`: hovers each rounded control in view and finds fills with square corners painted into the corner of
    a rounded, outlined parent that does not clip (also checks fills already showing, such as a selected row).
  - `hover-shift`: compares layout boxes (offset*, so transforms do not count) of the control and its siblings
    before and after hover.
  - `shadow`: hard drop shadows cut by an overflow ancestor while the element is in view.
  - `focus-clipped`: tabs through the page and finds focus rings drawn outside a control and cut by an overflow
    ancestor.

## Findings

| # | Component | Problem | Fix |
|---|---|---|---|
| 1 | `LIST_CARD` (ui.ts, 207 uses in 93 files) and 26 hand-written divided lists (Studio shortcuts, Error recovery, Go live checks, Pad settings, green room readiness, Status, Developers, SAML certs, What's new admin, phone files, viewer recap, multitrack sync, stream report, Add recordings, imports, draft versions, asset list, meeting actions, mood questions, caption text and look, Picture panel, angle sync, shortcut list, timeline files, export files) | A row's hover or selected fill is a square box: in the first and last row its corners showed past the card's rounded outline (the most common "hover looks broken" case) | New `tape-list` class (app/globals.css): the first and last row, and a button, link or label that fills it, take the card's corner radius (`inherit`, zero specificity so a row with its own radius keeps it). Not `overflow-hidden`, which would cut row menus. Added to `LIST_CARD` and the 26 lists |
| 2 | `SEGMENT` (ui.ts, about 85 uses) | `SEGMENTED` became a scrolling track with faded edges in ui-overflow-audit, which clips anything outside its padding box: the 2 px outer focus ring was cut at the track edges and faded under the mask | `SEG_FOCUS`: ring drawn inside the pill, black on white, lime on the picked black one. Also `aria-selected` now picks (tabs) |
| 3 | 6 `SEGMENTED` call sites still with `flex-wrap` (Tools "Use it on", Repurpose "What to write", Publish when, Publish meta and composer fields, pack preview) | Choices wrapped onto a second row inside the pill (the owner's "Android" bug) | `flex-wrap` removed; the track scrolls |
| 4 | Hand-written pill tracks: Script access (prompter), Stage shows (stage header), Clean sound mode and compare, meeting Layout, Library and Assets List/Grid, scene editor Canvas, stream preview 16:9/9:16/1:1, seat framing | Eight one-off variants: different heights and padding, no hover fill on several (text colour only), no or old-theme (`ring-cue-lime`) focus, no white track on two | New shared `SEGMENTED_SM`, `SEGMENT_SM`, `SEGMENT_ICON` (ui.ts); all migrated |
| 5 | Visual effects > Blur levels | The picked level added a 1.5 px border the others lacked: the picked pill grew 3 px and the label moved (hover/selected that moves content) | Every level has a 1.5 px border, transparent unless picked; inset focus |
| 6 | Media player "Only me / Play to everyone" | No hover fill, no focus style | Hover fill and `SEG_FOCUS` |
| 7 | `TOGGLE_CHIP` (What's recorded) | No hover state at all (the off state's arbitrary variants overrode any plain `hover:`) | Off: black outline and grey fill on hover; on: dark grey on hover |
| 8 | `CHIP` (108 uses) | Could wrap inside the pill or run past it with a long label | One line, `max-w-full`, ellipsis |
| 9 | Removable chips: invite emails, blocked chat words, booking guests, webinar reminders, brand fonts | Five hand-written variants (grey or white fill, black or grey border, py-0.5 or py-1, x of 24 px); a long email ran past the pill on a phone | Shared `REMOVABLE_CHIP` + `CHIP_X` (x inside the pill, label truncates, 44 px x on touch) |
| 10 | Meeting gallery "X is presenting", meeting composite speaker name | Name pill with no width limit: a long name ran past the tile's rounded corner | `max-w` + truncate |
| 11 | Hard-coded buttons: Teleprompter "Write your script", Add destination Add/Cancel, Live panel Go live / End stream / Add key / remove destination | Hand-written lime, red and outline pills with no focus ring (and Add used a 1.5 px border where main buttons have 2 px) | `BTN_PRIMARY_SM`, `BTN_PRIMARY`, `BTN_DANGER`, `BTN_SECONDARY`; remove icon gets `FOCUS` and `TAP` |

## Checked and fine

- No hover that changes border width (searched `hover:border-2` and conditional widths; `CARD_PICK` and the guest
  dock keep a 2 px / 1.5 px border and change only its colour).
- No `hover:shadow` on cards inside clipping boxes (one, Add source, is an inset 1 px line).
- `Segments.tsx` (side panels) rounds each cell and draws the frame around them: no spill.
- Video tile name pill (`VideoTile.tsx`) and meeting tile pill already truncate (`truncate` sets overflow hidden,
  so the flex item may shrink).
- `MENU_ITEM` rows are inset and rounded inside `MENU`.

## Not changed (owner decisions or by design)

- Hover lifts that use transforms and so move nothing else: avatar stack in the editor (`PeopleHere`, Figma's
  pattern), emoji picker `hover:scale-110` (Slack's), EditBay close `hover:scale-105`. Say if these should go.
- `components/dark/AuthShell.tsx` has `hover:scale-[1.02]` but nothing imports it (dead, old theme).
- Clip presets (`ClipPresets.tsx`) and saved banners (`BannerLists.tsx`) are split pills (apply + x as two halves);
  they look intentional. They could move to `REMOVABLE_CHIP` with the name as a button if you prefer one look.
- `BookingSetup` setup choices are free-standing outlined pills that wrap as a group (like chips), not a track;
  long names now truncate.
- Not verified at runtime: the machine was too loaded to run a dev server. The new spec tests will list any spill,
  hover shift, cut shadow or cut focus ring left; the merge agent should run them.
