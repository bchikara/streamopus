import { test, expect } from './support/test';
import { E2E, E2E_PRODUCER, API_URL, ensureProducerAccount, mongo, newPerson, signIn } from './support/helpers';

/**
 * The per-session engagement report (tracker ana-session-engagement; backend
 * services/engagement/report.ts, frontend components/tape/engagement): the test
 * session gets one ended live stream with real-looking readings (a peak of 35,
 * then 21 left: a drop-off), saved stream chat from two platforms, a closed poll
 * and two questions, platform alerts (two follows, a tip) and a Super Chat. The
 * report is reached from Publish > Live shows (the old Grow) and from the
 * session page, shows each section from those rows only, and a session with
 * none of them shows each section's empty line. Someone outside the show gets
 * 404. Everything seeded is removed at the end.
 */

const SID = E2E.sessionId;
const EMPTY_NAME = 'E2E engagement empty session';
const host = () => `db.users.findOne({email:"${E2E.email}"})._id`;

function seed(): string {
  return mongo(`
    const s=ObjectId("${SID}"); const u=${host()}; const t0=new Date(Date.now()-3600000);
    db.streamruns.insertOne({egressId:"e2e-eng-run",userId:u,sessionId:"${SID}",startedAt:t0,endedAt:new Date(t0.getTime()+180000)});
    const pts=[[0,10],[30000,20],[60000,35],[90000,15],[120000,15],[150000,14]].map(([at,n])=>({at,n}));
    db.viewerstats.insertOne({sessionId:"${SID}",userId:u,startedAt:t0,endedAt:new Date(t0.getTime()+180000),readings:[],dests:[
      {key:"cue-watch",label:"Watch page",status:"counting",summary:{avg:18,peak:35,peakAt:60000,watchSec:null,unique:null},points:pts},
      {key:"rtmp-1",label:"Custom server",status:"unsupported",summary:{avg:null,peak:null,peakAt:null,watchSec:null,unique:null},points:[]}]});
    const chat=[]; let n=0;
    const add=(p,a,ms,extra)=>chat.push(Object.assign({sessionId:s,userId:u,takeId:"e2e-eng-take",takeMs:ms,mid:"e2e-eng-"+(n++),platform:p,author:a,text:"hi",badges:[],at:new Date(t0.getTime()+ms),hidden:false,createdAt:new Date()},extra||{}));
    for(let k=0;k<7;k++) add("youtube","Sam",k*10000);
    for(let k=0;k<3;k++) add("twitch","Riley",k*20000);
    add("youtube","Big Fan",65000,{highlight:{kind:"superchat",label:"Super Chat",amount:10,currency:"USD"}});
    db.streamchatmessages.insertMany(chat);
    db.alertlogs.insertMany([{sessionId:s,userId:u,kind:"follow",source:"twitch",at:t0},{sessionId:s,userId:u,kind:"follow",source:"twitch",at:t0},{sessionId:s,userId:u,kind:"tip",amount:5,currency:"USD",source:"streamlabs",at:t0}]);
    const poll={id:"p1",kind:"single",question:"Which topic next?",options:[{id:"o1",label:"Pricing"},{id:"o2",label:"Hiring"}],quiz:false,correct:[],showResults:true,status:"closed",createdAt:Date.now(),openedAt:Date.now(),closedAt:Date.now(),votes:{a:["o1"],b:["o2"],c:["o1"]}};
    const q=(id,answered,up)=>({id,text:"Question "+id,authorId:"x"+id,name:"",anonymous:true,at:Date.now(),upvoters:up,status:"approved",answered,answeredAt:answered?Date.now():null});
    db.interactions.deleteMany({sessionId:s});
    db.interactions.insertOne({sessionId:s,state:{polls:[poll],questions:[q("q1",true,["a","b"]),q("q2",false,[])],qa:{},pinned:null,air:null,names:{},rev:3},savedAt:new Date()});
    const base=db.sessions.findOne({_id:s});
    print(db.sessions.insertOne({name:"${EMPTY_NAME}",userId:u,projectId:base.projectId,date:new Date(),startTime:"10:00",endTime:"11:00",status:"ended",createdAt:new Date(),updatedAt:new Date()}).insertedId.toString());`);
}

function cleanUp(): void {
  mongo(`
    const s=ObjectId("${SID}");
    db.streamruns.deleteMany({egressId:"e2e-eng-run"}); db.viewerstats.deleteMany({sessionId:"${SID}"});
    db.streamchatmessages.deleteMany({mid:/^e2e-eng-/}); db.alertlogs.deleteMany({sessionId:s}); db.interactions.deleteMany({sessionId:s});
    db.sessions.deleteMany({name:"${EMPTY_NAME}"});`);
  // The studio store keeps polls and Q&A in Redis for a while; a stale copy only affects later runs of this spec.
}

test('engagement report: from Live shows and the session page; real data only; empty states; outsiders get 404', async ({ page, browser }) => {
  test.setTimeout(240_000);
  cleanUp();
  const emptyId = seed();
  const name = mongo(`print(db.sessions.findOne({_id:ObjectId("${SID}")}).name)`);
  try {
    await signIn(page);
    await page.goto('/dashboard/publish?tab=live');
    const list = page.getByTestId('live-shows');
    await expect(list).toBeVisible({ timeout: 60_000 });
    await list.getByRole('link', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first().click();
    await expect(page.getByTestId('engagement-title')).toHaveText(name, { timeout: 60_000 });

    const viewers = page.getByTestId('engagement-viewers');
    await expect(viewers.getByText('Peak watching')).toBeVisible();
    await expect(viewers.locator('dd').first()).toHaveText('35');
    await expect(page.getByTestId('engagement-dropoffs')).toContainText('Lost 21 viewers at 1:00 (35 to 14)');
    await expect(page.getByTestId('engagement-chart')).toHaveAttribute('aria-label', /peak 35 at 1:00/);

    const chat = page.getByTestId('engagement-chat');
    await expect(chat.locator('dd').first()).toHaveText('11');
    await expect(page.getByTestId('engagement-chatters').locator('li').first()).toContainText('Sam');
    await expect(page.getByTestId('engagement-chatters').locator('li').first()).toContainText('7');

    const interact = page.getByTestId('engagement-interact');
    await expect(interact).toContainText('Which topic next?');
    await expect(interact).toContainText('3 votes');

    const alerts = page.getByTestId('engagement-alerts');
    await expect(page.getByTestId('engagement-alert-kinds')).toHaveText('2 follows · 1 tip');
    await expect(alerts).toContainText('$15.00 from 2 tips');
    await expect(page.getByTestId('engagement-empty')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath('engagement.png'), fullPage: true });

    // From the session page.
    await page.goto(`/dashboard/library/${SID}`);
    await page.getByTestId('session-more').click({ timeout: 60_000 });
    await page.getByTestId('session-engagement').click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/engagement/${SID}`));
    await expect(page.getByTestId('engagement-title')).toBeVisible({ timeout: 60_000 });

    // A session with nothing: every section says so, nothing drawn as zero.
    await page.goto(`/dashboard/engagement/${emptyId}`);
    await expect(page.getByTestId('engagement-title')).toHaveText(/E2E engagement empty session/, { timeout: 60_000 });
    await expect(page.getByTestId('engagement-empty')).toHaveCount(5);
    await expect(page.getByTestId('engagement-chart')).toHaveCount(0);

    // Someone outside the show: 404.
    ensureProducerAccount();
    const other = await newPerson(browser);
    await other.page.goto('/signin');
    await other.page.getByPlaceholder('you@example.com').fill(E2E_PRODUCER.email);
    await other.page.getByPlaceholder('Enter your password').fill(E2E_PRODUCER.password);
    await other.page.getByPlaceholder('Enter your password').press('Enter');
    await other.page.waitForURL((u) => !u.pathname.startsWith('/signin'), { timeout: 120_000 });
    const status = await other.page.evaluate(async ({ api, id }) => (await fetch(`${api}/api/engagement/sessions/${id}`, { credentials: 'include' })).status, { api: API_URL, id: SID });
    expect(status).toBe(404);
    await other.ctx.close();
  } finally {
    cleanUp();
  }
});
