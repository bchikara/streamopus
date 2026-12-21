# UI overflow and clipping audit (2026-12-20)

Owner ask: find and fix every UI bug like the Ask Cue panel (a fixed panel inside the blurred app bar was 64 px tall)
and the "All recorded" pills (a chip row running past its card). Four kinds:

1. Overlays (menus, popovers, tooltips, sheets) clipped or misplaced because an ancestor has `backdrop-filter`,
   `transform`, `filter`, `contain` or `overflow: hidden`.
2. Chip, pill and button rows that run past their card (no `flex-wrap`, `min-w-0` or `truncate`).
3. Hover states that shift layout or show content cut off (tooltips off screen, hover menus clipped at card edges).
4. Labels wider than their button or pill at 390 px.

## How it was checked

- Static scan: every `backdrop-blur` and its `fixed` children; every `role="menu"` inside a file with an
  `overflow-*` class; flex rows that map chips or buttons without `flex-wrap`; `group-hover` reveals.
- Runtime: `e2e/support/overflow.ts` (`findOverflow`) measures the page as drawn: fixed elements trapped by a
  smaller containing-block ancestor (`trapped`), controls and overlays cut by the overflow ancestor that holds their
  containing block (`clipped`), overlays outside the viewport (`offscreen`), labels wider than their control
  (`text`), non-wrapping flex rows whose children run past the row (`row`), and sideways page scroll (`sideways`).
  An exploration script opened every menu-like button (aria-haspopup, collapsed aria-expanded, or a label such as
  More, Add, Filter, Share) and hovered every `.group` on each page at 1440x900, 1024x768 and 390x844, recording new
  issues and any size change on hover.
- Pages walked: landing, pricing, sign in, sign up (signed out); Today, Library, a take page, the editor, Publish
  (posts, comments), Tools, Setups, the scene editor, Settings, Schedule. Studio: see "Not verified" below.

## Findings

| # | Page | Element | Problem | Fix | Commit |
|---|---|---|---|---|---|
| 1 | Every app page, 390 px | App bar: wordmark, workspace switcher, Search | Logo + switcher + seven icons were 43 px wider than the bar; the switcher sat on top of the Search button | Phones show the red dot only (the word is sr-only, the link keeps "Cue home"); Talk to a person moves into the account menu below 1024 px (it was already there); right-hand gap 6 px on phones | 1a640a412 |
| 2 | Every app page, 1024 px | App bar: Setups link | With the workspace name, nav and Search label, "Setups" ran under Search (left group 20 px over) | Workspace name shows from 1280 px (xl), not 1024 px | 1a640a412 |
| 3 | Every app page, 768 px | App bar | Left group 7 px over its box, and would hit the icons when What's new shows | Talk to a person hidden below 1024 px, nav gap 10 px between 768 and 1023 px | 1a640a412 |
| 4 | Every app page, 390 px | Notifications, What's new, Getting started panels | Fixed sheets rendered inside the `backdrop-blur` app bar: the 65 px bar was their containing block and stacking context (same bug class as Ask Cue; looked right only because the bar sits at top 0) | Bar is solid white without blur below 640 px; blur kept from 640 px where these panels are absolute, not fixed | 88494cc66 |
| 5 | Scene editor, 390 and 1024 px | Toolbar | 18 controls in one 48 px row: at 390 px Add source, Save, Go live and Done were off screen; the setup title kept a 200 px minimum | Toolbar wraps to a second row (Figma/Canva do the same); the title may shrink on phones | 356fb7244 |
| 6 | Scene editor, 1024 px | Sources dock | With Properties open, Scenes (300 px) and Mixer (320 px) kept their width and Sources fell to 60 px: names gone, the Hide button cut by 28 px | Scenes and Mixer keep at most 32 % each | 356fb7244 |
| 7 | Scene editor > Add a source, 390 px | Source type tabs + search | Five tabs and a 220 px search in one row ran 28 px past the dialog; "Designs" was cut by the dialog's overflow:hidden | Row and tabs wrap; search is full width on phones, 220 px from 640 px | 356fb7244 |
| 8 | Studio host view, 390 px | Rehearse panel (top bar) | Absolute inside the studio top bar: its overflow:hidden cut the panel, and `right-0` under a button near the left edge put it 99 px off the screen (Start rehearsal half hidden) | Portalled (components/tape/Portal) and placed under the button, kept 12 px inside the screen | d97da7680 |
| 9 | Studio host view, 1440 px | Recording options > "What of E2E Test Host is recorded" chips | camera / screen / microphone chips in a non-wrapping row: microphone runs 13 px past the card (the "All recorded" pills bug) | Left to the record-selection builder (RecordSelection.tsx, CHIP_ROW/TOGGLE_CHIP), as briefed (the spec opens the studio by aria-haspopup, aria-expanded and tabs, so it may not reach this panel) | not in this branch |
| 10 | Presenter view | Slide deck switcher | A non-wrapping pill row of deck names (static scan); with several long names it runs off the screen | Scrolls inside its pill track; names do not wrap | 227aa4409 |
| 11 | Editor, 1440 px | Speed panel (timeline toolbar) | Absolute under the Speed button inside the editor's overflow:hidden main area: with the timeline toolbar low on the screen the panel was cut off at the bottom | Portalled and fixed under the button, or above it when there is no room below; scrolls inside if the screen is short | ee3873d2e |
| 12 | Green room > Need help? (How to connect), sheet width (owner report) | "Allow your camera and mic" browser picker | Chrome / Safari / Firefox / Edge / iPhone / Android in a pill-outlined `SEGMENTED` track with `flex-wrap`: "Android" wrapped onto a second row inside the rounded pill | `SEGMENTED` (components/tape/ui.ts) never wraps now: one line, scrolls sideways with faded edges (`.tape-seg` in globals.css, scroll-driven mask) and keeps the picked choice in view (components/tape/SegmentScroll.tsx, mounted once in RootProvider), as iOS's scrolling segmented control and YouTube's chip bar do. `flex-wrap` removed from all 16 `SEGMENTED` call sites that added it (voice, SSO, meeting policy, start section, clip player/captions/extras, exports, quote card, Add recordings, podcast feed email, thumbnail shape) | 2264a9156 |
| 13 | Presenter annotate toolbar | Draw tools pill | `rounded-full` track with `flex-wrap`: a second row inside a pill looks broken (same as 12); it holds popovers, so it cannot scroll | Wraps inside a 22 px rounded box instead of a pill | 2264a9156 |

`components/tape/Segments.tsx` (the side-panel segmented control) already never wraps inside a pill: when the
longest label does not fit it becomes an even grid in a rounded box (Figma's property panel). Left as is.

Checked and fine: Ask Cue panel (portalled in 581d684af), GlobalSearch and ⌘K (portalled), support chat
(portalled), the account and workspace menus, Library row menus, take page Tools menu, editor menus, Publish and
comments filters, Settings sections, pricing, landing, sign in and sign up. Pages at rest were measured at all three
widths; menus and hovers were opened at 390 px on every page and at all three widths in the scene editor (1440 and
1024 px menu runs on the other pages were cut short by the slow dev server; the spec repeats them at 1440 px). No page
scrolls sideways.

Not bugs (left as is):
- The Getting started count badge sits half outside its round button on purpose (a count badge, like the bell).
- Scene and layer rows in the scene editor reveal their action buttons on hover (`hidden group-hover:flex`): the name
  truncates a little more on hover. Same as Figma's layers panel and OBS; the row height does not change.
- Caption cue rows reveal their tools with `invisible group-hover:visible`, which keeps the space: no shift.

## Not verified / for the owner

- Studio host view: measured at 390 and 1440 px with every menu-like control opened (Rehearse, Go live, More, Invite,
  More options, Recording options, Record, People and the other panel tabs): findings 9 and 10 only. The Go live
  dialog's close button sits 4 px outside its row by design (`-mr-1`); the check allows negative margins. Not
  measured: meeting mode, the camera and mic device menus with real devices, and 1024 px (the dev server on this
  machine, load average 17-19 from other agents, took 6 minutes to compile the studio route).
- Scene editor on a phone: with the fixes above nothing is cut off, but Scenes, Sources and Mixer are three
  ~120 px columns side by side. A phone layout (stacked docks or tabs, or "open on a bigger screen") is a design call.
- Talk to a person is one tap deeper below 1024 px (account menu). The owner asked for "one click to a person on
  every screen"; on phones there was no room without dropping the logo word as well. Alternative: drop Search on
  phones instead (Library has its own search).
- Review page (`/review/[token]`) needs a review link and was not walked.

## Reusable check

`e2e/ui-overflow.spec.ts` walks the key pages at 390 and 1440 px, opens each page's menus (aria-haspopup or
collapsed aria-expanded buttons), the app bar's Ask Cue, notifications and account panels, the studio host view and its
menus and tabs, and the signed-out pages, and fails listing every issue `findOverflow` reports. Needs the seeded take
from `e2e/support/seed-content-engine.cjs` for the take page and editor (skipped without it). Mark an element whose
overflow is intended with `data-overflow-ok` and say why next to it.
