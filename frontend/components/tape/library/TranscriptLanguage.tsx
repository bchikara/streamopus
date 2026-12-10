'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useLanguages } from '@/lib/languages/languages';
import { LanguagePicker } from '../language/LanguagePicker';
import { NotSetUp } from '../states/NotSetUp';
import { BTN_SECONDARY, FOCUS } from '../ui';
import { languageName } from './transcriptText';
import { UNAVAILABLE } from './voicesData';

/**
 * The spoken language of a take and the languages it can be translated into,
 * from the shared languages module (lib/languages). Descript's and
 * Riverside's pattern: transcription detects the language by default, the
 * owner can name it instead before starting, and after the transcript is made
 * the detected language is said plainly with a way to change it (which
 * transcribes again in the chosen language). Opus Clip users complain of
 * "I selected English, but it adds Romanian subtitles": naming it fixes that.
 */

/** Before the first transcript: "Spoken language: Detect automatically" or a named language. */
export function SpokenLanguagePick({ value, onChange, disabled }: { value: string; onChange: (code: string) => void; disabled?: boolean }) {
  const { menu } = useLanguages();
  const t = menu?.transcribe;
  if (!t?.languages.length) return null;
  return (
    <label className="mt-4 flex flex-wrap items-start gap-2 text-[14px] text-[#4A4E55]">
      <span className="pt-1.5">Spoken language</span>
      <LanguagePicker label="Spoken language" testId="spoken-language" languages={t.languages} value={value} onChange={onChange} disabled={disabled}
        empty={t.detect ? 'Detect automatically' : undefined} />
    </label>
  );
}

/** After: "Spoken in Hebrew (detected) · Change", and changing it transcribes again in that language. */
export function SpokenLanguageLine({ takeId, language, source, rewriting, onStarted }: { takeId: string; language: string; source: 'detected' | 'chosen'; /** A new transcript is being written. */ rewriting: boolean; onStarted: () => void }) {
  const { menu } = useLanguages();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const go = async () => {
    if (!pick) return;
    setState({ busy: true });
    const r = (await api.post(`/api/recordings/${takeId}/transcript`, { language: pick })) as { success?: boolean; message?: string };
    if (r.success) { setState({ busy: false }); setOpen(false); onStarted(); } else setState({ busy: false, error: r.message || 'Could not start the transcript.' });
  };
  const languages = menu?.transcribe.languages ?? [];
  if (rewriting) {
    return (
      <p role="status" data-testid="spoken-language-rewriting" className="mt-2 flex items-center gap-1.5 text-[13px] text-[#4A4E55]">
        <Loader2 size={13} className="animate-spin" aria-hidden /> Writing the transcript again. The new one replaces this when it is done.
      </p>
    );
  }
  return (
    <div className="mt-2 text-[13px] text-[#4A4E55]" data-testid="spoken-language-line">
      Spoken in <span className="font-medium text-black">{languageName(language)}</span> ({source === 'chosen' ? 'chosen by you' : 'detected'})
      {languages.length > 0 && !open && <> · <button type="button" onClick={() => setOpen(true)} className={`rounded underline ${FOCUS}`}>Change</button></>}
      {open && (
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <LanguagePicker label="Spoken language" testId="respoken-language" languages={languages} value={pick} onChange={setPick} exclude={[language]} empty="Pick the language spoken" disabled={state.busy} />
          <button type="button" onClick={() => void go()} disabled={!pick || state.busy} className={BTN_SECONDARY}>{state.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} Transcribe again</button>
          <button type="button" onClick={() => setOpen(false)} className={`rounded px-1 py-1.5 underline ${FOCUS}`}>Cancel</button>
          <p className="w-full">Your word fixes on this take are replaced by the new transcript.</p>
          {state.error && <p role="alert" className="w-full text-[#C42A14]">{state.error}</p>}
        </div>
      )}
    </div>
  );
}

/** Translate on the server into a language this server's translator offers; one calm grey line when none is set up. */
export function TranslateTo<T>({ takeId, have, ready, onDone }: { takeId: string; have: string[]; ready: boolean; onDone: (t: T) => void }) {
  const { menu } = useLanguages();
  const [state, setState] = useState<{ busy: boolean; error?: string; off?: boolean }>({ busy: false });
  const go = async (language: string) => {
    if (!language) return;
    setState({ busy: true });
    const r = (await api.post(`/api/recordings/${takeId}/transcript/translations`, { language })) as { success?: boolean; code?: string; message?: string; translation?: T };
    if (r.translation) { setState({ busy: false }); onDone(r.translation); } else if (r.code === UNAVAILABLE) setState({ busy: false, off: true }); else setState({ busy: false, error: r.message || 'Could not translate it.' });
  };
  if (!ready || state.off || (menu && !menu.translate.ready)) return <NotSetUp inline testId="translate-unavailable" what="Translation" />;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <LanguagePicker label="Translate to" testId="translate-to" languages={menu?.translate.languages ?? []} value="" exclude={have} disabled={state.busy || !menu}
        empty={state.busy ? 'Translating…' : 'Translate to…'} onChange={(code) => void go(code)} />
      {state.error && <span role="alert" className="text-[13px] text-[#C42A14]">{state.error}</span>}
    </span>
  );
}
