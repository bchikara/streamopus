/**
 * The light "tape" look, written down once so every screen matches (owner,
 * 2026-11-15: "theme not matching across the app"). Use these instead of
 * hand-written variants.
 *
 * - Main action: lime with a black outline and the hard drop shadow.
 * - Other buttons: white with a black outline, no shadow.
 * - Cards and list rows: grey panels, no border, no shadow; a black outline
 *   on hover or when selected.
 * - Dialogs and menus: white, black outline, hard drop shadow.
 * - Video and scene previews stay dark.
 */

export const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

export const BTN_PRIMARY = `inline-flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-5 py-2.5 text-[15px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-60 ${FOCUS}`;
export const BTN_SECONDARY = `inline-flex items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-4 py-2 text-[14px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
export const BTN_DARK = `inline-flex items-center justify-center gap-1.5 rounded-full bg-black px-4 py-2 text-[14px] font-semibold text-white hover:bg-[#2B2E33] disabled:opacity-50 ${FOCUS}`;

export const CARD = 'rounded-[20px] bg-[#F6F7F8] p-2';
/** A card you click or pick: outlined on hover and when selected (`data-selected` or aria-pressed/checked). */
export const CARD_PICK = `rounded-[20px] border-2 border-transparent bg-[#F6F7F8] p-2 transition-colors hover:border-black aria-pressed:border-black aria-checked:border-black data-[selected]:border-black ${FOCUS}`;
export const CARD_NEW = `rounded-[20px] border-2 border-dashed border-[#C9CDD2] bg-white hover:border-black ${FOCUS}`;

export const MENU = 'rounded-[16px] border-2 border-black bg-white p-1.5 shadow-[0_4px_0_0_#000]';
export const MENU_ITEM = `flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-[14px] hover:bg-[#F6F7F8] ${FOCUS}`;
export const DIALOG = 'rounded-[24px] border-2 border-black bg-white shadow-[0_6px_0_0_#000]';

/** A neutral status chip (not a warning). */
export const CHIP = 'rounded-full bg-white px-2.5 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]';
