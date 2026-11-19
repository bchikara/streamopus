import { Users } from 'lucide-react';
import type { SidePanel } from './editor';
import { PeoplePanel } from './PeoplePanel';

/**
 * The right-hand panels. To add one (Transcript, Captions, Music, Layouts,
 * Export...), write a component that takes `{ editor }` and list it here;
 * the workspace shows tabs as soon as there is more than one.
 */
export const SIDE_PANELS: SidePanel[] = [
  { id: 'people', label: 'People', Icon: Users, Panel: PeoplePanel },
];
