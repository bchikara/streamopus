'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { SEG_FOCUS } from '../ui';
import { GROUPS, searchSettings, sectionOf, type SectionId } from '@/lib/settings/sections';
import { SOCIAL_PLATFORMS, type SocialPlatform } from '@/lib/social/socialApi';
import { SHORTCUTS } from '../home/CommandK';
import { EDITOR_SHORTCUTS } from '../setups/scenes/SceneEditor';
import { useReduceMotion } from '@/lib/prefs/motion';
import { AccountRows, DeleteAccount, DownloadData, Password, SignOut, TermsLinkField } from './AccountSections';
import { TwoStepSection } from './security/TwoStepSection';
import { RecentSignIns } from './security/RecentSignIns';
import { DownloadContent } from './DownloadContent';
import { ShortcutsSection } from './ShortcutsSection';
import { AudioSection, VideoSection } from './DeviceSections';
import { Group, Kbd, Row, Toggle } from './parts';
import { PlanSection } from './PlanSection';
import { PayoutsSection } from './PayoutsSection';
import { MoneySection } from './MoneySection';
import { ProductsSection } from './ProductsSection';
import { RevenueSection } from './RevenueSection';
import { SponsorsSection } from './SponsorsSection';
import { GuestBookingSection } from './booking/GuestBookingSection';
import { ReferralsSection } from './ReferralsSection';
import { ConnectedAccounts } from '../publish/ConnectedAccounts';
import { ConnectedTools } from './ConnectedTools';
import { AlertSourcesSection } from './AlertSourcesSection';
import { TeamSection } from './TeamSection';
import { MeetingPolicySection } from './MeetingPolicySection';
import { ActivitySection } from './ActivitySection';
import { AuditLogSection } from './AuditLogSection';
import { SsoSection } from './sso/SsoSection';
import { WhiteLabelSection } from './whiteLabel/WhiteLabelSection';
import { NotificationSection } from './NotificationSection';
import { StartSection } from './StartSection';
import { AiServicesSection } from './AiServicesSection';
import { AiActivitySection } from './AiActivitySection';
import { VoiceClonesSection } from './VoiceClonesSection';
import { NoTrainingNote } from './NoTrainingNote';
import { DeveloperSection } from './developer/DeveloperSection';
import { UsageSharingRow } from './UsageSharingRow';
import { useUserProfile } from '@/contexts/UserProfileContext';
import { asLoadError } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';

/**
 * Settings: a list of sections on the left and one section at a time on the
 * right (Discord, Zoom, Linear and GitHub settings; Library's show list uses
 * the same left list). The groups follow what creators' tools share: Zoom's
 * General, Audio, Video, Accessibility and Keyboard shortcuts; Discord's My
 * Account, Voice & Video, Accessibility, Keybinds and Privacy; OBS and
 * Streamlabs' Audio, Video and Hotkeys. Only settings that work are shown.
 *
 * Grouped (owner, 2026-12-01; lib/settings/sections.ts): Linear's settings
 * list puts small headings (Account, Workspace, Integrations) over one left
 * list, and Slack's admin splits the workspace, connected apps and this
 * device the same way. A search box over the list filters sections and the
 * rows inside them by name (Linear and macOS System Settings), and every
 * section is in ⌘K. Old section names in links keep working.
 */

const PUBLISH_PLATFORMS: readonly SocialPlatform[] = SOCIAL_PLATFORMS.filter((p) => p !== 'twitch');
/** Going live by signing in: Twitch, and YouTube's live permission on the same channel as publishing. */
const LIVE_PLATFORMS: readonly SocialPlatform[] = ['twitch', 'youtube'];

const STUDIO_SHORTCUTS: [string, string][] = [
  ['Your scene keys', 'Switch to that scene (set a key on each scene in Setups)'],
  ['Space', 'Teleprompter: start or pause'], ['↑ ↓', 'Teleprompter: faster, slower'], ['Esc', 'Close the open panel or menu'],
];

function Keys({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <Group title={title}>
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-6 px-5 py-3 text-[15px]">
          <span className="text-[#2B2E33]">{v}</span><Kbd>{k}</Kbd>
        </div>
      ))}
    </Group>
  );
}

/** Account rows need the profile: when it could not load, say so with Try again instead of blank fields. */
function ProfileGate({ children }: { children: React.ReactNode }) {
  const { user, error, loading, refetchUser } = useUserProfile();
  if (user) return <>{children}</>;
  if (error) return <LoadFailed error={asLoadError(error)} what="your account details" onRetry={() => void refetchUser()} />;
  if (loading) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your account" lines={5} /></div>;
  return <>{children}</>;
}

function Section({ id }: { id: SectionId }) {
  const [reduce, setReduce] = useReduceMotion();
  switch (id) {
    case 'account': return <ProfileGate><AccountRows /></ProfileGate>;
    case 'team': return <TeamSection />;
    case 'meeting-rules': return <MeetingPolicySection />;
    case 'activity': return <ActivitySection />;
    case 'audit': return <AuditLogSection />;
    case 'sso': return <SsoSection />;
    case 'white-label': return <WhiteLabelSection />;
    case 'publishing': return <ConnectedAccounts platforms={PUBLISH_PLATFORMS} />;
    case 'live': return <ConnectedAccounts platforms={LIVE_PLATFORMS} purpose="live" />;
    case 'meeting-tools': return <ConnectedTools />;
    case 'alerts': return <AlertSourcesSection />;
    case 'plan': return <PlanSection />;
    case 'payouts': return <PayoutsSection />;
    case 'money': return <MoneySection />;
    case 'products': return <ProductsSection />;
    case 'revenue': return <RevenueSection />;
    case 'sponsors': return <SponsorsSection />;
    case 'guests': return <GuestBookingSection />;
    case 'referrals': return <ReferralsSection />;
    case 'security': return (
      <div className="space-y-8">
        <Group>
          <Row title="Password" hint="We email you a link to set a new one."><Password /></Row>
          <Row title="Sign out" hint="Signs you out on this browser."><SignOut /></Row>
        </Group>
        <TwoStepSection />
        <RecentSignIns />
      </div>
    );
    case 'making': return <StartSection />;
    case 'ai': return <div className="space-y-6"><NoTrainingNote compact /><AiServicesSection /></div>;
    case 'ai-activity': return <AiActivitySection />;
    case 'voices': return <VoiceClonesSection />;
    case 'developer': return <DeveloperSection />;
    case 'notifications': return <NotificationSection />;
    case 'audio': return <AudioSection />;
    case 'video': return <VideoSection />;
    case 'shortcuts': return (
      <ShortcutsSection>
        <Keys title="Home" rows={SHORTCUTS} />
        <Keys title="Studio scenes and teleprompter" rows={STUDIO_SHORTCUTS} />
        <Keys title="Scene editor" rows={EDITOR_SHORTCUTS} />
      </ShortcutsSection>
    );
    case 'accessibility': return (
      <Group>
        <Toggle label="Reduce motion" hint="Stops slides, fades and pulses across Cue on this computer. Off follows your system setting." on={reduce} onChange={setReduce} />
      </Group>
    );
    case 'privacy': return (
      <div className="space-y-6">
      <NoTrainingNote />
      <Group>
        <UsageSharingRow />
        <Row title="Download my data" hint="One file with your shows, recordings, transcripts, sessions, setups and clips, the agreements to be recorded you gave and the ones your guests gave you, what the meeting agent did for you and the tools you connected, with links to every file that work for 7 days. Stream keys and tool sign-ins are not included."><DownloadData /></Row>
        <Row stack title="Download all my content" hint="Zip files of every recording's original tracks and mixed file, transcripts (txt, srt, vtt), exported edits, clips with captions, show notes and posts, with a manifest listing every file. Made in the background; we email you when it is ready and the files can be downloaded for 7 days. Takes in the Trash are not included."><DownloadContent /></Row>
        <Row stack title="Your terms for guests" hint="Optional. Guests see “This show is recorded. By joining the stage you agree to be recorded and to your use of the recording.” before they are recorded; add a link to your own terms and it shows under that line."><ProfileGate><TermsLinkField /></ProfileGate></Row>
        <Row stack title="Delete account" hint="Removes the account and everything in it, for good."><DeleteAccount /></Row>
      </Group>
      </div>
    );
  }
}

const navItem = (on: boolean) => `block whitespace-nowrap rounded-[12px] px-3 py-2 text-[15px] ${on ? 'bg-black font-medium text-white' : 'text-[#2B2E33] hover:bg-[#F6F7F8]'} ${SEG_FOCUS}`;

/** The left list: group headings over their sections (headings from lg up; a phone scrolls one row of sections). */
function GroupedNav({ current }: { current: SectionId }) {
  return (
    <ul className="flex gap-1 overflow-x-auto pb-1 lg:block lg:space-y-5 lg:overflow-visible">
      {GROUPS.map((g) => (
        <li key={g.id} className="contents lg:block">
          <p id={`settings-group-${g.id}`} className="hidden px-3 pb-1 text-[13px] font-medium text-[#6B6F76] lg:block">{g.label}</p>
          <ul aria-labelledby={`settings-group-${g.id}`} className="contents lg:block lg:space-y-0.5">
            {g.sections.map((s) => (
              <li key={s.id} className="shrink-0">
                <Link href={`/dashboard/settings?s=${s.id}`} scroll={false} aria-current={current === s.id ? 'page' : undefined} className={navItem(current === s.id)}>{s.label}</Link>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** Search results: sections, and rows as "Section › Row"; picking one opens its section. */
function SearchResults({ query, current, onPick }: { query: string; current: SectionId; onPick: () => void }) {
  const hits = searchSettings(query);
  if (!hits.length) return <p role="status" className="px-3 py-2 text-[14px] text-[#4A4E55]">No setting matches “{query.trim()}”.</p>;
  return (
    <ul aria-label="Matching settings" className="space-y-0.5" data-testid="settings-search-results">
      {hits.map((h) => (
        <li key={`${h.section.id}-${h.row ?? ''}`}>
          <Link href={`/dashboard/settings?s=${h.section.id}`} scroll={false} onClick={onPick} aria-current={!h.row && current === h.section.id ? 'page' : undefined} className={navItem(!h.row && current === h.section.id)}>
            {h.section.label}{h.row && <span className="text-[#6B6F76]"> › {h.row}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SettingsSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className={`mb-3 flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000] focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-black`}>
      <Search size={15} className="text-[#6B6F76]" aria-hidden />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onChange(''); }}
        placeholder="Search settings" aria-label="Search settings" data-testid="settings-search" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76] max-sm:text-[16px]" />
    </label>
  );
}

export function SettingsPage() {
  const params = useSearchParams();
  // Old names (?s=connected, tools, meetings) open the renamed section; a Twitch connect returns to Live sources.
  const current = sectionOf(params.get('s'), params.get('connected') ?? params.get('platform'));
  const [query, setQuery] = useState('');
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      {/* Settings is not one of the four places (it opens from the account menu), so none is marked current. */}
      <AppBar />
      <main className="mx-auto max-w-[1240px] px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        <h1 className="font-tape-display text-[44px] font-medium leading-none sm:text-[56px]">Settings</h1>
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Settings sections" className="lg:sticky lg:top-24 lg:self-start">
            <SettingsSearch value={query} onChange={setQuery} />
            {query.trim() ? <SearchResults query={query} current={current.id} onPick={() => setQuery('')} /> : <GroupedNav current={current.id} />}
          </nav>
          <section aria-labelledby="settings-h" className="min-w-0 max-w-[820px]">
            <h2 id="settings-h" className="font-tape-display text-[32px] font-medium leading-tight">{current.label}</h2>
            <p className="mb-6 mt-1 text-[16px] text-[#4A4E55]">{current.intro}</p>
            <Section id={current.id} />
          </section>
        </div>
      </main>
    </div>
  );
}
