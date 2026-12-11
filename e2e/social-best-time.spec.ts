import { test, expect } from './support/test';
import { API_URL, E2E, mongo, signIn } from './support/helpers';

/**
 * Best posting times (social-best-time, backend utils/bestTimeRules.ts): with the
 * workspace's own published YouTube posts and their results in the database, the API
 * the scheduler reads names YouTube's best slot from those results ('yours') and every
 * other platform's typical times, labelled 'typical', each with a next time in the
 * future. The composer's "Suggest a time" uses these next times (frontend
 * lib/social/bestTimes.ts suggestTime). Posts are written directly and removed after.
 */

const TAG = `e2e-best-${Date.now()}`;

test('best times: own results for YouTube, typical for the rest', async ({ page }) => {
  try {
    await signIn(page);
    const ws = mongo(`const u=db.users.findOne({email:"${E2E.email}"}); const w=u.currentWorkspaceId||db.workspaces.findOne({personalOf:u._id})._id; print(w.toString())`);
    const uid = mongo(`print(db.users.findOne({email:"${E2E.email}"})._id.toString())`);
    // Eight posts over the last weeks: Wednesdays 18:00 UTC reached far, Mondays 09:00 UTC little.
    const rows = Array.from({ length: 8 }, (_, i) => {
      const big = i % 2 === 0;
      const week = Math.floor(i / 2) + 1;
      return `{userId:ObjectId("${uid}"),workspaceId:ObjectId("${ws}"),accountId:ObjectId(),platform:"youtube",status:"published",source:{kind:"clip",id:ObjectId(),name:"${TAG}"},fields:{},`
        + `publishedAt:(function(){const d=new Date();d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+7-${big ? 3 : 1})%7)-7*${week});d.setUTCHours(${big ? 18 : 9},0,0,0);return d;})(),`
        + `metrics:{latest:{views:${big ? 10000 + i : 50 + i}}},createdAt:new Date(),updatedAt:new Date()}`;
    });
    mongo(`db.socialposts.insertMany([${rows.join(',')}])`);
    const zone = mongo(`const s=db.postingschedules.findOne({workspaceId:ObjectId("${ws}")}); print(s&&s.timeZone?s.timeZone:"")`) || 'UTC';
    const r = await page.request.get(`${API_URL}/api/social/best-times?tz=UTC`, { headers: { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` } });
    expect(r.status()).toBe(200);
    const body = (await r.json()) as { timeZone: string; platforms: Array<{ platform: string; source: string; posts: number; slots: Array<{ day: number; hour: number }>; next: string | null }> };
    const yt = body.platforms.find((p) => p.platform === 'youtube')!;
    expect(yt.source, JSON.stringify(yt)).toBe('yours');
    expect(yt.posts).toBeGreaterThanOrEqual(8);
    if (zone === 'UTC') expect(yt.slots[0]).toMatchObject({ day: 2, hour: 18 });
    for (const p of body.platforms) {
      expect(p.next, p.platform).not.toBeNull();
      expect(Date.parse(p.next as string)).toBeGreaterThan(Date.now());
    }
    expect(body.platforms.filter((p) => p.platform !== 'youtube').every((p) => p.source === 'typical' || p.posts >= 8)).toBe(true);
  } finally {
    mongo(`db.socialposts.deleteMany({"source.name":"${TAG}"})`);
  }
});
