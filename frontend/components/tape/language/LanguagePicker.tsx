'use client';

import { FOCUS } from '../ui';
import { optionLabel, tierHint, type LanguageEntry } from '@/lib/languages/languages';

/**
 * The one language picker (transcription, translation, AI voice). Descript's
 * and Riverside's pattern: a plain dropdown in name order with "Detect
 * automatically" first where the provider detects (the native select keeps
 * type-to-find and works with every screen reader), each language with its
 * own name beside it. Weaker languages say so in the option ("fair",
 * "rough") and in one grey line under the picker once chosen, so nobody is
 * surprised by the result. Only languages the server lists are offered.
 */

export interface LanguagePickerProps {
  label: string;
  languages: ReadonlyArray<LanguageEntry>;
  value: string;
  onChange: (code: string) => void;
  /** The first, empty choice ("Detect automatically", "Translate to…"); none = a language must be chosen. */
  empty?: string;
  exclude?: ReadonlyArray<string>;
  disabled?: boolean;
  testId?: string;
  className?: string;
}

export function LanguagePicker({ label, languages, value, onChange, empty, exclude = [], disabled, testId, className = '' }: LanguagePickerProps) {
  const shown = languages.filter((l) => !exclude.includes(l.code));
  const hint = tierHint(shown.find((l) => l.code === value));
  return (
    <span className={`inline-flex flex-col gap-1 ${className}`}>
      <select
        aria-label={label} data-testid={testId} value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={`max-w-full rounded-full border-[1.5px] border-black bg-white px-3 py-1.5 text-[14px] ${FOCUS}`}
      >
        {empty !== undefined && <option value="">{empty}</option>}
        {shown.map((l) => <option key={l.code} value={l.code}>{optionLabel(l)}</option>)}
      </select>
      {hint && <span className="text-[12px] text-[#4A4E55]" data-testid={testId ? `${testId}-tier` : undefined}>{hint[0].toUpperCase()}{hint.slice(1)}.</span>}
    </span>
  );
}
