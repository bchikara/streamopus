import React from 'react';

interface ToggleProps {
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  defaultChecked?: boolean;
  'aria-label'?: string;
}

/**
 * Cue-themed switch. Lime accent when on, white/10 track when off.
 * Presentation-only wrapper around a native checkbox so form logic stays intact.
 */
export default function Toggle({ checked, onChange, defaultChecked, ...rest }: ToggleProps) {
  return (
    <label className="relative inline-flex cursor-pointer items-center">
      <input
        type="checkbox"
        className="peer sr-only"
        {...(onChange ? { checked, onChange: (e) => onChange(e.target.checked) } : { defaultChecked })}
        {...rest}
      />
      <div className="peer h-6 w-11 rounded-full border border-white/10 bg-white/[0.08] transition-colors after:absolute after:left-[3px] after:top-[3px] after:h-[18px] after:w-[18px] after:rounded-full after:bg-cue-muted after:transition-all after:content-[''] peer-checked:border-cue-lime/40 peer-checked:bg-cue-lime/25 peer-checked:after:translate-x-[20px] peer-checked:after:bg-cue-lime peer-focus:ring-2 peer-focus:ring-cue-lime/30" />
    </label>
  );
}
