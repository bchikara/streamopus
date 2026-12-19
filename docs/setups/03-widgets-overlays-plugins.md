# Setups 03 — Widgets, Overlays and Plugins

Research date: 2026-11-11. Labels: **[V]** = vendor claim or vendor docs, **[U]** = user evidence (reviews, forums), **[3P]** = third-party guide or blog. Reddit was not searched.

## Summary

- Every guide lists the same core widgets: **alert box, chat box, event list, and goal bar** ([Streamlabs](https://streamlabs.com/content-hub/post/how-to-increase-engagement-and-monetization-using-widgets) [V], [Hexeum](https://hexeum.net/c/stream-widgets) [3P], [Getrekt Labs](https://getrektlabs.com/blogs/news/top-5-twitch-overlays-to-drive-viewer-engagement) [3P]). Podcast, webinar and church hosts need different ones: lower thirds, featured comments, banners and tickers, and polls or Q&A ([StreamYard](https://support.streamyard.com/hc/en-us/articles/37760002843924-Display-Viewer-Comments-On-Screen-with-StreamYard-s-Chat-Overlay) [V], [BoxCast](https://boxcast.com/blog/why-churches-want-lower-thirds-in-their-video) [V]).
- Products follow one of two models. Browser studios (StreamYard, Restream Studio, Ecamm) build in a few branded widgets that work without setup. Desktop tools (OBS, Streamlabs, StreamElements) depend on **browser sources** (a widget is just a URL) and custom HTML/CSS/JS widgets.
- The top complaints are alerts that fail or arrive late, the CPU cost of browser sources, paywalled widgets, and setup friction.
- **Recommendation for Cue:** add native widget components to the egress compositor page, store their config in the Setup, and feed them from a single server-side event bus. Next, allow "URL layers" (browser sources), so creators can bring their existing StreamElements or Streamlabs widgets and nothing locks them in. Ship a sandboxed plugin SDK last, and only after there is demand. The SDK would reuse the same event bus and the StreamElements-style `fields + HTML/CSS/JS` model.

## 1. Widget catalogue and priority by segment

P0 = needed at launch, P1 = expected soon after, P2 = nice to have, — = not relevant to that segment.

| Widget | Gamers / streamers | Podcasters / interviews | Webinars / edu | Church | Notes |
|---|---|---|---|---|---|
| Chat box (all platforms merged) | P0 | P1 | P1 | P1 | Core per [Hexeum](https://hexeum.net/c/stream-widgets) [3P]; the multi-platform version is Restream's main pitch ([Restream](https://support.restream.io/en/articles/2524916-embed-restream-chat-into-obs) [V]) |
| Featured comment ("show on screen") | P1 | **P0** | **P0** | P0 | The default way to show chat in StreamYard and Ecamm ([StreamYard](https://support.streamyard.com/hc/en-us/articles/37760002843924-Display-Viewer-Comments-On-Screen-with-StreamYard-s-Chat-Overlay), [Ecamm](https://support.ecamm.com/en/articles/3980617-how-to-automatically-hide-comment-overlays) [V]) |
| Alert box (follow, sub, cheer, raid, tip) | **P0** | P2 | — | — | Covers follows, subs, donations and bits ([Getrekt](https://getrektlabs.com/blogs/news/why-alerts-widgets-matter-increase-viewer-interaction-retention-and-support) [3P]) |
| Goal bar (followers, subs, tips) | P0 | P2 | — | P1 (giving goal) | Grouped with hype widgets ([Getrekt](https://getrektlabs.com/blogs/news/top-5-twitch-overlays-to-drive-viewer-engagement) [3P]) |
| Event list / recent events | P1 | — | — | — | [Hexeum](https://hexeum.net/c/stream-widgets) [3P] |
| Tip jar / donation link + QR | P1 | P1 | P2 | **P0** | Churches show giving links in lower thirds ([Resi](https://resi.io/glossary/lower-thirds/) [V]) |
| Lower thirds / name tags | P2 | **P0** | **P0** | **P0** | Speaker introductions and scripture; keep to two lines at most ([Church Motion Graphics](https://www.churchmotiongraphics.com/blog/a-guide-to-lower-thirds-enhancing-the-worship-experience-with-seamless-on-screen-text/) [3P]) |
| Banner / scrolling ticker | P2 | P0 | P0 | P0 | StreamYard limits banners to 200 characters and tickers to 1,000 ([StreamYard blog](https://streamyard.com/blog/scrolling-ticker-tool) [V]) |
| Countdown / "starting soon" | P1 | P1 | P1 | P0 | Useful before every scheduled stream |
| Polls / Q&A | P2 (Twitch has native polls) | P1 | **P0** | P2 | Treated as core by webinar platforms ([Cvent](https://www.cvent.com/en/webinar-platform-features), [Zoho](https://help.zoho.com/portal/en/kb/articles/attendee-engagement-polls-and-q-a) [V]) |
| Live captions | P2 | P1 | P1 | P1 | Offered as an overlay by [Remo](https://es.remo.co/features/webinar-presentation) [V]; Cue already has a transcript pipeline |
| Social handles / sponsor slot (rotating image) | P1 | P1 | P2 | P2 | Static image or text rotator |
| Song lyrics / scripture | — | — | — | P1 | [Switcher](https://switcherstudio.com/blog/how-to-show-worship-lyrics-in-your-churchs-livestreams) [V]; CCLI licence credits are often left off ([Renewed Vision](https://renewedvision.com/blog/?p=1555) [V]) |
| Now playing, viewer count, emote wall, wheel spin | P2 | — | — | — | Long tail; better handled by URL layers or plugins |

## 2. How leading products do it

- **OBS** has no widgets of its own. It has a CEF **browser source** that loads any URL, plus native C/C++ plugins that often need recompiling for new OBS versions ([OBS dev guide](https://obsproject.com/kb/developer-guide) [V]). OBS 28 (Qt6) broke plugins built on Qt5, Stream Deck among them ([OBS KB](https://obsproject.com/kb/obs-studio-28-plugin-compatibility) [V], [PC Gamer](https://www.pcgamer.com/stream-deck-owners-should-be-extra-careful-upgrading-to-obs-studio-28) [3P]). *Pro:* open to any widget. *Con:* CPU cost and fragile plugins (see §3).
- **StreamElements** builds overlays in a web editor and outputs a single browser-source URL. Its custom widgets have **Fields (a JSON schema), HTML, CSS and JS** tabs, and receive events through `window.addEventListener('onEventReceived')` plus a key-value store (`SE_API`, `kvstore:update`) ([SE custom widget](https://docs.streamelements.com/overlays/custom-widget), [widget structure](https://docs.streamelements.com/overlays/widget-structure), [events](https://docs.streamelements.com/overlays/custom-widget-events) [V]). This is the de facto standard: creators and Fiverr sellers already build to it.
- **Streamlabs** offers built-in widgets (alert box, chat, goals, event list and others) as browser sources, and a Custom Widget with Custom Fields, HTML, CSS and JS. That widget "does not have any queuing system built in", unlike the Alert Box ([Streamlabs](https://support.streamlabs.com/hc/en-us/articles/46771000147739-How-to-Get-Started-with-Streamlabs-Custom-Widgets) [V]). The **App Store** accepts apps by application and has each one "vetted ... for functionality and safety". The 2019 launch reported a 70/30 revenue split with a $1M developer fund ([Streamlabs](https://streamlabs.com/obs/app-store) [V], [Game Developer](https://gamedeveloper.com/business/streamlabs-launches-app-store-with-1m-developer-fund) [3P]). Streamlabs is retiring several widgets in 2026 ([Streamlabs](https://streamlabs.com/ar-sa/content-hub/post/important-update-on-select-streamlabs-widgets) [V]).
- **StreamYard** has no plugins. It offers branded banners and tickers, click-to-feature comments (all plans), an automatic Chat Overlay (paid plans), and PNG/GIF overlays, one shown at a time ([help](https://support.streamyard.com/hc/en-us/articles/37760002843924-Display-Viewer-Comments-On-Screen-with-StreamYard-s-Chat-Overlay), [updates](https://new.streamyard.com/chat-overlay-improvements-part-i-279MGI) [V]). *Pro:* nothing to set up. *Con:* little room for alerts or custom code.
- **Restream** offers a multi-platform chat that can be embedded as a URL in OBS, plus an in-studio chat overlay. Changing the theme requires refreshing the browser-source cache ([Restream](https://support.restream.io/en/articles/2524916-embed-restream-chat-into-obs), [blog](https://restream.io/blog/chat-overlay-in-restream-studio.md) [V]).
- **Ecamm** turns a dragged comment into a styled overlay that hides automatically after a timer or a scene change, and also accepts **web widget overlays** (URLs) ([Ecamm](https://support.ecamm.com/en/articles/3897737-using-web-widget-overlays) [V]).
- **Lightstream** (a cloud studio) adds third-party integrations and a generic Browser Source as layers, each from a URL ([Lightstream](https://golightstream.com/?p=27200), [Pixel Chat](https://support.golightstream.com/hc/en-us/articles/39315710970009-How-do-I-add-a-Pixel-Chat-overlay) [V]). This cloud model is the closest to Cue's.
- **Twitch Extensions** come in three types: panel, component and video overlay. A creator can run up to 3 panels, 2 components and 1 overlay at once ([Creator Camp](https://www.twitch.tv/creatorcamp/level1/monetization/extensions/) [V]). Extensions run in a **sandboxed iframe** and talk to the page over postMessage. The Extension Helper must be the first script loaded ([Twitch](https://dev.twitch.tv/extensions), [policies](https://dev.twitch.tv/docs/extensions/guidelines-and-policies) [V]). Every release goes through **review** (metadata, policy, functional and code checks); in 2018 only 29% passed on the first try ([TwitchDev slides](https://www.slideshare.net/twitchdev/twitch-extension-review-process-the-missing-manual) [V, dated]). Since 2022, a **CSP domain allowlist** has been required for images, media and fetch, and shared-hosting wildcards are rejected ([dev forum](https://discuss.dev.twitch.tv/t/new-extensions-policy-for-content-security-policy-csp-directives-and-timeline-for-enforcement/33695) [V], [wildcards thread](https://discuss.dev.twitch.tv/t/wildcards-as-subdomains-in-allowlists/40099) [U]). *Pro:* a safe, monetisable model (Bits revenue is shared, [docs](https://dev.twitch.tv/docs/extensions/bits/) [V]). *Con:* heavy review friction and Twitch-only.

## 3. User needs and complaints, ranked

1. **Alerts fail or arrive late.** Users report alerts minutes late ([Razer Insider](https://insider.razer.com/razer-support-45/missing-notifications-slow-to-react-synapse-streamer-companion-app-30608) [U]), visuals 10–15 seconds behind the sound ([OBS forum](https://obsproject.com/forum/threads/alert-delays.67756/latest) [U]), and alerts that pass the test but don't show in OBS ([OBS forum](https://obsproject.com/forum/threads/alerts-not-triggering-when-live.169926/) [U]). Streamlabs itself says YouTube subscriber alerts can take **up to 4 hours** and that custom CSS/HTML is a common cause of failures ([Streamlabs](https://support.streamlabs.com/hc/en-us/articles/115000090014-Alerts-Widget-Troubleshooting) [V]).
2. **Browser sources are expensive.** Animated widgets eat CPU ([OBS forum](https://obsproject.com/forum/threads/very-high-cpu-usage-from-browser-sources.142906) [U]). One user reported 40%+ CPU from two StreamElements sources ([OBS forum](https://obsproject.com/forum/threads/high-cpu-due-to-streamelements-browser-source.156840/) [U]). OBS 31 had an idle-CPU regression in obs-browser ([OBS forum](https://obsproject.com/forum/threads/abnormally-high-cpu-usage-for-recent-obs-versions-v31-0-0-caused-by-obs-browser.181332) [U]). A common rule of thumb is no more than 3–4 sources ([obs-versions](https://obs-versions.com/blog/obs-performance-tuning) [3P]). *Cue avoids this because compositing happens on the server, but the cost moves to egress workers.*
3. **Paywalls and upsells.** G2 users say "many essential tools behind paywalls" and "the widgets I wanted were all paid" ([G2](https://g2.com/products/streamlabs/reviews?page=6) [U]). Trustpilot reviewers call Ultra overpriced and unstable ([Trustpilot](https://ie.trustpilot.com/review/streamlabs.com) [U]).
4. **Setup is complicated.** Users juggle URLs, cache refreshes and separate dashboards ([Restream](https://support.restream.io/en/articles/2524916-embed-restream-chat-into-obs) [V]). StreamElements updates "can be buggy" ([G2](https://www.g2.com/products/streamelements) [U]).
5. **Creators want custom CSS/HTML**, as shown by the existence of custom-widget editors at both StreamElements and Streamlabs and paid Fiverr gigs selling them ([Fiverr](https://fiverr.com/art_graphicpro/do-twitch-streamlabs-custom-sub-goal-donation-goal-widget-with-html-css) [U]).
6. **Donation fees and chargebacks.** Streamlabs takes no cut but card tips pay 2.9% + $0.30, and chargeback fees come out of the creator's balance ([Streamlabs](https://streamlabs.com/content-hub/post/stripe-tipping-faqs) [V]). PayPal dispute scams target streamers ([PayPal Community](https://www.paypal-community.com/t5/Transactions-Archives/I-m-a-streamer-Why-does-PayPal-put-all-the-tips-I-get-on-hold/td-p/2963030) [U]). PayPal chargeback protection needs extra donor data ([Streamlabs](https://streamlabs.com/content-hub/post/tipping-paypal-chargeback-protection) [V]).
7. **Platform rules.** See the Twitch review and CSP requirements in §2.

## 4. Recommended architecture for Cue

Today Cue calls `startRoomCompositeEgress` with the default template (`backend/src/controllers/livekitController.ts:75`). LiveKit supports a **custom template**: any web app at a `customBaseUrl`, built with `@livekit/egress-sdk` ([LiveKit](https://docs.livekit.io/home/egress/custom-template), [composite](https://docs.livekit.io/transport/media/ingress-egress/egress/composite-recording.md) [V]).

**Layer A: built-in widgets (do first).**
- Build a Cue compositor page (custom template) that renders the video layout **plus** the widget layer.
- Store widgets as typed JSON in the Setup: `{type, position, style, config}`.
- Use the same React components in the studio preview and in egress, so the preview matches the output exactly.
- Push live state (show a banner, feature a comment, poll results) over LiveKit data messages or room metadata, which the template already subscribes to.
- **Event bus (server side):**
  - Twitch EventSub over WebSocket or webhook (follow v2 needs moderator scope; subscribe, cheer, raid) ([Twitch](https://dev.twitch.tv/docs/eventsub/eventsub-subscription-types/) [V])
  - YouTube `liveChatMessages.streamList` (gRPC server-streaming) and `superChatEvents` ([Google](https://developers.google.com/youtube/v3/live/docs/liveChatMessages/streamList), [API](https://developers.google.com/youtube/v3/live/docs) [V])
  - Ko-fi webhooks (form POST, `verification_token`) ([Ko-fi](https://help.ko-fi.com/hc/en-us/articles/360004162298) [V])
  - Stripe or Streamlabs tips as later sources
- Normalise every event into one `CueEvent` type, queue alerts on the server, de-duplicate, and keep a replay log.
- *Risks:* the template must stay light because egress CPU is Cue's own cost; YouTube has no real-time follower event; Twitch scope reviews.

**Layer B: URL layers / browser sources (do second).**
- Let creators paste a StreamElements, Streamlabs or Restream overlay URL as a layer, rendered as an `<iframe>` in the compositor. This brings their existing alerts and avoids lock-in, which is how Lightstream and Ecamm do it.
- *Risks:*
  - Third-party pages can be heavy (cap 2–3 per Setup and show a cost meter).
  - Some sites block iframes with X-Frame-Options or CSP.
  - Audio from alerts must be routed into the egress mix.
  - Unknown URLs run in Cue's egress: sandbox each iframe (`sandbox="allow-scripts"`, no same-origin) and give each one its own origin.

**Layer C: plugin SDK (do last).**
- Match StreamElements' model so existing widgets can be ported: a `manifest.json` (name, version, fields schema, permissions such as `events:twitch.follow`, `chat:read`, `network:[domains]`) and an HTML/CSS/JS bundle.
- Run each plugin in a sandboxed iframe on a separate origin. Deliver `CueEvent`s through postMessage with a small helper script, the way Twitch's Extension Helper works.
- Enforce CSP allowlists the way Twitch does.
- Start with **private plugins** (own account only) and keep a public marketplace with review for later.
- *Risks:* moderation and malware review load, slower egress, and keeping the API stable for years. That last risk is what broke OBS plugins.

## 5. Phased recommendation

1. **Phase 1 (Setups v1):** custom egress template; lower third, banner/ticker, featured comment, merged chat box, countdown, logo/sponsor rotator and QR/tip link. These cover podcast, webinar and church P0s.
2. **Phase 2:** event bus (Twitch EventSub, YouTube chat and Super Chat, Ko-fi); alert box, goal bar and event list (gamer P0s); polls/Q&A and captions overlay.
3. **Phase 3:** URL layers with sandboxing and a performance budget; import of StreamElements and Streamlabs overlay links.
4. **Phase 4:** private custom widgets (fields + HTML/CSS/JS, events through postMessage) and a template gallery. Open a reviewed marketplace only if usage data justifies it.
