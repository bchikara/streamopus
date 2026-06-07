'use client';

import { forwardRef } from 'react';

/**
 * Cue form primitives — Field (label + control + error), Input, Select, Textarea.
 * All share one focus/error treatment so every form in the app matches.
 */

const control =
  'w-full rounded-cue border bg-white/[0.04] px-4 py-2.5 text-sm text-cue-text placeholder-cue-faint transition-all focus:outline-none focus:ring-2 focus:ring-cue-lime/30';
const normal = 'border-white/10 focus:border-cue-lime/55';
const errored = 'border-cue-danger/55 focus:border-cue-danger/70';

export function Field({
  label, error, hint, htmlFor, children, className = '',
}: {
  label?: string;
  error?: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={htmlFor} className="mb-2 block text-sm font-medium text-cue-muted">
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p className="mt-1 text-sm text-cue-danger">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-xs text-cue-faint">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { error?: boolean }>(
  function Input({ error, className = '', ...props }, ref) {
    return <input ref={ref} className={`${control} ${error ? errored : normal} ${className}`} {...props} />;
  }
);

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: boolean }>(
  function Textarea({ error, className = '', ...props }, ref) {
    return <textarea ref={ref} className={`${control} ${error ? errored : normal} ${className}`} {...props} />;
  }
);

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { error?: boolean }>(
  function Select({ error, className = '', children, ...props }, ref) {
    return (
      <select ref={ref} className={`${control} ${error ? errored : normal} ${className}`} {...props}>
        {children}
      </select>
    );
  }
);
