# API Design — StreamOpus (Cue)

How every HTTP endpoint in this codebase is shaped. Two surfaces, two contracts:

- **The app's own API** (`/api/...`): used by the Cue web app only, signed in with the session cookie. Conventions below.
- **The public API** (`/api/v1/...`): for customers' own tools, API keys only, a published and versioned contract. See "Public API (/api/v1)" at the end.

**REST only.** GraphQL was removed on 2026-11-15 (owner decision). Do not add GraphQL, Apollo, or a `/graphql` route back. One standard exception to the `/api` prefix: SCIM 2.0 provisioning lives at `/scim/v2` (RFC 7644 paths and `application/scim+json`, what Okta and Entra expect; backend/CLAUDE.md "Audit log and single sign-on"). Real-time state goes over Socket.io (`backend/src/socket/handlers/`), media over LiveKit; neither replaces a REST endpoint for a stored change.

---

## The app's API (`/api/...`)

### Layout
- One router per domain in `backend/src/routes/<domain>Routes.ts`, mounted in `server.ts` under `/api/<domain>`. Handlers live in thin `controllers/` (read the request, call a service, shape the answer); logic lives in `services/`, pure rules in `utils/` with `__checks__`.
- URLs are resource nouns, the verb is the method: `GET /api/projects`, `POST /api/projects`, `PATCH /api/projects/:id`, `DELETE /api/projects/:id`. An action that is not CRUD is a sub-resource with POST: `POST /api/recordings/:id/transcript`, `POST /api/developer/webhooks/:id/roll-secret`.
- Files: small ones as `multipart/form-data` (`POST /api/upload`), large ones resumable in parts straight to R2 (`/api/uploads/multipart`); binary out by Range-aware streaming (`GET /api/stream/track/:id`) or a short-lived signed R2 link. Never base64 in JSON.

### Auth
- `protect` (`middleware/authMiddleware.ts`) reads the `accessToken` httpOnly cookie (an `Authorization: Bearer <access token>` also works for scripts and tests) and sets `req.user = { userId, email, authAt? }`. A 401 carries `code: 'signed-out' | 'token-expired'` so the browser knows whether `POST /api/auth/refresh` (refresh token cookie) can help. Tokens never go in `localStorage`.
- `fullAccountOnly` keeps studio guests out of account features; `optionalAuth` is for public pages that also know a signed-in person.
- Access to a document is decided by the workspace role rules (`utils/workspaceRoles.ts`, `services/workspaceAccess.ts`). Anything the caller may not see answers **404**, not 403, so ids cannot be probed; 403 is for "you can see it but your role cannot do this".
- Sudo mode before Settings > Developer makes a secret (new or rolled API key, new webhook endpoint, rolled signing secret): `middleware/requireSudo.ts` (rules `utils/sudoRules.ts`). Passes with a sign-in within 10 minutes, the password sent as `password` (then a 10-minute httpOnly pass on `/api/developer`), or that pass; Google/GitHub-only accounts must sign in again. Refusal: 403 `{ code: 'reauth', reauth: 'password-needed' | 'password' | 'recent-sign-in' }`.
- Re-authentication for account changes (delete account, change email, sign-in methods): `services/accountLookup.ts reauthenticate` (password, or a sign-in within 10 minutes for Google/GitHub-only accounts). A refusal is 403 with `reauth: 'password' | 'recent-sign-in'`.
- Cross-site changes with the cookie are refused (`middleware/origin.ts rejectCrossSite`); bodies with `$` keys are refused (`noOperators`).

### Answers
- JSON, camelCase fields, with `success: boolean` at the top level.
- Success: `{ success: true, <named fields> }`, e.g. `{ success: true, project }`, `{ success: true, keys, scopes }`. Older routes wrap it as `{ success: true, data }`; both exist, new routes use named fields. Status 200, or 201 for a create.
- Failure: `{ success: false, message, code?, errors? }`. `message` is one plain sentence a person can read (it is shown as is); `code` is a stable machine reason when the screen must tell cases apart (`'not-set-up'`, `'approval-required'`, `'conflict'`, `'stale'`); `errors` is `[{ field, message }]` from validation (`middleware/validationMiddleware.ts rejectInvalid`). Statuses: 400 bad input, 401 signed out, 402 plan limit, 403 role or re-auth, 404 not found or not yours, 409 conflict or state, 410 gone (revoked link), 422 understood but refused, 429 rate limited, 503 a feature not set up on this server (`code: 'not-set-up'` or `'ai-unavailable'`).
- 5xx: logged with the logger, answered with a fixed plain message; internal detail never reaches the client in production (`middleware/errorHandler.ts`).
- Lists that can grow are paged: `?limit=` with a cursor (`before=<last id>` and `next` in the answer, e.g. the activity log), never unbounded.

### Safety rules
- Rate limits per route family in `middleware/rateLimit.ts` (auth, invites, uploads, review links, developer settings, ...). Every auth route is limited.
- A request that may be retried and must not act twice carries a client key (`requestKey` on `POST /api/social/posts`, unique index); jobs that may run twice dedupe by a key derived from what happened.
- Secrets (API keys, webhook signing secrets, stream keys) are shown once, in the answer that made them, and never again; stored hashed or sealed (`utils/secretBox`); never logged.

### Frontend calls
- Through `frontend/lib/api.ts` (`api.get/post/patch/delete`, `credentials: 'include'`), which returns the JSON with `status` added on failure (0 = no answer). Feature modules wrap it (`lib/<feature>/api.ts`) into typed results; new screens go through such a module rather than calling `fetch` themselves.

---

## Public API (/api/v1)

Added 2026-12-01. The app's own routes stay under `/api/...` with `{ success }` answers and sign-in cookies. The public, versioned surface for customers' own tools is separate and follows a published contract instead:

- **Mount and code:** `/api/v1` (`backend/src/routes/v1Routes.ts`, table `V1_ROUTES` with the scope each route needs), thin `controllers/publicApiController.ts`, logic in `services/publicApi/`. Spec: `services/publicApi/openapi.ts`, served at `GET /api/v1/openapi.json`; `services/publicApi/__checks__/openapi-routes.check.ts` fails when a route and the spec disagree (path, method, scope, Idempotency-Key rule).
- **Auth:** `Authorization: Bearer cue_live_...` only (`middleware/apiKeyAuth.ts`). Cookies and app JWTs are ignored. A key carries one workspace and acts for its maker, never with more than the maker's current role there; viewer keys are read-only.
- **Shape:** snake_case fields, ids as strings, ISO 8601 times. This deliberately differs from the app's `{ success: boolean }` rule (ENGINEERING_STANDARDS 6): public answers are the object itself, lists are `{ object: "list", data, has_more, next_cursor }`, errors are `{ error: { type, code, message, request_id } }` with the HTTP status saying the class (`services/publicApi/errors.ts`).
- **Pages:** cursor pagination, newest first, `?limit=1..100&starting_after=<next_cursor>` (`utils/apiPagination.ts`).
- **POST:** `Idempotency-Key` honoured on every POST (24 h, same key + different body = 422), required on `POST /posts` (`middleware/idempotency.ts`). A secret in an answer is never kept for replays: the route lists it in `V1Route.secretFields`, and a replay returns the object with `secret: null, secret_shown: false` (`utils/idempotencyRedact.ts`).
- **Limits:** per key per minute (`API_RATE_PER_MIN`, default 120) with `RateLimit-Limit/-Remaining/-Reset` and `Retry-After` on 429.
- **Versioning:** additive changes (new fields, endpoints, events) stay in v1; removing or renaming a field or changing its meaning needs `/api/v2`.
- **Meetings are not exposed (2026-12-02):** team meetings (sessions of kind `meeting`) have their own privacy rules (meeting reader, workspace meeting policy, opt-outs, "don't remember me", retention) that an API key does not go through, so v1 leaves them out entirely: their sessions, recordings, files, transcripts, clips and posts made from those clips are never listed or matched by a filter, are 404 by id, cannot be posted from (`POST /posts` answers 404), and fire no webhook (`recording.ready`, `transcript.ready`, `clips.ready`, `post.*`). One helper decides what is meeting content: `services/publicApi/noMeetings.ts`; every read, the create-post path and the webhook emitter use it.
- **Writes go through the app's own rules:** `POST /api/v1/posts` calls the composer's `createPosts` as the key's maker; nothing in v1 bypasses approval gates, platform adapters or the Publisher's send-time checks.
