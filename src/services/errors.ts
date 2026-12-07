// One error type for every backend, so the UI handles failures the same way whether the data comes
// from the localStorage mock or a real HTTP API.

export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'insufficient_balance'
  | 'network'
  /** The server is up but its database (or another dependency) can't be used right now. */
  | 'unavailable'
  /** The shared demo needs a confirmed work email first (an emailed code). */
  | 'email_required'
  /** Too many tries or emails: wait `retryAfterSeconds` and try again. */
  | 'rate_limited'
  | 'server';

export interface ApiErrorOptions {
  status?: number;
  /** Field name -> message, for inline form errors. */
  fieldErrors?: Record<string, string>;
  details?: unknown;
  /** For `rate_limited`: seconds until another try is allowed, when the server says. */
  retryAfterSeconds?: number;
}

const DEFAULT_STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  validation: 422,
  conflict: 409,
  insufficient_balance: 422,
  network: 0,
  unavailable: 503,
  email_required: 401,
  rate_limited: 429,
  server: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fieldErrors: Record<string, string>;
  readonly details: unknown;
  readonly retryAfterSeconds: number | null;

  constructor(code: ApiErrorCode, message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = options.status ?? DEFAULT_STATUS[code];
    this.fieldErrors = options.fieldErrors ?? {};
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** True for failures that mean "the service can't be reached right now", rather than a mistake by the user. */
export function isUnavailable(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'network' || error.code === 'unavailable');
}

export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
