/**
 * The light "tape" look, written down once so every screen matches (owner,
 * 2026-11-15: "theme not matching across the app"). Use these instead of
 * hand-written variants.
 *
 * Taken from the home screen's strongest part (the Record / Go live / Book
 * block), so every screen speaks the same language:
 * - Main action: lime, 2px black outline, hard drop shadow. One per area.
 * - Every other button: white with a 1.5px black outline, no shadow. No
 *   black-filled buttons.
 * - Selected (side lists, tabs, segmented choices): black fill, white text.
 * - Text boxes, search and dropdowns: 1.5px black outline.
 * - Panels: grey, no border. Lists and setting rows inside a white card with
 *   a 1.5px black outline.
 * - Dialogs and menus: white, 2px black outline, hard drop shadow.
 * - Switches: lime when on.
 * - Video and scene previews stay dark.
 */

/**
 * Focus ring (docs/ACCESSIBILITY.md): a 2px black outline 2px outside the
 * control, 21:1 on white and 16:1 next to lime. Lime is never the only ring on
 * a light surface (1.3:1 on white). On dark video, scene and tile surfaces use
 * FOCUS_DARK (lime on near-black, 15:1). FOCUS_INSET is for rows inside a
 * scrolling list or menu, where an outer ring would be clipped.
 */
export const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
/** Touch screens: at least 44 by 44 px to tap (WCAG 2.5.5, Apple HIG), whatever the width. Mouse sizes stay as drawn. */
export const TAP = '[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11';
export const FOCUS_DARK = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C7F000]';
export const FOCUS_INSET = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black';

export const BTN_PRIMARY = `inline-flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`;
export const BTN_SECONDARY = `inline-flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
/** The main action at a smaller size, for rows and toolbars. */
export const BTN_PRIMARY_SM = `inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#C7F000] px-4 py-1.5 text-[14px] font-semibold text-black shadow-[0_3px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_1px_0_0_#000] disabled:opacity-60 ${FOCUS}`;
/** Same size and weight as BTN_PRIMARY_SM on white: an action that must be as easy to find as the main one (Cancel plan beside Upgrade). */
export const BTN_EQUAL_SM = `inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-white px-4 py-1.5 text-[14px] font-semibold text-black shadow-[0_3px_0_0_#000] transition-[transform,box-shadow] hover:bg-[#F6F7F8] active:translate-y-[2px] active:shadow-[0_1px_0_0_#000] disabled:opacity-60 ${FOCUS}`;
/**
 * The confirming step of a delete or other action that cannot be undone. Red is
 * kept for real danger (owner rule). The label is black: white on #FF3B1F is
 * 3.56:1, which passes only for large text (24px, or 19px bold), and a 15px
 * label is not large; black on red is 5.9:1 (lib/a11y/__checks__/contrast.check.mjs,
 * docs/ACCESSIBILITY.md). Never the first button shown:
 * the first click is a secondary "Delete", this is the second.
 */
export const BTN_DANGER = `inline-flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[#FF3B1F] px-5 py-2.5 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`;
/** The danger confirm at row and toolbar size (inline "Delete?" confirms). */
export const BTN_DANGER_SM = `inline-flex items-center justify-center gap-1.5 rounded-full border-2 border-black bg-[#FF3B1F] px-4 py-1.5 text-[14px] font-semibold text-black disabled:opacity-60 ${FOCUS}`;
/**
 * A round icon-only button: white, 1.5px black outline, 44 px (WCAG 2.5.5).
 * Always give it an aria-label. ICON_BTN_SM is the 36 px toolbar size, 44 px on
 * touch screens.
 */
export const ICON_BTN = `grid h-11 w-11 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;
export const ICON_BTN_SM = `grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] disabled:opacity-40 ${TAP} ${FOCUS}`;
/**
 * An icon button in the app bar. From md up it is ICON_BTN_SM (outlined, 36 px). Below md it is a bare 44 px icon,
 * as the iOS navigation bar and Material 3 top app bar draw their actions: outlines on four round buttons in a
 * 390 px bar read as a row of chips (owner, 2026-12-21: "too much crowded on mobile").
 */
export const APPBAR_ICON = `${ICON_BTN_SM} max-md:h-11 max-md:w-11 max-md:border-0 max-md:bg-transparent max-md:hover:bg-[#F6F7F8]`;
/** A count on an app bar icon: small, tucked into the button's corner so it never covers the glyph (iOS badge, Linear's inbox count). */
export const APPBAR_COUNT = 'pointer-events-none absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-black px-1 text-center text-[11px] font-semibold leading-[18px] text-white tabular-nums max-md:ring-2 max-md:ring-white max-md:right-0.5 max-md:top-0.5 max-md:min-w-4 max-md:text-[10px] max-md:leading-4';
/**
 * Button order (one rule for dialogs and inline forms, as macOS, Linear and
 * Stripe do): the secondary action (Cancel) first, the main action last, on
 * the right of the row (`justify-end`). New podcast, Quote card, comment and
 * poll composers, ConfirmDialog and EpisodeDialog all follow it.
 * Inline delete confirms ("Delete? [Delete] [Keep]") put the red Delete first
 * and the safe answer "Keep" (focused) after it; modal confirms use the same
 * word, "Keep", for the safe answer to a delete.
 */
/** Selected item in a side list or tab row. */
export const SELECTED = 'bg-black font-medium text-white';
/** Text field. 16 px on phones: iOS Safari zooms the page into any field set smaller. */
export const INPUT ='w-full rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[15px] text-black outline-none placeholder:text-[#6B6F76] max-sm:text-[16px] focus-visible:shadow-[0_0_0_3px_#C7F000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-black';
/**
 * A row of choices (720p / 1080p / 4K): outlined track, the chosen one filled black. In a narrow column (side
 * panels) use components/tape/Segments.tsx, which keeps equal cells and stacks them into a grid when they do not fit.
 */
export const SEGMENTED = 'flex gap-1 rounded-full border-[1.5px] border-black bg-white p-1';
export const SEGMENT = `rounded-full px-4 py-1.5 text-[14px] font-medium hover:bg-[#F6F7F8] aria-checked:bg-black aria-checked:text-white aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
/**
 * A slider: the browser's own, black (thumb and filled part), one look for every slider in a panel. A slider
 * whose track shows a scale (a hue) keeps this thumb and draws the scale as a strip under it.
 */
export const RANGE = `h-1 min-w-0 cursor-pointer accent-black disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;
/**
 * A checkbox (app/globals.css .tape-check): white box with a 1.5px black outline; ticked, lime with a black
 * tick (lime is the main action, as a switch that is on); the same black focus ring as every control. Never the
 * browser's own blue box. Use with any margin classes the row needs.
 */
export const CHECKBOX = `tape-check ${FOCUS}`;
/** A radio button in the same look (app/globals.css .tape-radio): white circle, black outline; picked, lime with a black dot. */
export const RADIO = `tape-radio ${FOCUS}`;
/** White card for a list or setting rows. */
export const LIST_CARD = 'divide-y divide-[#E3E5E8] rounded-[20px] border-[1.5px] border-black bg-white';
export const KBD = 'inline-block whitespace-nowrap rounded-md border border-[#C9CDD2] bg-white px-1.5 py-0.5 text-[12px] font-medium text-[#4A4E55]';

export const CARD = 'rounded-[20px] bg-[#F6F7F8] p-2';
/** A card you click or pick: outlined on hover and when selected (`data-selected` or aria-pressed/checked). */
export const CARD_PICK = `rounded-[20px] border-2 border-transparent bg-[#F6F7F8] p-2 transition-colors hover:border-black aria-pressed:border-black aria-checked:border-black data-[selected]:border-black ${FOCUS}`;
export const CARD_NEW = `rounded-[20px] border-2 border-dashed border-[#C9CDD2] bg-white hover:border-black ${FOCUS}`;

export const MENU = 'rounded-[16px] border-2 border-black bg-white p-1.5 shadow-[0_4px_0_0_#000]';
export const MENU_ITEM = `flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[14px] hover:bg-[#F6F7F8] focus-visible:bg-[#F6F7F8] ${FOCUS_INSET}`;
/**
 * Every docked studio panel (People, Chat, Scenes, Show, Sounds, Polls and Q&A,
 * Whiteboard, Stream health, Notes, transcript) is this wide, so the stage does
 * not jump when you switch tabs. `cue/Sheet` uses it by default when docked.
 */
export const STUDIO_SHEET_WIDTH = 'sm:w-[380px] sm:max-w-[380px]';
export const DIALOG = 'rounded-[24px] border-2 border-black bg-white shadow-[0_6px_0_0_#000]';

/** A row of chips or pills that wraps instead of running past its card, at any width (390 px phones included). */
export const CHIP_ROW = 'flex min-w-0 flex-wrap gap-1.5';
/**
 * A small on/off chip (aria-pressed): black fill when on, struck grey outline when off. Used where each chip
 * switches one thing in or out (What's recorded). Never shrinks below its label; the row wraps instead.
 */
export const TOGGLE_CHIP = `inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-[1.5px] px-2.5 py-1 text-[12px] font-medium disabled:opacity-60 aria-pressed:border-black aria-pressed:bg-black aria-pressed:text-white [&[aria-pressed=false]]:border-black/20 [&[aria-pressed=false]]:bg-white [&[aria-pressed=false]]:text-[#4A4E55] [&[aria-pressed=false]]:line-through ${TAP} ${FOCUS}`;
/** A neutral status chip (not a warning). */
export const CHIP = 'rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]';
