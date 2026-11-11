import { Funnel_Display, Funnel_Sans } from 'next/font/google';

/**
 * Landing type: one superfamily. Funnel Display for headlines (its narrow,
 * slightly mechanical cut reads like labelled equipment), Funnel Sans for
 * everything else. Timecodes use its tabular figures rather than a mono face.
 * Exposed as CSS variables; Tailwind maps them to font-tape-display / font-tape.
 */
export const tapeDisplay = Funnel_Display({
  subsets: ['latin'],
  variable: '--font-tape-display',
  weight: ['500', '600'],
  display: 'swap',
});

export const tapeBody = Funnel_Sans({
  subsets: ['latin'],
  variable: '--font-tape-body',
  weight: ['400', '500', '700', '800'],
  display: 'swap',
});

export const tapeFontVars = `${tapeDisplay.variable} ${tapeBody.variable}`;
