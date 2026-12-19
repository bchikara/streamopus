import { API_SCOPES } from '../../utils/apiKeyRules';
import { WEBHOOK_EVENTS } from '../../utils/webhookRules';
import { MAX_LIMIT } from '../../utils/apiPagination';

/**
 * The OpenAPI 3.1 description of /api/v1, kept by hand next to the routes and
 * served at GET /api/v1/openapi.json. Each operation names the scope it needs
 * in `x-scope`. services/publicApi/__checks__/openapi-routes.check.ts fails
 * when a route in routes/v1Routes.ts and this spec disagree (path, method or
 * scope), so they cannot drift.
 */

type Json = Record<string, unknown>;
const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const nullable = (type: string): Json => ({ type: [type, 'null'] });
const listOf = (name: string): Json => ({
  type: 'object', required: ['object', 'data', 'has_more', 'next_cursor'],
  properties: { object: { const: 'list' }, data: { type: 'array', items: ref(name) }, has_more: { type: 'boolean' }, next_cursor: nullable('string') },
});
const json = (schema: Json, description = 'OK'): Json => ({ description, content: { 'application/json': { schema } } });
const errors = (...codes: number[]): Json => Object.fromEntries(codes.map((c) => [String(c), { $ref: `#/components/responses/E${c}` }]));
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-f]{24}$' } };
const page = [{ $ref: '#/components/parameters/limit' }, { $ref: '#/components/parameters/starting_after' }];
const filter = (name: string, description: string): Json => ({ name, in: 'query', required: false, description, schema: { type: 'string' } });

function op(summary: string, scope: string | null, ok: Json, extra: Json = {}): Json {
  return { summary, 'x-scope': scope, responses: { 200: ok, ...errors(401, 403, 429) }, ...extra };
}

const getList = (summary: string, scope: string, item: string, filters: Json[] = []): Json =>
  op(summary, scope, json(listOf(item)), { parameters: [...page, ...filters], responses: { 200: json(listOf(item)), ...errors(400, 401, 403, 429) } });
const getOne = (summary: string, scope: string, schema: string): Json =>
  op(summary, scope, json(ref(schema)), { parameters: [idParam], responses: { 200: json(ref(schema)), ...errors(401, 403, 404, 429) } });

const PATHS: Json = {
  '/me': { get: op('The key making the request: its workspace, permissions and role', null, json(ref('ApiKey'))) },
  '/shows': { get: getList('List shows', 'shows:read', 'Show') },
  '/shows/{id}': { get: getOne('Get a show', 'shows:read', 'Show') },
  '/sessions': { get: getList('List sessions (team meetings are not included)', 'sessions:read', 'Session', [filter('show_id', 'Only sessions of this show')]) },
  '/sessions/{id}': { get: getOne('Get a session', 'sessions:read', 'Session') },
  '/recordings': { get: getList('List recordings (team meetings are not included)', 'recordings:read', 'Recording', [filter('show_id', 'Only this show'), filter('session_id', 'Only this session')]) },
  '/recordings/{id}': { get: getOne('Get a recording', 'recordings:read', 'Recording') },
  '/recordings/{id}/files': { get: getOne('The recording\'s files with download links that work for one hour', 'recordings:read', 'FileList') },
  '/recordings/{id}/transcript': { get: getOne('The recording\'s transcript with word timings and speakers', 'transcripts:read', 'Transcript') },
  '/clips': { get: getList('List clips with moment scores (none from team meetings)', 'clips:read', 'Clip', [filter('recording_id', 'Only clips of this recording')]) },
  '/clips/{id}': { get: getOne('Get a clip', 'clips:read', 'Clip') },
  '/posts': {
    get: getList('List posts with status and results', 'posts:read', 'Post', [filter('status', 'scheduled, waiting, uploading, processing, published, inbox, failed or cancelled'), filter('clip_id', 'Only posts of this clip')]),
    post: {
      summary: 'Schedule a post from a clip (the same checks as the composer; never posts instantly)',
      'x-scope': 'posts:write',
      parameters: [{ $ref: '#/components/parameters/idempotency_key' }],
      requestBody: { required: true, content: { 'application/json': { schema: ref('CreatePost') } } },
      responses: { 201: json(ref('Post'), 'Created'), ...errors(400, 401, 403, 404, 409, 422, 429, 503) },
    },
  },
  '/posts/{id}': { get: getOne('Get a post', 'posts:read', 'Post') },
  '/webhook_endpoints': {
    get: op('List webhook endpoints (keys made by an owner or admin)', 'webhooks:manage', json(listOf('WebhookEndpoint'))),
    post: {
      summary: 'Add a webhook endpoint; the signing secret is returned once',
      'x-scope': 'webhooks:manage',
      parameters: [{ $ref: '#/components/parameters/idempotency_key_optional' }],
      requestBody: { required: true, content: { 'application/json': { schema: ref('CreateWebhookEndpoint') } } },
      description: 'The signing secret is in this answer only. A retry with the same Idempotency-Key returns the same endpoint with `secret: null`, `secret_shown: false` and `secret_note`: Cue never stores the secret for replays. Lost it? Roll the secret in Settings > Developer.',
      responses: { 201: json(ref('CreatedWebhookEndpoint'), 'Created (or replayed)'), ...errors(400, 401, 403, 409, 429) },
    },
  },
  '/webhook_endpoints/{id}': {
    delete: {
      summary: 'Remove a webhook endpoint and its delivery log', 'x-scope': 'webhooks:manage', parameters: [idParam],
      responses: { 200: json({ type: 'object', properties: { id: { type: 'string' }, object: { const: 'webhook_endpoint' }, deleted: { const: true } } }), ...errors(401, 403, 404, 429) },
    },
  },
};

const time = { type: ['string', 'null'], format: 'date-time' };

const SCHEMAS: Json = {
  ApiKey: { type: 'object', properties: { id: { type: 'string' }, object: { const: 'api_key' }, workspace: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } }, scopes: { type: 'array', items: { enum: [...API_SCOPES] } }, role: { enum: ['viewer', 'editor'] } } },
  Show: { type: 'object', properties: { id: { type: 'string' }, object: { const: 'show' }, name: { type: 'string' }, description: { type: 'string' }, created_at: time, updated_at: time } },
  Session: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'session' }, show_id: nullable('string'), name: { type: 'string' }, status: { enum: ['scheduled', 'waiting', 'active', 'ended', 'cancelled'] },
      scheduled: { type: 'object', properties: { date: time, start_time: nullable('string'), end_time: nullable('string'), timezone: nullable('string') } }, started_at: time, ended_at: time, created_at: time,
    },
  },
  Recording: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'recording' }, show_id: { type: 'string' }, session_id: nullable('string'), name: { type: 'string' }, status: { enum: ['processing', 'ready', 'error'] },
      duration_sec: { type: 'number' }, transcript_status: { type: 'string' }, audio_only: { type: 'boolean' }, recorded_at: time, created_at: time, updated_at: time,
    },
  },
  File: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'file' }, source: { type: 'string', description: 'camera, screen, mic, system-audio, program...' }, name: { type: 'string' }, type: { enum: ['video', 'audio'] },
      format: { type: 'string' }, size_bytes: { type: 'integer' }, duration_sec: { type: 'number' }, width: { type: 'integer' }, height: { type: 'integer' }, url: { type: 'string', format: 'uri' }, url_expires_at: time,
    },
  },
  FileList: listOf('File'),
  Transcript: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'transcript' }, recording_id: { type: 'string' }, language: { type: 'string' }, duration_sec: { type: 'number' }, text: { type: 'string' },
      speakers: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: nullable('string'), same_as: nullable('string') } } },
      words: { type: 'array', items: { type: 'object', properties: { start: { type: 'number' }, end: { type: 'number' }, text: { type: 'string' }, speaker: { type: 'string' } } } },
      translations: { type: 'array', items: { type: 'string' } }, generated_at: time,
    },
  },
  Clip: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'clip' }, recording_id: { type: 'string' }, show_id: { type: 'string' }, title: { type: 'string' }, kind: { enum: ['video', 'audiogram'] },
      start_sec: { type: 'number' }, end_sec: { type: 'number' }, duration_sec: { type: 'number' }, status: { type: 'string', description: 'ready once the clip file is made; only ready clips can be posted' }, transcript: { type: 'string' },
      score: { type: 'integer', minimum: 0, maximum: 100, description: 'The rank score the app uses: the AI moment score when it still matches the clip, else the detector score' },
      score_source: { enum: ['ai', 'detector'] }, reasons: { type: 'array', items: { type: 'string' } }, host_marked: { type: 'boolean' },
      moment: { type: ['object', 'null'], properties: { label: { type: 'string' }, score: { type: 'number' }, reason: { type: 'string' }, scored_at: time } }, aspect_ratio: nullable('string'), created_at: time,
    },
  },
  Post: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'post' }, platform: { enum: ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'] }, account: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' } } },
      title: { type: 'string' }, status: { enum: ['scheduled', 'waiting', 'uploading', 'processing', 'published', 'inbox', 'failed', 'cancelled'] }, scheduled_at: time, queued: { type: 'boolean' }, published_at: time,
      url: nullable('string'), error: nullable('string'), notes: { type: 'array', items: { type: 'string' } }, source: { type: 'object', properties: { kind: { enum: ['clip', 'export'] }, id: { type: 'string' } } },
      recording_id: nullable('string'), clip_score: { type: ['number', 'null'] },
      ai_disclosure: {
        type: ['object', 'null'], description: 'The AI label on a post made from a video with Cue\'s AI avatar (or a clip or export of one); null when there is none. field: the platform\'s own AI flag is set; caption: the words carry "Made with an AI avatar"; in-app: a TikTok draft the creator labels in the app. required: the source is AI-made, so the label cannot be removed.',
        properties: { how: { enum: ['field', 'caption', 'in-app'] }, field: nullable('string'), required: { type: 'boolean' } },
      },
      results: { type: ['object', 'null'], description: 'Latest lifetime totals the platform gave (views, likes, comments, shares...), with read_at' }, created_at: time,
    },
  },
  CreatePost: {
    type: 'object', required: ['clip_id', 'account_id', 'when', 'fields'], properties: {
      clip_id: { type: 'string' }, account_id: { type: 'string', description: 'A connected account of the key\'s workspace (Settings > Publishing accounts)' }, aspect: { type: 'string', example: '9:16' },
      when: { enum: ['at', 'queue'], description: 'at: scheduled_at; queue: the workspace\'s next free posting time' }, scheduled_at: { type: 'string', format: 'date-time' },
      fields: { type: 'object', description: 'The platform\'s post fields, as the composer sends them, checked by the platform\'s rules. YouTube: {title, description, tags, privacy, madeForKids}; TikTok: {caption, mode, privacy}; Instagram: {caption, placement}; Facebook: {format, title, description}; LinkedIn: {commentary, title, author}; X: {text}.' },
    },
  },
  WebhookEndpoint: {
    type: 'object', properties: {
      id: { type: 'string' }, object: { const: 'webhook_endpoint' }, url: { type: 'string', format: 'uri' }, description: { type: 'string' }, events: { type: 'array', items: { enum: [...WEBHOOK_EVENTS] } },
      enabled: { type: 'boolean' }, disabled_reason: nullable('string'), created_at: time,
    },
  },
  CreatedWebhookEndpoint: {
    allOf: [ref('WebhookEndpoint'), {
      type: 'object', required: ['secret', 'secret_shown'], properties: {
        secret: { type: ['string', 'null'], description: 'whsec_..., in the first answer only; null when the answer is an Idempotency-Key replay' },
        secret_shown: { type: 'boolean', description: 'true in the first answer; false in a replay, which never carries the secret' },
        secret_note: { type: 'string', description: 'Only in a replay: the secret was shown once and can be rolled' },
      },
    }],
  },
  CreateWebhookEndpoint: { type: 'object', required: ['url', 'events'], properties: { url: { type: 'string', format: 'uri', description: 'https on port 443, a public address' }, events: { type: 'array', items: { enum: [...WEBHOOK_EVENTS] } }, description: { type: 'string' } } },
  Error: {
    type: 'object', properties: {
      error: { type: 'object', required: ['type', 'code', 'message', 'request_id'], properties: { type: { type: 'string' }, code: { type: 'string' }, message: { type: 'string' }, request_id: { type: 'string' } } },
    },
  },
  Event: {
    type: 'object', required: ['id', 'type', 'created', 'workspace_id', 'data'],
    properties: { id: { type: 'string', description: 'evt_...; the same event is never delivered twice to one endpoint' }, type: { enum: [...WEBHOOK_EVENTS, 'ping'] }, created: { type: 'integer' }, workspace_id: { type: 'string' }, data: { type: 'object' } },
  },
};

const ERROR_TEXT: Record<number, string> = {
  400: 'Invalid request', 401: 'Missing, invalid, revoked or expired key', 403: 'The key lacks the permission, or is read-only', 404: 'Not found in this key\'s workspace',
  409: 'Conflict (e.g. the clip file is not made yet, or the same Idempotency-Key is still running)', 422: 'Idempotency-Key reused with a different request', 429: 'Rate limited; see Retry-After', 503: 'Not set up on this server',
};

const webhookOp = (event: string, data: string): Json => ({
  post: {
    summary: `${event}: ${data}`, parameters: [{ name: 'Cue-Signature', in: 'header', required: true, schema: { type: 'string' }, description: 't=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body" with the endpoint secret>' }],
    requestBody: { content: { 'application/json': { schema: ref('Event') } } }, responses: { 200: { description: 'Any 2xx acknowledges; anything else (redirects too) is retried' } },
  },
});

export const OPENAPI: Json = {
  openapi: '3.1.0',
  info: {
    title: 'Cue API', version: '1.0.0',
    description: 'Read shows, sessions, recordings, transcripts, clips and posts of one workspace, schedule posts from clips, and receive webhooks. Authenticate with an API key from Settings > Developer as a Bearer token. Team meetings are not exposed: their sessions, recordings, files, transcripts, clips and the posts made from them are never listed, are 404 by id, cannot be posted from, and send no webhook events.',
  },
  servers: [{ url: '/api/v1' }],
  security: [{ apiKey: [] }],
  paths: PATHS,
  webhooks: {
    'recording.ready': webhookOp('recording.ready', 'a recording finished assembling or preparing'),
    'transcript.ready': webhookOp('transcript.ready', 'a recording\'s transcript is written'),
    'clips.ready': webhookOp('clips.ready', 'clip detection found clips in a recording (data.clip_count)'),
    'post.published': webhookOp('post.published', 'a post went out (status published, or inbox for a TikTok draft)'),
    'post.failed': webhookOp('post.failed', 'a post failed, with the reason in plain words'),
    'webinar.registered': webhookOp('webinar.registered', 'someone registered for a webinar whose host turned on "Send to webhooks" (data.registrant with answers)'),
    'webinar.attended': webhookOp('webinar.attended', 'after the show: the registrant watched live (data.registrant.live_minutes)'),
    'webinar.replay_viewed': webhookOp('webinar.replay_viewed', 'the registrant started watching the replay'),
    'webinar.no_show': webhookOp('webinar.no_show', 'after the show: the registrant did not attend'),
  },
  components: {
    securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'cue_live_...' } },
    parameters: {
      limit: { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: 20 } },
      starting_after: { name: 'starting_after', in: 'query', required: false, description: 'The next_cursor of the previous page', schema: { type: 'string' } },
      idempotency_key: { name: 'Idempotency-Key', in: 'header', required: true, description: 'A unique string per request; a retry with the same key returns the first answer (24 h)', schema: { type: 'string', maxLength: 255 } },
      idempotency_key_optional: { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string', maxLength: 255 } },
    },
    responses: Object.fromEntries(Object.entries(ERROR_TEXT).map(([c, d]) => [`E${c}`, json(ref('Error'), d)])),
    schemas: SCHEMAS,
  },
};
