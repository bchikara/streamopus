# Co-editing under load (tracker collab-coedit-load-test)

Co-editing (edit rooms over Socket.IO, cut merge, live word fixes, presence, follow, review presence) had only been tried with 3 people. This page is what happens with 5, 10, 20, 30 and 50 people in one edit, what we changed because of it, and the numbers the owner needs to sign off.

## How it was measured

Script: `scripts/load/coedit.mjs` (+ `scripts/load/lib/coedit.mjs`), no browsers. Run it against a stack started only for it:

```
TARGET=http://127.0.0.1:<api port> LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
LOAD_MONGO_URI=mongodb://127.0.0.1:<mongo port>/<db> LOAD_EDITOR_STEPS=5,10,20,30,50 \
LOAD_STEP_SEC=30 LOAD_PIDS=api:<api pid>,mongo:<mongod pid> node scripts/load/coedit.mjs
```

- Accounts are made through sign-up (and deleted at the end); the team, show, a one-hour take and its 2,000-word transcript are written straight into the test database. The first account owns the workspace, the rest are editors. Every step opens a fresh edit of that take.
- Each simulated editor does what the editor does, all at once, for 30 s:
  - **playhead**: one `edit:presence` every 250 ms (the editor's own pace while playing), a selection every 3 s;
  - **cuts**: every 3 s (+-50%) it cuts its own one-second stretch and saves (`PUT /api/edits/:id` with the rev it holds). A 409 is merged onto the stored edit with the editor's own merge (`frontend/lib/edit/merge.ts`, bundled as is) and saved again, up to 6 merges in a row (`useAutosave` `MAX_REBASES`); past that the real editor stops and asks, counted here as **gave up**. After someone else's `edit:saved` an idle editor reads the document again (`GET /api/edits/:id/doc`), as the editor does;
  - **word fixes**: every 5 s one editor corrects a transcript word (`PATCH /api/recordings/:id/transcript/words`);
  - **reconnects**: every 10 s one editor drops and rejoins with `since`, and must get the saves it missed.
- Then the stored edit must hold every cut that was saved and nothing else cut (**cuts lost**, **extra cut**).
- Fan-out latency is from the send (or the saving PUT) to each other editor seeing it, on one clock. A **probe** (`GET /health/live` every 250 ms) shows how responsive the API itself was beside the work.
- This is everyone cutting nonstop, every 3 s: far busier than a real team. What matters for a real edit is the total saves per second in one edit, see "Reading it" below.

Machine: the shared 10-core, 16 GB development Mac, with other builders' stacks running (load average 11-16 during the final run, and swap in use). One API process (ts-node), one mongod, one Redis. Absolute latencies are therefore pessimistic; earlier runs at load average 20-30 stalled for whole steps and are not used. Run it again on staging hardware before launch (OWNER).

## Results (final run, presence pacing on; 2026-12-20)

Everyone cutting every ~3 s, playheads moving, a word fix every 5 s, a reconnect every 10 s.

| Editors | Saves stored / tried | 409s merged | Gave up (editor would ask) | Save p50 / p95 incl. merges (ms) | Presence p50 / p95 (ms) | Presence delivered | `edit:saved` p95 (ms) | Probe p95 (ms) | API CPU (one core) / memory | Mongo CPU | Cuts lost |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 5 | 52 / 52 | 2 | 0 | 9 / 39 | 3 / 9 | 100% | 38 | 5 | 9% / 443 MB | 3% | 0 |
| 10 | 93 / 93 | 28 | 0 | 10 / 1,106 | 4 / 348 | 100% | 619 | 100 | 15% / 395 MB | 5% | 0 |
| 20 | 143 / 158 | 266 | 15 (9%) | 81 / 2,065 | 42 / 301 | 100% | 416 | 161 | 27% / 405 MB | 11% | 0 |
| 30 | 190 / 213 | 360 | 23 (11%) | 44 / 2,472 | 186 / 695 | 74% (paced) | 375 | 200 | 39% / 442 MB | 16% | 0 |
| 50 | 273 / 290 | 372 | 17 (6%) | 47 / 1,723 | 144 / 408 | 27% (paced) | 164 | 83 | 59% / 457 MB | 21% | 0 |

Playheads only (no saves, word fixes or reconnects), to see the fan-out on its own:

| Tabs | Presence sent / delivered to others | Presence p50 / p95 (ms) | Delivered | API CPU | CPU per delivery |
|---|---|---|---|---|---|
| 10 | 1,190 / 10,710 | 29 / 417 | 100% | 12% | about 0.35 ms (mostly fixed cost) |
| 30 | 3,540 / 66,265 | 170 / 1,108 | 65% (paced) | 20% | about 0.09 ms |
| 50 | 5,350 / 72,863 | 201 / 1,408 | 28% (paced) | 14% | about 0.06 ms |

With pacing a big room's playhead moves about once a second instead of four times, so p95 is about the wait itself (1 s at 50 tabs); the API stays light.

Every step: no errors, every reconnect got its missed saves complete, and every saved cut was in the final edit with nothing else cut (0 lost, 0 s extra). Word fixes reached every editor (p95 65-230 ms where measured).

The same 50 without presence pacing (earlier code, a 15 s step at a similar machine load of 15): presence p50 339 ms / p95 1,648 ms, 958 409s and 125 of 151 saves given up (the API was busy fanning out 9,800 playheads a second, so saves took longer and collided more).

## Reading it

1. **The merge is right at every size.** No cut was ever lost or doubled, at 50 people saving at once. The server's revision check plus the editor's merge hold.
2. **Save collisions are the first limit, not CPU.** Saves to one edit are ordered by its revision, so the more saves per second land on one edit, the more often a save must merge and try again. Up to about 3 saves a second in one edit (10 people cutting every 3 s) nothing gave up; from about 5 a second (20 people) roughly one save in ten needed more than six merges in a row, which in the real editor stops and asks the person. A real team saves far less often (one change every 20-30 s per person is busy editing), so 25 people at a real pace is about the 10-people row.
3. **Presence fan-out grows with the square of the room.** Every playhead goes to every other tab: 50 tabs at 4 a second is 9,800 deliveries a second, plus a database access check per message. That is what starved the API at 50 before pacing.
4. **Each save makes every other editor read the document once** (`pull` after `edit:saved`): at 50 people that was about 400 reads a second, the largest share of requests. Fine at today's sizes; the next thing to change if rooms grow (send the change with the notice, or let idle editors read at most once a second).
5. One API process used at most 59% of a core and 460 MB at 50 people; Mongo 21%. Memory did not grow with the room.

## What changed because of it

- **Presence pacing** (`backend/src/socket/handlers/editPresencePace.ts`, `utils/editPresence.ts presenceGapMs`, limits in `socket/editRoomLimits.ts`): a room may cause `PRESENCE_ROOM_BUDGET` (2,400) presence deliveries a second. Under it (up to about 25 tabs) nothing changes. Past it each tab's playhead is sent at most every n x (n - 1) / 2,400 s (about 1 s at 50 tabs, never more than 2 s), the latest position kept and sent at the end of the wait, so a stopped playhead always shows where it stopped. The access check now runs for each message that goes out, so skipped ones cost no database read. The room size is this instance's count.
- **Editors at once per plan** (`config/plans.ts editorsPerEdit`, rules `utils/editSeats.ts`, `services/editSeats.ts`, join and `edit:seat-free` in `socket/handlers/editRoomHandlers.ts`, the save in `controllers/editController.ts`): past the cap the next editor opens the edit view-only with one line, and edits as soon as someone leaves. See docs/PRICING.md "Editing together". Only with `USAGE_ENFORCE`.

## Proposed caps (OWNER SIGN-OFF)

| Plan | Editors at once | Team today (owner + teammates) |
|---|---|---|
| Trial | 10 | 3 |
| Creator | 3 | 2 |
| Pro | 10 | 4 |
| Business | 25 | 11 |
| Read-only | 3 (cannot save anyway) | - |

Why: 10 is the largest room where nobody's save ever gave up even with everyone cutting nonstop; 25 at a real editing pace is about the same save rate, and presence stays under 0.5 s p95 there with pacing. Every cap is at or above the plan's whole team today, so nobody is turned away now; the cap protects one edit if teams grow. Above 25 the save collisions, not the server, are what people would feel; raising it needs the edit saved as operations on the server instead of whole documents.

## Checks

- `backend/src/services/__checks__/edit-seats-db.check.ts` ('db'): seat rules, a Creator edit's fourth editor view-only with the line and its save refused 403 `editors-full`, a second tab keeps its seat, viewers never count, the joiner's own plan never matters, a freed seat goes to the waiting editor, Pro lets more in, USAGE_ENFORCE off = no cap, presence pacing (one now, the latest at the end of the wait, nothing after leaving).
- `e2e/coedit-seats.spec.ts` (needs `USAGE_ENFORCE=1`): four browsers on a Creator team, the fourth sees the line, a seat frees, it edits.
