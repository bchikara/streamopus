'use client';

import { useState, type ReactNode } from 'react';
import { ACTIONS } from '@/lib/edit/keymap';
import { useKeyset } from '@/lib/keys/useKeyset';
import { STUDIO_ACTIONS, STUDIO_FIXED } from '@/lib/studio/studioKeymap';
import { ShortcutList } from '../edit/keys/ShortcutList';
import { KBD, SEGMENT, SEGMENTED } from '../ui';

/**
 * Settings > Keyboard shortcuts: the editor's and the studio's keys, each
 * rebindable, saved to the account (lib/keys/shortcutStore.ts) so they follow
 * the person to any computer.
 *
 * Pattern: VS Code's Keyboard Shortcuts editor and Descript's shortcut
 * settings: one searchable list per area, press keys to record, a conflict is
 * named on the row with "use it here instead", keys the browser keeps are
 * refused in words, reset per row and reset all. The editor's own sheet (?)
 * is the same list, so a change in either place shows in both and in every
 * tooltip. Keys that cannot be rebound (Home, the scene editor) stay listed
 * below as plain rows.
 */

type Area = 'editor' | 'studio';

export function ShortcutsSection({ children }: { children?: ReactNode }) {
  const [area, setArea] = useState<Area>('editor');
  const editor = useKeyset('editor', ACTIONS);
  const studio = useKeyset('studio', STUDIO_ACTIONS);
  return (
    <div className="space-y-8">
      <div data-testid="settings-shortcuts">
        <div role="tablist" aria-label="Which keys" className={`${SEGMENTED} mb-4`}>
          {(['editor', 'studio'] as const).map((a) => (
            <button key={a} type="button" role="tab" data-testid={`shortcuts-${a}`} aria-selected={area === a} aria-pressed={area === a} onClick={() => setArea(a)} className={SEGMENT}>
              {a === 'editor' ? 'Editor' : 'Studio'}
            </button>
          ))}
        </div>
        {area === 'editor' ? <ShortcutList keymap={editor} presets /> : (
          <>
            <ShortcutList keymap={studio} />
            <ul className="mt-1 rounded-[16px] border border-[#E3E5E8] bg-white">
              {STUDIO_FIXED.map(([k, v]) => <li key={k} className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]"><span>{v}</span><kbd className={KBD}>{k}</kbd></li>)}
            </ul>
            <p className="mt-2 text-[12px] text-[#6B6F76]">A key you gave to a scene switches that scene first.</p>
          </>
        )}
      </div>
      {children}
    </div>
  );
}
