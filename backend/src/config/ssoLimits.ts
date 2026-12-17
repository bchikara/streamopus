/**
 * Numbers for SAML sign-in and SCIM provisioning (adv-sso). Kept apart from
 * the code so a reviewer sees every limit in one place.
 */

/** Clock skew allowed on NotBefore / NotOnOrAfter (both ways). */
export const SAML_CLOCK_SKEW_MS = 60_000;
/** An assertion older than this (IssueInstant) is refused even if its NotOnOrAfter is later. */
export const SAML_MAX_ASSERTION_AGE_MS = 5 * 60_000;
/** A SAMLResponse larger than this (base64 as posted) is refused before it is parsed. */
export const SAML_MAX_RESPONSE_BYTES = 256 * 1024;
/** IdP metadata, pasted or read from an address. */
export const SAML_MAX_METADATA_BYTES = 256 * 1024;
/** Signing certificates trusted at once (old + new during a rotation, plus one spare). */
export const SAML_MAX_CERTS = 3;
/** A started SAML sign-in waits this long for the IdP's answer. */
export const SAML_ATTEMPT_MS = 10 * 60_000;
/** The one-time code the ACS hands to the app's callback page lives this long. */
export const SAML_HANDOFF_MS = 2 * 60_000;

/** SCIM list pages: default and largest size. */
export const SCIM_PAGE_DEFAULT = 50;
export const SCIM_PAGE_MAX = 100;
/** SCIM request bodies. */
export const SCIM_MAX_BODY = '256kb';
/** SCIM calls per token per minute (Okta and Entra push in bursts; both retry on 429). */
export const SCIM_PER_MINUTE = 300;
/** Calls with a wrong or missing SCIM token per address per 15 minutes. */
export const SCIM_BAD_TOKEN_PER_15_MIN = 30;
/** Creating, rotating or revoking the SCIM token per person per hour. */
export const SCIM_TOKEN_CHANGES_PER_HOUR = 10;
