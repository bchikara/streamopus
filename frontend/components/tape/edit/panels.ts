import { LayoutGrid, Layers, Users } from 'lucide-react';
import type { SidePanel } from './editor';
import { LayoutPanel } from './layout/LayoutPanel';
import { AddedPanel } from './overlays/AddedPanel';
import { ADDED_PANEL, LAYOUT_PANEL } from './overlays/ops';
import { PeoplePanel } from './PeoplePanel';
import { EditorTranscript } from './transcript/EditorTranscript';
import { Captions, FileText } from 'lucide-react';
import { CAPTIONS_PANEL } from './captions/CaptionLayer';
import { CaptionsPanel } from './captions/CaptionsPanel';
import { History, Music } from 'lucide-react';
import { SOUND_PANEL } from './sound/ops';
import { SoundPanel } from './sound/SoundPanel';
import { VERSIONS_PANEL, VersionsPanel } from './versions/VersionsPanel';
import { Clapperboard } from 'lucide-react';
import { MEDIA_PANEL } from './sources/ops';
import { MediaPanel } from './sources/MediaPanel';
import { Blend } from 'lucide-react';
import { TRANSITIONS_PANEL } from './transitions/ops';
import { TransitionsPanel } from './transitions/TransitionsPanel';
import { Heading } from 'lucide-react';
import { TITLES_PANEL } from './titles/ops';
import { TitlesPanel } from './titles/TitlesPanel';
import { ListOrdered } from 'lucide-react';
import { MARKS_PANEL } from './marks/ops';
import { ChaptersPanel } from './marks/ChaptersPanel';
import { LayoutTemplate } from 'lucide-react';
import { TEMPLATES_PANEL } from './templates/useTemplates';
import { TemplatesPanel } from './templates/TemplatesPanel';
import { MessageSquare } from 'lucide-react';
import { COMMENTS_PANEL, CommentsPanel } from './comments/CommentsPanel';
import { MessagesSquare, Sparkles } from 'lucide-react';
import { ASSIST_PANEL, AssistPanel } from './assist/AssistPanel';
import { CHAT_PANEL, ChatPanel } from './comments/ChatPanel';

/**
 * The right-hand panels. To add one (Transcript, Captions, Music,
 * Export...), write a component that takes `{ editor }` and list it here;
 * the workspace shows tabs as soon as there is more than one.
 */
export const SIDE_PANELS: SidePanel[] = [
  { id: 'people', label: 'People', Icon: Users, Panel: PeoplePanel },
  { id: MEDIA_PANEL, label: 'Media', Icon: Clapperboard, Panel: MediaPanel },
  { id: 'transcript', label: 'Transcript', Icon: FileText, Panel: EditorTranscript },
  // Ask the editor: proposals to review and apply (assist/AssistPanel.tsx).
  { id: ASSIST_PANEL, label: 'Ask', Icon: Sparkles, Panel: AssistPanel },
  { id: CAPTIONS_PANEL, label: 'Captions', Icon: Captions, Panel: CaptionsPanel },
  { id: LAYOUT_PANEL, label: 'Layout', Icon: LayoutGrid, Panel: LayoutPanel },
  { id: TITLES_PANEL, label: 'Titles', Icon: Heading, Panel: TitlesPanel },
  { id: ADDED_PANEL, label: 'Added', Icon: Layers, Panel: AddedPanel },
  { id: TRANSITIONS_PANEL, label: 'Transitions', Icon: Blend, Panel: TransitionsPanel },
  { id: SOUND_PANEL, label: 'Sound', Icon: Music, Panel: SoundPanel },
  { id: VERSIONS_PANEL, label: 'Versions', Icon: History, Panel: VersionsPanel },
  { id: MARKS_PANEL, label: 'Chapters', Icon: ListOrdered, Panel: ChaptersPanel },
  { id: TEMPLATES_PANEL, label: 'Templates', Icon: LayoutTemplate, Panel: TemplatesPanel },
  { id: COMMENTS_PANEL, label: 'Comments', Icon: MessageSquare, Panel: CommentsPanel },
  // Viewer chat saved with the take (services/streamChat/persist.ts), placed on the edit.
  { id: CHAT_PANEL, label: 'Chat', Icon: MessagesSquare, Panel: ChatPanel },
];
