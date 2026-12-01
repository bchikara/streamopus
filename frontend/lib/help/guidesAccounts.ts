import type { ConnectGuide } from './connectGuideTypes';

/**
 * Every connection that is not a stream key: publishing accounts, files from
 * Drive, Dropbox and your phone, podcast apps, stream alerts, calendars and
 * joining from a phone. Errors quote Cue's own words where Cue says them
 * (backend services/social/accounts.ts, services/urlImport/sniff.ts,
 * components/tape/phone/PhoneUpload.tsx).
 */

const NOT_SET_UP = 'This Cue server does not have the app keys for it yet. Nothing in your account can fix it: tell whoever runs Cue for your team.';
const META_REVIEW = 'Until Meta approves Cue, only people added to Cue’s Meta app can connect.';

const SOCIAL: ConnectGuide[] = [
  {
    id: 'social-youtube',
    group: 'social',
    title: 'Publish to YouTube',
    summary: 'Connect a YouTube channel so Cue can upload your edits and clips.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for YouTube. Until YouTube approves Cue, uploads stay private; you can make them public in YouTube Studio.',
    where: 'Settings > Connected accounts > YouTube',
    before: [
      'A Google account with a YouTube channel. If Google says you have no channel, create one on youtube.com first.',
      'For videos longer than 15 minutes and for custom thumbnails, a verified channel (youtube.com/verify).',
    ],
    steps: [
      'In Cue, open Settings, then Connected accounts.',
      'Under YouTube, press Connect.',
      'Choose your Google account, then the channel. A brand channel is listed separately from your own name.',
      'When Google asks what Cue may do, tick every box, then press Continue.',
      'Back in Cue, the channel shows under YouTube. Publish from Library > Edits or from a moment.',
    ],
    fixes: [
      { see: 'Allow Cue to upload videos when Google asks, then connect again.', fix: 'A permission box was left unticked. Press Connect again and tick every box on Google’s screen.' },
      { see: 'Finish connecting in the same browser you started in.', fix: 'Start again and finish in one browser window. Opening the Google link on another device does not work.' },
      { see: 'That connect link ran out. Try connecting again.', fix: 'The Google step took too long. Press Connect again.' },
      { see: 'Publishing to YouTube is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'Cue lost access. Reconnect it.', fix: 'Access was removed in your Google account or expired. Press Reconnect on the YouTube card.' },
      { see: 'The thumbnail was not set', fix: 'YouTube allows custom thumbnails on verified channels only. Verify at youtube.com/verify.' },
    ],
    ownerConfirm: ['15-minute upload limit and custom thumbnails require a verified channel.'],
  },
  {
    id: 'social-tiktok',
    group: 'social',
    title: 'Publish to TikTok',
    summary: 'Connect a TikTok account so Cue can send it your clips.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for TikTok. Until TikTok approves Cue, videos arrive in your TikTok inbox as drafts to finish in the app.',
    where: 'Settings > Connected accounts > TikTok',
    before: ['A TikTok account, and the TikTok app on your phone to finish drafts.'],
    steps: [
      'In Cue, open Settings, then Connected accounts.',
      'Under TikTok, press Connect.',
      'Sign in to TikTok and press Authorize.',
      'Back in Cue, the account shows under TikTok. Send a clip with Publish on a moment.',
    ],
    fixes: [
      { see: 'TikTok was not connected: access was not allowed.', fix: 'Cancel was pressed on TikTok’s screen. Press Connect again and choose Authorize.' },
      { see: 'Finish connecting in the same browser you started in.', fix: 'Start again and finish in one browser window.' },
      { see: 'Publishing to TikTok is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'The video is not on your profile', fix: 'Until TikTok approves Cue, videos go to your inbox. Open the TikTok app, tap the notification, then edit and post.' },
    ],
  },
  {
    id: 'social-instagram',
    group: 'social',
    title: 'Publish to Instagram',
    summary: 'Connect an Instagram professional account so Cue can post your clips as Reels.',
    status: 'server-setup',
    statusNote: `Works once this Cue server is set up for Meta (one Meta app covers Instagram and Facebook). ${META_REVIEW} Post results: likes and comments come with posting; views, reach, shares, saves and watch time need Allow results on Library > Results (Meta must approve that permission too).`,
    where: 'Settings > Connected accounts > Instagram',
    before: [
      'A professional Instagram account (Business or Creator). No app can post to a personal account.',
      'A Facebook Page linked to it: Cue connects Instagram through Facebook sign-in.',
    ],
    steps: [
      'In the Instagram app, open Settings, then Account type and tools, then Switch to a professional account. Pick Creator or Business.',
      'Link the account to your Facebook Page from Accounts Center.',
      'In Cue, open Settings, then Connected accounts. Under Instagram, press Connect.',
      'Sign in with Facebook. Pick the Instagram account and its Page, and allow every permission Cue asks for.',
      'Back in Cue, the account shows under Instagram. Post from Library > Posts > New post, or press Publish on a moment.',
      'To answer comments from Cue, press "Answer comments from Cue: allow it" on the account row.',
    ],
    fixes: [
      { see: 'Publishing to Instagram is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'No Instagram professional account came back. Switch the Instagram account to Business or Creator, link it to a Facebook Page, then connect again.', fix: 'Do the first two steps above, then press Connect again and pick the Page the account is linked to.' },
      { see: 'Facebook says you cannot use this app', fix: 'Until Meta approves Cue, only people added to Cue’s Meta app can connect. Ask whoever runs Cue to add you.' },
      { see: 'Cue no longer has access to this account. Reconnect it in Settings > Connected accounts.', fix: 'Press Reconnect on the Instagram card.' },
    ],
    ownerConfirm: ['Meta App Review for instagram_content_publish and the comment permissions; until then only people with a role on the app can connect.'],
    related: ['social-facebook', 'stream-instagram'],
  },
  {
    id: 'social-facebook',
    group: 'social',
    title: 'Publish to Facebook',
    summary: 'Connect a Facebook Page so Cue can post videos and Reels to it.',
    status: 'server-setup',
    statusNote: `Works once this Cue server is set up for Meta. ${META_REVIEW} Post results: likes and comments come with posting; views, reach, shares and watch time need Allow results on Library > Results (Meta must approve that permission too).`,
    where: 'Settings > Connected accounts > Facebook',
    before: [
      'A Facebook Page where you can create content. Facebook does not let apps post to personal profiles or groups.',
    ],
    steps: [
      'In Cue, open Settings, then Connected accounts. Under Facebook, press Connect.',
      'Sign in with Facebook, pick the Pages Cue may post to, and allow every permission.',
      'Back in Cue, each Page you picked shows under Facebook.',
      'Post from Library > Posts > New post, or press Publish on a moment. Choose Video or Reel (Reels are vertical, 3 to 90 seconds).',
      'To answer comments from Cue, press "Answer comments from Cue: allow it" on the Page row.',
    ],
    fixes: [
      { see: 'Publishing to Facebook is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'No Facebook Page came back. Pick at least one Page when Facebook asks, then connect again.', fix: 'Press Connect again and tick your Page on Facebook’s screen. You need a role on the Page that lets you create content.' },
      { see: 'Cue no longer has access to this Page. Reconnect it in Settings > Connected accounts.', fix: 'Press Reconnect on the Facebook card.' },
    ],
    ownerConfirm: ['Apps cannot publish to profiles (since 2018) or groups (Groups API retired 2024).'],
    related: ['social-instagram', 'stream-facebook'],
  },
  {
    id: 'social-linkedin',
    group: 'social',
    title: 'Publish to LinkedIn',
    summary: 'Connect your LinkedIn profile so Cue can post your exports and clips with your text.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for LinkedIn. Posting as a Company Page also needs LinkedIn’s approval for this server; posting as yourself does not. Post results (impressions, reach, reactions, comments, reposts; LinkedIn gives no video views) need LinkedIn’s approval of post analytics for this server, then Allow results on Library > Results.',
    where: 'Settings > Connected accounts > LinkedIn',
    before: ['Your LinkedIn profile. To post as a Company Page, you must be an admin of that Page.'],
    steps: [
      'In Cue, open Settings, then Connected accounts. Under LinkedIn, press Connect.',
      'Sign in to LinkedIn and press Allow.',
      'Back in Cue, your profile shows under LinkedIn.',
      'Post from Library > Posts > New post. Cue starts the text from the take’s LinkedIn draft in Library > Writing; up to 3,000 characters.',
    ],
    fixes: [
      { see: 'Publishing to LinkedIn is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'Posting as a Company Page is not turned on for this server. Post as yourself.', fix: 'This server does not have LinkedIn’s approval for Page posting. Post as yourself, or ask whoever runs Cue.' },
      { see: 'Cue is missing permission to post for this account. Reconnect it in Settings > Connected accounts.', fix: 'Press Reconnect on the LinkedIn card and press Allow.' },
      { see: 'LinkedIn says this is the same as a recent post. Change the text and try again.', fix: 'Edit the text of the post, then Try again.' },
    ],
    ownerConfirm: ['Community Management API approval for Company Page posting (LINKEDIN_ORG_POSTING).'],
    related: ['stream-linkedin'],
  },
  {
    id: 'social-x',
    group: 'social',
    title: 'Publish to X',
    summary: 'Connect an X account so Cue can post your clips with your text.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for X. How many posts it can make depends on this server’s X developer plan. Post results (impressions, likes, replies, reposts, bookmarks, video views) come with the connection but need a paid X API plan on this server.',
    where: 'Settings > Connected accounts > X',
    before: ['An X account. Clips up to 140 seconds; text up to 280 characters (longer if you pay for X).'],
    steps: [
      'In Cue, open Settings, then Connected accounts. Under X, press Connect.',
      'Sign in to X and press Authorize app.',
      'Back in Cue, the account shows under X.',
      'Post from Library > Posts > New post, or press Publish on a moment. Cue starts the text from the take’s X thread draft in Library > Writing.',
    ],
    fixes: [
      { see: 'Publishing to X is not set up on this server yet.', fix: NOT_SET_UP },
      { see: "Cue's X API plan does not allow more posts right now. The server owner needs to check the X developer plan.", fix: 'Nothing in your account can fix it: tell whoever runs Cue for your team.' },
      { see: 'X does not allow the same post twice. Change the text and try again.', fix: 'Edit the text of the post, then Try again.' },
      { see: 'X asked Cue to wait before posting again. Cue will try again when X allows it.', fix: 'Nothing to do: the post goes when X allows it.' },
    ],
    related: ['stream-x'],
  },
  {
    id: 'social-twitch',
    group: 'social',
    title: 'Connect Twitch',
    summary: 'Connect a Twitch channel to go live on it without a stream key and to show its alerts.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for Twitch. Until then, a pasted stream key still works. Cue does not post videos to Twitch.',
    where: 'Settings > Connected accounts > Twitch, or Settings > Alert sources > Twitch',
    before: ['A Twitch account with a verified email address.'],
    steps: [
      'To go live: in Cue, open Settings, then Connected accounts. Under Twitch, press Connect.',
      'Sign in to Twitch and press Authorize. Cue asks to read your stream key and to set your title and category.',
      'Back in Cue, the channel shows under Twitch. In a setup, add a Twitch destination and choose Sign in with Twitch.',
      'For alerts: open Settings, then Alert sources, and press Connect on the Twitch row. Twitch asks to read your followers, subscriptions and Bits. It is the same Twitch connection, so you sign in once.',
    ],
    fixes: [
      { see: 'Allow Cue to read your stream key and change your title when Twitch asks, then connect again.', fix: 'Press Connect again and press Authorize on Twitch’s screen.' },
      { see: 'Allow Cue to read your followers, subscriptions and Bits when Twitch asks, then connect again.', fix: 'Press Connect on the Twitch row in Alert sources again and press Authorize.' },
      { see: 'Finish connecting in the same browser you started in.', fix: 'Start again and finish in one browser window.' },
      { see: 'Going live on Twitch by signing in is not set up on this server yet. A stream key still works.', fix: NOT_SET_UP },
      { see: 'Twitch alerts are not set up on this server yet.', fix: NOT_SET_UP },
    ],
    related: ['stream-twitch', 'stream-account-sign-in', 'alerts-direct'],
  },
];

const PAGE_NOT_FILE = 'That link opens a web page, not the file itself.';

const FILES: ConnectGuide[] = [
  {
    id: 'import-google-drive',
    group: 'import',
    title: 'Add a file from Google Drive',
    summary: 'Pick files with the Google Drive button, or paste a share link.',
    status: 'works',
    statusNote: 'A share link works today. The Google Drive button works once this Cue server is set up for it; until then it says Not set up.',
    where: 'Library > a show > Add recordings > Cloud or link',
    before: ['The video or audio file in your Drive (MP4, MOV, WebM, MP3, WAV or M4A).'],
    steps: [
      'In Cue, open the show, press Add recordings, then Cloud or link.',
      'Press Google Drive, sign in to Google and pick up to 10 files. Cue only sees the files you pick.',
      'Or share by link: in Google Drive, right-click the file and choose Share. Under General access, choose Anyone with the link, then Copy link.',
      'Paste the link under the buttons and press Import.',
    ],
    fixes: [
      { see: PAGE_NOT_FILE, fix: 'The file is not shared with anyone who has the link, or it is too big for Drive’s direct download. Change the sharing, or download the file and add it from your computer.' },
      { see: 'You cannot choose Anyone with the link', fix: 'Your organisation blocks public links. Download the file and add it from your computer.' },
    ],
    related: ['import-dropbox', 'import-phone'],
  },
  {
    id: 'import-dropbox',
    group: 'import',
    title: 'Add a file from Dropbox',
    summary: 'Pick files with the Dropbox button, or paste the file’s Dropbox link.',
    status: 'works',
    statusNote: 'A share link works today. The Dropbox button works once this Cue server is set up for it; until then it says Not set up.',
    where: 'Library > a show > Add recordings > Cloud or link',
    before: ['The video or audio file in your Dropbox.'],
    steps: [
      'In Cue, open the show, press Add recordings, then Cloud or link.',
      'Press Dropbox, sign in and pick up to 10 files.',
      'Or share by link: in Dropbox, press Share on the file, then Copy link. The link must be viewable by anyone who has it.',
      'Paste the link under the buttons and press Import. Cue turns it into a download link itself.',
    ],
    fixes: [
      { see: PAGE_NOT_FILE, fix: 'The link has a password, has expired, or only lets invited people view it. Change the link settings to anyone with the link.' },
      { see: 'The import fails for a folder link', fix: 'Cue imports one file per link. Open the file itself in Dropbox and copy its link.' },
    ],
    related: ['import-google-drive'],
  },
  {
    id: 'import-phone',
    group: 'import',
    title: 'Send files from your phone',
    summary: 'Scan a code and send videos from your phone, no app needed.',
    status: 'works',
    where: 'Library > a show > Add recordings > From your phone',
    before: ['Your phone and your computer, both online.'],
    steps: [
      'In Cue on your computer, open the show, press Add recordings, then From your phone.',
      'Scan the code with your phone’s camera and open the link.',
      'Choose the videos or audio to send. They appear on your computer as they arrive.',
      'Keep your phone’s screen on and the page open until every file says Added.',
    ],
    fixes: [
      { see: 'This upload link has expired or was turned off. Scan the new code on your computer.', fix: 'The link lasts 30 minutes. Make a new one from From your phone and scan again.' },
      { see: 'A file stops part way', fix: 'Your phone paused the page when the screen locked or you switched apps. Go back to the page and keep it in front.' },
    ],
    related: ['join-phone'],
  },
];

const PODCAST: ConnectGuide[] = [
  {
    id: 'podcast-apple',
    group: 'podcast',
    title: 'List your podcast on Apple Podcasts',
    summary: 'Submit your Cue RSS feed in Apple Podcasts Connect.',
    status: 'works',
    statusNote: 'Cue does not submit for you yet: you paste the feed link into Apple yourself.',
    where: 'Podcasts > your podcast > Copy RSS feed link',
    before: [
      'An Apple Account.',
      'In Cue: a square cover from 1400 to 3000 px, an owner email, and at least one published episode.',
    ],
    steps: [
      'In Cue, open your podcast and press Copy RSS feed link.',
      'Open Apple Podcasts Connect (podcastsconnect.apple.com) and sign in.',
      'Add a new show and choose to add it with an RSS feed. Paste the link.',
      'Check the details Apple reads from the feed, then submit for review. Apple emails you when it is listed.',
    ],
    fixes: [
      { see: 'Apple cannot read or reach the feed', fix: 'The feed must be on Cue’s public web address. Copy the link again from Cue and check it opens in a private browser window.' },
      { see: 'Artwork is missing or the wrong size', fix: 'Upload a square cover from 1400 to 3000 px in the podcast’s details in Cue, then try again.' },
    ],
    ownerConfirm: ['Apple Podcasts Connect menu wording and artwork rule (1400 to 3000 px square, JPG or PNG).'],
    related: ['podcast-spotify'],
  },
  {
    id: 'podcast-spotify',
    group: 'podcast',
    title: 'List your podcast on Spotify',
    summary: 'Add your Cue RSS feed in Spotify for Creators.',
    status: 'works',
    statusNote: 'Cue does not submit for you yet: you paste the feed link into Spotify yourself.',
    where: 'Podcasts > your podcast > Copy RSS feed link',
    before: ['An owner email set in Cue: Spotify sends a code there to prove the show is yours.'],
    steps: [
      'In Cue, open your podcast and press Copy RSS feed link.',
      'Open Spotify for Creators (creators.spotify.com) and choose to add an existing podcast.',
      'Paste the feed link. Spotify emails a code to the owner email in the feed.',
      'Enter the code, add the category and language, then submit.',
    ],
    fixes: [
      { see: 'The code never arrives', fix: 'Spotify sends it to the owner email in the feed. Check it in the podcast’s details in Cue, save, and ask for a new code.' },
    ],
    ownerConfirm: ['Spotify for Creators flow (formerly Spotify for Podcasters).'],
    related: ['podcast-apple'],
  },
];

const ALERTS: ConnectGuide[] = [
  {
    id: 'alerts-streamlabs',
    group: 'alerts',
    title: 'Show Streamlabs alerts',
    summary: 'Paste your Streamlabs widget link into a scene.',
    status: 'works',
    where: 'Setups > a scene > Add source > Widgets > Alert box',
    before: ['A Streamlabs account connected to your Twitch, YouTube or other channel.'],
    steps: [
      'In the Streamlabs dashboard, open Alert box (or the widget you want).',
      'Copy the widget URL.',
      'In Cue, open your scene, press Add source, go to Widgets and pick Alert box.',
      'Paste the link and place it on the scene.',
    ],
    fixes: [
      { see: 'No alerts appear', fix: 'Send a test alert from Streamlabs. If it does not show, check the widget is connected to the channel you stream to.' },
      { see: 'The widget link was shown on stream', fix: 'Anyone with it can trigger your alerts. Make a new URL in Streamlabs and paste it again.' },
    ],
    related: ['alerts-streamelements', 'alerts-direct'],
  },
  {
    id: 'alerts-streamelements',
    group: 'alerts',
    title: 'Show StreamElements alerts',
    summary: 'Paste your StreamElements overlay link into a scene.',
    status: 'works',
    where: 'Setups > a scene > Add source > Widgets > Alert box',
    before: ['A StreamElements account connected to your channel, and an overlay with an AlertBox.'],
    steps: [
      'In StreamElements, open Streaming tools, then My overlays, and open the overlay with your alerts.',
      'Copy the overlay URL.',
      'In Cue, open your scene, press Add source, go to Widgets and pick Alert box.',
      'Paste the link and place it on the scene.',
    ],
    fixes: [{ see: 'No alerts appear', fix: 'Use Emulate in StreamElements to send a test. If it does not show, check the overlay is connected to the channel you stream to.' }],
    related: ['alerts-streamlabs'],
  },
  {
    id: 'alerts-direct',
    group: 'alerts',
    title: 'Alerts straight from Twitch or YouTube',
    summary: 'Follows, subs, cheers, raids and Super Chats without Streamlabs or StreamElements.',
    status: 'server-setup',
    statusNote: 'Works once this Cue server is set up for Twitch (Twitch alerts) and for YouTube (Super Chats and members). Kick alerts come through Streamlabs or StreamElements only.',
    where: 'Settings > Alert sources',
    before: [
      'Twitch: a Twitch account.',
      'YouTube: your channel connected in Settings > Connected accounts.',
      'A scene with the Alerts source (Setups > a scene > Add source > Widgets > Alerts), so alerts show on stream.',
    ],
    steps: [
      'In Cue, open Settings, then Alert sources.',
      'Twitch: press Connect on the Twitch row, sign in and press Authorize. Back in Cue, the row shows your channel.',
      'YouTube: press Use my channel on the YouTube row.',
      'Keep the switch on for each source you want. Sources listen only while you are live.',
      'Add the Alerts source to your scene, and fire a test from the Show panel in the studio.',
    ],
    fixes: [
      { see: 'Twitch alerts are not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'YouTube is not set up on this server yet.', fix: NOT_SET_UP },
      { see: 'Connect your YouTube channel first in Settings > Connected accounts.', fix: 'Connect the channel there, then press Use my channel again.' },
      { see: 'Twitch no longer lets Cue read your alerts. Reconnect Twitch in Settings > Alert sources.', fix: 'Press Reconnect on the Twitch row.' },
      { see: 'Paused to save YouTube quota. Alerts start again after midnight Pacific time.', fix: 'Nothing to do: YouTube alerts come back after the daily reset.' },
    ],
    related: ['alerts-streamlabs', 'alerts-streamelements', 'social-twitch'],
  },
];

const PEOPLE: ConnectGuide[] = [
  {
    id: 'calendar',
    group: 'calendar',
    title: 'Put a session in your calendar',
    summary: 'Add a booked session to Google Calendar, Outlook or Apple Calendar.',
    status: 'works',
    statusNote: 'Syncing your calendar so Cue sees when you are busy is not available yet.',
    where: 'Book > a session',
    before: ['A booked session.'],
    steps: [
      'In Cue, open Book and the session.',
      'Press Add to Google Calendar, or Download invite (.ics) for Outlook and Apple Calendar.',
      'Open the downloaded file; your calendar app adds the event.',
      'Guests you invite by email get their own calendar invite and reminders.',
    ],
    fixes: [
      { see: 'The time looks wrong', fix: 'Cue shows the time zone under each session. Check your computer’s time zone matches.' },
      { see: 'A guest did not get the invite', fix: 'Check the email address on the session and ask them to look in spam.' },
    ],
  },
  {
    id: 'join-phone',
    group: 'join',
    title: 'Join from a phone',
    summary: 'Guests join in the phone’s browser. No app needed.',
    status: 'works',
    where: 'Invite people > guest link',
    before: ['iPhone: Safari. Android: Chrome.', 'Headphones, so others do not hear an echo.'],
    steps: [
      'Open the invite link in Safari (iPhone) or Chrome (Android).',
      'Allow the camera and microphone when asked.',
      'Check your picture and sound in the green room, then join.',
      'Stay on the page while you are on. Switching apps can pause your camera.',
    ],
    fixes: [
      { see: 'The link opened inside Instagram, WhatsApp or another app', fix: 'Those in-app browsers often block the camera. Use the menu to open the link in Safari or Chrome.' },
      { see: 'Camera or microphone blocked (iPhone)', fix: 'Open Settings, then Apps, then Safari, and set Camera and Microphone to Ask or Allow. Reload the page.' },
      { see: 'Camera or microphone blocked (Android)', fix: 'In Chrome, tap the icon left of the address, then Permissions, and allow both. Reload the page.' },
      { see: 'Your picture froze after you switched apps', fix: 'Go back to the browser tab; the camera starts again.' },
    ],
    ownerConfirm: ['Not yet verified on a real iPhone or Android device (LAUNCH_PLAN 1.1). iOS settings path is Settings > Apps > Safari on iOS 18.'],
    related: ['import-phone'],
  },
];

export const ACCOUNT_GUIDES: ConnectGuide[] = [...SOCIAL, ...FILES, ...PODCAST, ...ALERTS, ...PEOPLE];
