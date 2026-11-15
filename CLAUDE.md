# StreamOpus — Project Brain

This file loads automatically every session. Read it before doing anything. It is the fastest path to "I understand what this is and where it stands."

**New here? Read in this order:** this file → `STATE.md` (where we are / what's next) → `SESSION_LOG.md` (what recent sessions did, chronologically) → `docs/PRODUCT_VISION.md` + `docs/COMPLETE_PRODUCT_REQUIREMENTS.md` (the real scope) → `ENGINEERING_STANDARDS.md` + `API_DESIGN.md` (how we write code).

---

## What we're building (do not under-scope this)

StreamOpus is an **AI content engine**, not just a recording studio. The one-liner:

> **Record once → AI surfaces viral moments → auto-cuts platform-native clips → writes posts/captions/thumbnails → auto-publishes everywhere → tracks analytics.**

It replaces StreamYard + Riverside + Descript + Restream + RunwayML + Anam.ai in one product, at $29–99/mo vs. the $150–300/mo creators spend on 8–10 fragmented tools. North-star: **4–6 hours saved per creator per week.**

The recording studio is the **front door**. The **AI repurposing + distribution engine is the actual product** (the moat). When suggesting features or priorities, anchor to the full pipeline, not just capture.

**The pipeline (spine of everything):** Record → Process (AI cleanup) → Repurpose (viral engine) → Publish (distribute) → Grow (measure).

**The AI-worker mental model** (see `dashboard/grow`): autonomous agents that run manual or auto ("autopilot"), you approve — **Clipper** (find + score clips), **Publisher** (draft + schedule posts), **Engager** (draft replies).

Authoritative scope docs: `docs/PRODUCT_VISION.md`, `docs/COMPLETE_PRODUCT_REQUIREMENTS.md` (1131 lines, 12 categories). Read those for scope — not the code.

---

## Honest build state (verify before asserting — code moves)

- **BUILT & real:** Live studio (LiveKit WebRTC), distributed recording (local record → R2), enterprise-restructured + lint-clean codebase, transcribe/translate/TTS Python services.
- **PLUMBING ONLY (UI shell or partial backend over mock data):** multi-platform streaming, the **AI engine's core** (viral detection / auto-clip / avatars — NOT built), text-based editing, social publishing (scheduling UI only; posting APIs deferred), cross-platform analytics.
- **NOT STARTED:** collaboration, webinar, podcast tools, monetization, developer/API.

**The critical gap:** capture + storage + basic AI plumbing is solid; the AI clip/social engine — the reason the product exists — is currently mock UI (`app/dashboard/grow/page.tsx`, `components/redesign/ClipRail.tsx`) with `rollout:'beta'` and fake virality scores. No detection/clipping/posting backend exists yet.

Per `LAUNCH_READINESS.md`: even the built studio has had **zero end-to-end browser verification** since the LiveKit restructure — it type-checks but hasn't been run. 13 known call/recording reliability edge cases are listed there.

---

## Architecture (one screen)

```
BROWSER (Next.js 15 / React 19)                    3 PYTHON FLASK SERVICES
  records each source LOCALLY → R2 multipart         :5001 TTS (Coqui)
  LiveKit client (live multi-party video)            :5002 Transcription (Whisper)
  Socket.io (signaling / chat / presence / sync)     :5003 Translation
        │ REST + GraphQL   │ WebSocket   │ WebRTC
        ▼                  ▼             ▼
  BACKEND (Express + Apollo)   LiveKit server (SFU, --dev)
    thin controllers/ + routes/ + socket/handlers/ (per-domain)
    GraphQL only for nested reads; REST for everything else
    BullMQ workers (queues/)
        │
  Mongo (data) · Redis (queues + cache) · Cloudflare R2 (media blobs)
```

**Queue cascade after upload:** `finalizeRecording → audioExtraction → waveform → transcription → audioTranslation → TTS`.

**Data model** (UI relabels Project→"Studio", Session→"Recording"):
```
User → Project (durable container)
         ├─ Session (scheduled/live event: date, invitees, destinations, join link)
         └─ Recording (links Project⇄Session)
                ├─ Track[] (camera/screen/mic/system-audio → each uploaded to R2)
                └─ Transcript → Translation[] (per language + voice)
```
Two tiers is deliberate & research-backed (Riverside/Zencastr/Descript all use 2+). A recording is produced *inside* a session but *lives in* a project so it survives the event. DB models stay `Project`/`Session` (naming is UI copy only, no migration).

---

## Conventions (enforced — keep it this way)

From `ENGINEERING_STANDARDS.md`:
- **No `any`** — use `unknown` and narrow. **No emoji, no decorative comments.**
- **Logger, never `console`**: `import { logger } from '@/utils/logger'` (backend) / `'@/lib/logger'` (frontend).
- **Files ≤600 lines, functions ≤60 lines.**
- Backend env access via `import { env } from '@/config/env'` — never `process.env.X`. Add new vars to `config/env.ts`.
- **Both sides are lint-clean (0/0) and tsc-clean.** Keep it. Run `cd backend && npx eslint .` and `cd frontend && npx eslint .` before committing.

From `API_DESIGN.md`:
- **GraphQL** only for nested/relational reads (projects, transcripts, recording-with-tracks). **REST** for everything else: auth, uploads, binary, simple CRUD, async job triggers.

**Brand / design:**
- Accent is **LIME `#C7F000`**, NOT the orange in the global `~/.claude/CLAUDE.md` (intentional and final; do not raise the conflict).
- **Theme (owner, 2026-11-12): the whole app uses the light "tape" look**, including the studio: light background, black type, Tape fonts (`font-tape-display`), thick black outlines with the hard drop shadow `shadow-[0_4px_0_0_#000]`, black pill buttons, lime `#C7F000` for the main action, red `#FF3B1F` for recording or danger, grey `#F6F7F8` panels, `#4A4E55` secondary text. Video tiles stay dark. Reference: `components/tape/home/Sheet.tsx`, `components/tape/setups/`. The dark `cue-*` glass surfaces are the old theme. Alerts stay calm: one line, red only for a real failure.
- **One look everywhere (owner, 2026-11-15):** every screen, new or old, uses the shared styles in `frontend/components/tape/ui.ts` (main button, secondary, cards, menus, dialogs, focus) instead of hand-written variants. Side lists select with a black pill; settings-style rows sit in white cards with a light border. Screens still on the old look are listed in the tracker item `theme-consistency`; fix them there and keep it updated.
- **How to move a screen to the new theme (owner, 2026-11-12):** feature by feature, never a global recolour (a token flip across the studio left half-styled grey screens and was reverted). For each feature: research first (what users and best-in-class products show, with sources), agree the design with the owner, then build that one screen fully, verify it, commit.
- **Before building or restyling ANY UI, run the `design-inspiration` skill first** — establish how best-in-class products (Discord, FaceTime, Meet, Linear, Riverside, Loom, Figma) solve that exact problem, extract the behavioral pattern, *then* build it in cue/lime via `studio-ui`. Not optional, and not just for big surfaces. Name the reference in a comment on the component so the reasoning survives. Skipping this is how the studio got a full-screen blocking modal for routine reconnects — a pattern no real-time product uses.

**Git:** work on a branch (current: `redesign-foundation`), commit/push only when asked.

---

## Where to continue

Always check **`STATE.md`** — it holds current status, next steps, and open decisions, updated as work progresses. Update it when you finish meaningful work so the next session lands ready.

Product map artifact: https://claude.ai/code/artifact/c276974c-99e5-4a57-8c79-36ae98ad5ece
