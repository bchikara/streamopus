# Backstage: research and design decisions

Research done 2026-11-11 before building the studio backstage (the waiting area between "guest clicked the link" and "guest is on stage"). Three segments were researched separately: podcasters and interview shows; gamers and live streamers; webinars, events, education, churches, musicians, business shows and call-ins. Reddit was unreachable from our tools, so evidence comes from Twitch UserVoice, the OBS, vMix and Zoom forums, review sites (Trustpilot, Capterra, G2 via AWS Marketplace), feature-request boards, producer guides and vendor docs. Vendor claims are marked as such; user evidence is thin in places and says so.

## How the leading products do it

| Product | Behaviour |
|---|---|
| Riverside | Host or producer moves someone backstage: removed from the stage feed, recording of their track stops, muted and cannot unmute, can still watch the session like an audience member. A new track starts each time they go on or off stage. Producers cannot be moved backstage. Lobby with "Let in" and "Let everyone in". |
| StreamYard | Guests wait backstage or in a Greenroom (Teams/Business). Host clicks "Add to stream". Hosts (who must be backstage themselves) can make private 1:1 video calls with Greenroom guests; moving the guest on air ends the call. Waiting guests cannot see what is on stream. Private text chat for studio members. |
| Restream Studio | Guests appear under Sources; the host toggles them on or off screen. "I can't hear my guest" is a top support question because the guest is still backstage. |
| Zoom Webinar | Practice session before going live, cannot be reopened after. Backstage (Zoom Events licence) lets panelists watch and hear the live session; recording and spotlighting cannot be done from backstage. |
| VDO.Ninja | Director room; guests wait in a green room; "a blank page makes people refresh, leave or message the host at a bad moment". |

## What users need (all three segments agree)

1. **The truth about a guest's setup before they go on.** The actual mic name (the built-in laptop mic is the classic mistake), a live level meter, headphones or echo risk, and a clear "blocked: permission denied" with fix steps for the guest, so the host is not doing tech support live. Sources: School of Podcasting (recording-in-riverside), Zencastr "guest stuck in the green room", Restream reviews on Capterra, Twitch Guest Star feedback.
2. **No doubt about being live.** An obvious offstage marker on the guest's own screen, "you're next", "you're on stage", and confirmation before a live guest leaves. Source: Twitch Guest Star feedback ("It should be more visually obvious that someone is backstage").
3. **Waiting guests hear the show,** with their own mic muted. Callers, musicians and panelists listen to time their entry; low-latency stage audio, never the delayed platform stream (guests hearing the host twice is a recurring Twitch complaint).
4. **Private talk to anyone, including people on stage:** talkback and quick cues ("wrap up", "you're next"). The most-requested producer feature in vMix and Zoom threads.
5. **Producers and mods admit and move people,** not only the owner (agencies running client shows; streamers delegating to mods; Riverside producers hitting a lock).
6. **A dropped guest goes straight back to where they were.** UT Austin's Zoom guide: a dropped participant lands in the waiting room and must be readmitted, which disrupts the session.
7. **Expected but not arrived.** "Not here yet, booked 5 min ago" with a way to resend the link. No-shows are a recurring podcaster topic.
8. **Do not leave before the upload is safe.** The most severe podcaster loss (Trustpilot and Capterra reviews of Riverside and Zencastr). After their part, a guest waits with upload progress and leaves at "Safe to leave"; the host can release them.
9. **Never unmute anyone automatically** (StreamYard iOS app review) and show the device type ("iPhone, Safari").

## Segment-specific needs (later phases)

- **Streamers:** viewer call-in queue with eligibility filters (everyone, followers, subs) and one-click decline-and-ban; an instant "send back" hotkey for a guest who says something bad; per-guest volume clearly labelled stream mix vs my monitor; noise suppression and auto-gain toggles; test and preview a guest's screen share backstage.
- **Events and education:** speaking timer visible to speakers and not the audience; a rehearsal room that can reopen mid-show; per-show toggle between a shared green room (panels) and isolated waiting (debates); sign-language interpreters as an always-on, always-recorded role.
- **Musicians and churches:** "music mode" that turns off echo cancellation and noise suppression.
- **Podcasters:** a tech-check link usable a day before; an optional recorded warm-up (recording must still never start silently).

## Decisions (owner, 2026-11-11)

- Guests land backstage; the host or a producer brings them on (with "Bring everyone on").
- Backstage guests watch and hear the stage live; their mic is muted to everyone; they are not recorded.
- Host and producer can talk privately with a backstage guest. A private talk is never recorded: while recording, only producers (never recorded) can start one; the host can talk privately only when not recording. Producers can also talk back to people on stage.
- Waiting guests are kept apart by default (no backstage-to-backstage audio); a group green room is a later toggle.
- Backstage v1 = needs 1 to 9 above, plus a visible "Recording starts now" for everyone. Segment-specific needs wait for their own phase.

## Sources

- https://twitch.uservoice.com/forums/924712-creator-dashboard/suggestions/45727603--feature-guest-star
- https://twitch.uservoice.com/forums/923383-creators-and-stream-features/suggestions/46350034-guest-star-feedback
- https://twitch.uservoice.com/forums/923383-creators-and-stream-features/suggestions/48547028-do-not-implement-guest-star-call-feature
- https://obsproject.com/forum/threads/constant-feedback-loop-microphone-echo-when-using-discord.158566/
- https://obsproject.com/forum/threads/feature-request-stream-delay-censor-hotkey.73985/
- https://docs.vdo.ninja/guides/green-room-and-guest-approval-options
- https://forums.vmix.com/posts/m89558-A--green-room--function-for-vMix-Call
- https://forums.vmix.com/posts/t12398-Sending-Talkback-To-Each-Contributor
- https://devforum.zoom.us/t/on-screen-timer-clock-app/14949
- https://devforum.zoom.us/t/practice-session/63624
- https://community.zoom.com/t5/Zoom-Webinars/Backstage-Area-for-Zoom-Webinar/m-p/122468
- https://wikis.utexas.edu/x/MbtkDw
- https://www.torontomu.ca/courses/toolbox/zoom/accessibility/
- https://community.zoom.com/meetings-2/live-streaming-church-service-audio-issue-40333
- https://www.schoolofpodcasting.com/blog/recording-in-riverside/
- https://support.zencastr.com/en/articles/17233669-guest-stuck-in-the-green-room
- https://www.trustpilot.com/review/riverside.fm?page=2
- https://audioinsurgent.substack.com/p/prepping-your-guests
- https://thehangarstudios.com/remote-podcast-interview-studio-quality/
- https://feedback.descript.com/feature-requests/p/green-room-for-guests-to-wait-in
- https://support.riverside.com/hc/en-us/articles/19287830081053-Move-participants-backstage
- https://support.riverside.com/hc/en-us/articles/19288303793437-What-do-participants-see-when-they-are-hidden-or-backstage
- https://support.riverside.com/hc/en-us/articles/5449138920605-Accept-guests-waiting-in-the-lobby
- https://support.streamyard.com/hc/en-us/articles/6342816437268-Using-the-Greenroom
- https://support.streamyard.com/hc/articles/360043291612
- https://support.restream.io/en/articles/9297598-how-to-manage-your-guests-in-studio-2-0
- https://support.restream.io/en/articles/9317380-i-can-t-hear-my-guest-in-studio
- https://www.capterra.com/p/184117/Restream/reviews/
- https://www.podcastconsultant.com/guest-no-show/
- https://alexbirkett.com/podcast-interview/
- https://virtualvelocity.com/2026/06/12/virtual-event-run-of-show-complete-guide
- https://github.com/ArnoldFamini21/livestream-studio/pull/314
