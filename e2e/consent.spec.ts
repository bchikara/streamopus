import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession } from './support/helpers';

/**
 * Recording consent (backend utils/recordingConsent.ts, docs/legal/DATA_RETENTION.md):
 * a guest agrees before they are recorded. Joining from the green room is the
 * agreement; a guest without one who is brought on stays backstage with the
 * line and a "Join the stage" button, the host sees "Waiting for … to agree",
 * and a take does not start while anyone on stage has not agreed. Both
 * exports list the agreement.
 */

const SESSION = `ObjectId("${E2E.sessionId}")`;
const API = 'https://localhost:8000';
const forget = (name: string) => mongo(`db.consents.deleteMany({sessionId:${SESSION}, role:"guest", name:"${name}"})`);
const consents = (name: string) => mongo(`print(db.consents.countDocuments({sessionId:${SESSION}, role:"guest", name:"${name}"}))`);

test.beforeEach(() => {
  resetSession();
  mongo(`db.sessions.updateOne({_id:${SESSION}},{$set:{stageAsk:[]}}); db.consents.deleteMany({sessionId:${SESSION}})`);
});

test('the green room says the show is recorded, and joining records the agreement', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guest.goto(E2E.guestLink);
    await guest.getByLabel('Your name').fill('Consent Joiner', { timeout: 120_000 });
    await guest.getByRole('button', { name: /Join now/i }).click();
    await expect(guest.getByTestId('green-room-consent')).toContainText('This show is recorded. By joining the stage you agree to be recorded', { timeout: 120_000 });
    await guestLeavesGreenRoom(guest);
    await expect.poll(() => consents('Consent Joiner'), { timeout: 20_000 }).toBe('1');
    expect(mongo(`print(db.consents.findOne({sessionId:${SESSION}, name:"Consent Joiner"}).via)`)).toBe('join');
  } finally { await ctx.close(); }
});

test('a guest brought on without agreeing sees the line and joins the stage by agreeing', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guestJoins(guest, 'Consent Sam');
    forget('Consent Sam');
    await bringOn(host, 'Consent Sam');
    // Held backstage: the host is told who they are waiting for, the guest sees the line.
    await expect(host.getByText('Waiting for Consent Sam to agree to be recorded.')).toBeVisible({ timeout: 30_000 });
    const prompt = guest.getByTestId('recording-consent');
    await expect(prompt).toContainText('This show is recorded. By joining the stage you agree to be recorded', { timeout: 30_000 });
    expect(mongo(`print(db.sessions.findOne({_id:${SESSION}}).stage.length)`)).toBe('0');
    await prompt.getByRole('button', { name: 'Join the stage' }).click();
    await expect(prompt).toBeHidden({ timeout: 30_000 });
    await expect(host.getByText('Waiting for Consent Sam to agree to be recorded.')).toBeHidden({ timeout: 30_000 });
    expect(mongo(`print(db.sessions.findOne({_id:${SESSION}}).stage.length)`)).toBe('1');
    expect(mongo(`print(db.consents.findOne({sessionId:${SESSION}, name:"Consent Sam"}).via)`)).toBe('stage');
  } finally { await ctx.close(); }
});

test('a take does not start while someone on stage has not agreed, then starts once they do', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guestJoins(guest, 'Consent Ana');
    await bringOn(host, 'Consent Ana');
    await expect.poll(() => mongo(`print(db.sessions.findOne({_id:${SESSION}}).stage.length)`), { timeout: 30_000 }).toBe('1');
    // On stage, then the agreement is gone (as for someone seated before consent existed).
    forget('Consent Ana');
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect(host.getByText('Waiting for Consent Ana to agree to be recorded.').first()).toBeVisible({ timeout: 30_000 });
    expect(mongo(`print(db.sessions.findOne({_id:${SESSION}}).recordingActive === true)`)).toBe('false');
    const prompt = guest.getByTestId('recording-consent');
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await prompt.getByRole('button', { name: 'Join the stage' }).click();
    await expect(prompt).toBeHidden({ timeout: 30_000 });
    await expect(host.getByRole('button', { name: /^Record$/ })).toBeEnabled({ timeout: 30_000 });
    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect.poll(() => mongo(`print(db.sessions.findOne({_id:${SESSION}}).recordingActive === true)`), { timeout: 30_000 }).toBe('true');
    const take = mongo(`print(db.sessions.findOne({_id:${SESSION}}).activeRecordingId)`);
    await host.getByRole('button', { name: /Stop/ }).first().click();
    // The take is noted on both records: the guest's and the host's own (made when the take started).
    expect(mongo(`print(db.consents.countDocuments({sessionId:${SESSION}, recordingIds:"${take}"}))`)).toBe('2');
  } finally { await ctx.close(); }
});

test('both data exports list the agreement', async ({ page: host, browser }) => {
  await hostEntersStudio(host);
  const { ctx, page: guest } = await newPerson(browser);
  try {
    await guestJoins(guest, 'Consent Lu');
    await expect.poll(() => consents('Consent Lu'), { timeout: 20_000 }).toBe('1');
    const mine = await (await guest.request.get(`${API}/api/user/export`)).json() as { recordingConsents?: { given?: Array<{ name: string; textVersion: string }> } };
    expect(mine.recordingConsents?.given?.some((c) => c.name === 'Consent Lu' && c.textVersion.startsWith('rec-'))).toBeTruthy();
    const hosts = await (await host.request.get(`${API}/api/user/export`)).json() as { recordingConsents?: { forMySessions?: Array<{ name: string; country?: string }> } };
    const row = hosts.recordingConsents?.forMySessions?.find((c) => c.name === 'Consent Lu');
    expect(row).toBeTruthy();
    expect(row && 'country' in row).toBeFalsy();
  } finally { await ctx.close(); }
});
