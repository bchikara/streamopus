'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { FOCUS } from '../ui';
import { SHORTCUTS } from '../home/CommandK';
import { EDITOR_SHORTCUTS } from '../setups/scenes/SceneEditor';
import { useReduceMotion } from '@/lib/prefs/motion';
import { AccountRows, DeleteAccount, DownloadData, Password, SignOut, SignOutEverywhere, TermsLinkField } from './AccountSections';
import { AudioSection, VideoSection } from './DeviceSections';
import { Group, Kbd, Row, Toggle } from './parts';
import { PlanSection } from './PlanSection';
import { PayoutsSection } from './PayoutsSection';
import { ConnectedAccounts } from '../publish/ConnectedAccounts';
import { ConnectedTools } from './ConnectedTools';
import { AlertSourcesSection } from './AlertSourcesSection';
import { TeamSection } from './TeamSection';
import { MeetingPolicySection } from './MeetingPolicySection';
import { ActivitySection } from './ActivitySection';
import { NotificationSection } from './NotificationSection';
import { StartSection } from './StartSection';
import { AiServicesSection } from './AiServicesSection';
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
 */

const SECTIONS = [
  { id: 'account', label: 'Account', intro: 'Who you are in Cue.' },
  { id: 'team', label: 'Team', intro: 'Who is in this workspace and what they can do.' },
  { id: 'meetings', label: 'Meetings', intro: 'What is transcribed, what AI may do, and how long meetings are kept in this workspace.' },
  { id: 'activity', label: 'Activity', intro: 'Who did what in this workspace, and when.' },
  { id: 'connected', label: 'Connected accounts', intro: 'YouTube channels and TikTok accounts this workspace publishes to.' },
  { id: 'tools', label: 'Connected tools', intro: 'Where the meeting agent creates issues and posts recaps for you, after you approve.' },
  { id: 'alerts', label: 'Alert sources', intro: 'Where your on-stream alerts come from: Twitch, YouTube, Streamlabs, StreamElements and Ko-fi.' },
  { id: 'plan', label: 'Plan & billing', intro: 'Your plan, what you have used this month, and how you pay.' },
  { id: 'payouts', label: 'Get paid', intro: 'Sell webinar tickets and replays. Money goes straight to your own Stripe account.' },
  { id: 'security', label: 'Sign-in & security', intro: 'How you sign in.' },
  { id: 'making', label: 'What you make', intro: 'Your answers to the start questions. They set what home leads with and your recording defaults.' },
  { id: 'notifications', label: 'Notifications', intro: 'What Cue tells you when work finishes, and what comes by email.' },
  { id: 'audio', label: 'Audio', intro: 'Your microphone and speaker on this computer.' },
  { id: 'video', label: 'Video', intro: 'Your camera on this computer.' },
  { id: 'shortcuts', label: 'Keyboard shortcuts', intro: 'Every key Cue understands.' },
  { id: 'accessibility', label: 'Accessibility', intro: 'Make Cue easier to use.' },
  { id: 'privacy', label: 'Privacy & data', intro: 'Your data: what Cue measures, to take with you, or to delete.' },
  { id: 'ai', label: 'AI services', intro: 'What writes your transcripts, translates them and speaks for you on this server.' },
  { id: 'developer', label: 'Developer', intro: 'API keys and webhooks, to connect this workspace to your own tools.' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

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
    case 'meetings': return <MeetingPolicySection />;
    case 'activity': return <ActivitySection />;
    case 'connected': return <ConnectedAccounts />;
    case 'tools': return <ConnectedTools />;
    case 'alerts': return <AlertSourcesSection />;
    case 'plan': return <PlanSection />;
    case 'payouts': return <PayoutsSection />;
    case 'security': return (
      <Group>
        <Row title="Password" hint="We email you a link to set a new one."><Password /></Row>
        <Row title="Sign out" hint="Signs you out on this browser."><SignOut /></Row>
        <Row title="Sign out on every device" hint="Ends every sign-in, this one too. Use it after signing in on a shared computer, or if someone may know your password."><SignOutEverywhere /></Row>
      </Group>
    );
    case 'making': return <StartSection />;
    case 'ai': return <AiServicesSection />;
    case 'developer': return <DeveloperSection />;
    case 'notifications': return <NotificationSection />;
    case 'audio': return <AudioSection />;
    case 'video': return <VideoSection />;
    case 'shortcuts': return (
      <div className="space-y-8">
        <Keys title="Home" rows={SHORTCUTS} />
        <Keys title="Studio" rows={STUDIO_SHORTCUTS} />
        <Keys title="Scene editor" rows={EDITOR_SHORTCUTS} />
      </div>
    );
    case 'accessibility': return (
      <Group>
        <Toggle label="Reduce motion" hint="Stops slides, fades and pulses across Cue on this computer. Off follows your system setting." on={reduce} onChange={setReduce} />
      </Group>
    );
    case 'privacy': return (
      <Group>
        <UsageSharingRow />
        <Row title="Download my data" hint="One file with your shows, recordings, transcripts, sessions, setups and clips, the agreements to be recorded you gave and the ones your guests gave you, what the meeting agent did for you and the tools you connected, with links to every file that work for 7 days. Stream keys and tool sign-ins are not included."><DownloadData /></Row>
        <Row stack title="Your terms for guests" hint="Optional. Guests see “This show is recorded. By joining the stage you agree to be recorded and to your use of the recording.” before they are recorded; add a link to your own terms and it shows under that line."><ProfileGate><TermsLinkField /></ProfileGate></Row>
        <Row stack title="Delete account" hint="Removes the account and everything in it, for good."><DeleteAccount /></Row>
      </Group>
    );
  }
}

export function SettingsPage() {
  const params = useSearchParams();
  const asked = params.get('s');
  const current = SECTIONS.find((s) => s.id === asked) ?? SECTIONS[0];
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[1240px] px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        <h1 className="font-tape-display text-[44px] font-medium leading-none sm:text-[56px]">Settings</h1>
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
          <nav aria-label="Settings sections">
            <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {SECTIONS.map((s) => (
                <li key={s.id} className="shrink-0">
                  <Link href={`/dashboard/settings?s=${s.id}`} scroll={false} aria-current={current.id === s.id ? 'page' : undefined}
                    className={`block whitespace-nowrap rounded-[12px] px-3 py-2 text-[15px] ${current.id === s.id ? 'bg-black font-medium text-white' : 'text-[#2B2E33] hover:bg-[#F6F7F8]'} ${FOCUS}`}>{s.label}</Link>
                </li>
              ))}
            </ul>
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
