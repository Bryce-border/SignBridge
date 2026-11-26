import type { ErrorCode } from '@signbridge/shared';
import { ERROR_HTTP } from '@signbridge/shared';

export class AgentError extends Error {
  code: ErrorCode;
  httpStatus: number;
  details?: unknown;

  constructor(code: ErrorCode, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = 'AgentError';
    this.code = code;
    this.httpStatus = ERROR_HTTP[code] ?? 500;
    this.details = details;
  }
}
