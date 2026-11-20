import { LayoutGrid, Layers, Users } from 'lucide-react';
import type { SidePanel } from './editor';
import { LayoutPanel } from './layout/LayoutPanel';
import { AddedPanel } from './overlays/AddedPanel';
import { ADDED_PANEL, LAYOUT_PANEL } from './overlays/ops';
import { PeoplePanel } from './PeoplePanel';
import { EditorTranscript } from './transcript/EditorTranscript';
import { FileText } from 'lucide-react';

/**
 * The right-hand panels. To add one (Transcript, Captions, Music,
 * Export...), write a component that takes `{ editor }` and list it here;
 * the workspace shows tabs as soon as there is more than one.
 */
export const SIDE_PANELS: SidePanel[] = [
  { id: 'people', label: 'People', Icon: Users, Panel: PeoplePanel },
  { id: 'transcript', label: 'Transcript', Icon: FileText, Panel: EditorTranscript },
  { id: LAYOUT_PANEL, label: 'Layout', Icon: LayoutGrid, Panel: LayoutPanel },
  { id: ADDED_PANEL, label: 'Added', Icon: Layers, Panel: AddedPanel },
];
