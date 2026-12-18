import { test, expect } from './support/test';
import { E2E, bringOn, guestJoins, guestLeavesGreenRoom, hostEntersStudio, mongo, newPerson, resetSession, API_URL } from './support/helpers';

/**
 * Recording consent (backend utils/recordingConsent.ts, docs/legal/DATA_RETENTION.md):
 * a guest agrees before they are recorded. Joining from the green room is the
 * agreement; a guest without one who is brought on stays backstage with the
 * line and a "Join the stage" button, the host sees "Waiting for … to agree",
 * and a take does not start while anyone on stage has not agreed. Both
 * exports list the agreement.
 */

const SESSION = `ObjectId("${E2E.sessionId}")`;
const API = API_URL;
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

/**
 * Everyone is told when recording starts (owner: "like Teams does"): a banner that stays until
 * closed, worded per place, the chat's "<host> started recording" line, the same banner and line
 * for someone arriving mid-take, and a short "Recording stopped" at the end. A guest who chose to
 * stay backstage is told the stage records, and is not recorded (never on stage, no agreement).
 */
test('everyone is told when recording starts, late joiners on arrival, and a guest who declined is not recorded', async ({ page: host, browser }) => {
  test.setTimeout(420_000);
  await hostEntersStudio(host);
  const a = await newPerson(browser);
  const b = await newPerson(browser);
  const c = await newPerson(browser);
  const line = (p: typeof host, text: string) => p.getByTestId('chat-system-line').filter({ hasText: text }).first();
  try {
    await guestJoins(a.page, 'Notice Ana');
    await bringOn(host, 'Notice Ana');
    await expect.poll(() => mongo(`print(db.sessions.findOne({_id:${SESSION}}).stage.length)`), { timeout: 30_000 }).toBe('1');
    // Ben is asked onto the stage without an agreement and says no.
    await guestJoins(b.page, 'Notice Ben');
    forget('Notice Ben');
    await bringOn(host, 'Notice Ben');
    const prompt = b.page.getByTestId('recording-consent');
    await prompt.getByRole('button', { name: 'Stay backstage' }).click({ timeout: 30_000 });
    await expect(prompt).toBeHidden({ timeout: 30_000 });

    await host.getByRole('button', { name: /^Record$/ }).click();
    await expect.poll(() => mongo(`print(db.sessions.findOne({_id:${SESSION}}).recordingActive === true)`), { timeout: 30_000 }).toBe('true');

    const onStage = a.page.getByTestId('recording-notice');
    await expect(onStage).toContainText('You’re being recorded', { timeout: 30_000 });
    await expect(onStage).toContainText('By staying on stage, you agree to being included.');
    await expect(onStage.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '/privacy#consent');
    await expect(host.getByTestId('recording-notice')).toContainText('You’re recording', { timeout: 30_000 });
    const backstage = b.page.getByTestId('recording-notice');
    await expect(backstage).toContainText('Recording has started on stage', { timeout: 30_000 });
    await expect(backstage).toContainText('You’re backstage, so you’re not recorded.');
    await expect(b.page.getByText('Recording on stage · you’re not recorded')).toBeVisible();

    // Not a 4-second toast: still there until closed.
    await a.page.waitForTimeout(6_000);
    await expect(onStage).toBeVisible();
    await a.page.getByRole('tab', { name: 'Chat' }).click();
    await expect(line(a.page, 'started recording')).toBeVisible({ timeout: 30_000 });

    // Someone arriving mid-take is told on arrival, and reads the line in the chat's history.
    await guestJoins(c.page, 'Notice Cy');
    await expect(c.page.getByTestId('recording-notice')).toContainText('Recording has started', { timeout: 60_000 });
    await c.page.getByRole('tab', { name: 'Chat' }).click();
    await expect(line(c.page, 'started recording')).toBeVisible({ timeout: 30_000 });

    // Closed from the keyboard.
    await onStage.getByRole('button', { name: 'Close the recording notice' }).focus();
    await a.page.keyboard.press('Escape');
    await expect(onStage).toBeHidden();

    // The declining guest stayed off the recording: never on stage, no agreement on record.
    const ben = mongo(`print(String((db.sessions.findOne({_id:${SESSION}}).crew||[]).find(m=>m.name==="Notice Ben").userId))`);
    expect(mongo(`print((db.sessions.findOne({_id:${SESSION}}).stage||[]).map(String).includes("${ben}"))`)).toBe('false');
    expect(consents('Notice Ben')).toBe('0');

    await host.getByRole('button', { name: /Stop/ }).first().click();
    await expect(a.page.getByTestId('recording-stopped-notice')).toContainText('Recording stopped', { timeout: 30_000 });
    await expect(line(a.page, 'stopped recording')).toBeVisible({ timeout: 30_000 });
    await expect(a.page.getByTestId('recording-notice')).toBeHidden();
  } finally { await a.ctx.close(); await b.ctx.close(); await c.ctx.close(); }
});
