# API Design Standards — StreamOpus

This document is the single source of truth for when to use GraphQL vs REST in this codebase. Every engineer must follow these rules before writing a new API call.

---

## The Rule

**GraphQL** → when you need to fetch or mutate **nested/relational data** in a single request, or when the caller needs to specify exactly which fields to return.

**REST** → everything else: auth, file uploads, binary streaming, simple CRUD on a single resource, async job triggers.

---

## Decision Checklist

Ask these questions in order:

1. **Is it a file upload or binary data?** → REST. GraphQL has no native multipart support; `apollo-upload-client` is a workaround, not a solution.
2. **Is it an auth operation (login, logout, signup, OAuth)?** → REST. Industry standard. Cookies, CSRF, redirect flows all work naturally with REST.
3. **Does the response need data from multiple related collections in one round-trip?** → GraphQL.
4. **Does the caller need to specify exactly which fields to return (avoids over-fetching)?** → GraphQL.
5. **Is it a simple action on a single resource?** → REST (`POST /api/recordings/:id/finalize`).

---

## Current State vs Target State

### AUTH — Switch to REST

All auth operations must use REST. GraphQL mutations for auth are wrong because OAuth flows, cookie management, and redirect-based verification are all HTTP-native.

| Operation | Current (Wrong) | Target (Correct) |
|---|---|---|
| Sign up | `mutation Signup` | `POST /api/auth/signup` |
| Sign in | `mutation Signin` | `POST /api/auth/signin` |
| Logout | `mutation Logout` (in AuthContext) | `POST /api/auth/logout` |
| Google OAuth | `mutation GoogleAuth` | `POST /api/auth/google` (already exists) |
| GitHub OAuth | `mutation GithubAuth` | `POST /api/auth/github` (already exists) |
| Verify email | `mutation VerifyEmail` | `POST /api/auth/verify-email/:token` |
| Forgot password | `mutation ForgotPassword` | `POST /api/auth/forgot-password` |
| Reset password | `mutation ResetPassword` | `POST /api/auth/reset-password` |
| Resend verification | `mutation ResendVerification` | `POST /api/auth/resend-verification` |
| Delete account | `mutation DeleteAccount` | `DELETE /api/auth/account` |

**Note:** `GET_ME` and `UPDATE_PROFILE` can stay in GraphQL — `GET_ME` is used everywhere to hydrate user context, and `UPDATE_PROFILE` returns nested `socialLinks`. These are borderline but acceptable.

---

### FILE UPLOADS — Switch to REST

All file uploads must use REST with standard `multipart/form-data`. Using `apollo-upload-client` for file uploads is a hack that bypasses the entire point of GraphQL (typed queries over JSON). Binary data belongs in REST.

| Operation | Current (Wrong) | Target (Correct) |
|---|---|---|
| Upload audio file | `mutation UploadAudioFile` | `POST /api/uploads/audio` (FormData) |
| Upload video file | `mutation UploadVideoFile` | `POST /api/uploads/video` (FormData) |
| Upload image file | `mutation UploadImageFile` | `POST /api/uploads/image` (FormData) |
| Upload any media | `mutation UploadMediaFile` | `POST /api/uploads/media` (FormData) |
| Upload background | `mutation UploadBackground` | `POST /api/backgrounds` (FormData) |

**Note:** The multipart upload orchestration (initiate → presign → complete part → finalize) in `recording.worker.js` **stays in GraphQL**. That is a 4-step coordinated workflow with structured JSON at each step — no binary data crosses GraphQL, only metadata.

---

### SESSIONS — Switch to REST (already mostly done)

Sessions already use REST in `SessionContext.tsx` via `apiFetch`. The GraphQL session operations in `lib/graphql/sessions.ts` are **dead code** — they are not called anywhere in the app. Remove them.

| Operation | Current (Wrong) | Target (Correct) |
|---|---|---|
| Get sessions | `query GetSessions` (unused) | `GET /api/sessions` |
| Get session | `query GetSession` (unused) | `GET /api/sessions/:id` |
| Create session | `mutation CreateSession` (unused) | `POST /api/sessions` |
| Update session | `mutation UpdateSession` (unused) | `PUT /api/sessions/:id` |
| Delete session | `mutation DeleteSession` (unused) | `DELETE /api/sessions/:id` |
| Send invite | `mutation SendInvite` (unused) | `POST /api/sessions/:id/invite` |
| Get script | `query GetSessionScript` | `GET /api/sessions/:id/script` |
| Update script | `mutation UpdateSessionScript` | `PUT /api/sessions/:id/script` |

**Exception:** `GET_SESSION` used in `app/studio/[sessionId]/page.tsx` and `app/studio/setup/[sessionId]/page.tsx` — migrate those to REST fetch and then delete the GraphQL definitions.

---

### RECORDINGS & TRACKS — Switch to REST

Recordings are simple CRUD. The recording data returned from `GET_RECORDING` does not traverse multiple unrelated collections — it's just a recording with its own tracks. REST handles this fine.

| Operation | Current (Wrong) | Target (Correct) |
|---|---|---|
| Create studio recording | `mutation CreateStudioRecording` | `POST /api/recordings` |
| Finalize recording | `mutation FinalizeRecording` | `POST /api/recordings/:id/finalize` |
| Get recording | `query GetRecording` (in recordings.ts) | `GET /api/recordings/:id` |
| Update recording | `mutation UpdateRecording` (in recordings.ts) | `PUT /api/recordings/:id` |
| Delete recording | `mutation DeleteRecording` | `DELETE /api/recordings/:id` |
| Generate transcript | `mutation GenerateTranscript` | `POST /api/recordings/:id/transcript` |
| Create track | `mutation CreateTrack` | `POST /api/tracks` |
| Update track | `mutation UpdateTrack` | `PUT /api/tracks/:id` |
| Delete track | `mutation DeleteTrack` | `DELETE /api/tracks/:id` |

**Exception:** `GET_RECORDING` in `lib/graphql/projects.ts` (the `RECORDING_FRAGMENT`) stays — it's embedded inside `GET_PROJECT` which genuinely needs the nested structure.

---

### BACKGROUNDS — Switch to REST

Backgrounds are a simple resource owned by a user. No nesting, no graph traversal.

| Operation | Current (Wrong) | Target (Correct) |
|---|---|---|
| List backgrounds | `query GetUserBackgrounds` | `GET /api/backgrounds` |
| Upload background | `mutation UploadBackground` | `POST /api/backgrounds` (FormData) |
| Delete background | `mutation DeleteBackground` | `DELETE /api/backgrounds/:id` |

---

### AI FEATURES — Done

AI voice and translation are async job triggers. They take a few params and return a job acknowledgement. REST is simpler and more appropriate.

| Operation | Status | Endpoint |
|---|---|---|
| Get voice options | ✅ REST | `GET /api/voices` |
| Get voices by gender | ✅ REST | `GET /api/voices?gender=male` |
| Generate AI voice | ✅ REST | `POST /api/voices/generate` |
| Generate voice preview | ✅ REST | `POST /api/voices/:id/preview` |
| Translate audio track | ✅ REST | `POST /api/recordings/:id/translate` |
| Generate voice recording | Pending (no UI) | `POST /api/recordings/generate-from-voice` |
| Generate track transcript | Pending (no UI) | `POST /api/tracks/:id/transcript` |

---

### PROJECTS — Keep GraphQL (justified)

Projects are the correct use case for GraphQL. A single `GET_PROJECT` returns: project metadata + recordings (with tracks + transcript) + edits + exports + session. That is 5 collections in one query. Without GraphQL this would be 5 REST calls or a heavily over-fetched endpoint.

| Operation | Verdict | Reason |
|---|---|---|
| `query GetProjects` | **Keep** | Returns project + nested session per project |
| `query GetProject` | **Keep** | Returns project + recordings + tracks + transcript + edits + exports + session |
| `query GetProjectBySession` | **Keep** | Cross-collection join |
| `mutation CreateProject` | **Keep** | Returns full project fragment, used in multiple contexts |
| `mutation UpdateProject` | **Keep** | Returns full project fragment for cache update |
| `mutation DeleteProject` | ✅ REST | `DELETE /api/projects/:id` |
| `mutation GenerateShareLink` | **Keep** | Returns updated project fragment for Apollo cache |
| `mutation RemoveShareLink` | **Keep** | Returns updated project fragment for Apollo cache |
| `mutation UploadFile` | ✅ REST | `POST /api/upload` FormData |
| `mutation UpdateRecording` | **Keep** | Returns `RecordingFragment` with nested tracks for Apollo cache update |
| `mutation MoveRecording` | **Keep** | Returns updated recording with all nested data |
| `mutation DeleteRecording` | ✅ REST | `DELETE /api/recordings/:id` |
| `mutation CreateEdit` | **Keep** | Returns `EditFragment` |
| `mutation UpdateEdit` | **Keep** | Returns `EditFragment` |
| `mutation DeleteEdit` | ✅ REST | `DELETE /api/edits/:id` |
| `mutation CreateExport` | **Keep** | Returns `ExportFragment` |
| `mutation DeleteExport` | ✅ REST | `DELETE /api/exports/:id` |
| `query GetQueuePositions` | **Keep** | Live queue state across multiple recordings/tracks |

---

### TRANSCRIPTS — Done

| Operation | Verdict | Reason |
|---|---|---|
| `query GetTranscript` | **Keep** | Returns nested `words[]` and `translations[]` — genuine graph |
| `mutation SaveTranslation` | ✅ REST | `POST /api/transcripts/:id/translations` |
| `mutation GenerateTranscript` | ✅ REST | `POST /api/recordings/:id/transcript` |

---

### BINARY STREAMING & DOWNLOADS — Always REST

These never touch GraphQL. Period.

| Operation | Correct Approach |
|---|---|
| Stream audio/video track | `GET /api/stream/track/:id` (with Range header support) |
| Download track | `GET /api/stream/track/:id` (triggers browser download) |
| Recording chunk upload | `POST /api/upload/chunk` (FormData + XHR progress) |

---

## What Stays in GraphQL (Final List)

```
Queries:
  GET_ME                    — user context hydration, used everywhere
  GET_PROJECTS              — nested: project + session
  GET_PROJECT               — nested: project + recordings + tracks + transcript + edits + exports + session
  GET_PROJECT_BY_SESSION    — cross-collection join
  GET_TRANSCRIPT            — nested: words[] + translations[]
  GET_QUEUE_POSITIONS       — live multi-recording queue state

Mutations:
  UPDATE_PROFILE            — nested socialLinks in response
  CREATE_PROJECT            — returns full project fragment
  UPDATE_PROJECT            — returns full project fragment
  GENERATE_SHARE_LINK       — returns updated project for Apollo cache
  REMOVE_SHARE_LINK         — returns updated project for Apollo cache
  UPDATE_RECORDING          — returns RecordingFragment with nested tracks
  MOVE_RECORDING            — returns RecordingFragment with nested tracks
  CREATE_EDIT               — returns EditFragment
  UPDATE_EDIT               — returns EditFragment
  CREATE_EXPORT             — returns ExportFragment

Multipart upload orchestration (recording.worker.js only):
  INITIATE_MULTIPART_UPLOAD
  GET_PRESIGNED_UPLOAD_URL
  COMPLETE_PART
  FINALIZE_MULTIPART_UPLOAD
  ABORT_MULTIPART_UPLOAD
  MULTIPART_UPLOAD_STATUS
```

---

## What Moves to REST (Migration List)

These are the operations that need to be migrated. Prioritised by impact:

### Priority 1 — Auth consistency ✅ DONE
- [x] `mutation Logout` → `POST /api/auth/logout` (AuthContext now uses `authApi.logout()`)
- [x] `mutation VerifyEmail` → `GET /api/auth/verify-email?token=` (`verify/[token]/page.tsx`)
- [x] `mutation ResendVerification` → `POST /api/auth/resend-verification` (`verify-email/page.tsx`)
- [x] `mutation Signup` → already uses REST `authApi.signup()` in AuthContext
- [x] `mutation Signin` → already uses REST `authApi.signin()` in AuthContext
- [x] `mutation ForgotPassword` → already uses REST `authApi.forgotPassword()` in AuthContext
- [x] `mutation ResetPassword` → already uses REST `authApi.resetPassword()` in AuthContext
- [x] `mutation DeleteAccount` → `DELETE /api/auth/account` (UserProfileContext)

### Priority 2 — File uploads ✅ DONE
- [x] `mutation UploadAudioFile` → `POST /api/upload` FormData (UploadModal, UploadFileModal)
- [x] `mutation UploadVideoFile` → `POST /api/upload` FormData (UploadModal, UploadFileModal)
- [x] `mutation UploadBackground` → `POST /api/backgrounds` FormData (VisualEffectsModal)
- [x] `GET_USER_BACKGROUNDS` → `GET /api/backgrounds` (VisualEffectsModal)
- [x] `DELETE_BACKGROUND` → `DELETE /api/backgrounds/:id` (VisualEffectsModal)
- [x] Backend: Added `GET/POST/DELETE /api/backgrounds` REST route
- [x] `mutation UploadFile` (AIVoiceModal) → `POST /api/upload` REST FormData (done in Priority 5)

### Priority 3 — Dead session GraphQL code ✅ DONE
- [x] `GET_SESSION` in `app/studio/setup/[sessionId]/page.tsx` → `GET /api/sessions/:id`
- [x] `GET_SESSION` in `app/studio/[sessionId]/page.tsx` → `GET /api/sessions/:id`
- [x] `GET_SESSION_SCRIPT` / `UPDATE_SESSION_SCRIPT` in `components/studio/views/HostView.tsx` → `GET/PUT /api/sessions/:id/script`
- [x] Backend: Added `GET/PUT /api/sessions/:id/script` REST endpoints to `sessionRoutes.ts`
- [x] Removed `GET_SESSION_SCRIPT` / `UPDATE_SESSION_SCRIPT` definitions from `lib/graphql/sessions.ts`

### Priority 4 — Simple CRUD ✅ DONE
- [x] `mutation CreateStudioRecording` → `POST /api/recordings` (RecordingContext)
- [x] `mutation FinalizeRecording` → `POST /api/recordings/finalize` (RecordingContext)
- [x] `mutation GenerateTranscript` → `POST /api/recordings/:id/transcript` (projects page)
- [x] `mutation DeleteProject` → `DELETE /api/projects/:id` (projects page)
- [x] `mutation DeleteRecording` → `DELETE /api/recordings/:id` (projects page)
- [x] `mutation SaveTranslation` → `POST /api/transcripts/:id/translations` (TranscriptViewer)
- [x] `mutation DeleteAccount` → `DELETE /api/auth/account` (UserProfileContext)
- [x] Backend: Added controllers — `projectController.ts`, `recordingController.ts`, `transcriptController.ts`
- [x] Backend: Added routes — `projectRoutes.ts`, `recordingRoutes.ts`, `transcriptRoutes.ts`
- [x] `mutation DeleteEdit` → `DELETE /api/edits/:id` (editExportController, editRoutes)
- [x] `mutation DeleteExport` → `DELETE /api/exports/:id` (editExportController, exportRoutes)

### Priority 5 — AI features ✅ DONE
- [x] `query GetVoiceOptions` → `GET /api/voices` (AIVoiceModal)
- [x] `mutation GenerateAIVoice` → `POST /api/voices/generate` (AIVoiceModal)
- [x] `mutation GenerateVoicePreview` → `POST /api/voices/:id/preview` (voiceController)
- [x] `mutation TranslateAudioTrack` → `POST /api/recordings/:id/translate` (AITranslateModal, projects page)
- [x] `mutation UploadFile` (AIVoiceModal) → `POST /api/upload` (REST FormData)
- [x] Backend: Added `voiceController.ts` and `voiceRoutes.ts`
- [x] `mutation GenerateAIVoiceRecording` — dead GraphQL definition removed (no UI usage, endpoint ready at `POST /api/recordings/generate-from-voice` when needed)
- [x] `mutation GenerateTrackTranscript` — dead GraphQL definition removed (no UI usage, endpoint ready at `POST /api/tracks/:id/transcript` when needed)

---

## Migration Pattern

When migrating a GraphQL operation to REST:

1. Add the REST endpoint to the backend if it doesn't exist
2. Update the frontend call site to use `fetch` with `credentials: 'include'` and `Authorization` header from `localStorage.getItem('token')`
3. Remove the `gql` export from the graphql lib file
4. Remove the `useMutation`/`useQuery` hook from the component
5. If the operation was the only one in a graphql lib file, delete the file

**REST fetch pattern to use consistently:**

```typescript
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

const response = await fetch(`${API_BASE_URL}/api/...`, {
  method: 'POST',
  credentials: 'include',
  headers: {
    'Content-Type': 'application/json',
    ...(localStorage.getItem('token') && {
      Authorization: `Bearer ${localStorage.getItem('token')}`,
    }),
  },
  body: JSON.stringify({ ... }),
});

if (!response.ok) throw new Error(await response.text());
const data = await response.json();
```

**For file uploads:**

```typescript
const formData = new FormData();
formData.append('file', file);
formData.append('projectId', projectId);

const response = await fetch(`${API_BASE_URL}/api/uploads/audio`, {
  method: 'POST',
  credentials: 'include',
  headers: {
    ...(localStorage.getItem('token') && {
      Authorization: `Bearer ${localStorage.getItem('token')}`,
    }),
  },
  body: formData, // No Content-Type header — browser sets multipart boundary automatically
});
```

---

## Background: Why apollo-upload-client is wrong for file uploads

`apollo-upload-client` works by converting a `multipart/form-data` POST into a GraphQL mutation by encoding the file as a special `Upload` scalar. This:

- Breaks GraphQL's fundamental contract (queries over JSON)
- Prevents standard HTTP caching of responses
- Prevents progress tracking without custom implementations
- Adds complexity with no benefit vs a plain `POST /api/uploads`
- Makes it impossible to use CDN upload endpoints or presigned URLs

The multipart upload workflow in `recording.worker.js` is **not** this pattern — it uses GraphQL only for the metadata coordination (getting presigned URLs, marking parts complete), while the actual binary data is PUT directly to R2. That is the correct approach.

---

## Public API (/api/v1)

Added 2026-12-01. The app's own routes stay under `/api/...` with `{ success }` answers and sign-in cookies. The public, versioned surface for customers' own tools is separate and follows a published contract instead:

- **Mount and code:** `/api/v1` (`backend/src/routes/v1Routes.ts`, table `V1_ROUTES` with the scope each route needs), thin `controllers/publicApiController.ts`, logic in `services/publicApi/`. Spec: `services/publicApi/openapi.ts`, served at `GET /api/v1/openapi.json`; `services/publicApi/__checks__/openapi-routes.check.ts` fails when a route and the spec disagree (path, method, scope, Idempotency-Key rule).
- **Auth:** `Authorization: Bearer cue_live_...` only (`middleware/apiKeyAuth.ts`). Cookies and app JWTs are ignored. A key carries one workspace and acts for its maker, never with more than the maker's current role there; viewer keys are read-only.
- **Shape:** snake_case fields, ids as strings, ISO 8601 times. This deliberately differs from the app's `{ success: boolean }` rule (ENGINEERING_STANDARDS 6): public answers are the object itself, lists are `{ object: "list", data, has_more, next_cursor }`, errors are `{ error: { type, code, message, request_id } }` with the HTTP status saying the class (`services/publicApi/errors.ts`).
- **Pages:** cursor pagination, newest first, `?limit=1..100&starting_after=<next_cursor>` (`utils/apiPagination.ts`).
- **POST:** `Idempotency-Key` honoured on every POST (24 h, same key + different body = 422), required on `POST /posts` (`middleware/idempotency.ts`).
- **Limits:** per key per minute (`API_RATE_PER_MIN`, default 120) with `RateLimit-Limit/-Remaining/-Reset` and `Retry-After` on 429.
- **Versioning:** additive changes (new fields, endpoints, events) stay in v1; removing or renaming a field or changing its meaning needs `/api/v2`.
- **Writes go through the app's own rules:** `POST /api/v1/posts` calls the composer's `createPosts` as the key's maker; nothing in v1 bypasses approval gates, platform adapters or the Publisher's send-time checks.
