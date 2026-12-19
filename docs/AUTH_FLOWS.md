# Auth flows

Every way into and out of a Cue account: the rules, where the code is, and what is still open. Verified 2026-11-27 (tracker `prod-auth-flows-verify`). Pure rules live in `backend/src/utils/authRules.ts`; account lookups and re-authentication in `backend/src/services/accountLookup.ts`; account-security emails in `backend/src/services/authEmails.ts`.

Checks: `backend/src/utils/__checks__/auth-rules.check.ts` (token lifecycle, linking, re-auth, OAuth state, email forms), `identity-rules.check.ts` (identity list, lazy migration, sign-in by identity or verified email, unlink rules), `google-nonce.check.ts` (nonce and `g_csrf_token`, rule and controller with Google's verification stubbed), `return-path.check.ts` (redirect kept with the verification token, stubbed model, temporary outbox), `invite-legacy.check.ts` (workspace and producer invites find old Gmail-normalised accounts), `backend/src/controllers/__checks__/auth-enumeration.check.ts` (every public auth endpoint answers the same with or without an account; stubs the model, temporary outbox), `frontend/lib/auth/__checks__/safe-redirect.check.mjs`. Browser: `e2e/auth-flows.spec.ts` (needs the backend in `EMAIL_MODE=outbox`).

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
- Who counts as signed in (`frontend/lib/auth/sessionRules.ts`): a token kept in localStorage (password, Google/GitHub, guest join, audience seat) or the HTTP-only cookie alone (the verify link, and any sign-in whose readable token is gone: cleared storage, Safari's 7-day script-storage cap). The page cannot read that cookie, so `UserProfileContext` asks `GET /api/user/profile` on every load: an answer means signed in, and the cookie sign-in is reported to the renewal timer, the socket (connects with no handshake token; the server reads the cookie) and the studio. A 401 says `code: signed-out` (nothing sent: no refresh call) or `token-expired` (a stale token or cookie was sent: renew once with the refresh cookie, then retry). A cookie sign-in's renewed token is only read for its expiry and user id; it is never written to localStorage or a readable cookie (no second `accessToken` cookie, see the 2026-07-20 socket fix). The page never writes an `accessToken` cookie at all (`lib/auth/rememberToken.ts`; a readable copy from older versions is expired at start and on sign-out). With the web app and API on sibling hosts the API sets its access cookie on `COOKIE_DOMAIN` so `middleware.ts` sees it (docs/DEPLOY.md section 5, docs/security/COOKIE_DOMAIN_REVIEW.md); the refresh cookie stays on the API host. Sign-out clears the server cookies before the profile re-checks. Check `lib/auth/__checks__/session-rules.check.mjs`, backend `middleware/__checks__/auth-codes.check.ts`, e2e `e2e/auth-cookie-session.spec.ts`.
- "Keep me signed in" (on by default): cookies last 30 days and the sign-in ends after 30 idle days. Off: browser-session cookies and the sign-in ends after 1 idle day. Carried through rotation (`RefreshToken.persist`).
- Redirect back: `/signin?redirect=<path>`; followed only when `frontend/lib/auth/safeRedirect.ts` accepts it (a path on this site; absolute URLs, `//host`, backslashes, control characters, spaces and sign-in pages fall back to `/dashboard`). Used by the sign-in page (password and Google), the signup Google button, `/login`, and `middleware.ts` (which now also keeps the query of the page that sent you).

## Sign out

- `POST /api/auth/logout`: ends this sign-in (its refresh family) and clears cookies.
- `POST /api/auth/logout-everywhere` (Settings > Security): raises `User.tokenVersion` (every access token stops at once, `services/tokenVersion.ts`, 30 s cache) and deletes every refresh token.

## Password reset

- `POST /api/auth/forgot-password`: always `200 "If an account exists..."`, also when sending fails. A link goes only to accounts with a password (email accounts, and Google/GitHub-linked accounts that kept theirs); Google/GitHub-only accounts (they add one in Settings, below) and guests get nothing. 5/hour per mailbox, 20/hour per connection.
- Token: 256-bit, SHA-256 at rest, 1 hour, single use (claimed atomically together with clearing it). New password: same rules as sign-up.
- After a reset: `tokenVersion` raised and every refresh token deleted (all devices signed out), the address counts as verified (the link proved the mailbox), and "Your Cue password was changed" is emailed.
- Page `frontend/app/reset-password/page.tsx`: missing token, used/expired link (`code: expired`, shows "This link did not work" with Request new link), server message inline, success to sign-in.
- Changing the password while signed in uses the same emailed link (Settings > Security).

## Google and GitHub

- Buttons: `components/tape/auth/SocialSignIn.tsx` on `/signin` and `/signup`. `GET /api/oauth/providers` says which providers have keys (`{google, github}`); a provider without them is simply not shown (no error). Google also needs `NEXT_PUBLIC_GOOGLE_CLIENT_ID` on the frontend.
- Google: `POST /api/oauth/google {credential}` (Google Identity Services button and One Tap on `/signin`). The ID token is verified with our client id as audience (503 when `GOOGLE_CLIENT_ID` is unset). Nonce: before initialising GIS the page calls `GET /api/oauth/google/nonce`, which keeps a random nonce in an HTTP-only cookie `gNonce` on `/api/oauth` (30 min) and returns it; the page passes it to `google.accounts.id.initialize({nonce})`. The token's `nonce` must equal the cookie (`identityRules googleTokenVerdict`, constant-time), else 400 `code: nonce`; the cookie is cleared after every attempt and the page fetches a new one, so a token from another page, browser or attempt cannot be replayed and a forged cross-site login has no matching cookie (login CSRF). `g_csrf_token`: when the request carries it (GIS redirect mode posts it), the `g_csrf_token` cookie must match (double submit), else 400 `code: csrf`. The popup flow we use posts JSON without it; the nonce cookie covers that case.
- GitHub: "Continue with GitHub" calls `GET /api/oauth/github/url`, which returns the authorize URL with `redirect_uri=<FRONTEND_URL>/oauth/github/callback`, a random `state` and a PKCE S256 challenge; the state and verifier sit in an HTTP-only cookie on `/api/oauth` for 10 minutes. The page to come back to waits in sessionStorage. GitHub returns to `frontend/app/oauth/github/callback/page.tsx`, which removes the code from the address bar and posts `POST /api/oauth/github {code, state}`; the server refuses a missing or different state (400 `code: state`), sends the verifier and the same `redirect_uri`. Cancelled or failed sign-ins show one calm line and Back to sign in. Register `<FRONTEND_URL>/oauth/github/callback` as the GitHub OAuth app's callback URL. Sign-in endpoints sit behind `signinIpLimiter`.

## Linked sign-in methods

- `User.identities`: the Google/GitHub identities that may sign in (`{provider, providerId, email, linkedAt}`), plus the password if the account has one. `User.provider` now only records how the account was made (`guest` marks name-only identities); it no longer changes on linking. Accounts from before the list keep `provider`/`providerId` until first touched: a social sign-in, `GET /api/auth/sign-in-methods` or an unlink writes the pair into the list and unsets `providerId` (`services/linkedIdentities.ts migrateIdentities`, rule `identityRules identitiesOf`). Lookups also check the old pair, so nothing breaks before migration.
- Sign-in (`identityRules socialDecision`, `oauthController accountForSocial`): an identity on an account's list signs in to that account, whatever address the provider reports now. Otherwise the provider must have verified the address (Google `email_verified`, GitHub a verified email; none: 400 "Your GitHub account has no verified email"). No account with the address: one is made, verified, with that identity and `onboarding.startedAt`. An account with the address: the identity is added to its list; if that account never verified its email its password is dropped (pre-account takeover), otherwise it keeps its password and the owner is emailed "You can now sign in with Google". Guest identities never sign in or link.
- Settings > Account > Sign-in methods (`components/tape/settings/SignInMethods.tsx`): `GET /api/auth/sign-in-methods` lists the password and each identity with Unlink. `DELETE /api/auth/identities/:provider/:providerId {password?}` needs re-authentication (the password, or a sign-in in the last 10 minutes; 403 `reauth`), refuses an identity not on the list (404) and the last way in (409 `reason: last-method`; the write is conditional on a password or another identity remaining, so two unlinks at once cannot strand the account), then emails "Google sign-in removed". 10/hour per person.
- Unlinking does not block the provider: a later sign-in with a Google/GitHub account whose verified address is the account's own links it again (with the notice email), per the linking rule above.
- Adding a password (Settings > Sign-in & security, shown to accounts without one): `POST /api/auth/password {password}`, same strength rules as sign-up, needs a sign-in in the last 10 minutes (403 `reauth: recent-sign-in` with Sign in again), applies only while the account has no password (409 otherwise, conditional write), emails "A password was added to your Cue account". 10/hour per person.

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
- Both invite matches use the sign-in lookup (`authRules inviteMatchesAccount`: the invited address in its exact form or the old Gmail-normalised form), so an account stored as `johndoe@gmail.com` takes an invite sent to `John.Doe+shows@gmail.com`.

## Keeping the page across email links

- `/signup?redirect=<path>` sends `redirect` with the sign-up; the server keeps the validated same-site path with the verification token (`User.emailVerificationRedirect`, `utils/returnPath.ts safeReturnPath`, the same rules as `frontend/lib/auth/safeRedirect.ts`; anything else is dropped). The emailed link carries only the token. Opening it answers `redirect`; the verify page sends the person to `/signin?redirect=<path>` (checked again on the page), and signing in lands there. The path is cleared with the token.
- A new link (`POST /api/auth/resend-verification {email, redirect?}`, from `/verify-email?email=&redirect=`) keeps the path sent, else the one kept with the old link. Signing up with an address that already has an account emails a Sign in button that comes back to the same path. The sign-in and sign-up pages carry `redirect` between each other, to Send a new link, and through Google/GitHub.

## Known gaps

- The verification link signs the person in on whatever browser opens it (the page still goes to sign-in).
- Refresh tokens issued before 2026-11-27 have no `authAt`, so Google/GitHub-only users must sign in again before deleting their account, unlinking, or adding a password.
- No "Connect Google/GitHub" button while signed in: a new identity links through sign-in by verified email only. A GitHub account whose verified email differs from the Cue address cannot be linked to an existing account.
- The add-password strength check cannot compare against the email's name (the request carries no email).
- Real Google and GitHub sign-ins are untested end to end here (need real client ids, secrets and a registered callback); the checks stub the token verification.

Closed 2026-11-27 (second pass): linked identity list with unlink, GitHub button and callback page, Google nonce and `g_csrf_token`, add a password, `redirect` across email links, invite lists matching old Gmail-normalised accounts (`authRules inviteMatchesAccount` in `acceptVerdict` and `isInvitedProducer`), the unused `UserProfileContext.deleteAccount` removed (deletion lives in Settings with re-authentication).
