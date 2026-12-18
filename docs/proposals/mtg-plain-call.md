# Proposal: plain meetings ("Just a call") — tracker mtg-plain-call (P1)

Status: design only, waiting for the owner. Nothing is built.

## Problem

Today every `kind: 'meeting'` session starts with live transcription and the assistant on (`home/actions.ts` meeting(), `BookingForm.tsx` kind switch, Home "Start a meeting · Transcript only", command menu). The only escape is in-call Pause, and even paused the chip and join card still talk about AI notes and memory. A person who just wants to talk has no way to say so.

## What others do (sources)

- **Google Meet**: "Take notes for me" is off by default. You turn it on in Calendar, in the green room, or in the call (top right). With host management on, only hosts can turn it on. Everyone is told and sees a pencil icon; people who join later get the notice; admins can require consent. ([Meet help](https://support.google.com/meet/answer/14754931), [Calendar settings](https://support.google.com/meet/answer/16909639), [consent update](https://workspaceupdates.googleblog.com/2026/04/require-explicit-consent-for-take-notes-with-Gemini-recordings-and-transcripts-in-Google-Meet.html))
- **Zoom AI Companion**: the summary is off unless the host turns it on, either per meeting when scheduling or with an "auto start" setting that is off by default. Only the host or co-host can start or stop it, and everyone in the call is notified. ([Cornell](https://it.cornell.edu/zoom/zoom-ai-companion-host-quick-start), [Stanford](https://uit.stanford.edu/service/zoom/ai))
- **Teams**: "Record and transcribe automatically" is a meeting option that is off by default (on only for webinars and town halls), and admin policy decides whether it shows at all. Copilot can run "only during the meeting" with no transcript. ([Learn: auto recording](https://learn.microsoft.com/microsoftteams/manage-teams-auto-recording), [Copilot without transcript](https://support.microsoft.com/en-us/topic/a59cb88c-0f6b-4a20-a47a-3a1c9a818bd9))
- **Riverside / Loom**: transcripts come after the recording; nothing is written down live. We did not check Claude's meeting product against sources, so it is not used here.

**The pattern:** the call is plain unless someone turns notes on. The choice sits next to the meeting (when you schedule it, in the green room, in the call), only the host can turn notes on, and everyone gets one notice when it starts. We copy this. We do not copy Stanford's "accept or leave" gate, because a blocking modal on a routine event goes against the project's design rule.

## UI (tape/lime, `components/tape/ui.ts`)

- **Home start** (`Side.tsx`): one "Start a meeting" key, with a `SEGMENTED` control inside it: **Just a call** / **With notes**. The last choice is remembered in localStorage. The hint text changes to match ("No transcript" / "Transcript + assistant").
- **Command menu** (`CallSheetHome.tsx`): two commands, "Start a call" (keywords: plain, talk, no transcript) and "Start a meeting with notes".
- **Booking form**: under Meeting, a second `SEGMENTED` row labelled "Notes" with **Off** / **On**. The copy on line 217 changes to fit. If the workspace policy has transcribe set to 'off', the row is hidden and says "Notes are off in this workspace".
- **In-call, plain**: no chip and no join card. The host sees a `BTN_SECONDARY` button "Turn on notes" where Pause sits now. Guests see nothing.
- **Turning notes on**: one click with no confirm dialog. Everyone (not only new joiners) then gets the existing `JoinNotice` card, with the opt-outs on it, and the lime chip appears. A system line goes into chat ("Ana turned on notes"), the same way the recording notice works. The assistant follows the existing policy from then on.
- **Plain copy**: the chip, card and assistant panel never mention AI or memory while notes have never been turned on.

## Data model

- `Session.notes?: 'off' | 'on'`, set when the session is created. Unset means 'on' (keeps today's behaviour, no migration).
- `Meeting.notesOn: boolean`, copied from the session in `findOrStartMeeting`. This is different from `paused`: paused means "notes were on and are on hold". `meetingState` returns it.
- `chunkVerdict` refuses audio while `!notesOn`, and the client sends no audio at all. The server gate is what makes sure nothing starts without everyone knowing.
- `POST /api/meetings/:sessionId/notes {on:true}`: host or producer only (403 otherwise), checked against the policy (transcribe 'off' wins; 'admins' needs an admin host). It emits `meeting:state` plus the notice. Turning notes back off is Pause, which already exists.
- Per-person opt-out and "don't remember me" stay as they are and apply once notes are on. The guest rule `guests:'skip'` still applies.

## Default (owner's call)

We recommend **Just a call by default** for Home and booking, which is what Meet, Zoom and Teams do. Notes are a feature you choose, and plain-by-default is the privacy-safe choice. The cost is that fewer meetings feed notes and memory. The other option is to keep notes on by default and just add the switch.

## Security / privacy

- No silent start: the server refuses audio until notesOn, and every turn-on is announced to everyone in the room, including people who join later.
- Only the host or producer can turn notes on. Guests cannot.
- Workspace policy is still the ceiling. A plain choice can only narrow what the policy allows.
- Audit: write `notesOnAt` and `notesOnBy` on the Meeting.

## Test plan

- Policy check (`utils/__checks__/meeting-policy.check.ts`): add notes on/off × transcribe rule cases.
- A new pure check: `chunkVerdict` refuses audio while notes are off.
- A DB check against our own mongod: the session's notes value carries into the Meeting; a guest gets 403 on turn-on and a host gets 200; with policy 'off' the request is refused.
- e2e (later, one stack): start a plain call, see no chip and no card; the host turns notes on, both tabs get the card and the chip; the booking-form toggle round-trips.
