# AI avatars (tracker `ai-avatars`)

Written 2026-12-01. What was built, why this provider, and how the real-time studio avatar plugs in later. Facts about providers come from their public docs on that date; anything not confirmed with a real key is marked OWNER-CONFIRM.

## Scope: the docs versus this slice

- `docs/COMPLETE_PRODUCT_REQUIREMENTS.md` 4.1 frames avatars as **real-time virtual presence** (an Anam.ai competitor): the avatar speaks when you speak, appears when your camera is off, is built from 10-20 photos plus 5-10 min of voice into a 3D model, and supports styles (cartoon, 3D, VTuber), wardrobe, gestures and body tracking. `docs/PRODUCT_VISION.md` says "AI avatars when cameras are off", "avatars that speak in your voice", Pro "10 hours/month" and pay-per-use "$1/hour".
- **This slice is different on purpose:** async "make a video from text with your avatar" (a talking-head MP4 from a script), not a live studio avatar. It is the smallest piece that uses the same consent, provider and deletion machinery the live avatar will need, and it feeds the repurposing engine (a script or repurposed text becomes a publishable video).
- **Not built:** the live avatar in the studio, photo-based or stylised (cartoon/3D/VTuber) avatars, wardrobe, gestures, body tracking.
- **Pricing differs from the vision.** "10 hours/month on Pro" and "$1/hour" are not possible at today's wholesale prices (about $4 per minute of finished async video). The plan numbers below are drafts in minutes.

## Research (2026-12-01)

| | HeyGen | Tavus | D-ID | Anam | Synthesia | Hedra | Mirage (ex-Captions) |
|---|---|---|---|---|---|---|---|
| Async MP4 from a script | Yes, `POST /v3/videos` [1] | Yes, `POST /v2/videos` [8] | Yes, `/clips` and `/scenes` [13][15] | Yes, new: `POST /v1/avatar-videos` [19] | Yes, `POST /v2/videos` [23] | Yes, Character-3: image plus audio [26] | Yes [27] |
| Accepts our own audio | Yes, `audio_url` [1] | Yes, `audio_url` [8] | Yes, up to 15 MB [13] | No [20] | Possibly Enterprise only [24] | Audio is required | Not confirmed |
| Own avatar from a clip | Twin from 15-600 s of video [3]; may be Enterprise only on the API (sources disagree) [6] | 30 s talking plus 30 s listening, 1080p [10] | Express or Premium+ (more than 3 min) [14][15] | Single photo [21] | Personal avatar; the API route is not documented [25] | Single image | Not confirmed |
| Consent check by the provider | Hosted webcam link where the person reads a statement [4] | The training clip must start with a spoken consent statement [9] | `POST /consents` with 3 random words to say [16] | None: consent is the customer's job [22] | Recorded at creation | None found | Not confirmed |
| Real time | LiveAvatar on LiveKit [7] | CVI plus a LiveKit plugin [11] | Streams on LiveKit [17] | Core product; LiveKit plugin, our own TTS passthrough [21b] | Interactive avatars | No | No |
| Price, async | About $4/min for an Avatar IV twin, $1 per twin made, prepaid wallet [5][6] | $22/mo for 5 min, $59/mo for 15 min, $397/mo for 50 min [12] | About $35-50/mo for 45 min (third-party figure) [18] | Not published | Plan credits [24b] | About 5 cents per second (sources conflict) [26] | $0.175 per second [27] |
| Price, real time | 1-2 credits per min [7] | $0.26-0.35/min [12] | Twice video minutes (third-party figure) [18] | $0.11-0.16/min [21c] | n/a | n/a | n/a |
| Watermark | Custom watermark on Enterprise; no C2PA statement found [1] | None on paid plans [12] | Mark on low tiers [18] | Not confirmed | C2PA on by default plus an optional visible AI label [28] | Not confirmed | Not confirmed |
| Likeness rules | Consent required; no public figures; no political content [29] | Explicit, revocable consent; must disclose AI to viewers [30] | Not confirmed | Customer obtains consent [22] | Acceptable use policy [31] | Not confirmed | Not confirmed |
| Delete avatar by API | Yes [2] | Yes (replicas; newer docs also name "faces") [10b] | Yes [14b] | Yes, hard delete [21d] | Not confirmed | Not confirmed | Not confirmed |

- Render latency for async video is published by none of them (OWNER-CONFIRM: time a 60 s render).
- Commercial use of outputs is allowed on every paid tier, but the exact terms clause was not confirmed for any provider (OWNER-CONFIRM).

**Open models that could be self-hosted:**
- **MuseTalk 1.5** (MIT code, weights free for commercial use; real time at 30 fps or more on a V100) is the one with permissive licences [35]. It is lip-sync only, onto a short "driving" clip of the person.
- **LatentSync** (Apache-2.0) gives higher quality offline [36]. It depends on InsightFace, whose models are non-commercial, so that piece would need replacing.
- **LivePortrait** and **Hallo** have the same InsightFace problem [37][40].
- **EchoMimic v2/v3** (Apache-2.0) is viable offline but needs a heavy GPU [39].
- **Not usable:** Wav2Lip is non-commercial [41], and OmniHuman is not open (API only) [42].

### Recommendation

- **Launch with Tavus** for the async own-avatar flow. This is what is built.
  - Consent sits inside the training clip (the spoken statement), so the provider holds its own proof and we need no second hosted consent page.
  - Training starts from a link, so the clip never passes through our server.
  - It speaks in the person's own cloned voice, or lip-syncs our TTS audio.
  - It offers stock replicas, hard delete of replicas and videos, and no watermark on paid plans.
  - Its CVI plugs into LiveKit for the later live avatar.
  - Cost: about $4 per minute on the Builder plan ($59 for 15 min), a monthly plan rather than pay-as-you-go.
- **HeyGen v3 is the strong alternative.**
  - In its favour: prepaid pay-as-you-go with no minimum, idempotency keys, 9:16 output and 4K.
  - Against it, for now: its twin and consent API may need Enterprise (sources disagree), and its consent step is a separate hosted webcam link the person must open, which is an extra step in our flow.
  - Adding it means one more adapter in `services/aiProviders/avatars.ts`.
- **Real time later:** Anam ($0.11-0.16/min, LiveKit plugin, passes our own TTS through) or Tavus CVI. See below.
- **Self-hosted:** MuseTalk 1.5 on our own GPU, behind the same `AvatarProvider` interface (render from audio onto a looping driving clip of the person). Viable for "lite" avatars; quality is below the hosted twins.

## What is built

- **Provider layer:** a new kind `avatar` in `backend/src/services/aiProviders/`.
  - `AVATAR_PROVIDER=none|tavus`, default `none`.
  - The interface `AvatarProvider` lives in `types.ts`; the Tavus adapter is in `avatars.ts` (fetch only, `x-api-key`).
  - There is no local or fake provider. Without a key the feature says "AI avatars are not set up on this server yet." and nothing is faked.
- **Own avatar** (`services/aiAvatar/avatars.ts`, `models/AiAvatar.ts`):
  - Consent comes first: the statement shown, its version, an "I agree" box and a typed full name.
  - It is stored with the take, the track and the stored file it was made from.
  - The clip must be a camera track the same account recorded or uploaded, in a show it owns. Guests' tracks and teammates' uploads are refused (403 `not-own-likeness`).
  - The provider gets a 24-hour signed link. Training is polled by the queue.
- **Videos** (`services/aiAvatar/videos.ts`, `render.ts`, `models/AvatarVideo.ts`):
  - A request is a script (pasted, a transcript excerpt or repurposed text), an own or stock avatar, a voice, and the show to save to.
  - The voice is the avatar's own (Tavus speaks the script in the cloned voice) or Cue's AI voice, made by the TTS provider and sent as `audio_url`.
  - The work runs on the Bull queue `ai-avatar` (`queues/aiAvatarQueue.ts`), one turn per job, in `QUEUE_SPECS` and wrapped by `monitorQueue`.
  - Idempotent by `requestKey`: the database row is the lock, and the provider is asked once.
  - The finished file is downloaded and stamped "AI-generated" in its metadata with ffmpeg stream copy (no re-encode). It is stored as a take in the chosen show with `importTags.origin = 'avatar'`, so the Library chip reads "AI-generated (avatar)". From there it can be edited, exported and published like any take.
  - The provider's copy and the voice audio are deleted.
- **Plan gate and cost controls** (security review 2026-12-01):
  - `config/plans.ts avatarMinutes` (drafts: Free 0, Creator 5, Pro 20, Business 60), metered in `models/AvatarUsage.ts` per person and month.
  - A video request reserves its estimate (the larger of words / 150 and characters / 900) with one conditional increment, so concurrent requests cannot all pass the check.
  - A failed video gives its minutes back; a made one is billed at its real length, even past the reservation (logged).
  - Making an own avatar (about $1 at the provider) is refused on a plan with no avatar minutes, capped at 3 per account and 1 training at once, and rate limited to 5 an hour (videos: 30 an hour).
  - Refused with 402 `plan-limit` only when `USAGE_ENFORCE` is on, like every other limit; the caps and rate limits always apply.
- **Deletion:**
  - `DELETE /api/ai-avatars/:id` hard-deletes the model at the provider, then the row. If the provider refuses, the answer is 502 and nothing is deleted.
  - Account deletion does the same before anything else goes (`AvatarDeletionRefusal`, mirroring a subscription Stripe will not cancel), then removes every row. If avatars were switched off on the server, the provider ids are logged for manual removal.
  - Data export sections: `aiAvatars`, `aiAvatarVideos`. Retention rows are in `docs/legal/DATA_RETENTION.md`; lawyer questions in `docs/legal/OPEN_QUESTIONS.md` 14.
- **UI:** Library > Avatar (`frontend/components/tape/avatars/`). Presenter, script and voice sit on one screen (Synthesia). Own and stock avatars share one picker with "Make my avatar" first (HeyGen). Each video's status lives on its row (Descript/Vercel). The consent dialog follows HeyGen, Synthesia and Tavus: a consent step that cannot be skipped.

## Not done in this slice (follow-ups)

- **Publishing an avatar video straight from the composer.** Today it lands as a take: open it in the Library, export it, then publish. A composer source kind `avatar` would skip the export step.
- **Platforms' AI disclosure flags** (YouTube "altered or synthetic content", TikTok's AI-generated label). These are not set yet. See OPEN_QUESTIONS 14.
- **A visible, burned-in "AI-generated" mark or a C2PA manifest on the file.** Today the label is in the metadata and in the Library only (OPEN_QUESTIONS 14).
- **Checking against a real key:** Tavus endpoint names (replicas versus the newer "faces"), the `hard=true` delete, render time and plan overage.

## Later: the real-time avatar in the studio

It plugs into the same pieces:

1. **Provider.** Add an optional `startLive(room)` to `AvatarProvider`, or a sibling `LiveAvatarProvider` kind. Anam and Tavus CVI (and HeyGen LiveAvatar) all join a **LiveKit room as a participant**. The backend mints a LiveKit token for an agent identity `avatar:<userId>`, asks the provider to start a session with that token and the person's avatar id, and the provider publishes the avatar's video and audio tracks into our room. No new media path is needed: the studio, egress and take recording already handle any participant.
2. **Driving it.** "Speaks when you speak" means the person's mic audio drives lip-sync. Anam's audio passthrough (or Tavus "echo" mode) takes our audio and returns frames with about 0.5 s of delay. Their own camera stays off. The person's own mic track is muted on the program while the avatar's audio plays, so viewers do not hear it twice.
3. **Consent and gating.** Use only the same `AiAvatar` row (consent stored, own likeness) or stock. Bill by `liveAvatarMinutes` per plan, from session start and stop events (like `StreamRun`). End the provider session on leave and on take stop, with a watchdog for orphaned sessions (like `backupCopy`).
4. **Label.** Put a small "AI avatar" tag on the tile and on the program (the stage view already draws per-tile labels). Takes recorded with it carry `importTags`-style metadata.
5. **Deletion.** No change: the model is the same one.

## Sources

[1] https://developers.heygen.com/docs/reference/create-video.md · [2] https://developers.heygen.com/docs/reference/delete-avatar-group.md · [3] https://developers.heygen.com/docs/avatar-from-video.md · [4] https://developers.heygen.com/docs/avatar-consent.md · [5] https://help.heygen.com/en/articles/10060327-heygen-api-pricing-explained · [6] https://developers.heygen.com/docs/pricing, https://www.g2.com/articles/heygen-api-pricing · [7] https://docs.liveavatar.com/ · [8] https://docs.tavus.io/api-reference/video-request/create-video.md · [9] https://docs.tavus.io/sections/troubleshooting/consent-statement · [10] https://docs.tavus.io/sections/faces/phoenix-4-video-requirements · [10b] https://docs.tavus.io/api-reference/faces/delete-face.md · [11] https://docs.tavus.io/sections/integrations/livekit.md · [12] https://www.tavus.io/pricing · [13] https://docs.d-id.com/reference/createclip · [14] https://docs.d-id.com/reference/create-express-avatar.md · [14b] https://docs.d-id.com/llms.txt · [15] https://docs.d-id.com/reference/trainclip.md, https://docs.d-id.com/reference/create-scene · [16] https://docs.d-id.com/reference/create.md · [17] https://docs.d-id.com/docs/livekit-overview.md · [18] https://www.activepieces.com/blog/d-id-pricing-2026-every-plan-cost-and-limit (third party) · [19] https://anam.ai/docs/avatar-videos/overview.md · [20] https://anam.ai/docs/api-reference/avatar-videos/create-an-avatar-video.md · [21] https://anam.ai/docs/personas/avatars/custom-avatars.md · [21b] https://anam.ai/docs/integrations/livekit/overview.md · [21c] https://anam.ai/pricing · [21d] https://anam.ai/docs/api-reference/avatars/delete-avatar.md · [22] https://anam.ai/ai-governance · [23] https://docs.synthesia.io/reference/create-video · [24] https://help.synthesia.io/en/articles/6341873-add-audio-upload-voice-files · [24b] https://www.synthesia.io/pricing · [25] https://docs.synthesia.io/docs/personal-avatars · [26] https://www.hedra.com/models/video/hedra/character-3 · [27] https://captions.ai/help/docs/api/pricing · [28] https://help.synthesia.io/en/articles/16046624-what-does-the-eu-ai-act-article-50-mean-for-my-synthesia-videos · [29] https://www.heygen.com/moderation-policy · [30] https://tavus.io/acceptable-use-policy · [31] https://www.synthesia.io/legal/acceptable-use-policy · [35] https://github.com/TMElyralab/MuseTalk · [36] https://github.com/bytedance/LatentSync · [37] https://github.com/KwaiVGI/LivePortrait/blob/main/LICENSE · [39] https://github.com/antgroup/echomimic_v2 · [40] https://github.com/fudan-generative-vision/hallo3 · [41] https://github.com/Rudrabha/Wav2Lip · [42] https://fal.ai/models/fal-ai/bytedance/omnihuman
