'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { CONTACT_EMAIL } from './site';
import { ReadArt, ReplyArt, SendArt } from './contact-art';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { useAuth } from '@/contexts/auth';
import { TalkToPerson } from '@/components/support';

/**
 * Contact, Linear / Stripe pattern: one short form, the topic as a choice
 * rather than a dropdown, and honest states. "Sent" appears only after the
 * server accepted the message; a failure says what happened and offers the
 * email address instead. A hidden field catches bots without a captcha.
 */

const TOPICS = [
  { id: 'general', label: 'General' },
  { id: 'support', label: 'Help with Cue' },
  { id: 'sales', label: 'Plans and teams' },
  { id: 'press', label: 'Press' },
] as const;
type Topic = (typeof TOPICS)[number]['id'];
const NEXT = [
  { art: SendArt, title: 'You send a message', body: 'Pick a topic so it reaches the right person. If it is about a recording, include the session link.' },
  { art: ReadArt, title: 'A person reads it', body: 'Someone who builds Cue reads every message. No bots, no ticket queue.' },
  { art: ReplyArt, title: 'The reply lands in your inbox', body: 'We answer by email, to the address you gave us, so the conversation stays in one place.' },
] as const;

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent'; email: string } | { kind: 'error'; message: string };

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const CHIP_FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-[#4A4E55]';
const FIELD = `w-full rounded-[12px] border-[1.5px] border-[#878C93] bg-white px-4 py-3 text-[16px] transition-colors placeholder:text-[#6B6F76] hover:border-black focus:border-black focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black`;

/** Signed in: the same person, in the app's chat, with the reply time and an email when they answer. */
function InAppLine() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return null;
  return (
    <p className="mt-6 flex flex-wrap items-center gap-3 text-[15px] text-[#4A4E55]">
      Already signed in? <TalkToPerson variant="button" /> and the reply shows up in Cue too.
    </p>
  );
}

export function ContactPage() {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <section className="mx-auto grid max-w-[1280px] gap-14 px-5 pb-28 pt-12 sm:px-8 sm:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-20" aria-labelledby="contact-title">
        <div>
          <h1 id="contact-title" className="font-tape-display text-[clamp(2.4rem,5vw,4.2rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            Talk to the people who build Cue.
          </h1>
          <p className="mt-6 max-w-[42ch] text-[18px] leading-relaxed text-[#4A4E55]">
            A question about a recording, a plan for your team or a story you are writing. Send it here and a person reads it.
          </p>
          <InAppLine />
          <InboxPreview />
        </div>
        <ContactForm />
      </section>
      <section className="border-t border-[#E3E5E8]" aria-labelledby="next-title">
        <div className="mx-auto max-w-[1280px] px-5 py-24 sm:px-8 sm:py-28">
          <h2 id="next-title" className="font-tape-display text-[clamp(2rem,3.6vw,3rem)] font-medium leading-[1.02] tracking-[-0.025em]">What happens after you send.</h2>
          <ol className="mt-14 grid gap-x-12 gap-y-14 md:grid-cols-3">
            {NEXT.map(({ art: Art, title, body }) => (
              <li key={title}>
                <div className="max-w-[340px]"><Art /></div>
                <p className="mt-6 text-[21px] font-medium leading-snug tracking-[-0.01em]">{title}</p>
                <p className="mt-2 max-w-[38ch] text-[16px] leading-relaxed text-[#4A4E55]">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <SiteFooter />
    </main>
  );
}

function ContactForm() {
  const [topic, setTopic] = useState<Topic>('general');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body = {
      name: String(form.get('name') ?? ''),
      email: String(form.get('email') ?? ''),
      message: String(form.get('message') ?? ''),
      company: String(form.get('company') ?? ''),
      topic,
    };
    setStatus({ kind: 'sending' });
    const res = await api.post('/api/contact', body);
    if (res.success) setStatus({ kind: 'sent', email: body.email });
    else setStatus({ kind: 'error', message: res.error ?? res.message ?? 'Your message could not be sent.' });
  };

  if (status.kind === 'sent') {
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="self-start rounded-[22px] border-2 border-black bg-[#C7F000] p-8" role="status">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-black text-[#C7F000]"><Check size={20} strokeWidth={3} /></span>
        <p className="mt-5 text-[26px] font-medium tracking-[-0.01em]">Message sent.</p>
        <p className="mt-2 text-[17px] leading-relaxed">We will reply to {status.email}.</p>
        <button type="button" onClick={() => setStatus({ kind: 'idle' })} className={`mt-6 rounded-full border-[1.5px] border-black px-5 py-2.5 text-[15px] font-medium hover:bg-black hover:text-[#C7F000] ${FOCUS}`}>
          Send another message
        </button>
      </motion.div>
    );
  }

  const sending = status.kind === 'sending';
  return (
    <form onSubmit={submit} className="self-start rounded-[24px] bg-[#F6F7F8] p-6 sm:p-9">
      <p className="mb-6 text-[22px] font-medium tracking-[-0.01em]">Send us a message</p>
      <fieldset>
        <legend className="text-[15px] font-medium">What is it about?</legend>
        <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" onKeyDown={(e) => rovingKeyDown(e, '[role="radio"]', { activate: true, orientation: 'both' })} aria-label="Topic">
          {TOPICS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={topic === t.id}
              onClick={() => setTopic(t.id)}
              className={`rounded-full border-[1.5px] px-4 py-2 text-[15px] font-medium transition-colors ${CHIP_FOCUS} ${topic === t.id ? 'border-black bg-black text-white' : 'border-[#C9CDD2] bg-white hover:border-black'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <label className="block text-[15px] font-medium">Your name
          <input name="name" required maxLength={100} autoComplete="name" className={`mt-2 ${FIELD}`} />
        </label>
        <label className="block text-[15px] font-medium">Email
          <input name="email" type="email" required maxLength={200} autoComplete="email" className={`mt-2 ${FIELD}`} />
        </label>
      </div>
      <label className="mt-5 block text-[15px] font-medium">Message
        <textarea name="message" required minLength={10} maxLength={5000} rows={6} className={`mt-2 resize-y ${FIELD}`} placeholder="Tell us what you need, and we will take it from there." />
      </label>
      <label className="absolute left-[-9999px] h-px w-px overflow-hidden" aria-hidden>
        Company <input name="company" tabIndex={-1} autoComplete="off" />
      </label>
      {status.kind === 'error' && (
        <p className="mt-5 rounded-[12px] border border-[#FF3B1F] bg-[#FFF1EE] px-4 py-3 text-[15px] leading-relaxed text-[#9E2410]" role="alert">
          {status.message} You can also email <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>.
        </p>
      )}
      <div className="mt-7 flex flex-col gap-4 border-t border-[#E3E5E8] pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[14px] text-[#6B6F76]">
          Or email <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium text-black underline decoration-[#C7F000] decoration-2 underline-offset-4">{CONTACT_EMAIL}</a>
        </p>
        <button type="submit" disabled={sending} className={`flex items-center justify-center gap-2 rounded-full border-2 border-black bg-[#C7F000] px-7 py-3.5 text-[16px] font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] disabled:opacity-70 ${FOCUS}`}>
          {sending && <Loader2 size={16} className="animate-spin" />}
          {sending ? 'Sending' : 'Send message'}
        </button>
      </div>
    </form>
  );
}

/** What a reply looks like when it lands: a real inbox row, not a promise in copy. */
function InboxPreview() {
  return (
    <div className="mt-12 max-w-[460px] overflow-hidden rounded-[18px] border-2 border-black bg-white shadow-[0_4px_0_0_#000]" aria-hidden>
      <div className="flex items-center justify-between border-b border-[#E3E5E8] px-4 py-3 text-[14px]">
        <span className="font-semibold">Inbox</span>
        <span className="text-[#6B6F76]">1 new</span>
      </div>
      <div className="flex gap-3 border-l-[3px] border-[#C7F000] bg-[#FBFDF2] px-4 py-3.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black"><span className="h-2 w-2 rounded-full bg-[#FF3B1F]" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3 text-[15px]">
            <span className="font-semibold">Cue team</span>
            <span className="shrink-0 text-[13px] text-[#6B6F76]">now</span>
          </span>
          <span className="block truncate text-[14px] font-medium">Re: Help with Cue</span>
          <span className="block truncate text-[14px] text-[#6B6F76]">Thanks for the session link. Your take is safe, here is how to…</span>
        </span>
      </div>
      <div className="flex gap-3 px-4 py-3.5 opacity-60">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#EEF0F2] text-[14px] font-semibold">Y</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3 text-[15px]">
            <span className="font-semibold">You</span>
            <span className="shrink-0 text-[13px] text-[#6B6F76]">earlier</span>
          </span>
          <span className="block truncate text-[14px] text-[#6B6F76]">My guest dropped at 12:40, is the recording ok?</span>
        </span>
      </div>
    </div>
  );
}
