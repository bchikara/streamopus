import mongoose from 'mongoose';
import type { IMeeting, IMeetingLine } from '../models/Meeting';
import { roleInSession } from './sessionAccess';
import { mayRead } from '../utils/meetingRoomLines';
import Meeting from '../models/Meeting';
import MeetingAsk, { type IMeetingAsk } from '../models/MeetingAsk';
import type { ISession } from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { speakerName } from '../utils/meetingRules';
import {
  DEFAULT_ASSISTANT, linesFor, parseAsk, rulesAnswer, searchWords, spanOf, type AnswerItem, type AssistantSettings, type RulesAnswer,
} from '../utils/meetingAssistant';
import { getLlm, LlmError, type LlmClient } from './llm';
import { answerLiveAi } from './meetingAssistantAi';
import { findHits, momentsOf } from './meetingHits';
import type { AskMoment } from './meetingNotesAi';
import { getIOSafe } from './socketService';
import { aiAllowedMoments } from './meetingPolicy';

/**
 * The assistant inside a live meeting (tracker mtg-live-assistant). Cue owns
 * the room, so nothing joins it: a question is answered from the meeting's
 * live transcript so far (services/meetingLive.ts keeps it line by line) and
 * the asker's own past meetings (services/meetingHits.ts). With
 * ANTHROPIC_API_KEY the language model writes the answer; without it, or when
 * it fails, the answer is read by rules (utils/meetingAssistant.ts): keyword
 * matches, action items so far, key lines. Answers are private to the asker
 * until they share one to chat (socket/handlers/assistantHandlers.ts).
 */

export type AiState = 'answer' | 'not-set-up' | 'failed' | 'limit';
export type AskRole = 'host' | 'producer' | 'guest';

export const settingsOf = (m: Pick<IMeeting, 'assistant'>): AssistantSettings => ({
  enabled: m.assistant?.enabled ?? DEFAULT_ASSISTANT.enabled,
  who: m.assistant?.who ?? DEFAULT_ASSISTANT.who,
});

const room = (sessionId: string) => `studio:${sessionId}`;

export async function setAssistant(meeting: IMeeting, next: AssistantSettings): Promise<AssistantSettings> {
  await Meeting.updateOne({ _id: meeting._id }, { $set: { assistant: next } });
  getIOSafe()?.to(room(String(meeting.sessionId))).emit('meeting:assistant', { sessionId: String(meeting.sessionId), ...next });
  return next;
}

/** A guest identity made from a join link is not signed in: it may not ask, and has no past meetings. */
export async function isSignedIn(userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  const u = await User.findById(userId).select('provider').lean<{ provider?: string }>();
  return Boolean(u) && u?.provider !== 'guest';
}

export interface AskView {
  id: string; question: string; via: 'text' | 'voice'; mode: 'ai' | 'rules'; intent: RulesAnswer['intent'];
  answer: string; items: AnswerItem[]; past: IMeetingAsk['past']; shared: boolean; at: number;
}

export const viewOf = (a: IMeetingAsk): AskView => ({
  id: String(a._id), question: a.question, via: a.via, mode: a.mode, intent: a.intent, answer: a.answer,
  items: a.items, past: a.past, shared: Boolean(a.sharedAt), at: a.createdAt.getTime(),
});

/** The asker's own questions in this meeting, oldest first. */
export async function asksOf(meetingId: unknown, userId: string): Promise<AskView[]> {
  const rows = await MeetingAsk.find({ meetingId, userId }).sort({ createdAt: -1 }).limit(30);
  return rows.reverse().map(viewOf);
}

async function pastMoments(userId: string, question: string, meetingId: string, signedIn: boolean): Promise<AskMoment[]> {
  if (!signedIn) return [];
  try {
    return momentsOf(await findHits(userId, searchWords(question) || question, meetingId)).slice(0, 15);
  } catch (error) {
    logger.warn('Assistant past-meeting search failed', { error: (error as Error).message });
    return [];
  }
}

export interface AskInput {
  meeting: IMeeting; session: ISession; userId: string; question: string; via: 'text' | 'voice'; signedIn: boolean;
  /** For checks: a fake client; the app's own otherwise. */
  llm?: LlmClient;
  nowMs?: number;
}

interface Written { mode: 'ai' | 'rules'; ai: AiState; answer: string; items: AnswerItem[]; past: AskMoment[] }

async function write(a: AskInput, rules: RulesAnswer, past: AskMoment[]): Promise<Written> {
  const llm = a.llm ?? getLlm();
  const fallback = (ai: AiState): Written => ({ mode: 'rules', ai, answer: rules.text, items: rules.items, past: past.slice(0, 5) });
  if (!llm.available) return fallback('not-set-up');
  const nowMs = a.nowMs ?? Date.now() - a.meeting.startedAt.getTime();
  const ask = parseAsk(a.question, a.meeting.people);
  const lines = linesFor(heardBy(a), ask, nowMs);
  try {
    // Only moments of meetings whose workspace allows AI writing go in the prompt (services/meetingPolicy.ts).
    const out = await answerLiveAi(llm, a.userId, { question: a.question, lines, span: spanOf(ask), past: await aiAllowedMoments(past) });
    return { mode: 'ai', ai: 'answer', answer: out.answer, items: out.items.length ? out.items : rules.items.slice(0, 5), past: out.past };
  } catch (error) {
    if (error instanceof LlmError && error.code === 'unavailable') return fallback('not-set-up');
    if (error instanceof LlmError && error.code === 'limit') return fallback('limit');
    logger.warn('Assistant AI answer failed', { error: (error as Error).message });
    return fallback('failed');
  }
}

/** The meeting's lines the asker may read; the crew (host, co-hosts) read every room's. */
function heardBy(a: AskInput): IMeetingLine[] {
  const role = roleInSession(a.session, a.userId);
  const crew = role === 'host' || role === 'producer';
  return a.meeting.lines.filter((l) => mayRead(l, a.userId, crew));
}

/** Answers one question and keeps it for the asker. */
export async function askAssistant(a: AskInput): Promise<{ ask: AskView; ai: AiState }> {
  const nowMs = a.nowMs ?? Date.now() - a.meeting.startedAt.getTime();
  // Only the lines the asker may read: a breakout room's words stay in that room (utils/meetingRoomLines.ts).
  const rules = rulesAnswer(a.question, { lines: heardBy(a), people: a.meeting.people, startedAt: a.meeting.startedAt }, nowMs);
  const past = await pastMoments(a.userId, a.question, String(a.meeting._id), a.signedIn);
  const w = await write(a, rules, past);
  const host = await User.findById(a.session.userId).select('name').lean<{ name?: string }>();
  const row = await MeetingAsk.create({
    meetingId: a.meeting._id, sessionId: a.meeting.sessionId, userId: new mongoose.Types.ObjectId(a.userId),
    name: speakerName(a.session, host?.name ?? '', a.userId), question: a.question, via: a.via, mode: w.mode, intent: rules.intent,
    answer: w.answer.slice(0, 4000), items: w.items.slice(0, 20),
    past: w.past.map(({ ref: _ref, when: _when, ...p }) => p),
  });
  return { ask: viewOf(row), ai: w.ai };
}
