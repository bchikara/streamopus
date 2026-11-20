'use client';

import { AddSourceDialog } from '@/components/tape/setups/scenes/AddSourceDialog';
import { worksAfterRecording } from '@/components/tape/setups/scenes/sources';
import type { Editor } from '../editor';
import { useEditorKit } from './kit';
import { addKind, reuseLayer } from './ops';

/**
 * Adding to an edit uses the same "Add a source" dialog as the scene editor,
 * so there is one catalogue to learn: images, video, slideshows, text, shapes,
 * web pages, scenes and Cue's widgets. Sources that need a live device or the
 * people in the call are left out. "Add an existing one" offers the layers of
 * the person's own scenes: a show's lower third, logo or ticker goes straight
 * into the edit. What is added starts at the playhead (every editor's rule:
 * click adds at the playhead, the canvas places it, the timeline times it).
 */
export function AddSource({ editor, open, onClose }: { editor: Editor; open: boolean; onClose: () => void }) {
  const kit = useEditorKit();
  return <AddSourceDialog open={open} scenes={kit.scenes} currentSceneId="" onClose={onClose} filter={worksAfterRecording} onAdd={(kind, name) => addKind(editor, kind, name)} onReuse={(layer) => reuseLayer(editor, layer)} />;
}
