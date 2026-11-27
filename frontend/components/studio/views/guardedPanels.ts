import RawChatSidebar from '@/components/studio/ChatSidebar';
import { ParticipantsSidebar as RawParticipants } from '@/components/studio/ParticipantsSidebar';
import { MediaSidebar as RawMedia } from '@/components/studio/sidebars';
import { StreamPreviewPanel as RawStreamPreview } from '@/components/stage/StreamPreviewPanel';
import { StreamHealthPanel as RawStreamHealth } from '@/components/studio/health/StreamHealthPanel';
import { ScriptEditorPanel as RawScript } from '@/components/studio/ScriptEditorPanel';
import { withPanelBoundary } from '@/components/studio/PanelBoundary';

/**
 * The studio's always-mounted side panels, each in its own error boundary
 * (components/studio/PanelBoundary.tsx): a crash in one shows a calm line in
 * its place and is reported, the call and recording carry on. The lazily
 * loaded panels get the same boundary in ./lazyPanels.tsx, the meeting room's
 * panels in components/studio/meeting/MeetingStudio.tsx.
 */
export const ChatSidebar = withPanelBoundary(RawChatSidebar, 'chat');
export const ParticipantsSidebar = withPanelBoundary(RawParticipants, 'people');
export const MediaSidebar = withPanelBoundary(RawMedia, 'media');
export const StreamPreviewPanel = withPanelBoundary(RawStreamPreview, 'stream');
export const StreamHealthPanel = withPanelBoundary(RawStreamHealth, 'health');
export const ScriptEditorPanel = withPanelBoundary(RawScript, 'script');
