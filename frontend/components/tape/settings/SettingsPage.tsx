'use client';

import { useEffect, useState } from 'react';
import { tapeFontVars } from '../fonts';
import { AppBar } from '../app/AppBar';
import { FOCUS } from '../ui';
import { SHORTCUTS } from '../home/CommandK';
import { EDITOR_SHORTCUTS } from '../setups/scenes/SceneEditor';
import { useReduceMotion } from '@/lib/prefs/motion';
import { AccountRows, DeleteAccount, DownloadData, Password, SignOut } from './AccountSections';
import { AudioSection, VideoSection } from './DeviceSections';
import { Panel, Row, Toggle } from './parts';

/**
 * Settings, one scrolling page with a side index (Linear, Discord): the groups
 * creators' tools share (Zoom: General, Audio, Video, Accessibility, Keyboard
 * shortcuts; Discord: My Account, Voice & Video, Accessibility, Keybinds,
 * Privacy; OBS and Streamlabs: Audio, Video, Hotkeys). Only settings that work
 * are shown; plan, billing and connected platforms join when they exist.
 */

const SECTIONS = [
  ['account', 'Account'], ['security', 'Sign-in & security'], ['audio', 'Audio'], ['video', 'Video'],
  ['shortcuts', 'Keyboard shortcuts'], ['accessibility', 'Accessibility'], ['privacy', 'Privacy & data'],
] as const;

const STUDIO_SHORTCUTS: [string, string][] = [
  ['Your scene hotkeys', 'Switch to that scene (set them on each scene in Setups)'],
  ['Space', 'Teleprompter: start or pause'], ['↑ / ↓', 'Teleprompter: faster, slower'], ['Esc', 'Close the open panel or menu'],
];

function Keys({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <Row title={title}>
      <dl className="grid grid-cols-[minmax(120px,auto)_1fr] gap-x-6 gap-y-2 text-[14px]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt><kbd className="rounded-md border border-[#C9CDD2] bg-white px-1.5 py-0.5 text-[13px] font-medium">{k}</kbd></dt><dd className="text-[#4A4E55]">{v}</dd></div>)}
      </dl>
    </Row>
  );
}

function useActiveSection() {
  const [active, setActive] = useState<string>('account');
  useEffect(() => {
    const obs = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (seen) setActive(seen.target.id);
    }, { rootMargin: '-20% 0px -65% 0px' });
    SECTIONS.forEach(([id]) => { const el = document.getElementById(id); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, []);
  return active;
}

export function SettingsPage() {
  const active = useActiveSection();
  const [reduce, setReduce] = useReduceMotion();
  return (
    <div className={`${tapeFontVars} min-h-screen bg-white font-tape text-black antialiased`}>
      <AppBar current="today" />
      <main className="mx-auto max-w-[1240px] px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
        <h1 className="font-tape-display text-[44px] font-medium leading-none sm:text-[56px]">Settings</h1>
        <div className="mt-8 grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
          <nav aria-label="Settings sections" className="lg:sticky lg:top-24 lg:self-start">
            <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {SECTIONS.map(([id, label]) => (
                <li key={id} className="shrink-0">
                  <a href={`#${id}`} aria-current={active === id ? 'true' : undefined}
                    className={`block whitespace-nowrap rounded-full px-3.5 py-2 text-[15px] ${active === id ? 'bg-black font-medium text-white' : 'text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black'} ${FOCUS}`}>{label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="min-w-0 space-y-6">
            <Panel id="account" title="Account"><AccountRows /></Panel>
            <Panel id="security" title="Sign-in & security">
              <Row title="Password"><Password /></Row>
              <Row title="Sign out" hint="Signs you out on this browser."><SignOut /></Row>
            </Panel>
            <Panel id="audio" title="Audio" intro="Your microphone and speaker on this computer. The green room uses these, and you can still change them before you go in."><AudioSection /></Panel>
            <Panel id="video" title="Video" intro="Your camera on this computer."><VideoSection /></Panel>
            <Panel id="shortcuts" title="Keyboard shortcuts">
              <Keys title="Home" rows={SHORTCUTS} />
              <Keys title="Studio" rows={STUDIO_SHORTCUTS} />
              <Keys title="Scene editor" rows={EDITOR_SHORTCUTS} />
            </Panel>
            <Panel id="accessibility" title="Accessibility">
              <Row title="Motion"><Toggle label="Reduce motion" hint="Stops slides, fades and pulses across Cue on this computer. Off follows your system setting." on={reduce} onChange={setReduce} /></Row>
            </Panel>
            <Panel id="privacy" title="Privacy & data">
              <Row title="Your data" hint="One file with your shows, recordings, transcripts, sessions, setups and clips, with links to every file (they work for 7 days). Stream keys are not included."><DownloadData /></Row>
              <Row title="Delete account" hint="Removes the account and everything in it, for good."><DeleteAccount /></Row>
            </Panel>
          </div>
        </div>
      </main>
    </div>
  );
}
