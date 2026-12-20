import { test, expect, type Page } from './support/test';
import { API_URL, signIn } from './support/helpers';

/**
 * Ask Cue backend foundations over the real API (no panel yet; services/agent/):
 *  - GET /api/agent/usage answers tasks left, the estimate and whether Ask Cue is set up;
 *  - without ANTHROPIC_API_KEY a run is refused 503 ai-unavailable (no model is ever called);
 *  - runs list, an unknown run and an unknown approval are 404, a bad token never acts;
 *  - an internal write with the same Idempotency-Key twice gives the same answer (replayed).
 * Needs: the API as for every spec. Makes nothing that outlives it.
 */

type Json = Record<string, unknown>;

async function call(page: Page, method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; replayed: string | null }> {
  return page.evaluate(async ({ api, method, url, body, headers }) => {
    const r = await fetch(`${api}${url}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown>, replayed: r.headers.get('idempotent-replayed') };
  }, { api: API_URL, method, url, body, headers });
}

test('Ask Cue: usage, runs and approvals are behind the person, and nothing runs without a model', async ({ page }) => {
  await signIn(page);
  const usage = await call(page, 'GET', '/api/agent/usage');
  expect(usage.status).toBe(200);
  const u = usage.body.usage as { tasksLeft: number; tasksAllowed: number; estimateUsd: number };
  expect(typeof u.tasksLeft).toBe('number');
  expect(u.estimateUsd).toBeGreaterThan(0);

  const start = await call(page, 'POST', '/api/agent/runs', { task: 'Draft a post for my best clip.' });
  if (usage.body.available === false) {
    expect(start.status).toBe(503);
    expect(start.body.code).toBe('ai-unavailable');
  } else {
    expect([202, 402, 409]).toContain(start.status);
    if (start.status === 202) await call(page, 'POST', `/api/agent/runs/${(start.body.run as { id: string }).id}/stop`);
  }

  const list = await call(page, 'GET', '/api/agent/runs');
  expect(list.status).toBe(200);
  expect(Array.isArray(list.body.runs)).toBe(true);
  expect((await call(page, 'GET', '/api/agent/runs/0123456789abcdef01234567')).status).toBe(404);
  expect((await call(page, 'POST', '/api/agent/confirmations/0123456789abcdef01234567/confirm', { token: 'x' })).status).toBe(404);
  expect((await call(page, 'POST', '/api/agent/confirmations/0123456789abcdef01234567/decline')).status).toBe(404);
});

test('Internal writes: the same Idempotency-Key gives the same answer once', async ({ page }) => {
  await signIn(page);
  const key = { 'Idempotency-Key': `e2e-ask-cue-${Date.now()}` };
  const body = { recordingId: '0123456789abcdef01234567' };
  const a = await call(page, 'POST', '/api/clips/detect', body, key);
  const b = await call(page, 'POST', '/api/clips/detect', body, key);
  expect(b.status).toBe(a.status);
  // A refusal before the handler (the plan gate's 404 for a take that does not exist) keeps no answer; one that reached it is replayed.
  if (b.replayed === 'true') {
    const c = await call(page, 'POST', '/api/clips/detect', { recordingId: '0123456789abcdef01234568' }, key);
    expect(c.status).toBe(422);
  }
});
