# Auth flows

Every way into and out of a Cue account: the rules, where the code is, and what is still open. Verified 2026-11-27 (tracker `prod-auth-flows-verify`). Pure rules live in `backend/src/utils/authRules.ts`; account lookups and re-authentication in `backend/src/services/accountLookup.ts`; account-security emails in `backend/src/services/authEmails.ts`.

Checks: `backend/src/utils/__checks__/auth-rules.check.ts` (token lifecycle, linking, re-auth, OAuth state, email forms), `backend/src/controllers/__checks__/auth-enumeration.check.ts` (every public auth endpoint answers the same with or without an account; stubs the model, temporary outbox), `frontend/lib/auth/__checks__/safe-redirect.check.mjs`. Browser: `e2e/auth-flows.spec.ts` (needs the backend in `EMAIL_MODE=outbox`).

## Addresses

- Stored trimmed and lowercased, nothing else (`canonicalEmail`). Until 2026-11-27 the validators used express-validator `normalizeEmail()`, which also removed Gmail dots and `+tags`; that made a Google sign-in or a workspace invite for `john.doe@gmail.com` miss the account stored as `johndoe@gmail.com`. Lookups now try the exact form, then that old form (`emailLookupKeys`, `findAccountByEmail`), so older accounts still sign in.
- `*.invalid` and `*.test` addresses (guest identities, test domains) cannot sign up.

## Sign up (email + password)

- `POST /api/auth/signup` (`controllers/authController.ts signup`). Name 2-50 chars; password 8-72 bytes with upper, lower and a digit, not a common password, not the email's name (`middleware/validationMiddleware.ts strongPassword`). Limits: 10/hour per connection (`signupLimiter`) and 10/hour per mailbox (`signupMailboxLimiter`).
- No enumeration: the answer is always `201 "Check your email to finish signing up."`. A new address gets an account and a verification link; an address with an unverified email account gets a fresh link; any other existing account gets "You already have a Cue account" (sign in / reset).
- New accounts get `onboarding.startedAt` (first-run questions).

## Verify email

- Link `<FRONTEND_URL>/verify/<token>`; page `frontend/app/verify/[token]/page.tsx` calls `GET /api/auth/verify-email/:token`.
- Token: 256-bit random, only its SHA-256 stored (`utils/oneTimeToken.ts`), 24 hours, single use: claimed atomically (`findOneAndUpdate` on the hash), so two clicks cannot both use it. Success signs the person in.
- Expired and used links answer 400 with `code: expired|invalid`; the page says "Each link works once, for 24 hours" and offers Send a new link (`/verify-email`) and Sign in.
- Resend: `POST /api/auth/resend-verification` (5/hour per mailbox, 20/hour per connection), same answer for every address, a new link replaces the old. `/verify-email` asks for the address when it did not come in the URL.
- Unverified accounts: the right password answers 403 "Verify your email first" with a Send a new link button; they cannot sign in, so they can do nothing else. A wrong password gives the generic failure, so "unverified" is only revealed to someone who knows the password.

## Sign in

- `POST /api/auth/signin` (`authController signin`). Every failure before the password is proven is `401 "Wrong email or password. If you signed up with Google, use the Google button."`: no account, wrong password, Google/GitHub-only account, guest. A missing account still costs one bcrypt compare (`burnPasswordCompare`), so timing does not tell either.
- Backoff: 10 attempts per 15 min per mailbox (`signinLimiter`, counts in Redis) and 50 per connection (`signinIpLimiter`); a 429 shows its message on the form. There is no hard account lock (a lock is a way for anyone to lock a victim out); the per-mailbox limit is the lockout.
- Tokens (`services/signInSession.ts`): 15-minute access JWT (`JWT_EXPIRE`) carrying `tv` (token version) and `at` (when the person last proved who they are); refresh token random, single use, SHA-256 at rest, HTTP-only cookie on `/api/auth`, rotated on every `POST /api/auth/refresh`; a used token replayed after 30 s cancels the whole sign-in. Frontend renews 2 min before expiry (`frontend/lib/auth/session.ts`).
- "Keep me signed in" (on by default): cookies last 30 days and the sign-in ends after 30 idle days. Off: browser-session cookies and the sign-in ends after 1 idle day. Carried through rotation (`RefreshToken.persist`).
- Redirect back: `/signin?redirect=<path>`; followed only when `frontend/lib/auth/safeRedirect.ts` accepts it (a path on this site; absolute URLs, `//host`, backslashes, control characters, spaces and sign-in pages fall back to `/dashboard`). Used by the sign-in page (password and Google), the signup Google button, `/login`, and `middleware.ts` (which now also keeps the query of the page that sent you).

## Sign out

- `POST /api/auth/logout`: ends this sign-in (its refresh family) and clears cookies.
- `POST /api/auth/logout-everywhere` (Settings > Security): raises `User.tokenVersion` (every access token stops at once, `services/tokenVersion.ts`, 30 s cache) and deletes every refresh token.

## Password reset

- `POST /api/auth/forgot-password`: always `200 "If an account exists..."`, also when sending fails. A link goes only to accounts with a password (email accounts, and Google/GitHub-linked accounts that kept theirs); Google/GitHub-only and guests get nothing. 5/hour per mailbox, 20/hour per connection.
- Token: 256-bit, SHA-256 at rest, 1 hour, single use (claimed atomically together with clearing it). New password: same rules as sign-up.
- After a reset: `tokenVersion` raised and every refresh token deleted (all devices signed out), the address counts as verified (the link proved the mailbox), and "Your Cue password was changed" is emailed.
- Page `frontend/app/reset-password/page.tsx`: missing token, used/expired link (`code: expired`, shows "This link did not work" with Request new link), server message inline, success to sign-in.
- Changing the password while signed in uses the same emailed link (Settings > Security).

## Google and GitHub

- Google: `POST /api/oauth/google {credential}` (Google Identity button). The ID token is verified with our client id as audience (503 when `GOOGLE_CLIENT_ID` is unset). GitHub: `GET /api/oauth/github/url` returns the authorize URL with a random `state` and a PKCE S256 challenge; the state and verifier sit in an HTTP-only cookie on `/api/oauth` for 10 minutes; `POST /api/oauth/github {code, state}` refuses a missing or different state and sends the verifier. Both behind `signinIpLimiter`.
- Linking (`authRules socialLinkDecision`, `oauthController accountForSocial`): the provider must have verified the address (Google `email_verified`, GitHub a verified email; none: 400 "Your GitHub account has no verified email"). No account: one is made, verified, with `onboarding.startedAt`. Same provider: sign in. Existing email account: linked (provider switches); if that account never verified its email its password is dropped (pre-account takeover), otherwise it keeps its password and the owner is emailed "You can now sign in with Google". Guest identities never link.

## Email change

- `POST /api/auth/email-change {email, password}` (`controllers/emailChangeController.ts`, Settings > Account > Email). Needs re-authentication; 10/hour per person. A 1-hour single-use link (SHA-256 at rest, `User.emailChangeToken`) goes to the NEW address, a notice to the OLD one; nothing changes yet (`User.pendingEmail`, shown in Settings). If the new address already has an account, the requester gets the same answer and that address is told instead.
- `POST /api/auth/email-change/confirm {token}` from `frontend/app/email-change/[token]` (a button, not on load, because mail scanners open links): sets and verifies the new address, raises `tokenVersion`, ends every sign-in, emails the old address.
- Accounts without a password (Google/GitHub only) cannot change it here (409): the provider vouches for that address.

## Account deletion

- `DELETE /api/auth/account` and `DELETE /api/user/profile` (same handler, `passwordController deleteAccount`). Re-authentication: the password in the body, or for accounts without one a sign-in in the last 10 minutes (the JWT `at` claim). Refusal is `403 {reauth: 'password'|'recent-sign-in'}` (not 401, which would make the client renew and retry). Settings asks for the password and, for Google/GitHub accounts, offers Sign in again. Then everything is deleted (`services/accountDeletion`), every sign-in ended, cookies cleared.

## Guests, producers, teams

- Guests (name-only, `provider: 'guest'`, `guest-<hex>@guest.cue.invalid`) are made by the join flow (`controllers/sessionEntryController.ts`). They cannot sign in with a password, reset one, sign up with that address, link Google/GitHub, or use anything behind `fullAccountOnly` (make shows, sessions, setups, templates, brands, share links, workspaces, voice).
- Producer link needs a real account (`utils/producerSeat.ts`): signed out or guest is 403 "Sign in to join as producer"; a verified address on the invite list counts as "invited", any other real account as "shared-link" (logged).
- Team invite accept (`services/workspaceMembers.ts acceptInvite`): signed in, not a guest, and the account's verified address must be the invited one (`acceptVerdict`); single use (claimed atomically), expires in 7 days, revocable.

## Known gaps

- One provider per account (`User.provider`/`providerId`): linking GitHub after Google replaces the stored provider, and there is no unlink. Because sign-in links by verified email, "unlink" would only last until the next Google sign-in; doing it properly needs a list of linked identities.
- GitHub sign-in is backend-ready (state + PKCE) but no frontend button or callback page exists yet; it needs `GITHUB_CLIENT_ID`/`SECRET` and a callback route.
- Google One Tap / button flow has no nonce or `g_csrf_token` check (the popup callback posts the credential; SameSite cookies limit login CSRF).
- A Google/GitHub-only account has no way to add a password (forgot-password sends nothing to it).
- The verification link signs the person in on whatever browser opens it.
- `redirect` is lost across email links (sign up, verify, then sign in lands on the dashboard).
- Accounts stored under the old Gmail-normalised form still compare unequal to raw addresses in workspace invites and producer invite lists (`isInvitedProducer`, `acceptVerdict`); sign-in, reset and OAuth find them.
- Refresh tokens issued before 2026-11-27 have no `authAt`, so Google/GitHub-only users must sign in again before deleting their account.
