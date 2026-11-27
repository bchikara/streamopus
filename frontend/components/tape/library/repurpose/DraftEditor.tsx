'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { FOCUS, INPUT } from '../../ui';
import { download } from '../transcriptText';
import { draftFileName, LINKEDIN_LIMIT, markdownToPlain, threadPosts, X_POST_LIMIT, type RepurposeKind } from './repurposeText';

/**
 * One draft as plain Markdown in a text box (Castmagic and Descript keep the
 * written asset editable in place, no separate editor), saved when the box
 * loses focus; Copy and Download (.md keeps the formatting, .txt for places
 * that show Markdown as symbols). Limits are shown as counters the way
 * Typefully counts each post of a thread against 280.
 */

export const SMALL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }, () => undefined); };
  return (
    <button type="button" onClick={copy} disabled={!text.trim()} aria-label={`Copy ${label}`} className={SMALL}>
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Counters({ kind, text }: { kind: RepurposeKind; text: string }) {
  if (kind === 'linkedin') {
    const over = text.length > LINKEDIN_LIMIT;
    return <p className={`mt-1 text-[12px] tabular-nums ${over ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>{text.length}/{LINKEDIN_LIMIT}{over ? ' · too long for LinkedIn' : ''}</p>;
  }
  if (kind !== 'x-thread') return null;
  const posts = threadPosts(text);
  const over = posts.filter((p) => p.over).length;
  return (
    <p data-testid="thread-counts" className={`mt-1 text-[12px] ${over ? 'text-[#C42A14]' : 'text-[#6B6F76]'}`}>
      {posts.length} {posts.length === 1 ? 'post' : 'posts'}, separated by a line with ---{over ? ` · ${over} over ${X_POST_LIMIT} characters` : ` · each within ${X_POST_LIMIT} characters`}
    </p>
  );
}

export interface DraftEditorProps {
  kind: RepurposeKind;
  label: string;
  takeName: string;
  body: string;
  onSave: (body: string) => void;
}

export function DraftEditor({ kind, label, takeName, body, onSave }: DraftEditorProps) {
  const [text, setText] = useState(body);
  useEffect(() => { setText(body); }, [body]);
  const commit = () => { if (text !== body) onSave(text); };
  return (
    <div className="mt-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <CopyButton text={text} label={label} />
        <button type="button" onClick={() => download(draftFileName(takeName, kind, 'md'), text, 'text/markdown')} className={SMALL}><Download size={13} aria-hidden /> .md</button>
        <button type="button" onClick={() => download(draftFileName(takeName, kind, 'txt'), markdownToPlain(text))} className={SMALL}><Download size={13} aria-hidden /> .txt</button>
      </div>
      <textarea
        value={text}
        aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        rows={kind === 'linkedin' || kind === 'x-thread' ? 12 : 18}
        spellCheck
        className={`${INPUT} !text-[14px] font-mono leading-relaxed`}
      />
      <Counters kind={kind} text={text} />
    </div>
  );
}
