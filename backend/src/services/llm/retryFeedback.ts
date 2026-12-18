/**
 * The second try after an answer failed its checks (schema, length, list
 * count, numbers the transcript never says...). The AI quality eval
 * (llm/__eval__) found that re-sending the identical request usually fails
 * the same way twice, so the retry shows the model its own answer and the
 * specific problem as a follow-up turn, and asks for the whole answer again.
 * A cut-off answer is not sent back (it is broken JSON and costs tokens):
 * the request is re-sent with a note to answer more briefly.
 */

export interface TurnMessage { role: 'user' | 'assistant'; content: string }

/** Longest previous answer sent back; past this the model is only told the problem. */
export const MAX_ECHO_CHARS = 12_000;

/** The follow-up turn naming what was wrong with the previous answer. */
export function feedbackMessage(problem: string): string {
  const p = problem.trim().replace(/\s+/g, ' ') || 'it did not pass the checks';
  return `That answer has a problem: ${p}\n`
    + 'Write the whole answer again in the same JSON format. Fix that problem, keep everything else that was right, and follow every earlier instruction.';
}

/** The messages for the retry: the original ask, the failed answer and the feedback; or, when it was cut off, the ask with a note. */
export function retryMessages(user: string, previous: { text: string; cutOff: boolean }, problem: string): TurnMessage[] {
  if (previous.cutOff || !previous.text.trim() || previous.text.length > MAX_ECHO_CHARS) {
    const note = previous.cutOff
      ? 'Your previous answer was cut off at the length limit. Answer more briefly so the whole JSON fits.'
      : `Your previous answer had a problem: ${problem.trim() || 'it did not pass the checks'}. Avoid it this time.`;
    return [{ role: 'user', content: `${user}\n\n${note}` }];
  }
  return [
    { role: 'user', content: user },
    { role: 'assistant', content: previous.text },
    { role: 'user', content: feedbackMessage(problem) },
  ];
}
