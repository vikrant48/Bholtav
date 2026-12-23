/** Fields of an error answered by the Razorpay API (`{ error: { ... } }`). */
export interface RazorpayErrorDetails {
  /** HTTP status; 0 for network errors and timeouts (no answer). */
  readonly statusCode: number;
  /** Razorpay error code (`BAD_REQUEST_ERROR`, `GATEWAY_ERROR`, `SERVER_ERROR`) or ours
   * (`NETWORK_ERROR`, `TIMEOUT`, `INVALID_RESPONSE`). */
  readonly code: string;
  /** Razorpay's description (English, for logs only: never shown to users). */
  readonly description: string;
  /** The request field Razorpay refused (e.g. `settlements.ifsc_code`), when it says. */
  readonly field?: string | undefined;
  /** Razorpay's machine reason (e.g. `input_validation_failed`), when it says. */
  readonly reason?: string | undefined;
  /** True when the same request may succeed later (5xx, 429, network, timeout). */
  readonly retryable: boolean;
}

/**
 * A failed Razorpay call. The message never contains the request body (PAN, bank account
 * numbers and amounts stay out of logs).
 */
export class RazorpayError extends Error implements RazorpayErrorDetails {
  readonly statusCode: number;
  readonly code: string;
  readonly description: string;
  readonly field: string | undefined;
  readonly reason: string | undefined;
  readonly retryable: boolean;

  constructor(details: RazorpayErrorDetails, options?: { cause?: unknown }) {
    super(
      `Razorpay ${details.code} (HTTP ${String(details.statusCode)}): ${details.description}`,
      options,
    );
    this.name = 'RazorpayError';
    this.statusCode = details.statusCode;
    this.code = details.code;
    this.description = details.description;
    this.field = details.field;
    this.reason = details.reason;
    this.retryable = details.retryable;
  }
}

function stringField(value: Record<string, unknown>, key: string): string | undefined {
  const field = value[key];
  return typeof field === 'string' && field !== '' && field !== 'NA' ? field : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a failed call with this status/code may succeed when repeated. */
export function isRetryableStatus(statusCode: number, code?: string): boolean {
  return statusCode === 0 || statusCode === 429 || statusCode >= 500 || code === 'SERVER_ERROR';
}

/** Maps an error answer of the Razorpay API to a {@link RazorpayError}. */
export function razorpayErrorFromResponse(statusCode: number, body: unknown): RazorpayError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const code = (error && stringField(error, 'code')) ?? `HTTP_${String(statusCode)}`;
  return new RazorpayError({
    statusCode,
    code,
    description: (error && stringField(error, 'description')) ?? 'Razorpay request failed',
    field: error && stringField(error, 'field'),
    reason: error && stringField(error, 'reason'),
    retryable: isRetryableStatus(statusCode, code),
  });
}

/** Maps a fetch failure (no answer) to a retryable {@link RazorpayError}. */
export function razorpayErrorFromNetwork(cause: unknown): RazorpayError {
  const timeout =
    cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
  return new RazorpayError(
    {
      statusCode: 0,
      code: timeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      description: timeout ? 'Razorpay did not answer in time' : 'Could not reach Razorpay',
      retryable: true,
    },
    { cause },
  );
}
