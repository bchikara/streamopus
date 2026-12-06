import type { PublishPlatform } from '../types';
import { reply, type AuthFault } from './fakeState';

/**
 * What each fake platform answers for a fault, in that platform's own error
 * shape: a dead access token (expired or revoked), a refused refresh grant,
 * a passing outage at the start of an upload, and a content/policy refusal.
 * The policy replies are ones the current error mapping turns into kind
 * 'fatal' (youtubeApi youtubeFailure, tiktokApi tiktokFailure, metaGraph
 * metaFailure, linkedinApi linkedinFailure, xApi xFailure).
 */

const metaError = (code: number, subcode: number, message: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  error: { message, type: 'OAuthException', code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: 'stub-trace', ...extra },
});

/** A call made with a dead access token. */
export function apiDenied(p: PublishPlatform, fault: AuthFault): Response {
  const revoked = fault === 'revoked';
  switch (p) {
    case 'youtube':
      return reply(401, {
        error: {
          code: 401,
          message: revoked ? 'Token has been expired or revoked.' : 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.',
          errors: [{ message: 'Invalid Credentials', domain: 'global', reason: 'authError', location: 'Authorization', locationType: 'header' }],
          status: 'UNAUTHENTICATED',
        },
      });
    case 'tiktok':
      return reply(401, { data: {}, error: { code: 'access_token_invalid', message: revoked ? 'The user revoked the authorization for this app.' : 'The access token is invalid or not found in the request.', log_id: 'stub-log' } });
    case 'instagram':
    case 'facebook':
      return reply(401, revoked
        ? metaError(190, 460, 'Error validating access token: The session has been invalidated because the user changed their password or removed the app.')
        : metaError(190, 463, 'Error validating access token: Session has expired.'));
    case 'linkedin':
      return reply(401, revoked
        ? { status: 401, serviceErrorCode: 65602, code: 'REVOKED_ACCESS_TOKEN', message: 'The token used in the request has been revoked by the user' }
        : { status: 401, serviceErrorCode: 65601, code: 'EXPIRED_ACCESS_TOKEN', message: 'The token used in the request has expired' });
    case 'x':
      return reply(401, { title: 'Unauthorized', type: 'about:blank', status: 401, detail: revoked ? 'The user revoked access for this app.' : 'Unauthorized' });
  }
}

/** A refresh grant refused (Meta: the fb_exchange_token swap). */
export function refreshDenied(p: PublishPlatform, fault: AuthFault): Response {
  const revoked = fault === 'revoked';
  switch (p) {
    case 'youtube':
      return reply(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
    case 'tiktok':
      return reply(400, { error: 'invalid_grant', error_description: revoked ? 'The user revoked the authorization.' : 'The refresh token has expired.', log_id: 'stub-log' });
    case 'instagram':
    case 'facebook':
      return reply(400, revoked
        ? metaError(190, 460, 'Error validating access token: The session has been invalidated because the user removed the app.')
        : metaError(190, 463, 'Error validating access token: Session has expired.'));
    case 'linkedin':
      return reply(400, { error: 'invalid_grant', error_description: revoked ? 'The refresh token has been revoked by the member' : 'The provided refresh token has expired' });
    case 'x':
      return reply(400, { error: 'invalid_grant', error_description: revoked ? 'The refresh token was revoked by the user.' : 'The refresh token has expired.' });
  }
}

/** The first upload call of a post during an outage. */
export function transientReply(p: PublishPlatform): Response {
  switch (p) {
    case 'youtube':
      return reply(503, { error: { code: 503, message: 'The service is currently unavailable.', errors: [{ message: 'Backend Error', domain: 'global', reason: 'backendError' }], status: 'UNAVAILABLE' } });
    case 'tiktok':
      return reply(503, { data: {}, error: { code: 'internal_error', message: 'Something went wrong. Please try again later.', log_id: 'stub-log' } });
    case 'instagram':
    case 'facebook':
      return reply(503, metaError(2, 0, 'Service temporarily unavailable', { is_transient: true, type: 'OAuthException' }));
    case 'linkedin':
      return reply(503, { status: 503, message: 'Service Unavailable' });
    case 'x':
      return reply(503, { title: 'Service Unavailable', type: 'about:blank', status: 503, detail: 'Service Unavailable' });
  }
}

/** The first upload call of a post refused for content or account policy (non-retryable). */
export function policyReply(p: PublishPlatform): Response {
  switch (p) {
    case 'youtube':
      return reply(403, { error: { code: 403, message: 'The request is not properly authorized to upload this video.', errors: [{ message: 'Forbidden', domain: 'youtube.video', reason: 'forbidden' }] } });
    case 'tiktok':
      return reply(403, { data: {}, error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'Unaudited clients can only post to a private account.', log_id: 'stub-log' } });
    case 'instagram':
    case 'facebook':
      return reply(400, metaError(368, 1390008, 'The action attempted has been deemed abusive or is otherwise disallowed', { error_user_msg: 'This account is temporarily blocked from posting.' }));
    case 'linkedin':
      return reply(422, { status: 422, code: 'UNPROCESSABLE_ENTITY', message: 'Content does not comply with LinkedIn Professional Community Policies' });
    case 'x':
      // X really answers 403 "You are not permitted to perform this action."; xFailure maps every non-duplicate 403 to 'reconnect', so the stub uses a 400 the mapping calls fatal.
      return reply(400, { title: 'Invalid Request', type: 'https://api.x.com/2/problems/invalid-request', status: 400, detail: 'This media is not allowed by the X Rules.' });
  }
}
