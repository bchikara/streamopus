/**
 * Shapes shared by the language-model layer. The transport is the only part
 * that talks to the network, so checks swap it for a fake one.
 */

export const LLM_MODELS = {
  /** Writing people will read and post (titles, descriptions). */
  default: 'claude-sonnet-5-5',
  /** Bulk, internal steps (summarising transcript chunks). */
  cheap: 'claude-haiku-5-5',
} as const;

export type ModelTier = keyof typeof LLM_MODELS;

/** The JSON Schema subset structured outputs accept and `validateJson` checks. */
export interface JsonSchema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  enum?: string[];
}

export interface TransportRequest {
  body: Record<string, unknown>;
  headers: Record<string, string>;
  timeoutMs: number;
  /** Ends the request early (an agent run stopped by the person, services/agent/loop.ts). */
  signal?: AbortSignal;
}

export interface TransportResponse {
  status: number;
  /** Seconds from a `retry-after` header, when the server sent one. */
  retryAfterSec?: number;
  body: unknown;
}

/** Sends one Messages API request. Throws only when no answer arrived (network, timeout). */
export type LlmTransport = (req: TransportRequest) => Promise<TransportResponse>;

export interface UsageRow {
  userId: string;
  feature: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: Date;
  /** False when the answer was unusable (refused, cut off, not the asked shape): kept for cost, never counted against the plan. */
  counted: boolean;
  /** Set when a usable answer counts only once the person applies it (JsonCall.countLater): the key that counts it. */
  pending?: string;
}

/** Where metered calls go (Mongo in the app, an array in checks). */
export interface UsageMeter {
  record(row: UsageRow): Promise<void>;
}

/** A reason to refuse the call before it is made (monthly plan cap), or null. */
export type CapCheck = (userId: string) => Promise<string | null>;

/**
 * What a check found. `code` is a short fixed label ('figures', 'caption-length')
 * and the only part ever logged; `message` may quote the model's answer or the
 * transcript, so it stays in memory for the retry turn (llm/retryFeedback.ts)
 * and never reaches a log or an error message.
 */
export interface CheckProblem { code: string; message: string }
/** A check's answer: null when it passes; a plain string is treated as a problem with code 'check'. */
export type CheckResult = string | CheckProblem | null;

export interface JsonCall<T> {
  userId: string;
  /** What the call is for, stored with its usage ("metadata", "metadata-chunk"). */
  feature: string;
  tier?: ModelTier;
  system: string;
  user: string;
  schema: JsonSchema;
  maxTokens: number;
  effort?: 'low' | 'medium' | 'high';
  /** Further checks after the schema passes; return a message to reject the output. */
  check?: (value: T) => CheckResult;
  /**
   * A wish, not a rule (length, a title style): an answer that misses it is
   * asked for once more with the problem, but if the retry misses it too (or
   * fails), an answer that passed the schema and `check` is still used and
   * the caller fits it. Return a message, or null when it is met.
   */
  prefer?: (value: T) => CheckResult;
  /**
   * A usable answer is held under this key until the person applies what it
   * proposed (services/editAssist): `countPending` then counts it for good.
   * While held it still counts towards the monthly cap (llm/index.ts
   * aiWritingSpentUsd); one not applied within PENDING_HOLD_MS is refunded.
   */
  countLater?: string;
  /**
   * Writing features only: put up to 3 of the creator's past posts in the
   * prompt as voice examples (llm/styleExamples.ts), from this platform when set.
   */
  style?: { platform?: string; workspaceId?: string };
}

export interface JsonResult<T> {
  value: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export type LlmErrorCode = 'unavailable' | 'limit' | 'request' | 'overloaded' | 'invalid-output' | 'refused';

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly status?: number;
  constructor(code: LlmErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
    this.status = status;
  }
}
