export type NicaErrorCode =
  /** The configuration passed to nica is incomplete or invalid. */
  | "invalid_config"
  /** The provider is not configured. */
  | "unknown_provider"
  /** The user cancelled the login on the provider's page. */
  | "access_denied"
  /** The provider refused the login for any other reason. */
  | "authorization_failed"
  /** The login was not started in this browser, or it was started too long ago. */
  | "login_expired"
  /** The callback does not belong to the login that was started: possible CSRF. */
  | "invalid_state"
  /** The provider rejected the token request, or could not be reached. */
  | "token_request_failed"
  /** The user's profile could not be fetched, or has no id. */
  | "profile_request_failed"
  /** `onLogin` returned `null`. */
  | "login_rejected"
  /** An account can be linked only to a user who is logged in, and stays so until the end. */
  | "login_required"
  /** `onLink` returned `false`. */
  | "link_rejected"
  /** The session does not fit in a cookie. */
  | "session_too_large";

export class NicaError extends Error {
  override readonly name = "NicaError";
  readonly code: NicaErrorCode;
  readonly provider?: string;

  constructor(code: NicaErrorCode, message: string, options: { provider?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.code = code;
    this.provider = options.provider;
  }
}
