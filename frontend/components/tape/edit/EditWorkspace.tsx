'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MusicNotice } from '../music/MusicNotice';
import type { Edit, EditAccess, EditSource, PlacedSource } from '@/lib/edit/api';
import { totalLength } from '@/lib/edit/doc';
import { pickedRange } from '@/lib/edit/exportOptions';
import type { ExportWhere } from './export/ExportForm';
import { Splitter, useStoredSize } from '../setups/scenes/Splitter';
import type { Editor, Selection } from './editor';
import { CaptionLayer } from './captions/CaptionLayer';
import { AddSource } from './overlays/AddSource';
import { OverlayStage } from './overlays/OverlayStage';
import { SIDE_PANELS } from './panels';
import { COMMENTS_PANEL } from './comments/CommentsPanel';
import { Preview } from './preview/Preview';
import { AnnotationLayer } from '../review/AnnotationLayer';
import { timelineNeeds } from './timeline/geometry';
import { overlayLanes } from './timeline/Rows';
import { punchRows } from './timeline/PunchRow';
import { angleRows } from './multicam/AngleRow';
import { Timeline } from './timeline/Timeline';
import type { TimelineView } from './timeline/useTimelineView';
import { ConflictBar, TopBar } from './TopBar';
import { ShortcutSheet } from './keys/ShortcutSheet';
import { useKeymap } from './keys/useKeymap';
import { useMarks } from './marks/useMarks';
import { placedMarkers } from '@/lib/edit/markers';
import { itemsOf, pickedOf, stillThere } from '@/lib/edit/selection';
import { chaptersInEdit } from '@/lib/edit/chapters';
import { useEditDoc } from './useEditDoc';
import { useEditorKeys } from './useEditorKeys';
import { useEditorOps } from './useEditorOps';
import { soundLanes, soundsHeight } from './timeline/SoundRows';
import { useAutoVersions } from './versions/useAutoVersions';
import { usePlayer } from './usePlayer';
import { useCleanSound } from './sound/useCleanSound';
import { useSteady } from './picture/useSteady';
import { useSources, useWordSources } from './sources/useSources';
import { useTemplateOnOpen } from './templates/useTemplateOnOpen';
import { SELECTED, FOCUS } from '../ui';
import { rovingKeyDown } from '@/lib/a11y/roving';
import { doingOf } from '@/lib/edit/collab';
import { useEditRoom } from './collab/useEditRoom';
import { PeopleHere } from './collab/PeopleHere';
import { ClashBar } from './collab/ClashBar';
import { useFollow } from './collab/useFollow';
import { FollowFrame } from './collab/FollowFrame';

const PANEL_IDS = SIDE_PANELS.map((p) => p.id);

/**
 * The video and podcast editor's workspace.
 *
 * Layout, from the editors people already know (Descript, Riverside's
 * editor, CapCut, Premiere): the preview on top, the timeline across the
 * bottom, and a panel at the right for whatever is being adjusted; every
 * edge between them drags. Behaviour borrowed with it: nothing is ever
 * destroyed (a cut can be brought back from the cut itself, as in Descript
 * and Riverside), the timeline is magnetic (CapCut, Final Cut), J/K/L and
 * I/O work as in Premiere, and there is no Save button: every change saves
 * itself and the top bar always says where that stands.
 * Research: docs/editor/EDITOR_RESEARCH.txt.
 *
 * SEAMS FOR WHAT COMES NEXT (nothing here is a placeholder; each is a place
 * to plug into):
 * - `Editor` (editor.ts): the one object every part receives: take, document
 *   store, player, selection, commands. New features take it and nothing else.
 * - Right-hand panels: add to SIDE_PANELS in panels.ts (Transcript, Captions,
 *   Music, Layouts, Export). Tabs appear once there are two.
 * - Commands: useEditorOps.ts. Editing by transcript and removing fillers or
 *   silences are `deleteRange` calls on the same store (lib/edit/doc.ts);
 *   each `store.commit(next, label)` is one undo step and one autosave.
 * - Preview layers: Preview takes `overlay` and `captions` nodes drawn above
 *   the people in canvas percent; a SceneRenderer/LayerStage showing
 *   doc.overlays at the current SOURCE time goes in `overlay`.
 * - Layouts per section: doc.layouts is already rendered (lib/edit/layout.ts);
 *   a UI only has to write entries.
 * - Sound: every voice already runs through Web Audio (lib/edit/player/
 *   channel.ts AudioGraph), where music, ducking and loudness preview attach.
 * - Timeline rows: timeline/Rows.tsx draws the layout row and the overlay
 *   lanes under the clips; captions and music rows go under those the same
 *   way (geometry.ts rowTop / rowsHeight).
 * - Added on top: doc.overlays (lib/edit/overlays.ts) are drawn by
 *   overlays/OverlayStage.tsx. Entry and exit animations and transitions
 *   belong there and in the layer's own data; nothing is shown for them yet.
 */

function Ready({ edit, source, added, access }: { edit: Edit; source: EditSource; added: PlacedSource[]; access: EditAccess }) {
  const store = useEditDoc(edit, access.canEdit);
  // Sound clean-up: the preview plays each voice's cleaned copy once the server has made it (sound/useCleanSound.ts).
  // Added sources are known once loaded (useSources); their voices are cleaned the same way.
  const [loaded, setLoaded] = useState<EditSource[]>([]);
  const voices = useMemo(() => [source, ...loaded], [source, loaded]);
  const { clean } = useCleanSound(voices, store.doc);
  // Steady picture: cameras set to steady play their steadied copy once the server has made it (picture/useSteady.ts).
  const { steady } = useSteady(voices, source.recordingId, store.doc);
  const prepared = useCallback((s: EditSource) => steady(clean(s)), [steady, clean]);
  const heard = useMemo(() => prepared(source), [prepared, source]);
  const { player, state } = usePlayer(heard, store.doc);
  const sources = useSources(edit.id, source, added, store.doc, player, prepared);
  useEffect(() => { setLoaded([...sources.added.values()]); }, [sources.added]);
  const wordSources = useWordSources(source, store.doc);
  const [selection, setSelection] = useState<Selection>(null);
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const addSource = useCallback(() => setAdding(true), []);
  // A notification about a comment opens the edit with ?comment=<id>: start on the Comments panel.
  const [panel, setPanel] = useState(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('comment') ? COMMENTS_PANEL : SIDE_PANELS[0].id));
  const [timelineH, setTimelineH, resetTimelineH] = useStoredSize('edit-timeline', 270, 170, 520);
  const [sideW, setSideW, resetSideW] = useStoredSize('edit-side', 300, 250, 460);
  const select = useCallback((s: Selection) => setSelection(s), []);
  const ops = useEditorOps(store, player, selection, select);
  useAutoVersions(edit.id, store);
  const view = useRef<TimelineView | null>(null);
  const { marks, pins } = useMarks(source.recordingId, store.doc, store);
  const keys = useKeymap();
  // Others in this edit (collab-coediting): presence, live merges of their saves, access re-checked by the server.
  const room = useEditRoom(edit.id, { store, player, selection, panel });
  // Following someone (Figma's observation mode): their playhead and panel; any own action stops it.
  const follow = useFollow({ peers: room.peers, player, panels: PANEL_IDS, setPanel, say: store.say });

  // A selection that no longer fits the document (after an undo, a delete) is dropped.
  const total = totalLength(store.doc);
  useEffect(() => {
    if (selection?.kind === 'clip' && !store.doc.clips.some((c) => c.id === selection.id)) setSelection(null);
    if (selection?.kind === 'range' && selection.to > total + 0.001) setSelection(null);
    if (selection?.kind === 'overlay' && !store.doc.overlays.some((o) => o.id === selection.id)) setSelection(null);
    if (selection?.kind === 'layout' && !store.doc.layouts.some((l) => l.id === selection.id)) setSelection(null);
    if (selection?.kind === 'angle' && !(store.doc.angles ?? []).some((l) => l.id === selection.id)) setSelection(null);
    if (selection?.kind === 'sound' && !store.doc.sounds.some((s) => s.id === selection.id)) setSelection(null);
    if (selection?.kind === 'join' && !store.doc.clips.slice(1).some((c) => c.id === selection.id)) setSelection(null);
    if (selection?.kind === 'marker' || selection?.kind === 'many') {
      const items = itemsOf(selection);
      const kept = stillThere(store.doc, items, new Set(placedMarkers(store.doc, marks.studio).map((m) => m.id)));
      if (kept.length !== items.length) setSelection(pickedOf(kept) as Selection);
    }
    if (selection?.kind === 'chapter' && !chaptersInEdit(store.doc, marks.lists).shown.some((c) => c.key === selection.key)) setSelection(null);
  }, [selection, store.doc, total, marks]);
  const { notice, clearNotice } = store;
  useEffect(() => { if (!notice) return; const t = window.setTimeout(clearNotice, 2400); return () => window.clearTimeout(t); }, [notice, clearNotice]);

  const editor: Editor | null = useMemo(
    () => (player ? { editId: edit.id, source, store, player, playing: state, selection, select, ops, pins, marks, keys, show: setPanel, addSource, sources, wordSources, peers: room.peers, changeMarks: room.marks } : null),
    [edit.id, source, store, player, state, selection, select, ops, pins, marks, keys, addSource, sources, wordSources, room.peers, room.marks],
  );
  // A new edit started from a template in the Library (?template=): applied once, one undo step.
  useTemplateOnOpen(editor);
  const toggleHelp = useCallback(() => setHelp((v) => !v), []);
  // What the export sheet starts from: the playhead (a still), the picked part (a range), the take's chapters.
  const exportWhere = useCallback((): ExportWhere => ({
    at: player?.time ?? 0, range: pickedRange(selection, store.doc), chapters: pins.filter((p) => p.kind === 'chapter').length,
    // Captions and transcripts as files: the words' sources, the chapters where they play, the people's names.
    text: {
      sources: wordSources, chapters: chaptersInEdit(store.doc, marks.lists).shown.map((ch) => ({ start: ch.edited, title: ch.title })),
      names: Object.fromEntries(sources.people.map((p) => [p.id, p.name])),
    },
  }), [player, selection, store.doc, pins, wordSources, marks.lists, sources.people]);
  useEditorKeys(editor, view, toggleHelp, help || adding);
  const Panel = (SIDE_PANELS.find((p) => p.id === panel) ?? SIDE_PANELS[0]).Panel;
  // The timeline grows by itself for the first rows of added sources (up to four), so they are seen without scrolling; past that it scrolls.
  const timelineShown = Math.max(timelineH, editor ? timelineNeeds(sources.people.length, Math.min(4, overlayLanes(editor).count) + punchRows(store.doc) + angleRows(editor)) + soundsHeight(Math.min(2, soundLanes(store.doc).count)) : 0);

  return (
    <main aria-label="Editor" className="fixed inset-0 flex flex-col overflow-hidden bg-[#ECEDEF] text-black">
      <TopBar source={sources.combined} store={store} onHelp={toggleHelp} exportWhere={exportWhere} keyHint={keys.hint}
        people={<PeopleHere peers={room.peers} viewers={room.viewers} following={follow.leader?.cid ?? null} onFollow={follow.follow} readOnly={store.readOnly} mine={doingOf(panel, selection?.kind ?? null, !store.readOnly)} />} />
      {follow.leader && <FollowFrame leader={follow.leader} onStop={follow.stop} />}
      {store.save === 'conflict' && <ConflictBar />}
      {store.clash && <ClashBar clash={store.clash} onMine={store.keepMyVersion} onDismiss={store.dismissClash} />}
      {/* Music may be in this take's computer sound (rec-music-filter): one calm line, mute a stretch. */}
      <MusicNotice recordingId={source.recordingId} className="mx-3 mt-2" />
      {editor && (
        <>
          <div className="flex min-h-0 flex-1">
            <div className="relative flex min-w-0 flex-1 flex-col">
              <Preview editor={editor} overlay={<><OverlayStage editor={editor} /><AnnotationLayer playing={editor.playing.playing} /></>} captions={<CaptionLayer editor={editor} />} />
              <p aria-live="polite" className={`pointer-events-none absolute bottom-16 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black px-3 py-1.5 text-[12px] font-medium text-white transition-opacity ${notice ? 'opacity-100' : 'opacity-0'}`}>{notice ?? ''}</p>
            </div>
            <Splitter axis="x" invert label="Resize the side panel" size={sideW} onSize={setSideW} onReset={resetSideW} />
            <aside aria-label={SIDE_PANELS.length > 1 ? 'Panels' : SIDE_PANELS[0].label} className="flex shrink-0 flex-col border-l border-[#E3E5E8] bg-[#F7F8F9]" style={{ width: sideW }}>
              {SIDE_PANELS.length > 1 ? (
                <div role="tablist" aria-label="Panels" onKeyDown={(e) => rovingKeyDown(e, '[role="tab"]', { activate: true })} className="flex flex-wrap gap-1 border-b border-[#E3E5E8] bg-white p-1.5">
                  {SIDE_PANELS.map((p) => <button key={p.id} type="button" role="tab" id={`edit-tab-${p.id}`} aria-controls="edit-panel" aria-selected={panel === p.id} tabIndex={panel === p.id ? 0 : -1} onClick={() => setPanel(p.id)} className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] ${panel === p.id ? SELECTED : 'hover:bg-[#F1F2F4]'} ${FOCUS}`}><p.Icon size={14} aria-hidden /> {p.label}</button>)}
                </div>
              ) : <h2 className="border-b border-[#E3E5E8] bg-white px-4 py-3 text-[14px] font-semibold">{SIDE_PANELS[0].label}</h2>}
              <div id="edit-panel" role={SIDE_PANELS.length > 1 ? 'tabpanel' : undefined} aria-labelledby={SIDE_PANELS.length > 1 ? `edit-tab-${panel}` : undefined} className="min-h-0 flex-1 overflow-y-auto"><Panel editor={editor} /></div>
            </aside>
          </div>
          <Splitter axis="y" invert label="Resize the timeline" size={timelineH} onSize={setTimelineH} onReset={resetTimelineH} />
          <div className="flex shrink-0 flex-col border-t border-[#E3E5E8]" style={{ height: timelineShown }}><Timeline editor={editor} viewRef={view} /></div>
        </>
      )}
      {editor && <AddSource editor={editor} open={adding} onClose={() => setAdding(false)} />}
      {help && <ShortcutSheet keymap={keys} onClose={() => setHelp(false)} />}
    </main>
  );
}

/** True when the window is wide enough for the workspace. */
function useWideEnough(): boolean | null {
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const q = window.matchMedia('(min-width: 900px)');
    const sync = () => setWide(q.matches);
    sync();
    q.addEventListener('change', sync);
    return () => q.removeEventListener('change', sync);
  }, []);
  return wide;
}

export function EditWorkspace({ edit, source, sources = [], access = { canEdit: true, role: 'editor' } }: { edit: Edit; source: EditSource; /** Added sources the edit plays from. */ sources?: PlacedSource[]; /** Viewers get the editor read only. */ access?: EditAccess }) {
  const wide = useWideEnough();
  if (wide === null) return null;
  if (!wide) {
    return (
      <div className="grid min-h-screen place-items-center bg-white p-8 text-center">
        <div>
          <p className="font-tape-display text-[24px] font-medium tracking-[-0.02em]">The editor needs a wider window</p>
          <p className="mt-2 text-[15px] text-[#4A4E55]">Make this window wider, or open the edit on a computer. Your edit is saved.</p>
        </div>
      </div>
    );
  }
  return <Ready edit={edit} source={source} added={sources} access={access} />;
}
