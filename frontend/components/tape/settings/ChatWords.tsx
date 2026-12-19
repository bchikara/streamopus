'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { loadChatWords, saveChatWords, type ChatWords as Words } from '@/lib/workspaces/api';
import { BTN_SECONDARY, FOCUS, INPUT, TAP } from '../ui';
import { Group, Row, Switch } from './parts';

/**
 * Stream chat blocked words for the workspace (Twitch's "Blocked terms",
 * YouTube Studio's "Blocked words"): Cue's starting list, which can be turned
 * off, plus the team's own words and phrases as removable chips. A listed
 * word is masked in the studio's Stream chat and in the card on stream while
 * "Mask rude words" is on. Owners and admins change it; everyone else sees it
 * read only. Saves at once, like the rest of Settings.
 */
export function ChatWords({ workspaceId }: { workspaceId: string }) {
  const [words, setWords] = useState<Words | null>(null);
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    loadChatWords(workspaceId).then((w) => { if (live) setWords(w); }).catch(() => { if (live) setProblem('Could not load the blocked words.'); });
    return () => { live = false; };
  }, [workspaceId]);
  if (!words) return problem ? <p role="status" className="text-[14px]">{problem}</p> : null;
  const save = async (patch: { useDefaults?: boolean; words?: string[] }) => {
    setBusy(true); setProblem('');
    const r = await saveChatWords(workspaceId, patch);
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return false; }
    setWords(r.body);
    return true;
  };
  const add = async () => {
    const w = draft.trim().toLowerCase();
    if (!w || words.words.includes(w)) { setDraft(''); return; }
    if (await save({ words: [...words.words, w] })) setDraft('');
  };
  const edit = words.canChange;
  return (
    <div className="space-y-2" data-testid="chat-words">
      <Group title="Stream chat: blocked words">
        <Row title="Use Cue's starting list" hint={`${words.defaults.length} common rude words and slurs, masked in the studio's stream chat and on stream.`}>
          {edit ? <span aria-busy={busy}><Switch label="Use Cue's starting list" on={words.useDefaults} onChange={(v) => void save({ useDefaults: v })} /></span>
            : <span className="text-[14px] font-medium">{words.useDefaults ? 'On' : 'Off'}</span>}
        </Row>
        <Row title="Your words" hint="Words or short phrases to mask too, like spoilers or names. 2 to 40 characters each." stack>
          <ul className="flex flex-wrap gap-1.5" aria-label="Your blocked words">
            {words.words.length === 0 && <li className="text-[14px] text-[#4A4E55]">None yet.</li>}
            {words.words.map((w) => (
              <li key={w} className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white py-0.5 pl-3 pr-1 text-[14px]">
                {w}
                {edit && (
                  <button type="button" disabled={busy} aria-label={`Remove ${w}`} onClick={() => void save({ words: words.words.filter((x) => x !== w) })}
                    className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}>
                    <X size={13} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {edit && (
            <form className="flex max-w-[420px] gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
              <input value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} placeholder="Add a word" aria-label="Add a blocked word" className={INPUT} />
              <button type="submit" disabled={busy || draft.trim().length < 2} className={BTN_SECONDARY}>Add</button>
            </form>
          )}
        </Row>
      </Group>
      {problem && <p role="status" className="text-[14px] text-black">{problem}</p>}
    </div>
  );
}
