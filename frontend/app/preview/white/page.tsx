import { LandingTemplate, type LandingTheme } from '@/components/showcase/LandingTemplate';

/** Cue — Clean White (research palette). Barely-warm white, warm ink, terracotta. */
const white: LandingTheme = {
  pageBg: '#FCFCFB',
  surfaceAlt: '#F4F3F1',
  ink: '#1A1A19',
  muted: '#71706B',
  hairline: '#E8E7E3',
  accent: '#B5552E',
  accentHover: '#974424',
  surface: '#FFFFFF',
  panel: '#F1F0EE',
  border: '#E8E7E3',
  text: '#1A1A19',
  subtext: '#71706B',
  live: '#D7472B',
};

export default function White() {
  return <LandingTemplate t={white} />;
}
