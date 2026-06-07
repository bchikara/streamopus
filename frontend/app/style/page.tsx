import {
  RedesignNav,
  RedesignHero,
  ToolKill,
  Capabilities,
  RedesignClose,
} from '@/components/redesign';

/** Full redesigned landing preview — visit /style. Swapped into / once approved. */
export default function StylePreviewPage() {
  return (
    <main className="bg-ink-900">
      <RedesignNav />
      <RedesignHero />
      <ToolKill />
      <Capabilities />
      <RedesignClose />
    </main>
  );
}
