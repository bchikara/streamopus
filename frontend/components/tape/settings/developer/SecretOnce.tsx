'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { BTN_SECONDARY } from '../../ui';

/**
 * A secret shown exactly once (Stripe's new key and signing secret panels):
 * the full value in a mono box with Copy, and one plain line saying it will
 * not be shown again. Closing the dialog is the only way out; nothing
 * re-opens it.
 */
export function SecretOnce({ label, value, note }: { label: string; value: string; note: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return (
    <div className="space-y-2">
      <p className="text-[14px] font-medium">{label}</p>
      <div className="flex items-center gap-2 rounded-[12px] border-[1.5px] border-black bg-[#F6F7F8] p-2">
        <code data-testid="secret-once" className="min-w-0 flex-1 break-all px-1 font-mono text-[13px] text-black">{value}</code>
        <button type="button" onClick={() => { void copy(); }} className={BTN_SECONDARY} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}{copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p role="note" className="text-[14px] text-[#4A4E55]">{note}</p>
    </div>
  );
}
