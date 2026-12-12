/** A refusal from single sign-on with its HTTP status and a code the screen can act on (services/sso/). */
export class SsoError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message); }
}
