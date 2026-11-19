/** The editor's keys, as shown in the shortcut list (the handling is in useEditorKeys.ts; keep the two together). */
export const SHORTCUTS: Array<{ group: string; keys: Array<[string, string]> }> = [
  { group: 'Playback', keys: [['Space', 'Play or pause'], ['L', 'Play forward; again for 2x, 4x'], ['J', 'Play backward; again for 2x, 4x'], ['K', 'Stop'], ['← / →', 'One frame back or forward'], ['Shift + ← / →', 'One second'], ['Home / End', 'Start or end of the edit']] },
  { group: 'Editing', keys: [['S or ⌘B', 'Split at the playhead'], ['I / O', 'Start or end a range at the playhead'], ['Delete', 'Delete the selection; the rest closes up'], ['Alt + ← / →', 'Move the selected clip earlier or later'], ['⌘Z / ⇧⌘Z', 'Undo, redo'], ['Esc', 'Clear the selection']] },
  { group: 'Timeline', keys: [['+ / −', 'Zoom in or out'], ['⌘ + scroll', 'Zoom at the pointer'], ['Shift + Z', 'Show the whole edit'], ['Drag across clips', 'Select a range'], ['Drag a clip’s top bar', 'Move the clip'], ['Drag a clip’s edge', 'Trim (hold ⌘ to not snap)'], ['?', 'This list']] },
];
