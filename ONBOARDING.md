# Onboarding — StreamOpus

Welcome. This gets you from zero to productive. Read top-to-bottom once, then use it as a reference.

## What StreamOpus is

An **AI content engine**, not just a recording studio:

> Record once → AI surfaces viral moments → auto-cuts platform-native clips → writes posts/captions/thumbnails → auto-publishes everywhere → tracks analytics.

It replaces StreamYard + Riverside + Descript + Restream + RunwayML + Anam.ai in one product ($29–99/mo vs. $150–300 across 8–10 tools). The recording studio is the **front door**; the AI repurpose + distribute engine is the **product** (and the moat).

Full vision: `docs/PRODUCT_VISION.md`. Full feature spec (12 categories): `docs/COMPLETE_PRODUCT_REQUIREMENTS.md`.

## Read these, in order

1. **`CLAUDE.md`** — the project brain: vision, honest build state, architecture, data model, conventions. Auto-loads for Claude Code every session.
2. **`STATE.md`** — where work stands right now: current focus, next steps, open decisions, known bugs. Read this to know where to continue.
3. **`ENGINEERING_STANDARDS.md`** + **`API_DESIGN.md`** — how we write code.
4. **`LAUNCH_READINESS.md`** — the honest gap between "type-checks" and "users can record without hitting a blocker."

## Honest build state (so you don't over- or under-scope)

- **Built & real:** live studio (LiveKit), distributed recording, transcribe/translate/TTS services, a lint-clean restructured codebase.
- **Plumbing only (UI shell / partial backend over mock data):** multi-platform streaming, the AI engine's core (viral detection / auto-clip / avatars — NOT built), text-based editing, social publishing (scheduling UI only), cross-platform analytics.
- **Not started:** collaboration, webinar, podcast, monetization, developer/API.

The biggest open build is the **AI clip/social engine** (Clipper / Publisher / Engager) — currently mock UI in `app/dashboard/grow` + `components/redesign/ClipRail.tsx`. Even the built studio has had **zero end-to-end verification** since the LiveKit restructure.

## Architecture in one screen

```
Browser (Next 15) records each source LOCALLY → R2 · LiveKit for live video · Socket.io for signaling
   → Backend (Express + Apollo): thin controllers/routes/socket-handlers · GraphQL for nested reads, REST for the rest · BullMQ workers
   → Mongo (data) · Redis (queues+cache) · Cloudflare R2 (media) · 3 Python services (TTS/transcription/translation)
```

Data model: `User → Project ("Studio") → Session ("Recording" event) → Recording → Track[] + Transcript → Translation[]`.

## Get it running

Follow **`docs/local-dev.md`** (or ask Claude Code to run `/local-boot`). Short version:
1. `cp backend/.env.example backend/.env` and `cp frontend/.env.local.example frontend/.env.local`; fill secrets.
2. `docker compose -f docker-compose.dev.yml up -d` (Mongo + Redis + LiveKit).
3. Start the 3 Python services (ports 5001/5002/5003) — heavy on first run (model downloads).
4. `cd backend && npm run dev` → `curl -k https://localhost:8000/health` = 200.
5. `cd frontend && npm run dev`.

## Conventions (non-negotiable)

- **No `any`** (use `unknown` + narrow). No emoji, no decorative comments.
- **Logger, never `console`**: `@/utils/logger` (backend), `@/lib/logger` (frontend).
- Files ≤600 lines, functions ≤60 lines.
- Backend env via `import { env } from '@/config/env'` — never `process.env.X`.
- **GraphQL** only for nested reads; **REST** for auth/uploads/CRUD/jobs.
- Accent is **LIME `#C7F000`** (`cue-*` system) — not orange. Keep both sides **lint-clean + tsc-clean**.
- Work on a branch; commit only when asked.

## Working with Claude Code in this repo

The repo ships tooling so any session lands ready:
- **Skills** (type `/name`): `/scope-check`, `/verify-recording-flow`, `/studio-ui`, `/local-boot`, `/ship-state`, `/journey-map`, `/flow-simplicity`, `/ux-audit`.
- **Subagents** (`.claude/agents/`): `studio-reviewer` (standards review), `scope-auditor` (real-vs-claimed build state), `journey-auditor` (route wiring), `flow-auditor` (flow simplicity/correctness), `ux-auditor` (two-persona UX/product audit → `docs/UX_IMPROVEMENT_BACKLOG.md`), `recording-debugger`, `clip-engine-architect`.
- **Hooks**: auto-lint changed files, warn on `any`, and point each session at CLAUDE.md → STATE.md.

When you finish meaningful work, run `/ship-state` so `STATE.md` reflects reality for the next person.
