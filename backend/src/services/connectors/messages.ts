import { dueLabel, type ItemIn, type NotesIn } from './proposals';

/**
 * The words the agent sends to a tool, built from the notes. Pure.
 * Linear reads Markdown; Slack reads its own mrkdwn, where &, < and > must be
 * escaped and links are <url|text>. Jira reads Atlassian Document Format,
 * Asana plain notes, Notion blocks (2,000 characters per text, 100 blocks).
 */

export interface MeetingRef { name: string; day: string; link: string }

export function issueDescription(item: ItemIn, m: MeetingRef): string {
  const lines = [`From the meeting **${m.name}** on ${m.day}.`, ''];
  if (item.owner) lines.push(`Owner: ${item.owner}`);
  if (item.due) lines.push(`Due: ${dueLabel(item.due)}${item.dueText ? ` (said "${item.dueText}")` : ''}`);
  if (item.owner || item.due) lines.push('');
  lines.push(`[Open the meeting in Cue](${m.link})`);
  return lines.join('\n');
}

export const slackEscape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SECTION_MAX = 2900;

/** Splits text into Slack section blocks (each under Slack's 3000-character limit), on line breaks. */
export function sections(text: string): unknown[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const piece = line.length > SECTION_MAX ? `${line.slice(0, SECTION_MAX - 1)}…` : line;
    if (cur && cur.length + piece.length + 1 > SECTION_MAX) { out.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${piece}` : piece;
  }
  if (cur.trim()) out.push(cur);
  return out.slice(0, 40).map((t) => ({ type: 'section', text: { type: 'mrkdwn', text: t } }));
}

export function recapText(notes: NotesIn, m: MeetingRef): string {
  const e = slackEscape;
  const lines = [`*${e(m.name)}* · ${e(m.day)}`];
  if (notes.summary.trim()) lines.push('', e(notes.summary.trim()));
  if (notes.decisions.length) lines.push('', '*Decisions*', ...notes.decisions.map((d) => `• ${e(d.text)}`));
  if (notes.actions.length) {
    lines.push('', '*Action items*');
    for (const a of notes.actions) {
      const who = [a.owner, a.due ? `due ${dueLabel(a.due)}` : ''].filter(Boolean).join(', ');
      lines.push(`• ${e(a.text)}${who ? ` (${e(who)})` : ''}${a.done ? ' (done)' : ''}`);
    }
  }
  if (!notes.summary.trim() && !notes.decisions.length && !notes.actions.length) lines.push('', 'No notes from this meeting yet.');
  lines.push('', `<${m.link}|Open the meeting in Cue>`);
  return lines.join('\n');
}

export function recapMessage(notes: NotesIn, m: MeetingRef): { text: string; blocks: unknown[] } {
  const text = recapText(notes, m);
  return { text: `Recap: ${m.name}`, blocks: sections(text) };
}

/** The same words as issueDescription, as plain text (Asana task notes). */
export function plainDescription(item: ItemIn, m: MeetingRef): string {
  const lines = [`From the meeting "${m.name}" on ${m.day}.`];
  if (item.owner) lines.push(`Owner: ${item.owner}`);
  if (item.due) lines.push(`Due: ${dueLabel(item.due)}${item.dueText ? ` (said "${item.dueText}")` : ''}`);
  lines.push('', `Open the meeting in Cue: ${m.link}`);
  return lines.join('\n');
}

type Adf = Record<string, unknown>;
const adfText = (text: string, marks?: Adf[]): Adf => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const adfPara = (...content: Adf[]): Adf => ({ type: 'paragraph', content });

/** Jira's description format (Atlassian Document Format), never raw text. */
export function jiraDescription(item: ItemIn, m: MeetingRef): Adf {
  const content: Adf[] = [adfPara(adfText('From the meeting '), adfText(m.name, [{ type: 'strong' }]), adfText(` on ${m.day}.`))];
  if (item.owner) content.push(adfPara(adfText(`Owner: ${item.owner}`)));
  if (item.due) content.push(adfPara(adfText(`Due: ${dueLabel(item.due)}${item.dueText ? ` (said "${item.dueText}")` : ''}`)));
  content.push(adfPara(adfText('Open the meeting in Cue', [{ type: 'link', attrs: { href: m.link } }])));
  return { type: 'doc', version: 1, content };
}

const NOTION_TEXT_MAX = 2000;
const rt = (content: string, url?: string): Adf => ({ type: 'text', text: { content: content.slice(0, NOTION_TEXT_MAX), ...(url ? { link: { url } } : {}) } });
const nBlock = (type: string, body: Adf): Adf => ({ object: 'block', type, [type]: body });

/** The recap's title in Notion (a database row's name). */
export const notionTitle = (m: MeetingRef): string => `${m.name} · ${m.day}`;

/**
 * The recap as Notion blocks: a heading linked to the meeting (the link ends
 * with `marker`, how a retry finds it), the summary, decisions as bullets and
 * action items as to-dos, at most 100 blocks.
 */
export function notionBlocks(notes: NotesIn, m: MeetingRef, marker: string): Adf[] {
  const out: Adf[] = [nBlock('heading_2', { rich_text: [rt(`Recap: ${notionTitle(m)}`, `${m.link}${marker}`)] })];
  const summary = notes.summary.trim();
  for (let i = 0; i < summary.length && i < NOTION_TEXT_MAX * 5; i += NOTION_TEXT_MAX) out.push(nBlock('paragraph', { rich_text: [rt(summary.slice(i, i + NOTION_TEXT_MAX))] }));
  if (notes.decisions.length) {
    out.push(nBlock('heading_3', { rich_text: [rt('Decisions')] }));
    for (const d of notes.decisions.slice(0, 40)) out.push(nBlock('bulleted_list_item', { rich_text: [rt(d.text)] }));
  }
  if (notes.actions.length) {
    out.push(nBlock('heading_3', { rich_text: [rt('Action items')] }));
    for (const a of notes.actions.slice(0, 40)) {
      const who = [a.owner, a.due ? `due ${dueLabel(a.due)}` : ''].filter(Boolean).join(', ');
      out.push(nBlock('to_do', { rich_text: [rt(`${a.text}${who ? ` (${who})` : ''}`)], checked: a.done }));
    }
  }
  if (!summary && !notes.decisions.length && !notes.actions.length) out.push(nBlock('paragraph', { rich_text: [rt('No notes from this meeting yet.')] }));
  out.push(nBlock('paragraph', { rich_text: [rt('Open the meeting in Cue', m.link)] }));
  return out.slice(0, 100);
}
