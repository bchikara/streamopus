import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { askMeetingsAi, type AskMoment } from '../services/meetingNotesAi';
import { searchableMeetingsFilter } from '../services/meetingReaders';
import { MAX_QUERY, prefilterPattern, queryTerms, searchMeetings, type MeetingHits, type SearchMeeting } from '../utils/meetingSearch';
import { logger } from '../utils/logger';

/**
 * Search and ask across the caller's meetings: the ones they host, were in,
 * or were shared on (services/meetingReaders.ts searchableMeetingsFilter).
 *
 * GET  /api/meetings/search?q=   keyword + transcript search, hits per line with its time
 * POST /api/meetings/ask {question}
 *      the same search, then a language-model answer over those moments;
 *      503 'ai-unavailable' (with the hits) until ANTHROPIC_API_KEY is set.
 */

/** Meetings read per search (newest first), after Mongo's first pass on the words. */
const SCAN_MEETINGS = 300;

async function findHits(userId: string, q: string): Promise<MeetingHits[]> {
  const terms = queryTerms(q);
  if (!terms.length || !mongoose.Types.ObjectId.isValid(userId)) return [];
  const rx = { $regex: prefilterPattern(terms), $options: 'i' };
  const rows = await Meeting.find({ $and: [searchableMeetingsFilter(userId), { $or: [{ 'lines.text': rx }, { name: rx }, { 'lines.name': rx }] }] })
    .sort({ startedAt: -1 }).limit(SCAN_MEETINGS)
    .select('name startedAt lines.id lines.name lines.startMs lines.text')
    .lean<Array<{ _id: unknown; name: string; startedAt: Date; lines: SearchMeeting['lines'] }>>();
  return searchMeetings(rows.map((r) => ({ id: String(r._id), name: r.name, startedAt: r.startedAt, lines: r.lines })), q);
}

const readQuery = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= MAX_QUERY ? v.trim() : null);

export const searchAcrossMeetings = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = readQuery(req.query.q);
    if (!q) { res.status(400).json({ success: false, message: `Type up to ${MAX_QUERY} characters to search` }); return; }
    const results = await findHits(String(req.user?.userId), q);
    res.json({ success: true, q, results, aiAvailable: getLlm().available });
  } catch (error) {
    logger.error('Meeting search failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not search your meetings' });
  }
};

export function momentsOf(results: ReadonlyArray<MeetingHits>): AskMoment[] {
  const out: AskMoment[] = [];
  for (const r of results) {
    for (const h of r.hits) {
      out.push({ ref: `m${out.length}`, meetingId: r.meetingId, meeting: r.name, when: new Date(r.startedAt), lineId: h.lineId, startMs: h.startMs, speaker: h.speaker, text: h.text });
    }
  }
  return out;
}

export const askAcrossMeetings = async (req: Request, res: Response): Promise<void> => {
  try {
    const question = readQuery((req.body as { question?: unknown } | undefined)?.question);
    if (!question) { res.status(400).json({ success: false, message: `Ask in up to ${MAX_QUERY} characters` }); return; }
    const userId = String(req.user?.userId);
    const results = await findHits(userId, question);
    const llm = getLlm();
    if (!llm.available) { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE, results }); return; }
    const { answer, sources } = await askMeetingsAi(llm, userId, question, momentsOf(results));
    res.json({ success: true, answer, sources: sources.map(({ ref: _ref, ...s }) => s), results });
  } catch (error) {
    if (error instanceof LlmError) {
      if (error.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
      if (error.code === 'limit') { res.status(402).json({ success: false, code: 'limit', message: error.message }); return; }
      logger.warn('Meeting ask failed', { code: error.code, error: error.message });
      res.status(502).json({ success: false, code: error.code, message: 'AI did not answer this time. The matching moments are below.' });
      return;
    }
    logger.error('Meeting ask failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not answer that' });
  }
};
