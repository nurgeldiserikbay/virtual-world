export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'email_taken'
  | 'invalid_credentials'
  | 'version_conflict'
  | 'rejected'
  | 'not_enough_coins'
  | 'no_space_slots'
  | 'invite_invalid'
  | 'already_imported';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  email_taken: 409,
  invalid_credentials: 401,
  version_conflict: 409,
  rejected: 422,
  not_enough_coins: 402,
  no_space_slots: 402,
  invite_invalid: 410,
  already_imported: 409,
};

/** An error that becomes a JSON response `{ error, ...details }`. */
export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.status = STATUS[code];
  }
}
