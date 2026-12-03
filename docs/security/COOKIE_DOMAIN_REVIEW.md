# Security review: shared sign-in cookie domain (COOKIE_DOMAIN), 2026-12-02

Change: in production the web app (`app.<domain>`) and the API (`api.<domain>`) are sibling hosts. The API now sets the `accessToken` cookie on the parent domain named by `COOKIE_DOMAIN` (`.<domain>`), so the web app's `frontend/middleware.ts` sees the sign-in. Unset, everything stays as before (host-only cookies; local development and e2e). Runbook: docs/DEPLOY.md section 5.

## What changed

| Cookie | Set by | Before | After (COOKIE_DOMAIN set) |
|---|---|---|---|
| `accessToken` (15-min JWT, cookie lives as long as the sign-in) | API, `services/signInSession.ts` | host-only on the API; plus a readable copy the page wrote on the app host | `Domain=<domain>`, `Path=/`, `HttpOnly`, `Secure`, `SameSite=Strict` (production; `None` in development). The page no longer writes any copy. Each set and each clear also expires a host-only `accessToken` on the API, so the API never receives two |
| `refreshToken` (30-day, single-use, rotated) | API | host-only on the API, `Path=/api/auth` | unchanged: host-only on the API. The app host never needs it |
| `gNonce`, `ghOauth` (Google/GitHub sign-in) | API, `controllers/oauthController.ts` | host-only, `Path=/api/oauth`, `SameSite=Lax` | unchanged |
| `cue_social_bind`, `cue_tool_bind` (platform and tool connects) | API | host-only, `Path=/api/social/oauth` and `/api/connectors/oauth` | unchanged |
| `cue_sudo`, review decided-cookie | API | host-only, narrow paths | unchanged |

Only the one cookie the web app must see moved to the parent domain. Everything else stays on the API host with the narrowest path.

Start-up refuses (utils/cookieDomain.ts, check `services/__checks__/cookie-domain.check.ts`): a value that does not contain every `FRONTEND_URL` host and `PUBLIC_API_URL`; a single label (`com`, `localhost`); a scheme, port or path; a shared hosting suffix (`vercel.app`, `herokuapp.com`, ...: other customers' subdomains). In production, an unset value is refused when the API and the web app are on different hosts, since every sign-in would then bounce to /signin.

## Risks and how they are handled

**1. Every subdomain receives the access cookie.** With `Domain=<domain>`, the browser sends `accessToken` to any `*.<domain>` host: marketing site, docs, status page, `media.`, `lk.`, `turn.`, staging. Anyone who runs code on, or reads logs of, one of those hosts can take a 15-minute access token.
- Mitigations: the JWT expires after 15 minutes and is renewed only through the refresh cookie, which stays on the API host; `HttpOnly` keeps it away from scripts on every host; logout-everywhere raises `tokenVersion` and stops every token at once.
- Owner rule: only hosts we run go under the cookie domain. Third-party hosted pages (a help center on a vendor, a status page vendor, a landing-page builder) get a different domain or a separate subdomain tree outside `COOKIE_DOMAIN` (e.g. `COOKIE_DOMAIN=.app-cue.com` covering only `app.` and `api.`, or put them on another registrable domain). Strip the `Cookie` header at any proxy in front of a third-party origin.
- Staging: use its own domain or a cookie domain that excludes production (`.staging.<domain>` for `app.staging.` and `api.staging.`), never `.<domain>`, or staging code would receive production cookies.

**2. Subdomain takeover.** A dangling DNS record (a CNAME to a deleted Vercel project, S3 bucket, Heroku app) lets an attacker serve pages on `x.<domain>`. With a shared cookie that page receives `accessToken` on every visit and is "same site", so SameSite does not stop it from sending requests.
- Mitigations: the cookie is `HttpOnly`, so the attacker's page cannot read it; but their server receives it if a signed-in person loads that host, so the 15-minute lifetime is the bound. CSRF from that host is refused by the origin list (point 4).
- Owner rule (launch checklist): inventory every DNS record under the domain; delete a record before deleting what it points to; review quarterly; consider a DNS monitoring service. Narrowing `COOKIE_DOMAIN` (point 1) shrinks the exposed set.

**3. Cookie tossing / fixation from a sibling host.** Code on any `*.<domain>` host can set a cookie for `.<domain>`, including an `accessToken` of its own (an attacker's account), to sign the victim into the attacker's account.
- Mitigations: the API expires the host-only copy and sets its own on every sign-in and refresh; a tossed cookie with a longer path or older creation could still be sent first. Impact is login-CSRF style (victim acts in the attacker's account), not account takeover. The API reads the `Authorization` header from bearer sign-ins first in the socket handshake; the REST middleware reads the cookie first.
- Accepted for launch under the owner rule in point 1 (only our hosts under the cookie domain). A future hardening is a `__Host-` prefixed cookie on the API (cannot be set by siblings) for the API's own checks, keeping the domain cookie only as the app's "signed in" hint.

**4. SameSite and CSRF.** SameSite is decided by registrable domain, so `app.`, `api.` and every other subdomain are the same site: `SameSite=Strict` still sends the cookie on requests from a sibling host. It continues to stop other sites (the main CSRF case).
- The API's CSRF defence is the origin check `middleware/origin.ts rejectCrossSite`: any non-GET carrying the access cookie (and now also the refresh cookie) from an Origin/Referer not in `FRONTEND_URL` is refused 403. A sibling subdomain is not in that list, so a forged POST from `blog.<domain>` or a taken-over host is refused. CORS (`server.ts`, `credentials: true`) and the Socket.io origin check use the same list, so a sibling host also cannot read API answers or open a credentialed socket. Production allows only the exact `FRONTEND_URL` origins; development adds localhost and private LAN addresses only.
- Login CSRF on Google/GitHub sign-in is guarded by the nonce/state cookies on the API host (unchanged); Google runs in callback mode, so its `g_csrf_token` double submit (set on the app host in redirect mode) does not apply.

**5. Platform OAuth and connect flows.** Return URLs for YouTube/TikTok/Meta/LinkedIn/X/Twitch and the meeting tools land on the API (`PUBLIC_API_URL/api/.../callback`); their bind cookies are set by the API during the connect call (a credentialed fetch from the app, same site) and read back on the API, host-only, `SameSite=Lax` in production so the top-level return carries them. GitHub sign-in returns to the app (`FRONTEND_URL/oauth/github/callback`), which POSTs to the API with credentials, so `ghOauth` on the API host is sent. None of them needs the shared domain; none changed.

**6. Two `accessToken` cookies (the 2026-07-20 socket bug).** The page used to write a readable `accessToken` cookie with the API's name; on one host the two collided and the socket read the wrong one. The page now writes no cookie (`frontend/lib/auth/rememberToken.ts`), expires a leftover readable copy at start and on sign-out (`forgetPageCookie`; script cannot touch the HTTP-only one), and the API expires its host-only copy whenever it sets the domain one. e2e `auth-cookie-domain.spec.ts` asserts exactly one `accessToken` cookie after verify, after a reload, and after a password sign-in.

**7. Sign-out and expiry.** Clearing must match the cookie's Domain and Path. `clearSignInCookies` clears `accessToken` with the shared domain and host-only, and `refreshToken` on `/api/auth` and `/` (pre-rotation cookies). It runs on logout, refresh failure, password reset and email change. If `COOKIE_DOMAIN` is later changed or unset, cookies on the old domain are not cleared by the API: they hold a JWT that expires within 15 minutes and cannot be renewed (the refresh cookie is host-only), but the app middleware may let a signed-out visitor reach a dashboard shell until the browser drops it (the page then finds no session). Change the value only with a deploy note.

## Verified (2026-12-02)

- Check `backend/src/services/__checks__/cookie-domain.check.ts` (34 cases): env rule, Set-Cookie headers for sign-in and sign-out with and without the domain, origin check on sibling subdomains with the refresh cookie alone.
- Two hosts, `app.cue.localhost` + `api.cue.localhost` over HTTPS (Chrome resolves `*.localhost` to loopback), API in development and in production mode (`SameSite=Strict`): e2e sign up, verify by outbox link, dashboard and studio reached and reloaded, sign out (no cookies left on any host, dashboard goes to /signin, API answers 401), password sign-in with exactly one access cookie.
- Same two hosts with COOKIE_DOMAIN unset (development, to show the bug): even the test host's password sign-in bounced back to /signin; in production the API now refuses to start in that configuration.
- One host (localhost): the same spec with host-only cookies, `auth-cookie-session.spec.ts` and `auth-flows.spec.ts`.
