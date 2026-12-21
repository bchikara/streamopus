/**
 * Which database collections the daily backup keeps (services/backup.ts).
 * Every Mongoose model's collection must be in exactly one of the two lists:
 * __checks__/backup-collections.check.ts loads every model and fails on a
 * collection that is in neither (a new feature cannot ship without a backup
 * decision) or on a listed name no model uses any more.
 *
 * KEPT: restored as they were. Grouped by feature for reading only.
 * LEFT_OUT: passed to mongodump as --excludeCollection. Each is either a
 * cache the app rebuilds on demand, or short-lived state whose restore would
 * be wrong (a restored sign-in could revive a session that was signed out).
 * Media files are not in the database: they live in R2 (see
 * docs/OPS_MONITORING.md "Media in R2").
 */

export const KEPT_COLLECTIONS: Record<string, readonly string[]> = {
  accounts: ['users', 'twofactors', 'signinevents', 'usages', 'streamruns', 'llmusages', 'consents', 'notifications', 'supportthreads', 'billingevents', 'payoutaccounts', 'creatormoneys', 'tips', 'membertiers', 'memberships', 'memberpayments', 'products', 'purchases', 'sponsordeals', 'emailsuppressions', 'lifecyclesends', 'userprefs', 'growthprofiles', 'referrals', 'funnelprogresses'],
  support: ['supportaudits', 'statusnotices', 'whatsnewentries'],
  trust: ['trustreports', 'dmcacases', 'staffaudits'],
  workspaces: ['workspaces', 'workspaceinvites', 'activities', 'approvals', 'comments', 'sharelinks', 'shareactivities', 'showguests', 'accessrequests', 'slackalerts', 'revieweremails', 'reviewemailsuppressions', 'ssoconnections', 'ssodomains', 'ssoidentities', 'customdomains', 'scimusers'],
  shows: ['projects', 'showbookends', 'sessions', 'sessionseries', 'participants', 'chatmessages', 'streamchatmessages', 'markers', 'livetranscriptlines', 'alertlogs', 'usersessionscripts', 'slidenotes', 'whiteboards', 'interactions', 'meetings', 'meetingasks', 'meetingmemories', 'streamreports', 'viewerstats', 'bookingpages', 'guestbookings', 'releaseforms', 'releasesignatures'],
  recordings: ['recordings', 'tracks', 'transcripts', 'chaptersets', 'chunks', 'waveformchunks', 'multipartuploads', 'processingjobs', 'metadatadrafts', 'repurposedrafts'],
  editing: ['edits', 'exports', 'editversions', 'edittemplates', 'captionstyles', 'lookfiles', 'soundfiles', 'mediafolders', 'cleansounds', 'audioenhances', 'footagejobs', 'aiavatars', 'avatarvideos', 'avatarusages', 'voiceclones', 'editassistruns'],
  repurpose: ['clips', 'clippresets', 'quotecards'],
  publishing: ['podcasts', 'podcastepisodes', 'podcastdownloads', 'webinars', 'registrants', 'certificates', 'audiencemessages', 'socialaccounts', 'socialposts', 'livebroadcasts', 'scheduledstreams', 'dripcampaigns', 'alertsourceconnections', 'postingschedules', 'publishersettings', 'publisherdrafts', 'publisherlogs', 'postmetricsnapshots', 'clipoutcomes', 'connections', 'agentactions', 'agentactionlogs', 'meetingpolicyaudits', 'engagesettings', 'engagelogs', 'audiencesnapshots', 'competitors', 'channelstats', 'crmconnections', 'crmsyncs', 'sessionembeds'],
  developer: ['webhookendpoints'],
  // Ask Cue: what each agent run did and the person's approvals (the audit trail of what an agent proposed and who approved it). An approval restored after its 15 minutes cannot be redeemed.
  agent: ['agentruns', 'agentconfirmations'],
  setups: ['setups', 'brands', 'docversions', 'templates', 'backgrounds', 'assets', 'assetfolders', 'showpacks', 'showpackversions', 'packblocks', 'packtakedowns'],
};

export const LEFT_OUT_COLLECTIONS: Record<string, string> = {
  takeavsignals: 'cache: sound and picture moments of a take; clip detection measures again when the row is missing',
  trackpeaks: 'cache: editor waveform detail; recomputed from the track on first open',
  trackshots: 'cache: shot changes and motion of a track; recomputed on first use',
  editsavelogs: 'short-lived: who saved which revision of an edit, for editors reconnecting within a day; the edit itself is kept',
  reviewpresences: 'short-lived: who has a review page open right now (a minute), worthless after a restore',
  refreshtokens: 'sign-ins: restoring them could revive sessions signed out since the backup; everyone signs in again after a restore',
  trusteddevices: 'sign-ins: "remember this device" for two-step; a restore must not revive a device the person told Cue to forget',
  twostepchallenges: 'short-lived: 10-minute sign-ins waiting for a two-step code, worthless after a restore',
  scimtokens: 'sign-ins: SCIM bearer tokens (hashes only); a restore must not revive a token the owner rotated or revoked; the owner makes a new one',
  ssoattempts: 'short-lived: 10-minute single sign-on handshakes (state, nonce, PKCE), worthless after a restore',
  phoneuploads: 'short-lived: 30-minute phone upload links, worthless after a restore',
  phonecameras: 'short-lived: studio phone camera links and device keys, turned off when the person leaves or the session ends; worthless after a restore',
  urlimports: 'short-lived: progress rows of link imports, deleted after 7 days; the recordings they made are kept',
  socialoauthstates: 'short-lived: 10-minute YouTube/TikTok/Meta/LinkedIn/X/Twitch connect handshakes, worthless after a restore',
  connectionoauthstates: 'short-lived: 10-minute connected-tool (Linear, Slack, Jira, Asana, Notion, Google Calendar) handshakes, worthless after a restore',
  crmoauthstates: 'short-lived: 10-minute CRM (HubSpot, Salesforce) connect handshakes, worthless after a restore',
  engagecomments:'short-lived: third-party data kept out of backups on purpose, commenters\' handles and words, short-lived (ENGAGE_KEEP_DAYS) and still on the platform; after a restore only comments newer than the last poll come back',
  apiquotas: 'cache: per-day YouTube quota counter, no personal data; starts again at zero',
  apikeys: 'sign-ins: API keys; restoring could revive API keys revoked since the backup; owners make new keys after a restore (Settings > Developer)',
  lmspackages: 'sign-ins: Export for LMS packages and their stream link hashes; a restore could revive a streamed link revoked since the backup; packages are made again from the export',
  contentexports: 'short-lived: "Download all my content" requests whose archives are deleted after 7 days; a restored row would point at parts already gone',
  apiidempotencies: 'short-lived: 24-hour replay answers for retried API requests, worthless after a restore',
  askattempts: 'short-lived: who asked to join which studio address in the last day (services/askToJoin.ts), worthless after a restore',
  askquotas: 'short-lived: per-account count of studio addresses asked at today (services/askToJoin.ts), worthless after a restore',
  bookinglocks: 'short-lived: 20-second per-host leases while a guest booking is written, worthless after a restore',
  webhookdeliveries: 'short-lived: 30-day webhook delivery log; its bodies are copies of data kept in other collections',
};

export const keptCollections = (): string[] => Object.values(KEPT_COLLECTIONS).flat();
export const leftOutCollections = (): string[] => Object.keys(LEFT_OUT_COLLECTIONS);

export interface CollectionCount { name: string; backup: number | null; restored: number | null; ok: boolean; note?: string }

/** Writes during the dump can move a count a little (mongodump is not a point-in-time copy without an oplog). */
export const countSlack = (n: number): number => Math.max(5, Math.ceil(n * 0.01));

/**
 * The restore drill's per-collection table: every collection counted at
 * backup time must come back with about the same number of records. A
 * left-out collection showing up in the restore is noted (an older backup
 * from before it was left out), not failed.
 */
export function compareCounts(saved: Record<string, number>, restored: Record<string, number>): { rows: CollectionCount[]; problems: string[] } {
  const rows: CollectionCount[] = [];
  const problems: string[] = [];
  const leftOut = new Set(leftOutCollections());
  for (const name of [...new Set([...Object.keys(saved), ...Object.keys(restored)])].sort()) {
    const backup = saved[name] ?? null;
    const got = restored[name] ?? null;
    if (backup === null) {
      rows.push({ name, backup, restored: got, ok: true, note: leftOut.has(name) ? 'left out now; in this older backup' : 'not counted at backup' });
      continue;
    }
    if (got === null) { problems.push(`${name} missing from the restore`); rows.push({ name, backup, restored: null, ok: false }); continue; }
    const ok = Math.abs(got - backup) <= countSlack(backup);
    if (!ok) problems.push(`${name}: ${got} restored, ${backup} at backup`);
    rows.push({ name, backup, restored: got, ok });
  }
  return { rows, problems };
}

/** Unclassified, duplicated and unknown names, for the check. `models` = collection names of every registered model. */
export function policyProblems(models: string[]): { unclassified: string[]; duplicated: string[]; unknown: string[] } {
  const listed = [...keptCollections(), ...leftOutCollections()];
  const seen = new Set<string>();
  const duplicated = listed.filter((n) => (seen.has(n) ? true : (seen.add(n), false)));
  const modelSet = new Set(models);
  return {
    unclassified: models.filter((m) => !seen.has(m)).sort(),
    duplicated,
    unknown: listed.filter((n) => !modelSet.has(n)).sort(),
  };
}
