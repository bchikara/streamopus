'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react';
import { Loader2, VolumeX } from 'lucide-react';
import { mixOf, sourceToEdited, totalLength, type Removed } from '@/lib/edit/doc';
import { peakRate } from '@/lib/edit/timeline';
import type { Editor } from '../editor';
import { Clips } from './Clips';
import { addFromBin, BIN_DRAG } from '../sources/ops';
import { blocksOf, type Block, GRIP_H, GUTTER_W, laneHeight, PAD_X, ROW_GAP, ROW_H, ROWS_PAD, rowsHeight, RULER_H, TRACK_TOP } from './geometry';
import { overlayLanes, Rows } from './Rows';
import { PunchRow, punchRows } from './PunchRow';
import { AngleRow, angleRows } from '../multicam/AngleRow';
import { SOUND_H, soundLanes, SoundRows, soundsHeight } from './SoundRows';
import { CutCard, CutPoints, cutsOf, Playhead } from './Marks';
import { PeerMarks } from '../collab/PeerMarks';
import { MarkerStrip } from '../marks/MarkerStrip';
import { ChatPeaks } from '../marks/ChatPeaks';
import { AssistMarks } from '../assist/AssistMarks';
import { CommentPins } from '../comments/CommentPins';
import { SelectionChip } from '../selection/SelectionChip';
import { Toolbar } from './Toolbar';
import { ShotTicks, useShots } from './ShotTicks';
import { Joins } from './Joins';
import { RollZones } from '../trim/RollZones';
import { TrimHint } from '../trim/TrimHint';
import { usePeaks } from './usePeaks';
import { useTimelineDrag } from './useTimelineDrag';
import { useTimelineView, type TimelineView } from './useTimelineView';
import { WaveCanvas, type WaveCanvasHandle } from './WaveCanvas';

/**
 * The timeline: the edit laid out in EDITED time, one block per kept clip
 * with each person's waveform inside it, the way Riverside's and Descript's
 * multitrack timelines show a conversation (one lane per speaker, cuts
 * applied to everyone together so people stay in sync). It is "magnetic":
 * clips always sit end to end, so a delete closes up and nothing can be
 * left as a gap of black (Final Cut's and CapCut's main track).
 *
 * Long takes: clips outside the view are not rendered and waveforms are
 * painted only for the visible pixels (drawTimeline.ts).
 */

/** The file a person's waveform is drawn from: their voice, else the camera file that carries it. */
const voiceTrack = (p: Editor['source']['people'][number]) => p.audio?.trackId ?? (p.video?.hasAudio ? p.video.trackId : undefined);

type Peaks = ReturnType<typeof usePeaks>;

/** Each person's waveform at the detail the zoom needs, as lanes for the canvas: one lane per person, with their sound in every source they are in. */
function useLanes(editor: Editor, pps: number) {
  const { people, added } = editor.sources;
  const refs = editor.store.doc.sources;
  const placed = useMemo(() => (refs ?? []).flatMap((r) => { const s = added.get(r.id); return s ? [{ at: r.at, people: s.people }] : []; }), [refs, added]);
  const tracks = useMemo(() => [
    ...editor.source.people.map(voiceTrack),
    ...placed.flatMap((s) => s.people.map(voiceTrack)),
  ].filter((id): id is string => Boolean(id)), [editor.source.people, placed]);
  const peaks = usePeaks(tracks, peakRate(pps));
  const lanes = people.map((p) => {
    const own = editor.source.people.find((q) => q.id === p.id);
    const id = own ? voiceTrack(own) : undefined;
    const waves = new Map(placed.map((s) => { const q = s.people.find((x) => x.id === p.id); const t = q ? voiceTrack(q) : undefined; return [s.at, t ? peaks.waveOf(t) : null] as const; }));
    return { wave: id ? peaks.waveOf(id) : null, waves, muted: mixOf(editor.store.doc, p.id).muted };
  });
  return { peaks, lanes };
}

/** The names down the left, one per lane. */
function Gutter({ editor, peaks, laneH, height, rows, sounds }: { editor: Editor; peaks: Peaks; laneH: number; height: number; /** Names of the rows under the clips. */ rows: string[]; /** How many sound lanes follow them. */ sounds: number }) {
  return (
    <ul aria-label="People in the take" className="shrink-0 border-r border-[#E3E5E8] bg-white" style={{ width: GUTTER_W, paddingTop: TRACK_TOP + GRIP_H, minHeight: height }}>
      {editor.sources.people.map((p) => {
        const id = voiceTrack(p);
        const muted = mixOf(editor.store.doc, p.id).muted;
        return (
          <li key={p.id} className="flex items-center gap-1.5 px-3 text-[12px] font-medium text-[#2B2E33]" style={{ height: laneH }}>
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-black bg-[#C7F000] text-[10px] font-bold" aria-hidden>{p.name.charAt(0).toUpperCase()}</span>
            <span className={`truncate ${muted ? 'text-[#6B6F76]' : ''}`}>{p.name}</span>
            {muted && <VolumeX size={12} className="shrink-0 text-[#6B6F76]" aria-label="Muted" />}
            {id && peaks.stateOf(id) === 'loading' && !peaks.waveOf(id) && <Loader2 size={11} className="shrink-0 animate-spin text-[#6B6F76]" aria-label="Drawing the sound" />}
          </li>
        );
      })}
      {rows.map((label, i) => <li key={label} className="flex items-center px-3 text-[11px] font-medium text-[#6B6F76]" style={{ height: ROW_H, marginTop: i === 0 ? ROWS_PAD : ROW_GAP }}>{label}</li>)}
      {sounds > 0 && <li className="flex items-start px-3 pt-2 text-[11px] font-medium text-[#6B6F76]" style={{ height: sounds * (SOUND_H + ROW_GAP) - ROW_GAP, marginTop: ROWS_PAD }}>Sound</li>}
    </ul>
  );
}

/** Drawn over the clips while something is selected or dragged: the selected range, the snap line, where a moved clip will land. */
function Guides({ range, snapX, dropX, pps, trackH, height }: { range: { from: number; to: number } | null; snapX: number | null; dropX: number | null; pps: number; trackH: number; height: number }) {
  return (
    <>
      {range && <div data-testid="edit-range" aria-hidden className="pointer-events-none absolute z-[4] border-x-2 border-black bg-[#C7F000]/40" style={{ left: PAD_X + range.from * pps, width: Math.max(1, (range.to - range.from) * pps), top: TRACK_TOP, height: trackH }} />}
      {snapX !== null && <div aria-hidden className="pointer-events-none absolute z-[5] w-px bg-[#FF3B1F]" style={{ left: snapX, top: RULER_H, height: height - RULER_H }} />}
      {dropX !== null && <div aria-hidden className="pointer-events-none absolute z-[5] w-[3px] -translate-x-1/2 rounded-full bg-black" style={{ left: dropX, top: TRACK_TOP - 3, height: trackH + 6 }} />}
    </>
  );
}

/**
 * A take or file dragged from the media bin (sources/MediaPanel.tsx) lands between two clips: the
 * line shows where, as on CapCut's and Final Cut's main track, and what follows moves on.
 */
function useBinDrop(editor: Editor, blocks: Block[]) {
  const [index, setIndex] = useState<number | null>(null);
  const at = (e: DragEvent<HTMLDivElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    return blocks.filter((b) => b.x + b.w / 2 < x).length;
  };
  const ours = (e: DragEvent<HTMLDivElement>) => e.dataTransfer.types.includes(BIN_DRAG);
  return {
    index,
    handlers: {
      onDragOver: (e: DragEvent<HTMLDivElement>) => { if (!ours(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; const i = at(e); if (i !== index) setIndex(i); },
      onDragLeave: (e: DragEvent<HTMLDivElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIndex(null); },
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        if (!ours(e)) return;
        e.preventDefault();
        setIndex(null);
        try {
          const item = JSON.parse(e.dataTransfer.getData(BIN_DRAG)) as { id: string; name: string };
          void addFromBin(editor, { id: item.id, name: item.name, own: false }, { index: at(e) });
        } catch { editor.store.say('That could not be added. Use Add in the Media panel.'); }
      },
    },
  };
}

export function Timeline({ editor, viewRef }: { editor: Editor; /** Filled with the view's zoom controls, for the keyboard. */ viewRef: RefObject<TimelineView | null> }) {
  const { store, source, player, select, selection } = editor;
  const doc = store.doc;
  const total = totalLength(doc);
  // The view's state lives here, not in the workspace: zooming and scrolling re-render the timeline alone.
  const view = useTimelineView(total);
  useEffect(() => { viewRef.current = view; return () => { viewRef.current = null; }; });
  const drag = useTimelineDrag(editor, view);
  const canvas = useRef<WaveCanvasHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const [openCut, setOpenCut] = useState<Removed | null>(null);
  const people = editor.sources.people;
  const laneH = laneHeight(people.length);
  const trackH = GRIP_H + people.length * laneH;
  const trackBottom = TRACK_TOP + trackH + 6;
  // Under the clips: the layout row, then one row per lane of overlays.
  const added = overlayLanes(editor).count;
  const sounds = soundLanes(doc).count;
  // Punch-ins get a Zoom row right under the clips when there are any (PunchRow.tsx); the other rows move down by it.
  const zoomRow = punchRows(doc);
  // Multicam: a Camera row first under the clips when a source is multicam (multicam/AngleRow.tsx).
  const camRow = angleRows(editor);
  const upper = camRow + zoomRow;
  const rowsTop = TRACK_TOP + trackH + ROWS_PAD + upper * (ROW_H + ROW_GAP);
  const height = TRACK_TOP + trackH + rowsHeight(upper + 1 + added) + soundsHeight(sounds) + 6;
  const { peaks, lanes } = useLanes(editor, view.pps);
  const shotTimes = useShots(editor);
  const blocks = useMemo(() => blocksOf(doc, view.pps, drag.ghost), [doc, view.pps, drag.ghost]);
  const cuts = useMemo(() => cutsOf(doc, source.duration, blocks), [doc, source.duration, blocks]);
  const shift = drag.ghost ? drag.ghost.sec * view.pps : 0;
  const width = PAD_X * 2 + total * view.pps + Math.abs(shift);
  const { scroller, node, setScrollLeft } = view;
  useEffect(() => {
    if (!node) return;
    const onScroll = () => { canvas.current?.redraw(node.scrollLeft); setScrollLeft(node.scrollLeft); setOpenCut(null); };
    node.addEventListener('scroll', onScroll, { passive: true });
    return () => node.removeEventListener('scroll', onScroll);
  }, [node, setScrollLeft]);
  // A cut that is gone (restored, undone) closes its card.
  useEffect(() => { if (openCut && !cuts.some((c) => c.gap.start === openCut.start && c.gap.end === openCut.end)) setOpenCut(null); }, [cuts, openCut]);

  const snapAt = drag.snapAt === null ? null : sourceToEdited(doc, drag.snapAt);
  const drop = drag.moving ? blocks.filter((b) => b.span.clip.id !== drag.moving?.id)[drag.moving.index] : undefined;
  const bin = useBinDrop(editor, blocks);
  const dropX = drag.moving ? (drop ? drop.x : PAD_X + total * view.pps) : bin.index !== null ? (blocks[bin.index]?.x ?? PAD_X + total * view.pps) : null;
  const card = openCut ? cuts.find((c) => c.gap.start === openCut.start && c.gap.end === openCut.end) : undefined;
  const shownFrom = view.scrollLeft - view.viewW;
  const shownTo = view.scrollLeft + view.viewW * 2;
  return (
    <section ref={root} aria-label="Timeline" className="relative flex min-h-0 flex-1 flex-col bg-[#F7F8F9]">
      <Toolbar editor={editor} view={view} shots={shotTimes} />
      <div className="flex min-h-0 flex-1 overflow-y-auto">
        <Gutter editor={editor} peaks={peaks} laneH={laneH} height={height} rows={[...(camRow ? ['Camera'] : []), ...(zoomRow ? ['Zoom'] : []), 'Layout', ...(added ? ['Added'] : [])]} sounds={sounds} />
        <div ref={view.attach} data-testid="edit-scroller" className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden" style={{ minHeight: height }}>
          <div onPointerDown={drag.onPointerDown} {...bin.handlers} data-testid="edit-track" className="relative touch-pan-x select-none" style={{ width: Math.max(width, view.viewW), height }}>
            <div data-role="ruler" className="absolute inset-x-0 top-0 z-[2] cursor-pointer border-b border-[#E3E5E8]" style={{ height: RULER_H }} />
            <div className="absolute inset-0"><Clips editor={editor} blocks={blocks} moving={drag.moving} height={trackH} from={shownFrom} to={shownTo} /></div>
            <div className="pointer-events-none absolute inset-0"><WaveCanvas ref={canvas} scene={{ width: view.viewW, height: trackBottom, pps: view.pps, total, blocks, lanes, laneH, lifted: drag.moving ?? undefined }} /></div>
            <Guides range={selection?.kind === 'range' ? selection : null} snapX={snapAt === null ? null : PAD_X + snapAt * view.pps + shift} dropX={dropX} pps={view.pps} trackH={trackH} height={height} />
            {camRow > 0 && <AngleRow editor={editor} pps={view.pps} top={TRACK_TOP + trackH + ROWS_PAD} from={shownFrom} to={shownTo} />}
            {zoomRow > 0 && <PunchRow editor={editor} pps={view.pps} top={TRACK_TOP + trackH + ROWS_PAD + camRow * (ROW_H + ROW_GAP)} from={shownFrom} to={shownTo} />}
            <Rows editor={editor} view={view} top={rowsTop} height={height} from={shownFrom} to={shownTo} />
            <SoundRows editor={editor} view={view} top={TRACK_TOP + trackH + rowsHeight(upper + 1 + added) + ROWS_PAD} height={height} from={shownFrom} to={shownTo} />
            <ChatPeaks editor={editor} pps={view.pps} from={shownFrom} to={shownTo} />
            <MarkerStrip editor={editor} pps={view.pps} from={shownFrom} to={shownTo} />
            <CommentPins editor={editor} pps={view.pps} from={shownFrom} to={shownTo} />
            <ShotTicks ticks={shotTimes} pps={view.pps} from={shownFrom} to={shownTo} />
            <Joins editor={editor} pps={view.pps} trackH={trackH} from={shownFrom} to={shownTo} />
            <AssistMarks editor={editor} pps={view.pps} trackH={trackH} from={shownFrom} to={shownTo} />
            {!drag.ghost && !drag.moving && <RollZones editor={editor} pps={view.pps} trackH={trackH} from={shownFrom} to={shownTo} />}
            <CutPoints cuts={cuts} open={openCut} from={shownFrom} to={shownTo} onOpen={(gap) => { setOpenCut(gap); if (gap) select(null); }} />
            <PeerMarks peers={editor.peers} marks={editor.changeMarks} doc={editor.store.doc} pps={view.pps} height={height} />
            <Playhead player={player} pps={view.pps} height={height} total={total} scroller={scroller} />
            {drag.marquee && <div aria-hidden data-testid="edit-marquee" className="pointer-events-none absolute z-[8] rounded-[3px] border-[1.5px] border-dashed border-black bg-[#C7F000]/20" style={{ left: drag.marquee.x, top: drag.marquee.y, width: drag.marquee.w, height: drag.marquee.h }} />}
          </div>
        </div>
      </div>
      <SelectionChip editor={editor} />
      <TrimHint />
      {card && openCut && (
        <CutCard gap={openCut} left={Math.max(8, Math.min((root.current?.clientWidth ?? 0) - 244, GUTTER_W + card.x - (scroller.current?.scrollLeft ?? 0) - 118))} top={44 + TRACK_TOP + GRIP_H + 8}
          onRestore={() => { editor.ops.restore(openCut); setOpenCut(null); }} onClose={() => setOpenCut(null)} />
      )}
    </section>
  );
}
