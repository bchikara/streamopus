# Meeting agent: research (2026-11-15)

Owner request: an agentic workflow driven by conversation, not recording. A team meets, decides what needs doing and who does it, and the assistant does what Claude does when it is invited to a meeting (a Team/Enterprise feature), inside Cue.

## What Claude Meetings does (beta from 2026-11-12, Team and Enterprise, Google Meet only)

Read: javiersaezhurtado.com and neoteo.com (both cite Anthropic's announcement and help centre). Axios and sumus.im could not be read.

- **Joining:** from Claude's Meetings section, pick a calendar meeting and "Add Claude" (Google Calendar connected). Auto-join for all meetings or all but one-on-ones. Joins as a visible participant, posts a notice with a link to the meeting page in the Meet chat. If the host declines, it does not retry.
- **During the call:** answers when addressed by voice ("Claude, ...") or in Meet chat, written in the chat for everyone. Takes notes, tracks action items, drafts content live; makes docs, whiteboards and presentations on request; describes the shared screen; live transcript on the meeting page. Connected tools need the tool owner's permission (spoken requests re-check the speaker). Can be told to stop listening or leave; stays up to 8 hours.
- **After:** a meeting page in claude.ai with summary, action items, transcript and anything made; org members on the invite get a summary email; ask about the meeting later in any chat. No transcript export yet (Gong, Granola, Fireflies, Otter "in work"). Owners of action items are not mentioned.
- **Consent and data:** identifies itself and posts a notice; keeps transcript, summary and screen descriptions, not audio; the person who added it is responsible for consent. Business content not used for training.
- **Controls:** owner switch on/off, outside guests allowed or blocked, connected tools allowed or blocked in meetings. Team on by default, Enterprise off until an admin enables it. Outside guests are transcribed but get no page.
- **Price:** free in beta for notes, transcripts and in-call answers; documents and whiteboards free until 2027-02-10.

## What Cue does differently

Cue is the meeting room, so nothing has to join as a bot, and Cue already has the session, the people in it, chat, screen share and the AI-worker model (you approve, or autopilot).

1. Meeting mode: a session without media recording, only a live transcript, with a clear "the assistant is listening" notice and stop-listening.
2. Ask in the meeting by voice or chat; answers in chat; understands the shared screen.
3. Meeting page: summary, decisions, action items with an owner and a due date per person, each attendee emailed their own items.
4. The agent does the follow-up: drafts the doc or email, creates tickets or tasks, books the follow-up, posts to Slack, through connected tools with permission and an approve step; tracks items to done.
5. Ask across past meetings ("what did we decide about X", "what is Sam working on").
6. Later: calendar auto-join and joining Google Meet, Zoom and Teams calls.
7. Consent, privacy and team controls from the start.

Tracker: category "Meetings agent" (`mtg-*`).

## Sources

- https://javiersaezhurtado.com/en/articles/claude-meetings-explained/
- https://www.neoteo.com/en/claude-meetings-in-google-meet-what-the-beta-does
- https://www.axios.com/2026/11/10/anthropic-claude-meetings-knowledge-work (not readable, 403)
- https://www.datastudios.org/post/claude-meetings-beta-google-meet-team-enterprise-free-notes-transcripts
