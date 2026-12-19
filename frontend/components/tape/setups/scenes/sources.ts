import {
  AlarmClock, AtSign, Bell, Box, FileCode2, Heading, Camera, Clock, Code, Disc3, Eye, Gamepad2, Globe, Goal, Grid2x2, Heart, Image as ImageIcon, Images, ListOrdered, MessageSquare,
  Layers, Mic, Monitor, MonitorPlay, MonitorUp, Music, Palette, PenLine, Play, Shapes, Rows3, ScrollText, Smile, Sparkles, Swords, Timer, Type, User, Vote, Wallet, type LucideIcon,
} from 'lucide-react';
import { MAX_SLIDES, type Layer, type LayerType } from '@/lib/stage/scene';
import { DESIGNS } from './designs';

/**
 * The Add source catalogue, modelled on Streamlabs Desktop's (docs/setups/07):
 * tabs, groups, a one-line hint per tile and a detail pane with what each
 * source supports. Everything listed works today: Cue draws its own widgets,
 * and widgets that need platform events come from a pasted Streamlabs or
 * StreamElements link until Cue's own arrive with platform sign-in.
 */

export type CatalogTab = 'all' | 'capture' | 'media' | 'widgets' | 'designs';
export interface SourceKind {
  id: string; type: LayerType; label: string; hint: string; description: string; supports: string[]; Icon: LucideIcon;
  tab: Exclude<CatalogTab, 'all'>; props?: Layer['props'];
  /** A design: several layers placed together (designs.ts), added as they are. */
  layers?: () => Layer[];
}
export interface SourceGroup { title: string; items: SourceKind[] }

const capture: SourceKind[] = [
  { id: 'camera', type: 'camera', tab: 'capture', label: 'Video capture', hint: 'Webcam or capture card', Icon: Camera, description: 'Any camera or capture card on this computer: built-in, USB, Elgato or similar for a PS5, Xbox, Switch or second PC.', supports: ['Any camera or capture card', 'Its own sound, in the mixer', 'Mirror, crop, rounded corners'] },
  { id: 'display', type: 'display', tab: 'capture', label: 'Screen or window', hint: 'Game, app or browser tab', Icon: Monitor, description: 'Your whole screen, one window or a browser tab. Use it for PC games, slides or apps.', supports: ['Screen, window or tab', 'Game sound with “Share audio”', 'Chosen when you go live'] },
  { id: 'desktop', type: 'desktop', tab: 'capture', label: 'Game or desktop audio', hint: 'Capture desktop sound', Icon: Gamepad2, description: 'The sound of your game, music or apps, without the picture.', supports: ['Windows: all system sound', 'Mac: a tab’s sound', 'Own level in the mixer'] },
  { id: 'audio', type: 'audio', tab: 'capture', label: 'Audio input', hint: 'Capture a microphone', Icon: Mic, description: 'An extra microphone, mixer or audio interface, mixed into the stream.', supports: ['Any input device', 'Level, mute and meter in the mixer'] },
  { id: 'web', type: 'web', tab: 'capture', label: 'Browser source', hint: 'Any web page', Icon: Globe, description: 'Any https page drawn into the scene, like a browser source in OBS.', supports: ['Overlays and widgets you already use', 'Runs in a sandbox'] },
];
const people: SourceKind[] = [
  { id: 'person', type: 'person', tab: 'capture', label: 'Person', hint: 'Host, a guest or the speaker', Icon: User, description: 'The host, a specific guest, or whoever is speaking, in a box you place.', supports: ['Follows the active speaker', 'Name tag'] },
  { id: 'grid', type: 'grid', tab: 'capture', label: 'Everyone on stage', hint: 'Automatic guest grid', Icon: Grid2x2, description: 'An automatic grid of everyone on stage who isn’t placed elsewhere.', supports: ['Re-flows as guests join', 'Name tags'] },
  { id: 'screen', type: 'screen', tab: 'capture', label: 'Shared screen', hint: 'From anyone on stage', Icon: MonitorUp, description: 'A screen shared by anyone on stage from the studio.', supports: ['Guests’ screens', 'Fit or fill'] },
];
const media: SourceKind[] = [
  { id: 'video', type: 'video', tab: 'media', label: 'Media file', hint: 'Intro, loop or BRB clip', Icon: Play, description: 'An intro, a loop or a BRB clip. MP4 (H.264) or WebM, up to 100 MB. iPhone HEVC videos need exporting as MP4 first.', supports: ['Loop or play once', 'Its sound, in the mixer'] },
  { id: 'sound', type: 'video', tab: 'media', label: 'Sound file', hint: 'Music, jingle or sound effect', Icon: Music, props: { sound: true, muted: false, loop: true }, description: 'Music, a jingle or a sound effect, heard in the stream. MP3, WAV or M4A, up to 100 MB. It starts when its scene goes on.', supports: ['Loop or play once', 'Volume and mute in the mixer', 'Heard, not shown'] },
  { id: 'image', type: 'image', tab: 'media', label: 'Image', hint: 'Logo, frame or overlay', Icon: ImageIcon, description: 'A logo, overlay or frame. PNG, JPG, GIF, WebP or SVG.', supports: ['Transparent PNG and GIF'] },
  { id: 'slideshow', type: 'slideshow', tab: 'media', label: 'Image slideshow', hint: 'Rotating images and clips', Icon: Images, description: 'Images and short silent clips that change every few seconds with a crossfade, slide or wipe, or a slide deck you click through live. Import a PDF to get one slide per page.', supports: [`Up to ${MAX_SLIDES} images or clips`, 'Crossfade, slide or wipe', 'Import slides from a PDF', 'On a timer or click through live'] },
  { id: 'text', type: 'text', tab: 'media', label: 'Text', hint: 'Titles and labels', Icon: Type, description: 'Titles, labels and messages in your own words.', supports: ['Font size, weight, colour', 'Background'] },
  { id: 'embed', type: 'web', tab: 'media', label: 'Video or slides link', hint: 'YouTube, Vimeo, Twitch clip, Slides', Icon: MonitorPlay, props: { url: '', widget: '', embed: 'link', sound: false }, description: 'A YouTube or Vimeo video, a Twitch clip or a Google Slides deck from its link, playing in the scene. Only these sites, in a sandbox.', supports: ['YouTube, Vimeo, Twitch clips, Google Slides', 'Muted unless you turn its sound on', 'Plays in the stream too'] },
  { id: 'color', type: 'color', tab: 'media', label: 'Shape', hint: 'Box, circle, bar, frame', Icon: Shapes, description: 'A filled shape with an optional outline: a box, circle, pill, hexagon or diamond, a bar or a frame around a camera.', supports: ['Fill and outline colours', 'Six shapes', 'Lines and bars'] },
];
const nesting: SourceKind[] = [
  { id: 'scene', type: 'scene', tab: 'media', label: 'Scene', hint: 'Another scene inside this one', Icon: Layers, description: 'Shows another scene of this setup, like OBS’s Scene source. Build an overlay once and reuse it everywhere.', supports: ['Edits flow to every scene using it', 'Move, resize and crop like any source'] },
];
const W = (kind: string, label: string, hint: string, Icon: LucideIcon, description: string, supports: string[]): SourceKind =>
  ({ id: `w-${kind}`, type: 'widget', tab: 'widgets', label, hint, Icon, description, supports, props: { kind } });
const cueWidgets: SourceKind[] = [
  W('countdown', 'Countdown', 'Starting soon timer', AlarmClock, 'Counts down to the time you set, then shows your message.', ['Any date and time', 'Message when it ends']),
  W('clock', 'Clock', 'Local time on screen', Clock, 'The current time in your time zone.', ['12 or 24 hour']),
  W('timer', 'Timer', 'Time since you went live', Timer, 'Counts up from when the show went live or the take started. Holds while a take is paused. The studio and the stream show the same time.', ['Since going live or since the take started', 'Same time in the studio and the stream']),
  W('lowerThird', 'Lower third', 'Name and title', Rows3, 'A name and a line under it, for guests, topics or links.', ['Accent colour', 'Two lines']),
  W('ticker', 'Ticker', 'Scrolling banner', ScrollText, 'A line of text that scrolls across the screen.', ['Speed', 'Colours']),
  W('goal', 'Goal bar', 'Progress to a goal', Goal, 'A progress bar towards a goal you update yourself, like a charity drive.', ['Title, current and target', 'Bar colour']),
  W('social', 'Social handles', 'Where to follow you', AtSign, 'Your YouTube, Twitch, X, Instagram, TikTok, LinkedIn and website, one at a time or all in a row. Set the handles once in the Brand tab.', ['From your brand kit', 'Cycle or row', 'Simple one-colour marks']),
  W('whiteboard', 'Whiteboard', 'The studio whiteboard', PenLine, 'The whiteboard you draw on in the studio, live: the page on screen now. Open it from Whiteboard in the studio.', ['Pen, shapes, text and sticky notes', 'Pages', 'Guests can draw when you allow it']),
  // Live code and 3D (lib/stage/liveSources.ts): set up here, driven live from the studio, the same on the stream.
  { id: 'w-code', type: 'widget', tab: 'widgets', label: 'Live code', hint: 'Code you type or paste live', Icon: FileCode2, props: { kind: 'code', code: '', lang: 'javascript', theme: 'dark', size: 1.6, lines: '', numbers: true }, description: 'Code with syntax colours, typed or pasted live from the studio. Point at lines while you talk; everyone in the studio and on the stream sees the same code.', supports: ['21 languages, dark or light', 'Point at lines', 'Kept with the session'] },
  { id: 'w-model', type: 'widget', tab: 'widgets', label: '3D model', hint: 'A .glb you turn live', Icon: Box, props: { kind: 'model', src: '', spin: false, yaw: 30, pitch: 15, zoom: 1, background: '#00000000' }, description: 'A 3D model (.glb, up to 25 MB). Turn and zoom it live from the studio; the stream follows your view. Auto-rotate turns it on its own.', supports: ['glTF 2.0 (.glb)', 'Drag to turn, scroll to zoom', 'Auto-rotate'] },
  { id: 'alerts', type: 'alerts', tab: 'widgets', label: 'Alerts', hint: 'Follows, subs, tips, raids', Icon: Bell, description: 'Thanks on screen when someone follows, subscribes, tips, raids or uses a chat command, one at a time. Fire a test from the Show panel in the studio.', supports: ['A text, colour, time and sound per kind', 'Plays one at a time, never overlapping', 'Read aloud (off by default; rude words and links skipped)'] },
  W('custom', 'Custom widget', 'Your HTML, CSS and JS', Code, 'Your own HTML, CSS and JavaScript, run in a sandbox.', ['Anything a web page can draw']),
];
const L = (kind: string, label: string, hint: string, Icon: LucideIcon, description: string): SourceKind =>
  ({ id: `l-${kind}`, type: 'web', tab: 'widgets', label, hint, Icon, description, supports: ['Paste its link from Streamlabs or StreamElements', 'Twitch, YouTube, Kick, Facebook (through that service)'], props: { url: '', widget: kind } });
const linkedWidgets: SourceKind[] = [
  L('alertbox', 'Alert box', 'Dynamic live alerts', Bell, 'On-screen thanks for follows, subs, tips, bits and raids.'),
  L('chatbox', 'Chat box', 'Chat on screen', MessageSquare, 'Your live chat drawn on the stream.'),
  L('eventlist', 'Event list', 'Recent supporters', ListOrdered, 'The latest follows, subs and tips.'),
  L('viewercount', 'Viewer count', 'Live viewers', Eye, 'How many people are watching.'),
  L('goals', 'Tip, sub or follower goal', 'Platform goals', Goal, 'A goal that fills from real tips, subs or follows.'),
  L('tipticker', 'Tip ticker', 'Scrolling supporters', Wallet, 'Recent tips scrolling across the screen.'),
  L('credits', 'Credits', 'End-of-stream roll', Sparkles, 'A credits roll of everyone who supported the stream.'),
  L('spinwheel', 'Spin wheel', 'Chat-triggered wheel', Disc3, 'A wheel that spins on tips or commands.'),
  L('streamboss', 'Stream boss', 'Viewers fight a boss', Swords, 'A boss with a health bar that supporters damage.'),
  L('emotewall', 'Emote wall', 'Emotes on screen', Smile, 'Chat emotes bouncing across the screen.'),
  L('poll', 'Poll', 'Chat votes', Vote, 'A live poll your chat votes in.'),
  L('sponsor', 'Sponsor banner', 'Rotating sponsors', Heart, 'Sponsor logos that rotate. Or use Image slideshow in Cue.'),
];

const designs: SourceKind[] = DESIGNS.map((d) => ({ id: `d-${d.id}`, type: 'text', tab: 'designs', label: d.label, hint: d.hint, description: d.description, supports: ['In your brand colours and fonts', 'Every piece stays editable'], Icon: Palette, layers: d.layers }));

export const SOURCE_GROUPS: SourceGroup[] = [
  { title: 'Essentials', items: [capture[0], capture[1], capture[2], media[0], cueWidgets[0], linkedWidgets[0]] },
  { title: 'Capture', items: capture },
  { title: 'People in the call', items: people },
  { title: 'Media', items: media },
  { title: 'Designs', items: designs },
  { title: 'Scenes', items: nesting },
  { title: 'Cue widgets', items: cueWidgets },
  { title: 'Widgets from Streamlabs or StreamElements', items: linkedWidgets },
];
export const CATALOG_TABS: Array<{ id: CatalogTab; label: string }> = [{ id: 'all', label: 'All sources' }, { id: 'capture', label: 'Capture' }, { id: 'media', label: 'Media' }, { id: 'widgets', label: 'Widgets' }, { id: 'designs', label: 'Designs' }];

// The video editor's title templates (lib/edit/titles.ts): named in lists, added from the editor's Titles tab, not this catalogue.
const titleKind: SourceKind = { ...W('title', 'Title', 'Title template', Heading, 'A title template in your brand: opening title, lower third, chapter card, quote or end card.', ['In your brand colours and fonts']), tab: 'media' };
// A show pack's own art (sky, frame, sign, live bar; components/stage/packArt): named and edited in Properties, never added from the catalogue
// (studio leftovers #10: it used to fall back to the Countdown and read as "HTML, CSS and JavaScript").
const packArtKind: SourceKind = { ...W('art', 'Pack art', 'From the show pack', Sparkles, 'A piece of the show pack’s design. Its colours follow the Look; its words are yours.', ['Moves, resizes and hides like any source']), tab: 'media' };
const ALL = [...capture, ...people, ...media, ...designs, ...nesting, ...cueWidgets, ...linkedWidgets, titleKind, packArtKind];
export const SOURCE_BY_ID: Record<string, SourceKind> = Object.fromEntries(ALL.map((k) => [k.id, k]));

/**
 * Sources that can exist after the recording, for the video editor's Add
 * dialog: everything except what needs a live device or the people in the
 * call (cameras, screen capture, audio inputs) and the linked platform
 * widgets, which only show events while a stream is live.
 */
const LIVE_ONLY: readonly LayerType[] = ['camera', 'display', 'desktop', 'audio', 'person', 'grid', 'screen', 'alerts'];
// Sound files and designs are left out too: the editor has its own sounds, and adds one layer at a time.
export const worksAfterRecording = (k: Pick<SourceKind, 'id' | 'type'>): boolean => !LIVE_ONLY.includes(k.type) && !k.id.startsWith('l-') && !k.id.startsWith('d-') && k.id !== 'sound' && k.id !== 'embed' && k.id !== 'w-whiteboard' && k.id !== 'w-code' && k.id !== 'w-model';

/** Label and icon for a layer already in a scene (widgets by their kind). */
export function kindOf(l: Pick<Layer, 'type' | 'props'>): SourceKind {
  if (l.type === 'widget') return SOURCE_BY_ID[`w-${String(l.props.kind)}`] ?? cueWidgets[0];
  if (l.type === 'web' && l.props.embed) return SOURCE_BY_ID.embed;
  if (l.type === 'web' && l.props.widget) return SOURCE_BY_ID[`l-${String(l.props.widget)}`] ?? capture[4];
  if (l.type === 'video' && l.props.sound) return SOURCE_BY_ID.sound;
  return SOURCE_BY_ID[l.type] ?? capture[4];
}

/** Where a newly added widget lands and what it starts with, so it looks right at once. */
export function widgetStart(kind: string): Partial<Layer> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  switch (kind) {
    case 'countdown': return { x: 25, y: 35, w: 50, h: 30, props: { title: 'Starting in', until: Date.now() + 10 * 60_000, size: 7, text: 'Starting now' } };
    case 'clock': return { x: 82, y: 3, w: 15, h: 8, props: { tz, size: 2.4 } };
    case 'timer': return { x: 80, y: 3, w: 17, h: 12, props: { title: 'Live for', from: 'live', size: 3 } };
    case 'lowerThird': return { x: 4, y: 76, w: 40, h: 14, props: { title: 'Your name', subtitle: 'What you do or where to find you', size: 2.6 } };
    case 'ticker': return { x: 0, y: 92, w: 100, h: 8, props: { text: 'Follow for more. New episodes every week.', size: 2.2, speed: 25, background: '#0A0A0Add' } };
    case 'goal': return { x: 60, y: 4, w: 36, h: 12, props: { title: 'Charity goal', current: 0, target: 500, size: 2.6 } };
    case 'social': return { x: 66, y: 86, w: 30, h: 8, props: { layout: 'cycle', seconds: 5, only: '', size: 2.2, color: '@text', accent: '@accent', background: '@surface:dd', motionIn: 'slideBottom', motionOut: 'fade', motionMs: 500, motionDelay: 300 } };
    // 16:9 like the board's page, so it is never stretched.
    case 'whiteboard': return { x: 2, y: 17, w: 64, h: 64 };
    case 'custom': return { x: 30, y: 30, w: 40, h: 30, props: { html: '<style>body{margin:0;display:grid;place-items:center;height:100vh;font:700 8vw system-ui;color:#C7F000}</style><div id="t">Hello</div><script>setInterval(()=>{t.textContent=new Date().toLocaleTimeString()},1000)</script>' } };
    default: return {};
  }
}
