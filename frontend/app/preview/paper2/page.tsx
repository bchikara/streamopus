import { LandingTemplate, type LandingTheme } from '@/components/showcase/LandingTemplate';

/** Cue — Warm Paper (research palette). Cream paper, warm ink, clay accent. */
const paper: LandingTheme = {
  pageBg: '#FAF6F0',
  surfaceAlt: '#F3ECE2',
  ink: '#211C18',
  muted: '#6B625A',
  hairline: '#E7DECF',
  accent: '#C8612F',
  accentHover: '#A94E22',
  // product-mockup theme
  surface: '#FFFFFF',
  panel: '#F3ECE2',
  border: '#E7DECF',
  text: '#211C18',
  subtext: '#6B625A',
  live: '#C0392B',
};

export default function Paper2() {
  return <LandingTemplate t={paper} />;
}
