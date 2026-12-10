# Accessibility (WCAG 2.2 AA)

Tracker item: `prod-accessibility` (P1). First pass, 2026-11-25: all the non-studio screens. These are home (Today), Library (session page, Moments, Transcript), the editor, Setups and the scene editor, Go live and Invite sheets, Settings, sign in / sign up / password pages, the guest join page, and the landing, pricing, contact and legal pages.

The live studio (`components/studio/**`, `app/studio/**`, `contexts/ResilientStudioContext.tsx`, `lib/recording/**`) is **not** covered yet. It gets its own pass.

## Focus style rules

The shared styles are in `frontend/components/tape/ui.ts`. Use them; do not hand-write rings.

| Token | Where | Ring | Contrast |
|---|---|---|---|
| `FOCUS` | any control on white or grey `#F6F7F8` | 2px black outline, 2px outside | 21:1 on white, 19.6:1 on grey, 15.9:1 next to lime |
| `FOCUS_INSET` | rows inside menus and scrolling lists (an outer ring would be clipped) | 2px black outline, 2px inside | same |
| `FOCUS_DARK` | controls on dark video, scene and tile surfaces | 2px lime `#C7F000` outline | 15:1 on `#0A0A0A` |
| `INPUT` | text fields | lime 3px glow plus a 2px black outline 3px outside | the black outline carries it |

Rules:
- **Lime is a fill, never the only ring or text on a light surface.** `#C7F000` on white is 1.3:1. Lime glows can stay as decoration, but a black outline must also show.
- Never `outline-none` without a replacement. `globals.css` has a zero-specificity fallback (black ring, lime inside `data-surface="dark"`) for controls that set nothing, so any component's own ring wins. Mark a dark area with `data-surface="dark"` to get the lime fallback (no screen uses it yet).
- Muted text is `#6B6F76` (5.05:1 on white, 4.71:1 on `#F6F7F8`). `#9AA0A8`, `#B5BAC1` and `#7A7F87` are not used for text, except in disabled states (which WCAG exempts).
- Text field borders on auth, contact and join pages are `#878C93` (3.4:1). The old `#C9CDD2` border was 1.6:1.
- `lib/a11y/__checks__/contrast.check.mjs` computes every ratio above. It also fails if a low-contrast grey comes back as text in the covered folders.

## What was fixed

**Shared pieces (`frontend/lib/a11y/`)**
- `useFocusScope(open, onClose, { trap, autoFocus, restore, closeOnBlur })`. It moves focus into a dialog or menu when it opens, closes on Escape (only the top-most one; a field that handles Escape itself wins), traps Tab for dialogs, and gives focus back to the opener. Menus and popovers close when Tab leaves them. `onClose` is read through a ref, so an inline callback does not steal focus on every render.
- `useFocusWhen(cond)` puts focus back on a button that was swapped for an inline confirm ("Delete" / "Keep").
- `rovingKeyDown(e, selector, { activate, orientation })` gives arrow keys, Home and End for tab lists, menus and radio groups.
- `SkipLink` ("Skip to content") is the first Tab stop on every page. It jumps to the page's `<main>`.

**Global**
- `prefers-reduced-motion: reduce` now stops CSS animation and transitions app-wide, as the in-app Reduce motion setting already did. Framer Motion follows it through `MotionConfig reducedMotion="user"`. Landing demo videos (`InViewVideo`) stay on their poster frame. No Lottie is in use today.
- Landmarks: every covered page has one `<main>`. The editor is `<main aria-label="Editor">` with an sr-only `h1` ("Editing {name}"). The setup detail and scene editor pages got an `h1`. BrandPanel headings were moved to the right level.

**Home and app bar**: the account menu, notifications popover and booking menu (Schedule) use `useFocusScope` and arrow keys, with inset rings on rows. Cmd+K is a WAI-ARIA combobox (`aria-activedescendant`, the list is a listbox). The Cmd+K and "?" sheets trap and restore focus. The Moments drawer traps and restores focus; a failed clip is `role="alert"`, and the noisy live region around the whole list was removed.

**Library**: the session tabs use a roving tabindex and have a labelled `tabpanel`. The "Delete session" and "Delete edit" inline confirms put focus on Keep, and Escape gives it back. Move to show: Escape cancels. Add recordings: the dialog traps focus and has a description. Radio groups (Library view, Platform, Files / Voiceover, ...) move with arrow keys. The take player has a name.

**Editor** (`components/tape/edit`): the side panel tabs use a roving tabindex with a tabpanel. Mark, Speed, Image and Removed-part popovers and the media bin menu use `useFocusScope`. The shortcut sheet traps Tab (Escape there still cancels a key being recorded). Versions: Escape cancels rename and delete. Every slider says its value with units (%, s, frames, degrees, letters). Ken Burns boxes on the dark preview use `FOCUS_DARK`. Small hit targets (marker chips, clip close, cut point, filler remove, clip light) are at least 24px through a transparent hit area, so the look is unchanged.

**Setups, Go live, Invite, clips**: Go live and Invite trap focus, are named by their headings, and use roving radio groups. Copy buttons announce "Copied". The invite email field marks itself invalid on failure. The setup card menu, scene context menu (it now restores focus, and ArrowRight / ArrowLeft open and close the submenu) and Add filter menu all handle the keyboard. Scenes can be moved earlier or later with buttons as well as by dragging (WCAG 2.5.7). Brand and filter sliders say their values. The splitter says its size in pixels.

**Settings**: "Saved" and "Link sent" are announced. Name and terms-link fields are marked invalid and point at their error. The delete-account box is a labelled group; Escape cancels it and focus goes back. The sound profile and camera quality radio groups move with arrow keys.

**Auth and join**: the sign-up labels are now tied to their fields (they were not). On sign in, sign up and reset password, each field error sets `aria-invalid` and `aria-describedby`, and the password hint is described too. The booking form and the guest name on the join page mark their invalid fields. Field borders now meet 3:1, and fields show a black focus ring.

## Checks

- `node scripts/run-checks.mjs` runs `lib/a11y/__checks__/icon-buttons.check.mjs`. It parses every `.tsx` in `components/tape`, `components/landing` and `app` (not `app/studio`) with the TypeScript compiler and fails on any `<button>` without visible text, `aria-label`, `aria-labelledby` or `title`.
- It also runs `lib/a11y/__checks__/contrast.check.mjs`, which covers the theme token ratios and the grey-text scan.
- `e2e/a11y-keyboard.spec.ts` "public pages" (2026-12-10) covers the landing and pricing signed out: skip link, rings on 30 Tab stops, one h1, named images and controls, no sideways scroll at 390 px, the hero video held still under reduced motion, prices read from the API, and the referral code carried to sign-up. It passed on an isolated stack.
- `contrast.check.mjs` also fails on white text on the red fill in the landing components and illustrations (small labels on red are black, 5.9:1).
- `e2e/a11y-keyboard.spec.ts` walks home, library, settings, schedule and the editor by keyboard. It checks the skip link, that every Tab stop has a ring, that dialogs trap and restore focus, that Escape closes, that tabs move with arrows, and that sliders have value text. **It has not been run yet.**

## Known gaps

- **Studio pending**: the live studio, green room, guest view, Show panel inside the studio, and `lib/recording` UI were out of scope here.
- **No screen reader testing yet**: nothing has been tried with VoiceOver (macOS / iOS), NVDA or TalkBack. Everything here is from code review and static checks.
- The keyboard e2e spec is written but has not been run.
- Radio groups move with arrow keys, but outside Go live, Invite, Setups and the scene editor every radio is still its own Tab stop (not a strict roving tabindex).
- Library transcript: fixing a word's spelling is double-click only. Seeking works from the keyboard through each line's time button.
- Filter reorder in the scene editor is drag-only. The filter slider thumb is 12px.
- Some input borders in the setup editor and brand panel (`#C9CDD2`, `#D5D8DC`) are below 3:1. They were kept to match the look; fix them with the theme work.
- The scene editor's Add source dialog hides its side panel (Close and Add) below the `md` width. Escape still closes it.
- Progress percentages (clip making, uploads) are not announced step by step on purpose. Export status already has a status line; the other start and end announcements were not checked one by one.
- Lime progress fills against their grey tracks have not been measured.
